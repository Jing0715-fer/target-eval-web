'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowRightLeft,
  ArrowUpRight,
  CalendarClock,
  CheckCircle2,
  LoaderCircle,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react'
import {
  MICROSCOPE_LABELS,
  SLOT_STATUS_LABELS,
  rankReallocationCandidates,
  type BeamtimeSlotRecord,
  type MicroscopeKind,
  type RankedReallocationCandidate,
  type WeeklyBeamtimeLoad,
} from '@/lib/projects/beamtime-scheduler'
import type { MicroscopeRoiReport } from '@/lib/projects/microscope-roi-advisor'
import { buildProjectAuthHeaders } from '@/lib/projects/role'
import { cn } from '@/lib/utils'

function getNextMondayIso(): string {
  const now = new Date()
  const day = now.getDay() // 0=Sun..6=Sat
  const offset = day === 0 ? 1 : 8 - day
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function BeamtimeQueuePanel({
  projects,
  onSelectProject,
}: {
  projects: Array<{ id: string; code: string; name: string }>
  onSelectProject?: (id: string) => void
}) {
  const [slots, setSlots] = useState<BeamtimeSlotRecord[]>([])
  const [weeklyLoads, setWeeklyLoads] = useState<WeeklyBeamtimeLoad[]>([])
  const [overloadedCount, setOverloadedCount] = useState(0)
  const [roiReport, setRoiReport] = useState<MicroscopeRoiReport | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const [scopeFilter, setScopeFilter] = useState<'all' | MicroscopeKind>('all')
  const [showAddForm, setShowAddForm] = useState(false)
  const [newMicroscope, setNewMicroscope] = useState<MicroscopeKind>('300kV_Krios')
  const [newWeekStart, setNewWeekStart] = useState<string>(() => getNextMondayIso())
  const [newHours, setNewHours] = useState(24)
  const [newProjectId, setNewProjectId] = useState('')
  const [newSampleReady, setNewSampleReady] = useState(false)
  const [newNotes, setNewNotes] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const [reallocSlotId, setReallocSlotId] = useState<string | null>(null)
  const [actionBusyId, setActionBusyId] = useState<string | null>(null)

  const loadData = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [slotsRes, roiRes] = await Promise.all([
        fetch('/api/projects/beamtime-slots', { cache: 'no-store' }),
        fetch('/api/projects/microscope-roi', { cache: 'no-store' }),
      ])
      const slotsJson = (await slotsRes.json()) as {
        ok?: boolean
        slots?: BeamtimeSlotRecord[]
        weeklyLoads?: WeeklyBeamtimeLoad[]
        overloadedCount?: number
        error?: string
      }
      if (!slotsRes.ok || !slotsJson.ok) {
        throw new Error(slotsJson.error || `HTTP ${slotsRes.status}`)
      }
      setSlots(slotsJson.slots ?? [])
      setWeeklyLoads(slotsJson.weeklyLoads ?? [])
      setOverloadedCount(slotsJson.overloadedCount ?? 0)

      if (roiRes.ok) {
        const roiJson = (await roiRes.json().catch(() => null)) as { ok?: boolean; report?: MicroscopeRoiReport } | null
        if (roiJson?.ok && roiJson.report) {
          setRoiReport(roiJson.report)
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载电镜机时排期失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadData()
  }, [loadData])

  const roiMap = useMemo(() => {
    const map = new Map<string, MicroscopeRoiReport['items'][number]>()
    for (const item of roiReport?.items ?? []) {
      map.set(item.projectId, item)
    }
    return map
  }, [roiReport])

  const filteredSlots = useMemo(() => {
    if (scopeFilter === 'all') return slots
    return slots.filter(s => s.microscope === scopeFilter)
  }, [slots, scopeFilter])

  function getTopCandidates(excludeProjectId: string | null): RankedReallocationCandidate[] {
    const pool = (roiReport?.items ?? []).map(item => ({
      projectId: item.projectId,
      projectCode: item.projectCode,
      projectName: item.projectName,
      verdict: item.verdict,
      roiScore: item.roiScore,
      priority: item.priority,
      sampleReady: item.stage === 'cryoem_grid' || item.stage === 'data_collection',
    }))
    return rankReallocationCandidates(pool, { excludeProjectId, limit: 3 })
  }

  async function handleCreateSlot() {
    setSubmitting(true)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch('/api/projects/beamtime-slots', {
        method: 'POST',
        headers: buildProjectAuthHeaders({ json: true }),
        body: JSON.stringify({
          microscope: newMicroscope,
          weekStart: newWeekStart,
          hoursAllocated: Number(newHours) || 24,
          status: 'planned',
          projectId: newProjectId || null,
          sampleReady: newSampleReady,
          notes: newNotes.trim() || null,
        }),
      })
      const json = (await res.json()) as { ok?: boolean; error?: string }
      if (!res.ok || !json.ok) {
        setError(json.error || '创建机时槽位失败')
        return
      }
      setNotice('已新增电镜机时槽位并记入审计日志')
      setShowAddForm(false)
      setNewNotes('')
      await loadData()
    } catch {
      setError('网络异常，创建机时槽位失败')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleReleaseSlot(slotId: string) {
    setActionBusyId(slotId)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch('/api/projects/beamtime-slots', {
        method: 'PATCH',
        headers: buildProjectAuthHeaders({ json: true }),
        body: JSON.stringify({
          action: 'release',
          slotId,
          reason: '周会止损释放机时',
        }),
      })
      const json = (await res.json()) as { ok?: boolean; error?: string }
      if (!res.ok || !json.ok) {
        setError(json.error || '释放槽位失败')
        return
      }
      setNotice('已释放该机时槽位，本周负荷已实时扣减')
      setReallocSlotId(null)
      await loadData()
    } catch {
      setError('网络异常，释放槽位失败')
    } finally {
      setActionBusyId(null)
    }
  }

  async function handleReallocateSlot(slotId: string, target: RankedReallocationCandidate) {
    setActionBusyId(slotId)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch('/api/projects/beamtime-slots', {
        method: 'PATCH',
        headers: buildProjectAuthHeaders({ json: true }),
        body: JSON.stringify({
          action: 'reallocate',
          slotId,
          targetProjectId: target.projectId,
          sampleReady: target.sampleReady,
          notes: `止损转派至 ${target.projectCode}（${target.reason}）`,
        }),
      })
      const json = (await res.json()) as { ok?: boolean; error?: string }
      if (!res.ok || !json.ok) {
        setError(json.error || '转派机时失败')
        return
      }
      setNotice(`已一键转派至高胜率项目 ${target.projectCode}（${target.projectName}）并记入审计`)
      setReallocSlotId(null)
      await loadData()
    } catch {
      setError('网络异常，转派机时失败')
    } finally {
      setActionBusyId(null)
    }
  }

  return (
    <div className="te-card space-y-3.5 p-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-black/[0.06] pb-3 dark:border-white/[0.07]">
        <div className="flex items-center gap-2.5">
          <span className="flex size-7 items-center justify-center rounded-lg bg-[#3b5bdb]/[0.09] text-[#3b5bdb] dark:bg-[#5c7cfa]/18 dark:text-[#91a7ff]">
            <CalendarClock className="size-4" />
          </span>
          <div>
            <div className="flex items-center gap-2">
              <h4 className="text-[13px] font-semibold text-[#111318] dark:text-[#f3f4f6]">
                周级电镜机时档期队列与止损转派
              </h4>
              {overloadedCount > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/12 px-2 py-0.5 text-[10.5px] font-medium text-rose-700 dark:text-rose-300">
                  <AlertTriangle className="size-3" />
                  {overloadedCount} 周超载预警
                </span>
              )}
            </div>
            <p className="text-[11px] text-[#7b8394] dark:text-[#868e9c]">
              管理 200kV 筛网与 300kV Krios 周槽位负荷，支持对止损项目一键释放或转派至 Top-3 高胜率项目
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <div className="inline-flex items-center gap-0.5 rounded-lg bg-black/[0.04] p-0.5 text-[11px] dark:bg-white/[0.06]">
            {(
              [
                { key: 'all', label: '全部电镜' },
                { key: '200kV_Screening', label: '200kV' },
                { key: '300kV_Krios', label: '300kV Krios' },
              ] as const
            ).map(opt => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setScopeFilter(opt.key)}
                className={cn(
                  'rounded-md px-2 py-1 font-medium transition',
                  scopeFilter === opt.key
                    ? 'bg-white text-[#111318] shadow-xs dark:bg-[#1e2230] dark:text-white'
                    : 'text-[#646b7a] hover:text-[#111318] dark:text-[#98a0b0]',
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setShowAddForm(v => !v)}
            className="inline-flex h-7.5 items-center gap-1 rounded-md bg-[#18181b] px-2.5 text-[11.5px] font-medium text-white hover:bg-[#27272a] dark:bg-[#4c6ef5] dark:hover:bg-[#3b5bdb]"
          >
            <Plus className="size-3.5" />
            新增槽位
          </button>
          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex h-7.5 items-center rounded-md border border-black/[0.09] px-2 text-[#646b7a] hover:bg-black/[0.04] dark:border-white/[0.1]"
          >
            <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
          </button>
        </div>
      </div>

      {/* Add slot inline form */}
      {showAddForm && (
        <div className="grid grid-cols-1 gap-2.5 rounded-xl border border-black/[0.07] bg-[#fafbfc] p-3 sm:grid-cols-6 dark:border-white/[0.08] dark:bg-white/[0.03]">
          <select
            value={newMicroscope}
            onChange={e => setNewMicroscope(e.target.value as MicroscopeKind)}
            className="h-8 rounded-md border border-black/[0.1] bg-white px-2 text-[11.5px] dark:border-white/[0.12] dark:bg-[#161923]"
          >
            <option value="300kV_Krios">300kV Krios</option>
            <option value="200kV_Screening">200kV 筛网</option>
          </select>
          <input
            type="date"
            value={newWeekStart}
            onChange={e => setNewWeekStart(e.target.value)}
            className="h-8 rounded-md border border-black/[0.1] bg-white px-2 text-[11.5px] dark:border-white/[0.12] dark:bg-[#161923]"
          />
          <input
            type="number"
            min={1}
            max={168}
            value={newHours}
            onChange={e => setNewHours(Number(e.target.value) || 24)}
            placeholder="机时(h)"
            className="h-8 rounded-md border border-black/[0.1] bg-white px-2 text-[11.5px] tabular-nums dark:border-white/[0.12] dark:bg-[#161923]"
          />
          <select
            value={newProjectId}
            onChange={e => setNewProjectId(e.target.value)}
            className="h-8 rounded-md border border-black/[0.1] bg-white px-2 text-[11.5px] sm:col-span-2 dark:border-white/[0.12] dark:bg-[#161923]"
          >
            <option value="">（可选）关联项目...</option>
            {projects.map(p => (
              <option key={p.id} value={p.id}>
                {p.code} · {p.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleCreateSlot()}
            className="inline-flex h-8 items-center justify-center gap-1 rounded-md bg-[#3b5bdb] px-3 text-[11.5px] font-medium text-white hover:bg-[#364fc7] disabled:opacity-50"
          >
            {submitting && <LoaderCircle className="size-3.5 animate-spin" />}
            确认排期
          </button>
          <div className="flex flex-wrap items-center gap-3 sm:col-span-6">
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-[#4b5563] dark:text-[#cbd5e1]">
              <input
                type="checkbox"
                checked={newSampleReady}
                onChange={e => setNewSampleReady(e.target.checked)}
                className="size-3.5 rounded accent-[#3b5bdb]"
              />
              样品/载网已就绪
            </label>
            <input
              type="text"
              value={newNotes}
              onChange={e => setNewNotes(e.target.value)}
              placeholder="排机备注（如 EPU 自动化、K3/Falcon 4i 参数）"
              className="h-7 flex-1 rounded-md border border-black/[0.08] bg-white px-2 text-[11px] dark:border-white/[0.1] dark:bg-[#161923]"
            />
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-rose-500/25 bg-rose-500/[0.07] px-3 py-2 text-[11.5px] text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/[0.07] px-3 py-2 text-[11.5px] text-emerald-700 dark:text-emerald-300">
          {notice}
        </div>
      )}

      {/* Weekly load strip */}
      {weeklyLoads.length > 0 && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {weeklyLoads.slice(0, 8).map(wl => (
            <div
              key={`${wl.microscope}_${wl.weekStart}`}
              className={cn(
                'rounded-lg border p-2.5',
                wl.isOverloaded
                  ? 'border-rose-500/35 bg-rose-500/[0.06]'
                  : wl.isTight
                    ? 'border-amber-500/35 bg-amber-500/[0.05]'
                    : 'border-black/[0.06] bg-[#fafbfc] dark:border-white/[0.07] dark:bg-white/[0.025]',
              )}
            >
              <div className="flex items-center justify-between text-[10.5px]">
                <span className="font-medium text-[#374151] dark:text-[#d1d5db]">
                  {wl.microscope === '300kV_Krios' ? '300kV Krios' : '200kV 筛网'}
                </span>
                <span className="font-mono text-[#7b8394]">{wl.weekStart}</span>
              </div>
              <div className="mt-1.5 flex items-baseline justify-between">
                <span className="font-mono text-[13px] font-semibold tabular-nums">
                  {wl.allocatedHours}h / {wl.capacityHours}h
                </span>
                <span
                  className={cn(
                    'text-[10.5px] font-medium tabular-nums',
                    wl.isOverloaded
                      ? 'text-rose-600 dark:text-rose-400'
                      : wl.isTight
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-emerald-600 dark:text-emerald-400',
                  )}
                >
                  {wl.utilizationPct}%
                </span>
              </div>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-black/[0.06] dark:bg-white/[0.08]">
                <div
                  className={cn(
                    'h-full rounded-full transition-all',
                    wl.isOverloaded
                      ? 'bg-rose-500'
                      : wl.isTight
                        ? 'bg-amber-500'
                        : 'bg-[#3b5bdb]',
                  )}
                  style={{ width: `${Math.min(100, wl.utilizationPct)}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Slots list */}
      {loading && slots.length === 0 ? (
        <div className="flex items-center justify-center py-8 text-[12px] text-[#7b8394]">
          <LoaderCircle className="mr-1.5 size-4 animate-spin" />
          正在加载电镜周级排机队列...
        </div>
      ) : filteredSlots.length === 0 ? (
        <div className="rounded-lg border border-dashed border-black/[0.09] px-4 py-7 text-center text-[12px] text-[#7b8394] dark:border-white/[0.1]">
          暂无排期槽位，点击右上角「新增槽位」即可建立周级 200kV / 300kV 机时队列。
        </div>
      ) : (
        <div className="space-y-2">
          {filteredSlots.map(slot => {
            const linkedRoi = slot.projectId ? roiMap.get(slot.projectId) : undefined
            const needsStopAlert =
              slot.status !== 'released' &&
              (linkedRoi?.verdict === 'kill_switch' || linkedRoi?.verdict === 'pivot_before_beamtime')
            const isReallocOpen = reallocSlotId === slot.id
            const topCandidates = isReallocOpen ? getTopCandidates(slot.projectId) : []

            return (
              <div
                key={slot.id}
                className={cn(
                  'rounded-lg border p-3 transition',
                  slot.status === 'released'
                    ? 'border-black/[0.05] bg-black/[0.015] opacity-65 dark:border-white/[0.05] dark:bg-white/[0.01]'
                    : needsStopAlert
                      ? 'border-rose-500/35 bg-rose-500/[0.04]'
                      : 'border-black/[0.07] bg-white dark:border-white/[0.08] dark:bg-white/[0.02]',
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded bg-[#3b5bdb]/[0.09] px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-[#3b5bdb] dark:text-[#91a7ff]">
                        {MICROSCOPE_LABELS[slot.microscope]}
                      </span>
                      <span className="font-mono text-[11px] text-[#52525b] dark:text-slate-300">
                        {slot.weekStart} · {slot.hoursAllocated}h
                      </span>
                      <span
                        className={cn(
                          'rounded px-1.5 py-0.5 text-[10px] font-medium',
                          slot.status === 'confirmed'
                            ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                            : slot.status === 'released'
                              ? 'bg-slate-500/12 text-slate-600 dark:text-slate-300'
                              : 'bg-sky-500/10 text-sky-700 dark:text-sky-300',
                        )}
                      >
                        {SLOT_STATUS_LABELS[slot.status]}
                      </span>
                      {slot.sampleReady && (
                        <span className="inline-flex items-center gap-0.5 rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-700 dark:text-emerald-300">
                          <CheckCircle2 className="size-2.5" />
                          样品就绪
                        </span>
                      )}
                      {needsStopAlert && linkedRoi && (
                        <span className="inline-flex items-center gap-0.5 rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-medium text-rose-700 dark:text-rose-300">
                          <AlertTriangle className="size-2.5" />
                          {linkedRoi.verdict === 'kill_switch' ? '建议止损释放' : '建议先改生化'}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
                      {slot.projectCode ? (
                        <span className="font-medium text-[#111318] dark:text-[#f3f4f6]">
                          {slot.projectCode} · {slot.projectName}
                        </span>
                      ) : (
                        <span className="text-[#7b8394]">未绑定具体项目</span>
                      )}
                      {slot.notes && <span className="text-[11px] text-[#7b8394]">— {slot.notes}</span>}
                    </div>
                  </div>

                  {slot.status !== 'released' && slot.status !== 'completed' && (
                    <div className="flex shrink-0 items-center gap-1">
                      {slot.projectId && onSelectProject && (
                        <button
                          type="button"
                          onClick={() => onSelectProject(slot.projectId!)}
                          title="跳转项目详情"
                          className="inline-flex size-7 items-center justify-center rounded-md text-[#646b7a] hover:bg-black/[0.05]"
                        >
                          <ArrowUpRight className="size-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={actionBusyId === slot.id}
                        onClick={() => setReallocSlotId(isReallocOpen ? null : slot.id)}
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-[#3b5bdb]/30 bg-[#3b5bdb]/[0.07] px-2 text-[11px] font-medium text-[#3b5bdb] hover:bg-[#3b5bdb]/[0.14] dark:text-[#91a7ff]"
                      >
                        <ArrowRightLeft className="size-3" />
                        转派
                      </button>
                      <button
                        type="button"
                        disabled={actionBusyId === slot.id}
                        onClick={() => void handleReleaseSlot(slot.id)}
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-rose-500/25 px-2 text-[11px] font-medium text-rose-600 hover:bg-rose-500/10 disabled:opacity-50 dark:text-rose-300"
                      >
                        {actionBusyId === slot.id ? (
                          <LoaderCircle className="size-3 animate-spin" />
                        ) : (
                          <Trash2 className="size-3" />
                        )}
                        释放
                      </button>
                    </div>
                  )}
                </div>

                {/* Top-3 Reallocation Recommendation Drawer */}
                {isReallocOpen && (
                  <div className="mt-2.5 space-y-1.5 rounded-lg border border-[#3b5bdb]/20 bg-[#3b5bdb]/[0.03] p-2.5">
                    <div className="text-[11px] font-medium text-[#2842b5] dark:text-[#91a7ff]">
                      推荐顶替候选（自动剔除 kill_switch 与当前项目）
                    </div>
                    {topCandidates.length === 0 ? (
                      <div className="text-[11px] text-[#7b8394]">当前暂无符合条件的顶替候选项目</div>
                    ) : (
                      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
                        {topCandidates.map(cand => (
                          <button
                            key={cand.projectId}
                            type="button"
                            disabled={actionBusyId === slot.id}
                            onClick={() => void handleReallocateSlot(slot.id, cand)}
                            className="rounded-md border border-black/[0.08] bg-white p-2 text-left transition hover:border-[#3b5bdb]/50 hover:bg-[#3b5bdb]/[0.04] dark:border-white/[0.1] dark:bg-[#161923]"
                          >
                            <div className="truncate font-mono text-[11px] font-semibold text-[#111318] dark:text-white">
                              {cand.projectCode}
                            </div>
                            <div className="truncate text-[10.5px] text-[#52525b] dark:text-slate-300">
                              {cand.projectName}
                            </div>
                            <div className="mt-1 text-[10px] text-[#3b5bdb] dark:text-[#91a7ff]">
                              {cand.reason}
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
