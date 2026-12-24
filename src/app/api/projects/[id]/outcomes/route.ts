/**
 * GET  /api/projects/[id]/outcomes — 查询项目关联靶点的「本中心实测先验」与历史回流记录
 * POST /api/projects/[id]/outcomes — 按 TargetOutcome v1.0 契约回流湿实验/冷冻制样结果，
 *      自动沉淀 ProjectMilestone + KbChunk，并幂等校准 KbTarget.experienceWeightsJson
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
  parseTargetOutcome,
  type TargetPriorSummary,
} from '@/lib/projects/target-outcome-contract'
import { extractLimsOutcomeDraftsFromMilestones } from '@/lib/genius/outcome-draft'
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

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await ensureKbSchema()
    const { id } = await ctx.params
    const [detail, outcomeChunks] = await Promise.all([
      getProjectDetail(id),
      db.kbChunk.findMany({
        where: {
          entityId: id,
          sourceType: 'project_outcome',
        },
        orderBy: { updatedAt: 'desc' },
        take: 20,
        select: {
          id: true,
          targetId: true,
          title: true,
          content: true,
          metadataJson: true,
          updatedAt: true,
        },
      }),
    ])
    if (!detail) {
      return NextResponse.json({ ok: false, error: '项目不存在' }, { status: 404 })
    }

    const priors = await loadTargetPriors(detail.targetIds)
    const outcomes = outcomeChunks.map(c => ({
      kbChunkId: c.id,
      targetId: c.targetId,
      title: c.title,
      markdown: c.content,
      meta: safeJson<Record<string, unknown>>(c.metadataJson, {}),
      updatedAt: c.updatedAt.toISOString(),
    }))
    const existingRunIds = new Set<string>()
    for (const o of outcomes) {
      const rid = typeof o.meta.externalRunId === 'string' ? o.meta.externalRunId.trim() : ''
      if (rid) existingRunIds.add(rid)
    }
    const limsDrafts = extractLimsOutcomeDraftsFromMilestones(detail, existingRunIds)

    return NextResponse.json({
      ok: true,
      schemaVersion: TARGET_OUTCOME_SCHEMA_VERSION,
      projectId: detail.id,
      projectCode: detail.code,
      targetIds: detail.targetIds,
      priors,
      outcomes,
      limsDrafts,
    })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '读取实测回流记录失败' },
      { status: 500 },
    )
  }
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await ensureKbSchema()
    const { id } = await ctx.params
    const detail = await getProjectDetail(id)
    if (!detail) {
      return NextResponse.json({ ok: false, error: '项目不存在' }, { status: 404 })
    }

    const rawBody = await req.json().catch(() => null)
    const parsed = parseTargetOutcome(rawBody)
    if (!parsed.ok) {
      return NextResponse.json(
        { ok: false, error: `TargetOutcome 契约校验失败：${parsed.error}`, issues: parsed.issues },
        { status: 400 },
      )
    }

    const outcome = parsed.data
    const runKey = outcome.externalRunId || `${outcome.stage}-${Date.now().toString(36)}`
    const kbChunkId = `project:${detail.id}:outcome:${runKey}`

    // 若携带 externalRunId 且已存在相同 chunk，则为幂等更新，避免重复创建里程碑
    const existingChunk = outcome.externalRunId
      ? await db.kbChunk.findUnique({ where: { id: kbChunkId }, select: { id: true } })
      : null

    let milestoneId: string | null = null
    if (!existingChunk) {
      const mPayload = outcomeToMilestonePayload(outcome)
      const created = await addProjectMilestone(detail.id, mPayload)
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
      citationAnchor: `[实测回流:${meta.projectCode}]`,
      title: `实测回流 · ${meta.projectCode} · ${outcome.constructName || outcome.stage}（${outcome.verdict}）`,
      content: markdown,
      metadata: {
        schemaVersion: outcome.schemaVersion,
        projectId: detail.id,
        externalRunId: outcome.externalRunId ?? null,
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
      actor: outcome.operator || detail.owner || '工作台用户',
      actorType: 'ui',
      summary: `项目 ${detail.geniusCode || detail.code} 录入实测回流（${outcome.stage} · ${outcome.verdict}）`,
      diff: {
        projectCode: detail.geniusCode || detail.code,
        kbChunkId,
        stage: outcome.stage,
        verdict: outcome.verdict,
        finalResolutionA: outcome.finalResolutionA ?? null,
        updatedTargets,
        idempotentUpdate: Boolean(existingChunk),
      },
    })

    const [priors, updatedProject] = await Promise.all([
      loadTargetPriors(targetPool),
      getProjectDetail(detail.id),
    ])
    return NextResponse.json({
      ok: true,
      schemaVersion: TARGET_OUTCOME_SCHEMA_VERSION,
      idempotentUpdate: Boolean(existingChunk),
      outcome,
      milestoneId,
      kbChunkId,
      updatedTargets,
      priors,
      project: updatedProject,
    })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '回流湿实验结果失败' },
      { status: 500 },
    )
  }
}
