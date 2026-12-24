'use client'

import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  BarChart3,
  CalendarRange,
  CheckCircle2,
  ChevronDown,
  Columns3,
  Download,
  FileText,
  FlaskConical,
  LayoutGrid,
  List,
  LoaderCircle,
  Microscope,
  MoreHorizontal,
  Radar,
  Search,
  Sparkles,
  Users,
  X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import type { KanbanSwimlaneMode } from '@/components/projects/project-kanban-view'
import type { ProjectViewMode } from '@/components/projects/types'
import type { LifecycleScope } from '@/components/projects/use-project-workspace-data'
import type { ProjectRiskKind } from '@/lib/projects/risk'
import { canDeleteProject, canManageShareLinks, type ProjectRole } from '@/lib/projects/role'
import { PRIORITY_OPTIONS, PROJECT_STAGES } from '@/lib/projects/constants'

export function ProjectWorkspaceToolbar({
  role,
  projectCount,
  selectedId,
  viewMode,
  onViewModeChange,
  lifecycleScope,
  onLifecycleScopeChange,
  funnelStats,
  riskCounts,
  riskFilter,
  onRiskFilterChange,
  staleDaysThreshold,
  searchQ,
  onSearchQChange,
  stageFilter,
  onStageFilterChange,
  priorityFilter,
  onPriorityFilterChange,
  alertOnly,
  onResetFilters,
  batchMode,
  deduping,
  onToggleBatchMode,
  onDedupeProjects,
  onOpenRiskRadar,
  onOpenPortfolioWeekly,
  kanbanShowEmpty,
  onToggleKanbanShowEmpty,
  kanbanSwimlaneMode,
  onKanbanSwimlaneModeChange,
}: {
  role: ProjectRole
  projectCount: number
  selectedId: string | null
  viewMode: ProjectViewMode
  onViewModeChange: (mode: ProjectViewMode) => void
  lifecycleScope: LifecycleScope
  onLifecycleScopeChange: (scope: LifecycleScope) => void
  funnelStats: {
    leads: number
    followUpDue: number
    evaluating: number
    active: number
    delivered: number
  }
  riskCounts: {
    all: number
    overdue: number
    blocked: number
    stale: number
    no_eval: number
  }
  riskFilter: '' | 'all' | ProjectRiskKind
  onRiskFilterChange: (next: '' | 'all' | ProjectRiskKind) => void
  staleDaysThreshold: number
  searchQ: string
  onSearchQChange: (v: string) => void
  stageFilter: string
  onStageFilterChange: (v: string) => void
  priorityFilter: string
  onPriorityFilterChange: (v: string) => void
  alertOnly: boolean
  onResetFilters: () => void
  batchMode: boolean
  deduping: boolean
  onToggleBatchMode: () => void
  onDedupeProjects: () => void
  onOpenRiskRadar: () => void
  onOpenPortfolioWeekly: () => void
  kanbanShowEmpty: boolean
  onToggleKanbanShowEmpty: () => void
  kanbanSwimlaneMode: KanbanSwimlaneMode
  onKanbanSwimlaneModeChange: (mode: KanbanSwimlaneMode) => void
}) {
  const [riskBarOpen, setRiskBarOpen] = useState(false)
  const [moreMenuOpen, setMoreMenuOpen] = useState(false)
  const moreMenuRef = useRef<HTMLDivElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!moreMenuOpen) return
    const onDown = (e: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setMoreMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [moreMenuOpen])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target as HTMLElement | null)?.isContentEditable) return
      e.preventDefault()
      searchInputRef.current?.focus()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const hasFilters = Boolean(lifecycleScope !== 'all' || stageFilter || priorityFilter || alertOnly || searchQ || riskFilter)

  return (
    <>
      {/* 顶部压缩单行 4 阶段状态胶囊条（高密度大屏监控布局，带顶边镜面微光） */}
      <section className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <button
          type="button"
          onClick={() => onLifecycleScopeChange(lifecycleScope === 'lead' ? 'all' : 'lead')}
          title="意向线索 · 商机跟进与一键评估"
          className={cn(
            'group relative flex h-10 items-center justify-between gap-2 overflow-hidden rounded-xl px-3.5 text-left transition-all',
            lifecycleScope === 'lead'
              ? 'bg-[#eef2ff]/90 shadow-[0_2px_8px_-2px_rgba(59,91,219,0.16)] ring-1 ring-inset ring-[#3b5bdb]/50 dark:bg-[#1e2c54]/90 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.09)] dark:ring-[#6366f1]/65'
              : 'bg-white/92 shadow-[0_1px_2px_rgba(15,23,42,0.04)] ring-1 ring-inset ring-slate-900/[0.065] hover:bg-white hover:ring-slate-900/[0.12] dark:bg-[#172136]/92 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] dark:ring-slate-400/[0.15] dark:hover:bg-[#1d2942]',
          )}
        >
          <div className="flex min-w-0 items-center gap-2">
            <Sparkles className={cn('size-3.5 shrink-0', lifecycleScope === 'lead' || funnelStats.leads > 0 ? 'text-amber-500 dark:text-amber-400' : 'text-slate-400 dark:text-slate-500')} />
            <span className={cn('truncate text-[12.5px] font-medium', lifecycleScope === 'lead' ? 'text-[#3b5bdb] dark:text-indigo-200' : 'text-slate-700 dark:text-slate-300')}>意向线索</span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {funnelStats.followUpDue > 0 && (
              <span className="rounded-full bg-amber-500/12 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 ring-1 ring-inset ring-amber-500/25 dark:text-amber-300">
                {funnelStats.followUpDue} 待跟进
              </span>
            )}
            <span className={cn('font-mono text-[13px] font-semibold tabular-nums', funnelStats.leads > 0 ? 'text-slate-900 dark:text-slate-100' : 'text-slate-400 dark:text-slate-500')}>
              {funnelStats.leads}
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onLifecycleScopeChange(lifecycleScope === 'evaluating' ? 'all' : 'evaluating')}
          title="靶点评估中 · 可行性报告与方案确认"
          className={cn(
            'group relative flex h-10 items-center justify-between gap-2 overflow-hidden rounded-xl px-3.5 text-left transition-all',
            lifecycleScope === 'evaluating'
              ? 'bg-[#eef2ff]/90 shadow-[0_2px_8px_-2px_rgba(59,91,219,0.16)] ring-1 ring-inset ring-[#3b5bdb]/50 dark:bg-[#1e2c54]/90 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.09)] dark:ring-[#6366f1]/65'
              : 'bg-white/92 shadow-[0_1px_2px_rgba(15,23,42,0.04)] ring-1 ring-inset ring-slate-900/[0.065] hover:bg-white hover:ring-slate-900/[0.12] dark:bg-[#172136]/92 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] dark:ring-slate-400/[0.15] dark:hover:bg-[#1d2942]',
          )}
        >
          <div className="flex min-w-0 items-center gap-2">
            <Microscope className={cn('size-3.5 shrink-0', lifecycleScope === 'evaluating' || funnelStats.evaluating > 0 ? 'text-violet-500 dark:text-violet-400' : 'text-slate-400 dark:text-slate-500')} />
            <span className={cn('truncate text-[12.5px] font-medium', lifecycleScope === 'evaluating' ? 'text-[#3b5bdb] dark:text-indigo-200' : 'text-slate-700 dark:text-slate-300')}>靶点评估</span>
          </div>
          <span className={cn('font-mono text-[13px] font-semibold tabular-nums', funnelStats.evaluating > 0 ? 'text-slate-900 dark:text-slate-100' : 'text-slate-400 dark:text-slate-500')}>
            {funnelStats.evaluating}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onLifecycleScopeChange(lifecycleScope === 'active' ? 'all' : 'active')}
          title="在研执行中 · 构建 · 表达纯化 · 负染制样 · 电镜解析"
          className={cn(
            'group relative flex h-10 items-center justify-between gap-2 overflow-hidden rounded-xl px-3.5 text-left transition-all',
            lifecycleScope === 'active' || (lifecycleScope === 'all' && funnelStats.active > 0)
              ? 'bg-[#eef2ff]/95 shadow-[0_2px_10px_-2px_rgba(59,91,219,0.18)] ring-1 ring-inset ring-[#3b5bdb]/50 dark:bg-gradient-to-r dark:from-[#20305c]/95 dark:to-[#1a274a]/95 dark:shadow-[0_4px_16px_-4px_rgba(79,70,229,0.38),inset_0_1px_0_rgba(255,255,255,0.12)] dark:ring-[#6366f1]/65'
              : 'bg-white/92 shadow-[0_1px_2px_rgba(15,23,42,0.04)] ring-1 ring-inset ring-slate-900/[0.065] hover:bg-white hover:ring-slate-900/[0.12] dark:bg-[#172136]/92 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] dark:ring-slate-400/[0.15] dark:hover:bg-[#1d2942]',
          )}
        >
          <div className="flex min-w-0 items-center gap-2">
            <FlaskConical className={cn('size-3.5 shrink-0', lifecycleScope === 'active' || funnelStats.active > 0 ? 'text-[#3b5bdb] dark:text-[#818cf8]' : 'text-slate-400 dark:text-slate-500')} />
            <span className={cn('truncate text-[12.5px] font-semibold', lifecycleScope === 'active' || funnelStats.active > 0 ? 'text-[#2b44b8] dark:text-indigo-100' : 'text-slate-700 dark:text-slate-300')}>在研执行中</span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <span className={cn('font-mono text-[13.5px] font-semibold tabular-nums', funnelStats.active > 0 ? 'text-[#2b44b8] dark:text-white' : 'text-slate-400 dark:text-slate-500')}>
              {funnelStats.active}
            </span>
            {riskCounts.overdue > 0 && (
              <span className="rounded-full bg-rose-500/12 px-1.5 py-0.5 text-[10px] font-semibold text-rose-600 ring-1 ring-inset ring-rose-500/25 dark:bg-rose-500/22 dark:text-rose-300 dark:ring-rose-400/35">
                {riskCounts.overdue} 风险
              </span>
            )}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onLifecycleScopeChange(lifecycleScope === 'delivered' ? 'all' : 'delivered')}
          title="已交付结题 · 客户门户与复盘回写知识库"
          className={cn(
            'group relative flex h-10 items-center justify-between gap-2 overflow-hidden rounded-xl px-3.5 text-left transition-all',
            lifecycleScope === 'delivered'
              ? 'bg-[#eef2ff]/90 shadow-[0_2px_8px_-2px_rgba(59,91,219,0.16)] ring-1 ring-inset ring-[#3b5bdb]/50 dark:bg-[#1e2c54]/90 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.09)] dark:ring-[#6366f1]/65'
              : 'bg-white/92 shadow-[0_1px_2px_rgba(15,23,42,0.04)] ring-1 ring-inset ring-slate-900/[0.065] hover:bg-white hover:ring-slate-900/[0.12] dark:bg-[#172136]/92 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] dark:ring-slate-400/[0.15] dark:hover:bg-[#1d2942]',
          )}
        >
          <div className="flex min-w-0 items-center gap-2">
            <CheckCircle2 className={cn('size-3.5 shrink-0', lifecycleScope === 'delivered' || funnelStats.delivered > 0 ? 'text-emerald-500 dark:text-emerald-400' : 'text-slate-400 dark:text-slate-500')} />
            <span className={cn('truncate text-[12.5px] font-medium', lifecycleScope === 'delivered' ? 'text-[#3b5bdb] dark:text-indigo-200' : 'text-slate-700 dark:text-slate-300')}>已交付结题</span>
          </div>
          <span className={cn('font-mono text-[13px] font-semibold tabular-nums', funnelStats.delivered > 0 ? 'text-slate-900 dark:text-slate-100' : 'text-slate-400 dark:text-slate-500')}>
            {funnelStats.delivered}
          </span>
        </button>
      </section>

      {/* 扁平化筛选与视图切换工具栏（微阴影控件 + 精密分段切换器） */}
      <div className="relative z-30 flex flex-wrap items-center gap-2">
        {lifecycleScope !== 'all' && (
          <button
            type="button"
            onClick={() => onLifecycleScopeChange('all')}
            title="点击恢复查看全部阶段"
            className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#eef2ff] px-2.5 text-xs font-medium text-[#3b5bdb] ring-1 ring-inset ring-[#3b5bdb]/20 transition hover:bg-[#e0e7ff] dark:bg-[#5c7cfa]/15 dark:text-[#91a7ff] dark:ring-[#5c7cfa]/30"
          >
            <span>
              {lifecycleScope === 'lead'
                ? '意向线索'
                : lifecycleScope === 'evaluating'
                  ? '评估中'
                  : lifecycleScope === 'active'
                    ? '在研'
                    : '已交付'}
            </span>
            <span className="text-[10px] opacity-75">✕</span>
          </button>
        )}

        <div className="relative max-w-xs min-w-[210px] flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-[#9ca3af] dark:text-zinc-500" />
          <input
            ref={searchInputRef}
            value={searchQ}
            onChange={e => onSearchQChange(e.target.value)}
            placeholder="搜编号、项目、客户、BD、靶点…"
            className="h-8 w-full rounded-lg bg-white pr-8 pl-8 text-xs text-slate-900 shadow-[0_1px_2px_rgba(15,23,42,0.03),0_0_0_1px_rgba(15,23,42,0.08)] outline-none transition-shadow placeholder:text-slate-400 focus:shadow-[0_0_0_2px_rgba(59,91,219,0.22),0_0_0_1px_#3b5bdb] dark:bg-[#172136] dark:text-slate-100 dark:shadow-none dark:ring-1 dark:ring-slate-400/[0.16] dark:placeholder:text-slate-500 dark:focus:ring-[#6366f1]"
          />
          {!searchQ && (
            <kbd className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 rounded bg-slate-900/[0.045] px-1.5 py-0.5 font-mono text-[10px] text-slate-400 dark:bg-white/[0.08] dark:text-slate-400">/</kbd>
          )}
        </div>

        <div className="relative">
          <select
            value={stageFilter}
            onChange={e => onStageFilterChange(e.target.value)}
            className="h-8 cursor-pointer appearance-none rounded-lg bg-white pr-7 pl-2.5 text-xs font-medium text-slate-700 shadow-[0_1px_2px_rgba(15,23,42,0.03),0_0_0_1px_rgba(15,23,42,0.08)] outline-none transition-colors hover:bg-slate-50 dark:bg-[#172136] dark:text-slate-200 dark:shadow-none dark:ring-1 dark:ring-slate-400/[0.16] dark:hover:bg-[#1d2942]"
          >
            <option value="">细分阶段</option>
            {PROJECT_STAGES.map(s => (
              <option key={s.key} value={s.key}>{s.label}</option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute top-1/2 right-2 size-3.5 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
        </div>

        <div className="relative">
          <select
            value={priorityFilter}
            onChange={e => onPriorityFilterChange(e.target.value)}
            className="h-8 cursor-pointer appearance-none rounded-lg bg-white pr-7 pl-2.5 text-xs font-medium text-slate-700 shadow-[0_1px_2px_rgba(15,23,42,0.03),0_0_0_1px_rgba(15,23,42,0.08)] outline-none transition-colors hover:bg-slate-50 dark:bg-[#172136] dark:text-slate-200 dark:shadow-none dark:ring-1 dark:ring-slate-400/[0.16] dark:hover:bg-[#1d2942]"
          >
            <option value="">优先级</option>
            {PRIORITY_OPTIONS.map(p => (
              <option key={p.key} value={p.key}>{p.label}</option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute top-1/2 right-2 size-3.5 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
        </div>

        {riskCounts.all > 0 && (
          <button
            type="button"
            onClick={() => setRiskBarOpen(v => !v)}
            className={cn(
              'inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-all',
              riskFilter || riskBarOpen
                ? 'bg-amber-500/15 text-amber-800 ring-1 ring-inset ring-amber-500/40 dark:bg-amber-500/20 dark:text-amber-200 dark:ring-amber-400/45'
                : 'bg-amber-50/75 text-amber-800 ring-1 ring-inset ring-amber-500/25 hover:bg-amber-50 dark:bg-amber-500/12 dark:text-amber-300 dark:ring-amber-400/25 dark:hover:bg-amber-500/18',
            )}
            title="展开或收起风险预警细分筛选"
          >
            <AlertTriangle className="size-3.5 shrink-0 text-amber-500 dark:text-amber-400" />
            <span>风险预警</span>
            <span className="rounded-full bg-amber-500/18 px-1.5 py-0.2 font-mono text-[10.5px] font-semibold text-amber-800 dark:bg-amber-400/20 dark:text-amber-200">{riskCounts.all}</span>
          </button>
        )}

        {hasFilters && (
          <button
            type="button"
            onClick={() => {
              onResetFilters()
              setRiskBarOpen(false)
            }}
            className="h-8 rounded-lg px-2.5 text-xs font-medium text-[#71717a] transition-colors hover:bg-black/[0.045] hover:text-[#09090b] dark:text-zinc-400 dark:hover:bg-white/[0.06] dark:hover:text-white"
          >
            重置
          </button>
        )}

        <div className="ml-auto flex flex-wrap items-center gap-2">
          {batchMode && (
            <button
              type="button"
              onClick={onToggleBatchMode}
              className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#eef2ff] px-2.5 text-xs font-medium text-[#3b5bdb] ring-1 ring-inset ring-[#3b5bdb]/25 transition hover:bg-[#e0e7ff] dark:bg-[#5c7cfa]/15 dark:text-[#91a7ff]"
            >
              <X className="size-3.5" />
              退出批量
            </button>
          )}
          <div ref={moreMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setMoreMenuOpen(v => !v)}
              title="更多项目操作（跨项目周报、导出、查重、批量操作）"
              className={cn(
                'inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-medium transition-all',
                moreMenuOpen
                  ? 'bg-[#eef2ff] text-[#3b5bdb] ring-1 ring-inset ring-[#3b5bdb]/30 dark:bg-[#5c7cfa]/15 dark:text-[#91a7ff]'
                  : 'bg-white text-[#52525b] shadow-[0_1px_2px_rgba(16,24,40,0.03),0_0_0_1px_rgba(16,24,40,0.08)] hover:bg-[#fafafa] hover:text-[#09090b] dark:bg-[#151821] dark:text-zinc-300 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] dark:ring-1 dark:ring-white/[0.08] dark:hover:bg-[#1a1e2a]',
              )}
            >
              {deduping ? <LoaderCircle className="size-3.5 animate-spin text-primary" /> : <MoreHorizontal className="size-3.5" />}
              <span className="hidden sm:inline">更多</span>
            </button>
            {moreMenuOpen && (
              <div className="absolute top-full right-0 z-40 mt-1.5 w-48 rounded-xl bg-white p-1.5 shadow-[0_12px_32px_-8px_rgba(16,24,40,0.16),0_0_0_1px_rgba(16,24,40,0.07)] dark:bg-[#181c26] dark:shadow-[0_16px_40px_-8px_rgba(0,0,0,0.7),inset_0_1px_0_rgba(255,255,255,0.08)] dark:ring-1 dark:ring-white/[0.1]">
                {projectCount > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setMoreMenuOpen(false)
                        onOpenRiskRadar()
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-foreground transition hover:bg-amber-500/10 hover:text-amber-700 dark:hover:text-amber-300"
                    >
                      <Radar className="size-3.5 text-amber-500" />
                      <span>AI 风险雷达 / 站会</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMoreMenuOpen(false)
                        onOpenPortfolioWeekly()
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-foreground transition hover:bg-indigo-500/10 hover:text-indigo-700 dark:hover:text-indigo-300"
                    >
                      <FileText className="size-3.5 text-indigo-500" />
                      <span>跨项目周报汇总</span>
                    </button>
                  </>
                )}
                <a
                  href="/api/projects/export"
                  download
                  onClick={() => setMoreMenuOpen(false)}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs text-foreground transition hover:bg-accent"
                >
                  <Download className="size-3.5 text-muted-foreground" />
                  <span>导出项目 CSV</span>
                </a>
                {canDeleteProject(role) && projectCount > 1 && (
                  <button
                    type="button"
                    disabled={deduping}
                    onClick={() => {
                      setMoreMenuOpen(false)
                      onDedupeProjects()
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-foreground transition hover:bg-accent disabled:opacity-50"
                  >
                    {deduping ? <LoaderCircle className="size-3.5 animate-spin text-primary" /> : <CheckCircle2 className="size-3.5 text-muted-foreground" />}
                    <span>{deduping ? '查重清理中…' : '查重清理'}</span>
                  </button>
                )}
                {canManageShareLinks(role) && projectCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false)
                      onToggleBatchMode()
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-indigo-700 transition hover:bg-indigo-500/10 dark:text-indigo-300"
                  >
                    <List className="size-3.5" />
                    <span>{batchMode ? '退出批量操作' : '批量操作模式'}</span>
                  </button>
                )}
              </div>
            )}
          </div>
          <div className="inline-flex rounded-lg bg-slate-900/[0.045] p-0.5 ring-1 ring-inset ring-slate-900/[0.05] dark:bg-[#101726] dark:ring-slate-400/[0.12]">
            {([
              ['kanban', '看板', LayoutGrid],
              ['list', '列表', List],
              ['gantt', '甘特图', CalendarRange],
              ['workload', '负载', Users],
              ['analytics', '统计', BarChart3],
            ] as const).map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                onClick={() => onViewModeChange(key)}
                className={cn(
                  'inline-flex h-7 items-center gap-1 rounded-[6px] px-2.5 text-xs font-medium whitespace-nowrap transition-all',
                  viewMode === key
                    ? 'bg-white text-slate-900 shadow-[0_1px_2px_rgba(15,23,42,0.08),0_0_0_1px_rgba(15,23,42,0.05)] dark:bg-[#1e293b] dark:text-white dark:shadow-[0_1px_3px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.08)]'
                    : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200',
                )}
              >
                <Icon className="size-3.5" />
                {label}
              </button>
            ))}
          </div>
          {viewMode === 'kanban' && !selectedId && (
            <div className="hidden items-center gap-1.5 xl:flex">
              <button
                type="button"
                onClick={onToggleKanbanShowEmpty}
                title={kanbanShowEmpty ? '折叠没有项目的空阶段列' : '展开全部 4 列泳道'}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-white px-2.5 text-xs font-medium text-slate-700 shadow-[0_1px_2px_rgba(15,23,42,0.03),0_0_0_1px_rgba(15,23,42,0.08)] transition-colors hover:bg-slate-50 dark:bg-[#141c2b] dark:text-slate-200 dark:shadow-none dark:ring-1 dark:ring-slate-400/[0.15] dark:hover:bg-[#182235]"
              >
                <Columns3 className="size-3.5 text-slate-400" />
                <span>{kanbanShowEmpty ? '折叠空列' : '展开全部 4 列'}</span>
              </button>
              <div className="inline-flex rounded-lg bg-slate-900/[0.045] p-0.5 ring-1 ring-inset ring-slate-900/[0.05] dark:bg-[#101726] dark:ring-slate-400/[0.12]">
                <button
                  type="button"
                  onClick={() => onKanbanSwimlaneModeChange('execution')}
                  className={cn(
                    'h-7 rounded-[6px] px-2 text-[11px] font-medium transition-all',
                    kanbanSwimlaneMode === 'execution'
                      ? 'bg-white text-slate-900 shadow-2xs dark:bg-[#1e293b] dark:text-white'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200',
                  )}
                >
                  执行 4 列
                </button>
                <button
                  type="button"
                  onClick={() => onKanbanSwimlaneModeChange('lifecycle')}
                  className={cn(
                    'h-7 rounded-[6px] px-2 text-[11px] font-medium transition-all',
                    kanbanSwimlaneMode === 'lifecycle'
                      ? 'bg-white text-slate-900 shadow-2xs dark:bg-[#1e293b] dark:text-white'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200',
                  )}
                >
                  全周期
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 风险预警细分筛选条（默认折叠到工具栏胶囊，点击或激活筛选时展开） */}
      {riskCounts.all > 0 && (riskBarOpen || Boolean(riskFilter)) && (
        <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-amber-500/30 bg-amber-500/[0.04] px-3.5 py-2 text-[11px]">
          <AlertTriangle className="size-3.5 text-amber-600 dark:text-amber-400" />
          <span className="font-medium text-foreground">风险预警：</span>
          {([
            ['all', `全部风险 (${riskCounts.all})`],
            ['overdue', `超期/临期 (${riskCounts.overdue})`],
            ['blocked', `阻塞/失败 (${riskCounts.blocked})`],
            ['stale', `停滞≥${staleDaysThreshold}天 (${riskCounts.stale})`],
            ['no_eval', `待评估 (${riskCounts.no_eval})`],
          ] as const).map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              onClick={() => onRiskFilterChange(riskFilter === k ? '' : k)}
              className={cn(
                'rounded-md border px-2 py-0.5 transition',
                riskFilter === k
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-border bg-card text-muted-foreground hover:text-foreground',
              )}
            >
              {lbl}
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              onRiskFilterChange('')
              setRiskBarOpen(false)
            }}
            className="ml-auto text-[11px] text-muted-foreground hover:text-foreground"
          >
            {riskFilter ? '清除并收起' : '收起'}
          </button>
        </div>
      )}
    </>
  )
}
