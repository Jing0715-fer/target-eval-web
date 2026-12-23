'use client'

import { useState } from 'react'
import { Bell, Building2, CalendarClock, Clock, Columns3, LayoutGrid, Microscope, UserRound } from 'lucide-react'
import { STAGE_MAP, computeDueAlert } from '@/lib/projects/constants'
import { formatProjectDisplayMeta } from '@/lib/projects/display'
import { cn } from '@/lib/utils'
import {
  KANBAN_GROUPS,
  isProjectAllDelivered,
  type ProjectSummary,
} from './types'

const GROUP_DOT_COLOR: Record<string, string> = {
  lead: 'bg-amber-400',
  eval: 'bg-indigo-500',
  active: 'bg-teal-500',
  done: 'bg-emerald-500',
}

function getStageDotColor(stage: string): string {
  if (stage === 'lead') return 'bg-amber-400'
  if (stage === 'evaluating' || stage === 'proposal') return 'bg-[#3b5bdb]'
  if (stage === 'delivered' || stage === 'archived') return 'bg-emerald-500'
  if (stage === 'expressing' || stage === 'purifying') return 'bg-sky-500'
  return 'bg-teal-500'
}

function getMethodDotColor(methodGoal?: string | null): string {
  const m = (methodGoal ?? '').toLowerCase()
  if (m.includes('cryo') || m.includes('电镜')) return 'bg-[#0f766e]'
  if (m.includes('x-ray') || m.includes('晶体')) return 'bg-[#6d28d9]'
  if (m.includes('nmr')) return 'bg-[#b45309]'
  return 'bg-[#3b5bdb]'
}

