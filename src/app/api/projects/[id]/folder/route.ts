/**
 * POST /api/projects/[id]/folder（校验要绑定的本地文件夹是否存在、可读且在服务端白名单根内）
 * GET  /api/projects/[id]/folder?path=...&sub=...（浏览已绑定本地文件夹的文件树）
 * GET  /api/projects/[id]/folder?path=...&file=...&download=1|0（安全预览或下载目录内的文件）
 *
 * 安全约束：
 * - 服务端必须配置 ALLOWED_LOCAL_ROOTS 白名单根目录（未配置时默认拒绝）；
 * - GET 必须同时满足：路径落在服务端 ALLOWED_LOCAL_ROOTS 内 AND 落在当前项目已绑定 local-dir:// 交付物内；
 * - 所有 rootDir / sub / file 均经 fs.realpath 校验，杜绝 ../ 与 symlink/junction 逃逸；
 * - SVG 强制 attachment + CSP sandbox，禁止在同源上下文执行脚本。
 */
import { NextResponse } from 'next/server'
import fs from 'node:fs/promises'
import path from 'node:path'
import { db } from '@/lib/db'
import {
  LocalDirPolicyError,
  assertAllowedLocalDir,
  isPathWithinRoot,
  resolveInsideRealRoot,
} from '@/lib/projects/local-dir'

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

const SAFE_INLINE_EXTS = new Set([
  '.pdf', '.png', '.jpg', '.jpeg', '.webp', '.gif',
  '.txt', '.log', '.md', '.csv', '.json', '.star', '.pdb', '.cif',
])

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params
    const project = await db.project.findUnique({ where: { id }, select: { id: true } })
    if (!project) {
      return NextResponse.json({ ok: false, error: '项目不存在' }, { status: 404 })
    }

    const body = await req.json().catch(() => ({})) as { path?: string }
    const realRootDir = await assertAllowedLocalDir(body.path || '')
    const stat = await fs.stat(realRootDir).catch(() => null)
    if (!stat || !stat.isDirectory()) {
      return NextResponse.json({ ok: false, error: `该路径不是文件夹：${realRootDir}` }, { status: 400 })
    }

    const dirents = await fs.readdir(realRootDir, { withFileTypes: true })
    let fileCount = 0
    let dirCount = 0
    for (const d of dirents) {
      if (d.name.startsWith('.')) continue
      if (d.isDirectory()) dirCount++
      else fileCount++
    }
    return NextResponse.json({
      ok: true,
      resolvedPath: realRootDir,
      fileRef: `local-dir://${realRootDir}`,
      fileCount,
      dirCount,
    })
  } catch (e) {
    const status = e instanceof LocalDirPolicyError ? e.status : 400
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '校验本地文件夹失败' },
      { status },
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
    // 1) 服务端白名单根校验（fail-closed）+ realpath 归一化
    const realRootDir = await assertAllowedLocalDir(rawRoot)

    // 2) 项目交付物绑定交集校验：同时要求已绑定到当前项目
    const boundRows = await db.projectDeliverable.findMany({
      where: { projectId: id, fileRef: { startsWith: 'local-dir://' } },
      select: { fileRef: true },
    })
    const boundRealRoots: string[] = []
    for (const row of boundRows) {
      if (!row.fileRef) continue
      try {
        boundRealRoots.push(await assertAllowedLocalDir(row.fileRef))
      } catch {
        // 忽略已失效或不在服务端白名单内的旧交付物绑定
      }
    }
    const isBoundToProject = boundRealRoots.some(allowed => isPathWithinRoot(allowed, realRootDir))
    if (!isBoundToProject) {
      return NextResponse.json(
        { ok: false, error: '该本地目录尚未绑定到当前项目交付物，禁止访问' },
        { status: 403 },
      )
    }

    const rootStat = await fs.stat(realRootDir).catch(() => null)
    if (!rootStat || !rootStat.isDirectory()) {
      return NextResponse.json({ ok: false, error: `绑定的本地文件夹不可访问：${realRootDir}` }, { status: 404 })
    }

    // 单文件预览或下载模式
    if (fileRel) {
      const targetFile = await resolveInsideRealRoot(realRootDir, fileRel)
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
      // .svg 强制 attachment 且加 CSP sandbox，避免同源 XSS
      const isInline = !download && SAFE_INLINE_EXTS.has(ext)
      const dispName = encodeURIComponent(path.basename(targetFile))
      const headers: Record<string, string> = {
        'Content-Type': contentType,
        'Content-Disposition': `${isInline ? 'inline' : 'attachment'}; filename*=UTF-8''${dispName}`,
        'Cache-Control': 'private, max-age=60',
        'X-Content-Type-Options': 'nosniff',
      }
      if (ext === '.svg') {
        headers['Content-Security-Policy'] = "default-src 'none'; sandbox"
      }
      return new Response(data, { status: 200, headers })
    }

    // 目录列表浏览模式
    const currentDir = sub ? await resolveInsideRealRoot(realRootDir, sub) : realRootDir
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
        const relPath = path.relative(realRootDir, full).replace(/\\/g, '/')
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
      rootPath: realRootDir,
      currentSub: path.relative(realRootDir, currentDir).replace(/\\/g, '/'),
      totalCount: visible.length,
      truncated,
      entries,
    })
  } catch (e) {
    const status = e instanceof LocalDirPolicyError ? e.status : 400
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '读取本地文件夹失败' },
      { status },
    )
  }
}
