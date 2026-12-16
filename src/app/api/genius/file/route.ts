/**
 * GET /api/genius/file?path=<oss_path>&mode=inline|download|text|pptx|pptx_pdf|zip|zip_entry&entry=<inner>&name=<fileName>
 * 安全的 Genius 只读文件/图片/文档/PPTX/ZIP/3D结构(PDB/CIF/MRC)预览代理：
 * - 白名单前缀：deliverables/、delivery-reports/、crm/、contracts/、sample-experiments/、experiments/
 * - 磁盘缓存（db/cache/genius-files/）+ 并发去重：大文件（ZIP/MRC）只从 Genius 流式下载一次，后续毫秒级复用
 * - mode=zip / zip_entry：直接 seek 本地缓存 ZIP 末尾 64KB Central Directory，毫秒级列目录与单文件按需解压
 * - mode=inline（.mrc/.map/.ccp4）：服务端自动降采样至 ≤72³ int8（体积缩小 64x~256x），保留物理盒尺寸，秒开 3D 大体轮廓
 * - mode=pptx_pdf：若环境装有 LibreOffice 则高保真转 PDF（带缓存）；否则毫秒级回退到精准 16:9 坐标排版视图
 * - mode=pptx：解析每页真实 EMU 坐标、字体、表格与图片，返回精准 16:9 排版数据
 * - mode=download：直接流式透传下载原文件（不占大内存）
 */
