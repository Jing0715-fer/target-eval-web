/**
 * Phase 22C — 电镜机时槽位排程与止损重分配纯逻辑引擎（零 DB/Node 依赖，前后端安全复用）
 */
import { z } from 'zod'
import type { KillSwitchVerdict } from './microscope-roi-advisor'

export type MicroscopeKind = '200kV_Screening' | '300kV_Krios'

export type BeamtimeSlotStatus = 'planned' | 'confirmed' | 'released' | 'completed'

export const MICROSCOPE_LABELS: Record<MicroscopeKind, string> = {
  '200kV_Screening': '200kV 筛网电镜',
  '300kV_Krios': '300kV Krios 数据收集',
}

export const SLOT_STATUS_LABELS: Record<BeamtimeSlotStatus, string> = {
  planned: '拟排期',
  confirmed: '已锁定',
  released: '已释放',
  completed: '已完成',
}

export const DEFAULT_WEEKLY_CAPACITY_HOURS: Record<MicroscopeKind, number> = {
  '200kV_Screening': 40,
  '300kV_Krios': 120,
}

export const CreateBeamtimeSlotSchema = z.object({
  microscope: z.enum(['200kV_Screening', '300kV_Krios']),
  weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'weekStart 需为 YYYY-MM-DD 格式'),
  hoursAllocated: z.number().finite().min(1).max(168),
  status: z.enum(['planned', 'confirmed', 'released', 'completed']).default('planned'),
  projectId: z.string().trim().min(1).max(120).nullable().optional(),
  sampleReady: z.boolean().default(false),
  notes: z.string().trim().max(300).nullable().optional(),
})

export const PatchBeamtimeSlotSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('release'),
    slotId: z.string().trim().min(1),
    reason: z.string().trim().max(240).optional(),
  }),
  z.object({
    action: z.literal('reallocate'),
    slotId: z.string().trim().min(1),
    targetProjectId: z.string().trim().min(1),
    sampleReady: z.boolean().optional(),
    notes: z.string().trim().max(240).optional(),
  }),
  z.object({
    action: z.literal('update_status'),
    slotId: z.string().trim().min(1),
    status: z.enum(['planned', 'confirmed', 'released', 'completed']),
  }),
])

export interface BeamtimeSlotRecord {
  id: string
  microscope: MicroscopeKind
  weekStart: string
  hoursAllocated: number
  status: BeamtimeSlotStatus
  projectId: string | null
  projectCode?: string | null
  projectName?: string | null
  sampleReady: boolean
  notes: string | null
  updatedBy: string | null
  createdAt: string
  updatedAt: string
}

export interface WeeklyBeamtimeLoad {
  microscope: MicroscopeKind
  weekStart: string
  allocatedHours: number
  capacityHours: number
  utilizationPct: number
  slotCount: number
  isOverloaded: boolean
  isTight: boolean
}

export interface ReallocationCandidateInput {
  projectId: string
  projectCode: string
  projectName: string
  verdict: KillSwitchVerdict
  roiScore: number
  priority: 'high' | 'normal' | 'low'
  sampleReady: boolean
}

export interface RankedReallocationCandidate extends ReallocationCandidateInput {
  rankScore: number
  reason: string
}

function verdictWeight(verdict: KillSwitchVerdict): number {
  switch (verdict) {
    case 'greenlight_beamtime':
      return 100
    case 'monitor':
      return 45
    case 'pivot_before_beamtime':
      return 15
    case 'kill_switch':
      return -1000
  }
}

/** 计算各电镜每周有效排机负荷（自动排除 released 槽位） */
export function computeWeeklyBeamtimeLoads(
  slots: Array<Pick<BeamtimeSlotRecord, 'microscope' | 'weekStart' | 'hoursAllocated' | 'status'>>,
  capacityMap: Record<MicroscopeKind, number> = DEFAULT_WEEKLY_CAPACITY_HOURS,
): WeeklyBeamtimeLoad[] {
  const buckets = new Map<string, { microscope: MicroscopeKind; weekStart: string; hours: number; count: number }>()

  for (const s of slots) {
    if (s.status === 'released') continue
    const key = `${s.microscope}__${s.weekStart}`
    const prev = buckets.get(key)
    if (prev) {
      prev.hours += s.hoursAllocated
      prev.count += 1
    } else {
      buckets.set(key, {
        microscope: s.microscope,
        weekStart: s.weekStart,
        hours: s.hoursAllocated,
        count: 1,
      })
    }
  }

  const out: WeeklyBeamtimeLoad[] = []
  for (const b of buckets.values()) {
    const cap = capacityMap[b.microscope] || DEFAULT_WEEKLY_CAPACITY_HOURS[b.microscope]
    const allocatedHours = Math.round(b.hours * 10) / 10
    const utilizationPct = cap > 0 ? Math.round((allocatedHours / cap) * 100) : 0
    out.push({
      microscope: b.microscope,
      weekStart: b.weekStart,
      allocatedHours,
      capacityHours: cap,
      utilizationPct,
      slotCount: b.count,
      isOverloaded: allocatedHours > cap,
      isTight: utilizationPct >= 80 && allocatedHours <= cap,
    })
  }

  out.sort((a, b) => {
    const wDiff = a.weekStart.localeCompare(b.weekStart)
    if (wDiff !== 0) return wDiff
    return a.microscope.localeCompare(b.microscope)
  })
  return out
}

/** 为被释放/止损的机时槽位推荐 Top-N 顶替候选项目 */
export function rankReallocationCandidates(
  candidates: ReallocationCandidateInput[],
  opts?: { excludeProjectId?: string | null; limit?: number },
): RankedReallocationCandidate[] {
  const limit = Math.max(1, Math.min(10, opts?.limit ?? 3))
  const excludeId = opts?.excludeProjectId?.trim() || null

  const ranked: RankedReallocationCandidate[] = []
  for (const c of candidates) {
    if (excludeId && c.projectId === excludeId) continue
    if (c.verdict === 'kill_switch') continue

    const vScore = verdictWeight(c.verdict)
    const sampleBonus = c.sampleReady ? 35 : 0
    const priorityBonus = c.priority === 'high' ? 20 : c.priority === 'normal' ? 8 : 0
    const rankScore = Math.round(vScore + c.roiScore * 0.6 + sampleBonus + priorityBonus)

    const tags: string[] = []
    if (c.verdict === 'greenlight_beamtime') tags.push('优先放行')
    if (c.sampleReady) tags.push('样品已就绪')
    if (c.priority === 'high') tags.push('高优先级')
    tags.push(`ROI ${Math.round(c.roiScore)}`)

    ranked.push({
      ...c,
      rankScore,
      reason: tags.join(' · '),
    })
  }

  ranked.sort((a, b) => b.rankScore - a.rankScore)
  return ranked.slice(0, limit)
}
