/**
 * GET  /api/projects/[id]/constructs/from-eval?jobId=<optional>
 *      预览从项目关联 TargetEval 评估报告/知识库推导出的构建体推荐矩阵（截短域/跨膜边界/优先宿主）
 * POST /api/projects/[id]/constructs/from-eval
 *      将用户勾选（或默认全部未重复）的推荐构建体批量写入 ProjectConstruct 并同步知识库
 */
import { NextResponse } from 'next/server'
import {
  applyEvalConstructMatrix,
  buildEvalConstructMatrix,
} from '@/lib/projects/eval-to-constructs'
import { getProjectDetail } from '@/lib/projects/service'

export const dynamic = 'force-dynamic'

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id: projectId } = await context.params
    const { searchParams } = new URL(req.url)
    const jobId = searchParams.get('jobId')?.trim() || undefined
    const preview = await buildEvalConstructMatrix(projectId, jobId)
    return NextResponse.json({ ok: true, preview })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '生成评估构建体预览失败' },
      { status: 400 },
    )
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id: projectId } = await context.params
    const body = await req.json().catch(() => ({})) as {
      jobId?: string
      selectedKeys?: string[]
    }

    const preview = await buildEvalConstructMatrix(projectId, body.jobId)
    const keySet = Array.isArray(body.selectedKeys) && body.selectedKeys.length > 0
      ? new Set(body.selectedKeys)
      : null
    const chosen = preview.proposals.filter(p =>
      keySet ? keySet.has(p.key) : !p.alreadyExists,
    )

    const result = await applyEvalConstructMatrix(projectId, chosen)
    const project = await getProjectDetail(projectId)
    return NextResponse.json({
      ok: true,
      ...result,
      project,
    })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '批量写入评估构建体失败' },
      { status: 500 },
    )
  }
}