import { createHash, randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { createReadStream, createWriteStream, promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web'
import { promisify } from 'node:util'
import { NextResponse } from 'next/server'
import mammoth from 'mammoth'
import * as XLSX from 'xlsx'
import { normalizeGeniusBaseUrl } from '@/lib/genius/client'
import { readGeniusCreds } from '@/lib/genius/creds'

type GeniusCredsObj = NonNullable<Awaited<ReturnType<typeof readGeniusCreds>>>
import { downsampleMrcForPreview } from '@/lib/projects/mrc-downsample'
import { parsePptxPositionedDeck } from '@/lib/projects/pptx-layout'
import { extractZipEntryFromFile, listZipEntriesFromFile } from '@/lib/projects/zip-fast'

export const dynamic = 'force-dynamic'
export const maxDuration = 180

const execFileAsync = promisify(execFile)

const ALLOWED_PREFIXES = [
  'deliverables/',
  'delivery-reports/',
  'crm/',
  'contracts/',
  'sample-experiments/',
  'experiments/',
]

const PREVIEWABLE_EXTS = new Set([
  'pdf', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'bmp',
  'docx', 'xlsx', 'xls', 'csv', 'txt', 'md', 'json', 'tsv', 'log',
  'pptx', 'pdb', 'ent', 'cif', 'mmcif', 'mrc', 'map', 'ccp4',
])

const MRC_EXTS = new Set(['mrc', 'map', 'ccp4'])
const MAX_PREVIEW_CACHE_BYTES = 350 * 1024 * 1024 // 350 MB 预览缓存安全上限
const inflightDownloads = new Map<string, Promise<{ filePath: string; size: number; contentType: string }>>()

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

function guessContentType(filePath: string, upstreamCt = ''): string {
  const ct = upstreamCt.split(';')[0]?.trim().toLowerCase() || ''
  if (ct && ct !== 'application/octet-stream') return ct
  const ext = filePath.split('.').pop()?.toLowerCase() || ''
  if (ext === 'pdf') return 'application/pdf'
  if (ext === 'png') return 'image/png'
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg'
  if (ext === 'webp') return 'image/webp'
  if (ext === 'gif') return 'image/gif'
  if (ext === 'svg') return 'image/svg+xml'
  if (['pdb', 'ent', 'cif', 'mmcif', 'txt', 'md', 'csv', 'tsv', 'log'].includes(ext)) return 'text/plain; charset=utf-8'
  if (MRC_EXTS.has(ext)) return 'application/octet-stream'
  return ct || 'application/octet-stream'
}

function buildGeniusUpstream(creds: GeniusCredsObj, cleanPath: string): { url: string; headers: Record<string, string> } {
  const origin = normalizeGeniusBaseUrl(creds.baseUrl)
  const headers: Record<string, string> = {}
  if (creds.token) headers.Authorization = `Bearer ${creds.token}`
  if (creds.cookie) headers.Cookie = creds.cookie
  const encoded = cleanPath.split('/').map(seg => encodeURIComponent(seg)).join('/')
  return { url: `${origin}/api/files/preview/${encoded}`, headers }
}

/**
 * 将 Genius 远程文件流式落盘到本地缓存（db/cache/genius-files/<sha24>.bin）。
 * - 命中磁盘缓存直接返回（0ms 网络耗时）
 * - 并发同一路径自动合并为单次下载
 * - 流式写入磁盘，避免大 ZIP / 大 MRC 撑爆 Node 堆内存
 */
async function fetchGeniusFileToDiskCache(
  creds: GeniusCredsObj,
  cleanPath: string,
): Promise<{ filePath: string; size: number; contentType: string; cached: boolean }> {
  const cacheDir = path.join(process.cwd(), 'db', 'cache', 'genius-files')
  const sha = createHash('sha256').update(cleanPath).digest('hex').slice(0, 24)
  const finalPath = path.join(cacheDir, `${sha}.bin`)

  try {
    const st = await fs.stat(finalPath)
    if (st.size > 0) {
      return { filePath: finalPath, size: st.size, contentType: '', cached: true }
    }
  } catch {
    /* cache miss */
  }

  let pending = inflightDownloads.get(sha)
  if (!pending) {
    pending = (async () => {
      await fs.mkdir(cacheDir, { recursive: true })
      const { url, headers } = buildGeniusUpstream(creds, cleanPath)
      const res = await fetch(url, {
        method: 'GET',
        headers,
        cache: 'no-store',
        signal: AbortSignal.timeout(180_000),
      })
      if (!res.ok) {
        throw new Error(`拉取文件失败 (HTTP ${res.status})`)
      }
      const cl = Number(res.headers.get('content-length') || '0')
      if (cl > MAX_PREVIEW_CACHE_BYTES) {
        res.body?.cancel().catch(() => undefined)
        throw new Error(`文件体积 ${(cl / 1024 / 1024).toFixed(0)} MB 超过在线预览上限（350 MB），请直接点击右上角「下载原文件」`)
      }

      const tmpPath = `${finalPath}.${randomUUID()}.tmp`
      try {
        if (res.body) {
          const nodeReadable = Readable.fromWeb(res.body as unknown as NodeWebReadableStream)
          let written = 0
          nodeReadable.on('data', (chunk: Buffer) => {
            written += chunk.length
            if (written > MAX_PREVIEW_CACHE_BYTES) {
              nodeReadable.destroy(new Error('文件体积超过在线预览上限（350 MB），请直接下载原文件查看'))
            }
          })
          await pipeline(nodeReadable, createWriteStream(tmpPath))
        } else {
          const ab = await res.arrayBuffer()
          await fs.writeFile(tmpPath, Buffer.from(ab))
        }
        await fs.rename(tmpPath, finalPath)
        const st = await fs.stat(finalPath)
        return {
          filePath: finalPath,
          size: st.size,
          contentType: res.headers.get('content-type') || '',
        }
      } catch (err) {
        await fs.rm(tmpPath, { force: true }).catch(() => undefined)
        throw err
      }
    })()

    inflightDownloads.set(sha, pending)
    pending.finally(() => {
      inflightDownloads.delete(sha)
    }).catch(() => undefined)
  }

  const result = await pending
  return { ...result, cached: false }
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

  // 快速检测可执行文件是否存在，避免无 LibreOffice 时浪费时间写临时文件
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
      return pdfBuf
    }
    return null
  } catch {
    return null
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

async function handleRenderedBuffer(
  buf: Buffer,
  fileName: string,
  ext: string,
  mode: string,
  upstreamCt = '',
  fullMrc = false,
): Promise<Response> {
  // 1) PPTX 高保真转 PDF（仅当环境有 LibreOffice 时）
  if (mode === 'pptx_pdf') {
    if (ext !== 'pptx') {
      return NextResponse.json({ ok: false, error: '仅支持 .pptx 转 PDF 预览' }, { status: 415 })
    }
    const pdfBuf = await convertPptxToPdf(buf)
    if (!pdfBuf) {
      return NextResponse.json(
        { ok: false, fallbackSlides: true, error: '未检测到 LibreOffice，自动切换为精准 16:9 幻灯片画布视图' },
        { status: 501 },
      )
    }
    const pdfName = encodeURIComponent(fileName.replace(/\.pptx$/i, '.pdf'))
    return new Response(new Uint8Array(pdfBuf), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Length': String(pdfBuf.length),
        'Content-Disposition': `inline; filename*=UTF-8''${pdfName}`,
        'Cache-Control': 'private, max-age=300',
      },
    })
  }

  // 2) PPTX 精准 16:9 坐标排版视图
  if (mode === 'pptx' || (mode === 'text' && ext === 'pptx')) {
    if (ext !== 'pptx') {
      return NextResponse.json({ ok: false, error: '仅支持 .pptx 格式在线幻灯片预览' }, { status: 415 })
    }
    const deck = await parsePptxPositionedDeck(buf)
    return NextResponse.json({
      ok: true,
      kind: 'pptx',
      fileName,
      aspectRatio: deck.aspectRatio,
      slideCount: deck.slides.length,
      slides: deck.slides,
    })
  }

  // 3) 文档文本预览（DOCX / XLSX / CSV / TXT / MD）
  if (mode === 'text') {
    if (ext === 'docx') {
      const extracted = await mammoth.extractRawText({ buffer: buf })
      return NextResponse.json({ ok: true, kind: 'text', fileName, text: (extracted.value || '').slice(0, 40_000) })
    }
    if (ext === 'xlsx' || ext === 'xls' || ext === 'csv') {
      const wb = XLSX.read(buf, { type: 'buffer' })
      const parts = wb.SheetNames.slice(0, 6).map(sn => {
        const sheet = wb.Sheets[sn]
        const csv = sheet ? XLSX.utils.sheet_to_csv(sheet).trim() : ''
        return csv ? `### ${sn}\n${csv}` : ''
      }).filter(Boolean)
      return NextResponse.json({ ok: true, kind: 'text', fileName, text: parts.join('\n\n').slice(0, 40_000) })
    }
    if (['txt', 'md', 'json', 'tsv', 'log', 'pdb', 'cif'].includes(ext)) {
      return NextResponse.json({ ok: true, kind: 'text', fileName, text: buf.toString('utf-8').slice(0, 40_000) })
    }
    return NextResponse.json({ ok: false, error: `暂不支持 .${ext} 文本预览，请直接下载查看` }, { status: 415 })
  }

  // 4) Cryo-EM MRC / MAP / CCP4 密度图内联预览：自动降采样压缩（≤128³ int8，保留清晰轮廓）
  if (mode === 'inline' && MRC_EXTS.has(ext) && !fullMrc) {
    const ds = await downsampleMrcForPreview(buf, 128)
    const encodedName = encodeURIComponent(fileName)
    const respHeaders: Record<string, string> = {
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(ds.buffer.length),
      'Content-Disposition': `inline; filename*=UTF-8''${encodedName}`,
      'Cache-Control': 'private, max-age=600',
      'X-Mrc-Orig-Bytes': String(ds.origBytes),
      'X-Mrc-New-Bytes': String(ds.newBytes),
      'Access-Control-Expose-Headers': 'X-Mrc-Downsampled, X-Mrc-Orig-Bytes, X-Mrc-New-Bytes',
    }
    if (ds.downsampled) {
      respHeaders['X-Mrc-Downsampled'] = `${ds.origDims.join('x')}->${ds.newDims.join('x')}`
    }
    return new Response(new Uint8Array(ds.buffer), { headers: respHeaders })
  }

  // 5) 原文件内联 / 下载返回
  const ct = guessContentType(fileName, upstreamCt)
  const disposition = mode === 'download' ? 'attachment' : 'inline'
  const encodedName = encodeURIComponent(fileName)
  return new Response(new Uint8Array(buf), {
    headers: {
      'Content-Type': ct,
      'Content-Length': String(buf.length),
      'Content-Disposition': `${disposition}; filename*=UTF-8''${encodedName}`,
      'Cache-Control': 'private, max-age=300',
    },
  })
}

