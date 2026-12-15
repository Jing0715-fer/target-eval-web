/**
 * POST /api/projects/[id]/links（关联已有评估任务 EvaluationJob 到项目）
 * DELETE /api/projects/[id]/links?jobId=...（解除关联）
 */
import { NextResponse } from 'next/server'
import { linkJobToProject, unlinkJobFromProject } from '@/lib/projects/service'

export const dynamic = 'force-dynamic'

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params
    const body = await req.json() as { jobId?: string }
    const jobId = body.jobId?.trim()
    if (!jobId) {
      return NextResponse.json({ ok: false, error: '请选择要关联的评估任务' }, { status: 400 })
    }
    const project = await linkJobToProject(id, jobId)
    if (!project) {
      return NextResponse.json({ ok: false, error: '项目或评估任务不存在' }, { status: 404 })
    }
    return NextResponse.json({ ok: true, project })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '关联评估任务失败' },
      { status: 500 },
    )
  }
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params
    const { searchParams } = new URL(req.url)
    const jobId = searchParams.get('jobId')?.trim()
    if (!jobId) {
      return NextResponse.json({ ok: false, error: '缺少 jobId' }, { status: 400 })
    }
    const project = await unlinkJobFromProject(id, jobId)
    if (!project) {
      return NextResponse.json({ ok: false, error: '项目不存在' }, { status: 404 })
    }
    return NextResponse.json({ ok: true, project })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '解除关联失败' },
      { status: 500 },
    )
  }
}
