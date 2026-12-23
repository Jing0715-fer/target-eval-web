/**
 * POST /api/projects/[id]/deliverables
 * PATCH /api/projects/[id]/deliverables（支持完整字段编辑及状态切换）
 * DELETE /api/projects/[id]/deliverables?deliverableId=...
 */
import { NextResponse } from 'next/server'
import {
  addProjectDeliverable,
  deleteProjectDeliverable,
  getProjectDetail,
  updateProjectDeliverable,
} from '@/lib/projects/service'
import { LocalDirPolicyError, validateDeliverableFileRef } from '@/lib/projects/local-dir'

export const dynamic = 'force-dynamic'

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params
    const body = await req.json() as {
      kind?: string
      title?: string
      version?: string
      status?: string
      fileRef?: string
      notes?: string
      deliveredAt?: string
    }
    if (!body.title?.trim()) {
      return NextResponse.json({ ok: false, error: '请填写交付物名称' }, { status: 400 })
    }
    const safeFileRef = await validateDeliverableFileRef(body.fileRef)
    await addProjectDeliverable(id, {
      kind: body.kind || 'other',
      title: body.title,
      version: body.version,
      status: body.status,
      fileRef: safeFileRef,
      notes: body.notes,
      deliveredAt: body.deliveredAt,
    })
    const project = await getProjectDetail(id)
    return NextResponse.json({ ok: true, project })
  } catch (e) {
    const status = e instanceof LocalDirPolicyError ? 400 : 500
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '新增交付物失败' },
      { status },
    )
  }
}

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params
    const body = await req.json() as {
      deliverableId?: string
      kind?: string
      title?: string
      version?: string
      status?: string
      fileRef?: string
      notes?: string
    }
    if (!body.deliverableId?.trim()) {
      return NextResponse.json({ ok: false, error: '缺少 deliverableId' }, { status: 400 })
    }
    const safeFileRef = body.fileRef !== undefined ? await validateDeliverableFileRef(body.fileRef) : undefined
    await updateProjectDeliverable(id, body.deliverableId.trim(), {
      kind: body.kind,
      title: body.title,
      version: body.version,
      status: body.status,
      fileRef: safeFileRef,
      notes: body.notes,
    })
    const project = await getProjectDetail(id)
    return NextResponse.json({ ok: true, project })
  } catch (e) {
    const status = e instanceof LocalDirPolicyError ? 400 : 500
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '更新交付物失败' },
      { status },
    )
  }
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params
    const { searchParams } = new URL(req.url)
    const deliverableId = searchParams.get('deliverableId')?.trim()
    if (!deliverableId) {
      return NextResponse.json({ ok: false, error: '缺少 deliverableId' }, { status: 400 })
    }
    await deleteProjectDeliverable(id, deliverableId)
    const project = await getProjectDetail(id)
    return NextResponse.json({ ok: true, project })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '删除交付物失败' },
      { status: 500 },
    )
  }
}
