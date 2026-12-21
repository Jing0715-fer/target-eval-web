'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  AlertTriangle,
  BarChart3,
  CalendarRange,
  CheckCircle2,
  Clock,
  CloudDownload,
  Download,
  FlaskConical,
  FolderKanban,
  LayoutGrid,
  List,
  LoaderCircle,
  Microscope,
  Plus,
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
import { KbChatDrawer, type KbActiveJobScope } from '@/components/eval/kb-chat-drawer'
import { AppFooter } from '@/components/eval/app-footer'
import { ProjectFormModal, ProjectReportModal, type ProjectFormValues } from '@/components/projects/project-modals'
import { GeniusSyncModal } from '@/components/projects/genius-sync-modal'
import { WorkloadView } from '@/components/projects/workload-view'
import { GanttView } from '@/components/projects/gantt-view'
import { AnalyticsView } from '@/components/projects/analytics-view'
import { GeniusLiveTab } from '@/components/projects/genius-live-tab'
import { GeniusFilePreviewModal, type PreviewFileTarget } from '@/components/projects/genius-file-preview-modal'
import { ProjectTableView } from '@/components/projects/project-table-view'
import { GeniusScheduleModal, ProjectShareModal } from '@/components/projects/share-schedule-modals'
import { ProjectKanbanView } from '@/components/projects/project-kanban-view'
import { ProjectSidebarList } from '@/components/projects/project-sidebar-list'
import { ProjectDetailHeader } from '@/components/projects/project-detail-header'
import { ConstructsTab } from '@/components/projects/constructs-tab'
import { MilestonesTab } from '@/components/projects/milestones-tab'
import { DeliverablesTab } from '@/components/projects/deliverables-tab'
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
import { PROJECT_ROLES, canDeleteProject, type ProjectRole } from '@/lib/projects/role'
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
  const [staleDaysThreshold, setStaleDaysThreshold] = useState(7)
  const [selectedServiceCode, setSelectedServiceCode] = useState<string | null>(null)
  const [refreshingServiceId, setRefreshingServiceId] = useState<string | null>(null)
  const [previewFile, setPreviewFile] = useState<PreviewFileTarget | null>(null)
  const [role, setRole] = useState<ProjectRole>('admin')
  const [actorName, setActorName] = useState('管理员')
  const [shareModalOpen, setShareModalOpen] = useState(false)
  const [scheduleModalOpen, setScheduleModalOpen] = useState(false)
  const [scheduleEnabled, setScheduleEnabled] = useState(false)
  const [workloadKey, setWorkloadKey] = useState(0)
  const [searchQ, setSearchQ] = useState('')
  const [stageFilter, setStageFilter] = useState('')
  const [priorityFilter, setPriorityFilter] = useState('')
  const [alertOnly, setAlertOnly] = useState(false)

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
  const [batchRefreshing, setBatchRefreshing] = useState(false)
  const [batchMode, setBatchMode] = useState(false)
  const [batchSelectedIds, setBatchSelectedIds] = useState<Set<string>>(() => new Set())
  const [batchDeleting, setBatchDeleting] = useState(false)
  const [deduping, setDeduping] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  const [availableJobs, setAvailableJobs] = useState<AvailableJobOption[]>([])
  const [notice, setNotice] = useState<string | null>(null)
  const [chatOpen, setChatOpen] = useState(false)
  const [chatScope, setChatScope] = useState<KbActiveJobScope | null>(null)

  const loadProjects = useCallback(async () => {
    setLoading(true)
    try {
      const qs = new URLSearchParams()
      if (searchQ.trim()) qs.set('q', searchQ.trim())
      if (stageFilter) qs.set('stage', stageFilter)
      if (priorityFilter) qs.set('priority', priorityFilter)
      const res = await fetch(`/api/projects?${qs.toString()}`).then(r => r.json()).catch(() => null)
      if (res?.ok && Array.isArray(res.items)) {
        setProjects(res.items)
      }
    } finally {
      setLoading(false)
    }
  }, [searchQ, stageFilter, priorityFilter])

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
    void loadProjects()
    setWorkloadKey(k => k + 1)
  }, [loadProjects])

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

  async function handleBatchRefreshGenius() {
    if (batchRefreshing) return
    setBatchRefreshing(true)
    try {
      const res = await fetch('/api/genius/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ all: true }),
      }).then(r => r.json())
      if (res?.needConfig) {
        setGeniusModalOpen(true)
        return
      }
      if (res?.ok) {
        setNotice(`已批量刷新 ${res.synced}/${res.totalBound} 个已绑定 Genius 项目：+${res.totalMilestones} 条动态、+${res.totalDeliverables} 份报告`)
        void loadProjects()
        if (detail?.id) void loadDetail(detail.id)
      } else {
        setNotice(res?.error || '批量刷新失败')
      }
    } finally {
      setBatchRefreshing(false)
    }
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

  function toggleBatchMode() {
    if (batchMode) {
      setBatchMode(false)
      setBatchSelectedIds(new Set())
      return
    }
    if (!canDeleteProject(role)) {
      setNotice('当前角色无权批量删除项目，请在顶栏切换为「管理员」角色')
      return
    }
    if (!selectedId && viewMode !== 'list') {
      setViewMode('list')
    }
    setBatchSelectedIds(new Set())
    setBatchMode(true)
  }

  function handleToggleBatchSelect(projectId: string) {
    setBatchSelectedIds(prev => {
      const next = new Set(prev)
      if (next.has(projectId)) next.delete(projectId)
      else next.add(projectId)
      return next
    })
  }

  function handleToggleBatchSelectAll() {
    const visibleIds = filteredProjects.map(p => p.id)
    const allSelected = visibleIds.length > 0 && visibleIds.every(id => batchSelectedIds.has(id))
    setBatchSelectedIds(allSelected ? new Set() : new Set(visibleIds))
  }

  async function handleBatchDeleteProjects() {
    if (batchDeleting) return
    if (!canDeleteProject(role)) {
      setNotice('当前角色无权批量删除项目，请在顶栏切换为「管理员」角色')
      return
    }
    const targetIds = filteredProjects.filter(p => batchSelectedIds.has(p.id)).map(p => p.id)
    if (targetIds.length === 0) return
    const previewNames = filteredProjects
      .filter(p => batchSelectedIds.has(p.id))
      .slice(0, 5)
      .map(p => `${p.geniusCode || p.code} ${p.name}`)
      .join('\n')
    const extra = targetIds.length > 5 ? `\n…等共 ${targetIds.length} 个项目` : ''
    if (
      !confirm(
        `确认永久删除选中的 ${targetIds.length} 个项目/线索及其全部构建体、实验记录与交付清单？\n\n${previewNames}${extra}`,
      )
    ) {
      return
    }
    setBatchDeleting(true)
    try {
      const res = await fetch('/api/projects/batch-delete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-project-role': role,
          'x-project-actor': encodeURIComponent(actorName),
        },
        body: JSON.stringify({ ids: targetIds }),
      })
        .then(r => r.json())
        .catch(() => null)
      if (res?.ok) {
        const deletedSet = new Set<string>(Array.isArray(res.deletedIds) ? res.deletedIds : targetIds)
        if (selectedId && deletedSet.has(selectedId)) {
          setSelectedId(null)
          setDetail(null)
        }
        setBatchSelectedIds(new Set())
        setBatchMode(false)
        setNotice(`已批量删除 ${res.deletedCount ?? deletedSet.size} 个项目并同步清理对应知识库切片`)
        void loadProjects()
      } else if (res?.error) {
        setNotice(res.error)
      } else {
        setNotice('批量删除请求失败，请稍后重试')
      }
    } finally {
      setBatchDeleting(false)
    }
  }

  const handleDedupeProjects = async () => {
    if (deduping) return
    if (!canDeleteProject(role)) {
      setNotice('仅管理员角色可执行项目查重清理，请在顶栏切换为「管理员」角色')
      return
    }
    setDeduping(true)
    try {
      const res = await fetch('/api/projects/dedupe', {
        method: 'POST',
        headers: {
          'x-project-role': role,
          'x-project-actor': encodeURIComponent(actorName),
        },
      })
        .then(r => r.json())
        .catch(() => null)
      if (res?.ok) {
        const removed = Number(res.removedCount ?? 0)
        const groups = Number(res.duplicateGroups ?? 0)
        if (removed > 0) {
          const removedSet = new Set<string>(Array.isArray(res.removedIds) ? res.removedIds : [])
          if (selectedId && removedSet.has(selectedId)) {
            setSelectedId(null)
            setDetail(null)
          }
          setNotice(`查重清理完成：合并 ${groups} 组重复项目，清理 ${removed} 条冗余记录并同步更新知识库`)
          void loadProjects()
        } else {
          setNotice('查重完成：当前项目列表无重复记录')
        }
      } else if (res?.error) {
        setNotice(res.error)
      } else {
        setNotice('查重清理请求失败，请稍后重试')
      }
    } finally {
      setDeduping(false)
    }
  }

  return (
    <StudioShell
      activeNav="projects"
      pageTitle="项目全周期工作台"
      projectBadge={projects.length}
      onQuickNewLead={() => setFormModalMode('create_lead')}
      onOpenKbAssistant={() => { setChatScope(null); setChatOpen(true) }}
      pageMeta={
        <span className="rounded-full border border-border bg-muted/60 px-2.5 py-0.5 font-mono text-[11px] text-muted-foreground">
          线索 {funnelStats.leads} · 评估 {funnelStats.evaluating} · 在研 {funnelStats.active} · 交付 {funnelStats.delivered}
        </span>
      }
      headerActions={
        <>
          <div className="hidden items-center gap-1 rounded-lg border border-border bg-muted/40 px-2 py-1 lg:flex" title="切换操作角色">
            <Shield className="size-3 text-primary" />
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
              className="bg-transparent text-[11px] font-medium outline-none"
            >
              {PROJECT_ROLES.map(r => (
                <option key={r.key} value={r.key}>{r.label}</option>
              ))}
            </select>
          </div>
          <button
            type="button"
            onClick={() => setScheduleModalOpen(true)}
            title="配置 Genius LIMS 定时自动同步"
            className="relative inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 text-xs font-medium text-muted-foreground transition hover:bg-accent hover:text-foreground"
          >
            <Clock className={cn('size-3.5', scheduleEnabled ? 'text-[#0d9488]' : 'text-muted-foreground')} />
            <span className="hidden xl:inline">{scheduleEnabled ? '定时同步中' : '定时同步'}</span>
            {totalUnreadChanges > 0 && (
              <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 font-mono text-[10px] font-bold text-white">
                {totalUnreadChanges}
              </span>
            )}
          </button>
          {boundGeniusCount > 0 && (
            <button
              type="button"
              disabled={batchRefreshing}
              onClick={() => void handleBatchRefreshGenius()}
              title="批量刷新所有已绑定 Genius 项目"
              className="hidden h-8 items-center gap-1.5 rounded-lg border border-[#0d9488]/30 bg-[#0d9488]/5 px-2.5 text-xs font-medium text-[#0d9488] transition hover:bg-[#0d9488]/15 disabled:opacity-50 md:inline-flex"
            >
              <RefreshCw className={cn('size-3.5', batchRefreshing && 'animate-spin')} />
              刷新 ({boundGeniusCount})
            </button>
          )}
          <button
            type="button"
            onClick={() => setGeniusModalOpen(true)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 text-xs font-medium text-foreground transition hover:bg-accent"
          >
            <CloudDownload className="size-3.5 text-primary" />
            <span className="hidden sm:inline">同步 Genius</span>
          </button>
          <button
            type="button"
            onClick={() => setFormModalMode('create')}
            className="inline-flex h-8 items-center gap-1 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground shadow-xs transition hover:bg-primary/90"
          >
            <Plus className="size-3.5" />
            新建项目
          </button>
        </>
      }
    >
      <main className="mx-auto w-full max-w-[1600px] flex-1 space-y-5 px-4 py-5 sm:px-6">
        {notice && (
          <div className="flex items-center justify-between rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-700 dark:text-emerald-300">
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice(null)} className="ml-2 opacity-70 hover:opacity-100">
              <X className="size-3.5" />
            </button>
          </div>
        )}

        {/* 顶部 4 阶段 KPI 漏斗条（点击直接筛选对应阶段） */}
        <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <button
            type="button"
            onClick={() => setLifecycleScope(prev => (prev === 'lead' ? 'all' : 'lead'))}
            className={cn(
              'group rounded-xl border p-4 text-left transition-all hover:shadow-sm',
              lifecycleScope === 'lead'
                ? 'border-amber-500/60 bg-amber-500/[0.06] ring-1 ring-amber-500/20'
                : 'border-border bg-card hover:border-amber-500/40',
            )}
          >
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span className="font-medium">意向线索</span>
              <span className="flex size-7 items-center justify-center rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400">
                <Sparkles className="size-3.5" />
              </span>
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-bold tabular-nums text-foreground">{funnelStats.leads}</span>
              {funnelStats.followUpDue > 0 && (
                <span className="rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                  {funnelStats.followUpDue} 待跟进
                </span>
              )}
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">点击筛选商机 · 支持一键发起评估</div>
          </button>

          <button
            type="button"
            onClick={() => setLifecycleScope(prev => (prev === 'evaluating' ? 'all' : 'evaluating'))}
            className={cn(
              'group rounded-xl border p-4 text-left transition-all hover:shadow-sm',
              lifecycleScope === 'evaluating'
                ? 'border-primary/60 bg-primary/[0.06] ring-1 ring-primary/20'
                : 'border-border bg-card hover:border-primary/40',
            )}
          >
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span className="font-medium">靶点评估中</span>
              <span className="flex size-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Microscope className="size-3.5" />
              </span>
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-bold tabular-nums text-foreground">{funnelStats.evaluating}</span>
              <span className="text-[11px] text-muted-foreground">待可行性确认</span>
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">关联 TargetEval 报告与文献纯化方案</div>
          </button>

          <button
            type="button"
            onClick={() => setLifecycleScope(prev => (prev === 'active' ? 'all' : 'active'))}
            className={cn(
              'group rounded-xl border p-4 text-left transition-all hover:shadow-sm',
              lifecycleScope === 'active'
                ? 'border-[#0d9488]/60 bg-[#0d9488]/[0.06] ring-1 ring-[#0d9488]/20'
                : 'border-border bg-card hover:border-[#0d9488]/40',
            )}
          >
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span className="font-medium">在研执行中</span>
              <span className="flex size-7 items-center justify-center rounded-lg bg-[#0d9488]/10 text-[#0d9488]">
                <FlaskConical className="size-3.5" />
              </span>
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-bold tabular-nums text-foreground">{funnelStats.active}</span>
              {riskCounts.overdue > 0 && (
                <span className="rounded-full bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-medium text-rose-600 dark:text-rose-300">
                  {riskCounts.overdue} 风险预警
                </span>
              )}
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">立项 · 构建 · 表达纯化 · 制样解析</div>
          </button>

          <button
            type="button"
            onClick={() => setLifecycleScope(prev => (prev === 'delivered' ? 'all' : 'delivered'))}
            className={cn(
              'group rounded-xl border p-4 text-left transition-all hover:shadow-sm',
              lifecycleScope === 'delivered'
                ? 'border-emerald-500/60 bg-emerald-500/[0.06] ring-1 ring-emerald-500/20'
                : 'border-border bg-card hover:border-emerald-500/40',
            )}
          >
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span className="font-medium">已交付结题</span>
              <span className="flex size-7 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="size-3.5" />
              </span>
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-bold tabular-nums text-foreground">{funnelStats.delivered}</span>
              <span className="text-[11px] text-muted-foreground">复盘回写知识库</span>
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">支持客户分享门户与结题周报导出</div>
          </button>
        </section>

        {/* 智能筛选胶囊与多视图切换条 */}
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card px-3 py-2.5 shadow-2xs">
          <div className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-muted/60 p-0.5">
            {([
              ['all', `全部 (${projects.length})`],
              ['lead', `意向线索 (${funnelStats.leads})`],
              ['evaluating', `评估中 (${funnelStats.evaluating})`],
              ['active', `在研 (${funnelStats.active})`],
              ['delivered', `已交付 (${funnelStats.delivered})`],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setLifecycleScope(key)}
                className={cn(
                  'rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition',
                  lifecycleScope === key
                    ? 'bg-card text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="relative min-w-[200px] max-w-xs flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              value={searchQ}
              onChange={e => setSearchQ(e.target.value)}
              placeholder="搜编号、项目、客户、BD、靶点…"
              className="h-8 w-full rounded-lg border border-border bg-background pr-3 pl-8 text-xs outline-none focus:ring-2 focus:ring-ring/25"
            />
          </div>

          <select
            value={stageFilter}
            onChange={e => setStageFilter(e.target.value)}
            className="h-8 rounded-lg border border-border bg-background px-2 text-xs outline-none"
          >
            <option value="">细分阶段</option>
            {PROJECT_STAGES.map(s => (
              <option key={s.key} value={s.key}>{s.label}</option>
            ))}
          </select>

          <select
            value={priorityFilter}
            onChange={e => setPriorityFilter(e.target.value)}
            className="h-8 rounded-lg border border-border bg-background px-2 text-xs outline-none"
          >
            <option value="">优先级</option>
            {PRIORITY_OPTIONS.map(p => (
              <option key={p.key} value={p.key}>{p.label}</option>
            ))}
          </select>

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
              }}
              className="h-8 rounded-lg border border-border px-2.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              重置
            </button>
          )}

          <div className="ml-auto flex flex-wrap items-center gap-2">
            {canDeleteProject(role) && projects.length > 1 && (
              <button
                type="button"
                onClick={handleDedupeProjects}
                disabled={deduping}
                title="扫描并合并重复项目（按 Genius 编号/服务单或同名同单位）"
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-background px-2.5 text-xs font-medium text-muted-foreground transition hover:border-primary/40 hover:text-primary disabled:opacity-50"
              >
                {deduping ? <LoaderCircle className="size-3.5 animate-spin" /> : <CheckCircle2 className="size-3.5" />}
                {deduping ? '查重中…' : '查重清理'}
              </button>
            )}
            {canDeleteProject(role) && projects.length > 0 && (
              <button
                type="button"
                onClick={toggleBatchMode}
                className={cn(
                  'inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium transition',
                  batchMode
                    ? 'border-rose-500/50 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                    : 'border-border bg-background text-muted-foreground hover:border-rose-500/40 hover:text-rose-600 dark:hover:text-rose-300',
                )}
              >
                <Trash2 className="size-3.5" />
                {batchMode ? '退出批量' : '批量删除'}
              </button>
            )}
            <a
              href="/api/projects/export"
              download
              className="hidden h-8 items-center gap-1 rounded-lg border border-border bg-background px-2.5 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground xl:inline-flex"
            >
              <Download className="size-3.5" />
              导出
            </a>
            <div className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5">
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
                    'inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition',
                    viewMode === key ? 'bg-card text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  <Icon className="size-3.5" />
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* 风险预警条 */}
        {riskCounts.all > 0 && (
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
            {riskFilter && (
              <button
                type="button"
                onClick={() => setRiskFilter('')}
                className="ml-auto text-[11px] text-muted-foreground hover:text-foreground"
              >
                清除预警筛选
              </button>
            )}
          </div>
        )}

        {/* 批量删除操作条 */}
        {batchMode && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/35 bg-rose-500/[0.06] px-3.5 py-2 text-xs">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="font-semibold text-rose-700 dark:text-rose-300">
                批量删除模式：已选 {filteredProjects.filter(p => batchSelectedIds.has(p.id)).length} / {filteredProjects.length} 个项目
              </span>
              <button
                type="button"
                onClick={handleToggleBatchSelectAll}
                className="rounded-md border border-border bg-background px-2 py-0.5 text-[11px] font-medium text-foreground hover:bg-accent"
              >
                {filteredProjects.length > 0 && filteredProjects.every(p => batchSelectedIds.has(p.id))
                  ? '取消全选'
                  : '全选当前筛选'}
              </button>
              {batchSelectedIds.size > 0 && (
                <button
                  type="button"
                  onClick={() => setBatchSelectedIds(new Set())}
                  className="text-[11px] text-muted-foreground hover:text-foreground"
                >
                  清空已选
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={batchDeleting || filteredProjects.every(p => !batchSelectedIds.has(p.id))}
                onClick={() => void handleBatchDeleteProjects()}
                className="inline-flex h-7 items-center gap-1 rounded-md bg-rose-600 px-3 text-[11px] font-medium text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {batchDeleting ? <LoaderCircle className="size-3 animate-spin" /> : <Trash2 className="size-3" />}
                {batchDeleting
                  ? '删除中…'
                  : `删除所选 (${filteredProjects.filter(p => batchSelectedIds.has(p.id)).length})`}
              </button>
              <button
                type="button"
                onClick={toggleBatchMode}
                className="h-7 rounded-md border border-border bg-background px-2.5 text-[11px] text-muted-foreground hover:text-foreground"
              >
                取消
              </button>
            </div>
          </div>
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
              <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border bg-card/60 py-16 text-center">
                <FolderKanban className="size-8 text-primary/60" />
                <div>
                  <p className="text-sm font-semibold">暂无匹配的线索或项目</p>
                  <p className="mt-1 max-w-md text-xs text-muted-foreground">
                    点击左侧「新建意向线索」录入客户需求，或前往「靶点评估」生成可行性报告后一键转立项。
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setFormModalMode('create_lead')}
                    className="inline-flex h-8 items-center gap-1 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90"
                  >
                    <Plus className="size-3.5" />
                    新建意向线索
                  </button>
                  <button
                    type="button"
                    onClick={() => router.push('/eval')}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-accent"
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
            <div className="rounded-xl border border-border bg-card p-4 shadow-2xs lg:col-span-8 xl:col-span-8">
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
                      onDetailUpdated={handleDetailUpdated}
                      onNotice={setNotice}
                    />
                  )}

                  {detailTab === 'milestones' && (
                    <MilestonesTab
                      detail={detail}
                      showGeniusMilestones={showGeniusMilestones}
                      onToggleShowGeniusMilestones={() => setShowGeniusMilestones(v => !v)}
                      onDetailUpdated={handleDetailUpdated}
                    />
                  )}

                  {detailTab === 'deliverables' && (
                    <DeliverablesTab
                      detail={detail}
                      onDetailUpdated={handleDetailUpdated}
                      onNotice={setNotice}
                      onPreviewFile={setPreviewFile}
                    />
                  )}

                  {detailTab === 'timeline' && (
                    <TimelineTab
                      detail={detail}
                      availableJobs={availableJobs}
                      onDetailUpdated={handleDetailUpdated}
                      onSelectProject={handleSelectProject}
                    />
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

      <AppFooter />

      <KbChatDrawer
        open={chatOpen}
        onOpenChange={setChatOpen}
        activeJob={chatScope}
        onClearActiveJob={() => setChatScope(null)}
      />

      <GeniusFilePreviewModal file={previewFile} onClose={() => setPreviewFile(null)} />
    </StudioShell>
  )
}
