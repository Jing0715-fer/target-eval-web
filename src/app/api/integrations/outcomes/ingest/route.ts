/**
 * POST /api/integrations/outcomes/ingest
 *
 * 下游冷冻电镜工具链（StructAgent / MolVision / CryoSPARC / RELION / LIMS）标准实测回推入口：
 * 1. Fail-closed Bearer Token 鉴权（依赖环境变量 INTEGRATION_API_TOKEN）
 * 2. 校验 TargetOutcome v1.0 + 强制 externalRunId 幂等键 + projectId/projectCode 定位
 * 3. 首次回推写入 ProjectMilestone；重复回推按 externalRunId 幂等更新 KbChunk 与 KbTarget 先验权重
 */
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { ensureKbSchema } from '@/lib/kb/schema-init'
import { safeJson, upsertSingleKbChunk } from '@/lib/kb/chunk-utils'
import { addProjectMilestone, getProjectDetail } from '@/lib/projects/service'
import type { KbTargetExperienceWeights } from '@/lib/projects/retrospective'
import {
  TARGET_OUTCOME_SCHEMA_VERSION,
  buildTargetPriorSummary,
  formatOutcomeKbMarkdown,
  mergeOutcomeIntoExperienceWeights,
  outcomeToMilestonePayload,
  type TargetPriorSummary,
} from '@/lib/projects/target-outcome-contract'
import {
  extractTargetOutcomeFromIngest,
  parseIngestOutcomeRequest,
  verifyIntegrationBearerToken,
} from '@/lib/projects/outcome-integration'
import { recordAuditEvent } from '@/lib/projects/audit-log'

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

export async function POST(req: Request) {
  try {
    const auth = verifyIntegrationBearerToken(
      req.headers.get('authorization'),
      process.env.INTEGRATION_API_TOKEN,
    )
    if (!auth.ok) {
      return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status })
    }

    const rawBody = await req.json().catch(() => null)
    const parsed = parseIngestOutcomeRequest(rawBody)
    if (!parsed.ok) {
      return NextResponse.json(
        { ok: false, error: `下游回推契约校验失败：${parsed.error}`, issues: parsed.issues },
        { status: 400 },
      )
    }

    await ensureKbSchema()

    const ingestReq = parsed.data
    let resolvedProjectId: string | null = ingestReq.projectId ?? null
    if (!resolvedProjectId && ingestReq.projectCode) {
      const found = await db.project.findFirst({
        where: {
          OR: [
            { code: ingestReq.projectCode },
            { geniusCode: ingestReq.projectCode },
          ],
        },
        select: { id: true },
      })
      resolvedProjectId = found?.id ?? null
    }

    const detail = resolvedProjectId ? await getProjectDetail(resolvedProjectId) : null
    if (!detail) {
      return NextResponse.json(
        { ok: false, error: '未找到匹配的立项项目，请检查 projectId 或 projectCode' },
        { status: 404 },
      )
    }

    const outcome = extractTargetOutcomeFromIngest(ingestReq)
    const kbChunkId = `project:${detail.id}:outcome:${ingestReq.externalRunId}`

    const existingChunk = await db.kbChunk.findUnique({
      where: { id: kbChunkId },
      select: { id: true },
    })

    let milestoneId: string | null = null
    if (!existingChunk) {
      const mPayload = outcomeToMilestonePayload(outcome)
      const created = await addProjectMilestone(detail.id, {
        ...mPayload,
        owner: mPayload.owner || `集成:${ingestReq.sourceSystem}`,
      })
      milestoneId = created.id
    }

    const targetPool = outcome.targetId
      ? [...new Set([outcome.targetId, ...detail.targetIds])]
      : detail.targetIds

    const existingTargets = targetPool.length > 0
      ? await db.kbTarget.findMany({
          where: { id: { in: targetPool.map(t => t.toUpperCase()) } },
          select: { id: true, experienceWeightsJson: true },
        })
      : []

    const meta = {
      projectId: detail.id,
      projectCode: detail.geniusCode || detail.code,
      projectName: detail.name,
      methodGoal: detail.methodGoal,
      targetIds: targetPool,
    }

    const primaryTargetId = existingTargets[0]?.id ?? null
    const markdown = formatOutcomeKbMarkdown(meta, outcome)

    await upsertSingleKbChunk({
      id: kbChunkId,
      targetId: primaryTargetId,
      entityType: 'project_note',
      entityId: detail.id,
      sourceType: 'project_outcome',
      section: 'wetlab_outcome',
      citationAnchor: `[工具链回推:${ingestReq.sourceSystem}:${meta.projectCode}]`,
      title: `工具链回推(${ingestReq.sourceSystem}) · ${meta.projectCode} · ${outcome.constructName || outcome.stage}（${outcome.verdict}）`,
      content: markdown,
      metadata: {
        schemaVersion: outcome.schemaVersion,
        sourceSystem: ingestReq.sourceSystem,
        projectId: detail.id,
        externalRunId: ingestReq.externalRunId,
        stage: outcome.stage,
        verdict: outcome.verdict,
        finalResolutionA: outcome.finalResolutionA ?? null,
        gridScreeningVerdict: outcome.gridScreeningVerdict ?? null,
        revoked: false,
        outcomeSnapshot: outcome,
      },
    })

    const updatedTargets: string[] = []
    for (const t of existingTargets) {
      const prevWeights = t.experienceWeightsJson
        ? safeJson<KbTargetExperienceWeights | null>(t.experienceWeightsJson, null)
        : null
      const nextWeights = mergeOutcomeIntoExperienceWeights(prevWeights, meta, outcome)
      await db.kbTarget.update({
        where: { id: t.id },
        data: { experienceWeightsJson: JSON.stringify(nextWeights) },
      })
      updatedTargets.push(t.id)
    }

    await recordAuditEvent({
      action: 'outcome.ingest',
      resourceType: 'project',
      resourceId: detail.id,
      actor: `集成:${ingestReq.sourceSystem}`,
      actorType: 'integration',
      summary: `外部工具链 ${ingestReq.sourceSystem} 回推项目 ${detail.geniusCode || detail.code} 实测结果（run=${ingestReq.externalRunId}）`,
      diff: {
        sourceSystem: ingestReq.sourceSystem,
        projectCode: detail.geniusCode || detail.code,
        externalRunId: ingestReq.externalRunId,
        kbChunkId,
        stage: outcome.stage,
        verdict: outcome.verdict,
        finalResolutionA: outcome.finalResolutionA ?? null,
        updatedTargets,
        idempotentUpdate: Boolean(existingChunk),
      },
    })

    const priors = await loadTargetPriors(targetPool)
    return NextResponse.json({
      ok: true,
      schemaVersion: TARGET_OUTCOME_SCHEMA_VERSION,
      sourceSystem: ingestReq.sourceSystem,
      idempotentUpdate: Boolean(existingChunk),
      projectId: detail.id,
      projectCode: detail.geniusCode || detail.code,
      externalRunId: ingestReq.externalRunId,
      milestoneId,
      kbChunkId,
      updatedTargets,
      priors,
    })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '下游工具链回推处理失败' },
      { status: 500 },
    )
  }
}
