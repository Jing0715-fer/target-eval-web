'use client'

import { useMemo, useState } from 'react'
import { AlertTriangle, CalendarRange, Download } from 'lucide-react'
import { cn } from '@/lib/utils'
import { STAGE_MAP } from '@/lib/projects/constants'
import { computeProjectRisks, type RiskInputProject } from '@/lib/projects/risk'
import { downloadGanttPng, downloadGanttSvg, type GanttExportRow } from '@/lib/projects/gantt-export'

export interface GanttProjectItem extends RiskInputProject {
  id: string
  code: string
  name: string
  clientOrg: string | null
  owner: string | null
  startDate: string | null
  dueDate: string | null
  createdAt?: string
  geniusCode?: string | null
}

const DAY_MS = 24 * 60 * 60 * 1000

function toMs(raw: string | null | undefined): number | null {
  if (!raw) return null
  const t = Date.parse(raw)
  return Number.isFinite(t) ? t : null
}

export function GanttView({
  projects,
  activeId,
  staleDaysThreshold = 7,
  onSelect,
}: {
  projects: GanttProjectItem[]
  activeId: string | null
  staleDaysThreshold?: number
  onSelect: (id: string) => void
}) {
  const [includeProgress, setIncludeProgress] = useState(true)
  const [exporting, setExporting] = useState(false)
  const { rows, minMs, totalMs, ticks, todayPct } = useMemo(() => {
    const now = Date.now()
    const parsed = projects.map(p => {
      const startMs = toMs(p.startDate) ?? toMs(p.createdAt) ?? (now - 14 * DAY_MS)
      const hasExplicitDue = Boolean(toMs(p.dueDate))
      const endMs = Math.max(startMs + 3 * DAY_MS, toMs(p.dueDate) ?? (startMs + 30 * DAY_MS))
      const risks = computeProjectRisks(p, staleDaysThreshold, now)
      return { project: p, startMs, endMs, hasExplicitDue, risks }
    })

    if (parsed.length === 0) {
      return { rows: [], minMs: now, totalMs: 30 * DAY_MS, ticks: [], todayPct: 50 }
    }

    const rawMin = Math.min(...parsed.map(r => r.startMs), now - 7 * DAY_MS)
    const rawMax = Math.max(...parsed.map(r => r.endMs), now + 14 * DAY_MS)
    const pad = Math.max(5 * DAY_MS, Math.round((rawMax - rawMin) * 0.06))
    const min = rawMin - pad
    const max = rawMax + pad
    const span = Math.max(14 * DAY_MS, max - min)

    const tickCount = 6
    const tks: Array<{ pct: number; label: string }> = []
    for (let i = 0; i <= tickCount; i++) {
      const ms = min + (span * i) / tickCount
      const d = new Date(ms)
      tks.push({
        pct: (i / tickCount) * 100,
        label: `${d.getMonth() + 1}/${d.getDate()}`,
      })
    }

    const todayPercent = ((now - min) / span) * 100
    return {
      rows: parsed.sort((a, b) => a.startMs - b.startMs),
      minMs: min,
      totalMs: span,
      ticks: tks,
      todayPct: Math.max(0, Math.min(100, todayPercent)),
    }
  }, [projects, staleDaysThreshold])

  if (rows.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-black/[0.1] bg-white/70 py-14 text-center text-xs text-[#8b92a2] dark:border-white/[0.08] dark:bg-[#151821]/60 dark:text-zinc-500">
        暂无项目可绘制排期甘特图
      </div>
    )
  }

  async function handleExport(fmt: 'png' | 'svg') {
    setExporting(true)
    try {
      const exportRows: GanttExportRow[] = rows.map(({ project: p, startMs, endMs, risks }, i) => {
        const isDone = p.stage === 'delivered'
        const isDelayed = risks.some(r => r.kind === 'overdue')
        const pct = STAGE_MAP[p.stage]?.progress ?? 0
        return {
          index: i + 1,
          label: p.name,
          sublabel: [p.geniusCode || p.code, p.clientOrg, p.owner].filter(Boolean).join(' · '),
          plannedStart: new Date(startMs).toISOString().slice(0, 10),
          plannedEnd: new Date(endMs).toISOString().slice(0, 10),
          actualStart: new Date(startMs).toISOString().slice(0, 10),
          actualEnd: isDone ? new Date(endMs).toISOString().slice(0, 10) : undefined,
          status: isDone ? 'done' : isDelayed ? 'delayed' : p.stage === 'paused' ? 'pending' : 'working',
          progressPct: pct,
          varianceLabel: risks[0]?.label,
        }
      })
      const opts = {
        title: '项目总排期甘特图',
        subtitle: `共 ${rows.length} 个项目 · ${includeProgress ? '含当前阶段与交付进度' : '纯净计划排期'}`,
        rows: exportRows,
        includeProgress,
      }
      const fname = `projects_gantt_${includeProgress ? 'progress' : 'plan'}_${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`
      if (fmt === 'png') await downloadGanttPng(opts, fname)
      else downloadGanttSvg(opts, fname)
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="relative overflow-hidden rounded-xl bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04),0_2px_6px_-1px_rgba(16,24,40,0.03),0_0_0_1px_rgba(16,24,40,0.065)] dark:bg-[#151821] dark:shadow-[0_1px_3px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.06)] dark:ring-1 dark:ring-white/[0.08]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.06] px-4 py-3 dark:border-white/[0.065]">
        <div className="flex items-center gap-2 text-[13px] font-semibold tracking-[-0.015em] text-[#09090b] dark:text-zinc-100">
          <span className="flex size-6 items-center justify-center rounded-md bg-[#eef2ff] text-[#3b5bdb] ring-1 ring-inset ring-[#3b5bdb]/15 dark:bg-[#5c7cfa]/15 dark:text-[#91a7ff] dark:ring-[#5c7cfa]/25">
            <CalendarRange className="size-3.5" />
          </span>
          <span>项目排期时间线 / 甘特视图</span>
          <span className="rounded-md bg-black/[0.045] px-1.5 py-0.5 font-mono text-[10.5px] font-medium tabular-nums text-[#52525b] dark:bg-white/[0.07] dark:text-zinc-300">
            {rows.length} 项
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
          <label className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md bg-[#f4f5f7] px-2.5 text-[#3f3f46] ring-1 ring-inset ring-black/[0.05] transition hover:bg-[#eceef2] dark:bg-white/[0.05] dark:text-zinc-300 dark:ring-white/[0.08] dark:hover:bg-white/[0.08]">
            <input
              type="checkbox"
              checked={includeProgress}
              onChange={e => setIncludeProgress(e.target.checked)}
              className="size-3 accent-[#3b5bdb]"
            />
            导出含交付进度
          </label>
          <button
            type="button"
            disabled={exporting}
            onClick={() => void handleExport('png')}
            className="inline-flex h-7 items-center gap-1 rounded-md bg-[#18181b] px-2.5 font-medium text-white shadow-[0_1px_2px_rgba(0,0,0,0.2),inset_0_1px_0_rgba(255,255,255,0.14)] transition hover:bg-[#27272a] disabled:opacity-50 dark:bg-[#4c6ef5] dark:shadow-[0_1px_2px_rgba(0,0,0,0.4),inset_0_1px_0_rgba(255,255,255,0.2)] dark:hover:bg-[#5c7cfa]"
          >
            <Download className="size-3" />
            导出高清 PNG
          </button>
          <button
            type="button"
            disabled={exporting}
            onClick={() => void handleExport('svg')}
            className="inline-flex h-7 items-center gap-1 rounded-md bg-white px-2.5 font-medium text-[#3f3f46] shadow-[0_1px_2px_rgba(16,24,40,0.04),0_0_0_1px_rgba(16,24,40,0.08)] transition hover:bg-[#fafafa] disabled:opacity-50 dark:bg-[#1a1e2a] dark:text-zinc-200 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] dark:ring-1 dark:ring-white/[0.09] dark:hover:bg-[#202535]"
          >
            SVG
          </button>
        </div>
      </div>

      {/* 时间轴表头 */}
      <div className="grid grid-cols-[260px_1fr] border-b border-black/[0.06] bg-[#f8f9fb] px-4 py-2 text-[11px] font-medium text-[#71717a] dark:border-white/[0.065] dark:bg-[#11131a] dark:text-zinc-400">
        <div>项目 / 负责人</div>
        <div className="relative h-4">
          {ticks.map((t, idx) => (
            <span
              key={idx}
              style={{ left: `${t.pct}%` }}
              className="absolute -translate-x-1/2 font-mono tabular-nums"
            >
              {t.label}
            </span>
          ))}
        </div>
      </div>

      {/* 项目甘特行 */}
      <div className="max-h-[65vh] divide-y divide-black/[0.05] overflow-y-auto dark:divide-white/[0.055]">
        {rows.map(({ project: p, startMs, endMs, hasExplicitDue, risks }) => {
          const leftPct = Math.max(0, Math.min(98, ((startMs - minMs) / totalMs) * 100))
          const widthPct = Math.max(2, Math.min(100 - leftPct, ((endMs - startMs) / totalMs) * 100))
          const stageMeta = STAGE_MAP[p.stage]
          const hasHighRisk = risks.some(r => r.severity === 'high')
          const isOverdue = risks.some(r => r.kind === 'overdue')

          return (
            <div
              key={p.id}
              onClick={() => onSelect(p.id)}
              className={cn(
                'group grid cursor-pointer grid-cols-[260px_1fr] items-center px-4 py-2.5 transition-colors hover:bg-[#fafafa] dark:hover:bg-white/[0.025]',
                activeId === p.id && 'bg-[#eef2ff]/60 dark:bg-[#5c7cfa]/10',
              )}
            >
              <div className="min-w-0 pr-3">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-[12.5px] font-semibold tracking-[-0.015em] text-[#09090b] transition-colors group-hover:text-[#3b5bdb] dark:text-zinc-100 dark:group-hover:text-[#91a7ff]">
                    {p.name}
                  </span>
                  {hasHighRisk && <AlertTriangle className="size-3 shrink-0 text-rose-500" />}
                </div>
                <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-[#71717a] dark:text-zinc-400">
                  <span className="rounded bg-[#f4f5f7] px-1.5 py-0.2 font-mono font-medium text-[#52525b] ring-1 ring-inset ring-black/[0.05] dark:bg-white/[0.06] dark:text-zinc-300 dark:ring-white/[0.08]">
                    {p.geniusCode || p.code}
                  </span>
                  {p.owner && <span className="truncate font-medium text-[#52525b] dark:text-zinc-300">{p.owner}</span>}
                  {risks[0] && (
                    <span className={cn(
                      'rounded-md px-1.5 py-0.2 text-[9.5px] font-medium ring-1 ring-inset',
                      risks[0].severity === 'high'
                        ? 'bg-rose-50 text-rose-600 ring-rose-500/15 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-400/25'
                        : 'bg-amber-50 text-amber-700 ring-amber-500/15 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-400/25',
                    )}>
                      {risks[0].label}
                    </span>
                  )}
                </div>
              </div>

              <div className="relative h-7">
                {/* 纵向参考网格线 */}
                {ticks.map((t, idx) => (
                  <div
                    key={idx}
                    style={{ left: `${t.pct}%` }}
                    className="pointer-events-none absolute inset-y-0 w-px bg-black/[0.04] dark:bg-white/[0.045]"
                  />
                ))}
                {/* 今日红线（置于进度条底层，不遮挡文字） */}
                <div
                  style={{ left: `${todayPct}%` }}
                  className="pointer-events-none absolute inset-y-0 z-0 w-px bg-rose-500/60"
                />
                {/* 甘特进度条 */}
                {(() => {
                  const barLabel = `${stageMeta?.label ?? p.stage} · ${stageMeta?.progress ?? 0}%`
                  const labelOutside = widthPct < 15
                  const showRight = leftPct + widthPct < 80
                  return (
                    <>
                      <div
                        style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                        title={`${p.name}\n阶段：${barLabel}\n周期：${p.startDate || '自动'} ~ ${p.dueDate || '未设'}`}
                        className={cn(
                          'absolute top-1/2 z-10 flex h-5.5 -translate-y-1/2 items-center overflow-hidden rounded-md border px-2 text-[10px] font-medium transition-all',
                          !hasExplicitDue && 'border-dashed',
                          isOverdue
                            ? 'border-rose-300/80 bg-rose-50 text-rose-700 dark:border-rose-500/40 dark:bg-rose-500/15 dark:text-rose-300'
                            : p.stage === 'delivered'
                              ? 'border-emerald-300/80 bg-emerald-50 text-emerald-700 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300'
                              : p.stage === 'paused'
                                ? 'border-black/[0.08] bg-[#f4f5f7] text-[#71717a] dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-zinc-400'
                                : 'border-[#3b5bdb]/30 bg-[#eef2ff] text-[#3b5bdb] dark:border-[#5c7cfa]/35 dark:bg-[#5c7cfa]/18 dark:text-[#bac8ff]',
                        )}
                      >
                        {!labelOutside && <span className="truncate">{barLabel}</span>}
                      </div>
                      {labelOutside && (
                        <span
                          style={
                            showRight
                              ? { left: `calc(${leftPct + widthPct}% + 6px)` }
                              : { right: `calc(${100 - leftPct}% + 6px)` }
                          }
                          className={cn(
                            'pointer-events-none absolute top-1/2 z-20 -translate-y-1/2 whitespace-nowrap rounded bg-white/95 px-1.5 py-0.2 text-[10px] font-medium shadow-2xs dark:bg-[#151821]/95',
                            isOverdue
                              ? 'text-rose-600 dark:text-rose-300'
                              : p.stage === 'delivered'
                                ? 'text-emerald-700 dark:text-emerald-300'
                                : 'text-[#3f3f46] dark:text-zinc-200',
                          )}
                        >
                          {barLabel}
                        </span>
                      )}
                    </>
                  )
                })()}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
