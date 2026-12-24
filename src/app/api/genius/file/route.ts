/**
 * GET /api/genius/file?path=<oss_path>&mode=inline|download|text|pptx|pptx_pdf|zip|zip_entry&entry=<inner>&name=<fileName>
 * 安全的 Genius 只读文件/图片/文档/PPTX/ZIP/3D结构(PDB/CIF/MRC)预览代理：
 * - 白名单前缀校验 + 磁盘缓存（LRU 2 GB 上限）+ 并发去重
 * - 大文件直接流式读盘返回，SVG 内联附加 sandbox CSP 防 XSS
 */
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream, promises as fs } from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web'
import { NextResponse } from 'next/server'
import mammoth from 'mammoth'
import * as XLSX from 'xlsx'
import { normalizeGeniusBaseUrl } from '@/lib/genius/client'
import { readGeniusCreds } from '@/lib/genius/creds'
import { convertPptxToPdf, getCachedPptxPdfFile, pruneCacheDir, sanitizeGeniusImagePath } from '@/lib/genius/file-utils'
import { downsampleMrcForPreview } from '@/lib/projects/mrc-downsample'
import { parsePptxPositionedDeck } from '@/lib/projects/pptx-layout'
import { extractZipEntryFromFile, listZipEntriesFromFile } from '@/lib/projects/zip-fast'

type GeniusCredsObj = NonNullable<Awaited<ReturnType<typeof readGeniusCreds>>>

export const dynamic = 'force-dynamic'
export const maxDuration = 180

const PREVIEWABLE_EXTS = new Set([
  'pdf', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'bmp',
  'docx', 'xlsx', 'xls', 'csv', 'txt', 'md', 'json', 'tsv', 'log',
  'pptx', 'pdb', 'ent', 'cif', 'mmcif', 'mrc', 'map', 'ccp4',
])

const MRC_EXTS = new Set(['mrc', 'map', 'ccp4'])
const MAX_PREVIEW_CACHE_BYTES = 350 * 1024 * 1024 // 单文件 350 MB 预览上限
const MAX_CACHE_DIR_BYTES = 2 * 1024 * 1024 * 1024 // 缓存目录 2 GB LRU 上限
const MRC_PREVIEW_CACHE_DIR = path.join(process.cwd(), 'db', 'cache', 'mrc-preview')

const globalForFileRoute = globalThis as unknown as {
  __geniusFileInflight?: Map<string, Promise<{ filePath: string; size: number; contentType: string }>>
  __geniusZipListCache?: Map<string, { totalFiles: number; entries: Awaited<ReturnType<typeof listZipEntriesFromFile>>['entries'] }>
}
const inflightDownloads = (globalForFileRoute.__geniusFileInflight ??= new Map())
const zipListCache = (globalForFileRoute.__geniusZipListCache ??= new Map())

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
        void pruneCacheDir(cacheDir, MAX_CACHE_DIR_BYTES)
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

