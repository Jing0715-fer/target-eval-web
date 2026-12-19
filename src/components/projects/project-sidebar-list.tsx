'use client'

import { STAGE_MAP, computeDueAlert } from '@/lib/projects/constants'
import { cn } from '@/lib/utils'
import { STAGE_BADGE, isProjectAllDelivered, type ProjectSummary } from './types'

export function ProjectSidebarList({
  projects,
  selectedId,
  onSelect,
}: {
  projects: ProjectSummary[]
  selectedId: string | null
  onSelect: (id: string) => void
}) {
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="divide-y divide-border/70">
        {projects.map(p => {
          const due = computeDueAlert(p.dueDate, p.stage, { allDelivered: isProjectAllDelivered(p) })
          const pct = STAGE_MAP[p.stage]?.progress ?? 0
          const pills = [...(p.sampleNames ?? []), ...p.targetIds.filter(t => !(p.sampleNames ?? []).includes(t))].slice(0, 2)
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => onSelect(p.id)}
              className={cn(
                'flex w-full flex-col gap-1.5 px-3.5 py-3 text-left transition hover:bg-accent/50',
                selectedId === p.id && 'bg-primary/[0.07]',
              )}
            >
              <div className="flex items-center gap-1.5">
                <span className="shrink-0 whitespace-nowrap font-mono text-[10.5px] font-semibold text-primary">{p.geniusCode || p.code}</span>
                {p.priority === 'high' && (
                  <span className="shrink-0 rounded bg-rose-500/15 px-1 py-0.5 text-[9.5px] font-semibold text-rose-600 dark:text-rose-300">高</span>
                )}
                {p.geniusServiceId && (
                  <span className="shrink-0 rounded bg-emerald-500/15 px-1 py-0.5 font-mono text-[9.5px] font-medium text-emerald-700 dark:text-emerald-300">G</span>
                )}
                {(p.unreadChanges ?? 0) > 0 && (
                  <span className="shrink-0 rounded bg-rose-500 px-1 py-0.5 font-mono text-[9.5px] font-semibold text-white">+{p.unreadChanges}</span>
                )}
                <span className="min-w-0 flex-1 truncate text-xs font-semibold">{p.name}</span>
                <span className={cn('ml-auto shrink-0 whitespace-nowrap rounded border px-1.5 py-0.5 text-[10px] font-medium', STAGE_BADGE[p.stage] ?? 'border-border')}>
                  {STAGE_MAP[p.stage]?.short ?? p.stage}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] text-muted-foreground">
                {p.clientOrg && <span className="max-w-[150px] truncate">{p.clientOrg}{p.clientContact ? ` · ${p.clientContact}` : ''}</span>}
                {p.owner && <span>{p.owner}</span>}
                {pills.map(tag => (
                  <span key={tag} className="rounded bg-primary/10 px-1 py-0.2 font-mono text-[9.5px] text-primary">
                    {tag}
                  </span>
                ))}
                {(due.level === 'overdue' || due.level === 'soon') && (
                  <span className={due.level === 'overdue' ? 'font-medium text-rose-600' : 'font-medium text-amber-600'}>
                    {due.label}
                  </span>
                )}
                <span className="ml-auto font-mono">{pct}% · {p._count.constructs ?? 0}构建/{p._count.milestones}实验</span>
              </div>
            </button>
          )
        })}
      </div>
    </div>
  )
}
