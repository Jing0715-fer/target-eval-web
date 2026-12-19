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
      <div className="rounded-xl border border-dashed border-border py-14 text-center text-xs text-muted-foreground">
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
    <div className="rounded-xl border border-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
        <div className="flex items-center gap-2 text-xs font-semibold">
          <CalendarRange className="size-4 text-primary" />
          项目排期时间线 / 甘特视图（{rows.length} 个项目）
        </div>
        <div className="flex flex-wrap items-center gap-2.5 text-[11px] text-muted-foreground">
          <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-border bg-background px-2 py-0.5 text-foreground">
            <input
              type="checkbox"
              checked={includeProgress}
              onChange={e => setIncludeProgress(e.target.checked)}
              className="size-3 accent-primary"
            />
            导出含交付进度
          </label>
          <button
            type="button"
            disabled={exporting}
            onClick={() => void handleExport('png')}
            className="inline-flex h-6 items-center gap-1 rounded border border-primary/40 bg-primary/10 px-2 font-medium text-primary hover:bg-primary/20 disabled:opacity-50"
          >
            <Download className="size-3" />
            导出高清 PNG
          </button>
          <button
            type="button"
            disabled={exporting}
            onClick={() => void handleExport('svg')}
            className="inline-flex h-6 items-center gap-1 rounded border border-border px-2 hover:bg-accent hover:text-foreground disabled:opacity-50"
          >
            SVG
          </button>
        </div>
      </div>

      {/* 时间轴表头 */}
      <div className="grid grid-cols-[240px_1fr] border-b border-border bg-muted/30 px-4 py-2 text-[10px] text-muted-foreground">
        <div>项目 / 负责人</div>
        <div className="relative h-4">
          {ticks.map((t, idx) => (
            <span
              key={idx}
              style={{ left: `${t.pct}%` }}
              className="absolute -translate-x-1/2 font-mono"
            >
              {t.label}
            </span>
          ))}
        </div>
      </div>

      {/* 项目甘特行 */}
      <div className="max-h-[65vh] divide-y divide-border overflow-y-auto">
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
                'grid cursor-pointer grid-cols-[240px_1fr] items-center px-4 py-2.5 transition-colors hover:bg-accent/40',
                activeId === p.id && 'bg-primary/5',
              )}
            >
              <div className="min-w-0 pr-3">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-xs font-medium">{p.name}</span>
                  {hasHighRisk && <AlertTriangle className="size-3 shrink-0 text-red-500" />}
                </div>
                <div className="mt-0.5 flex items-center gap-2 text-[10px] text-muted-foreground">
                  <span className="font-mono">{p.geniusCode || p.code}</span>
                  {p.owner && <span className="truncate">{p.owner}</span>}
                  {risks[0] && (
                    <span className={cn(
                      'rounded px-1 py-0.2 text-[9px] font-medium',
                      risks[0].severity === 'high'
                        ? 'bg-red-500/15 text-red-600 dark:text-red-400'
                        : 'bg-amber-500/15 text-amber-700 dark:text-amber-400',
                    )}>
                      {risks[0].label}
                    </span>
                  )}
                </div>
              </div>

              <div className="relative h-7">
                {/* 今日红线（置于进度条底层，不遮挡文字） */}
                <div
                  style={{ left: `${todayPct}%` }}
                  className="pointer-events-none absolute inset-y-0 z-0 w-px bg-red-500/55"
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
                          'absolute top-1/2 z-10 flex h-5 -translate-y-1/2 items-center overflow-hidden rounded px-1.5 text-[10px] font-medium transition-all',
                          !hasExplicitDue && 'border border-dashed',
                          isOverdue
                            ? 'border-red-400 bg-rose-50 text-red-700 dark:border-red-500/60 dark:bg-rose-950 dark:text-red-300'
                            : p.stage === 'delivered'
                              ? 'border-emerald-400 bg-emerald-50 text-emerald-700 dark:border-emerald-500/60 dark:bg-emerald-950 dark:text-emerald-300'
                              : p.stage === 'paused'
                                ? 'border-muted-foreground/40 bg-muted text-muted-foreground'
                                : 'border-indigo-300 bg-indigo-50 text-indigo-700 dark:border-indigo-500/50 dark:bg-indigo-950 dark:text-indigo-200',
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
                            'pointer-events-none absolute top-1/2 z-20 -translate-y-1/2 whitespace-nowrap rounded bg-card/90 px-1 text-[10px] font-medium',
                            isOverdue
                              ? 'text-red-600 dark:text-red-300'
                              : p.stage === 'delivered'
                                ? 'text-emerald-700 dark:text-emerald-300'
                                : 'text-foreground/85',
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
