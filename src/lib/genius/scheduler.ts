/**
 * Genius LIMS 后台定时自动增量同步调度器（Phase 7）。
 * - 配置持久化在 db/genius-sync-schedule.json
 * - 单例定时器防重复启动，每次运行增量同步所有已绑定且未暂停的项目
 * - 当检测到新实验动态/交付报告/阶段推进时自动累加 Project.unreadChanges 提醒用户
 */
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { db } from '@/lib/db'
import { ensureKbSchema } from '@/lib/kb/schema-init'
import { readGeniusCreds } from './creds'
import { syncBoundGeniusService } from './matcher'

export interface GeniusScheduleConfig {
  enabled: boolean
  intervalMinutes: number
  lastRunAt: string | null
  lastSummary: string | null
}

const SCHEDULE_FILE = path.join(process.cwd(), 'db', 'genius-sync-schedule.json')

const DEFAULT_CONFIG: GeniusScheduleConfig = {
  enabled: false,
  intervalMinutes: 120,
  lastRunAt: null,
  lastSummary: null,
}

const g = globalThis as unknown as {
  __geniusAutoSyncTimer?: ReturnType<typeof setInterval> | null
  __geniusAutoSyncRunning?: boolean
  __geniusAutoSyncBooted?: boolean
}

export async function readGeniusSchedule(): Promise<GeniusScheduleConfig> {
  try {
    const raw = await fs.readFile(SCHEDULE_FILE, 'utf-8')
    const parsed = JSON.parse(raw) as Partial<GeniusScheduleConfig>
    return {
      enabled: Boolean(parsed.enabled),
      intervalMinutes: Math.max(15, Math.min(1440, Number(parsed.intervalMinutes) || 120)),
      lastRunAt: typeof parsed.lastRunAt === 'string' ? parsed.lastRunAt : null,
      lastSummary: typeof parsed.lastSummary === 'string' ? parsed.lastSummary : null,
    }
  } catch {
    return { ...DEFAULT_CONFIG }
  }
}

async function writeGeniusSchedule(cfg: GeniusScheduleConfig): Promise<void> {
  await fs.mkdir(path.dirname(SCHEDULE_FILE), { recursive: true })
  await fs.writeFile(SCHEDULE_FILE, JSON.stringify(cfg, null, 2), 'utf-8')
}

export async function runScheduledGeniusSync(): Promise<{
  ok: boolean
  synced: number
  totalBound: number
  newChanges: number
  summary: string
}> {
  if (g.__geniusAutoSyncRunning) {
    return { ok: true, synced: 0, totalBound: 0, newChanges: 0, summary: '同步任务正在运行中，已跳过重复触发' }
  }
  g.__geniusAutoSyncRunning = true
  try {
    await ensureKbSchema()
    const creds = await readGeniusCreds()
    if (!creds) {
      return { ok: false, synced: 0, totalBound: 0, newChanges: 0, summary: '未配置 Genius LIMS 凭据' }
    }
    const bound = await db.project.findMany({
      where: { geniusServiceId: { not: null }, stage: { notIn: ['paused'] } },
      select: { id: true, code: true },
      take: 30,
    })
    let synced = 0
    let totalMilestones = 0
    let totalDeliverables = 0
    let totalChanges = 0
    for (const p of bound) {
      try {
        const res = await syncBoundGeniusService(p.id, creds)
        synced++
        totalMilestones += res.stats.milestonesAdded
        totalDeliverables += res.stats.deliverablesAdded
        totalChanges += res.stats.milestonesAdded + res.stats.deliverablesAdded + (res.stats.stageAdvancedTo ? 1 : 0)
      } catch {
        /* 单个失败不影响其他项目 */
      }
    }
    const summary = `同步 ${synced}/${bound.length} 个项目：+${totalMilestones} 动态、+${totalDeliverables} 报告`
    const cfg = await readGeniusSchedule()
    cfg.lastRunAt = new Date().toISOString()
    cfg.lastSummary = summary
    await writeGeniusSchedule(cfg)
    return { ok: true, synced, totalBound: bound.length, newChanges: totalChanges, summary }
  } finally {
    g.__geniusAutoSyncRunning = false
  }
}

function armTimer(cfg: GeniusScheduleConfig) {
  if (g.__geniusAutoSyncTimer) {
    clearInterval(g.__geniusAutoSyncTimer)
    g.__geniusAutoSyncTimer = null
  }
  if (!cfg.enabled) return
  const ms = Math.max(15, cfg.intervalMinutes) * 60_000
  g.__geniusAutoSyncTimer = setInterval(() => {
    void runScheduledGeniusSync().catch(() => undefined)
  }, ms)
  if (typeof g.__geniusAutoSyncTimer.unref === 'function') {
    g.__geniusAutoSyncTimer.unref()
  }
}

export async function ensureGeniusAutoSyncBooted(): Promise<void> {
  if (g.__geniusAutoSyncBooted) return
  g.__geniusAutoSyncBooted = true
  const cfg = await readGeniusSchedule()
  if (cfg.enabled) armTimer(cfg)
}

export async function updateGeniusSchedule(patch: {
  enabled?: boolean
  intervalMinutes?: number
}): Promise<GeniusScheduleConfig> {
  const cur = await readGeniusSchedule()
  const next: GeniusScheduleConfig = {
    ...cur,
    ...(patch.enabled !== undefined ? { enabled: Boolean(patch.enabled) } : {}),
    ...(patch.intervalMinutes !== undefined
      ? { intervalMinutes: Math.max(15, Math.min(1440, Number(patch.intervalMinutes) || 120)) }
      : {}),
  }
  await writeGeniusSchedule(next)
  armTimer(next)
  return next
}
