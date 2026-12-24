/**
 * GET /api/projects/calibration-drift
 *
 * 自动配对已关联评估作业（EvaluationJob）与已产出湿实验/电镜实测结果的项目，
 * 返回脱敏的全中心预测校准误差（ECE / Brier / Bias）、分家族盲区与高分踩坑清单。
 */
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { ensureKbSchema } from '@/lib/kb/schema-init'
import { safeJson } from '@/lib/kb/chunk-utils'
import {
  classifyProjectBusinessType,
  parseBusinessScope,
  type MilestoneParams,
} from '@/lib/projects/constants'
import { classifyProteinFamily } from '@/lib/projects/center-playbook-matrix'
import {
  computeCalibrationDrift,
  type CalibrationActualOutcome,
  type CalibrationPairInput,
} from '@/lib/projects/calibration-drift'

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

function pickPredictedScore(
  summaryJson: string | null | undefined,
  methodGoal: string | null | undefined,
): { score: number; source: 'cryoem' | 'xray' | 'overall' } | null {
  if (!summaryJson) return null
  const sum = safeJson<Record<string, unknown> | null>(summaryJson, null)
  const scores =
    sum && typeof sum.scores === 'object'
      ? (sum.scores as Record<string, { score?: number }>)
      : null
  if (!scores) return null

  const goalLower = (methodGoal ?? '').toLowerCase()
  const cryoem = typeof scores.cryoem?.score === 'number' && Number.isFinite(scores.cryoem.score) ? scores.cryoem.score : null
  const xray = typeof scores.xray?.score === 'number' && Number.isFinite(scores.xray.score) ? scores.xray.score : null
  const overall = typeof scores.overall?.score === 'number' && Number.isFinite(scores.overall.score) ? scores.overall.score : null

  if (/cryo|冷冻|电镜/.test(goalLower) && cryoem !== null) return { score: cryoem, source: 'cryoem' }
  if (/x-ray|xray|晶体/.test(goalLower) && xray !== null) return { score: xray, source: 'xray' }
  if (overall !== null) return { score: overall, source: 'overall' }
  if (cryoem !== null) return { score: cryoem, source: 'cryoem' }
  if (xray !== null) return { score: xray, source: 'xray' }
  return null
}

