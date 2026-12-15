/**
 * GET  /api/genius/schedule（获取定时同步配置 + 未读变更汇总，并确保后台定时器已启动）
 * POST /api/genius/schedule（更新定时配置，或 action: 'run_now' 立即触发全量增量同步）
 */
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { ensureKbSchema } from '@/lib/kb/schema-init'
import {
  ensureGeniusAutoSyncBooted,
  readGeniusSchedule,
  runScheduledGeniusSync,
  updateGeniusSchedule,
} from '@/lib/genius/scheduler'

export const dynamic = 'force-dynamic'
export const maxDuration = 90

export async function GET() {
  try {
    await ensureKbSchema()
    await ensureGeniusAutoSyncBooted()
    const [schedule, unreadRows] = await Promise.all([
      readGeniusSchedule(),
      db.project.findMany({
        where: { unreadChanges: { gt: 0 } },
        select: { id: true, code: true, unreadChanges: true },
      }),
    ])
    const totalUnread = unreadRows.reduce((sum, r) => sum + (r.unreadChanges ?? 0), 0)
    return NextResponse.json({
      ok: true,
      schedule,
      totalUnread,
      unreadProjects: unreadRows,
    })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '读取定时同步配置失败' },
      { status: 500 },
    )
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({})) as {
      action?: 'run_now' | 'update'
      enabled?: boolean
      intervalMinutes?: number
    }

    if (body.action === 'run_now') {
      const result = await runScheduledGeniusSync()
      const schedule = await readGeniusSchedule()
      return NextResponse.json({ ok: result.ok, result, schedule }, { status: result.ok ? 200 : 400 })
    }

    const schedule = await updateGeniusSchedule({
      enabled: body.enabled,
      intervalMinutes: body.intervalMinutes,
    })
    return NextResponse.json({ ok: true, schedule })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '更新定时同步配置失败' },
      { status: 500 },
    )
  }
}
