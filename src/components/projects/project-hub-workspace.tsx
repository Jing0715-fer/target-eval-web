'use client'

import { useCallback, useState } from 'react'
import dynamic from 'next/dynamic'
import { useRouter } from 'next/navigation'
import {
  Bell,
  CheckCircle2,
  ChevronDown,
  Clock,
  CloudDownload,
  FolderKanban,
  LoaderCircle,
  Microscope,
  Plus,
  RefreshCw,
  Shield,
  X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { StudioShell } from '@/components/layout/studio-shell'
import type { KbActiveJobScope } from '@/components/eval/kb-chat-drawer'
import { AppFooter } from '@/components/eval/app-footer'
import type { ProjectFormValues } from '@/components/projects/project-modals'
import { ProjectBatchBar } from '@/components/projects/project-batch-bar'
import { useProjectBatchActions } from '@/components/projects/use-project-batch-actions'
import { useProjectWorkspaceData } from '@/components/projects/use-project-workspace-data'
import { ProjectWorkspaceToolbar } from '@/components/projects/project-workspace-toolbar'
import type { PreviewFileTarget } from '@/components/projects/genius-file-preview-modal'
import { ProjectTableView } from '@/components/projects/project-table-view'
import { ProjectKanbanView, type KanbanSwimlaneMode } from '@/components/projects/project-kanban-view'
import { ProjectSidebarList } from '@/components/projects/project-sidebar-list'
import { ProjectDetailHeader } from '@/components/projects/project-detail-header'
import { SmartActionRibbon } from '@/components/projects/smart-action-ribbon'
import { GeniusLiveTab } from '@/components/projects/genius-live-tab'
import type { ProjectDetail, ProjectViewMode } from '@/components/projects/types'
import type { ProjectGeniusServiceMeta } from '@/lib/projects/service'
import { PROJECT_ROLES, type ProjectRole } from '@/lib/projects/role'

// 按需代码分割：重型弹窗、抽屉、非常驻视图与子标签组件仅在触发时加载，显著降低首页与详情首屏开销
const KbChatDrawer = dynamic(() => import('@/components/eval/kb-chat-drawer').then(m => m.KbChatDrawer), { ssr: false })
const ProjectFormModal = dynamic(() => import('@/components/projects/project-modals').then(m => m.ProjectFormModal), { ssr: false })
const ProjectReportModal = dynamic(() => import('@/components/projects/project-modals').then(m => m.ProjectReportModal), { ssr: false })
const PortfolioWeeklyModal = dynamic(() => import('@/components/projects/portfolio-weekly-modal').then(m => m.PortfolioWeeklyModal), { ssr: false })
const RiskRadarModal = dynamic(() => import('@/components/projects/risk-radar-modal').then(m => m.RiskRadarModal), { ssr: false })
const GeniusSyncModal = dynamic(() => import('@/components/projects/genius-sync-modal').then(m => m.GeniusSyncModal), { ssr: false })
const GeniusInboxDrawer = dynamic(() => import('@/components/projects/genius-inbox-drawer').then(m => m.GeniusInboxDrawer), { ssr: false })
const GeniusFilePreviewModal = dynamic(() => import('@/components/projects/genius-file-preview-modal').then(m => m.GeniusFilePreviewModal), { ssr: false })
const GeniusScheduleModal = dynamic(() => import('@/components/projects/share-schedule-modals').then(m => m.GeniusScheduleModal), { ssr: false })
const ProjectShareModal = dynamic(() => import('@/components/projects/share-schedule-modals').then(m => m.ProjectShareModal), { ssr: false })
const WorkloadView = dynamic(() => import('@/components/projects/workload-view').then(m => m.WorkloadView), { ssr: false })
const GanttView = dynamic(() => import('@/components/projects/gantt-view').then(m => m.GanttView), { ssr: false })
const AnalyticsView = dynamic(() => import('@/components/projects/analytics-view').then(m => m.AnalyticsView), { ssr: false })
const ConstructsTab = dynamic(() => import('@/components/projects/constructs-tab').then(m => m.ConstructsTab), { ssr: false })
const MilestonesTab = dynamic(() => import('@/components/projects/milestones-tab').then(m => m.MilestonesTab), { ssr: false })
const WetlabOutcomePanel = dynamic(() => import('@/components/projects/wetlab-outcome-panel').then(m => m.WetlabOutcomePanel), { ssr: false })
const DeliverablesTab = dynamic(() => import('@/components/projects/deliverables-tab').then(m => m.DeliverablesTab), { ssr: false })
const DecisionReplayPanel = dynamic(() => import('@/components/projects/decision-replay-panel').then(m => m.DecisionReplayPanel), { ssr: false })
const TimelineTab = dynamic(() => import('@/components/projects/timeline-tab').then(m => m.TimelineTab), { ssr: false })

export function ProjectHubWorkspace() {
  const router = useRouter()
  const [viewMode, setViewMode] = useState<ProjectViewMode>('kanban')
  const [kanbanSwimlaneMode, setKanbanSwimlaneMode] = useState<KanbanSwimlaneMode>('execution')
  const [kanbanShowEmpty, setKanbanShowEmpty] = useState(true)
  const [role, setRole] = useState<ProjectRole>('admin')
  const [actorName, setActorName] = useState('管理员')
  const [notice, setNotice] = useState<string | null>(null)

  const [selectedServiceCode, setSelectedServiceCode] = useState<string | null>(null)
  const [refreshingServiceId, setRefreshingServiceId] = useState<string | null>(null)
  const [refreshingDetail, setRefreshingDetail] = useState(false)
  const [previewFile, setPreviewFile] = useState<PreviewFileTarget | null>(null)
  const [troubleshootTrigger, setTroubleshootTrigger] = useState(0)
  const [bundleTrigger, setBundleTrigger] = useState(0)
  const [showGeniusMilestones, setShowGeniusMilestones] = useState(false)

  const [formModalMode, setFormModalMode] = useState<'create' | 'create_lead' | 'edit' | null>(null)
  const [reportModalOpen, setReportModalOpen] = useState(false)
  const [geniusModalOpen, setGeniusModalOpen] = useState(false)
  const [shareModalOpen, setShareModalOpen] = useState(false)
  const [scheduleModalOpen, setScheduleModalOpen] = useState(false)
  const [inboxOpen, setInboxOpen] = useState(false)
  const [portfolioWeeklyOpen, setPortfolioWeeklyOpen] = useState(false)
  const [riskRadarOpen, setRiskRadarOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [chatOpen, setChatOpen] = useState(false)
  const [chatScope, setChatScope] = useState<KbActiveJobScope | null>(null)

  const openCreateLead = useCallback(() => setFormModalMode('create_lead'), [])
  const openCreateProject = useCallback(() => setFormModalMode('create'), [])
  const handleQuickEval = useCallback(
    (p: { id: string }) => router.push(`/eval?projectId=${encodeURIComponent(p.id)}`),
    [router],
  )

  const {
    projects,
    setProjects,
    loading,
    lifecycleScope,
    setLifecycleScope,
    riskFilter,
    setRiskFilter,
    staleDaysThreshold,
    scheduleEnabled,
    setScheduleEnabled,
    workloadKey,
    searchQ,
    setSearchQ,
    stageFilter,
    setStageFilter,
    priorityFilter,
    setPriorityFilter,
    alertOnly,
    setAlertOnly,
    selectedId,
    setSelectedId,
    detail,
    setDetail,
    detailLoading,
    detailHydrating,
    detailTab,
    setDetailTab,
    availableJobs,
    funnelStats,
    riskCounts,
    filteredProjects,
    boundGeniusCount,
    totalUnreadChanges,
    batchRefreshing,
    loadProjects,
    loadDetail,
    prefetchProject,
    handleSelectProject: rawSelectProject,
    handleDetailUpdated,
    handleBatchRefreshGenius,
    submitProjectForm,
    handleStageChange,
    handleDeleteProject,
  } = useProjectWorkspaceData({
    role,
    setRole,
    actorName,
    setActorName,
    setNotice,
    onOpenCreateLead: openCreateLead,
  })

  const handleSelectProject = useCallback(
    (id: string) => {
      setSelectedServiceCode(null)
      rawSelectProject(id)
    },
    [rawSelectProject],
  )

  async function handleProjectFormSubmit(values: ProjectFormValues) {
    setSubmitting(true)
    try {
      await submitProjectForm(values, formModalMode, () => setFormModalMode(null))
    } finally {
      setSubmitting(false)
    }
  }

  const {
    batchMode,
    batchSelectedIds,
    setBatchSelectedIds,
    batchDeleting,
    batchUpdating,
    batchStage,
    setBatchStage,
    batchOwner,
    setBatchOwner,
    batchPriority,
    setBatchPriority,
    deduping,
    toggleBatchMode,
    handleToggleBatchSelect,
    handleToggleBatchSelectAll,
    handleBatchUpdateProjects,
    handleBatchDeleteProjects,
    handleDedupeProjects,
  } = useProjectBatchActions({
    role,
    actorName,
    filteredProjects,
    selectedId,
    viewMode,
    setViewMode,
    onClearSelectedProject: () => {
      setSelectedId(null)
      setDetail(null)
    },
    onReloadProjects: () => void loadProjects({ silent: true }),
    onReloadDetail: id => void loadDetail(id, { preserveTab: true, forceFresh: true }),
    onNotice: setNotice,
  })

  return (
    <StudioShell
      activeNav="projects"
      pageTitle="项目全周期工作台"
      projectBadge={projects.length}
      onQuickNewLead={() => setFormModalMode('create_lead')}
      onOpenKbAssistant={() => { setChatScope(null); setChatOpen(true) }}
      pageMeta={
        <span className="inline-flex items-center rounded-md bg-black/[0.04] px-1.5 py-0.5 font-mono text-[11px] font-medium tabular-nums text-[#71717a] dark:bg-white/[0.06] dark:text-slate-400">
          {projects.length} 项
        </span>
      }
      headerActions={
        <div className="flex items-center gap-1">
          <div
            className="relative hidden h-7.5 items-center rounded-md text-[#52525b] transition-colors hover:bg-black/[0.045] hover:text-[#09090b] lg:flex dark:text-slate-400 dark:hover:bg-white/[0.06] dark:hover:text-slate-200"
            title="切换操作角色"
          >
            <Shield className="pointer-events-none absolute left-2 size-3.5 opacity-75" />
            <select
              value={role}
              onChange={e => {
                const next = e.target.value as ProjectRole
                setRole(next)
                const label = PROJECT_ROLES.find(r => r.key === next)?.label ?? '成员'
                setActorName(label)
                if (typeof window !== 'undefined') {
                  window.localStorage.setItem('targeteval.projectRole', next)
                  window.localStorage.setItem('targeteval.projectActor', label)
                }
              }}
              className="h-full cursor-pointer appearance-none bg-transparent pr-6 pl-7 text-[12px] font-medium outline-none"
            >
              {PROJECT_ROLES.map(r => (
                <option key={r.key} value={r.key}>{r.label}</option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute right-1.5 size-3 opacity-60" />
          </div>
          <button
            type="button"
            onClick={() => setInboxOpen(true)}
            title="打开 Genius 未读动态收件箱与 AI 变更摘要"
            className="relative inline-flex h-7.5 items-center gap-1.5 rounded-md px-2 text-[12px] font-medium text-[#52525b] transition-colors hover:bg-black/[0.045] hover:text-[#09090b] dark:text-slate-300 dark:hover:bg-white/[0.06] dark:hover:text-white"
          >
            <Bell className={cn('size-3.5', totalUnreadChanges > 0 ? 'text-rose-500' : 'text-[#71717a]')} />
            <span className="hidden xl:inline">动态</span>
            {totalUnreadChanges > 0 && (
              <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500/12 px-1.5 font-mono text-[10px] font-semibold text-rose-600 dark:bg-rose-500/20 dark:text-rose-300">
                {totalUnreadChanges}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setScheduleModalOpen(true)}
            title="配置 Genius LIMS 定时自动同步"
            className="relative inline-flex h-7.5 items-center gap-1.5 rounded-md px-2 text-[12px] font-medium text-[#52525b] transition-colors hover:bg-black/[0.045] hover:text-[#09090b] dark:text-slate-300 dark:hover:bg-white/[0.06] dark:hover:text-white"
          >
            <Clock className={cn('size-3.5', scheduleEnabled ? 'text-emerald-600 dark:text-emerald-400' : 'text-[#71717a]')} />
            <span className="hidden 2xl:inline">{scheduleEnabled ? '定时同步中' : '定时同步'}</span>
          </button>
          {boundGeniusCount > 0 && (
            <button
              type="button"
              disabled={batchRefreshing}
              onClick={() => void handleBatchRefreshGenius()}
              title="批量刷新所有已绑定 Genius 项目"
              className="hidden h-7.5 items-center gap-1.5 rounded-md px-2 text-[12px] font-medium text-[#52525b] transition-colors hover:bg-black/[0.045] hover:text-[#09090b] disabled:opacity-50 dark:text-slate-300 dark:hover:bg-white/[0.06] dark:hover:text-white md:inline-flex"
            >
              <RefreshCw className={cn('size-3.5 text-[#71717a]', batchRefreshing && 'animate-spin')} />
              <span>刷新</span>
              <span className="font-mono text-[11px] tabular-nums text-[#8b92a2]">{boundGeniusCount}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setGeniusModalOpen(true)}
            className="inline-flex h-7.5 items-center gap-1.5 rounded-md px-2 text-[12px] font-medium text-[#52525b] transition-colors hover:bg-black/[0.045] hover:text-[#09090b] dark:text-slate-300 dark:hover:bg-white/[0.06] dark:hover:text-white"
          >
            <CloudDownload className="size-3.5 text-[#71717a]" />
            <span className="hidden sm:inline">同步 Genius</span>
          </button>
          <span aria-hidden className="mx-1 hidden h-4 w-px bg-black/[0.08] sm:block dark:bg-white/[0.1]" />
          <button
            type="button"
            onClick={() => setFormModalMode('create')}
            className="inline-flex h-7.5 items-center gap-1 rounded-lg bg-gradient-to-b from-[#4f46e5] to-[#3b5bdb] px-3 text-[12px] font-medium text-white shadow-[0_1px_3px_rgba(59,91,219,0.38),inset_0_1px_0_rgba(255,255,255,0.22)] transition-all hover:brightness-110 active:translate-y-[0.5px] dark:from-[#6366f1] dark:to-[#4f46e5] dark:shadow-[0_2px_10px_rgba(79,70,229,0.42),inset_0_1px_0_rgba(255,255,255,0.24)]"
          >
            <Plus className="size-3.5" />
            新建项目
          </button>
        </div>
      }
    >
      <div className="flex min-h-[calc(100dvh-2.875rem)] flex-col">
        <main className="mx-auto w-full max-w-[2400px] flex-1 space-y-3 px-4 py-3 sm:px-5 lg:px-6">
          {notice && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-500/25 bg-emerald-50/80 px-3 py-1.5 text-[11.5px] text-emerald-800 shadow-2xs dark:border-emerald-400/20 dark:bg-emerald-500/[0.08] dark:text-emerald-300">
              <div className="flex min-w-0 items-center gap-2">
                <CheckCircle2 className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span className="truncate">{notice}</span>
              </div>
              <button type="button" onClick={() => setNotice(null)} className="ml-2 shrink-0 rounded p-0.5 opacity-65 transition hover:bg-emerald-500/15 hover:opacity-100">
                <X className="size-3.5" />
              </button>
            </div>
          )}

          <ProjectWorkspaceToolbar
            role={role}
            projectCount={projects.length}
            selectedId={selectedId}
            viewMode={viewMode}
            onViewModeChange={key => {
              setViewMode(key)
              if (key === 'gantt' || key === 'workload' || key === 'analytics') {
                setSelectedId(null)
                setDetail(null)
              }
            }}
            lifecycleScope={lifecycleScope}
            onLifecycleScopeChange={setLifecycleScope}
            funnelStats={funnelStats}
            riskCounts={riskCounts}
            riskFilter={riskFilter}
            onRiskFilterChange={setRiskFilter}
            staleDaysThreshold={staleDaysThreshold}
            searchQ={searchQ}
            onSearchQChange={setSearchQ}
            stageFilter={stageFilter}
            onStageFilterChange={setStageFilter}
            priorityFilter={priorityFilter}
            onPriorityFilterChange={setPriorityFilter}
            alertOnly={alertOnly}
            onResetFilters={() => {
              setLifecycleScope('all')
              setSearchQ('')
              setStageFilter('')
              setPriorityFilter('')
              setAlertOnly(false)
              setRiskFilter('')
            }}
            batchMode={batchMode}
            deduping={deduping}
            onToggleBatchMode={toggleBatchMode}
            onDedupeProjects={() => void handleDedupeProjects()}
            onOpenRiskRadar={() => setRiskRadarOpen(true)}
            onOpenPortfolioWeekly={() => setPortfolioWeeklyOpen(true)}
            kanbanShowEmpty={kanbanShowEmpty}
            onToggleKanbanShowEmpty={() => setKanbanShowEmpty(v => !v)}
            kanbanSwimlaneMode={kanbanSwimlaneMode}
            onKanbanSwimlaneModeChange={setKanbanSwimlaneMode}
          />

          {batchMode && (
            <ProjectBatchBar
              role={role}
              filteredProjects={filteredProjects}
              batchSelectedIds={batchSelectedIds}
              batchDeleting={batchDeleting}
              batchUpdating={batchUpdating}
              batchStage={batchStage}
              batchOwner={batchOwner}
              batchPriority={batchPriority}
              onBatchStageChange={setBatchStage}
              onBatchOwnerChange={setBatchOwner}
              onBatchPriorityChange={setBatchPriority}
              onToggleSelectAll={handleToggleBatchSelectAll}
              onClearSelection={() => setBatchSelectedIds(new Set())}
              onOpenPortfolioWeekly={() => setPortfolioWeeklyOpen(true)}
              onBatchUpdate={() => void handleBatchUpdateProjects()}
              onBatchDelete={() => void handleBatchDeleteProjects()}
              onClose={toggleBatchMode}
            />
          )}

          {/* 主体区域：左侧列表/看板 + 右侧详情工作台 */}
          <div className={cn('grid gap-4', selectedId ? 'lg:grid-cols-12' : 'grid-cols-1')}>
            <div className={selectedId ? 'lg:col-span-4 xl:col-span-4' : ''}>
              {loading ? (
                <div className="flex items-center justify-center gap-2 py-16 text-xs text-muted-foreground">
                  <LoaderCircle className="size-4 animate-spin text-primary" />
                  正在加载项目与线索…
                </div>
              ) : filteredProjects.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-slate-300/80 bg-white/80 py-16 text-center dark:border-white/15 dark:bg-card/60">
                  <span className="flex size-11 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500/15 to-teal-500/15 text-indigo-600 ring-1 ring-indigo-500/20 dark:text-indigo-300">
                    <FolderKanban className="size-5" />
                  </span>
                  <div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">暂无匹配的线索或项目</p>
                    <p className="mt-1 max-w-md text-xs text-muted-foreground">
                      点击左侧「新建意向线索」录入客户需求，或前往「靶点评估」生成可行性报告后一键转立项。
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setFormModalMode('create_lead')}
                      className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#18181b] px-3.5 text-xs font-medium text-white shadow-[0_1px_2px_rgba(0,0,0,0.18),inset_0_1px_0_rgba(255,255,255,0.12)] transition hover:bg-[#27272a] dark:bg-[#4c6ef5] dark:hover:bg-[#5c7cfa] dark:shadow-[0_1px_2px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.18)]"
                    >
                      <Plus className="size-3.5" />
                      新建意向线索
                    </button>
                    <button
                      type="button"
                      onClick={() => router.push('/eval')}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200/85 bg-white px-3 text-xs font-medium text-slate-700 shadow-2xs transition hover:border-indigo-300 hover:bg-indigo-50/40 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200"
                    >
                      <Microscope className="size-3.5 text-[#0d9488]" />
                      前往靶点评估
                    </button>
                  </div>
                </div>
              ) : viewMode === 'analytics' && !selectedId ? (
                <AnalyticsView
                  projects={filteredProjects}
                  staleDaysThreshold={staleDaysThreshold}
                  onSelectProject={handleSelectProject}
                  onFilterStage={st => {
                    setStageFilter(st)
                    setViewMode('list')
                  }}
                />
              ) : viewMode === 'gantt' && !selectedId ? (
                <GanttView
                  projects={filteredProjects}
                  activeId={selectedId}
                  staleDaysThreshold={staleDaysThreshold}
                  onSelect={handleSelectProject}
                />
              ) : viewMode === 'workload' && !selectedId ? (
                <WorkloadView
                  refreshKey={workloadKey}
                  onSelectProject={handleSelectProject}
                />
              ) : viewMode === 'kanban' && !selectedId ? (
                <ProjectKanbanView
                  projects={filteredProjects}
                  onSelect={handleSelectProject}
                  onPrefetch={prefetchProject}
                  onQuickEval={handleQuickEval}
                  onQuickCreate={openCreateProject}
                  swimlaneMode={kanbanSwimlaneMode}
                  onSwimlaneModeChange={setKanbanSwimlaneMode}
                  showEmptyColumns={kanbanShowEmpty}
                />
              ) : viewMode === 'list' && !selectedId ? (
                <ProjectTableView
                  projects={filteredProjects}
                  staleDaysThreshold={staleDaysThreshold}
                  onSelect={handleSelectProject}
                  onPrefetch={prefetchProject}
                  batchMode={batchMode}
                  selectedIds={batchSelectedIds}
                  onToggleSelect={handleToggleBatchSelect}
                  onToggleSelectAll={handleToggleBatchSelectAll}
                />
              ) : (
                <ProjectSidebarList
                  projects={filteredProjects}
                  selectedId={selectedId}
                  onSelect={handleSelectProject}
                  onPrefetch={prefetchProject}
                  batchMode={batchMode}
                  selectedIds={batchSelectedIds}
                  onToggleSelect={handleToggleBatchSelect}
                />
              )}
            </div>

            {selectedId && (
              <div className="relative overflow-hidden rounded-xl border-0 bg-white p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04),0_2px_6px_-1px_rgba(16,24,40,0.03),0_0_0_1px_rgba(16,24,40,0.065)] dark:bg-[#151821] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.065),0_1px_3px_rgba(0,0,0,0.55),0_0_0_1px_rgba(255,255,255,0.075)] lg:col-span-8 xl:col-span-8">
                {detailLoading || !detail ? (
                  <div className="flex items-center justify-center gap-2 py-16 text-xs text-muted-foreground">
                    <LoaderCircle className="size-4 animate-spin text-primary" />
                    正在加载项目详情…
                  </div>
                ) : (
                  <div className="space-y-4">
                    <ProjectDetailHeader
                      detail={detail}
                      role={role}
                      detailTab={detailTab}
                      showGeniusMilestones={showGeniusMilestones}
                      onSelectTab={setDetailTab}
                      onEdit={() => setFormModalMode('edit')}
                      onOpenGeniusModal={() => setGeniusModalOpen(true)}
                      onOpenShareModal={() => setShareModalOpen(true)}
                      onOpenReportModal={() => setReportModalOpen(true)}
                      onAskProject={() => {
                        setChatScope({
                          id: detail.id,
                          label: `${detail.code} · ${detail.name}`,
                          targetId: detail.targetIds[0] ?? null,
                          kind: 'project',
                        })
                        setChatOpen(true)
                      }}
                      onDeleteProject={id => void handleDeleteProject(id)}
                      onClose={() => { setSelectedId(null); setDetail(null) }}
                      onStageChange={(id, nextStage) => void handleStageChange(id, nextStage)}
                      onProjectUpdated={handleDetailUpdated}
                    />

                    {detailHydrating ? (
                      <div className="flex items-center justify-center gap-2 rounded-xl bg-[#f8f9fb] py-10 text-xs text-muted-foreground ring-1 ring-black/[0.045] dark:bg-[#0d0f15] dark:ring-white/[0.06]">
                        <LoaderCircle className="size-3.5 animate-spin text-primary" />
                        正在加载构建体、实验节点与交付明细…
                      </div>
                    ) : (
                      <>
                    <SmartActionRibbon
                      detail={detail}
                      onOpenTroubleshoot={() => {
                        setDetailTab('constructs')
                        setTroubleshootTrigger(t => t + 1)
                      }}
                      onOpenDeliveryBundle={() => {
                        setDetailTab('deliverables')
                        setBundleTrigger(t => t + 1)
                      }}
                      onOpenWeeklyReport={() => setReportModalOpen(true)}
                      onDetailUpdated={handleDetailUpdated}
                      onNotice={setNotice}
                    />

                    {detailTab === 'genius' && (
                      <GeniusLiveTab
                        geniusMeta={detail.geniusMeta}
                        geniusServiceId={detail.geniusServiceId}
                        selectedServiceCode={selectedServiceCode}
                        onSelectServiceCode={setSelectedServiceCode}
                        onPreviewFile={setPreviewFile}
                        refreshingServiceId={refreshingServiceId}
                        refreshingAll={refreshingDetail}
                        onRefreshAll={async () => {
                          if (refreshingDetail) return
                          setRefreshingDetail(true)
                          try {
                            const res = await fetch('/api/genius/refresh', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ projectId: detail.id }),
                            }).then(r => r.json())
                            if (res?.ok && res.project) {
                              handleDetailUpdated(
                                res.project as ProjectDetail,
                                '已刷新 Genius 最新结构化实况（样品表 / 节点 / 报告）',
                              )
                            }
                          } finally {
                            setRefreshingDetail(false)
                          }
                        }}
                        onRefreshService={async (svc: ProjectGeniusServiceMeta) => {
                          if (refreshingServiceId) return
                          setRefreshingServiceId(svc.serviceId)
                          try {
                            const res = await fetch('/api/genius/bind', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({
                                projectId: detail.id,
                                serviceId: svc.serviceId,
                                orderId: svc.orderId,
                                code: svc.code,
                                name: svc.name,
                              }),
                            }).then(r => r.json())
                            if (res?.ok && res.project) {
                              handleDetailUpdated(
                                res.project as ProjectDetail,
                                `已单独刷新服务单 ${svc.code}`,
                              )
                            }
                          } finally {
                            setRefreshingServiceId(null)
                          }
                        }}
                      />
                    )}

                    {detailTab === 'constructs' && (
                      <ConstructsTab
                        detail={detail}
                        autoOpenTroubleshoot={troubleshootTrigger}
                        onDetailUpdated={handleDetailUpdated}
                        onNotice={setNotice}
                      />
                    )}

                    {detailTab === 'milestones' && (
                      <>
                        <WetlabOutcomePanel
                          detail={detail}
                          onDetailUpdated={handleDetailUpdated}
                        />
                        <MilestonesTab
                          detail={detail}
                          showGeniusMilestones={showGeniusMilestones}
                          onToggleShowGeniusMilestones={() => setShowGeniusMilestones(v => !v)}
                          onDetailUpdated={handleDetailUpdated}
                        />
                      </>
                    )}

                    {detailTab === 'deliverables' && (
                      <DeliverablesTab
                        detail={detail}
                        autoOpenBundle={bundleTrigger}
                        onDetailUpdated={handleDetailUpdated}
                        onNotice={setNotice}
                        onPreviewFile={setPreviewFile}
                      />
                    )}

                    {detailTab === 'timeline' && (
                      <>
                        <DecisionReplayPanel detail={detail} />
                        <TimelineTab
                          detail={detail}
                          availableJobs={availableJobs}
                          onDetailUpdated={handleDetailUpdated}
                          onSelectProject={handleSelectProject}
                        />
                      </>
                    )}
                      </>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </main>

        {formModalMode !== null && (
          <ProjectFormModal
            open
            mode={formModalMode === 'edit' ? 'edit' : 'create'}
            submitting={submitting}
            initial={
              formModalMode === 'edit' && detail
                ? {
                    name: detail.name,
                    clientOrg: detail.clientOrg ?? '',
                    clientContact: detail.clientContact ?? '',
                    owner: detail.owner ?? '',
                    methodGoal: detail.methodGoal ?? 'Cryo-EM',
                    priority: detail.priority,
                    stage: detail.stage,
                    targetIds: detail.targetIds.join(', '),
                    startDate: detail.startDate ?? '',
                    dueDate: detail.dueDate ?? '',
                    geniusCode: detail.geniusCode ?? '',
                    summary: detail.summary ?? '',
                    bdOwner: detail.leadMeta?.bdOwner ?? '',
                    leadSource: detail.leadMeta?.leadSource ?? '',
                    estimatedBudget: detail.leadMeta?.estimatedBudget ?? '',
                    winProbability: detail.leadMeta?.winProbability != null ? String(detail.leadMeta.winProbability) : '50',
                    nextFollowUpAt: detail.leadMeta?.nextFollowUpAt ?? '',
                    leadNotes: detail.leadMeta?.leadNotes ?? '',
                  }
                : formModalMode === 'create_lead'
                  ? { stage: 'lead', priority: 'normal', winProbability: '50' }
                  : { stage: 'evaluating', priority: 'normal' }
            }
            onClose={() => setFormModalMode(null)}
            onSubmit={handleProjectFormSubmit}
            onOpenGeniusConfig={() => {
              setFormModalMode(null)
              setGeniusModalOpen(true)
            }}
          />
        )}

        {reportModalOpen && (
          <ProjectReportModal
            open
            projectId={detail?.id ?? null}
            projectCode={detail?.code ?? ''}
            projectName={detail?.name ?? ''}
            onClose={() => setReportModalOpen(false)}
            onPublished={() => {
              if (detail?.id) void loadDetail(detail.id, { preserveTab: true, forceFresh: true })
              void loadProjects({ silent: true })
            }}
          />
        )}

        {portfolioWeeklyOpen && (
          <PortfolioWeeklyModal
            open
            projectIds={
              batchMode && batchSelectedIds.size > 0
                ? filteredProjects.filter(p => batchSelectedIds.has(p.id)).map(p => p.id)
                : filteredProjects.map(p => p.id)
            }
            scopeLabel={
              batchMode && batchSelectedIds.size > 0
                ? `已选 ${filteredProjects.filter(p => batchSelectedIds.has(p.id)).length} 个项目`
                : `当前筛选全部 ${filteredProjects.length} 个项目`
            }
            onClose={() => setPortfolioWeeklyOpen(false)}
          />
        )}

        {riskRadarOpen && (
          <RiskRadarModal
            open
            staleDaysThreshold={staleDaysThreshold}
            onClose={() => setRiskRadarOpen(false)}
            onSelectProject={handleSelectProject}
          />
        )}

        {geniusModalOpen && (
          <GeniusSyncModal
            open
            activeProjectId={detail?.id ?? null}
            activeProjectLabel={detail ? `${detail.code} · ${detail.name}` : null}
            role={role}
            onClose={() => setGeniusModalOpen(false)}
            onSynced={(proj, msgText) => {
              const pd = proj as ProjectDetail
              handleDetailUpdated(pd, msgText)
              setSelectedId(pd.id)
            }}
          />
        )}

        {shareModalOpen && (
          <ProjectShareModal
            open
            projectId={detail?.id ?? null}
            projectCode={detail?.code ?? ''}
            projectName={detail?.name ?? ''}
            shareToken={detail?.shareToken}
            hasSharePasscode={detail?.hasSharePasscode}
            shareExpiresAt={detail?.shareExpiresAt}
            role={role}
            actor={actorName}
            onClose={() => setShareModalOpen(false)}
            onUpdated={msg => {
              setNotice(msg)
              if (detail?.id) void loadDetail(detail.id, { preserveTab: true, forceFresh: true })
              void loadProjects({ silent: true })
            }}
          />
        )}

        {scheduleModalOpen && (
          <GeniusScheduleModal
            open
            role={role}
            onClose={() => setScheduleModalOpen(false)}
            onSynced={msg => {
              setNotice(msg)
              void loadProjects({ silent: true })
              if (detail?.id) void loadDetail(detail.id, { preserveTab: true, forceFresh: true })
              fetch('/api/genius/schedule')
                .then(r => r.json())
                .then(data => {
                  if (data?.ok && data.schedule) setScheduleEnabled(Boolean(data.schedule.enabled))
                })
                .catch(() => undefined)
            }}
          />
        )}

        <div className="mt-auto">
          <AppFooter />
        </div>
      </div>

      {chatOpen && (
        <KbChatDrawer
          open
          onOpenChange={setChatOpen}
          activeJob={chatScope}
          onClearActiveJob={() => setChatScope(null)}
        />
      )}

      {inboxOpen && (
        <GeniusInboxDrawer
          open
          onClose={() => setInboxOpen(false)}
          onOpenProject={(projectId, initialTab) => {
            void handleSelectProject(projectId)
            if (initialTab) setDetailTab(initialTab)
          }}
          onOpenSchedule={() => setScheduleModalOpen(true)}
          onUnreadCleared={cleared => {
            if (cleared === 'all') {
              setProjects(prev => prev.map(p => ({ ...p, unreadChanges: 0 })))
              setNotice('已将全部 Genius 未读同步变更标为已读')
            } else {
              const idSet = new Set(cleared)
              setProjects(prev => prev.map(p => (idSet.has(p.id) ? { ...p, unreadChanges: 0 } : p)))
            }
          }}
          onAdvanceStage={async (projectId, nextStage) => {
            await handleStageChange(projectId, nextStage)
          }}
        />
      )}

      {previewFile && (
        <GeniusFilePreviewModal file={previewFile} onClose={() => setPreviewFile(null)} />
      )}
    </StudioShell>
  )
}
