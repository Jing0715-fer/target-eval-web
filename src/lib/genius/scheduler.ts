/**
 * Genius LIMS 后台定时自动发现与增量同步调度器（Phase 8 升级）。
 * - 配置持久化在 db/genius-sync-schedule.json
 * - 支持「按人员过滤自动发现并建项」（默认匹配当前登录人及科学家白名单，覆盖研发项目创建人/科学家、服务单参与人/订单运营）
 * - 默认每 60 分钟自动执行，支持停滞预警天数配置（默认 7 天）
 * - 检测到新动态、报告、构建体或阶段推进时累加 Project.unreadChanges 提醒用户
 */
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { db } from '@/lib/db'
import { ensureKbSchema } from '@/lib/kb/schema-init'
import { createProject, type ProjectGeniusMeta } from '@/lib/projects/service'
import { detectGeniusRiskAlerts, mergeGeniusRiskAlerts } from './risk-alerts'
import {
  mapWithConcurrency,
  searchGeniusExperimentProjects,
  searchGeniusServicesPaged,
  testGeniusConnection,
  type GeniusConnConfig,
  type GeniusServiceSummary,
} from './client'
import { readGeniusCreds } from './creds'
import {
  importOrSyncGeniusExperimentProject,
  syncBoundGeniusService,
} from './matcher'

export interface GeniusScheduleConfig {
  enabled: boolean
  intervalMinutes: number
  autoDiscover: boolean
  personFilters: string[]
  staleDaysThreshold: number
  lastRunAt: string | null
  lastSummary: string | null
}

const SCHEDULE_FILE = path.join(process.cwd(), 'db', 'genius-sync-schedule.json')

