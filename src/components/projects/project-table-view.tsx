'use client'

import { AlertTriangle } from 'lucide-react'
import { cn } from '@/lib/utils'
import { STAGE_MAP } from '@/lib/projects/constants'
import { computeProjectRisks, type RiskInputProject } from '@/lib/projects/risk'

export interface TableProjectItem extends RiskInputProject {
  id: string
  code: string
  name: string
  clientOrg: string | null
  clientContact: string | null
  owner: string | null
  priority: string
  targetIds: string[]
  sampleNames?: string[]
  latestActivitySummary?: string | null
  geniusServiceId?: string | null
  geniusCode?: string | null
  unreadChanges?: number
  updatedAt: string
}

export function ProjectTableView({
  projects,
  staleDaysThreshold = 7,
  onSelect,
}: {
  projects: TableProjectItem[]
  staleDaysThreshold?: number
  onSelect: (id: string) => void
}) {
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-border bg-muted/40 text-[11px] text-muted-foreground">
            <tr>
              <th className="px-3 py-2.5 font-medium">编号 / 项目名称</th>
              <th className="px-3 py-2.5 font-medium">客户单位 / 联系人</th>
              <th className="px-3 py-2.5 font-medium">样品 / 靶点</th>
              <th className="px-3 py-2.5 font-medium">阶段与进度</th>
              <th className="px-3 py-2.5 font-medium">负责人</th>
              <th className="px-3 py-2.5 font-medium">风险预警</th>
              <th className="px-3 py-2.5 font-medium">最新进展</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/70">
            {projects.map(p => {
              const stageMeta = STAGE_MAP[p.stage]
              const pct = stageMeta?.progress ?? 0
              const risks = computeProjectRisks(p, staleDaysThreshold)
              const pills = [
                ...(p.sampleNames ?? []),
                ...p.targetIds.filter(t => !(p.sampleNames ?? []).includes(t)),
              ].slice(0, 3)

              return (
                <tr
                  key={p.id}
                  onClick={() => onSelect(p.id)}
                  className="cursor-pointer transition-colors hover:bg-accent/40"
                >
                  <td className="max-w-[240px] px-3 py-2.5 align-top">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-[10.5px] font-semibold text-primary">
                        {p.geniusCode || p.code}
                      </span>
                      {p.geniusServiceId && (
                        <span className="rounded bg-emerald-500/15 px-1 py-0.2 text-[9.5px] font-medium text-emerald-700 dark:text-emerald-300">
                          Genius
                        </span>
                      )}
                      {(p.unreadChanges ?? 0) > 0 && (
                        <span className="rounded-full bg-rose-500 px-1.5 py-0.2 text-[9.5px] font-semibold text-white">
                          +{p.unreadChanges}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 truncate font-medium text-foreground" title={p.name}>
                      {p.name}
                    </div>
                  </td>

                  <td className="max-w-[180px] px-3 py-2.5 align-top text-[11px]">
                    <div className="truncate font-medium">{p.clientOrg || '—'}</div>
                    {p.clientContact && (
                      <div className="truncate text-muted-foreground">{p.clientContact}</div>
                    )}
                  </td>

                  <td className="max-w-[200px] px-3 py-2.5 align-top">
                    {pills.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {pills.map(tag => (
                          <span
                            key={tag}
                            className="rounded border border-primary/25 bg-primary/5 px-1.5 py-0.5 font-mono text-[10px] font-medium text-primary"
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <span className="text-[11px] text-muted-foreground">—</span>
                    )}
                  </td>

                  <td className="w-[140px] px-3 py-2.5 align-top">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-medium">{stageMeta?.label ?? p.stage}</span>
                      <span className="font-mono text-[10px] text-muted-foreground">{pct}%</span>
                    </div>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
                      <div className="h-full rounded-full bg-primary/75" style={{ width: `${pct}%` }} />
                    </div>
                  </td>

                  <td className="px-3 py-2.5 align-top text-[11px] text-muted-foreground">
                    {p.owner || '—'}
                  </td>

                  <td className="px-3 py-2.5 align-top">
                    {risks.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {risks.slice(0, 2).map((r, i) => (
                          <span
                            key={i}
                            className={cn(
                              'inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-medium',
                              r.severity === 'high'
                                ? 'bg-red-500/15 text-red-600 dark:text-red-400'
                                : r.severity === 'medium'
                                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                  : 'bg-muted text-muted-foreground',
                            )}
                          >
                            {r.severity === 'high' && <AlertTriangle className="size-2.5" />}
                            {r.label}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <span className="text-[10.5px] text-emerald-600 dark:text-emerald-400">正常</span>
                    )}
                  </td>

                  <td className="max-w-[200px] px-3 py-2.5 align-top text-[11px]">
                    <div className="truncate text-foreground/85" title={p.latestActivitySummary || ''}>
                      {p.latestActivitySummary || '—'}
                    </div>
                    <div className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                      {p.updatedAt.slice(0, 10)}
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
