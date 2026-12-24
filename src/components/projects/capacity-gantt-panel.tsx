'use client'

import { useMemo, useState } from 'react'
import { AlertTriangle, CalendarRange, Flame, Layers } from 'lucide-react'
import {
  buildCapacityGanttModel,
  type CapacityGanttProjectInput,
  type GanttBarStatus,
  type GanttGroupBy,
  type GanttLoadLevel,
  type GanttWindowWeeks,
} from '@/lib/projects/capacity-gantt'
import { cn } from '@/lib/utils'

const GROUP_OPTIONS: Array<{ value: GanttGroupBy; label: string }> = [
  { value: 'owner', label: '按负责人' },
  { value: 'method', label: '按技术路线' },
  { value: 'stage', label: '按阶段' },
]

const WINDOW_OPTIONS: Array<{ value: GanttWindowWeeks; label: string }> = [
  { value: 4, label: '4 周' },
  { value: 8, label: '8 周' },
  { value: 12, label: '12 周' },
]

const BAR_STATUS_CLS: Record<GanttBarStatus, string> = {
  normal: 'border-[#3b5bdb]/35 bg-[#3b5bdb]/[0.12] text-[#2842b5] hover:bg-[#3b5bdb]/[0.18] dark:border-[#748ffc]/35 dark:bg-[#4c6ef5]/[0.22] dark:text-[#c5d4ff] dark:hover:bg-[#4c6ef5]/[0.3]',
  due_soon: 'border-amber-500/45 bg-amber-500/[0.14] text-amber-800 hover:bg-amber-500/[0.22] dark:border-amber-400/40 dark:bg-amber-500/[0.2] dark:text-amber-200',
  overdue: 'border-rose-500/50 bg-rose-500/[0.15] text-rose-800 hover:bg-rose-500/[0.23] dark:border-rose-400/45 dark:bg-rose-500/[0.22] dark:text-rose-200',
  blocked: 'border-red-600/55 bg-red-500/[0.16] text-red-800 hover:bg-red-500/[0.24] dark:border-red-400/50 dark:bg-red-500/[0.24] dark:text-red-200',
  delivered: 'border-emerald-500/40 bg-emerald-500/[0.12] text-emerald-800 hover:bg-emerald-500/[0.18] dark:border-emerald-400/35 dark:bg-emerald-500/[0.18] dark:text-emerald-200',
  paused: 'border-zinc-400/40 bg-zinc-500/[0.1] text-zinc-700 hover:bg-zinc-500/[0.16] dark:border-zinc-500/35 dark:bg-zinc-500/[0.16] dark:text-zinc-300',
}

const LOAD_CELL_CLS: Record<GanttLoadLevel, string> = {
  idle: 'bg-black/[0.025] text-muted-foreground/45 dark:bg-white/[0.025]',
  normal: 'bg-[#3b5bdb]/[0.08] text-[#3b5bdb] dark:bg-[#4c6ef5]/[0.16] dark:text-[#91a7ff]',
  tight: 'bg-amber-500/[0.16] text-amber-800 dark:bg-amber-500/[0.22] dark:text-amber-300',
  overload: 'bg-rose-500/[0.2] font-semibold text-rose-700 ring-1 ring-inset ring-rose-500/35 dark:bg-rose-500/[0.26] dark:text-rose-200',
}

export interface CapacityGanttPanelProps {
  projects: CapacityGanttProjectInput[]
  staleDaysThreshold?: number
  onSelectProject?: (id: string) => void
}

