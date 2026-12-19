'use client'

import { useMemo, useState } from 'react'
import { CalendarRange, CheckCircle2, Clock, AlertTriangle, Download } from 'lucide-react'
import { cn } from '@/lib/utils'
import { downloadGanttPng, downloadGanttSvg, type GanttExportRow } from '@/lib/projects/gantt-export'

export interface StepGanttNode {
  id: string
  name: string
  serviceCode: string
  status: string
  cycleDescription: string
  cycleDays?: number | null
  cycleIsWorkdays?: boolean
  plannedStartDate?: string
  plannedDueDate?: string
  actualStartDate?: string
  actualDeliveredDate?: string
  varianceDays?: number | null
}

const DAY_MS = 24 * 60 * 60 * 1000

function toMs(ymd: string | undefined): number | null {
  if (!ymd) return null
  const t = Date.parse(ymd)
  return Number.isFinite(t) ? t : null
}

export function GeniusStepGantt({
  nodes,
  title = '合同周期步骤排期甘特图',
  subtitle,
}: {
  nodes: StepGanttNode[]
  title?: string
  subtitle?: string
}) {
  const [includeProgress, setIncludeProgress] = useState(true)
  const [exporting, setExporting] = useState(false)
  const { rows, minMs, totalMs, ticks, todayPct, allCompleted, showTodayLine } = useMemo(() => {
    const now = Date.now()
    const valid = nodes
      .map(n => {
        const pStart = toMs(n.plannedStartDate)
        const pEnd = toMs(n.plannedDueDate)
        if (pStart === null || pEnd === null) return null
        const aStart = toMs(n.actualStartDate) ?? pStart
        const aEnd = toMs(n.actualDeliveredDate)
        return { node: n, pStart, pEnd: Math.max(pStart + DAY_MS, pEnd), aStart, aEnd }
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)

    if (valid.length === 0) {
      return { rows: [], minMs: now, totalMs: 14 * DAY_MS, ticks: [], todayPct: 50, allCompleted: false, showTodayLine: false }
    }

    const doneAll = valid.every(
      r => Boolean(r.aEnd) || ['completed', 'done', 'delivered'].includes(r.node.status.toLowerCase()),
    )

    const allDates = valid.flatMap(r => [r.pStart, r.pEnd, r.aStart, ...(r.aEnd ? [r.aEnd] : [])])
    // 全部步骤已完成交付时，时间轴紧贴项目实际起止区间，不再被"今日"拉伸，也不显示红色逾期/今日线
    const rawMin = doneAll ? Math.min(...allDates) : Math.min(...allDates, now - 2 * DAY_MS)
    const rawMax = doneAll ? Math.max(...allDates) : Math.max(...allDates, now + 3 * DAY_MS)
    const pad = Math.max(2 * DAY_MS, Math.round((rawMax - rawMin) * 0.08))
    const min = rawMin - pad
    const max = rawMax + pad
    const span = Math.max(7 * DAY_MS, max - min)

    const tks: Array<{ pct: number; label: string }> = []
    for (let i = 0; i <= 5; i++) {
      const d = new Date(min + (span * i) / 5)
      tks.push({ pct: (i / 5) * 100, label: `${d.getMonth() + 1}/${d.getDate()}` })
    }

    return {
      rows: valid,
      minMs: min,
      totalMs: span,
      ticks: tks,
      todayPct: Math.max(0, Math.min(100, ((now - min) / span) * 100)),
      allCompleted: doneAll,
      showTodayLine: !doneAll && now >= min && now <= max,
    }
  }, [nodes])

  if (rows.length === 0) return null

  const buildExportRows = (): GanttExportRow[] =>
    rows.map(({ node: n, pEnd }, i) => {
      const isDone = Boolean(n.actualDeliveredDate) || ['completed', 'done', 'delivered'].includes(n.status.toLowerCase())
      const isDelayed = (n.varianceDays ?? 0) > 0 || (!isDone && Date.now() > pEnd)
      const status: GanttExportRow['status'] = isDone
        ? (isDelayed ? 'delayed' : 'done')
        : n.status === 'working'
          ? 'working'
          : isDelayed
            ? 'delayed'
            : 'pending'
      const varianceLabel = n.varianceDays != null
        ? (n.varianceDays > 0 ? `延期 ${n.varianceDays}天` : n.varianceDays < 0 ? `提前 ${Math.abs(n.varianceDays)}天` : '按期')
        : undefined
      return {
        index: i + 1,
        label: n.name,
        sublabel: n.cycleDays ? `${n.cycleDays}${n.cycleIsWorkdays ? '工作日' : '自然日'}` : n.serviceCode,
        plannedStart: n.plannedStartDate || new Date().toISOString().slice(0, 10),
        plannedEnd: n.plannedDueDate || new Date().toISOString().slice(0, 10),
        actualStart: n.actualStartDate || n.plannedStartDate,
        actualEnd: n.actualDeliveredDate || undefined,
        status,
        varianceLabel,
      }
    })

  async function handleExport(fmt: 'png' | 'svg') {
    setExporting(true)
    try {
      const exportOpts = {
        title,
        subtitle: subtitle || (includeProgress ? '基于合同周期自动生成（含实际交付进度对比）' : '基于合同周期自动生成（纯净计划排期）'),
        rows: buildExportRows(),
        includeProgress,
      }
      const fname = `gantt_steps_${includeProgress ? 'progress' : 'plan'}_${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`
      if (fmt === 'png') await downloadGanttPng(exportOpts, fname)
      else downloadGanttSvg(exportOpts, fname)
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="rounded-xl border border-border bg-card p-3.5">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold">
          <CalendarRange className="size-3.5 text-primary" />
          合同周期步骤甘特图（预期交付 vs 实际交付）
          {allCompleted && (
            <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="size-3" />
              全部步骤已交付
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[10.5px] text-muted-foreground">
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

      {/* 时间刻度 */}
      <div className="grid grid-cols-[190px_1fr] border-b border-border bg-muted/30 px-2.5 py-1.5 text-[10px] text-muted-foreground">
        <div>实验步骤 / 合同周期</div>
        <div className="relative h-3.5">
          {ticks.map((t, i) => (
            <span key={i} style={{ left: `${t.pct}%` }} className="absolute -translate-x-1/2 font-mono">
              {t.label}
            </span>
          ))}
        </div>
      </div>

      {/* 步骤双轨甘特条 */}
      <div className="divide-y divide-border/70">
        {rows.map(({ node: n, pStart, pEnd, aStart, aEnd }, idx) => {
          const pLeft = Math.max(0, Math.min(97, ((pStart - minMs) / totalMs) * 100))
          const pWidth = Math.max(2.5, Math.min(100 - pLeft, ((pEnd - pStart) / totalMs) * 100))

          const isDone = Boolean(aEnd) || ['completed', 'done', 'delivered'].includes(n.status.toLowerCase())
          const isDelayed = (n.varianceDays ?? 0) > 0 || (!isDone && Date.now() > pEnd)
          const actualEndMs = aEnd ?? (n.status === 'working' ? Math.max(aStart + DAY_MS, Date.now()) : null)
          const aLeft = Math.max(0, Math.min(97, ((aStart - minMs) / totalMs) * 100))
          const aWidth = actualEndMs
            ? Math.max(2, Math.min(100 - aLeft, ((Math.max(aStart + DAY_MS, actualEndMs) - aStart) / totalMs) * 100))
            : 0

          return (
            <div key={`${n.serviceCode}-${n.id}-${idx}`} className="grid grid-cols-[190px_1fr] items-center px-2.5 py-2">
              <div className="min-w-0 pr-2.5">
                <div className="flex items-center gap-1 text-[11px] font-medium">
                  <span className="inline-flex size-4 shrink-0 items-center justify-center rounded-full bg-muted font-mono text-[9.5px]">
                    {idx + 1}
                  </span>
                  <span className="truncate" title={n.name}>{n.name}</span>
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[9.5px] text-muted-foreground">
                  {n.cycleDays ? <span>{n.cycleDays}{n.cycleIsWorkdays ? '工作日' : '自然日'}</span> : null}
                  <span>预期 {n.plannedDueDate?.slice(5)}</span>
                  {n.actualDeliveredDate ? (
                    <span className={cn(
                      'inline-flex items-center gap-0.5 rounded px-1 py-0.2 font-medium',
                      isDelayed
                        ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                        : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400',
                    )}>
                      {isDelayed ? <AlertTriangle className="size-2.5" /> : <CheckCircle2 className="size-2.5" />}
                      实际 {n.actualDeliveredDate.slice(5)}
                      {n.varianceDays != null
                        ? n.varianceDays > 0
                          ? ` (+${n.varianceDays}d)`
                          : n.varianceDays < 0
                            ? ` (${n.varianceDays}d)`
                            : ' (按期)'
                        : ''}
                    </span>
                  ) : (
                    <span className={cn(
                      'inline-flex items-center gap-0.5',
                      isDelayed ? 'text-rose-600 dark:text-rose-400' : 'text-muted-foreground',
                    )}>
                      <Clock className="size-2.5" />
                      {n.status === 'working' ? '进行中' : isDelayed ? '已逾期未交' : '待启动'}
                    </span>
                  )}
                </div>
              </div>

              <div className="relative h-9">
                {/* 仅存在未完成步骤时显示今日红线（置于底层不遮挡文字） */}
                {showTodayLine && (
                  <div style={{ left: `${todayPct}%` }} className="pointer-events-none absolute inset-y-0 z-0 w-px bg-red-500/55" />
                )}

                {/* 上轨：预期周期条（窄条时标签外置右侧，避免截断成单字） */}
                {(() => {
                  const pLabel = `预期 ${n.plannedDueDate?.slice(5)}`
                  const pOutside = pWidth < 13
                  const pShowRight = pLeft + pWidth < 84
                  return (
                    <>
                      <div
                        style={{ left: `${pLeft}%`, width: `${pWidth}%` }}
                        title={`预期周期：${n.plannedStartDate} ~ ${n.plannedDueDate}\n${n.cycleDescription || ''}`}
                        className="absolute top-1 z-10 flex h-3 items-center overflow-hidden rounded-xs border border-blue-500/40 bg-blue-500/20 px-1 text-[9px] text-blue-700 dark:text-blue-300"
                      >
                        {!pOutside && <span className="truncate">{pLabel}</span>}
                      </div>
                      {pOutside && (
                        <span
                          style={pShowRight ? { left: `calc(${pLeft + pWidth}% + 4px)` } : { right: `calc(${100 - pLeft}% + 4px)` }}
                          className="pointer-events-none absolute top-0.5 z-20 whitespace-nowrap rounded bg-card/85 px-0.5 text-[9px] text-blue-700 dark:text-blue-300"
                        >
                          {pLabel}
                        </span>
                      )}
                    </>
                  )
                })()}

                {/* 下轨：实际进度/交付条（窄条时标签外置右侧） */}
                {aWidth > 0 && (() => {
                  const aLabel = n.actualDeliveredDate ? `实际 ${n.actualDeliveredDate.slice(5)}` : '进行中'
                  const aOutside = aWidth < 13
                  const aShowRight = aLeft + aWidth < 84
                  return (
                    <>
                      <div
                        style={{ left: `${aLeft}%`, width: `${aWidth}%` }}
                        title={`实际区间：${n.actualStartDate || n.plannedStartDate} ~ ${n.actualDeliveredDate || '进行中'}`}
                        className={cn(
                          'absolute bottom-1 z-10 flex h-3 items-center overflow-hidden rounded-xs px-1 text-[9px] font-medium text-white',
                          isDone
                            ? isDelayed ? 'bg-rose-500/85' : 'bg-emerald-500/85'
                            : 'bg-primary/80',
                        )}
                      >
                        {!aOutside && <span className="truncate">{aLabel}</span>}
                      </div>
                      {aOutside && (
                        <span
                          style={aShowRight ? { left: `calc(${aLeft + aWidth}% + 4px)` } : { right: `calc(${100 - aLeft}% + 4px)` }}
                          className={cn(
                            'pointer-events-none absolute bottom-0.5 z-20 whitespace-nowrap rounded bg-card/85 px-0.5 text-[9px] font-medium',
                            isDone
                              ? isDelayed ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'
                              : 'text-primary',
                          )}
                        >
                          {aLabel}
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
