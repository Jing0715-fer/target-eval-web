/**
 * Phase 20D — TargetOutcome 实测回流软撤销与 KbTarget.experienceWeightsJson 确定性重算引擎
 *
 * 通过从零态按时间正序重放所有未撤销（revoked !== true）的 project_outcome KbChunk，
 * 彻底消除增量权重漂移与脏数据污染风险。
 */
import { db } from '@/lib/db'
import { ensureKbSchema } from '@/lib/kb/schema-init'
import { safeJson } from '@/lib/kb/chunk-utils'
import type { KbTargetExperienceWeights } from './retrospective'
import {
  mergeOutcomeIntoExperienceWeights,
  parseTargetOutcome,
  type OutcomeProjectMeta,
  type TargetOutcomeV1,
} from './target-outcome-contract'
import {
  OUTCOME_STAGES,
  OUTCOME_VERDICTS,
  TARGET_OUTCOME_SCHEMA_VERSION,
} from './target-outcome-schema'

export function isOutcomeChunkRevoked(meta: Record<string, unknown> | null | undefined): boolean {
  return meta?.revoked === true
}

export interface RecomputeOutcomeRecord {
  meta: OutcomeProjectMeta
  outcome: TargetOutcomeV1
  updatedAt?: string | null
}

/**
 * 从 KbChunk（metadataJson + content）还原结构化 TargetOutcomeV1：
 * - 新版回流优先直接读取 metadata.outcomeSnapshot；
 * - 历史回流自动从 metadata 与 Markdown 内容中降级重建，确保全量可重算。
 */
export function reconstructOutcomeFromChunk(chunk: {
  targetId: string | null
  content: string
  metadataJson: string | null
}): TargetOutcomeV1 | null {
  const meta = safeJson<Record<string, unknown>>(chunk.metadataJson, {})
  if (isOutcomeChunkRevoked(meta)) return null

  if (meta.outcomeSnapshot && typeof meta.outcomeSnapshot === 'object') {
    const parsed = parseTargetOutcome(meta.outcomeSnapshot)
    if (parsed.ok) return parsed.data
  }

  const rawStage = typeof meta.stage === 'string' ? meta.stage : 'cryo_screen'
  const stage = (OUTCOME_STAGES as readonly string[]).includes(rawStage)
    ? (rawStage as TargetOutcomeV1['stage'])
    : 'cryo_screen'

  const rawVerdict = typeof meta.verdict === 'string' ? meta.verdict : 'partial'
  const verdict = (OUTCOME_VERDICTS as readonly string[]).includes(rawVerdict)
    ? (rawVerdict as TargetOutcomeV1['verdict'])
    : 'partial'

  const hostMatch = chunk.content.match(/表达宿主[：:]\s*([^\n\r]+)/)
  const detMatch = chunk.content.match(/去垢剂\/膜体系[：:]\s*([^\n\r]+)/)

  const fallback = parseTargetOutcome({
    schemaVersion: TARGET_OUTCOME_SCHEMA_VERSION,
    externalRunId: typeof meta.externalRunId === 'string' ? meta.externalRunId : undefined,
    targetId: chunk.targetId ?? undefined,
    stage,
    verdict,
    expressionHost:
      typeof meta.expressionHost === 'string'
        ? meta.expressionHost
        : hostMatch?.[1]?.trim(),
    detergent:
      typeof meta.detergent === 'string'
        ? meta.detergent
        : detMatch?.[1]?.trim(),
    finalResolutionA:
      typeof meta.finalResolutionA === 'number' && Number.isFinite(meta.finalResolutionA)
        ? meta.finalResolutionA
        : undefined,
    gridScreeningVerdict:
      typeof meta.gridScreeningVerdict === 'string' ? meta.gridScreeningVerdict : undefined,
  })
  return fallback.ok ? fallback.data : null
}

/**
 * 纯函数：按时间正序从零态确定性重放所有有效实测回流，计算最终 KbTargetExperienceWeights。
 * 当有效回流数量为 0 时返回 null（清空该靶点先验权重）。
 */
