/**
 * GET  /api/genius/schedule（获取定时同步配置、默认登录人、未读变更汇总，并确保后台定时器已启动）
 * POST /api/genius/schedule（更新定时/人员过滤/停滞阈值配置，或 action: 'run_now' 立即执行）
 */
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { ensureKbSchema } from '@/lib/kb/schema-init'
import { canManageShareLinks, parseRoleHeader } from '@/lib/projects/role'
import { testGeniusConnection } from '@/lib/genius/client'
import { readGeniusCreds } from '@/lib/genius/creds'
import {
  ensureGeniusAutoSyncBooted,
  readGeniusSchedule,
  runScheduledGeniusSync,
  updateGeniusSchedule,
} from '@/lib/genius/scheduler'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function GET() {
  try {
    await ensureKbSchema()
    await ensureGeniusAutoSyncBooted()
    const [schedule, unreadRows, creds] = await Promise.all([
      readGeniusSchedule(),
      db.project.findMany({
        where: { unreadChanges: { gt: 0 } },
        select: { id: true, code: true, unreadChanges: true },
      }),
      readGeniusCreds(),
    ])
    let defaultPersonName = ''
    if (creds && schedule.personFilters.length === 0) {
      const me = await testGeniusConnection(creds).catch(() => null)
      if (me?.ok && me.profileName && me.profileName !== 'Genius 用户') {
        defaultPersonName = me.profileName
      }
    }
    const totalUnread = unreadRows.reduce((sum, r) => sum + (r.unreadChanges ?? 0), 0)
    return NextResponse.json({
      ok: true,
      schedule,
      defaultPersonName,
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
      autoDiscover?: boolean
      personFilters?: string[]
      staleDaysThreshold?: number
    }

    if (body.action === 'run_now') {
      const result = await runScheduledGeniusSync()
      const schedule = await readGeniusSchedule()
      return NextResponse.json({ ok: result.ok, result, schedule }, { status: result.ok ? 200 : 400 })
    }

    if (!canManageShareLinks(parseRoleHeader(req))) {
      return NextResponse.json({ ok: false, error: '仅项目经理或管理员可修改定时同步策略' }, { status: 403 })
    }
    const schedule = await updateGeniusSchedule({
      enabled: body.enabled,
      intervalMinutes: body.intervalMinutes,
      autoDiscover: body.autoDiscover,
      personFilters: body.personFilters,
      staleDaysThreshold: body.staleDaysThreshold,
    })
    return NextResponse.json({ ok: true, schedule })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '更新定时同步配置失败' },
      { status: 500 },
    )
  }
}
