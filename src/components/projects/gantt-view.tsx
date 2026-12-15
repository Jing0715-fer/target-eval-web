'use client'

import { useMemo } from 'react'
import { AlertTriangle, CalendarRange } from 'lucide-react'
import { cn } from '@/lib/utils'
import { STAGE_MAP } from '@/lib/projects/constants'
import { computeProjectRisks, type RiskInputProject } from '@/lib/projects/risk'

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

  return (
    <div className="rounded-xl border border-border bg-card">
      <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
        <div className="flex items-center gap-2 text-xs font-semibold">
          <CalendarRange className="size-4 text-primary" />
          项目排期时间线 / 甘特视图（{rows.length} 个项目）
        </div>
        <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-2.5 w-0.5 bg-red-500" />
            今日
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-2 w-4 rounded-sm border border-dashed border-primary/60 bg-primary/15" />
            未设截止日（按30天预估）
          </span>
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
                {/* 今日红线 */}
                <div
                  style={{ left: `${todayPct}%` }}
                  className="pointer-events-none absolute inset-y-0 z-10 w-px bg-red-500/70"
                />
                {/* 甘特进度条 */}
                <div
                  style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                  title={`${p.name}\n阶段：${stageMeta?.label ?? p.stage} (${stageMeta?.progress ?? 0}%)\n周期：${p.startDate || '自动'} ~ ${p.dueDate || '未设'}`}
                  className={cn(
                    'absolute top-1/2 flex h-5 -translate-y-1/2 items-center overflow-hidden rounded px-1.5 text-[10px] font-medium transition-all',
                    !hasExplicitDue && 'border border-dashed',
                    isOverdue
                      ? 'border-red-500 bg-red-500/20 text-red-700 dark:text-red-300'
                      : p.stage === 'delivered'
                        ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                        : p.stage === 'paused'
                          ? 'border-muted-foreground/40 bg-muted text-muted-foreground'
                          : 'border-primary/40 bg-primary/15 text-primary',
                  )}
                >
                  <span className="truncate">
                    {stageMeta?.label ?? p.stage} · {stageMeta?.progress ?? 0}%
                  </span>
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
