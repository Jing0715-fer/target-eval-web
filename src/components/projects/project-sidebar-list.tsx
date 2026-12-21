'use client'

import { STAGE_MAP, computeDueAlert } from '@/lib/projects/constants'
import { formatProjectDisplayMeta } from '@/lib/projects/display'
import { cn } from '@/lib/utils'
import { STAGE_BADGE, isProjectAllDelivered, type ProjectSummary } from './types'

export function ProjectSidebarList({
  projects,
  selectedId,
  onSelect,
  batchMode = false,
  selectedIds,
  onToggleSelect,
}: {
  projects: ProjectSummary[]
  selectedId: string | null
  onSelect: (id: string) => void
  batchMode?: boolean
  selectedIds?: Set<string>
  onToggleSelect?: (id: string) => void
}) {
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="divide-y divide-border/70">
        {projects.map(p => {
          const due = computeDueAlert(p.dueDate, p.stage, { allDelivered: isProjectAllDelivered(p) })
          const pct = STAGE_MAP[p.stage]?.progress ?? 0
          const meta = formatProjectDisplayMeta(p, 2)
          const checked = Boolean(batchMode && selectedIds?.has(p.id))
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => (batchMode ? onToggleSelect?.(p.id) : onSelect(p.id))}
              className={cn(
                'flex w-full flex-col gap-1.5 px-3.5 py-3 text-left transition hover:bg-accent/50',
                selectedId === p.id && !batchMode && 'bg-primary/[0.07]',
                checked && 'bg-rose-500/[0.06]',
              )}
            >
              {/* 第 1 行：编号、状态徽标与阶段（位置固定） */}
              <div className="flex items-center gap-1.5">
                {batchMode && (
                  <input
                    type="checkbox"
                    aria-label={`选择项目 ${meta.displayName}`}
                    checked={checked}
                    onClick={e => e.stopPropagation()}
                    onChange={() => onToggleSelect?.(p.id)}
                    className="size-3.5 shrink-0 cursor-pointer rounded border-border accent-rose-600"
                  />
                )}
                <span className="shrink-0 whitespace-nowrap font-mono text-[10.5px] font-semibold text-primary">
                  {meta.displayCode}
                </span>
                {p.priority === 'high' && (
                  <span className="shrink-0 rounded bg-rose-500/15 px-1 py-0.5 text-[9.5px] font-semibold text-rose-600 dark:text-rose-300">
                    高
                  </span>
                )}
                {p.geniusServiceId && (
                  <span className="shrink-0 rounded bg-emerald-500/15 px-1 py-0.5 font-mono text-[9.5px] font-medium text-emerald-700 dark:text-emerald-300">
                    G
                  </span>
                )}
                {(p.unreadChanges ?? 0) > 0 && (
                  <span className="shrink-0 rounded bg-rose-500 px-1 py-0.5 font-mono text-[9.5px] font-semibold text-white">
                    +{p.unreadChanges}
                  </span>
                )}
                <span className={cn('ml-auto shrink-0 whitespace-nowrap rounded border px-1.5 py-0.5 text-[10px] font-medium', STAGE_BADGE[p.stage] ?? 'border-border')}>
                  {STAGE_MAP[p.stage]?.short ?? p.stage}
                </span>
              </div>

              {/* 第 2 行：纯净项目名称（已剔除重复编号与冗余单位后缀） */}
              <div className="truncate text-xs font-semibold text-foreground" title={meta.displayName}>
                {meta.displayName}
              </div>

              {/* 第 3 行：固定两列「单位」+「负责人」，缺值显式占位不错位 */}
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 text-[10.5px]">
                <span
                  className="truncate text-muted-foreground"
                  title={`${meta.orgLabel}${meta.contactLabel ? ` · ${meta.contactLabel}` : ''}`}
                >
                  <span className="text-muted-foreground/70">单位：</span>
                  <span className={meta.hasOrg ? 'text-foreground/85' : 'text-muted-foreground/60'}>
                    {meta.orgLabel}
                    {meta.contactLabel ? ` · ${meta.contactLabel}` : ''}
                  </span>
                </span>
                <span className="shrink-0 whitespace-nowrap text-muted-foreground">
                  <span className="text-muted-foreground/70">负责人：</span>
                  <span className={meta.hasOwner ? 'font-medium text-foreground/85' : 'text-muted-foreground/60'}>
                    {meta.ownerLabel}
                  </span>
                </span>
              </div>

              {/* 第 4 行：去重后的样品/靶点胶囊 + 逾期预警 + 进度统计 */}
              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10px] text-muted-foreground">
                {meta.pills.map(tag => (
                  <span key={tag} className="rounded bg-primary/10 px-1.5 py-0.2 font-mono text-[9.5px] text-primary">
                    {tag}
                  </span>
                ))}
                {(due.level === 'overdue' || due.level === 'soon') && (
                  <span className={due.level === 'overdue' ? 'font-medium text-rose-600' : 'font-medium text-amber-600'}>
                    {due.label}
                  </span>
                )}
                <span className="ml-auto font-mono">
                  {pct}% · {p._count.constructs ?? 0}构建/{p._count.milestones}实验
                </span>
              </div>
            </button>
          )
        })}
      </div>
    </div>
  )
}
