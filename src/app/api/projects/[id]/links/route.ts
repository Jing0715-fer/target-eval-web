/**
 * POST /api/projects/[id]/links（关联已有评估任务 EvaluationJob 或多靶点合并报告 BatchReport 到项目）
 * DELETE /api/projects/[id]/links?jobId=...（解除关联）
 */
import { NextResponse } from 'next/server'
import { getOwner } from '@/lib/eval/request-guard'
import {
  linkBatchReportToProject,
  linkJobsToProject,
  linkJobToProject,
  unlinkJobFromProject,
} from '@/lib/projects/service'

export const dynamic = 'force-dynamic'

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params
    const body = await req.json().catch(() => ({})) as {
      jobId?: string
      jobIds?: string[]
      batchReportId?: string
    }
    const jobId = body.jobId?.trim()
    const batchReportId = body.batchReportId?.trim()
    const jobIds = Array.isArray(body.jobIds)
      ? body.jobIds.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      : []

    if (!jobId && !batchReportId && jobIds.length === 0) {
      return NextResponse.json({ ok: false, error: '请选择要关联的评估任务或合并报告' }, { status: 400 })
    }
    const owner = getOwner(req)

    if (jobIds.length > 0) {
      const result = await linkJobsToProject(id, jobIds, owner)
      if (!result) {
        return NextResponse.json({ ok: false, error: '项目或所选评估任务不存在（或无权关联）' }, { status: 404 })
      }
      return NextResponse.json({
        ok: true,
        project: result.project,
        linkedCount: result.linkedCount,
        skippedCount: result.skippedCount,
      })
    }

    const project = batchReportId
      ? await linkBatchReportToProject(id, batchReportId, owner)
      : await linkJobToProject(id, jobId!, owner)
    if (!project) {
      return NextResponse.json({ ok: false, error: '项目或评估任务不存在（或无权关联）' }, { status: 404 })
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
