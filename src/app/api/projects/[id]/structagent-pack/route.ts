/**
 * GET /api/projects/[id]/structagent-pack
 *
 * 导出供 StructAgent / SMART-L4 自动化 SPA 工作流直接消费的 `structagent-prior-pack.v1` JSON。
 * 自动聚合项目未撤销的实测回流标签与偏好条件，严格剥离客户敏感字段与本地路径。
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
import { isOutcomeChunkRevoked } from '@/lib/projects/target-outcome-recompute'
import { buildStructAgentPriorPack } from '@/lib/projects/structagent-bridge'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await ensureKbSchema()
    const { id } = await ctx.params
    const detail = await getProjectDetail(id)
    if (!detail) {
      return NextResponse.json({ ok: false, error: '项目不存在' }, { status: 404 })
    }

    const normalizedTargets = [...new Set(detail.targetIds.map(t => t.trim().toUpperCase()).filter(Boolean))]
    const priors: Record<string, TargetPriorSummary> = {}
    if (normalizedTargets.length > 0) {
      const targetRows = await db.kbTarget.findMany({
        where: { id: { in: normalizedTargets } },
        select: { id: true, experienceWeightsJson: true },
      })
      const tMap = new Map(targetRows.map(r => [r.id, r.experienceWeightsJson]))
      for (const tid of normalizedTargets) {
        const raw = tMap.get(tid)
        priors[tid] = buildTargetPriorSummary(
          raw ? safeJson<KbTargetExperienceWeights | null>(raw, null) : null,
        )
      }
    }

    // 聚合该项目下未撤销实测回流的宿主、去垢剂与失败标签
    const outcomeChunks = await db.kbChunk.findMany({
      where: { entityId: detail.id, sourceType: 'project_outcome' },
      select: { metadataJson: true },
      take: 100,
    })

    const observedHosts: string[] = []
    const observedDetergents: string[] = []
    const observedFailureTags: string[] = []
    let historicalOutcomeCount = 0

    for (const chunk of outcomeChunks) {
      const meta = safeJson<Record<string, unknown>>(chunk.metadataJson, {})
      if (isOutcomeChunkRevoked(meta)) continue
      historicalOutcomeCount += 1

      const snapshot =
        meta.outcomeSnapshot && typeof meta.outcomeSnapshot === 'object'
          ? (meta.outcomeSnapshot as Record<string, unknown>)
          : meta

      const verdict = typeof snapshot.verdict === 'string' ? snapshot.verdict : ''
      if (verdict === 'success' || verdict === 'succeeded' || verdict === 'partial') {
        if (typeof snapshot.expressionHost === 'string' && snapshot.expressionHost.trim()) {
          observedHosts.push(snapshot.expressionHost.trim())
        }
        if (typeof snapshot.detergent === 'string' && snapshot.detergent.trim()) {
          observedDetergents.push(snapshot.detergent.trim())
        }
      }
      if (Array.isArray(snapshot.failureTaxonomy)) {
        for (const tag of snapshot.failureTaxonomy) {
          if (typeof tag === 'string' && tag.trim()) {
            observedFailureTags.push(tag.trim())
          }
        }
      }
    }

    const contract = buildProjectOutcomeContractExport(detail, priors)
    const pack = buildStructAgentPriorPack(contract, {
      observedHosts,
      observedDetergents,
      observedFailureTags,
      historicalOutcomeCount,
    })

    return NextResponse.json({
      ok: true,
      ...pack,
    })
  } catch (err) {
    console.error('[GET /api/projects/[id]/structagent-pack] failed:', err)
    return NextResponse.json({ ok: false, error: '导出 StructAgent 先验任务包失败' }, { status: 500 })
  }
}
