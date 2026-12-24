/**
 * POST /api/eval/pre-eval-gate
 *
 * 在新建靶点评估启动前，检索本中心 KbTarget 实测先验与历史项目踩坑记录，
 * 返回脱敏的 Top-3 相似案例预警与可一键带入评估目标的先验约束建议。
 */
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { ensureKbSchema } from '@/lib/kb/schema-init'
import { safeJson } from '@/lib/kb/chunk-utils'
import type { MilestoneParams } from '@/lib/projects/constants'
import type { KbTargetExperienceWeights } from '@/lib/projects/retrospective'
import { buildTargetPriorSummary } from '@/lib/projects/target-outcome-contract'
import {
  evaluatePreEvalSimilarityGate,
  type GateKbTargetRecord,
  type GateProjectRefRecord,
} from '@/lib/eval/pre-eval-similarity-gate'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function extractFailureTags(text: string | null | undefined): string[] {
  const s = (text ?? '').toLowerCase()
  if (!s) return []
  const tags: string[] = []
  if (/优势取向|preferred[_ ]orientation/.test(s)) tags.push('preferred_orientation')
  if (/聚集|aggregat/.test(s)) tags.push('aggregation')
  if (/降解|proteoly|断裂/.test(s)) tags.push('proteolysis')
  if (/包涵体|不可溶|insoluble/.test(s)) tags.push('insoluble')
  if (/无表达|低表达|no[_ ]expression/.test(s)) tags.push('no_expression')
  if (/冰层|ice[_ ]thickness|ice_issue/.test(s)) tags.push('ice_thickness')
  if (/柔性|flexibil/.test(s)) tags.push('flexibility')
  if (/解离|dissociat/.test(s)) tags.push('ligand_dissociation')
  return tags
}

export async function POST(req: Request) {
  try {
    const rawBody = (await req.json().catch(() => null)) as {
      targetIds?: unknown
      queryText?: unknown
    } | null

    const targetIds = Array.isArray(rawBody?.targetIds)
      ? rawBody.targetIds
          .filter((x): x is string => typeof x === 'string')
          .map(x => x.trim().toUpperCase())
          .filter(Boolean)
          .slice(0, 10)
      : []

    const queryText =
      typeof rawBody?.queryText === 'string' ? rawBody.queryText.trim().slice(0, 500) : ''

    if (targetIds.length === 0 && queryText.length < 3) {
      return NextResponse.json({
        ok: true,
        queriedTargetIds: [],
        inferredFamily: null,
        inferredFamilyLabel: null,
        hasWarnings: false,
        highestRisk: 'none',
        matches: [],
        suggestedConstraintText: null,
      })
    }

    await ensureKbSchema()

    // 严格仅查脱敏字段，绝不查询 clientOrg / clientContact / sharePasscode
    const [kbRows, projectRows] = await Promise.all([
      db.kbTarget.findMany({
        select: {
          id: true,
          proteinName: true,
          geneNamesJson: true,
          functionText: true,
          subcellularJson: true,
          experienceWeightsJson: true,
        },
      }),
      db.project.findMany({
        select: {
          id: true,
          code: true,
          geniusCode: true,
          name: true,
          stage: true,
          targetIdsJson: true,
          milestones: {
            select: {
              status: true,
              paramsJson: true,
              lessonsLearned: true,
            },
          },
        },
      }),
    ])

    const kbTargets: GateKbTargetRecord[] = kbRows.map(r => {
      const weights = r.experienceWeightsJson
        ? safeJson<KbTargetExperienceWeights | null>(r.experienceWeightsJson, null)
        : null
      return {
        targetId: r.id,
        proteinName: r.proteinName,
        geneNames: safeJson<string[]>(r.geneNamesJson, []),
        functionText: r.functionText,
        subcellular: safeJson<string[]>(r.subcellularJson, []),
        prior: buildTargetPriorSummary(weights),
      }
    })

    const projectRefs: GateProjectRefRecord[] = projectRows.map(p => {
      const targetIdsList = safeJson<string[]>(p.targetIdsJson, [])
        .map(t => t.trim().toUpperCase())
        .filter(Boolean)

      let hasFailed = false
      let hasSuccess = false
      let bestRes: number | null = null
      const tags = new Set<string>()

      for (const m of p.milestones) {
        if (m.status === 'failed' || m.status === 'blocked') hasFailed = true
        if (m.status === 'succeeded') hasSuccess = true
        const params = safeJson<MilestoneParams>(m.paramsJson, {})
        if (typeof params.resolutionA === 'number' && Number.isFinite(params.resolutionA)) {
          bestRes = bestRes === null ? params.resolutionA : Math.min(bestRes, params.resolutionA)
        }
        for (const t of extractFailureTags(m.lessonsLearned)) tags.add(t)
      }

      const verdict: GateProjectRefRecord['verdict'] =
        hasFailed && !hasSuccess
          ? 'failed'
          : hasFailed && hasSuccess
            ? 'partial'
            : hasSuccess || p.stage === 'delivered' || p.stage === 'structure_solved'
              ? 'success'
              : 'in_progress'

      return {
        projectId: p.id,
        projectCode: p.geniusCode || p.code,
        projectName: p.name,
        stage: p.stage,
        targetIds: targetIdsList,
        verdict,
        resolutionA: bestRes,
        failureTags: [...tags],
      }
    })

    const result = evaluatePreEvalSimilarityGate({ targetIds, queryText }, kbTargets, projectRefs)
    return NextResponse.json({ ok: true, ...result })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '评估前相似靶点检索失败' },
      { status: 500 },
    )
  }
}
