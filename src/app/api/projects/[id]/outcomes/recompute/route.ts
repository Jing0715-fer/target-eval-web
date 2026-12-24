/**
 * POST /api/projects/[id]/outcomes/recompute
 *
 * 一键按未撤销实测回流全量重算该项目关联靶点的 KbTarget.experienceWeightsJson。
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
      actionLabel: '全量重算靶点经验权重',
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

    const recomputed = await recomputeTargetExperienceWeightsInDb(detail.targetIds)

    await recordAuditEvent({
      action: 'outcome.recompute',
      resourceType: 'project',
      resourceId: detail.id,
      actor: guard.actor || detail.owner || '工作台用户',
      actorType: 'ui',
      summary: `全量重算项目 ${detail.geniusCode || detail.code} 关联靶点经验权重（${recomputed.length} 个靶点）`,
      diff: {
        projectCode: detail.geniusCode || detail.code,
        recomputed,
      },
    })

    const priors: Record<string, TargetPriorSummary> = {}
    const normalizedIds = [...new Set(detail.targetIds.map(t => t.trim().toUpperCase()).filter(Boolean))]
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
      recomputed,
      priors,
    })
  } catch (err) {
    console.error('[POST /api/projects/[id]/outcomes/recompute] failed:', err)
    return NextResponse.json({ ok: false, error: '重算靶点经验权重失败' }, { status: 500 })
  }
}
