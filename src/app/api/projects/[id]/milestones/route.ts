/**
 * POST /api/projects/[id]/milestones
 * DELETE /api/projects/[id]/milestones?milestoneId=...
 */
import { NextResponse } from 'next/server'
import { addProjectMilestone, deleteProjectMilestone, getProjectDetail } from '@/lib/projects/service'
import type { MilestoneParams } from '@/lib/projects/constants'

export const dynamic = 'force-dynamic'

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params
    const body = await req.json() as {
      stage?: string
      title?: string
      status?: string
      owner?: string
      params?: MilestoneParams
      notes?: string
      lessonsLearned?: string
      recordedAt?: string
    }
    if (!body.title?.trim()) {
      return NextResponse.json({ ok: false, error: '请填写实验节点标题' }, { status: 400 })
    }
    await addProjectMilestone(id, {
      stage: body.stage || 'expression',
      title: body.title,
      status: body.status,
      owner: body.owner,
      params: body.params,
      notes: body.notes,
      lessonsLearned: body.lessonsLearned,
      recordedAt: body.recordedAt,
    })
    const project = await getProjectDetail(id)
    return NextResponse.json({ ok: true, project })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '新增实验节点失败' },
      { status: 500 },
    )
  }
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params
    const { searchParams } = new URL(req.url)
    const milestoneId = searchParams.get('milestoneId')?.trim()
    if (!milestoneId) {
      return NextResponse.json({ ok: false, error: '缺少 milestoneId' }, { status: 400 })
    }
    await deleteProjectMilestone(id, milestoneId)
    const project = await getProjectDetail(id)
    return NextResponse.json({ ok: true, project })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '删除实验节点失败' },
      { status: 500 },
    )
  }
}