export function recomputeExperienceWeightsFromOutcomes(
  records: RecomputeOutcomeRecord[],
): KbTargetExperienceWeights | null {
  if (records.length === 0) return null

  const ordered = [...records].sort((a, b) => {
    const ta = a.updatedAt ? Date.parse(a.updatedAt) : 0
    const tb = b.updatedAt ? Date.parse(b.updatedAt) : 0
    return (Number.isFinite(ta) ? ta : 0) - (Number.isFinite(tb) ? tb : 0)
  })

  let acc: KbTargetExperienceWeights | null = null
  for (const rec of ordered) {
    acc = mergeOutcomeIntoExperienceWeights(acc, rec.meta, rec.outcome)
  }
  return acc
}

export interface TargetRecomputeSummary {
  targetId: string
  activeOutcomeCount: number
  cleared: boolean
}

/** 从数据库读取指定靶点的全部未撤销 project_outcome KbChunk，确定性重算并回写 KbTarget.experienceWeightsJson */
export async function recomputeTargetExperienceWeightsInDb(
  targetIds: string[],
): Promise<TargetRecomputeSummary[]> {
  await ensureKbSchema()
  const normalized = [...new Set(targetIds.map(t => t.trim().toUpperCase()).filter(Boolean))]
  if (normalized.length === 0) return []

  const existingTargets = await db.kbTarget.findMany({
    where: { id: { in: normalized } },
    select: { id: true },
  })
  const validTargetIds = existingTargets.map(t => t.id)
  if (validTargetIds.length === 0) return []

  const chunks = await db.kbChunk.findMany({
    where: {
      sourceType: 'project_outcome',
      targetId: { in: validTargetIds },
    },
    orderBy: { updatedAt: 'asc' },
    select: {
      id: true,
      targetId: true,
      entityId: true,
      content: true,
      metadataJson: true,
      updatedAt: true,
    },
  })

  const projectIds = [...new Set(chunks.map(c => c.entityId).filter(Boolean))]
  const projects =
    projectIds.length > 0
      ? await db.project.findMany({
          where: { id: { in: projectIds } },
          select: {
            id: true,
            code: true,
            geniusCode: true,
            name: true,
            methodGoal: true,
            targetIdsJson: true,
          },
        })
      : []
  const projectMap = new Map(projects.map(p => [p.id, p]))

  const recordsByTarget = new Map<string, RecomputeOutcomeRecord[]>()
  for (const tid of validTargetIds) recordsByTarget.set(tid, [])

  for (const chunk of chunks) {
    if (!chunk.targetId) continue
    const outcome = reconstructOutcomeFromChunk(chunk)
    if (!outcome) continue
    const proj = projectMap.get(chunk.entityId)
    const meta: OutcomeProjectMeta = {
      projectId: chunk.entityId,
      projectCode: proj?.geniusCode?.trim() || proj?.code || chunk.entityId,
      projectName: proj?.name || chunk.entityId,
      methodGoal: proj?.methodGoal ?? null,
      targetIds: proj ? safeJson<string[]>(proj.targetIdsJson, [chunk.targetId]) : [chunk.targetId],
    }
    recordsByTarget.get(chunk.targetId)?.push({
      meta,
      outcome,
      updatedAt: chunk.updatedAt.toISOString(),
    })
  }

  const results: TargetRecomputeSummary[] = []
  for (const tid of validTargetIds) {
    const recs = recordsByTarget.get(tid) ?? []
    const nextWeights = recomputeExperienceWeightsFromOutcomes(recs)
    await db.kbTarget.update({
      where: { id: tid },
      data: {
        experienceWeightsJson: nextWeights ? JSON.stringify(nextWeights) : null,
      },
    })
    results.push({
      targetId: tid,
      activeOutcomeCount: recs.length,
      cleared: nextWeights === null,
    })
  }

  return results
}
