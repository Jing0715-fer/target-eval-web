/**
 * 项目工作台 · 产能排期甘特图与周度负荷热力带纯函数引擎（Phase 9A）。
 * 支持按负责人 / 技术路线 / 阶段分组，叠加 Genius LIMS 节点进度与延期偏差。
 */
import { STAGE_MAP } from './constants'
import { computeProjectRisks, type ProjectRiskItem, type RiskInputProject } from './risk'

export type GanttGroupBy = 'owner' | 'method' | 'stage'
export type GanttWindowWeeks = 4 | 8 | 12
export type GanttLoadLevel = 'idle' | 'normal' | 'tight' | 'overload'
export type GanttBarStatus = 'overdue' | 'blocked' | 'due_soon' | 'normal' | 'delivered' | 'paused'

export interface CapacityGanttProjectInput extends RiskInputProject {
  id: string
  code: string
  name: string
  clientOrg?: string | null
  owner?: string | null
  methodGoal?: string | null
  priority?: string
  startDate?: string | null
  deliveredAt?: string | null
  geniusServiceId?: string | null
}

export interface GanttNodeMarker {
  id: string
  serviceCode: string
  name: string
  status: string
  dateLabel: string
  positionPct: number
  isDone: boolean
  isDelayed: boolean
  varianceDays: number | null
}

export interface GanttProjectBar {
  id: string
  code: string
  name: string
  owner: string
  methodLabel: string
  stage: string
  stageLabel: string
  startMs: number
  endMs: number
  startLabel: string
  endLabel: string
  estimatedDue: boolean
  leftPct: number
  widthPct: number
  clippedLeft: boolean
  clippedRight: boolean
  status: GanttBarStatus
  isActive: boolean
  isHighRisk: boolean
  risks: ProjectRiskItem[]
  nodeMarkers: GanttNodeMarker[]
}

export interface GanttWeekBucket {
  index: number
  weekStartMs: number
  weekEndMs: number
  label: string
  rangeLabel: string
  isCurrentWeek: boolean
  activeCount: number
  loadLevel: GanttLoadLevel
}

export interface GanttLane {
  key: string
  label: string
  activeCount: number
  highRiskCount: number
  peakLoad: number
  weeklyLoads: GanttWeekBucket[]
  bars: GanttProjectBar[]
}

export interface CapacityGanttModel {
  windowStartMs: number
  windowEndMs: number
  todayPct: number | null
  weeks: GanttWeekBucket[]
  lanes: GanttLane[]
  totalVisible: number
  peakWeeklyLoad: number
  overloadedWeekCount: number
}

export interface BuildCapacityGanttOptions {
  groupBy?: GanttGroupBy
  windowWeeks?: GanttWindowWeeks
  activeOnly?: boolean
  riskOnly?: boolean
  staleDaysThreshold?: number
  nowMs?: number
}

const DAY_MS = 24 * 60 * 60 * 1000
const WEEK_MS = 7 * DAY_MS

export function classifyGanttMethod(methodGoal: string | null | undefined): string {
  const m = (methodGoal ?? '').trim()
  if (!m) return '未标明路线'
  const lower = m.toLowerCase()
  const hasCryo = /cryo|冷冻|电镜|spa|负染|ns-em/.test(lower)
  const hasXray = /x-ray|xray|晶体|crystal/.test(lower)
  if (hasCryo && hasXray) return 'Cryo-EM / X-ray 双路线'
  if (hasCryo) return 'Cryo-EM 冷冻电镜'
  if (hasXray) return 'X-ray 晶体学'
  if (/表达|纯化|蛋白|purif|express/.test(lower)) return '蛋白表达与纯化'
  return '其他结构路线'
}

function parseDateMs(raw: string | null | undefined): number | null {
  if (!raw) return null
  const t = Date.parse(raw)
  return Number.isFinite(t) ? t : null
}

function startOfIsoWeekMs(ms: number): number {
  const d = new Date(ms)
  const utcDay = d.getUTCDay() // 0 = Sun, 1 = Mon, ...
  const diffToMon = (utcDay + 6) % 7
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - diffToMon)
}

function fmtShortDate(ms: number): string {
  const d = new Date(ms)
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(d.getUTCDate()).padStart(2, '0')
  return `${mm}/${dd}`
}

