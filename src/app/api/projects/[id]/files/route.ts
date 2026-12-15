/**
 * POST /api/projects/[id]/files（上传交付物/实验质检附件到本地 db/projects/{id}/files/）
 * GET  /api/projects/[id]/files?name=...（安全下载或在线预览附件）
 */
import { NextResponse } from 'next/server'
import fs from 'node:fs/promises'
import path from 'node:path'

export const dynamic = 'force-dynamic'

const MAX_BYTES = 30 * 1024 * 1024 // 30 MB
const ALLOWED_EXTS = new Set([
  '.pdf', '.docx', '.doc', '.pptx', '.ppt', '.xlsx', '.xls', '.csv',
  '.png', '.jpg', '.jpeg', '.webp', '.svg',
  '.txt', '.md', '.json', '.pdb', '.cif', '.mmcif', '.zip', '.gz',
])

const MIME_MAP: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.pdb': 'text/plain; charset=utf-8',
  '.cif': 'text/plain; charset=utf-8',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.zip': 'application/zip',
}

function safeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '')
}

function sanitizeFileName(raw: string): string {
  const base = path.basename(raw).replace(/[\s/\\:*?"<>|]+/g, '_')
  return base.slice(0, 120) || 'attachment'
}

function projectFilesDir(projectId: string): string {
  const pid = safeId(projectId)
  if (!pid) throw new Error('无效项目 ID')
  return path.join(process.cwd(), 'db', 'projects', pid, 'files')
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params
    const form = await req.formData()
    const file = form.get('file')
    if (!(file instanceof File)) {
      return NextResponse.json({ ok: false, error: '请选择要上传的文件' }, { status: 400 })
    }
    if (file.size === 0) {
      return NextResponse.json({ ok: false, error: '文件内容为空' }, { status: 400 })
    }
    if (file.size > MAX_BYTES) {
      return NextResponse.json({ ok: false, error: '单个附件不能超过 30 MB' }, { status: 400 })
    }

    const origName = sanitizeFileName(file.name || 'file')
    const ext = path.extname(origName).toLowerCase()
    if (!ALLOWED_EXTS.has(ext)) {
      return NextResponse.json(
        { ok: false, error: `暂不支持该文件后缀 (${ext || '无后缀'})，支持 PDF/Office/图片/PDB/CIF/ZIP 等` },
        { status: 400 },
      )
    }

    const dir = projectFilesDir(id)
    await fs.mkdir(dir, { recursive: true })
    const stamp = Date.now().toString(36)
    const storedName = `${stamp}_${origName}`
    const fullPath = path.join(dir, storedName)
    const buf = Buffer.from(await file.arrayBuffer())
    await fs.writeFile(fullPath, buf)

    const fileUrl = `/api/projects/${encodeURIComponent(id)}/files?name=${encodeURIComponent(storedName)}`
    return NextResponse.json({
      ok: true,
      fileName: origName,
      storedName,
      size: file.size,
      fileUrl,
    })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '附件上传失败' },
      { status: 500 },
    )
  }
}

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params
    const { searchParams } = new URL(req.url)
    const name = searchParams.get('name')?.trim()
    const download = searchParams.get('download') === '1'
    if (!name) {
      return NextResponse.json({ ok: false, error: '缺少文件名参数' }, { status: 400 })
    }
    const cleanName = path.basename(name)
    if (cleanName !== name || cleanName.includes('..')) {
      return NextResponse.json({ ok: false, error: '非法文件名' }, { status: 400 })
    }

    const fullPath = path.join(projectFilesDir(id), cleanName)
    const data = await fs.readFile(fullPath)
    const ext = path.extname(cleanName).toLowerCase()
    const contentType = MIME_MAP[ext] || 'application/octet-stream'
    const isInline = !download && ['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.txt', '.md', '.json'].includes(ext)
    const dispName = encodeURIComponent(cleanName.replace(/^[a-z0-9]+_/, ''))

    return new Response(data, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Disposition': `${isInline ? 'inline' : 'attachment'}; filename*=UTF-8''${dispName}`,
        'Cache-Control': 'private, max-age=300',
      },
    })
  } catch {
    return NextResponse.json({ ok: false, error: '附件不存在或已被移除' }, { status: 404 })
  }
}
