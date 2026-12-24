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

const globalForFileUtils = globalThis as unknown as {
  __loSofficeBin?: string | null
  __loSofficeChecked?: boolean
  __pptxPdfInflight?: Map<string, Promise<Buffer | null>>
}

const PPTX_PDF_CACHE_DIR = path.join(process.cwd(), 'db', 'cache', 'pptx-pdf')

/** 按外部稳定键（如远端路径哈希 + 字节数）查找已缓存的 PPTX→PDF 文件路径，避免将大 PPTX 读入内存 */
export async function getCachedPptxPdfFile(cacheKey: string): Promise<{ filePath: string; size: number } | null> {
  const safeKey = cacheKey.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48)
  if (!safeKey) return null
  const filePath = path.join(PPTX_PDF_CACHE_DIR, `${safeKey}.pdf`)
  const st = await fs.stat(filePath).catch(() => null)
  if (st && st.isFile() && st.size > 100) {
    return { filePath, size: st.size }
  }
  return null
}

async function resolveLibreOfficeBin(): Promise<string | null> {
  if (globalForFileUtils.__loSofficeChecked) {
    return globalForFileUtils.__loSofficeBin ?? null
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
  globalForFileUtils.__loSofficeBin = availableBin
  globalForFileUtils.__loSofficeChecked = true
  return availableBin
}

/** 将 .pptx 高保真转为 PDF（仅在服务器安装 LibreOffice 时生效，带进程级路径缓存与并发转换去重） */
export async function convertPptxToPdf(buffer: Buffer, cacheKeyHint?: string): Promise<Buffer | null> {
  const safeKey = cacheKeyHint
    ? cacheKeyHint.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48)
    : createHash('sha256').update(buffer).digest('hex').slice(0, 20)
  const cachedPdf = path.join(PPTX_PDF_CACHE_DIR, `${safeKey}.pdf`)

  try {
    const existing = await fs.readFile(cachedPdf)
    if (existing.length > 100) return existing
  } catch {
    /* cache miss */
  }

  globalForFileUtils.__pptxPdfInflight ??= new Map()
  const inflight = globalForFileUtils.__pptxPdfInflight
  const pending = inflight.get(safeKey)
  if (pending) return pending

  const job = (async (): Promise<Buffer | null> => {
    const availableBin = await resolveLibreOfficeBin()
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
        await fs.mkdir(PPTX_PDF_CACHE_DIR, { recursive: true })
        await fs.writeFile(cachedPdf, pdfBuf).catch(() => undefined)
        void pruneCacheDir(PPTX_PDF_CACHE_DIR, 500 * 1024 * 1024)
        return pdfBuf
      }
      return null
    } catch {
      return null
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined)
    }
  })().finally(() => {
    inflight.delete(safeKey)
  })

  inflight.set(safeKey, job)
  return job
}