export async function GET(req: Request) {
  try {
    await ensureKbSchema()
    const businessScope = parseBusinessScope(new URL(req.url).searchParams.get('businessType'))

    // clientOrg / geniusMetaJson 仅在服务端内存用于商业/自研筛选，绝不输出到响应
    const [projects, targets, outcomeChunks] = await Promise.all([
      db.project.findMany({
        select: {
          id: true,
          code: true,
          geniusCode: true,
          name: true,
          stage: true,
          methodGoal: true,
          clientOrg: true,
          geniusMetaJson: true,
          jobIdsJson: true,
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
      db.kbTarget.findMany({
        select: {
          id: true,
          proteinName: true,
          functionText: true,
          subcellularJson: true,
        },
      }),
      db.kbChunk.findMany({
        where: { sourceType: 'project_outcome' },
        select: {
          entityId: true,
          metadataJson: true,
          content: true,
        },
      }),
    ])

    const allJobIds = [
      ...new Set(
        projects.flatMap(p => safeJson<string[]>(p.jobIdsJson, []).filter(Boolean)),
      ),
    ]

    const jobs =
      allJobIds.length > 0
        ? await db.evaluationJob.findMany({
            where: { id: { in: allJobIds }, status: 'done' },
            select: { id: true, summary: true, createdAt: true },
          })
        : []

    const jobMap = new Map(jobs.map(j => [j.id, j]))
    const targetMap = new Map(
      targets.map(t => [
        t.id.toUpperCase(),
        {
          proteinName: t.proteinName,
          functionText: t.functionText,
          subcellular: safeJson<string[]>(t.subcellularJson, []),
        },
      ]),
    )

    const outcomesByProject = new Map<string, Array<{ verdict: string | null; resA: number | null; content: string }>>()
    for (const c of outcomeChunks) {
      const meta = safeJson<Record<string, unknown>>(c.metadataJson, {})
      if (meta.revoked === true) continue
      const list = outcomesByProject.get(c.entityId) ?? []
      list.push({
        verdict: typeof meta.verdict === 'string' ? meta.verdict : null,
        resA: typeof meta.finalResolutionA === 'number' ? meta.finalResolutionA : null,
        content: c.content,
      })
      outcomesByProject.set(c.entityId, list)
    }

    const pairs: CalibrationPairInput[] = []

    for (const p of projects) {
      if (businessScope !== 'all') {
        const bType = classifyProjectBusinessType({
          geniusMetaJson: p.geniusMetaJson,
          clientOrg: p.clientOrg,
        })
        if (bType !== businessScope) continue
      }
      const jobIds = safeJson<string[]>(p.jobIdsJson, [])
      let picked: { score: number; source: 'cryoem' | 'xray' | 'overall'; evaluatedAt: string } | null = null
      for (const jid of jobIds) {
        const j = jobMap.get(jid)
        if (!j) continue
        const s = pickPredictedScore(j.summary, p.methodGoal)
        if (s) {
          picked = { ...s, evaluatedAt: j.createdAt.toISOString() }
          break
        }
      }
      if (!picked) continue

      let hasSuccess = p.stage === 'delivered' || p.stage === 'structure_solved'
      let hasFailed = false
      let hasPartial = false
      let bestRes: number | null = null
      const failureTags = new Set<string>()

      for (const m of p.milestones) {
        if (m.status === 'succeeded') hasSuccess = true
        if (m.status === 'failed' || m.status === 'blocked') hasFailed = true
        const params = safeJson<MilestoneParams>(m.paramsJson, {})
        if (typeof params.resolutionA === 'number' && Number.isFinite(params.resolutionA)) {
          bestRes = bestRes === null ? params.resolutionA : Math.min(bestRes, params.resolutionA)
        }
        for (const t of extractFailureTags(m.lessonsLearned)) failureTags.add(t)
      }

      for (const o of outcomesByProject.get(p.id) ?? []) {
        if (o.verdict === 'success') hasSuccess = true
        else if (o.verdict === 'partial') hasPartial = true
        else if (o.verdict === 'failed' || o.verdict === 'blocked') hasFailed = true
        if (o.resA !== null) bestRes = bestRes === null ? o.resA : Math.min(bestRes, o.resA)
        for (const t of extractFailureTags(o.content)) failureTags.add(t)
      }

      if (!hasSuccess && !hasFailed && !hasPartial) continue

      const actualOutcome: CalibrationActualOutcome =
        hasSuccess && !hasFailed && !hasPartial
          ? 'succeeded'
          : hasFailed && !hasSuccess && !hasPartial
            ? 'failed'
            : hasSuccess && (p.stage === 'delivered' || p.stage === 'structure_solved')
              ? 'succeeded'
              : 'partial'

      const targetIds = safeJson<string[]>(p.targetIdsJson, [])
        .map(t => t.trim().toUpperCase())
        .filter(Boolean)
      const tInfo = targetIds.length > 0 ? targetMap.get(targetIds[0]) : undefined
      const family = classifyProteinFamily({
        proteinName: tInfo?.proteinName,
        functionText: tInfo?.functionText,
        subcellular: tInfo?.subcellular,
        projectName: p.name,
      })

      pairs.push({
        projectId: p.id,
        projectCode: p.geniusCode || p.code,
        projectName: p.name,
        family,
        methodGoal: p.methodGoal,
        predictedScore: picked.score,
        predictedSource: picked.source,
        actualOutcome,
        bestResolutionA: bestRes,
        failureTags: [...failureTags],
        evaluatedAt: picked.evaluatedAt,
      })
    }

    const report = computeCalibrationDrift(pairs)
    return NextResponse.json({ ok: true, ...report })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '生成评估误差校准报告失败' },
      { status: 500 },
    )
  }
}
