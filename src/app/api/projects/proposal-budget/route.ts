/**
 * POST /api/projects/proposal-budget
 *
 * 自动复用中心自定义机时单价（CenterSetting）、同蛋白家族历史实测胜率与
 * 校准漂移偏差（跳过 revoked 切片），输出「乐观 / 基准 / 保守」三档立项报价与周期估算。
 * 权限分级：admin | pm 可查看内部成本与毛利拆分；其余角色仅返回客户安全版。
 */
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { ensureKbSchema } from '@/lib/kb/schema-init'
import { safeJson } from '@/lib/kb/chunk-utils'
import { getCenterRoiConfig } from '@/lib/projects/center-settings'
import { classifyProteinFamily } from '@/lib/projects/center-playbook-matrix'
import { parseRoleHeader } from '@/lib/projects/role'
import { isOutcomeChunkRevoked } from '@/lib/projects/target-outcome-recompute'
import {
  ProposalBudgetInputSchema,
  computeProposalBudget,
  redactProposalForClient,
} from '@/lib/projects/proposal-budget'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  try {
    const rawBody = await req.json().catch(() => null)
    const parsed = ProposalBudgetInputSchema.safeParse(rawBody)
    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          error: parsed.error.issues.map(i => `${i.path.join('.') || 'input'}: ${i.message}`).join('；'),
        },
        { status: 400 },
      )
    }

    await ensureKbSchema()
    const { config: roiConfig } = await getCenterRoiConfig()

    // 聚合中心同蛋白家族有效实测回流胜率（严格跳过已撤销切片，不读取客户敏感字段）
    const outcomeChunks = await db.kbChunk.findMany({
      where: { sourceType: 'project_outcome' },
      select: { title: true, metadataJson: true },
      take: 500,
    })

    let sampleCount = 0
    let winWeight = 0
    for (const chunk of outcomeChunks) {
      const meta = safeJson<Record<string, unknown>>(chunk.metadataJson, {})
      if (isOutcomeChunkRevoked(meta)) continue

      const fam = classifyProteinFamily({
        proteinName: typeof meta.targetName === 'string' ? meta.targetName : chunk.title,
        projectName: typeof meta.projectCode === 'string' ? meta.projectCode : undefined,
        subcellular: [],
      })
      if (fam !== parsed.data.family) continue

      const verdict = typeof meta.verdict === 'string' ? meta.verdict : ''
      if (verdict === 'succeeded') {
        sampleCount += 1
        winWeight += 1
      } else if (verdict === 'partial') {
        sampleCount += 1
        winWeight += 0.5
      } else if (verdict === 'failed') {
        sampleCount += 1
      }
    }

    const familyHistoricalWinRatePct =
      sampleCount >= 3 ? Math.round((winWeight / sampleCount) * 100) : null

    const fullReport = computeProposalBudget({
      targetLabel: parsed.data.targetLabel,
      family: parsed.data.family,
      methodRoute: parsed.data.methodRoute,
      evalScore: parsed.data.evalScore ?? null,
      targetMarginPct: parsed.data.targetMarginPct,
      familyHistoricalWinRatePct,
      familySampleCount: sampleCount,
      roiConfig,
    })

    const role = parseRoleHeader(req)
    const allowInternal = role === 'admin' || role === 'pm'
    const report = allowInternal ? fullReport : redactProposalForClient(fullReport)

    return NextResponse.json({
      ok: true,
      report,
    })
  } catch (err) {
    console.error('[POST /api/projects/proposal-budget] failed:', err)
    return NextResponse.json({ ok: false, error: '计算立项报价与机时预算失败' }, { status: 500 })
  }
}
