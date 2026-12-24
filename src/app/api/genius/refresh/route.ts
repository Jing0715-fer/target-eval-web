/**
 * POST /api/genius/refresh
 * - { projectId }：对已绑定 Genius 的单个项目执行一键增量刷新
 * - { all: true }：批量刷新所有已绑定 Genius 的进行中项目
 */
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { mapWithConcurrency } from '@/lib/genius/client'
import { readGeniusCreds } from '@/lib/genius/creds'
import { syncBoundGeniusService } from '@/lib/genius/matcher'
import { ALLOWED_SYNC_FIELDS, type GeniusSyncFieldKey } from '@/lib/genius/sync-diff'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function POST(req: Request) {
  try {
    const creds = await readGeniusCreds()
    if (!creds) {
      return NextResponse.json({ ok: false, needConfig: true, error: '请先配置 Genius LIMS 连接凭据' }, { status: 400 })
    }
    const body = await req.json().catch(() => ({})) as {
      projectId?: string
      all?: boolean
      applyFields?: string[]
    }

    if (body.projectId?.trim()) {
      const applyFields = Array.isArray(body.applyFields)
        ? body.applyFields.filter((f): f is GeniusSyncFieldKey => ALLOWED_SYNC_FIELDS.has(f as GeniusSyncFieldKey))
        : undefined
      const res = await syncBoundGeniusService(
        body.projectId.trim(),
        creds,
        undefined,
        applyFields !== undefined ? { applyFields } : undefined,
      )
      return NextResponse.json({ ok: true, ...res })
    }

    if (body.all) {
      const boundProjects = await db.project.findMany({
        where: {
          geniusServiceId: { not: null },
          stage: { notIn: ['paused'] },
        },
        select: { id: true, code: true, name: true },
        take: 30,
      })
      let synced = 0
      let totalMilestones = 0
      let totalDeliverables = 0
      const errors: string[] = []
      // 有界并发（4 路）批量刷新，速度提升约 3–4x
      await mapWithConcurrency(boundProjects, 4, async p => {
        try {
          const r = await syncBoundGeniusService(p.id, creds)
          synced++
          totalMilestones += r.stats.milestonesAdded
          totalDeliverables += r.stats.deliverablesAdded
        } catch (e) {
          errors.push(`${p.code}: ${e instanceof Error ? e.message : '失败'}`)
        }
      })
      return NextResponse.json({
        ok: true,
        totalBound: boundProjects.length,
        synced,
        totalMilestones,
        totalDeliverables,
        errors,
      })
    }

    return NextResponse.json({ ok: false, error: '请提供 projectId 或 all: true' }, { status: 400 })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '刷新 Genius 数据失败' },
      { status: 500 },
    )
  }
}
