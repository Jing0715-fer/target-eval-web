'use client'

import { memo } from 'react'
import { STAGE_MAP, computeDueAlert } from '@/lib/projects/constants'
import { formatProjectDisplayMeta } from '@/lib/projects/display'
import { cn } from '@/lib/utils'
import { STAGE_BADGE, isProjectAllDelivered, type ProjectSummary } from './types'

export const ProjectSidebarList = memo(function ProjectSidebarList({
  projects,
  selectedId,
  onSelect,
  onPrefetch,
  batchMode = false,
  selectedIds,
  onToggleSelect,
}: {
  projects: ProjectSummary[]
  selectedId: string | null
  onSelect: (id: string) => void
  onPrefetch?: (id: string) => void
  batchMode?: boolean
  selectedIds?: Set<string>
  onToggleSelect?: (id: string) => void
}) {
  return (
    <div className="relative overflow-hidden rounded-xl border-0 bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04),0_2px_6px_-1px_rgba(16,24,40,0.03),0_0_0_1px_rgba(16,24,40,0.065)] dark:bg-[#151821] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.065),0_1px_3px_rgba(0,0,0,0.55),0_0_0_1px_rgba(255,255,255,0.075)]">
      <div className="divide-y divide-border/60">
        {projects.map(p => {
          const due = computeDueAlert(p.dueDate, p.stage, { allDelivered: isProjectAllDelivered(p) })
          const pct = STAGE_MAP[p.stage]?.progress ?? 0
          const meta = formatProjectDisplayMeta(p, 2)
          const checked = Boolean(batchMode && selectedIds?.has(p.id))
          const isActive = selectedId === p.id && !batchMode
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => (batchMode ? onToggleSelect?.(p.id) : onSelect(p.id))}
              onMouseEnter={() => { if (!batchMode && !isActive) onPrefetch?.(p.id) }}
              onFocus={() => { if (!batchMode && !isActive) onPrefetch?.(p.id) }}
              className={cn(
                'relative flex w-full flex-col gap-1.5 px-3.5 py-3 text-left transition-colors hover:bg-[#3b5bdb]/[0.04] dark:hover:bg-[#5c7cfa]/[0.06]',
                isActive && 'bg-[#3b5bdb]/[0.06] dark:bg-[#5c7cfa]/[0.1]',
                checked && 'bg-[#3b5bdb]/[0.05] dark:bg-[#5c7cfa]/[0.08]',
              )}
            >
              {isActive && (
                <span className="pointer-events-none absolute inset-y-2 left-0 w-[2.5px] rounded-r-full bg-[#3b5bdb] dark:bg-[#5c7cfa]" />
              )}
              {/* 第 1 行：编号、状态徽标与阶段（位置固定） */}
              <div className="flex items-center gap-1.5">
                {batchMode && (
                  <input
                    type="checkbox"
                    aria-label={`选择项目 ${meta.displayName}`}
                    checked={checked}
                    onClick={e => e.stopPropagation()}
                    onChange={() => onToggleSelect?.(p.id)}
                    className="size-3.5 shrink-0 cursor-pointer rounded border-slate-300 accent-indigo-600"
                  />
                )}
                <span className="shrink-0 whitespace-nowrap rounded-md border border-slate-200/80 bg-slate-50/95 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700 dark:border-white/10 dark:bg-white/[0.05] dark:text-slate-200">
                  {meta.displayCode}
                </span>
                {p.priority === 'high' && (
                  <span className="shrink-0 rounded-full bg-rose-500/12 px-1.5 py-0.5 text-[9.5px] font-semibold text-rose-700 dark:text-rose-300">
                    高
                  </span>
                )}
                {p.geniusServiceId && (
                  <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-emerald-500/12 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-emerald-700 ring-1 ring-emerald-500/20 dark:text-emerald-300">
                    <span className="size-1 rounded-full bg-emerald-500" />
                    G
                  </span>
                )}
                {(p.unreadChanges ?? 0) > 0 && (
                  <span className="shrink-0 rounded-full bg-gradient-to-r from-rose-500 to-pink-500 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-white shadow-2xs">
                    +{p.unreadChanges}
                  </span>
                )}
                <span className={cn('ml-auto shrink-0 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-medium', STAGE_BADGE[p.stage] ?? 'border-border')}>
                  {STAGE_MAP[p.stage]?.short ?? p.stage}
                </span>
              </div>

              {/* 第 2 行：纯净项目名称（已剔除重复编号与冗余单位后缀） */}
              <div
                className={cn(
                  'truncate text-xs font-semibold',
                  isActive ? 'text-indigo-700 dark:text-indigo-300' : 'text-slate-900 dark:text-slate-100',
                )}
                title={meta.displayName}
              >
                {meta.displayName}
              </div>

              {/* 第 3 行：固定两列「单位」+「负责人」，缺值显式占位不错位 */}
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 text-[10.5px]">
                <span
                  className="truncate text-muted-foreground"
                  title={`${meta.orgLabel}${meta.contactLabel ? ` · ${meta.contactLabel}` : ''}`}
                >
                  <span className="text-muted-foreground/70">单位：</span>
                  <span className={meta.hasOrg ? 'text-slate-700 dark:text-slate-300' : 'text-muted-foreground/60'}>
                    {meta.orgLabel}
                    {meta.contactLabel ? ` · ${meta.contactLabel}` : ''}
                  </span>
                </span>
                <span className="shrink-0 whitespace-nowrap text-muted-foreground">
                  <span className="text-muted-foreground/70">负责人：</span>
                  <span className={meta.hasOwner ? 'font-medium text-slate-700 dark:text-slate-200' : 'text-muted-foreground/60'}>
                    {meta.ownerLabel}
                  </span>
                </span>
              </div>

              {/* 第 4 行：去重后的样品/靶点胶囊 + 逾期预警 + 进度统计 */}
              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10px] text-muted-foreground">
                {meta.pills.map(tag => (
                  <span
                    key={tag}
                    className="rounded-md border border-indigo-200/70 bg-indigo-50/60 px-1.5 py-0.2 font-mono text-[9.5px] font-medium text-indigo-700 dark:border-indigo-400/20 dark:bg-indigo-500/10 dark:text-indigo-300"
                  >
                    {tag}
                  </span>
                ))}
                {(due.level === 'overdue' || due.level === 'soon') && (
                  <span className={due.level === 'overdue' ? 'font-semibold text-rose-600' : 'font-semibold text-amber-600'}>
                    {due.label}
                  </span>
                )}
                <span className="ml-auto font-mono tabular-nums">
                  {pct}% · {p._count.constructs ?? 0}构建/{p._count.milestones}实验
                </span>
              </div>
            </button>
          )
        })}
      </div>
    </div>
  )
})