export function CapacityGanttPanel({
  projects,
  staleDaysThreshold = 7,
  onSelectProject,
}: CapacityGanttPanelProps) {
  const [groupBy, setGroupBy] = useState<GanttGroupBy>('owner')
  const [windowWeeks, setWindowWeeks] = useState<GanttWindowWeeks>(8)
  const [activeOnly, setActiveOnly] = useState(true)
  const [riskOnly, setRiskOnly] = useState(false)

  const model = useMemo(
    () =>
      buildCapacityGanttModel(projects, {
        groupBy,
        windowWeeks,
        activeOnly,
        riskOnly,
        staleDaysThreshold,
      }),
    [projects, groupBy, windowWeeks, activeOnly, riskOnly, staleDaysThreshold],
  )

  return (
    <section className="te-card overflow-hidden">
      {/* 顶栏：标题 + 分组/时间窗/筛选控件 */}
      <div className="te-tray flex flex-wrap items-center justify-between gap-2.5 border-b border-black/[0.06] px-4 py-3 dark:border-white/[0.06]">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-[#3b5bdb]/[0.09] text-[#3b5bdb] dark:bg-[#5c7cfa]/15 dark:text-[#748ffc]">
            <CalendarRange className="size-3.5" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="text-[12.5px] font-semibold tracking-[-0.01em] text-[#111318] dark:text-[#f3f4f6]">
                产能排期甘特图 & 周度负荷热力带
              </h4>
              <span className="rounded-md bg-black/[0.045] px-1.5 py-0.5 font-mono text-[10.5px] tabular-nums text-muted-foreground dark:bg-white/[0.06]">
                {model.totalVisible} 项排期 · 峰值 {model.peakWeeklyLoad}/周
              </span>
              {model.overloadedWeekCount > 0 && (
                <span className="inline-flex items-center gap-1 rounded-md border border-rose-500/35 bg-rose-500/[0.1] px-1.5 py-0.5 font-mono text-[10.5px] font-medium tabular-nums text-rose-700 dark:text-rose-300">
                  <Flame className="size-3" />
                  {model.overloadedWeekCount} 周超载
                </span>
              )}
            </div>
            <p className="mt-0.5 text-[10.5px] text-muted-foreground">
              叠加 Genius LIMS 节点里程碑与延期偏差，点击排期条直达项目详情
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 print:hidden">
          {/* 分组切换 */}
          <div className="inline-flex rounded-lg bg-black/[0.045] p-0.5 dark:bg-white/[0.05]">
            {GROUP_OPTIONS.map(opt => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setGroupBy(opt.value)}
                className={cn(
                  'rounded-md px-2 py-1 text-[11px] font-medium transition',
                  groupBy === opt.value
                    ? 'bg-white text-[#111318] shadow-[0_1px_2px_rgba(16,24,40,0.08)] dark:bg-[#1e222e] dark:text-white'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* 时间窗切换 */}
          <div className="inline-flex rounded-lg bg-black/[0.045] p-0.5 dark:bg-white/[0.05]">
            {WINDOW_OPTIONS.map(opt => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setWindowWeeks(opt.value)}
                className={cn(
                  'rounded-md px-2 py-1 font-mono text-[11px] font-medium tabular-nums transition',
                  windowWeeks === opt.value
                    ? 'bg-white text-[#111318] shadow-[0_1px_2px_rgba(16,24,40,0.08)] dark:bg-[#1e222e] dark:text-white'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* 快捷过滤 */}
          <button
            type="button"
            onClick={() => setActiveOnly(v => !v)}
            className={cn(
              'h-7 rounded-lg border px-2 text-[11px] font-medium transition',
              activeOnly
                ? 'te-badge-cobalt'
                : 'border-border bg-background text-muted-foreground hover:text-foreground',
            )}
          >
            仅在研
          </button>
          <button
            type="button"
            onClick={() => setRiskOnly(v => !v)}
            className={cn(
              'h-7 rounded-lg border px-2 text-[11px] font-medium transition',
              riskOnly
                ? 'border-rose-500/40 bg-rose-500/[0.1] text-rose-700 dark:text-rose-300'
                : 'border-border bg-background text-muted-foreground hover:text-foreground',
            )}
          >
            仅风险项
          </button>
        </div>
      </div>

      {/* 甘特主画布 */}
      {model.lanes.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-1.5 py-10 text-xs text-muted-foreground">
          <Layers className="size-4 opacity-50" />
          <span>当前时间窗与筛选条件下暂无排期项目</span>
        </div>
      ) : (
        <div className="eval-scroll overflow-x-auto">
          <div className="min-w-[760px]">
            {/* 顶部周刻度 + 全局周度负荷热力带 */}
            <div className="grid grid-cols-[176px_minmax(0,1fr)] border-b border-black/[0.06] bg-[#fafafb] dark:border-white/[0.06] dark:bg-[#10131a]">
              <div className="flex flex-col justify-center border-r border-black/[0.06] px-3.5 py-2 dark:border-white/[0.06]">
                <span className="lin-eyebrow text-muted-foreground">周度总负荷</span>
                <span className="mt-0.5 text-[10px] text-muted-foreground/80">并发在研数 / 周</span>
              </div>
              <div
                className="grid divide-x divide-black/[0.05] dark:divide-white/[0.05]"
                style={{ gridTemplateColumns: `repeat(${model.weeks.length}, minmax(0, 1fr))` }}
              >
                {model.weeks.map(w => (
                  <div
                    key={w.index}
                    title={`${w.rangeLabel} · 并发在研 ${w.activeCount} 项`}
                    className={cn(
                      'flex flex-col items-center justify-center gap-1 px-1 py-2',
                      w.isCurrentWeek && 'bg-[#3b5bdb]/[0.04] dark:bg-[#4c6ef5]/[0.08]',
                    )}
                  >
                    <span
                      className={cn(
                        'font-mono text-[10.5px] tabular-nums',
                        w.isCurrentWeek
                          ? 'font-semibold text-[#3b5bdb] dark:text-[#91a7ff]'
                          : 'text-muted-foreground',
                      )}
                    >
                      {w.label}
                      {w.isCurrentWeek ? ' · 本周' : ''}
                    </span>
                    <span
                      className={cn(
                        'inline-flex h-5 min-w-[28px] items-center justify-center rounded px-1.5 font-mono text-[10.5px] tabular-nums',
                        LOAD_CELL_CLS[w.loadLevel],
                      )}
                    >
                      {w.activeCount}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* 分组泳道 */}
            <div className="divide-y divide-black/[0.06] dark:divide-white/[0.06]">
              {model.lanes.map(lane => (
                <div
                  key={lane.key}
                  className="grid grid-cols-[176px_minmax(0,1fr)]"
                >
                  {/* 左侧泳道信息 */}
                  <div className="flex flex-col justify-between gap-2 border-r border-black/[0.06] bg-white/60 px-3.5 py-2.5 dark:border-white/[0.06] dark:bg-[#13161f]/60">
                    <div className="min-w-0">
                      <div className="truncate text-[12px] font-semibold text-foreground" title={lane.label}>
                        {lane.label}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1 font-mono text-[10px] tabular-nums text-muted-foreground">
                        <span>{lane.activeCount} 在研</span>
                        <span>·</span>
                        <span>峰 {lane.peakLoad}/周</span>
                      </div>
                    </div>
                    {lane.highRiskCount > 0 && (
                      <span className="inline-flex w-fit items-center gap-1 rounded border border-rose-500/30 bg-rose-500/[0.08] px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums text-rose-700 dark:text-rose-300">
                        <AlertTriangle className="size-2.5" />
                        {lane.highRiskCount} 高风险
                      </span>
                    )}
                  </div>

                  {/* 右侧排期泳道画布 */}
                  <div className="relative py-2">
                    {/* 垂直周网格线 + 单泳道顶部迷你负荷热力条 */}
                    <div
                      aria-hidden
                      className="pointer-events-none absolute inset-0 grid divide-x divide-black/[0.045] dark:divide-white/[0.045]"
                      style={{ gridTemplateColumns: `repeat(${model.weeks.length}, minmax(0, 1fr))` }}
                    >
                      {lane.weeklyLoads.map(w => (
                        <div
                          key={w.index}
                          className={cn(
                            'relative h-full',
                            w.isCurrentWeek && 'bg-[#3b5bdb]/[0.025] dark:bg-[#4c6ef5]/[0.05]',
                          )}
                        >
                          {w.loadLevel === 'overload' && (
                            <div className="h-[2.5px] w-full bg-rose-500/80" />
                          )}
                          {w.loadLevel === 'tight' && (
                            <div className="h-[2.5px] w-full bg-amber-500/65" />
                          )}
                        </div>
                      ))}
                    </div>

                    {/* 今日竖线 */}
                    {model.todayPct !== null && (
                      <div
                        aria-hidden
                        style={{ left: `${model.todayPct}%` }}
                        className="pointer-events-none absolute inset-y-0 z-10 w-px bg-[#3b5bdb]/70 dark:bg-[#748ffc]/75"
                      />
                    )}

                    {/* 项目排期条列表 */}
                    <div className="relative z-[5] space-y-1.5 px-0.5">
                      {lane.bars.map(bar => {
                        const riskText = bar.risks.length > 0
                          ? ` | 风险：${bar.risks.map(r => r.label).join('、')}`
                          : ''
                        const barTitle = `${bar.code} · ${bar.name}（${bar.stageLabel}）\n周期：${bar.startLabel} → ${bar.endLabel}${bar.estimatedDue ? '（估算）' : ''}${riskText}`

                        return (
                          <div key={bar.id} className="relative h-7 w-full">
                            <button
                              type="button"
                              onClick={() => onSelectProject?.(bar.id)}
                              title={barTitle}
                              style={{
                                left: `${bar.leftPct}%`,
                                width: `${bar.widthPct}%`,
                              }}
                              className={cn(
                                'group absolute top-0.5 flex h-6 items-center gap-1.5 overflow-hidden rounded-md border px-2 text-left text-[11px] transition-all',
                                BAR_STATUS_CLS[bar.status],
                                bar.estimatedDue && 'border-dashed',
                                bar.clippedLeft && 'rounded-l-none border-l-0',
                                bar.clippedRight && 'rounded-r-none border-r-0',
                                onSelectProject ? 'cursor-pointer' : 'cursor-default',
                              )}
                            >
                              <span className="shrink-0 font-mono text-[10px] font-semibold opacity-90">
                                {bar.code}
                              </span>
                              <span className="min-w-0 truncate font-medium">
                                {bar.name}
                              </span>
                              {bar.status === 'overdue' && (
                                <span className="ml-auto shrink-0 rounded bg-rose-600/15 px-1 font-mono text-[9.5px] font-semibold dark:bg-rose-400/20">
                                  超期
                                </span>
                              )}
                            </button>

                            {/* 叠加 Genius LIMS 节点里程碑点 */}
                            {bar.nodeMarkers.map(m => (
                              <span
                                key={m.id}
                                style={{ left: `${m.positionPct}%` }}
                                title={`[LIMS ${m.serviceCode}] ${m.name}\n状态：${m.status} · 日期：${m.dateLabel}${m.varianceDays ? `（偏差 ${m.varianceDays > 0 ? `+${m.varianceDays}` : m.varianceDays} 天）` : ''}`}
                                className={cn(
                                  'pointer-events-auto absolute top-1/2 z-20 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-[1.5px] border-white shadow-xs dark:border-[#151821]',
                                  m.isDelayed
                                    ? 'bg-rose-500 ring-2 ring-rose-500/30'
                                    : m.isDone
                                      ? 'bg-emerald-500'
                                      : 'bg-[#3b5bdb] dark:bg-[#748ffc]',
                                )}
                              />
                            ))}
                          </div>
                        )
                      })}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 底部图例条 */}
      <div className="te-tray flex flex-wrap items-center justify-between gap-2 border-t border-black/[0.06] px-4 py-2 text-[10.5px] text-muted-foreground dark:border-white/[0.06]">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-xs border border-[#3b5bdb]/40 bg-[#3b5bdb]/20" />
            正常在研
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-xs border border-amber-500/50 bg-amber-500/20" />
            7天临期
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-xs border border-rose-500/50 bg-rose-500/20" />
            超期 / 阻塞
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-xs border border-dashed border-muted-foreground/60" />
            虚线：未设截止日（估算 28 天）
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <span className="size-2 rounded-full bg-emerald-500" />
            LIMS 已完成节点
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="size-2 rounded-full bg-rose-500" />
            LIMS 延期节点
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-3 w-px bg-[#3b5bdb] dark:bg-[#748ffc]" />
            今日
          </span>
        </div>
      </div>
    </section>
  )
}
