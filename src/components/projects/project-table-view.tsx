'use client'

import { memo } from 'react'
import { AlertTriangle } from 'lucide-react'
import { cn } from '@/lib/utils'
import { STAGE_MAP } from '@/lib/projects/constants'
import { formatProjectDisplayMeta } from '@/lib/projects/display'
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

export const ProjectTableView = memo(function ProjectTableView({
  projects,
  staleDaysThreshold = 7,
  onSelect,
  onPrefetch,
  batchMode = false,
  selectedIds,
  onToggleSelect,
  onToggleSelectAll,
}: {
  projects: TableProjectItem[]
  staleDaysThreshold?: number
  onSelect: (id: string) => void
  onPrefetch?: (id: string) => void
  batchMode?: boolean
  selectedIds?: Set<string>
  onToggleSelect?: (id: string) => void
  onToggleSelectAll?: () => void
}) {
  const allSelected = batchMode && projects.length > 0 && projects.every(p => selectedIds?.has(p.id))
  return (
    <div className="overflow-hidden rounded-xl bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04),0_2px_6px_-1px_rgba(16,24,40,0.03),0_0_0_1px_rgba(16,24,40,0.065)] dark:bg-[#151821] dark:shadow-[0_1px_3px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.06)] dark:ring-1 dark:ring-white/[0.08]">
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-black/[0.06] bg-[#f8f9fb] text-[11px] text-[#71717a] dark:border-white/[0.065] dark:bg-[#11131a] dark:text-zinc-400">
            <tr>
              {batchMode && (
                <th className="w-9 px-3 py-2.5 text-center">
                  <input
                    type="checkbox"
                    aria-label="全选当前列表项目"
                    checked={allSelected}
                    onChange={() => onToggleSelectAll?.()}
                    className="size-3.5 cursor-pointer rounded border-zinc-300 accent-[#3b5bdb] dark:border-zinc-600"
                  />
                </th>
              )}
              <th className="px-4 py-2.5 font-medium">编号 / 项目名称</th>
              <th className="px-3.5 py-2.5 font-medium">客户单位 / 联系人</th>
              <th className="px-3.5 py-2.5 font-medium">样品 / 靶点</th>
              <th className="px-3.5 py-2.5 font-medium">阶段与进度</th>
              <th className="px-3.5 py-2.5 font-medium">负责人</th>
              <th className="px-3.5 py-2.5 font-medium">风险预警</th>
              <th className="px-4 py-2.5 font-medium">最新进展</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.055]">
            {projects.map(p => {
              const stageMeta = STAGE_MAP[p.stage]
              const pct = stageMeta?.progress ?? 0
              const risks = computeProjectRisks(p, staleDaysThreshold)
              const meta = formatProjectDisplayMeta(p, 3)

              const checked = Boolean(batchMode && selectedIds?.has(p.id))
              const ownerInitial = meta.hasOwner ? meta.ownerLabel.trim().slice(0, 1) : ''
              const hasHighRisk = risks.some(r => r.severity === 'high')
              return (
                <tr
                  key={p.id}
                  onClick={() => (batchMode ? onToggleSelect?.(p.id) : onSelect(p.id))}
                  onMouseEnter={() => { if (!batchMode) onPrefetch?.(p.id) }}
                  className={cn(
                    'group cursor-pointer transition-colors hover:bg-[#fafafa] dark:hover:bg-white/[0.03]',
                    checked && 'bg-[#eef2ff]/60 dark:bg-[#5c7cfa]/10',
                  )}
                >
                  {batchMode && (
                    <td
                      className="w-9 px-3 py-3 text-center align-top"
                      onClick={e => e.stopPropagation()}
                    >
                      <input
                        type="checkbox"
                        aria-label={`选择项目 ${meta.displayName}`}
                        checked={checked}
                        onChange={() => onToggleSelect?.(p.id)}
                        className="mt-0.5 size-3.5 cursor-pointer rounded border-zinc-300 accent-[#3b5bdb] dark:border-zinc-600"
                      />
                    </td>
                  )}
                  <td className="max-w-[260px] px-4 py-3 align-top">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-[11px] font-medium tracking-[-0.01em] text-[#71717a] transition-colors group-hover:text-[#09090b] dark:text-zinc-400 dark:group-hover:text-zinc-200">
                        {meta.displayCode}
                      </span>
                      {p.geniusServiceId && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50/70 px-1.5 py-0.2 font-mono text-[9.5px] font-medium text-emerald-700 ring-1 ring-inset ring-emerald-600/15 dark:bg-emerald-500/12 dark:text-emerald-300 dark:ring-emerald-400/20">
                          <span className="size-1.5 rounded-full bg-emerald-500 dark:bg-emerald-400" />
                          G
                        </span>
                      )}
                      {(p.unreadChanges ?? 0) > 0 && (
                        <span className="rounded-full bg-rose-50 px-1.5 py-0.2 font-mono text-[9.5px] font-semibold text-rose-600 ring-1 ring-inset ring-rose-500/15 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-400/25">
                          +{p.unreadChanges}
                        </span>
                      )}
                    </div>
                    <div
                      className="mt-1 truncate text-[13px] font-semibold tracking-[-0.015em] text-[#09090b] transition-colors group-hover:text-[#3b5bdb] dark:text-zinc-100 dark:group-hover:text-[#91a7ff]"
                      title={meta.displayName}
                    >
                      {meta.displayName}
                    </div>
                  </td>

                  <td className="max-w-[190px] px-3.5 py-3 align-top text-[11.5px]">
                    <div className={cn('truncate font-medium text-[#3f3f46] dark:text-zinc-200', !meta.hasOrg && 'font-normal text-[#a1a1aa] dark:text-zinc-500')}>
                      {meta.orgLabel}
                    </div>
                    {meta.contactLabel && (
                      <div className="mt-0.5 truncate text-[11px] text-[#71717a] dark:text-zinc-400">{meta.contactLabel}</div>
                    )}
                  </td>

                  <td className="max-w-[210px] px-3.5 py-3 align-top">
                    {meta.pills.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {meta.pills.map(tag => (
                          <span
                            key={tag}
                            className="rounded-md bg-[#f4f5f7] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#27272a] ring-1 ring-inset ring-black/[0.05] dark:bg-white/[0.055] dark:text-zinc-200 dark:ring-white/[0.09]"
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <span className="text-[11px] text-[#a1a1aa] dark:text-zinc-600">—</span>
                    )}
                  </td>

                  <td className="w-[160px] px-3.5 py-3 align-top">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-medium text-[#27272a] dark:text-zinc-200">{stageMeta?.label ?? p.stage}</span>
                      <span className="font-mono text-[10.5px] tabular-nums text-[#71717a] dark:text-zinc-400">{pct}%</span>
                    </div>
                    <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-[#eceef2] dark:bg-white/[0.08]">
                      <div
                        className={cn(
                          'h-full rounded-full transition-all',
                          hasHighRisk
                            ? 'bg-rose-500 dark:shadow-[0_0_8px_rgba(244,63,94,0.3)]'
                            : pct >= 100
                              ? 'bg-emerald-500 dark:bg-emerald-400'
                              : 'bg-gradient-to-r from-[#3b5bdb] to-[#5c7cfa] dark:from-[#5c7cfa] dark:to-[#748ffc]',
                        )}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </td>

                  <td className="whitespace-nowrap px-3.5 py-3 align-top text-[11.5px]">
                    {meta.hasOwner ? (
                      <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[#3f3f46] dark:text-zinc-200">
                        <span className="inline-flex size-5 items-center justify-center rounded-full bg-[#18181b]/[0.055] text-[9.5px] font-semibold text-[#27272a] ring-1 ring-black/[0.06] dark:bg-white/[0.08] dark:text-zinc-200 dark:ring-white/[0.12]">
                          {ownerInitial}
                        </span>
                        {meta.ownerLabel}
                      </span>
                    ) : (
                      <span className="text-[11px] text-[#a1a1aa] dark:text-zinc-500">{meta.ownerLabel}</span>
                    )}
                  </td>

                  <td className="px-3.5 py-3 align-top">
                    {risks.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {risks.slice(0, 2).map((r, i) => (
                          <span
                            key={i}
                            className={cn(
                              'inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-medium ring-1 ring-inset',
                              r.severity === 'high'
                                ? 'bg-rose-50 text-rose-600 ring-rose-500/15 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-400/25'
                                : r.severity === 'medium'
                                  ? 'bg-amber-50 text-amber-700 ring-amber-500/15 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-400/25'
                                  : 'bg-[#f4f5f7] text-[#52525b] ring-black/[0.05] dark:bg-white/[0.06] dark:text-zinc-300 dark:ring-white/[0.08]',
                            )}
                          >
                            {r.severity === 'high' && <AlertTriangle className="size-2.5" />}
                            {r.label}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 rounded-md bg-emerald-50/70 px-2 py-0.5 text-[10px] font-medium text-emerald-700 ring-1 ring-inset ring-emerald-600/15 dark:bg-emerald-500/12 dark:text-emerald-300 dark:ring-emerald-400/20">
                        <span className="size-1.5 rounded-full bg-emerald-500 dark:bg-emerald-400" />
                        正常
                      </span>
                    )}
                  </td>

                  <td className="max-w-[220px] px-4 py-3 align-top text-[11px]">
                    <div className="truncate text-[#3f3f46] dark:text-zinc-300" title={p.latestActivitySummary || ''}>
                      {p.latestActivitySummary || '—'}
                    </div>
                    <div className="mt-0.5 font-mono text-[10px] tabular-nums text-[#8e8e93] dark:text-zinc-500">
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
})
