/**
 * POST /api/projects/[id]/deliverables
 * PATCH /api/projects/[id]/deliverables（更新交付物状态）
 * DELETE /api/projects/[id]/deliverables?deliverableId=...
 */
import { NextResponse } from 'next/server'
import {
  addProjectDeliverable,
  deleteProjectDeliverable,
  getProjectDetail,
  updateProjectDeliverableStatus,
} from '@/lib/projects/service'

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
    await addProjectDeliverable(id, {
      kind: body.kind || 'other',
      title: body.title,
      version: body.version,
      status: body.status,
      fileRef: body.fileRef,
      notes: body.notes,
      deliveredAt: body.deliveredAt,
    })
    const project = await getProjectDetail(id)
    return NextResponse.json({ ok: true, project })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '新增交付物失败' },
      { status: 500 },
    )
  }
}

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params
    const body = await req.json() as { deliverableId?: string; status?: string }
    if (!body.deliverableId || !body.status) {
      return NextResponse.json({ ok: false, error: '缺少 deliverableId 或 status' }, { status: 400 })
    }
    await updateProjectDeliverableStatus(id, body.deliverableId, body.status)
    const project = await getProjectDetail(id)
    return NextResponse.json({ ok: true, project })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '更新交付物状态失败' },
      { status: 500 },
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
