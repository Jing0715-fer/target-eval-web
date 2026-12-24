/**
 * GET /api/projects/[id]/outcome-contract
 *
 * 导出项目脱敏后的构建体序列与关联靶点「本中心实测先验」标准 JSON（TargetOutcome v1.0），
 * 供下游 StructAgent / MolVision / CryoSPARC 等工具链直接拉取作为初始化先验。
 */
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { ensureKbSchema } from '@/lib/kb/schema-init'
import { safeJson } from '@/lib/kb/chunk-utils'
import { getProjectDetail } from '@/lib/projects/service'
import type { KbTargetExperienceWeights } from '@/lib/projects/retrospective'
import {
  buildTargetPriorSummary,
  type TargetPriorSummary,
} from '@/lib/projects/target-outcome-contract'
import { buildProjectOutcomeContractExport } from '@/lib/projects/outcome-integration'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

async function loadTargetPriors(targetIds: string[]): Promise<Record<string, TargetPriorSummary>> {
  const normalized = [...new Set(targetIds.map(t => t.trim().toUpperCase()).filter(Boolean))]
  const priors: Record<string, TargetPriorSummary> = {}
  if (normalized.length === 0) return priors

  const rows = await db.kbTarget.findMany({
    where: { id: { in: normalized } },
    select: { id: true, experienceWeightsJson: true },
  })
  const map = new Map(rows.map(r => [r.id, r.experienceWeightsJson]))
  for (const tid of normalized) {
    const raw = map.get(tid)
    const parsed = raw ? safeJson<KbTargetExperienceWeights | null>(raw, null) : null
    priors[tid] = buildTargetPriorSummary(parsed)
  }
  return priors
}

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await ensureKbSchema()
    const { id } = await ctx.params
    const detail = await getProjectDetail(id)
    if (!detail) {
      return NextResponse.json({ ok: false, error: '项目不存在' }, { status: 404 })
    }

    const priors = await loadTargetPriors(detail.targetIds)
    const contract = buildProjectOutcomeContractExport(detail, priors)
    return NextResponse.json({
      ok: true,
      ...contract,
    })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '导出项目先验契约失败' },
      { status: 500 },
    )
  }
}
