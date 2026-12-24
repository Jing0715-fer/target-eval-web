'use client'

import { memo, useMemo, useState } from 'react'
import { Bell, Building2, CalendarClock, Clock, Microscope, Plus, UserRound } from 'lucide-react'
import { STAGE_MAP, computeDueAlert } from '@/lib/projects/constants'
import { formatProjectDisplayMeta } from '@/lib/projects/display'
import { cn } from '@/lib/utils'
import {
  KANBAN_GROUPS,
  isProjectAllDelivered,
  type ProjectSummary,
} from './types'

export type KanbanSwimlaneMode = 'execution' | 'lifecycle'

const EXECUTION_KANBAN_GROUPS = [
  {
    key: 'construct',
    label: '构建设计',
    stages: ['contracted', 'construct_design'],
    dot: 'bg-sky-500 dark:bg-sky-400',
  },
  {
    key: 'expression',
    label: '表达纯化',
    stages: ['expression', 'purification'],
    dot: 'bg-violet-500 dark:bg-violet-400',
  },
  {
    key: 'grid',
    label: '负染制样',
    stages: ['cryoem_grid'],
    dot: 'bg-teal-500 dark:bg-teal-400',
  },
  {
    key: 'analysis',
    label: '电镜解析',
    stages: ['data_collection', 'structure_solved'],
    dot: 'bg-indigo-500 dark:bg-indigo-400',
  },
] as const

const EXECUTION_STAGE_SET = new Set<string>(EXECUTION_KANBAN_GROUPS.flatMap(g => [...g.stages]))

const LIFECYCLE_DOT_COLOR: Record<string, string> = {
  '意向线索': 'bg-amber-400',
  '评估立项': 'bg-indigo-500',
  '实验执行': 'bg-teal-500',
  '结果交付': 'bg-emerald-500',
}

function getStageBadgeStyle(stage: string): { pill: string; accentBar: string } {
  if (stage === 'lead') {
    return {
      pill: 'bg-amber-500/12 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300',
      accentBar: 'before:bg-amber-400',
    }
  }
  if (stage === 'evaluating' || stage === 'contracted' || stage === 'construct_design') {
    return {
      pill: 'bg-sky-500/12 text-sky-700 dark:bg-sky-500/20 dark:text-sky-300',
      accentBar: 'before:bg-sky-500 dark:before:bg-sky-400',
    }
  }
  if (stage === 'expression' || stage === 'purification') {
    return {
      pill: 'bg-violet-500/12 text-violet-700 dark:bg-violet-500/20 dark:text-violet-300',
      accentBar: 'before:bg-violet-500 dark:before:bg-violet-400',
    }
  }
  if (stage === 'cryoem_grid') {
    return {
      pill: 'bg-teal-500/12 text-teal-700 dark:bg-teal-500/20 dark:text-teal-300',
      accentBar: 'before:bg-teal-500 dark:before:bg-teal-400',
    }
  }
  if (stage === 'data_collection' || stage === 'structure_solved') {
    return {
      pill: 'bg-indigo-500/12 text-indigo-700 dark:bg-indigo-500/22 dark:text-indigo-300',
      accentBar: 'before:bg-indigo-500 dark:before:bg-indigo-400',
    }
  }
  if (stage === 'delivered') {
    return {
      pill: 'bg-emerald-500/12 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300',
      accentBar: 'before:bg-emerald-500 dark:before:bg-emerald-400',
    }
  }
  return {
    pill: 'bg-rose-500/12 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300',
    accentBar: 'before:bg-rose-500 dark:before:bg-rose-400',
  }
}

function getMethodDotColor(methodGoal?: string | null): string {
  const m = (methodGoal ?? '').toLowerCase()
  if (m.includes('cryo') || m.includes('电镜')) return 'bg-teal-500 dark:bg-teal-400'
  if (m.includes('x-ray') || m.includes('晶体')) return 'bg-violet-500 dark:bg-violet-400'
  if (m.includes('nmr')) return 'bg-amber-500 dark:bg-amber-400'
  return 'bg-indigo-500 dark:bg-indigo-400'
}

