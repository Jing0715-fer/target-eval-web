/**
 * GET  /api/projects/[id]/constructs/from-eval?jobId=<optional>
 *      预览从项目关联 TargetEval 评估报告/知识库推导出的构建体推荐矩阵（截短域/跨膜边界/优先宿主）
 * POST /api/projects/[id]/constructs/from-eval
 *      将用户勾选（或默认全部未重复）的推荐构建体批量写入 ProjectConstruct 并同步知识库
 */
import { NextResponse } from 'next/server'
import { getOwner } from '@/lib/eval/request-guard'
import {
  applyEvalConstructMatrix,
  buildEvalConstructMatrix,
  type ConstructPurificationRecipe,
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
    const preview = await buildEvalConstructMatrix(projectId, jobId, getOwner(req))
    return NextResponse.json({ ok: true, preview })
  } catch (e) {
    const msg = e instanceof Error ? e.message : '生成评估构建体预览失败'
    const status = msg.includes('不存在或无权访问') ? 404 : 400
    return NextResponse.json({ ok: false, error: msg }, { status })
  }
}

interface CustomConstructSubmission {
  key?: string
  name: string
  targetId?: string
  range?: string
  mutation?: string
  vector?: string
  tag?: string
  host?: string
  sequence?: string
  rationale?: string
  purification?: ConstructPurificationRecipe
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
      customItems?: CustomConstructSubmission[]
      savePurificationPlan?: boolean
    }

    let chosen: CustomConstructSubmission[]
    if (Array.isArray(body.customItems) && body.customItems.length > 0) {
      // 用户在前端勾选并在文献/自动设计方案基础上进行了人工微调
      chosen = body.customItems.filter(it => it && typeof it.name === 'string' && it.name.trim().length > 0)
    } else {
      const preview = await buildEvalConstructMatrix(projectId, body.jobId, getOwner(req))
      const keySet = Array.isArray(body.selectedKeys) && body.selectedKeys.length > 0
        ? new Set(body.selectedKeys)
        : null
      chosen = preview.proposals.filter(p =>
        keySet ? keySet.has(p.key) : !p.alreadyExists,
      )
    }

    const result = await applyEvalConstructMatrix(projectId, chosen, {
      savePurificationPlan: body.savePurificationPlan !== false,
    })
    const project = await getProjectDetail(projectId, getOwner(req))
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
