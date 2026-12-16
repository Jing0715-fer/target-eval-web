/**
 * POST /api/projects/[id]/folder（校验要绑定的本地文件夹是否存在且可读）
 * GET  /api/projects/[id]/folder?path=...&sub=...（浏览已绑定本地文件夹的文件树）
 * GET  /api/projects/[id]/folder?path=...&file=...&download=1|0（安全预览或下载目录内的文件）
 *
 * 安全约束：
 * - 仅允许访问绝对路径或相对工作目录的真实存在文件夹；
 * - 任何 sub / file 子路径必须经 path.resolve 校验严格落于 rootDir 内部，杜绝 ../ 路径穿越；
 * - 单层目录最多返回 200 条目，防止超大 Cryo-EM 原始电影目录卡死前端。
 */
import { NextResponse } from 'next/server'
import fs from 'node:fs/promises'
import path from 'node:path'
import { db } from '@/lib/db'

export const dynamic = 'force-dynamic'

const MAX_ENTRIES = 200
const MAX_READ_BYTES = 100 * 1024 * 1024 // 100 MB 单文件下载上限

const MIME_MAP: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.gif': 'image/gif',
  '.txt': 'text/plain; charset=utf-8',
  '.log': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.tsv': 'text/tab-separated-values; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.star': 'text/plain; charset=utf-8',
  '.pdb': 'text/plain; charset=utf-8',
  '.cif': 'text/plain; charset=utf-8',
  '.mmcif': 'text/plain; charset=utf-8',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.zip': 'application/zip',
}

function normalizeRoot(raw: string): string {
  const cleaned = raw.trim().replace(/^local-dir:\/\//i, '').replace(/^["']|["']$/g, '')
  if (!cleaned) throw new Error('请填写本地文件夹路径')
  return path.resolve(cleaned)
}

function resolveInsideRoot(rootDir: string, rel: string): string {
  const safeRel = rel.replace(/^[/\\]+/, '')
  const target = path.resolve(rootDir, safeRel)
  const relBack = path.relative(rootDir, target)
  if (relBack.startsWith('..') || path.isAbsolute(relBack)) {
    throw new Error('非法路径：禁止访问绑定文件夹以外的目录')
  }
  return target
}

export async function POST(req: Request) {
  try {
    const body = await req.json() as { path?: string }
    const rootDir = normalizeRoot(body.path || '')
    const stat = await fs.stat(rootDir).catch(() => null)
    if (!stat) {
      return NextResponse.json({ ok: false, error: `路径不存在或无权访问：${rootDir}` }, { status: 400 })
    }
    if (!stat.isDirectory()) {
      return NextResponse.json({ ok: false, error: `该路径不是文件夹：${rootDir}` }, { status: 400 })
    }
    const dirents = await fs.readdir(rootDir, { withFileTypes: true })
    let fileCount = 0
    let dirCount = 0
    for (const d of dirents) {
      if (d.name.startsWith('.')) continue
      if (d.isDirectory()) dirCount++
      else fileCount++
    }
    return NextResponse.json({
      ok: true,
      resolvedPath: rootDir,
      fileRef: `local-dir://${rootDir}`,
      fileCount,
      dirCount,
    })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '校验本地文件夹失败' },
      { status: 400 },
    )
  }
}

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { searchParams } = new URL(req.url)
    const rawRoot = searchParams.get('path') || ''
    const sub = searchParams.get('sub') || ''
    const fileRel = searchParams.get('file') || ''
    const download = searchParams.get('download') === '1'

    const { id } = await ctx.params
    const rootDir = normalizeRoot(rawRoot)

    // 白名单校验：仅允许浏览当前项目在数据库中已绑定的 local-dir:// 目录
    const boundRows = await db.projectDeliverable.findMany({
      where: { projectId: id, fileRef: { startsWith: 'local-dir://' } },
      select: { fileRef: true },
    })
    const allowedRoots = boundRows
      .map(r => r.fileRef)
      .filter((v): v is string => Boolean(v))
      .map(v => {
        try { return normalizeRoot(v) } catch { return '' }
      })
      .filter(Boolean)
    const isAllowed = allowedRoots.some(allowed => {
      const rel = path.relative(allowed, rootDir)
      return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
    })
    if (!isAllowed) {
      return NextResponse.json(
        { ok: false, error: '该本地目录尚未绑定到当前项目交付物，禁止访问' },
        { status: 403 },
      )
    }

    const rootStat = await fs.stat(rootDir).catch(() => null)
    if (!rootStat || !rootStat.isDirectory()) {
      return NextResponse.json({ ok: false, error: `绑定的本地文件夹不可访问：${rootDir}` }, { status: 404 })
    }

    // 单文件预览或下载模式
    if (fileRel) {
      const targetFile = resolveInsideRoot(rootDir, fileRel)
      const fStat = await fs.stat(targetFile).catch(() => null)
      if (!fStat || !fStat.isFile()) {
        return NextResponse.json({ ok: false, error: '文件不存在' }, { status: 404 })
      }
      if (fStat.size > MAX_READ_BYTES) {
        return NextResponse.json(
          { ok: false, error: `文件过大（${(fStat.size / 1024 / 1024).toFixed(1)} MB > 100 MB），请直接从本地文件管理器打开` },
          { status: 413 },
        )
      }
      const data = await fs.readFile(targetFile)
      const ext = path.extname(targetFile).toLowerCase()
      const contentType = MIME_MAP[ext] || 'application/octet-stream'
      const isInline = !download && ['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.svg', '.gif', '.txt', '.log', '.md', '.csv', '.json', '.star', '.pdb', '.cif'].includes(ext)
      const dispName = encodeURIComponent(path.basename(targetFile))
      return new Response(data, {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'Content-Disposition': `${isInline ? 'inline' : 'attachment'}; filename*=UTF-8''${dispName}`,
          'Cache-Control': 'private, max-age=60',
        },
      })
    }

    // 目录列表浏览模式
    const currentDir = sub ? resolveInsideRoot(rootDir, sub) : rootDir
    const curStat = await fs.stat(currentDir).catch(() => null)
    if (!curStat || !curStat.isDirectory()) {
      return NextResponse.json({ ok: false, error: '子目录不存在' }, { status: 404 })
    }

    const dirents = await fs.readdir(currentDir, { withFileTypes: true })
    const visible = dirents.filter(d => !d.name.startsWith('.'))
    const truncated = visible.length > MAX_ENTRIES
    const slice = visible.slice(0, MAX_ENTRIES)

    const entries = await Promise.all(
      slice.map(async d => {
        const full = path.join(currentDir, d.name)
        const relPath = path.relative(rootDir, full).replace(/\\/g, '/')
        const st = await fs.stat(full).catch(() => null)
        return {
          name: d.name,
          relPath,
          isDir: d.isDirectory(),
          size: st && !d.isDirectory() ? st.size : 0,
          mtime: st ? st.mtime.toISOString().slice(0, 16).replace('T', ' ') : '',
          ext: d.isDirectory() ? '' : path.extname(d.name).toLowerCase(),
        }
      }),
    )

    entries.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1
      return a.name.localeCompare(b.name, 'zh-CN')
    })

    return NextResponse.json({
      ok: true,
      rootPath: rootDir,
      currentSub: path.relative(rootDir, currentDir).replace(/\\/g, '/'),
      totalCount: visible.length,
      truncated,
      entries,
    })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '读取本地文件夹失败' },
      { status: 400 },
    )
  }
}