const ProjectKanbanCard = memo(function ProjectKanbanCard({
  p,
  onSelect,
  onPrefetch,
  onQuickEval,
}: {
  p: ProjectSummary
  onSelect: (id: string) => void
  onPrefetch?: (id: string) => void
  onQuickEval?: (p: ProjectSummary) => void
}) {
  const due = computeDueAlert(p.dueDate, p.stage, { allDelivered: isProjectAllDelivered(p) })
  const pct = STAGE_MAP[p.stage]?.progress ?? 0
  const meta = formatProjectDisplayMeta(p, 3)
  const stageStyle = getStageBadgeStyle(p.stage)
  const hasAlert = due.level === 'overdue' || (p.unreadChanges ?? 0) > 0 || Boolean(p.hasBlockedMilestone)

  // 平直贴边的 3.5px 语义左色条 + 告警卡极淡左侧微光渲染
  const leftAccentClass = hasAlert
    ? 'before:bg-rose-500 dark:before:bg-rose-400 dark:bg-[linear-gradient(90deg,rgba(244,63,94,0.075)_0%,rgba(20,28,43,0)_26%)]'
    : stageStyle.accentBar

  const progressBarClass =
    due.level === 'overdue'
      ? 'bg-gradient-to-r from-rose-500 to-pink-500 dark:from-rose-500 dark:to-rose-400 dark:shadow-[0_0_8px_rgba(244,63,94,0.45)]'
      : pct >= 100
        ? 'bg-gradient-to-r from-emerald-500 to-teal-400 dark:shadow-[0_0_8px_rgba(52,211,153,0.4)]'
        : 'bg-gradient-to-r from-[#3b5bdb] via-[#2563eb] to-[#06b6d4] dark:from-[#6366f1] dark:via-[#38bdf8] dark:to-[#2dd4bf] dark:shadow-[0_0_8px_rgba(56,189,248,0.35)]'

  const pillsTotalLen = meta.pills.reduce((sum, t) => sum + t.length, 0)
  const compactPills = meta.pills.length > 2 && pillsTotalLen > 24
  const visiblePills = compactPills ? meta.pills.slice(0, 2) : meta.pills
  const hiddenPillCount = meta.pills.length - visiblePills.length

  return (
    <button
      type="button"
      onClick={() => onSelect(p.id)}
      onMouseEnter={() => onPrefetch?.(p.id)}
      onFocus={() => onPrefetch?.(p.id)}
      className={cn(
        'group relative flex h-full flex-col gap-2.5 overflow-hidden rounded-xl bg-white py-3 pr-3.5 pl-4 text-left shadow-[0_1px_2px_rgba(15,23,42,0.04),0_2px_8px_-2px_rgba(15,23,42,0.04),0_0_0_1px_rgba(15,23,42,0.06)] transition-all duration-150 before:absolute before:inset-y-0 before:left-0 before:w-[3.5px] before:content-[""] hover:-translate-y-[1.5px] hover:shadow-[0_10px_24px_-6px_rgba(15,23,42,0.11),0_0_0_1px_rgba(59,91,219,0.28)] dark:bg-[#172136] dark:shadow-[0_3px_10px_rgba(0,0,0,0.42),inset_0_1px_0_rgba(255,255,255,0.075),0_0_0_1px_rgba(148,163,184,0.16)] dark:hover:bg-[#1d2942] dark:hover:shadow-[0_12px_28px_-6px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(255,255,255,0.11),0_0_0_1px_rgba(99,102,241,0.45)]',
        leftAccentClass,
      )}
    >
      {/* 顶部编号、同步态、告警与阶段胶囊 */}
      <div className="flex items-center justify-between gap-1.5">
        <div className="flex min-w-0 items-center gap-1.5 overflow-hidden">
          <span
            className="truncate font-mono text-[10.5px] font-medium tracking-[-0.01em] text-slate-500 transition-colors group-hover:text-slate-900 dark:text-slate-400 dark:group-hover:text-slate-200"
            title={meta.displayCode}
          >
            {meta.displayCode}
          </span>
          {p.priority === 'high' && (
            <span className="shrink-0 whitespace-nowrap rounded bg-rose-500/12 px-1 py-0.5 text-[9.5px] font-semibold text-rose-600 dark:bg-rose-500/20 dark:text-rose-300">
              高优
            </span>
          )}
          {p.geniusServiceId && (
            <span
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-emerald-700 dark:bg-emerald-500/18 dark:text-emerald-300"
              title={`已对接 Genius: ${p.geniusCode || p.geniusServiceId}`}
            >
              <span className="size-1.5 rounded-full bg-emerald-500 dark:bg-emerald-400" />
              G
            </span>
          )}
          {(p.unreadChanges ?? 0) > 0 && (
            <span
              className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-full bg-rose-500/12 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-rose-600 dark:bg-rose-500/22 dark:text-rose-300"
              title="Genius 自动同步发现新动态或报告"
            >
              <Bell className="size-2.5" />+{p.unreadChanges}
            </span>
          )}
        </div>
        <span
          className={cn(
            'inline-flex shrink-0 items-center whitespace-nowrap rounded-md px-2 py-0.5 text-[10px] font-semibold',
            stageStyle.pill,
          )}
        >
          {STAGE_MAP[p.stage]?.short ?? STAGE_MAP[p.stage]?.label ?? p.stage}
        </span>
      </div>

      {/* 标题与客户单位紧凑编组 */}
      <div className="space-y-1">
        <div
          className="line-clamp-1 text-[14px] font-semibold leading-[1.35] tracking-[-0.015em] text-slate-900 transition-colors group-hover:text-[#3b5bdb] dark:text-slate-100 dark:group-hover:text-[#93c5fd]"
          title={meta.displayName}
        >
          {meta.displayName}
        </div>

        <div
          className="flex min-w-0 items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400"
          title={`${meta.orgLabel}${meta.contactLabel ? ` · ${meta.contactLabel}` : ''}`}
        >
          <Building2 className="size-3 shrink-0 text-slate-400 dark:text-slate-500" />
          <span className={cn('truncate', meta.hasOrg ? 'text-slate-600 dark:text-slate-300' : 'text-slate-400 dark:text-slate-500')}>
            {meta.orgLabel}
            {meta.contactLabel ? ` · ${meta.contactLabel}` : ''}
          </span>
        </div>
      </div>

      {/* 样品 / UniProt 靶点标签 */}
      {meta.pills.length > 0 && (
        <div
          className="flex items-center gap-1.5 overflow-hidden text-[10px]"
          title={meta.pills.join(' · ')}
        >
          {visiblePills.map(tag => (
            <span
              key={tag}
              className="max-w-[136px] truncate rounded bg-slate-100/90 px-1.5 py-0.5 font-mono text-slate-700 ring-1 ring-inset ring-slate-900/[0.05] dark:bg-white/[0.06] dark:text-slate-200 dark:ring-white/[0.08]"
            >
              {tag}
            </span>
          ))}
          {hiddenPillCount > 0 && (
            <span className="shrink-0 rounded bg-slate-900/[0.05] px-1.5 py-0.5 font-mono text-[9.5px] font-medium text-slate-600 dark:bg-white/[0.09] dark:text-slate-300">
              +{hiddenPillCount}
            </span>
          )}
        </div>
      )}

      {/* 最新动态摘要条：柔化内嵌对比，降低视觉噪音 */}
      {p.latestActivitySummary && (
        <div
          className="flex items-center gap-1.5 rounded-md bg-slate-50/85 px-2 py-1 text-[10.5px] text-slate-600 ring-1 ring-inset ring-slate-900/[0.035] dark:bg-slate-950/45 dark:text-slate-300/85 dark:ring-white/[0.05]"
          title={p.latestActivitySummary}
        >
          <Clock className="size-3 shrink-0 text-slate-400 dark:text-slate-500" />
          <span className="truncate">{p.latestActivitySummary}</span>
        </div>
      )}

      {/* 意向线索商机信息 */}
      {(p.stage === 'lead' || p.leadMeta) && (
        <div className="rounded-md border border-amber-200/80 bg-amber-50/50 px-2 py-1.5 text-[10px] dark:border-amber-500/25 dark:bg-amber-500/[0.08]">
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
                className="inline-flex items-center gap-0.5 rounded bg-[#eef2ff] px-1.5 py-0.5 font-medium text-[#3b5bdb] transition hover:bg-[#e0e7ff] dark:bg-indigo-500/20 dark:text-indigo-300"
              >
                <Microscope className="size-2.5" />
                发起评估
              </span>
            )}
          </div>
        </div>
      )}

      {/* 底部靛青渐变进度条 + 紧凑数据与负责人底栏 */}
      <div className="mt-auto space-y-1.5 border-t border-slate-900/[0.045] pt-2 dark:border-slate-400/[0.1]">
        <div className="flex items-center gap-2.5">
          <div className="h-[5px] flex-1 overflow-hidden rounded-full bg-slate-200/75 dark:bg-slate-800">
            <div
              className={cn('h-full rounded-full transition-all duration-300', progressBarClass)}
              style={{ width: `${pct}%` }}
            />
          </div>
          <span className="shrink-0 font-mono text-[10.5px] font-semibold tabular-nums text-slate-700 dark:text-slate-200">
            {pct}%
          </span>
        </div>

        <div className="flex items-center justify-between gap-1.5 text-[10px] text-slate-500 dark:text-slate-400">
          {(due.level === 'overdue' || due.level === 'soon') ? (
            <span className={cn(
              'shrink-0 rounded px-1.5 py-0.5 font-semibold',
              due.level === 'overdue'
                ? 'bg-rose-500/12 text-rose-600 dark:bg-rose-500/20 dark:text-rose-300'
                : 'bg-amber-500/12 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300',
            )}>
              {due.label}
            </span>
          ) : p.methodGoal ? (
            <span className="inline-flex min-w-0 items-center gap-1.5 truncate font-mono text-[10px] font-medium text-slate-600 dark:text-slate-300">
              <span className={cn('size-1.5 shrink-0 rounded-full', getMethodDotColor(p.methodGoal))} />
              <span className="truncate">{p.methodGoal}</span>
            </span>
          ) : (
            <span />
          )}

          <div className="ml-auto flex shrink-0 items-center gap-2">
            <div className="hidden items-center gap-1 font-mono text-[9.5px] tabular-nums text-slate-400 sm:flex dark:text-slate-500">
              <span>{p._count.constructs ?? 0} 构建</span>
              <span className="opacity-40">·</span>
              <span>{p._count.milestones} 动态</span>
              <span className="opacity-40">·</span>
              <span>{p._count.deliverables} 交付</span>
            </div>
            <span
              className="inline-flex items-center gap-1 text-[10px]"
              title={`负责人：${meta.ownerLabel}`}
            >
              <span className="flex size-4.5 shrink-0 items-center justify-center rounded-full bg-indigo-500/12 text-[8.5px] font-semibold text-indigo-700 ring-1 ring-indigo-500/20 dark:bg-indigo-400/20 dark:text-indigo-200 dark:ring-indigo-400/30">
                {meta.hasOwner ? meta.ownerLabel.trim().slice(0, 1) : <UserRound className="size-2.5" />}
              </span>
              <span className={cn('max-w-[48px] truncate font-medium', meta.hasOwner ? 'text-slate-700 dark:text-slate-300' : 'text-slate-400 dark:text-slate-500')}>
                {meta.ownerLabel}
              </span>
            </span>
          </div>
        </div>
      </div>
    </button>
  )
})

