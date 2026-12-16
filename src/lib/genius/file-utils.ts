/**
 * Genius LIMS 文件路径安全校验、LibreOffice PPTX→PDF 转换与磁盘缓存 LRU 清理工具。
 * 从 API route 抽离以符合 Next.js App Router 路由导出规范。
 */
import { createHash, randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

const ALLOWED_PREFIXES = [
  'deliverables/',
  'delivery-reports/',
  'crm/',
  'contracts/',
  'sample-experiments/',
  'experiments/',
]

export function sanitizeGeniusImagePath(raw: string): string | null {
  let clean = raw.trim()
  const marker = '/api/files/preview/'
  const idx = clean.indexOf(marker)
  if (idx >= 0) clean = clean.slice(idx + marker.length)
  clean = clean.replace(/^\/+/, '').split('?')[0] || ''
  if (!clean || clean.includes('..') || clean.includes('\\')) return null
  if (!ALLOWED_PREFIXES.some(p => clean.startsWith(p))) return null
  return clean
}

/**
 * 轻量 LRU 磁盘缓存清理：当目录总占用超过 maxBytes 时按 mtime 从旧到新清理至 80% 水位。
 * 忽略 .tmp 正在写入的临时文件，所有异常静默吞掉不影响主请求。
 */
export async function pruneCacheDir(cacheDir: string, maxBytes: number): Promise<void> {
  try {
    const names = await fs.readdir(cacheDir)
    const stats: Array<{ full: string; size: number; mtimeMs: number }> = []
    let total = 0
    for (const name of names) {
      if (name.endsWith('.tmp')) continue
      const full = path.join(cacheDir, name)
      const st = await fs.stat(full).catch(() => null)
      if (!st || !st.isFile()) continue
      total += st.size
      stats.push({ full, size: st.size, mtimeMs: st.mtimeMs })
    }
    if (total <= maxBytes) return
    stats.sort((a, b) => a.mtimeMs - b.mtimeMs)
    const targetBytes = Math.floor(maxBytes * 0.8)
    for (const item of stats) {
      if (total <= targetBytes) break
      await fs.rm(item.full, { force: true }).catch(() => undefined)
      total -= item.size
    }
  } catch {
    /* ignore */
  }
}

/** 将 .pptx 高保真转为 PDF（仅在服务器安装 LibreOffice 时生效，否则毫秒级回退精准坐标画布） */
export async function convertPptxToPdf(buffer: Buffer): Promise<Buffer | null> {
  const sha = createHash('sha256').update(buffer).digest('hex').slice(0, 20)
  const cacheDir = path.join(process.cwd(), 'db', 'cache', 'pptx-pdf')
  const cachedPdf = path.join(cacheDir, `${sha}.pdf`)

  try {
    const existing = await fs.readFile(cachedPdf)
    if (existing.length > 100) return existing
  } catch {
    /* cache miss */
  }

  const sofficeCandidates = [
    ...(process.env.LIBREOFFICE_PATH ? [process.env.LIBREOFFICE_PATH] : []),
    ...(process.platform === 'win32'
      ? [
          path.join(os.homedir(), 'LibreOffice', 'program', 'soffice.com'),
          'C:\\Program Files\\LibreOffice\\program\\soffice.com',
          'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.com',
          path.join(os.homedir(), 'LibreOffice', 'program', 'soffice.exe'),
          'C:\\Program Files\\LibreOffice\\program\\soffice.exe',
          'soffice',
        ]
      : ['soffice', 'libreoffice']),
  ]

  let availableBin: string | null = null
  for (const bin of sofficeCandidates) {
    if (bin.includes('\\') || bin.includes('/')) {
      const exists = await fs.access(bin).then(() => true).catch(() => false)
      if (exists) {
        availableBin = bin
        break
      }
    } else {
      try {
        await execFileAsync(bin, ['--version'], { timeout: 2_000, windowsHide: true })
        availableBin = bin
        break
      } catch {
        /* not found */
      }
    }
  }
  if (!availableBin) return null

  const tmpDir = path.join(os.tmpdir(), `te_pptx_${randomUUID()}`)
  const inPptx = path.join(tmpDir, 'input.pptx')
  const outPdf = path.join(tmpDir, 'input.pdf')
  await fs.mkdir(tmpDir, { recursive: true })
  await fs.writeFile(inPptx, buffer)

  try {
    const profileDir = path.join(tmpDir, 'lo_profile')
    const profileUrl = `file:///${profileDir.replace(/\\/g, '/')}`
    await execFileAsync(
      availableBin,
      [`-env:UserInstallation=${profileUrl}`, '--headless', '--norestore', '--convert-to', 'pdf', '--outdir', tmpDir, inPptx],
      {
        timeout: 60_000,
        windowsHide: true,
      },
    )
    const pdfBuf = await fs.readFile(outPdf).catch(() => null)
    if (pdfBuf && pdfBuf.length > 100) {
      await fs.mkdir(cacheDir, { recursive: true })
      await fs.writeFile(cachedPdf, pdfBuf).catch(() => undefined)
      void pruneCacheDir(cacheDir, 500 * 1024 * 1024)
      return pdfBuf
    }
    return null
  } catch {
    return null
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined)
  }
}