async function handleRenderedBuffer(
  buf: Buffer,
  fileName: string,
  ext: string,
  mode: string,
  upstreamCt = '',
  fullMrc = false,
  cacheKeyHint?: string,
): Promise<Response> {
  if (mode === 'pptx_pdf') {
    if (ext !== 'pptx') {
      return NextResponse.json({ ok: false, error: '仅支持 .pptx 转 PDF 预览' }, { status: 415 })
    }
    const pdfBuf = await convertPptxToPdf(buf, cacheKeyHint)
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
        'Cache-Control': 'private, max-age=1800',
      },
    })
  }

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

  const ct = guessContentType(fileName, upstreamCt)
  const disposition = mode === 'download' ? 'attachment' : 'inline'
  const encodedName = encodeURIComponent(fileName)
  const headers: Record<string, string> = {
    'Content-Type': ct,
    'Content-Length': String(buf.length),
    'Content-Disposition': `${disposition}; filename*=UTF-8''${encodedName}`,
    'Cache-Control': 'private, max-age=300',
    'X-Content-Type-Options': 'nosniff',
  }
  if (ct.includes('svg')) {
    headers['Content-Security-Policy'] = "default-src 'none'; sandbox"
  }
  return new Response(new Uint8Array(buf), { headers })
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
            'X-Content-Type-Options': 'nosniff',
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
        'X-Content-Type-Options': 'nosniff',
      }
      const cl = upstream.headers.get('content-length')
      if (cl) respHeaders['Content-Length'] = cl
      return new Response(upstream.body, { headers: respHeaders })
    }

    const cachedFile = await fetchGeniusFileToDiskCache(creds, cleanPath)
    const pathSha = createHash('sha256').update(cleanPath).digest('hex').slice(0, 20)
    const pathSizeKey = `p_${pathSha}_${cachedFile.size}`

    if (mode === 'zip') {
      let zipInfo = zipListCache.get(pathSizeKey)
      if (!zipInfo) {
        zipInfo = await listZipEntriesFromFile(cachedFile.filePath, 600)
        if (zipListCache.size >= 60) {
          const oldest = zipListCache.keys().next().value
          if (oldest) zipListCache.delete(oldest)
        }
        zipListCache.set(pathSizeKey, zipInfo)
      }
      const { totalFiles, entries } = zipInfo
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

    if (mode === 'zip_entry' && entry) {
      if (entry.includes('..')) {
        return NextResponse.json({ ok: false, error: '非法的压缩包内路径' }, { status: 400 })
      }
      const { buffer: innerBuf } = await extractZipEntryFromFile(cachedFile.filePath, entry)
      const innerName = entry.split('/').pop() || 'file'
      const innerExt = (innerName.split('.').pop() || '').toLowerCase()
      return handleRenderedBuffer(innerBuf, innerName, innerExt, submode, '', fullMrc)
    }

    const ext = (fileName.split('.').pop() || cleanPath.split('.').pop() || '').toLowerCase()

    // 零内存快速路径 1：PPTX→PDF 已在磁盘缓存时直接流式输出，避免将 10-50 MB PPTX 整包读入堆内存
    if (mode === 'pptx_pdf' && ext === 'pptx') {
      const hitPdf = await getCachedPptxPdfFile(pathSizeKey)
      if (hitPdf) {
        const pdfName = encodeURIComponent(fileName.replace(/\.pptx$/i, '.pdf'))
        const webStream = Readable.toWeb(
          createReadStream(/* turbopackIgnore: true */ hitPdf.filePath),
        ) as unknown as ReadableStream
        return new Response(webStream, {
          headers: {
            'Content-Type': 'application/pdf',
            'Content-Length': String(hitPdf.size),
            'Content-Disposition': `inline; filename*=UTF-8''${pdfName}`,
            'Cache-Control': 'private, max-age=1800',
          },
        })
      }
    }

    // 零内存快速路径 2：MRC 128³ 降采样结果已在磁盘缓存时直接流式输出，避免再次把 100-350 MB 原图读入内存
    if (mode === 'inline' && MRC_EXTS.has(ext) && !fullMrc) {
      const mrcFastPath = path.join(MRC_PREVIEW_CACHE_DIR, `${pathSizeKey}_128.mrc`)
      const mrcMetaPath = path.join(MRC_PREVIEW_CACHE_DIR, `${pathSizeKey}_128.json`)
      const [mrcStat, metaRaw] = await Promise.all([
        fs.stat(/* turbopackIgnore: true */ mrcFastPath).catch(() => null),
        fs.readFile(/* turbopackIgnore: true */ mrcMetaPath, 'utf-8').catch(() => null),
      ])
      if (mrcStat && mrcStat.size >= 1024 && metaRaw) {
        try {
          const meta = JSON.parse(metaRaw) as { downsampled?: boolean; dimsLabel?: string; origBytes?: number; newBytes?: number }
          const encodedName = encodeURIComponent(fileName)
          const respHeaders: Record<string, string> = {
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(mrcStat.size),
            'Content-Disposition': `inline; filename*=UTF-8''${encodedName}`,
            'Cache-Control': 'private, max-age=1800',
            'X-Mrc-Orig-Bytes': String(meta.origBytes ?? cachedFile.size),
            'X-Mrc-New-Bytes': String(meta.newBytes ?? mrcStat.size),
            'Access-Control-Expose-Headers': 'X-Mrc-Downsampled, X-Mrc-Orig-Bytes, X-Mrc-New-Bytes',
          }
          if (meta.downsampled && meta.dimsLabel) {
            respHeaders['X-Mrc-Downsampled'] = meta.dimsLabel
          }
          const webStream = Readable.toWeb(
            createReadStream(/* turbopackIgnore: true */ mrcFastPath),
          ) as unknown as ReadableStream
          return new Response(webStream, { headers: respHeaders })
        } catch { /* fallback to compute */ }
      }
    }

    // 无需服务端二次转换的直出内联文件（图片/PDF/全量MRC等）：流式读盘返回，避免整包读入 Node 堆内存
    const needsTransform =
      mode === 'pptx_pdf' ||
      mode === 'pptx' ||
      mode === 'text' ||
      (mode === 'inline' && MRC_EXTS.has(ext) && !fullMrc)

    if (!needsTransform) {
      const ct = guessContentType(fileName, cachedFile.contentType)
      const encodedName = encodeURIComponent(fileName)
      const headers: Record<string, string> = {
        'Content-Type': ct,
        'Content-Length': String(cachedFile.size),
        'Content-Disposition': `inline; filename*=UTF-8''${encodedName}`,
        'Cache-Control': 'private, max-age=1800',
        'X-Content-Type-Options': 'nosniff',
      }
      if (ct.includes('svg')) {
        headers['Content-Security-Policy'] = "default-src 'none'; sandbox"
      }
      const webStream = Readable.toWeb(
        createReadStream(/* turbopackIgnore: true */ cachedFile.filePath),
      ) as unknown as ReadableStream
      return new Response(webStream, { headers })
    }

    const buf = await fs.readFile(/* turbopackIgnore: true */ cachedFile.filePath)
    if (mode === 'inline' && MRC_EXTS.has(ext) && !fullMrc) {
      const ds = await downsampleMrcForPreview(buf, 128)
      if (ds.downsampled) {
        const mrcFastPath = path.join(MRC_PREVIEW_CACHE_DIR, `${pathSizeKey}_128.mrc`)
        const mrcMetaPath = path.join(MRC_PREVIEW_CACHE_DIR, `${pathSizeKey}_128.json`)
        void fs.mkdir(MRC_PREVIEW_CACHE_DIR, { recursive: true })
          .then(() => Promise.all([
            fs.writeFile(/* turbopackIgnore: true */ mrcFastPath, ds.buffer),
            fs.writeFile(
              /* turbopackIgnore: true */ mrcMetaPath,
              JSON.stringify({
                downsampled: true,
                dimsLabel: `${ds.origDims.join('x')}->${ds.newDims.join('x')}`,
                origBytes: ds.origBytes,
                newBytes: ds.newBytes,
              }),
            ),
          ]))
          .catch(() => undefined)
      }
      const encodedName = encodeURIComponent(fileName)
      const respHeaders: Record<string, string> = {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(ds.buffer.length),
        'Content-Disposition': `inline; filename*=UTF-8''${encodedName}`,
        'Cache-Control': 'private, max-age=1800',
        'X-Mrc-Orig-Bytes': String(ds.origBytes),
        'X-Mrc-New-Bytes': String(ds.newBytes),
        'Access-Control-Expose-Headers': 'X-Mrc-Downsampled, X-Mrc-Orig-Bytes, X-Mrc-New-Bytes',
      }
      if (ds.downsampled) {
        respHeaders['X-Mrc-Downsampled'] = `${ds.origDims.join('x')}->${ds.newDims.join('x')}`
      }
      return new Response(new Uint8Array(ds.buffer), { headers: respHeaders })
    }
    return handleRenderedBuffer(buf, fileName, ext, mode, cachedFile.contentType, fullMrc, pathSizeKey)
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '文件预览代理失败' },
      { status: 500 },
    )
  }
}
