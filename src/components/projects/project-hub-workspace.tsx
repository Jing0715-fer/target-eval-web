'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  AlertTriangle,
  BarChart3,
  Bell,
  CalendarRange,
  CheckCircle2,
  ChevronDown,
  Clock,
  CloudDownload,
  Columns3,
  Download,
  FileText,
  FlaskConical,
  FolderKanban,
  LayoutGrid,
  List,
  LoaderCircle,
  Microscope,
  MoreHorizontal,
  Plus,
  Radar,
  RefreshCw,
  Search,
  Shield,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { StudioShell } from '@/components/layout/studio-shell'
import { useBgSync } from '@/components/providers/bg-sync-provider'
import { KbChatDrawer, type KbActiveJobScope } from '@/components/eval/kb-chat-drawer'
import { AppFooter } from '@/components/eval/app-footer'
import { ProjectFormModal, ProjectReportModal, type ProjectFormValues } from '@/components/projects/project-modals'
import { PortfolioWeeklyModal } from '@/components/projects/portfolio-weekly-modal'
import { RiskRadarModal } from '@/components/projects/risk-radar-modal'
import { ProjectBatchBar } from '@/components/projects/project-batch-bar'
import { useProjectBatchActions } from '@/components/projects/use-project-batch-actions'
import { GeniusSyncModal } from '@/components/projects/genius-sync-modal'
import { GeniusInboxDrawer } from '@/components/projects/genius-inbox-drawer'
import { WorkloadView } from '@/components/projects/workload-view'
import { GanttView } from '@/components/projects/gantt-view'
import { AnalyticsView } from '@/components/projects/analytics-view'
import { GeniusLiveTab } from '@/components/projects/genius-live-tab'
import { GeniusFilePreviewModal, type PreviewFileTarget } from '@/components/projects/genius-file-preview-modal'
import { ProjectTableView } from '@/components/projects/project-table-view'
import { GeniusScheduleModal, ProjectShareModal } from '@/components/projects/share-schedule-modals'
import { ProjectKanbanView, type KanbanSwimlaneMode } from '@/components/projects/project-kanban-view'
import { ProjectSidebarList } from '@/components/projects/project-sidebar-list'
import { ProjectDetailHeader } from '@/components/projects/project-detail-header'
import { SmartActionRibbon } from '@/components/projects/smart-action-ribbon'
import { ConstructsTab } from '@/components/projects/constructs-tab'
import { MilestonesTab } from '@/components/projects/milestones-tab'
import { WetlabOutcomePanel } from '@/components/projects/wetlab-outcome-panel'
import { DeliverablesTab } from '@/components/projects/deliverables-tab'
import { DecisionReplayPanel } from '@/components/projects/decision-replay-panel'
import { TimelineTab } from '@/components/projects/timeline-tab'
import type {
  AvailableJobOption,
  DetailTabKey,
  ProjectDetail,
  ProjectSummary,
  ProjectViewMode,
} from '@/components/projects/types'
import { computeProjectRisks, type ProjectRiskKind } from '@/lib/projects/risk'
import type { ProjectGeniusServiceMeta } from '@/lib/projects/service'
import { PROJECT_ROLES, canDeleteProject, canManageShareLinks, type ProjectRole } from '@/lib/projects/role'
import { PRIORITY_OPTIONS, PROJECT_STAGES, STAGE_MAP } from '@/lib/projects/constants'

type LifecycleScope = 'all' | 'lead' | 'evaluating' | 'active' | 'delivered'

const ACTIVE_STAGES = new Set([
  'contracted',
  'construct_design',
  'expression',
  'purification',
  'cryoem_grid',
  'data_collection',
  'structure_solved',
])

