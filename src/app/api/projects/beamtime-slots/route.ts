/**
 * GET   /api/projects/beamtime-slots — 查询电镜周级机时槽位与负荷冲突
 * POST  /api/projects/beamtime-slots — 新增机时排期槽位（需 admin | pm，记 AuditLog）
 * PATCH /api/projects/beamtime-slots — 释放 / 转派重分配 / 更新状态（需 admin | pm，记 AuditLog）
 */
import { NextRequest, NextResponse } from 'next/server'
import { recordAuditEvent } from '@/lib/projects/audit-log'
import { requireRoleGuard } from '@/lib/projects/role-guard'
import {
  CreateBeamtimeSlotSchema,
  DEFAULT_WEEKLY_CAPACITY_HOURS,
  MICROSCOPE_LABELS,
  PatchBeamtimeSlotSchema,
  computeWeeklyBeamtimeLoads,
} from '@/lib/projects/beamtime-scheduler'
import {
  createBeamtimeSlot,
  getBeamtimeSlotById,
  listBeamtimeSlots,
  updateBeamtimeSlot,
} from '@/lib/projects/beamtime-slots'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams
    const slots = await listBeamtimeSlots({
      microscope: sp.get('microscope'),
      fromWeek: sp.get('fromWeek'),
      toWeek: sp.get('toWeek'),
      limit: 160,
    })
    const weeklyLoads = computeWeeklyBeamtimeLoads(slots, DEFAULT_WEEKLY_CAPACITY_HOURS)
    const overloadedCount = weeklyLoads.filter(w => w.isOverloaded).length

    return NextResponse.json({
      ok: true,
      capacities: DEFAULT_WEEKLY_CAPACITY_HOURS,
      overloadedCount,
      weeklyLoads,
      slots,
    })
  } catch (err) {
    console.error('[GET /api/projects/beamtime-slots] failed:', err)
    return NextResponse.json({ ok: false, error: '读取电镜机时排期失败' }, { status: 500 })
  }
}

export async function POST(req: Request) {
  try {
    const guard = requireRoleGuard(req, {
      allowed: ['admin', 'pm'],
      actionLabel: '排期电镜机时槽位',
    })
    if (!guard.ok) {
      return NextResponse.json(
        { ok: false, error: guard.error, reason: guard.reason },
        { status: guard.status },
      )
    }

    const body = await req.json().catch(() => null)
    const parsed = CreateBeamtimeSlotSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('；') },
        { status: 400 },
      )
    }

    const created = await createBeamtimeSlot({
      microscope: parsed.data.microscope,
      weekStart: parsed.data.weekStart,
      hoursAllocated: parsed.data.hoursAllocated,
      status: parsed.data.status,
      projectId: parsed.data.projectId ?? null,
      sampleReady: parsed.data.sampleReady,
      notes: parsed.data.notes ?? null,
      updatedBy: guard.actor,
    })

    await recordAuditEvent({
      action: 'beamtime.allocate',
      resourceType: 'beamtime_slot',
      resourceId: created.id,
      actor: guard.actor,
      actorType: 'ui',
      summary: `新增 ${MICROSCOPE_LABELS[created.microscope]} ${created.weekStart} 槽位（${created.hoursAllocated}h）`,
      diff: {
        microscope: created.microscope,
        weekStart: created.weekStart,
        hoursAllocated: created.hoursAllocated,
        projectId: created.projectId,
        status: created.status,
      },
    })

    return NextResponse.json({ ok: true, slot: created })
  } catch (err) {
    console.error('[POST /api/projects/beamtime-slots] failed:', err)
    return NextResponse.json({ ok: false, error: '创建机时槽位失败' }, { status: 500 })
  }
}

export async function PATCH(req: Request) {
  try {
    const guard = requireRoleGuard(req, {
      allowed: ['admin', 'pm'],
      actionLabel: '调整或转派电镜机时槽位',
    })
    if (!guard.ok) {
      return NextResponse.json(
        { ok: false, error: guard.error, reason: guard.reason },
        { status: guard.status },
      )
    }

    const body = await req.json().catch(() => null)
    const parsed = PatchBeamtimeSlotSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('；') },
        { status: 400 },
      )
    }

    const existing = await getBeamtimeSlotById(parsed.data.slotId)
    if (!existing) {
      return NextResponse.json({ ok: false, error: '机时槽位不存在' }, { status: 404 })
    }

    if (parsed.data.action === 'release') {
      const updated = await updateBeamtimeSlot(existing.id, {
        status: 'released',
        notes: parsed.data.reason ?? existing.notes,
        updatedBy: guard.actor,
      })
      await recordAuditEvent({
        action: 'beamtime.release',
        resourceType: 'beamtime_slot',
        resourceId: existing.id,
        actor: guard.actor,
        actorType: 'ui',
        summary: `释放 ${MICROSCOPE_LABELS[existing.microscope]} ${existing.weekStart} 槽位（${existing.hoursAllocated}h）`,
        diff: {
          previousProjectId: existing.projectId,
          reason: parsed.data.reason ?? null,
        },
      })
      return NextResponse.json({ ok: true, slot: updated })
    }

    if (parsed.data.action === 'reallocate') {
      const updated = await updateBeamtimeSlot(existing.id, {
        status: 'planned',
        projectId: parsed.data.targetProjectId,
        sampleReady: parsed.data.sampleReady ?? existing.sampleReady,
        notes: parsed.data.notes ?? `由项目 ${existing.projectId ?? '未分配'} 转派`,
        updatedBy: guard.actor,
      })
      await recordAuditEvent({
        action: 'beamtime.reallocate',
        resourceType: 'beamtime_slot',
        resourceId: existing.id,
        actor: guard.actor,
        actorType: 'ui',
        summary: `止损转派 ${MICROSCOPE_LABELS[existing.microscope]} ${existing.weekStart} 槽位（${existing.hoursAllocated}h）`,
        diff: {
          fromProjectId: existing.projectId,
          toProjectId: parsed.data.targetProjectId,
          hoursAllocated: existing.hoursAllocated,
        },
      })
      return NextResponse.json({ ok: true, slot: updated })
    }

    const updated = await updateBeamtimeSlot(existing.id, {
      status: parsed.data.status,
      updatedBy: guard.actor,
    })
    return NextResponse.json({ ok: true, slot: updated })
  } catch (err) {
    console.error('[PATCH /api/projects/beamtime-slots] failed:', err)
    return NextResponse.json({ ok: false, error: '更新机时槽位失败' }, { status: 500 })
  }
}
