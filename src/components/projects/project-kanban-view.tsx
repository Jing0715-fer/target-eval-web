'use client'

import { Bell, CalendarClock, Microscope } from 'lucide-react'
import { STAGE_MAP, computeDueAlert } from '@/lib/projects/constants'
import { formatProjectDisplayMeta } from '@/lib/projects/display'
import { cn } from '@/lib/utils'
import {
  KANBAN_GROUPS,
  STAGE_BADGE,
  isProjectAllDelivered,
  type ProjectSummary,
} from './types'

export function ProjectKanbanView({
  projects,
  onSelect,
  onQuickEval,
}: {
  projects: ProjectSummary[]
  onSelect: (id: string) => void
  onQuickEval?: (p: ProjectSummary) => void
}) {
  return (
    <div className="grid grid-cols-1 items-start gap-3 md:grid-cols-2 xl:grid-cols-4">
      {KANBAN_GROUPS.map(grp => {
        const items = projects.filter(p => (grp.stages as readonly string[]).includes(p.stage))
        return (
          <div key={grp.key} className={cn('flex flex-col gap-2.5 rounded-xl border p-3', grp.accent)}>
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold">{grp.label}</span>
              <span className="rounded-full bg-background/80 px-2 py-0.5 font-mono text-[10.5px] text-muted-foreground">
                {items.length}
              </span>
            </div>
            <div className="flex flex-col gap-2">
              {items.map(p => {
                const due = computeDueAlert(p.dueDate, p.stage, { allDelivered: isProjectAllDelivered(p) })
                const pct = STAGE_MAP[p.stage]?.progress ?? 0
                const meta = formatProjectDisplayMeta(p, 3)
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onSelect(p.id)}
                    className="flex flex-col gap-1.5 rounded-lg border border-border bg-card p-3 text-left transition hover:border-primary/40 hover:shadow-sm"
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex min-w-0 items-center gap-1 overflow-hidden">
                        <span className="truncate font-mono text-[10.5px] font-semibold text-primary" title={meta.displayCode}>{meta.displayCode}</span>
                        {p.priority === 'high' && (
                          <span className="shrink-0 whitespace-nowrap rounded bg-rose-500/15 px-1 py-0.5 text-[9.5px] font-semibold text-rose-600 dark:text-rose-300">
                            高优
                          </span>
                        )}
                        {p.geniusServiceId && (
                          <span className="shrink-0 whitespace-nowrap rounded bg-emerald-500/15 px-1 py-0.5 font-mono text-[9.5px] font-medium text-emerald-700 dark:text-emerald-300" title={`已对接 Genius: ${p.geniusCode || p.geniusServiceId}`}>
                            G
                          </span>
                        )}
                        {(p.unreadChanges ?? 0) > 0 && (
                          <span className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded bg-rose-500 px-1 py-0.5 font-mono text-[9.5px] font-semibold text-white" title="Genius 自动同步发现新动态或报告">
                            <Bell className="size-2.5" />+{p.unreadChanges}
                          </span>
                        )}
                      </div>
                      <span className={cn('shrink-0 whitespace-nowrap rounded border px-1.5 py-0.5 text-[10px] font-medium', STAGE_BADGE[p.stage] ?? 'border-border')}>
                        {STAGE_MAP[p.stage]?.short ?? STAGE_MAP[p.stage]?.label ?? p.stage}
                      </span>
                    </div>
                    <div className="line-clamp-2 text-xs font-semibold text-foreground" title={meta.displayName}>
                      {meta.displayName}
                    </div>
                    {/* 固定位置展示单位与负责人 */}
                    <div className="space-y-0.5 text-[11px] text-muted-foreground">
                      <div className="truncate" title={`${meta.orgLabel}${meta.contactLabel ? ` · ${meta.contactLabel}` : ''}`}>
                        <span className="text-muted-foreground/70">单位：</span>
                        <span className={meta.hasOrg ? 'text-foreground/85' : 'text-muted-foreground/60'}>
                          {meta.orgLabel}
                          {meta.contactLabel ? ` · ${meta.contactLabel}` : ''}
                        </span>
                      </div>
                      <div className="truncate">
                        <span className="text-muted-foreground/70">负责人：</span>
                        <span className={meta.hasOwner ? 'font-medium text-foreground/85' : 'text-muted-foreground/60'}>
                          {meta.ownerLabel}
                        </span>
                      </div>
                    </div>
                    {/* 样品 / UniProt 靶点胶囊（已去重） */}
                    {meta.pills.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1 text-[10px]">
                        {meta.pills.map(tag => (
                          <span key={tag} className="rounded border border-primary/25 bg-primary/8 px-1.5 py-0.5 font-mono font-medium text-primary">
                            {tag}
                          </span>
                        ))}
                      </div>
                    )}
                    {p.latestActivitySummary && (
                      <div className="truncate text-[10.5px] text-muted-foreground/90" title={p.latestActivitySummary}>
                        最近：{p.latestActivitySummary}
                      </div>
                    )}
                    {/* 意向线索商机信息（BD / 预算 / 意向概率 / 下次跟进） */}
                    {(p.stage === 'lead' || p.leadMeta) && (
                      <div className="rounded-md border border-amber-500/25 bg-amber-500/[0.05] px-2 py-1.5 text-[10px]">
                        <div className="flex flex-wrap items-center justify-between gap-1 text-amber-800 dark:text-amber-300">
                          <span className="truncate font-medium">
                            {[p.leadMeta?.bdOwner ? `BD: ${p.leadMeta.bdOwner}` : null, p.leadMeta?.estimatedBudget].filter(Boolean).join(' · ') || '意向线索跟进中'}
                          </span>
                          {typeof p.leadMeta?.winProbability === 'number' && (
                            <span className="shrink-0 font-mono font-semibold tabular-nums">{p.leadMeta.winProbability}%</span>
                          )}
                        </div>
                        {typeof p.leadMeta?.winProbability === 'number' && (
                          <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-amber-500/20">
                            <div className="h-full rounded-full bg-amber-500" style={{ width: `${p.leadMeta.winProbability}%` }} />
                          </div>
                        )}
                        <div className="mt-1 flex items-center justify-between gap-1 text-[9.5px] text-muted-foreground">
                          {p.leadMeta?.nextFollowUpAt ? (
                            <span className="inline-flex items-center gap-0.5 font-mono">
                              <CalendarClock className="size-2.5" />
                              跟进 {p.leadMeta.nextFollowUpAt.slice(5)}
                            </span>
                          ) : <span />}
                          {onQuickEval && (p.stage === 'lead' || p.stage === 'evaluating') && (
                            <span
                              role="button"
                              tabIndex={0}
                              onClick={e => { e.stopPropagation(); onQuickEval(p) }}
                              onKeyDown={e => { if (e.key === 'Enter') { e.stopPropagation(); onQuickEval(p) } }}
                              className="inline-flex items-center gap-0.5 rounded bg-primary/10 px-1.5 py-0.5 font-medium text-primary hover:bg-primary/20"
                            >
                              <Microscope className="size-2.5" />
                              发起评估
                            </span>
                          )}
                        </div>
                      </div>
                    )}
                    {/* 进度条 + 逾期预警 */}
                    <div className="mt-0.5 space-y-1">
                      <div className="h-1 w-full overflow-hidden rounded-full bg-muted">
                        <div className="h-full rounded-full bg-primary/75 transition-all" style={{ width: `${pct}%` }} />
                      </div>
                      <div className="flex flex-wrap items-center gap-1 text-[10px] text-muted-foreground">
                        {(due.level === 'overdue' || due.level === 'soon') && (
                          <span className={cn(
                            'rounded px-1.5 py-0.5 font-medium',
                            due.level === 'overdue'
                              ? 'bg-rose-500/15 text-rose-600 dark:text-rose-300'
                              : 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
                          )}>
                            {due.label}
                          </span>
                        )}
                        <span className="ml-auto font-mono">
                          {p._count.constructs ?? 0} 构建 · {p._count.milestones} 动态 · {p._count.deliverables} 交付
                        </span>
                      </div>
                    </div>
                  </button>
                )
              })}
              {items.length === 0 && (
                <div className="rounded-lg border border-dashed border-border/60 py-6 text-center text-[11px] text-muted-foreground/70">
                  暂无项目
                </div>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}
