/**
 * GET    /api/kb/notes?targetId=... — 列出知识库中的内部实验记录与评估笔记
 * POST   /api/kb/notes              — 录入内部实验记录（JSON）或上传文档自动解析入库（multipart/form-data）
 * DELETE /api/kb/notes?id=...       — 删除指定内部记录及其检索切块
 */
import { NextResponse } from 'next/server'
import { getOwner } from '@/lib/eval/request-guard'
import {
  createInternalNote,
  deleteInternalNote,
  extractTextFromUploadedFile,
  listInternalNotes,
  type InternalNoteCategory,
  type InternalNoteOutcome,
} from '@/lib/kb/notes'

export const dynamic = 'force-dynamic'

const VALID_CATEGORIES = new Set<InternalNoteCategory>([
  'expression',
  'crystallization',
  'cryoem',
  'negative_result',
  'literature_note',
  'general',
])
const VALID_OUTCOMES = new Set<InternalNoteOutcome>(['success', 'failed', 'in_progress', 'info'])

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url)
    const targetId = searchParams.get('targetId') || undefined
    const limit = Number(searchParams.get('limit') || '50')
    const items = await listInternalNotes({ targetId, limit })
    return NextResponse.json({ ok: true, count: items.length, items })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '获取内部记录失败' },
      { status: 500 },
    )
  }
}

export async function POST(req: Request) {
  try {
    const owner = getOwner(req)
    const ct = req.headers.get('content-type') || ''
    if (ct.includes('multipart/form-data')) {
      const form = await req.formData()
      const file = form.get('file')
      const targetId = String(form.get('targetId') || '').trim() || undefined
      const titleInput = String(form.get('title') || '').trim()
      const catRaw = String(form.get('category') || 'general') as InternalNoteCategory
      const outRaw = String(form.get('outcome') || 'info') as InternalNoteOutcome
      const extraText = String(form.get('content') || '').trim()

      let extracted = ''
      let fileName: string | null = null
      if (file && typeof file !== 'string') {
        if (file.size > 15 * 1024 * 1024) {
          return NextResponse.json({ ok: false, error: '单个文件不能超过 15MB' }, { status: 400 })
        }
        fileName = file.name || 'uploaded.txt'
        const buf = Buffer.from(await file.arrayBuffer())
        const res = await extractTextFromUploadedFile(fileName, buf)
        extracted = res.text
      }
      const content = [extraText, extracted].filter(Boolean).join('\n\n')
      const title = titleInput || (fileName ? fileName.replace(/\.[^.]+$/, '') : '内部实验记录')
      const created = await createInternalNote({
        targetId,
        title,
        content,
        category: VALID_CATEGORIES.has(catRaw) ? catRaw : 'general',
        outcome: VALID_OUTCOMES.has(outRaw) ? outRaw : 'info',
        fileName,
        ownerKey: owner.key,
      })
      return NextResponse.json({ ok: true, ...created })
    }

    const body = await req.json() as {
      targetId?: string
      title?: string
      content?: string
      category?: InternalNoteCategory
      outcome?: InternalNoteOutcome
    }
    const created = await createInternalNote({
      targetId: body.targetId,
      title: String(body.title || ''),
      content: String(body.content || ''),
      category: body.category && VALID_CATEGORIES.has(body.category) ? body.category : 'general',
      outcome: body.outcome && VALID_OUTCOMES.has(body.outcome) ? body.outcome : 'info',
      ownerKey: owner.key,
    })
    return NextResponse.json({ ok: true, ...created })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '保存内部实验记录失败' },
      { status: 400 },
    )
  }
}

export async function DELETE(req: Request) {
  try {
    const { searchParams } = new URL(req.url)
    const id = searchParams.get('id')?.trim()
    if (!id) {
      return NextResponse.json({ ok: false, error: '缺少记录 ID' }, { status: 400 })
    }
    const deleted = await deleteInternalNote(id)
    if (!deleted) {
      return NextResponse.json({ ok: false, error: '记录不存在' }, { status: 404 })
    }
    return NextResponse.json({ ok: true, deletedId: id })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '删除内部记录失败' },
      { status: 500 },
    )
  }
}
