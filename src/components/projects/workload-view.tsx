'use client'

import { useEffect, useState } from 'react'
import { AlertTriangle, Bell, CalendarClock, LoaderCircle, Users } from 'lucide-react'
import { cn } from '@/lib/utils'

interface WorkloadOwner {
  owner: string
  totalCount: number
  activeCount: number
  deliveredCount: number
  overdueCount: number
  highPriorityCount: number
  blockedMilestones: number
  unreadChanges: number
  projects: Array<{
    id: string
    code: string
    name: string
    stage: string
    stageLabel: string
    priority: string
    dueDate: string | null
    overdue: boolean
    dueWithin7Days: boolean
  }>
}

interface UrgentProject {
  id: string
  code: string
  name: string
  owner: string
  stage: string
  stageLabel: string
  dueDate: string
  overdue: boolean
}

export function WorkloadView({
  refreshKey,
  onSelectProject,
}: {
  refreshKey: number
  onSelectProject: (id: string) => void
}) {
  const [loading, setLoading] = useState(true)
  const [owners, setOwners] = useState<WorkloadOwner[]>([])
  const [urgent, setUrgent] = useState<UrgentProject[]>([])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    fetch('/api/projects/workload')
      .then(r => r.json())
      .then(data => {
        if (!cancelled && data?.ok) {
          setOwners(data.owners ?? [])
          setUrgent(data.urgentProjects ?? [])
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => { cancelled = true }
  }, [refreshKey])

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-16 text-xs text-muted-foreground">
        <LoaderCircle className="size-4 animate-spin text-primary" />
        正在统计各负责人工作负载与本周到期清单…
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {/* 本周到期与逾期预警条 */}
      <div className="rounded-xl border border-border bg-card p-4">
        <div className="mb-2.5 flex items-center gap-2">
          <CalendarClock className="size-4 text-rose-500" />
          <h3 className="text-xs font-semibold">本周到期与已逾期项目（{urgent.length}）</h3>
        </div>
        {urgent.length === 0 ? (
          <p className="text-xs text-muted-foreground">当前没有逾期或 7 天内到期的在手项目。</p>
        ) : (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {urgent.map(u => (
              <button
                key={u.id}
                type="button"
                onClick={() => onSelectProject(u.id)}
                className={cn(
                  'flex flex-col gap-1 rounded-lg border p-2.5 text-left text-xs transition hover:shadow-xs',
                  u.overdue
                    ? 'border-rose-500/40 bg-rose-500/[0.05] hover:border-rose-500/70'
                    : 'border-amber-500/40 bg-amber-500/[0.05] hover:border-amber-500/70',
                )}
              >
                <div className="flex items-center gap-1.5">
                  <span className="font-mono text-[10.5px] text-muted-foreground">{u.code}</span>
                  <span className={cn(
                    'ml-auto rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold',
                    u.overdue ? 'bg-rose-500/15 text-rose-600 dark:text-rose-300' : 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
                  )}>
                    {u.overdue ? `已逾期 · ${u.dueDate}` : `即将到期 · ${u.dueDate}`}
                  </span>
                </div>
                <div className="truncate font-semibold">{u.name}</div>
                <div className="text-[11px] text-muted-foreground">
                  负责人：{u.owner} · {u.stageLabel}
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 按负责人聚合工作负载卡片 */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {owners.map(o => (
          <div key={o.owner} className="flex flex-col gap-2.5 rounded-xl border border-border bg-card p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="flex size-7 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-primary">
                  <Users className="size-3.5" />
                </span>
                <div>
                  <div className="text-sm font-semibold">{o.owner}</div>
                  <div className="text-[11px] text-muted-foreground">
                    进行中 {o.activeCount} · 已交付 {o.deliveredCount} · 共 {o.totalCount} 项
                  </div>
                </div>
              </div>
              {o.unreadChanges > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-rose-600 dark:text-rose-300">
                  <Bell className="size-3" />
                  +{o.unreadChanges}
                </span>
              )}
            </div>

            <div className="grid grid-cols-3 gap-1.5 text-center text-[11px]">
              <div className={cn('rounded-lg border px-2 py-1.5', o.overdueCount > 0 ? 'border-rose-500/35 bg-rose-500/10 text-rose-600 dark:text-rose-300' : 'border-border bg-muted/30 text-muted-foreground')}>
                <div className="text-sm font-bold tabular-nums">{o.overdueCount}</div>
                <div>逾期</div>
              </div>
              <div className="rounded-lg border border-border bg-muted/30 px-2 py-1.5 text-muted-foreground">
                <div className="text-sm font-bold text-foreground tabular-nums">{o.highPriorityCount}</div>
                <div>高优</div>
              </div>
              <div className={cn('rounded-lg border px-2 py-1.5', o.blockedMilestones > 0 ? 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300' : 'border-border bg-muted/30 text-muted-foreground')}>
                <div className="text-sm font-bold tabular-nums">{o.blockedMilestones}</div>
                <div>受阻节点</div>
              </div>
            </div>

            <div className="divide-y divide-border/60 rounded-lg border border-border/70 bg-background">
              {o.projects.slice(0, 6).map(p => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onSelectProject(p.id)}
                  className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left text-[11.5px] hover:bg-accent/50"
                >
                  <span className="shrink-0 whitespace-nowrap font-mono text-[10px] text-muted-foreground">{p.code}</span>
                  <span className="min-w-0 flex-1 truncate font-medium">{p.name}</span>
                  {p.overdue && <AlertTriangle className="size-3 shrink-0 text-rose-500" />}
                  <span className="ml-auto shrink-0 whitespace-nowrap rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                    {p.stageLabel}
                  </span>
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