function fmtIsoDate(ms: number): string {
  const d = new Date(ms)
  const yyyy = d.getUTCFullYear()
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(d.getUTCDate()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}`
}

function classifyLoad(count: number, tightAt: number, overloadAt: number): GanttLoadLevel {
  if (count <= 0) return 'idle'
  if (count >= overloadAt) return 'overload'
  if (count >= tightAt) return 'tight'
  return 'normal'
}

function resolveBarStatus(stage: string, risks: ProjectRiskItem[]): GanttBarStatus {
  if (stage === 'delivered') return 'delivered'
  if (stage === 'paused') return 'paused'
  if (risks.some(r => r.kind === 'overdue')) return 'overdue'
  if (risks.some(r => r.kind === 'blocked')) return 'blocked'
  if (risks.some(r => r.kind === 'due_soon')) return 'due_soon'
  return 'normal'
}

function extractNodeMarkers(
  project: CapacityGanttProjectInput,
  windowStartMs: number,
  windowSpanMs: number,
  nowMs: number,
): GanttNodeMarker[] {
  const services = project.geniusMeta?.services
  if (!Array.isArray(services) || services.length === 0) return []

  const markers: GanttNodeMarker[] = []
  for (const svc of services) {
    const nodes = Array.isArray(svc.nodes) ? svc.nodes : []
    for (const node of nodes) {
      const targetDateRaw = node.actualDeliveredDate || node.plannedDueDate || node.endedAt || node.deadline || node.plannedStartDate
      const targetMs = parseDateMs(targetDateRaw)
      if (targetMs === null) continue
      if (targetMs < windowStartMs || targetMs > windowStartMs + windowSpanMs) continue

      const isDone = /完成|结束|已交付|done|finish/i.test(String(node.status ?? ''))
      const variance = typeof node.varianceDays === 'number' && Number.isFinite(node.varianceDays)
        ? node.varianceDays
        : null
      const plannedDueMs = parseDateMs(node.plannedDueDate || node.deadline)
      const isDelayed = (variance !== null && variance > 0) || (!isDone && plannedDueMs !== null && plannedDueMs < nowMs)

      const positionPct = Math.max(0, Math.min(100, ((targetMs - windowStartMs) / windowSpanMs) * 100))
      markers.push({
        id: `${svc.serviceId}:${node.id}`,
        serviceCode: svc.code || svc.serviceId,
        name: node.name || '实验节点',
        status: node.status || (isDone ? '已完成' : '进行中'),
        dateLabel: fmtIsoDate(targetMs),
        positionPct: Number(positionPct.toFixed(2)),
        isDone,
        isDelayed,
        varianceDays: variance,
      })
    }
  }
  markers.sort((a, b) => a.positionPct - b.positionPct)
  return markers.slice(0, 12)
}

/**
 * 构建产能排期甘特图模型（时间轴：前 1 周历史缓冲 + 未来 N-1 周前瞻）。
 */
export function buildCapacityGanttModel(
  projects: CapacityGanttProjectInput[],
  opts: BuildCapacityGanttOptions = {},
): CapacityGanttModel {
  const groupBy: GanttGroupBy = opts.groupBy ?? 'owner'
  const windowWeeks: GanttWindowWeeks = opts.windowWeeks ?? 8
  const activeOnly = opts.activeOnly ?? true
  const riskOnly = opts.riskOnly ?? false
  const staleDaysThreshold = opts.staleDaysThreshold ?? 7
  const nowMs = opts.nowMs ?? Date.now()

  const currentWeekStartMs = startOfIsoWeekMs(nowMs)
  // 窗口从上周一开始，便于看清近期刚超期/刚启动的项目
  const windowStartMs = currentWeekStartMs - WEEK_MS
  const windowSpanMs = windowWeeks * WEEK_MS
  const windowEndMs = windowStartMs + windowSpanMs

  const todayPctRaw = ((nowMs - windowStartMs) / windowSpanMs) * 100
  const todayPct = todayPctRaw >= 0 && todayPctRaw <= 100 ? Number(todayPctRaw.toFixed(2)) : null

  const baseWeeks: Array<{ index: number; weekStartMs: number; weekEndMs: number; label: string; rangeLabel: string; isCurrentWeek: boolean }> = []
  for (let i = 0; i < windowWeeks; i++) {
    const ws = windowStartMs + i * WEEK_MS
    const we = ws + WEEK_MS - 1
    baseWeeks.push({
      index: i,
      weekStartMs: ws,
      weekEndMs: we,
      label: fmtShortDate(ws),
      rangeLabel: `${fmtShortDate(ws)} – ${fmtShortDate(ws + 6 * DAY_MS)}`,
      isCurrentWeek: ws === currentWeekStartMs,
    })
  }

  const globalWeekCounts = new Array<number>(windowWeeks).fill(0)
  const laneMap = new Map<string, { label: string; bars: GanttProjectBar[]; weekCounts: number[]; activeCount: number; highRiskCount: number }>()

  for (const p of projects) {
    const isClosed = p.stage === 'delivered' || p.stage === 'paused'
    const isActive = !isClosed
    if (activeOnly && isClosed) continue

    const risks = computeProjectRisks(p, staleDaysThreshold, nowMs)
    const isHighRisk = risks.some(r => r.severity === 'high')
    if (riskOnly && risks.length === 0) continue

    const parsedStart = parseDateMs(p.startDate)
    const parsedDue = parseDateMs(p.dueDate)
    const parsedDelivered = parseDateMs(p.deliveredAt)
    const parsedUpdated = parseDateMs(p.updatedAt)

    let startMs = parsedStart ?? (parsedDue !== null ? parsedDue - 21 * DAY_MS : parsedUpdated ?? nowMs)
    let estimatedDue = false
    let endMs: number
    if (p.stage === 'delivered' && parsedDelivered !== null) {
      endMs = parsedDelivered
    } else if (parsedDue !== null) {
      endMs = parsedDue
    } else {
      endMs = startMs + 28 * DAY_MS
      estimatedDue = true
    }
    if (endMs < startMs + DAY_MS) {
      endMs = startMs + 3 * DAY_MS
    }

    // 仅展示与当前窗口有交集的项目；若已超期但仍在进行中，拉一条延伸至今日的可见条
    const effectiveEndMs = isActive && endMs < nowMs ? Math.max(endMs, nowMs) : endMs
    if (effectiveEndMs < windowStartMs || startMs > windowEndMs) {
      continue
    }

    const clippedLeft = startMs < windowStartMs
    const clippedRight = effectiveEndMs > windowEndMs
    const clampedStart = Math.max(windowStartMs, startMs)
    const clampedEnd = Math.min(windowEndMs, effectiveEndMs)

    const leftPct = Number((((clampedStart - windowStartMs) / windowSpanMs) * 100).toFixed(2))
    const rawWidthPct = ((clampedEnd - clampedStart) / windowSpanMs) * 100
    const widthPct = Number(Math.max(2.2, Math.min(100 - leftPct, rawWidthPct)).toFixed(2))

    const owner = p.owner?.trim() || '未指派'
    const methodLabel = classifyGanttMethod(p.methodGoal)
    const stageMeta = STAGE_MAP.get(p.stage)
    const stageLabel = stageMeta?.short || p.stage

    let laneKey: string
    let laneLabel: string
    if (groupBy === 'owner') {
      laneKey = owner
      laneLabel = owner
    } else if (groupBy === 'method') {
      laneKey = methodLabel
      laneLabel = methodLabel
    } else {
      laneKey = p.stage
      laneLabel = stageLabel
    }

    let lane = laneMap.get(laneKey)
    if (!lane) {
      lane = {
        label: laneLabel,
        bars: [],
        weekCounts: new Array<number>(windowWeeks).fill(0),
        activeCount: 0,
        highRiskCount: 0,
      }
      laneMap.set(laneKey, lane)
    }

    const bar: GanttProjectBar = {
      id: p.id,
      code: p.code,
      name: p.name,
      owner,
      methodLabel,
      stage: p.stage,
      stageLabel,
      startMs,
      endMs,
      startLabel: fmtIsoDate(startMs),
      endLabel: fmtIsoDate(endMs),
      estimatedDue,
      leftPct,
      widthPct,
      clippedLeft,
      clippedRight,
      status: resolveBarStatus(p.stage, risks),
      isActive,
      isHighRisk,
      risks,
      nodeMarkers: extractNodeMarkers(p, windowStartMs, windowSpanMs, nowMs),
    }

    lane.bars.push(bar)
    if (isActive) lane.activeCount++
    if (isHighRisk) lane.highRiskCount++

    if (isActive) {
      for (let i = 0; i < windowWeeks; i++) {
        const w = baseWeeks[i]
        if (startMs <= w.weekEndMs && effectiveEndMs >= w.weekStartMs) {
          lane.weekCounts[i]++
          globalWeekCounts[i]++
        }
      }
    }
  }

  const weeks: GanttWeekBucket[] = baseWeeks.map((w, i) => ({
    ...w,
    activeCount: globalWeekCounts[i],
    loadLevel: classifyLoad(globalWeekCounts[i], 4, 7),
  }))

  const lanes: GanttLane[] = [...laneMap.entries()]
    .map(([key, l]) => {
      l.bars.sort((a, b) => {
        if (a.isHighRisk !== b.isHighRisk) return a.isHighRisk ? -1 : 1
        return a.startMs - b.startMs
      })
      const weeklyLoads: GanttWeekBucket[] = baseWeeks.map((w, i) => ({
        ...w,
        activeCount: l.weekCounts[i],
        loadLevel: classifyLoad(l.weekCounts[i], 3, 5),
      }))
      const peakLoad = l.weekCounts.reduce((m, c) => (c > m ? c : m), 0)
      return {
        key,
        label: l.label,
        activeCount: l.activeCount,
        highRiskCount: l.highRiskCount,
        peakLoad,
        weeklyLoads,
        bars: l.bars,
      }
    })
    .sort((a, b) => {
      if (b.highRiskCount !== a.highRiskCount) return b.highRiskCount - a.highRiskCount
      if (b.peakLoad !== a.peakLoad) return b.peakLoad - a.peakLoad
      return b.bars.length - a.bars.length
    })

  const peakWeeklyLoad = globalWeekCounts.reduce((m, c) => (c > m ? c : m), 0)
  const overloadedWeekCount = weeks.filter(w => w.loadLevel === 'overload').length
  const totalVisible = lanes.reduce((sum, l) => sum + l.bars.length, 0)

  return {
    windowStartMs,
    windowEndMs,
    todayPct,
    weeks,
    lanes,
    totalVisible,
    peakWeeklyLoad,
    overloadedWeekCount,
  }
}