export const ProjectKanbanView = memo(function ProjectKanbanView({
  projects,
  onSelect,
  onPrefetch,
  onQuickEval,
  onQuickCreate,
  swimlaneMode: controlledMode,
  onSwimlaneModeChange,
  showEmptyColumns: controlledShowEmpty,
}: {
  projects: ProjectSummary[]
  onSelect: (id: string) => void
  onPrefetch?: (id: string) => void
  onQuickEval?: (p: ProjectSummary) => void
  onQuickCreate?: () => void
  swimlaneMode?: KanbanSwimlaneMode
  onSwimlaneModeChange?: (mode: KanbanSwimlaneMode) => void
  showEmptyColumns?: boolean
}) {
  const [internalMode, setInternalMode] = useState<KanbanSwimlaneMode>('execution')
  const swimlaneMode = controlledMode ?? internalMode
  const showEmptyColumns = controlledShowEmpty ?? true
  const setSwimlaneMode = onSwimlaneModeChange ?? setInternalMode

  const { visibleGroups, ungroupedInExecution } = useMemo(() => {
    const hasNonExecutionProjects = projects.some(p => !EXECUTION_STAGE_SET.has(p.stage))

    // 若筛选结果全部为非执行阶段（如点击了「意向线索」或「已交付」），自动切换全周期泳道
    const effectiveMode: KanbanSwimlaneMode =
      hasNonExecutionProjects && swimlaneMode === 'execution' && projects.every(p => !EXECUTION_STAGE_SET.has(p.stage))
        ? 'lifecycle'
        : swimlaneMode

    const rawGroups = effectiveMode === 'execution'
      ? EXECUTION_KANBAN_GROUPS.map(grp => ({
          key: grp.key,
          label: grp.label,
          dot: grp.dot,
          items: projects.filter(p => (grp.stages as readonly string[]).includes(p.stage)),
        }))
      : KANBAN_GROUPS.map(grp => ({
          key: grp.key,
          label: grp.label,
          dot: LIFECYCLE_DOT_COLOR[grp.key] ?? 'bg-slate-400',
          items: projects.filter(p => (grp.stages as readonly string[]).includes(p.stage)),
        }))

    const ungrouped = effectiveMode === 'execution'
      ? projects.filter(p => !EXECUTION_STAGE_SET.has(p.stage))
      : []

    const activeGroups = rawGroups.filter(g => g.items.length > 0)
    return {
      visibleGroups: showEmptyColumns || activeGroups.length === 0 ? rawGroups : activeGroups,
      ungroupedInExecution: ungrouped,
    }
  }, [projects, swimlaneMode, showEmptyColumns])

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
      ? 'grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4'
      : visibleGroups.length === 2
        ? 'grid grid-cols-1 gap-3 2xl:grid-cols-2'
        : 'flex flex-col gap-3'

  return (
    <div className="space-y-2.5">
      {/* 通透无外框 4 列泳道布局：卡片直接悬浮于冷灰蓝 / 深空黑曜画布，对齐参考图视觉比例 */}
      <div className={outerGridClass}>
        {visibleGroups.map((grp, idx) => (
          <div key={grp.key} className="flex min-w-0 flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2 px-1 py-0.5">
              <div className="flex items-center gap-2">
                <span className={cn('size-2 rounded-full', grp.dot)} />
                <span className="text-[12.5px] font-semibold tracking-[-0.015em] text-slate-800 dark:text-slate-100">
                  {grp.label}
                </span>
                <span className="rounded-full bg-slate-900/[0.06] px-2 py-0.5 font-mono text-[10.5px] font-semibold leading-none tabular-nums text-slate-600 dark:bg-white/[0.08] dark:text-slate-300">
                  {grp.items.length}
                </span>
              </div>
              <div className="flex items-center gap-1">
                {idx === visibleGroups.length - 1 && ungroupedInExecution.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSwimlaneMode('lifecycle')}
                    title="切换至全周期 4 列查看线索或已交付项目"
                    className="inline-flex h-5.5 items-center gap-1 rounded-full bg-amber-500/12 px-2 text-[10px] font-medium text-amber-700 ring-1 ring-inset ring-amber-500/20 transition hover:bg-amber-500/18 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-400/25"
                  >
                    <span>+{ungroupedInExecution.length} 线索/交付</span>
                  </button>
                )}
                {onQuickCreate && (
                  <button
                    type="button"
                    onClick={onQuickCreate}
                    title={`在「${grp.label}」新建项目`}
                    className="inline-flex size-6 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-900/[0.06] hover:text-slate-700 dark:text-slate-500 dark:hover:bg-white/[0.08] dark:hover:text-slate-200"
                  >
                    <Plus className="size-3.5" />
                  </button>
                )}
              </div>
            </div>

            {grp.items.length > 0 ? (
              <div className={innerCardsClass}>
                {grp.items.map(p => (
                  <ProjectKanbanCard
                    key={p.id}
                    p={p}
                    onSelect={onSelect}
                    onPrefetch={onPrefetch}
                    onQuickEval={onQuickEval}
                  />
                ))}
              </div>
            ) : (
              <button
                type="button"
                onClick={onQuickCreate}
                disabled={!onQuickCreate}
                className="group flex min-h-[124px] w-full flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-slate-300/75 bg-white/40 text-[11px] text-slate-400 transition-all hover:border-indigo-400/50 hover:bg-white/70 hover:text-slate-600 disabled:cursor-default dark:border-slate-600/45 dark:bg-[#0b111e]/55 dark:text-slate-500 dark:hover:border-indigo-400/45 dark:hover:bg-[#152036]/70 dark:hover:text-slate-300"
              >
                <span className="flex size-6 items-center justify-center rounded-full bg-slate-900/[0.04] text-slate-400 transition-colors group-hover:bg-indigo-500/12 group-hover:text-indigo-500 dark:bg-white/[0.05] dark:group-hover:text-indigo-300">
                  <Plus className="size-3.5" />
                </span>
                <span>暂无项目</span>
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  )
})
