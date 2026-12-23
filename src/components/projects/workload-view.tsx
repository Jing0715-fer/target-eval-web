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
      <div className="overflow-hidden rounded-xl bg-white p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04),0_2px_6px_-1px_rgba(16,24,40,0.03),0_0_0_1px_rgba(16,24,40,0.065)] dark:bg-[#151821] dark:shadow-[0_1px_3px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.06)] dark:ring-1 dark:ring-white/[0.08]">
        <div className="mb-3 flex items-center gap-2">
          <span className="flex size-6 items-center justify-center rounded-md bg-rose-50 text-rose-600 ring-1 ring-inset ring-rose-500/15 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-400/25">
            <CalendarClock className="size-3.5" />
          </span>
          <h3 className="text-[13px] font-semibold tracking-[-0.015em] text-[#09090b] dark:text-zinc-100">本周到期与已逾期项目</h3>
          <span className="rounded-md bg-black/[0.045] px-1.5 py-0.5 font-mono text-[10.5px] font-medium tabular-nums text-[#52525b] dark:bg-white/[0.07] dark:text-zinc-300">
            {urgent.length}
          </span>
        </div>
        {urgent.length === 0 ? (
          <p className="text-xs text-[#71717a] dark:text-zinc-400">当前没有逾期或 7 天内到期的在手项目。</p>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {urgent.map(u => (
              <button
                key={u.id}
                type="button"
                onClick={() => onSelectProject(u.id)}
                className={cn(
                  'group flex flex-col gap-1.5 rounded-xl p-3 text-left text-xs ring-1 ring-inset transition-all hover:-translate-y-[1px]',
                  u.overdue
                    ? 'bg-rose-50/45 ring-rose-500/20 hover:bg-rose-50/70 dark:bg-rose-500/[0.07] dark:ring-rose-500/25 dark:hover:bg-rose-500/[0.11]'
                    : 'bg-amber-50/45 ring-amber-500/20 hover:bg-amber-50/70 dark:bg-amber-500/[0.07] dark:ring-amber-500/25 dark:hover:bg-amber-500/[0.11]',
                )}
              >
                <div className="flex items-center gap-1.5">
                  <span className="rounded-md bg-white/90 px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#3f3f46] ring-1 ring-inset ring-black/[0.06] dark:bg-[#0d0f15]/80 dark:text-zinc-300 dark:ring-white/[0.08]">
                    {u.code}
                  </span>
                  <span className={cn(
                    'ml-auto rounded-full px-2 py-0.5 font-mono text-[10px] font-medium ring-1 ring-inset',
                    u.overdue
                      ? 'bg-rose-50 text-rose-600 ring-rose-500/15 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-400/25'
                      : 'bg-amber-50 text-amber-700 ring-amber-500/15 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-400/25',
                  )}>
                    {u.overdue ? `已逾期 · ${u.dueDate}` : `即将到期 · ${u.dueDate}`}
                  </span>
                </div>
                <div className="truncate text-[13px] font-semibold tracking-[-0.015em] text-[#09090b] dark:text-zinc-100">{u.name}</div>
                <div className="text-[11px] text-[#71717a] dark:text-zinc-400">
                  负责人：{u.owner} · {u.stageLabel}
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 按负责人聚合工作负载卡片 */}
      <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-3">
        {owners.map(o => {
          const initial = o.owner.trim().slice(0, 1) || '?'
          const activeRatio = o.totalCount > 0 ? Math.round((o.activeCount / o.totalCount) * 100) : 0
          return (
            <div
              key={o.owner}
              className="flex flex-col gap-3.5 overflow-hidden rounded-xl bg-white p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04),0_2px_6px_-1px_rgba(16,24,40,0.03),0_0_0_1px_rgba(16,24,40,0.065)] dark:bg-[#161922] dark:shadow-[0_1px_3px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.065),0_0_0_1px_rgba(255,255,255,0.08)]"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="flex size-8.5 items-center justify-center rounded-full bg-[#18181b]/[0.055] text-xs font-semibold text-[#27272a] ring-1 ring-black/[0.06] dark:bg-white/[0.08] dark:text-zinc-200 dark:ring-white/[0.12]">
                    {o.owner === '未分配' ? <Users className="size-4" /> : initial}
                  </span>
                  <div>
                    <div className="text-[13.5px] font-semibold tracking-[-0.015em] text-[#09090b] dark:text-zinc-100">{o.owner}</div>
                    <div className="text-[11px] text-[#71717a] dark:text-zinc-400">
                      进行中 <span className="font-mono font-semibold text-[#09090b] dark:text-zinc-200">{o.activeCount}</span> · 已交付 {o.deliveredCount} · 共 {o.totalCount} 项
                    </div>
                  </div>
                </div>
                {o.unreadChanges > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-rose-600 ring-1 ring-inset ring-rose-500/15 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-400/25">
                    <Bell className="size-2.5" />
                    +{o.unreadChanges}
                  </span>
                )}
              </div>

              {/* 在研占比微条 */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[10.5px] text-[#71717a] dark:text-zinc-400">
                  <span>在研占比</span>
                  <span className="font-mono font-medium tabular-nums text-[#3f3f46] dark:text-zinc-300">{activeRatio}%</span>
                </div>
                <div className="h-1 overflow-hidden rounded-full bg-[#eceef2] dark:bg-white/[0.08]">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#3b5bdb] to-[#5c7cfa] transition-all dark:from-[#5c7cfa] dark:to-[#748ffc] dark:shadow-[0_0_8px_rgba(92,124,250,0.3)]"
                    style={{ width: `${activeRatio}%` }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 divide-x divide-black/[0.055] overflow-hidden rounded-lg bg-[#f8f9fb] text-center text-[11px] ring-1 ring-inset ring-black/[0.045] dark:divide-white/[0.06] dark:bg-[#0d0f15]/90 dark:ring-white/[0.06]">
                <div className={cn('px-2 py-2', o.overdueCount > 0 ? 'bg-rose-50/70 text-rose-600 dark:bg-rose-500/[0.08] dark:text-rose-300' : 'text-[#71717a] dark:text-zinc-400')}>
                  <div className="font-mono text-[15px] font-semibold tabular-nums">{o.overdueCount}</div>
                  <div className="mt-0.5 text-[10px]">逾期</div>
                </div>
                <div className="px-2 py-2 text-[#71717a] dark:text-zinc-400">
                  <div className="font-mono text-[15px] font-semibold text-[#09090b] tabular-nums dark:text-zinc-100">{o.highPriorityCount}</div>
                  <div className="mt-0.5 text-[10px]">高优</div>
                </div>
                <div className={cn('px-2 py-2', o.blockedMilestones > 0 ? 'bg-amber-50/70 text-amber-700 dark:bg-amber-500/[0.08] dark:text-amber-300' : 'text-[#71717a] dark:text-zinc-400')}>
                  <div className="font-mono text-[15px] font-semibold tabular-nums">{o.blockedMilestones}</div>
                  <div className="mt-0.5 text-[10px]">受阻节点</div>
                </div>
              </div>

              <div className="divide-y divide-black/[0.045] overflow-hidden rounded-lg bg-[#f8f9fb]/70 ring-1 ring-inset ring-black/[0.045] dark:divide-white/[0.05] dark:bg-[#0d0f15]/70 dark:ring-white/[0.06]">
                {o.projects.slice(0, 6).map(p => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onSelectProject(p.id)}
                    className="group flex w-full items-center gap-2 px-3 py-2 text-left text-[11.5px] transition-colors hover:bg-black/[0.03] dark:hover:bg-white/[0.04]"
                  >
                    <span className="shrink-0 whitespace-nowrap font-mono text-[10px] font-medium text-[#71717a] dark:text-zinc-400">
                      {p.code}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-medium text-[#27272a] transition-colors group-hover:text-[#3b5bdb] dark:text-zinc-200 dark:group-hover:text-[#91a7ff]">
                      {p.name}
                    </span>
                    {p.overdue && <AlertTriangle className="size-3 shrink-0 text-rose-500" />}
                    <span className="ml-auto shrink-0 whitespace-nowrap rounded-md bg-white px-1.5 py-0.5 text-[10px] font-medium text-[#52525b] ring-1 ring-inset ring-black/[0.05] dark:bg-white/[0.06] dark:text-zinc-300 dark:ring-white/[0.08]">
                      {p.stageLabel}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