function ProjectKanbanCard({
  p,
  onSelect,
  onQuickEval,
}: {
  p: ProjectSummary
  onSelect: (id: string) => void
  onQuickEval?: (p: ProjectSummary) => void
}) {
  const due = computeDueAlert(p.dueDate, p.stage, { allDelivered: isProjectAllDelivered(p) })
  const pct = STAGE_MAP[p.stage]?.progress ?? 0
  const meta = formatProjectDisplayMeta(p, 3)

  const progressBarClass =
    due.level === 'overdue'
      ? 'bg-rose-500 dark:bg-rose-500 dark:shadow-[0_0_8px_rgba(244,63,94,0.35)]'
      : pct >= 100
        ? 'bg-emerald-500 dark:bg-emerald-400 dark:shadow-[0_0_8px_rgba(52,211,153,0.35)]'
        : 'bg-gradient-to-r from-[#3b5bdb] to-[#5c7cfa] dark:from-[#5c7cfa] dark:to-[#748ffc] dark:shadow-[0_0_8px_rgba(92,124,250,0.32)]'

  const pillsTotalLen = meta.pills.reduce((sum, t) => sum + t.length, 0)
  const compactPills = meta.pills.length > 2 && pillsTotalLen > 26
  const visiblePills = compactPills ? meta.pills.slice(0, 2) : meta.pills
  const hiddenPillCount = meta.pills.length - visiblePills.length

  return (
    <button
      type="button"
      onClick={() => onSelect(p.id)}
      className="group relative flex h-full flex-col gap-3 rounded-xl bg-white p-4 text-left shadow-[0_1px_2px_rgba(16,24,40,0.04),0_2px_6px_-1px_rgba(16,24,40,0.03),0_0_0_1px_rgba(16,24,40,0.065)] transition-all duration-150 hover:-translate-y-[1.5px] hover:shadow-[0_12px_28px_-8px_rgba(16,24,40,0.12),0_0_0_1px_rgba(59,91,219,0.24)] dark:bg-[#161922] dark:shadow-[0_1px_3px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.065),0_0_0_1px_rgba(255,255,255,0.08)] dark:hover:bg-[#1a1e2a] dark:hover:shadow-[0_12px_28px_-6px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(255,255,255,0.1),0_0_0_1px_rgba(92,124,250,0.38)]"
    >
      {/* 顶部编号与状态行 */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 overflow-hidden">
          <span
            className="truncate font-mono text-[11px] font-medium tracking-[-0.01em] text-[#71717a] transition-colors group-hover:text-[#09090b] dark:text-zinc-400 dark:group-hover:text-zinc-200"
            title={meta.displayCode}
          >
            {meta.displayCode}
          </span>
          {p.priority === 'high' && (
            <span className="shrink-0 whitespace-nowrap rounded-md bg-rose-50 px-1.5 py-0.5 text-[9.5px] font-medium text-rose-600 ring-1 ring-inset ring-rose-500/15 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-400/25">
              高优
            </span>
          )}
          {p.geniusServiceId && (
            <span
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md bg-emerald-50/70 px-1.5 py-0.5 font-mono text-[9.5px] font-medium text-emerald-700 ring-1 ring-inset ring-emerald-600/15 dark:bg-emerald-500/12 dark:text-emerald-300 dark:ring-emerald-400/20"
              title={`已对接 Genius: ${p.geniusCode || p.geniusServiceId}`}
            >
              <span className="size-1.5 rounded-full bg-emerald-500 dark:bg-emerald-400" />
              G
            </span>
          )}
          {(p.unreadChanges ?? 0) > 0 && (
            <span
              className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-full bg-rose-50 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-rose-600 ring-1 ring-inset ring-rose-500/15 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-400/25"
              title="Genius 自动同步发现新动态或报告"
            >
              <Bell className="size-2.5" />+{p.unreadChanges}
            </span>
          )}
        </div>
        <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md bg-[#f4f5f7] px-2 py-0.5 text-[10.5px] font-medium text-[#3f3f46] ring-1 ring-inset ring-black/[0.045] dark:bg-white/[0.06] dark:text-zinc-200 dark:ring-white/[0.09]">
          <span className={cn('size-1.5 rounded-full', getStageDotColor(p.stage))} />
          {STAGE_MAP[p.stage]?.short ?? STAGE_MAP[p.stage]?.label ?? p.stage}
        </span>
      </div>

      {/* 标题与客户/负责人紧密编组（Gestalt 亲近律） */}
      <div className="space-y-1.5">
        <div
          className="line-clamp-2 text-[14.5px] font-semibold leading-[1.35] tracking-[-0.02em] text-[#09090b] transition-colors group-hover:text-[#3b5bdb] dark:text-zinc-50 dark:group-hover:text-[#91a7ff]"
          title={meta.displayName}
        >
          {meta.displayName}
        </div>

        <div className="flex items-center justify-between gap-2 text-[11.5px] text-[#71717a] dark:text-zinc-400">
          <div
            className="flex min-w-0 flex-1 items-center gap-1.5"
            title={`${meta.orgLabel}${meta.contactLabel ? ` · ${meta.contactLabel}` : ''}`}
          >
            <Building2 className="size-3.5 shrink-0 text-[#a1a1aa] dark:text-zinc-500" />
            <span className={cn('truncate', meta.hasOrg ? 'text-[#52525b] dark:text-zinc-300' : 'text-[#a1a1aa] dark:text-zinc-500')}>
              {meta.orgLabel}
              {meta.contactLabel ? ` · ${meta.contactLabel}` : ''}
            </span>
          </div>
          <div
            className="inline-flex shrink-0 items-center gap-1.5 text-[11px]"
            title={`负责人：${meta.ownerLabel}`}
          >
            <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-[#18181b]/[0.055] text-[9.5px] font-semibold text-[#27272a] ring-1 ring-black/[0.06] dark:bg-white/[0.08] dark:text-zinc-200 dark:ring-white/[0.12]">
              {meta.hasOwner ? meta.ownerLabel.trim().slice(0, 1) : <UserRound className="size-2.5" />}
            </span>
            <span className={cn('max-w-[72px] truncate', meta.hasOwner ? 'font-medium text-[#3f3f46] dark:text-zinc-300' : 'text-[#a1a1aa] dark:text-zinc-500')}>
              {meta.ownerLabel}
            </span>
          </div>
        </div>
      </div>

      {/* 样品 / UniProt 靶点：单行齐平，避免同行卡片高度参差 */}
      {meta.pills.length > 0 && (
        <div
          className="flex items-center gap-1.5 overflow-hidden text-[10.5px]"
          title={meta.pills.join(' · ')}
        >
          {visiblePills.map(tag => (
            <span
              key={tag}
              className="max-w-[140px] truncate rounded-md bg-[#f4f5f7] px-1.5 py-0.5 font-mono text-[#27272a] ring-1 ring-inset ring-black/[0.05] dark:bg-white/[0.055] dark:text-zinc-200 dark:ring-white/[0.09]"
            >
              {tag}
            </span>
          ))}
          {hiddenPillCount > 0 && (
            <span className="shrink-0 rounded-md bg-black/[0.045] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#52525b] ring-1 ring-inset ring-black/[0.05] dark:bg-white/[0.08] dark:text-zinc-300 dark:ring-white/[0.1]">
              +{hiddenPillCount}
            </span>
          )}
        </div>
      )}

      {/* 最新动态：内嵌微质感状态条 */}
      {p.latestActivitySummary && (
        <div
          className="flex items-center gap-1.5 rounded-lg bg-[#f8f9fb] px-2.5 py-1.5 text-[11px] text-[#52525b] ring-1 ring-inset ring-black/[0.035] dark:bg-[#0d0f15]/90 dark:text-zinc-300/90 dark:ring-white/[0.06]"
          title={p.latestActivitySummary}
        >
          <Clock className="size-3 shrink-0 text-[#9ca3af] dark:text-zinc-500" />
          <span className="truncate">{p.latestActivitySummary}</span>
        </div>
      )}

      {/* 意向线索商机信息 */}
      {(p.stage === 'lead' || p.leadMeta) && (
        <div className="rounded-lg border border-amber-200/80 bg-amber-50/40 px-2.5 py-2 text-[10px] dark:border-amber-500/20 dark:bg-amber-500/[0.06]">
          <div className="flex flex-wrap items-center justify-between gap-1 text-amber-800 dark:text-amber-300">
            <span className="truncate font-medium">
              {[p.leadMeta?.bdOwner ? `BD: ${p.leadMeta.bdOwner}` : null, p.leadMeta?.estimatedBudget].filter(Boolean).join(' · ') || '意向线索跟进中'}
            </span>
            {typeof p.leadMeta?.winProbability === 'number' && (
              <span className="shrink-0 font-mono font-semibold tabular-nums">{p.leadMeta.winProbability}%</span>
            )}
          </div>
          {typeof p.leadMeta?.winProbability === 'number' && (
            <div className="mt-1 h-[3px] w-full overflow-hidden rounded-full bg-amber-200/70 dark:bg-amber-500/20">
              <div className="h-full rounded-full bg-amber-500" style={{ width: `${p.leadMeta.winProbability}%` }} />
            </div>
          )}
          <div className="mt-1.5 flex items-center justify-between gap-1 text-[9.5px] text-muted-foreground">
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
                className="inline-flex items-center gap-0.5 rounded bg-[#eef2ff] px-1.5 py-0.5 font-medium text-[#3b5bdb] transition hover:bg-[#e0e7ff] dark:bg-indigo-500/15 dark:text-indigo-300"
              >
                <Microscope className="size-2.5" />
                发起评估
              </span>
            )}
          </div>
        </div>
      )}

      {/* 底部进度条与统计：统一底线对齐 */}
      <div className="mt-auto space-y-2 border-t border-black/[0.045] pt-2.5 dark:border-white/[0.065]">
        <div className="flex items-center gap-2.5">
          <div className="h-1 flex-1 overflow-hidden rounded-full bg-[#eceef2] dark:bg-white/[0.08]">
            <div
              className={cn('h-full rounded-full transition-all duration-300', progressBarClass)}
              style={{ width: `${pct}%` }}
            />
          </div>
          <span className="shrink-0 font-mono text-[10.5px] font-medium tabular-nums text-[#71717a] dark:text-zinc-400">
            {pct}%
          </span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10.5px] text-[#71717a] dark:text-zinc-400">
          {(due.level === 'overdue' || due.level === 'soon') ? (
            <span className={cn(
              'rounded-md px-1.5 py-0.5 font-medium',
              due.level === 'overdue'
                ? 'bg-rose-50 text-rose-600 ring-1 ring-inset ring-rose-500/15 dark:bg-rose-500/15 dark:text-rose-300'
                : 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-500/15 dark:bg-amber-500/15 dark:text-amber-300',
            )}>
              {due.label}
            </span>
          ) : p.methodGoal ? (
            <span className="inline-flex min-w-0 items-center gap-1.5 truncate font-mono text-[10.5px] text-[#52525b] dark:text-zinc-300">
              <span className={cn('size-1.5 shrink-0 rounded-full', getMethodDotColor(p.methodGoal))} />
              <span className="truncate">{p.methodGoal}</span>
            </span>
          ) : (
            <span />
          )}
          <div className="ml-auto flex items-center gap-1.5 font-mono text-[10px] tabular-nums text-[#8e8e93] dark:text-zinc-500">
            <span>{p._count.constructs ?? 0} 构建</span>
            <span className="opacity-40">·</span>
            <span>{p._count.milestones} 动态</span>
            <span className="opacity-40">·</span>
            <span>{p._count.deliverables} 交付</span>
          </div>
        </div>
      </div>
    </button>
  )
}

export function ProjectKanbanView({
  projects,
  onSelect,
  onQuickEval,
}: {
  projects: ProjectSummary[]
  onSelect: (id: string) => void
  onQuickEval?: (p: ProjectSummary) => void
}) {
  const [showEmptyColumns, setShowEmptyColumns] = useState(false)

  const grouped = KANBAN_GROUPS.map(grp => ({
    ...grp,
    items: projects.filter(p => (grp.stages as readonly string[]).includes(p.stage)),
  }))

  const activeGroups = grouped.filter(g => g.items.length > 0)
  const emptyGroups = grouped.filter(g => g.items.length === 0)
  const visibleGroups = showEmptyColumns || activeGroups.length === 0 ? grouped : activeGroups

  // 根据活跃泳道数量自适应列宽：
  // - 仅 1 个活跃泳道：宽屏每行 4 卡平铺，兼顾信息密度与横向视野
  // - 2 个活跃泳道：双列并排，内部卡片在大屏采用 2 列网格
  // - 3~4 个泳道：经典多列看板
  const outerGridClass =
    visibleGroups.length === 1
      ? 'grid grid-cols-1 gap-4'
      : visibleGroups.length === 2
        ? 'grid grid-cols-1 items-start gap-4 lg:grid-cols-2'
        : visibleGroups.length === 3
          ? 'grid grid-cols-1 items-start gap-4 md:grid-cols-2 xl:grid-cols-3'
          : 'grid grid-cols-1 items-start gap-4 md:grid-cols-2 xl:grid-cols-4'

  const innerCardsClass =
    visibleGroups.length === 1
      ? 'grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4'
      : visibleGroups.length === 2
        ? 'grid grid-cols-1 gap-3.5 2xl:grid-cols-2'
        : 'flex flex-col gap-3'

  const inlineCollapseControl = emptyGroups.length > 0 && activeGroups.length > 0 && visibleGroups.length === 1

  return (
    <div className="space-y-3.5">
      {emptyGroups.length > 0 && activeGroups.length > 0 && !inlineCollapseControl && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#f2f3f5]/80 px-3.5 py-2 text-[11px] text-[#71717a] ring-1 ring-inset ring-black/[0.04] dark:bg-[#101218] dark:text-zinc-400 dark:ring-white/[0.06]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span>{showEmptyColumns ? '全部阶段泳道已展开：' : '已折叠空阶段：'}</span>
            {emptyGroups.map(g => (
              <span
                key={g.key}
                className="inline-flex items-center gap-1.5 rounded-md bg-white px-2 py-0.5 text-[10.5px] shadow-[0_1px_1px_rgba(0,0,0,0.03),0_0_0_1px_rgba(0,0,0,0.05)] dark:bg-[#161922] dark:shadow-none dark:ring-1 dark:ring-white/[0.07]"
              >
                <span className={cn('size-1.5 rounded-full', GROUP_DOT_COLOR[g.key] ?? 'bg-muted-foreground')} />
                <span>{g.label}</span>
                <span className="font-mono text-[10px] opacity-70">0</span>
              </span>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setShowEmptyColumns(v => !v)}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-white px-2.5 py-1 text-[11px] font-medium text-[#3f3f46] shadow-[0_1px_2px_rgba(16,24,40,0.04),0_0_0_1px_rgba(16,24,40,0.08)] transition-colors hover:bg-[#fafafa] dark:bg-[#161922] dark:text-zinc-200 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] dark:ring-1 dark:ring-white/[0.09] dark:hover:bg-[#1c202c]"
          >
            {showEmptyColumns ? <LayoutGrid className="size-3 text-[#71717a]" /> : <Columns3 className="size-3 text-[#71717a]" />}
            {showEmptyColumns ? '折叠空列' : '展开全部 4 列'}
          </button>
        </div>
      )}

      <div className={outerGridClass}>
        {visibleGroups.map(grp => (
          <div
            key={grp.key}
            className="flex flex-col gap-3.5 rounded-2xl bg-[#f2f3f6]/75 p-4 shadow-[inset_0_1px_2px_rgba(16,24,40,0.025)] ring-1 ring-inset ring-black/[0.055] dark:bg-[#101218] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.03)] dark:ring-white/[0.065]"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.05] px-0.5 pb-3 dark:border-white/[0.065]">
              <div className="flex items-center gap-2">
                <span className={cn('size-2 rounded-full', GROUP_DOT_COLOR[grp.key] ?? 'bg-slate-400')} />
                <span className="text-[13px] font-semibold tracking-[-0.015em] text-[#09090b] dark:text-zinc-100">{grp.label}</span>
                <span className="rounded-full bg-black/[0.05] px-2 py-0.5 font-mono text-[11px] font-medium leading-none tabular-nums text-[#52525b] dark:bg-white/[0.08] dark:text-zinc-300">
                  {grp.items.length}
                </span>
              </div>

              {inlineCollapseControl && (
                <div className="flex flex-wrap items-center gap-2.5 text-[11px] text-[#71717a] dark:text-zinc-400">
                  <span className="hidden sm:inline">已折叠 {emptyGroups.length} 个空阶段</span>
                  <button
                    type="button"
                    onClick={() => setShowEmptyColumns(true)}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-white px-2.5 py-1 text-[11px] font-medium text-[#3f3f46] shadow-[0_1px_2px_rgba(16,24,40,0.05),0_0_0_1px_rgba(16,24,40,0.08)] transition-colors hover:bg-[#fafafa] dark:bg-[#161922] dark:text-zinc-200 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_0_0_1px_rgba(255,255,255,0.09)] dark:hover:bg-[#1c202c]"
                  >
                    <Columns3 className="size-3 text-[#71717a] dark:text-zinc-400" />
                    展开全部 4 列
                  </button>
                </div>
              )}
            </div>

            {grp.items.length > 0 ? (
              <div className={innerCardsClass}>
                {grp.items.map(p => (
                  <ProjectKanbanCard
                    key={p.id}
                    p={p}
                    onSelect={onSelect}
                    onQuickEval={onQuickEval}
                  />
                ))}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-black/[0.1] bg-white/60 py-8 text-center text-[11px] text-[#a1a1aa] dark:border-white/[0.08] dark:bg-white/[0.02]">
                暂无项目
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