const DEFAULT_CONFIG: GeniusScheduleConfig = {
  enabled: false,
  intervalMinutes: 60,
  autoDiscover: true,
  personFilters: [],
  staleDaysThreshold: 7,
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
    const filters = Array.isArray(parsed.personFilters)
      ? parsed.personFilters.map(s => String(s).trim()).filter(Boolean)
      : []
    return {
      enabled: Boolean(parsed.enabled),
      intervalMinutes: Math.max(15, Math.min(1440, Number(parsed.intervalMinutes) || 60)),
      autoDiscover: parsed.autoDiscover !== false,
      personFilters: filters,
      staleDaysThreshold: Math.max(1, Math.min(90, Number(parsed.staleDaysThreshold) || 7)),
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

function matchesAnyPerson(haystacks: Array<string | undefined | null>, filters: string[]): boolean {
  if (filters.length === 0) return false
  const joined = haystacks.filter(Boolean).join(' ').toLowerCase()
  if (!joined) return false
  return filters.some(f => joined.includes(f.toLowerCase()))
}

/** 按人员广义过滤自动发现 Genius 新增研发项目与服务单，并幂等建项/同步 */
export async function discoverAndSyncProjectsForPeople(
  creds: GeniusConnConfig,
  personFilters: string[],
): Promise<{
  discoveredCount: number
  syncedCount: number
  syncedProjectIds: string[]
  milestonesAdded: number
  deliverablesAdded: number
  constructsAdded: number
  jobsLinked: number
}> {
  let effectiveFilters = personFilters.map(s => s.trim()).filter(Boolean)
  if (effectiveFilters.length === 0) {
    const me = await testGeniusConnection(creds).catch(() => null)
    if (me?.ok && me.profileName && me.profileName !== 'Genius 用户') {
      effectiveFilters = [me.profileName]
    }
  }
  if (effectiveFilters.length === 0) {
    return { discoveredCount: 0, syncedCount: 0, syncedProjectIds: [], milestonesAdded: 0, deliverablesAdded: 0, constructsAdded: 0, jobsLinked: 0 }
  }

  // 并行扫描进行中研发项目（前 100 条）与进行中实验服务单（前 100 条）
  const [epRes, svcRes] = await Promise.all([
    searchGeniusExperimentProjects(creds, { status: 'active', page: 1, size: 100, forceFresh: true }).catch(() => ({ items: [] })),
    searchGeniusServicesPaged(creds, { status: 'working', page: 1, size: 100, maxPages: 1, forceFresh: true }).catch(() => ({ items: [] })),
  ])

  const matchedEpIds = new Set<string>()
  const standaloneServices: GeniusServiceSummary[] = []

  // 1) 研发项目直接匹配（创建人 / 科学家名单）
  for (const ep of epRes.items) {
    if (matchesAnyPerson([ep.creatorName, ...ep.scientistNames], effectiveFilters)) {
      matchedEpIds.add(ep.id)
    }
  }

  // 2) 服务单广义匹配（owner / orderUsers），归属研发项目的合并到 ep:<id>，否则独立建项
  for (const svc of svcRes.items) {
    if (!matchesAnyPerson([svc.owner, ...svc.orderUsers], effectiveFilters)) continue
    if (svc.experimentProjectId) {
      matchedEpIds.add(svc.experimentProjectId)
    } else {
      standaloneServices.push(svc)
    }
  }

  let discoveredCount = 0
  let syncedCount = 0
  const syncedProjectIds = new Set<string>()
  let milestonesAdded = 0
  let deliverablesAdded = 0
  let constructsAdded = 0
  let jobsLinked = 0

  await mapWithConcurrency([...matchedEpIds].slice(0, 15), 3, async epId => {
    try {
      const existed = await db.project.findFirst({ where: { geniusServiceId: `ep:${epId}` }, select: { id: true } })
      const r = await importOrSyncGeniusExperimentProject(creds, epId)
      if (!existed) discoveredCount++
      syncedCount++
      if (r.project?.id) syncedProjectIds.add(r.project.id)
      milestonesAdded += r.stats.milestonesAdded
      deliverablesAdded += r.stats.deliverablesAdded
      constructsAdded += r.stats.constructsAdded
      jobsLinked += r.stats.jobsLinked ?? 0
    } catch {
      /* 单条失败不阻塞 */
    }
  })

  await mapWithConcurrency(standaloneServices.slice(0, 10), 3, async svc => {
    try {
      let projectId = (await db.project.findFirst({ where: { geniusServiceId: svc.serviceId }, select: { id: true } }))?.id
      if (!projectId) {
        const created = await createProject({
          name: `${svc.name}${svc.code && !svc.name.includes(svc.code) ? ` (${svc.code})` : ''}`,
          clientOrg: svc.customer || undefined,
          clientContact: svc.contactName || undefined,
          owner: svc.owner || undefined,
          stage: svc.suggestedStage,
          methodGoal: /晶体|x-ray/i.test(svc.name) ? 'X-ray' : 'Cryo-EM',
          geniusServiceId: svc.serviceId,
          geniusOrderId: svc.orderId || null,
          geniusCode: svc.code,
          summary: `自动发现自 Genius 服务单 ${svc.code}${svc.contractNo ? `（合同 ${svc.contractNo}）` : ''}`,
        })
        if (!created) return
        projectId = created.id
        discoveredCount++
      }
      const r = await syncBoundGeniusService(projectId, creds, {
        serviceId: svc.serviceId,
        orderId: svc.orderId,
        code: svc.code,
        name: svc.name,
        customer: svc.customer,
        contactName: svc.contactName,
        owner: svc.owner,
        status: svc.status,
      })
      syncedCount++
      syncedProjectIds.add(projectId)
      milestonesAdded += r.stats.milestonesAdded
      deliverablesAdded += r.stats.deliverablesAdded
      constructsAdded += r.stats.constructsAdded
      jobsLinked += r.stats.jobsLinked ?? 0
    } catch {
      /* 单条失败不阻塞 */
    }
  })

  return {
    discoveredCount,
    syncedCount,
    syncedProjectIds: [...syncedProjectIds],
    milestonesAdded,
    deliverablesAdded,
    constructsAdded,
    jobsLinked,
  }
}

export async function runScheduledGeniusSync(): Promise<{
  ok: boolean
  synced: number
  discovered: number
  totalBound: number
  newChanges: number
  summary: string
}> {
  if (g.__geniusAutoSyncRunning) {
    return { ok: true, synced: 0, discovered: 0, totalBound: 0, newChanges: 0, summary: '同步任务正在运行中，已跳过重复触发' }
  }
  g.__geniusAutoSyncRunning = true
  try {
    await ensureKbSchema()
    const creds = await readGeniusCreds()
    if (!creds) {
      return { ok: false, synced: 0, discovered: 0, totalBound: 0, newChanges: 0, summary: '未配置 Genius LIMS 凭据' }
    }
    const cfg = await readGeniusSchedule()

    let discovered = 0
    let totalMilestones = 0
    let totalDeliverables = 0
    let totalConstructs = 0
    let totalJobsLinked = 0
    const alreadySyncedIds = new Set<string>()

    // 1) 若启用按人员自动发现，先发现并同步相关新项目
    if (cfg.autoDiscover) {
      const disc = await discoverAndSyncProjectsForPeople(creds, cfg.personFilters)
      discovered = disc.discoveredCount
      totalMilestones += disc.milestonesAdded
      totalDeliverables += disc.deliverablesAdded
      totalConstructs += disc.constructsAdded
      totalJobsLinked += disc.jobsLinked
      for (const sid of disc.syncedProjectIds) alreadySyncedIds.add(sid)
    }

    // 2) 增量刷新其余已绑定且未暂停的项目（跳过步骤 1 刚同步过的项目，并采用 3 路有界并发）
    const bound = await db.project.findMany({
      where: { geniusServiceId: { not: null }, stage: { notIn: ['paused'] } },
      select: { id: true, code: true },
      take: 40,
    })
    let synced = bound.filter(p => alreadySyncedIds.has(p.id)).length
    let totalChanges = 0
    const remainingBound = bound.filter(p => !alreadySyncedIds.has(p.id))
    await mapWithConcurrency(remainingBound, 3, async p => {
      try {
        const res = await syncBoundGeniusService(p.id, creds)
        synced++
        totalMilestones += res.stats.milestonesAdded
        totalDeliverables += res.stats.deliverablesAdded
        totalConstructs += res.stats.constructsAdded
        totalJobsLinked += res.stats.jobsLinked ?? 0
        totalChanges += res.stats.milestonesAdded + res.stats.deliverablesAdded + res.stats.constructsAdded + (res.stats.stageAdvancedTo ? 1 : 0)
      } catch {
        /* 单个失败不影响其他项目 */
      }
    })

    // 3) Phase 9B：扫描已绑定在研项目的 LIMS 增量风险告警并持久化
    let newAlertsTotal = 0
    const activeBound = await db.project.findMany({
      where: { geniusServiceId: { not: null }, stage: { notIn: ['delivered', 'paused'] } },
      select: { id: true, code: true, name: true, stage: true, dueDate: true, geniusMetaJson: true },
      take: 60,
    })
    for (const p of activeBound) {
      try {
        const meta: ProjectGeniusMeta = p.geniusMetaJson ? JSON.parse(p.geniusMetaJson) : {}
        const detected = detectGeniusRiskAlerts(
          { id: p.id, code: p.code, name: p.name, stage: p.stage, dueDate: p.dueDate, geniusMeta: meta },
          { staleDaysThreshold: cfg.staleDaysThreshold },
        )
        const { alerts, newCount } = mergeGeniusRiskAlerts(meta.riskAlerts, detected)
        const prevJson = JSON.stringify(meta.riskAlerts ?? [])
        const nextJson = JSON.stringify(alerts)
        if (prevJson !== nextJson) {
          const nextMeta: ProjectGeniusMeta = { ...meta, riskAlerts: alerts }
          await db.project.update({
            where: { id: p.id },
            data: {
              geniusMetaJson: JSON.stringify(nextMeta),
              ...(newCount > 0 ? { unreadChanges: { increment: newCount } } : {}),
            },
          })
          newAlertsTotal += newCount
        }
      } catch {
        /* 单个告警扫描异常不影响主同步 */
      }
    }

    const parts = [
      discovered > 0 ? `新发现 ${discovered} 个项目` : '',
      `刷新 ${synced}/${bound.length} 个项目`,
      totalConstructs > 0 ? `+${totalConstructs} 构建体` : '',
      `+${totalMilestones} 动态`,
      `+${totalDeliverables} 交付物`,
      totalJobsLinked > 0 ? `自动关联 ${totalJobsLinked} 份评估` : '',
      newAlertsTotal > 0 ? `新增 ${newAlertsTotal} 条风险告警` : '',
    ].filter(Boolean)
    const summary = parts.join(' · ')

    cfg.lastRunAt = new Date().toISOString()
    cfg.lastSummary = summary
    await writeGeniusSchedule(cfg)
    return { ok: true, synced, discovered, totalBound: bound.length, newChanges: totalChanges + discovered + newAlertsTotal, summary }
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
  autoDiscover?: boolean
  personFilters?: string[]
  staleDaysThreshold?: number
}): Promise<GeniusScheduleConfig> {
  const cur = await readGeniusSchedule()
  const next: GeniusScheduleConfig = {
    ...cur,
    ...(patch.enabled !== undefined ? { enabled: Boolean(patch.enabled) } : {}),
    ...(patch.intervalMinutes !== undefined
      ? { intervalMinutes: Math.max(15, Math.min(1440, Number(patch.intervalMinutes) || 60)) }
      : {}),
    ...(patch.autoDiscover !== undefined ? { autoDiscover: Boolean(patch.autoDiscover) } : {}),
    ...(patch.personFilters !== undefined
      ? { personFilters: patch.personFilters.map(s => s.trim()).filter(Boolean) }
      : {}),
    ...(patch.staleDaysThreshold !== undefined
      ? { staleDaysThreshold: Math.max(1, Math.min(90, Number(patch.staleDaysThreshold) || 7)) }
      : {}),
  }
  await writeGeniusSchedule(next)
  armTimer(next)
  return next
}