export async function GET(req: Request) {
  try {
    const creds = await readGeniusCreds()
    if (!creds) {
      return NextResponse.json({ ok: false, error: '尚未配置 Genius 凭据' }, { status: 400 })
    }
    const { searchParams } = new URL(req.url)
    const rawPath = searchParams.get('path') || ''
    const mode = searchParams.get('mode') || 'inline'
    const entry = searchParams.get('entry')?.trim() || ''
    const submode = searchParams.get('submode') || 'inline'
    const fullMrc = searchParams.get('full') === '1'
    const fileName = searchParams.get('name')?.trim() || rawPath.split('/').pop() || 'file'
    const cleanPath = sanitizeGeniusImagePath(rawPath)
    if (!cleanPath) {
      return NextResponse.json({ ok: false, error: '非法的文件路径' }, { status: 400 })
    }

    // 顶层文件直接下载：若已缓存则直接流式读盘，否则直接流式透传，不占堆内存
    if (mode === 'download' && !entry) {
      const cacheDir = path.join(process.cwd(), 'db', 'cache', 'genius-files')
      const sha = createHash('sha256').update(cleanPath).digest('hex').slice(0, 24)
      const cachedPath = path.join(cacheDir, `${sha}.bin`)
      const encodedName = encodeURIComponent(fileName)
      const ct = guessContentType(fileName)

      const cachedStat = await fs.stat(cachedPath).catch(() => null)
      if (cachedStat && cachedStat.size > 0) {
        const webStream = Readable.toWeb(createReadStream(cachedPath)) as unknown as ReadableStream
        return new Response(webStream, {
          headers: {
            'Content-Type': ct,
            'Content-Length': String(cachedStat.size),
            'Content-Disposition': `attachment; filename*=UTF-8''${encodedName}`,
          },
        })
      }

      const { url, headers } = buildGeniusUpstream(creds, cleanPath)
      const upstream = await fetch(url, { method: 'GET', headers, cache: 'no-store' })
      if (!upstream.ok || !upstream.body) {
        return NextResponse.json({ ok: false, error: `下载文件失败 (HTTP ${upstream.status})` }, { status: upstream.status })
      }
      const respHeaders: Record<string, string> = {
        'Content-Type': guessContentType(fileName, upstream.headers.get('content-type') || ''),
        'Content-Disposition': `attachment; filename*=UTF-8''${encodedName}`,
      }
      const cl = upstream.headers.get('content-length')
      if (cl) respHeaders['Content-Length'] = cl
      return new Response(upstream.body, { headers: respHeaders })
    }

    // 所有预览模式统一走磁盘缓存（首次流式落盘，后续 0ms 复用）
    const cachedFile = await fetchGeniusFileToDiskCache(creds, cleanPath)

    // 1) ZIP 极速列目录：直接 seek 文件末尾 64KB Central Directory，不整包读入内存
    if (mode === 'zip') {
      const { totalFiles, entries } = await listZipEntriesFromFile(cachedFile.filePath, 600)
      return NextResponse.json({
        ok: true,
        kind: 'zip',
        fileName,
        totalFiles,
        fileSize: cachedFile.size,
        cached: cachedFile.cached,
        entries: entries.map(e => ({
          path: e.path,
          name: e.name,
          dir: e.dir,
          size: e.size,
          ext: e.ext,
          previewable: !e.dir && PREVIEWABLE_EXTS.has(e.ext),
        })),
      })
    }

    // 2) ZIP 内单文件按需解压（按 localHeaderOffset 直接定址解压单条目，支持内嵌 MRC 自动降采样与 PPTX 预览）
    if (mode === 'zip_entry' && entry) {
      if (entry.includes('..')) {
        return NextResponse.json({ ok: false, error: '非法的压缩包内路径' }, { status: 400 })
      }
      const { buffer: innerBuf } = await extractZipEntryFromFile(cachedFile.filePath, entry)
      const innerName = entry.split('/').pop() || 'file'
      const innerExt = (innerName.split('.').pop() || '').toLowerCase()
      return handleRenderedBuffer(innerBuf, innerName, innerExt, submode, '', fullMrc)
    }

    // 3) 其他预览模式（图片 / PDF / PPTX / DOCX / XLSX / PDB / MRC）
    const buf = await fs.readFile(cachedFile.filePath)
    const ext = (fileName.split('.').pop() || cleanPath.split('.').pop() || '').toLowerCase()
    return handleRenderedBuffer(buf, fileName, ext, mode, cachedFile.contentType, fullMrc)
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '文件预览代理失败' },
      { status: 500 },
    )
  }
}