export function ProjectHubWorkspace() {
  const router = useRouter()
  const [projects, setProjects] = useState<ProjectSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [viewMode, setViewMode] = useState<ProjectViewMode>('kanban')
  const [lifecycleScope, setLifecycleScope] = useState<LifecycleScope>('all')
  const [riskFilter, setRiskFilter] = useState<'' | 'all' | ProjectRiskKind>('')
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
  const [staleDaysThreshold, setStaleDaysThreshold] = useState(7)
  const [selectedServiceCode, setSelectedServiceCode] = useState<string | null>(null)
  const [refreshingServiceId, setRefreshingServiceId] = useState<string | null>(null)
  const [previewFile, setPreviewFile] = useState<PreviewFileTarget | null>(null)
  const [troubleshootTrigger, setTroubleshootTrigger] = useState(0)
  const [bundleTrigger, setBundleTrigger] = useState(0)
  const [role, setRole] = useState<ProjectRole>('admin')
  const [actorName, setActorName] = useState('管理员')
  const [shareModalOpen, setShareModalOpen] = useState(false)
  const [scheduleModalOpen, setScheduleModalOpen] = useState(false)
  const [inboxOpen, setInboxOpen] = useState(false)
  const [scheduleEnabled, setScheduleEnabled] = useState(false)
  const [workloadKey, setWorkloadKey] = useState(0)
  const [searchQ, setSearchQ] = useState('')
  const [stageFilter, setStageFilter] = useState('')
  const [priorityFilter, setPriorityFilter] = useState('')
  const [alertOnly, setAlertOnly] = useState(false)
  const [kanbanSwimlaneMode, setKanbanSwimlaneMode] = useState<KanbanSwimlaneMode>('execution')
  const [kanbanShowEmpty, setKanbanShowEmpty] = useState(true)

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<ProjectDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailTab, setDetailTab] = useState<DetailTabKey>('genius')
  const [showGeniusMilestones, setShowGeniusMilestones] = useState(false)
  const [refreshingDetail, setRefreshingDetail] = useState(false)

  // 新建/编辑弹窗（支持区分新建意向线索 vs 新建立项项目）
  const [formModalMode, setFormModalMode] = useState<'create' | 'create_lead' | 'edit' | null>(null)
  const [reportModalOpen, setReportModalOpen] = useState(false)
  const [geniusModalOpen, setGeniusModalOpen] = useState(false)
  const { projectRevision, isTaskRunning, startSingleOp } = useBgSync()
  const batchRefreshing = isTaskRunning('project_genius_refresh_all')
  const [portfolioWeeklyOpen, setPortfolioWeeklyOpen] = useState(false)
  const [riskRadarOpen, setRiskRadarOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  const [availableJobs, setAvailableJobs] = useState<AvailableJobOption[]>([])
  const [notice, setNotice] = useState<string | null>(null)
  const [chatOpen, setChatOpen] = useState(false)
  const [chatScope, setChatScope] = useState<KbActiveJobScope | null>(null)

  const [debouncedSearchQ, setDebouncedSearchQ] = useState('')

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearchQ(searchQ.trim()), 220)
    return () => clearTimeout(t)
  }, [searchQ])

  const loadProjects = useCallback(async (signal?: AbortSignal) => {
    setLoading(true)
    try {
      const qs = new URLSearchParams()
      if (debouncedSearchQ) qs.set('q', debouncedSearchQ)
      if (stageFilter) qs.set('stage', stageFilter)
      if (priorityFilter) qs.set('priority', priorityFilter)
      const res = await fetch(`/api/projects?${qs.toString()}`, { signal }).then(r => r.json()).catch(() => null)
      if (signal?.aborted) return
      if (res?.ok && Array.isArray(res.items)) {
        setProjects(res.items)
      }
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }, [debouncedSearchQ, stageFilter, priorityFilter])

  const loadDetail = useCallback(async (id: string) => {
    setDetailLoading(true)
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(id)}`).then(r => r.json()).catch(() => null)
      if (res?.ok && res.project) {
        setDetail(res.project)
        setDetailTab(
          res.project.stage === 'lead' || res.project.stage === 'evaluating'
            ? 'timeline'
            : res.project.geniusServiceId
              ? 'genius'
              : 'constructs',
        )
        setProjects(prev => prev.map(p => (p.id === id ? { ...p, unreadChanges: 0 } : p)))
      }
    } finally {
      setDetailLoading(false)
    }
  }, [])

  const handleSelectProject = useCallback(
    (id: string) => {
      setSelectedId(id)
      setSelectedServiceCode(null)
      void loadDetail(id)
    },
    [loadDetail],
  )

  const handleDetailUpdated = useCallback(
    (proj: ProjectDetail, msg?: string) => {
      setDetail(proj)
      if (msg) setNotice(msg)
      void loadProjects()
    },
    [loadProjects],
  )

  useEffect(() => {
    const ac = new AbortController()
    void loadProjects(ac.signal)
    setWorkloadKey(k => k + 1)
    return () => ac.abort()
  }, [loadProjects])

  useEffect(() => {
    if (projectRevision === 0) return
    void loadProjects()
    if (selectedId) void loadDetail(selectedId)
  }, [projectRevision, selectedId, loadProjects, loadDetail])

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const savedRole = window.localStorage.getItem('targeteval.projectRole')
      if (savedRole === 'admin' || savedRole === 'pm' || savedRole === 'researcher') {
        setRole(savedRole)
      }
      const savedActor = window.localStorage.getItem('targeteval.projectActor')
      if (savedActor) setActorName(savedActor)
    }
    fetch('/api/genius/schedule')
      .then(r => r.json())
      .then(data => {
        if (data?.ok && data.schedule) {
          setScheduleEnabled(Boolean(data.schedule.enabled))
          if (Number(data.schedule.staleDaysThreshold) > 0) {
            setStaleDaysThreshold(Number(data.schedule.staleDaysThreshold))
          }
        }
      })
      .catch(() => undefined)
  }, [])

  // 解析 URL 参数：?projectId=xxx / ?id=xxx / ?action=new-lead / ?jobId=xxx（兼容旧评估分享链接）
  useEffect(() => {
    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    const jid = params.get('jobId')?.trim()
    const bid = params.get('batchReportId')?.trim()
    if (jid) {
      router.replace(`/eval?jobId=${encodeURIComponent(jid)}`)
      return
    }
    if (bid) {
      router.replace(`/eval?batchReportId=${encodeURIComponent(bid)}`)
      return
    }
    const pid = params.get('projectId')?.trim() || params.get('id')?.trim()
    if (pid) {
      setSelectedId(pid)
      void loadDetail(pid)
    }
    if (params.get('action') === 'new-lead') {
      setFormModalMode('create_lead')
    }
  }, [loadDetail, router])

  useEffect(() => {
    if (detailTab !== 'timeline' || availableJobs.length > 0) return
    fetch('/api/jobs')
      .then(r => r.json())
      .then(data => {
        if (Array.isArray(data)) setAvailableJobs(data)
      })
      .catch(() => undefined)
  }, [detailTab, availableJobs.length])

  // 4 阶段漏斗统计
  const funnelStats = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10)
    let leads = 0
    let followUpDue = 0
    let evaluating = 0
    let active = 0
    let delivered = 0
    for (const p of projects) {
      if (p.stage === 'lead') {
        leads++
        if (p.leadMeta?.nextFollowUpAt && p.leadMeta.nextFollowUpAt <= today) followUpDue++
      } else if (p.stage === 'evaluating') {
        evaluating++
      } else if (p.stage === 'delivered') {
        delivered++
      } else if (ACTIVE_STAGES.has(p.stage)) {
        active++
      }
    }
    return { leads, followUpDue, evaluating, active, delivered }
  }, [projects])

  const riskCounts = useMemo(() => {
    const counts = { all: 0, overdue: 0, blocked: 0, stale: 0, no_eval: 0 }
    for (const p of projects) {
      const rs = computeProjectRisks(p, staleDaysThreshold)
      if (rs.length > 0) counts.all++
      if (rs.some(r => r.kind === 'overdue' || r.kind === 'due_soon')) counts.overdue++
      if (rs.some(r => r.kind === 'blocked')) counts.blocked++
      if (rs.some(r => r.kind === 'stale')) counts.stale++
      if (rs.some(r => r.kind === 'no_eval')) counts.no_eval++
    }
    return counts
  }, [projects, staleDaysThreshold])

  const filteredProjects = useMemo(() => {
    let list = projects
    if (lifecycleScope === 'lead') list = list.filter(p => p.stage === 'lead')
    else if (lifecycleScope === 'evaluating') list = list.filter(p => p.stage === 'evaluating')
    else if (lifecycleScope === 'active') list = list.filter(p => ACTIVE_STAGES.has(p.stage))
    else if (lifecycleScope === 'delivered') list = list.filter(p => p.stage === 'delivered')

    if (alertOnly) {
      list = list.filter(p => computeProjectRisks(p, staleDaysThreshold).some(r => r.severity === 'high' || r.kind === 'due_soon'))
    }
    if (riskFilter) {
      list = list.filter(p => {
        const rs = computeProjectRisks(p, staleDaysThreshold)
        if (riskFilter === 'all') return rs.length > 0
        if (riskFilter === 'overdue') return rs.some(r => r.kind === 'overdue' || r.kind === 'due_soon')
        return rs.some(r => r.kind === riskFilter)
      })
    }
    return list
  }, [projects, lifecycleScope, alertOnly, riskFilter, staleDaysThreshold])

  const boundGeniusCount = useMemo(
    () => projects.filter(p => Boolean(p.geniusServiceId)).length,
    [projects],
  )
  const totalUnreadChanges = useMemo(
    () => projects.reduce((sum, p) => sum + (p.unreadChanges ?? 0), 0),
    [projects],
  )

  function handleBatchRefreshGenius() {
    if (batchRefreshing) return
    void startSingleOp({
      id: 'project_genius_refresh_all',
      label: `批量刷新 Genius 项目（${boundGeniusCount}）`,
      domain: 'project',
      endpoint: '/api/genius/refresh',
      body: { all: true },
      formatSummary: d =>
        `已刷新 ${d.synced ?? 0}/${d.totalBound ?? boundGeniusCount} 个项目：+${d.totalMilestones ?? 0} 动态、+${d.totalDeliverables ?? 0} 份报告`,
    })
  }

  async function handleProjectFormSubmit(values: ProjectFormValues) {
    setSubmitting(true)
    try {
      const leadMeta = (values.bdOwner || values.leadSource || values.estimatedBudget || values.nextFollowUpAt || values.leadNotes || values.stage === 'lead')
        ? {
            bdOwner: values.bdOwner || null,
            leadSource: values.leadSource || null,
            estimatedBudget: values.estimatedBudget || null,
            winProbability: values.winProbability ? Number(values.winProbability) : null,
            nextFollowUpAt: values.nextFollowUpAt || null,
            leadNotes: values.leadNotes || null,
          }
        : undefined

      const payload = {
        name: values.name,
        clientOrg: values.clientOrg,
        clientContact: values.clientContact,
        owner: values.owner,
        methodGoal: values.methodGoal,
        priority: values.priority,
        stage: values.stage,
        targetIds: values.targetIds.split(/[,，\s]+/).map(s => s.trim()).filter(Boolean),
        startDate: values.startDate || undefined,
        dueDate: values.dueDate || undefined,
        geniusCode: values.geniusCode || undefined,
        summary: values.summary,
        ...(leadMeta !== undefined ? { leadMeta } : {}),
      }

      if (formModalMode === 'edit' && detail) {
        const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }).then(r => r.json())
        if (res?.ok && res.project) {
          setDetail(res.project)
          setFormModalMode(null)
          setNotice(`已更新「${res.project.code} · ${res.project.name}」并同步知识库`)
          void loadProjects()
        } else {
          setNotice(res?.error || '更新失败')
        }
      } else {
        const res = await fetch('/api/projects', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }).then(r => r.json())
        if (res?.ok && res.project) {
          setFormModalMode(null)
          setNotice(
            res.project.stage === 'lead'
              ? `已创建意向线索「${res.project.code} · ${res.project.name}」，可随时一键发起靶点评估`
              : `已创建项目「${res.project.code} · ${res.project.name}」并同步知识库`,
          )
          await loadProjects()
          setSelectedId(res.project.id)
          setDetail(res.project)
        } else {
          setNotice(res?.error || '创建失败')
        }
      }
    } finally {
      setSubmitting(false)
    }
  }

  async function handleStageChange(projectId: string, nextStage: string) {
    const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stage: nextStage }),
    }).then(r => r.json()).catch(() => null)
    if (res?.ok && res.project) {
      setDetail(res.project)
      setNotice(`项目阶段已流转为「${STAGE_MAP[nextStage]?.label ?? nextStage}」并同步知识库`)
      void loadProjects()
    }
  }

  async function handleDeleteProject(projectId: string) {
    if (!canDeleteProject(role)) {
      setNotice('当前角色无权删除项目，请在顶栏切换为「管理员」角色')
      return
    }
    if (!confirm('确认删除该项目/线索及其全部构建体、实验记录与交付清单？')) return
    const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
      method: 'DELETE',
      headers: {
        'x-project-role': role,
        'x-project-actor': encodeURIComponent(actorName),
      },
    }).then(r => r.json()).catch(() => null)
    if (res?.ok) {
      setSelectedId(null)
      setDetail(null)
      setNotice('已删除并同步清理对应知识库切片')
      void loadProjects()
    } else if (res?.error) {
      setNotice(res.error)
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
    onReloadProjects: () => void loadProjects(),
    onReloadDetail: id => void loadDetail(id),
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

        {/* 顶部压缩单行 4 阶段状态胶囊条（高密度大屏监控布局，带顶边镜面微光） */}
        <section className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
          <button
            type="button"
            onClick={() => setLifecycleScope(prev => (prev === 'lead' ? 'all' : 'lead'))}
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
            onClick={() => setLifecycleScope(prev => (prev === 'evaluating' ? 'all' : 'evaluating'))}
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
            onClick={() => setLifecycleScope(prev => (prev === 'active' ? 'all' : 'active'))}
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
            onClick={() => setLifecycleScope(prev => (prev === 'delivered' ? 'all' : 'delivered'))}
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
              onClick={() => setLifecycleScope('all')}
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

          <div className="relative min-w-[210px] max-w-xs flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-[#9ca3af] dark:text-zinc-500" />
            <input
              ref={searchInputRef}
              value={searchQ}
              onChange={e => setSearchQ(e.target.value)}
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
              onChange={e => setStageFilter(e.target.value)}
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
              onChange={e => setPriorityFilter(e.target.value)}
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

          {(lifecycleScope !== 'all' || stageFilter || priorityFilter || alertOnly || searchQ || riskFilter) && (
            <button
              type="button"
              onClick={() => {
                setLifecycleScope('all')
                setSearchQ('')
                setStageFilter('')
                setPriorityFilter('')
                setAlertOnly(false)
                setRiskFilter('')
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
                onClick={toggleBatchMode}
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
                  {projects.length > 0 && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setMoreMenuOpen(false)
                          setRiskRadarOpen(true)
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
                          setPortfolioWeeklyOpen(true)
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
                  {canDeleteProject(role) && projects.length > 1 && (
                    <button
                      type="button"
                      disabled={deduping}
                      onClick={() => {
                        setMoreMenuOpen(false)
                        void handleDedupeProjects()
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-foreground transition hover:bg-accent disabled:opacity-50"
                    >
                      {deduping ? <LoaderCircle className="size-3.5 animate-spin text-primary" /> : <CheckCircle2 className="size-3.5 text-muted-foreground" />}
                      <span>{deduping ? '查重清理中…' : '查重清理'}</span>
                    </button>
                  )}
                  {canManageShareLinks(role) && projects.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setMoreMenuOpen(false)
                        toggleBatchMode()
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
                  onClick={() => {
                    setViewMode(key)
                    if (key === 'gantt' || key === 'workload' || key === 'analytics') {
                      setSelectedId(null)
                      setDetail(null)
                    }
                  }}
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
                  onClick={() => setKanbanShowEmpty(v => !v)}
                  title={kanbanShowEmpty ? '折叠没有项目的空阶段列' : '展开全部 4 列泳道'}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-white px-2.5 text-xs font-medium text-slate-700 shadow-[0_1px_2px_rgba(15,23,42,0.03),0_0_0_1px_rgba(15,23,42,0.08)] transition-colors hover:bg-slate-50 dark:bg-[#141c2b] dark:text-slate-200 dark:shadow-none dark:ring-1 dark:ring-slate-400/[0.15] dark:hover:bg-[#182235]"
                >
                  <Columns3 className="size-3.5 text-slate-400" />
                  <span>{kanbanShowEmpty ? '折叠空列' : '展开全部 4 列'}</span>
                </button>
                <div className="inline-flex rounded-lg bg-slate-900/[0.045] p-0.5 ring-1 ring-inset ring-slate-900/[0.05] dark:bg-[#101726] dark:ring-slate-400/[0.12]">
                  <button
                    type="button"
                    onClick={() => setKanbanSwimlaneMode('execution')}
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
                    onClick={() => setKanbanSwimlaneMode('lifecycle')}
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
                onClick={() => setRiskFilter(prev => (prev === k ? '' : k))}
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
                setRiskFilter('')
                setRiskBarOpen(false)
              }}
              className="ml-auto text-[11px] text-muted-foreground hover:text-foreground"
            >
              {riskFilter ? '清除并收起' : '收起'}
            </button>
          </div>
        )}

        {/* 批量操作条（批量改阶段/负责人/优先级、跨项目周报汇总、管理员批量删除） */}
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
                onQuickEval={p => router.push(`/eval?projectId=${encodeURIComponent(p.id)}`)}
                onQuickCreate={() => setFormModalMode('create')}
                swimlaneMode={kanbanSwimlaneMode}
                onSwimlaneModeChange={setKanbanSwimlaneMode}
                showEmptyColumns={kanbanShowEmpty}
              />
            ) : viewMode === 'list' && !selectedId ? (
              <ProjectTableView
                projects={filteredProjects}
                staleDaysThreshold={staleDaysThreshold}
                onSelect={handleSelectProject}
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
                </div>
              )}
            </div>
          )}
        </div>
      </main>

      <ProjectFormModal
        open={formModalMode !== null}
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

      <ProjectReportModal
        open={reportModalOpen}
        projectId={detail?.id ?? null}
        projectCode={detail?.code ?? ''}
        projectName={detail?.name ?? ''}
        onClose={() => setReportModalOpen(false)}
        onPublished={() => {
          if (detail?.id) void loadDetail(detail.id)
          void loadProjects()
        }}
      />

      <PortfolioWeeklyModal
        open={portfolioWeeklyOpen}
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

      <RiskRadarModal
        open={riskRadarOpen}
        staleDaysThreshold={staleDaysThreshold}
        onClose={() => setRiskRadarOpen(false)}
        onSelectProject={handleSelectProject}
      />

      <GeniusSyncModal
        open={geniusModalOpen}
        activeProjectId={detail?.id ?? null}
        activeProjectLabel={detail ? `${detail.code} · ${detail.name}` : null}
        role={role}
        onClose={() => setGeniusModalOpen(false)}
        onSynced={(proj, msgText) => {
          const pd = proj as ProjectDetail
          setNotice(msgText)
          setSelectedId(pd.id)
          setDetail(pd)
          void loadProjects()
        }}
      />

      <ProjectShareModal
        open={shareModalOpen}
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
          if (detail?.id) void loadDetail(detail.id)
          void loadProjects()
        }}
      />

      <GeniusScheduleModal
        open={scheduleModalOpen}
        role={role}
        onClose={() => setScheduleModalOpen(false)}
        onSynced={msg => {
          setNotice(msg)
          void loadProjects()
          if (detail?.id) void loadDetail(detail.id)
          fetch('/api/genius/schedule')
            .then(r => r.json())
            .then(data => {
              if (data?.ok && data.schedule) setScheduleEnabled(Boolean(data.schedule.enabled))
            })
            .catch(() => undefined)
        }}
      />

      <div className="mt-auto">
        <AppFooter />
      </div>
      </div>

      <KbChatDrawer
        open={chatOpen}
        onOpenChange={setChatOpen}
        activeJob={chatScope}
        onClearActiveJob={() => setChatScope(null)}
      />

      <GeniusInboxDrawer
        open={inboxOpen}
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

      <GeniusFilePreviewModal file={previewFile} onClose={() => setPreviewFile(null)} />
    </StudioShell>
  )
}
