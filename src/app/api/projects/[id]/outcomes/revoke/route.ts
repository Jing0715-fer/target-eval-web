/**
 * POST /api/projects/[id]/outcomes/revoke
 *
 * 软撤销单条实测回流 KbChunk（保留审计留痕，不物理删除），
 * 随后确定性重算关联 KbTarget.experienceWeightsJson 并记录 AuditLog。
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
import { recomputeTargetExperienceWeightsInDb } from '@/lib/projects/target-outcome-recompute'
import { recordAuditEvent } from '@/lib/projects/audit-log'
import { requireRoleGuard } from '@/lib/projects/role-guard'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const guard = requireRoleGuard(req, {
      allowed: ['admin', 'pm'],
      requireAdminPasscode: true,
      actionLabel: '撤销实测回流并重算经验权重',
    })
    if (!guard.ok) {
      return NextResponse.json(
        { ok: false, error: guard.error, reason: guard.reason },
        { status: guard.status },
      )
    }

    await ensureKbSchema()
    const { id } = await ctx.params
    const detail = await getProjectDetail(id)
    if (!detail) {
      return NextResponse.json({ ok: false, error: '项目不存在' }, { status: 404 })
    }

    const body = (await req.json().catch(() => null)) as {
      kbChunkId?: unknown
      reason?: unknown
      operator?: unknown
    } | null

    const kbChunkId = typeof body?.kbChunkId === 'string' ? body.kbChunkId.trim() : ''
    if (!kbChunkId) {
      return NextResponse.json({ ok: false, error: '缺少 kbChunkId 参数' }, { status: 400 })
    }

    const chunk = await db.kbChunk.findUnique({
      where: { id: kbChunkId },
      select: {
        id: true,
        entityId: true,
        sourceType: true,
        targetId: true,
        title: true,
        metadataJson: true,
      },
    })
    if (!chunk || chunk.entityId !== detail.id || chunk.sourceType !== 'project_outcome') {
      return NextResponse.json({ ok: false, error: '未找到对应的项目实测回流记录' }, { status: 404 })
    }

    const prevMeta = safeJson<Record<string, unknown>>(chunk.metadataJson, {})
    const revokedAt = new Date().toISOString()
    const reason =
      typeof body?.reason === 'string' && body.reason.trim()
        ? body.reason.trim().slice(0, 200)
        : '人工撤销误录/脏数据'
    const operator =
      typeof body?.operator === 'string' && body.operator.trim()
        ? body.operator.trim().slice(0, 60)
        : guard.actor || detail.owner || '工作台用户'

    await db.kbChunk.update({
      where: { id: chunk.id },
      data: {
        metadataJson: JSON.stringify({
          ...prevMeta,
          revoked: true,
          revokedAt,
          revokedReason: reason,
        }),
      },
    })

    const targetPool = chunk.targetId
      ? [...new Set([chunk.targetId, ...detail.targetIds])]
      : detail.targetIds

    const recomputed = await recomputeTargetExperienceWeightsInDb(targetPool)

    await recordAuditEvent({
      action: 'outcome.revoke',
      resourceType: 'project',
      resourceId: detail.id,
      actor: operator,
      actorType: 'ui',
      summary: `撤销项目 ${detail.geniusCode || detail.code} 实测回流并重算靶点经验权重（${chunk.title}）`,
      diff: {
        projectCode: detail.geniusCode || detail.code,
        kbChunkId: chunk.id,
        reason,
        recomputed,
      },
    })

    const priors: Record<string, TargetPriorSummary> = {}
    const normalizedIds = [...new Set(targetPool.map(t => t.trim().toUpperCase()).filter(Boolean))]
    if (normalizedIds.length > 0) {
      const rows = await db.kbTarget.findMany({
        where: { id: { in: normalizedIds } },
        select: { id: true, experienceWeightsJson: true },
      })
      const map = new Map(rows.map(r => [r.id, r.experienceWeightsJson]))
      for (const tid of normalizedIds) {
        const raw = map.get(tid)
        priors[tid] = buildTargetPriorSummary(
          raw ? safeJson<KbTargetExperienceWeights | null>(raw, null) : null,
        )
      }
    }

    return NextResponse.json({
      ok: true,
      kbChunkId: chunk.id,
      revokedAt,
      recomputed,
      priors,
    })
  } catch (err) {
    console.error('[POST /api/projects/[id]/outcomes/revoke] failed:', err)
    return NextResponse.json({ ok: false, error: '撤销实测回流并重算权重失败' }, { status: 500 })
  }
}
