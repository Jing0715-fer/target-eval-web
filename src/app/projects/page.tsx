'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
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
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Shield,
  Users,
  X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { KbChatDrawer, type KbActiveJobScope } from '@/components/eval/kb-chat-drawer'
import { WorkspaceHeader, WorkspaceHero } from '@/components/eval/app-shell'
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

export default function ProjectsPage() {
  const [projects, setProjects] = useState<ProjectSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [viewMode, setViewMode] = useState<ProjectViewMode>('kanban')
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

  // 项目新建/编辑弹窗
  const [formModalMode, setFormModalMode] = useState<'create' | 'edit' | null>(null)
  const [reportModalOpen, setReportModalOpen] = useState(false)
  const [geniusModalOpen, setGeniusModalOpen] = useState(false)
  const [batchRefreshing, setBatchRefreshing] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  // 关联历史评估任务（打开「评估复盘与相似项目」标签时懒加载）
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
        setDetailTab(res.project.geniusServiceId ? 'genius' : 'constructs')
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

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const pid = new URLSearchParams(window.location.search).get('id')
      if (pid) {
        setSelectedId(pid)
        void loadDetail(pid)
      }
    }
  }, [loadDetail])

  // 打开“关联评估与动态”标签时懒加载历史评估任务列表
  useEffect(() => {
    if (detailTab !== 'timeline' || availableJobs.length > 0) return
    fetch('/api/jobs')
      .then(r => r.json())
      .then(data => {
        if (Array.isArray(data)) setAvailableJobs(data)
      })
      .catch(() => undefined)
  }, [detailTab, availableJobs.length])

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
  }, [projects, alertOnly, riskFilter, staleDaysThreshold])

  const alertCount = useMemo(
    () => projects.filter(p => computeProjectRisks(p, staleDaysThreshold).some(r => r.severity === 'high' || r.kind === 'due_soon')).length,
    [projects, staleDaysThreshold],
  )
  const totalRecords = useMemo(
    () => projects.reduce((s, p) => s + (p._count?.constructs ?? 0) + (p._count?.milestones ?? 0), 0),
    [projects],
  )
  const inExecCount = useMemo(
    () => projects.filter(p => !['evaluating', 'delivered', 'paused'].includes(p.stage)).length,
    [projects],
  )
  const deliveredCount = useMemo(
    () => projects.filter(p => p.stage === 'delivered').length,
    [projects],
  )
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

  /* ---------- 项目 CRUD ---------- */

  async function handleProjectFormSubmit(values: ProjectFormValues) {
    setSubmitting(true)
    try {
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
          setNotice(`已更新项目「${res.project.code} · ${res.project.name}」并同步知识库`)
          void loadProjects()
        } else {
          setNotice(res?.error || '更新项目失败')
        }
      } else {
        const res = await fetch('/api/projects', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }).then(r => r.json())
        if (res?.ok && res.project) {
          setFormModalMode(null)
          setNotice(`已创建项目「${res.project.code} · ${res.project.name}」并同步至知识库`)
          await loadProjects()
          setSelectedId(res.project.id)
          setDetail(res.project)
        } else {
          setNotice(res?.error || '创建项目失败')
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
    if (!confirm('确认删除该项目及其全部构建体、实验记录与交付清单？')) return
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
      setNotice('项目已删除并同步清理对应知识库切片')
      void loadProjects()
    } else if (res?.error) {
      setNotice(res.error)
    }
  }

  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      {/* 统一三工作区顶栏 */}
      <WorkspaceHeader
        activeTab="projects"
        compactBrand={Boolean(selectedId)}
        actions={
          <>
            <div className="flex items-center gap-1 rounded-lg border border-border bg-muted/40 px-1.5 py-1 sm:px-2" title="切换操作角色（控制删除/分享/凭据等权限并写入审计日志）">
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
              title="配置 Genius LIMS 后台定时自动增量同步与未读提醒"
              className="relative inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-2.5 text-xs font-medium text-muted-foreground transition hover:bg-accent hover:text-foreground"
            >
              <Clock className={cn('size-3.5', scheduleEnabled ? 'text-emerald-600' : 'text-muted-foreground')} />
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
                title="批量增量刷新所有已绑定 Genius LIMS 的项目"
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/5 px-2.5 text-xs font-medium text-emerald-700 transition hover:bg-emerald-500/15 disabled:opacity-50 dark:text-emerald-300"
              >
                <RefreshCw className={cn('size-3.5', batchRefreshing && 'animate-spin')} />
                <span className="hidden md:inline">批量刷新 ({boundGeniusCount})</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setGeniusModalOpen(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-primary/35 bg-primary/5 px-2.5 text-xs font-medium text-primary transition hover:bg-primary/15"
            >
              <CloudDownload className="size-3.5" />
              <span className="hidden sm:inline">Genius LIMS 拉取</span>
            </button>
            <button
              type="button"
              onClick={() => setFormModalMode('create')}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground shadow-sm transition hover:opacity-90"
            >
              <Plus className="size-3.5" />
              新建项目
            </button>
            <button
              type="button"
              onClick={() => { setChatScope(null); setChatOpen(true) }}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-2.5 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <MessageSquare className="size-3.5 text-primary" />
              <span className="hidden sm:inline">知识库问答</span>
            </button>
          </>
        }
      />

      <main className="mx-auto w-full max-w-[1560px] flex-1 space-y-5 px-4 pt-6 pb-8 sm:px-6">
        <WorkspaceHero
          eyebrow="Project Studio"
          eyebrowRight="全生命周期追踪"
          titlePrefix="全生命周期"
          titleAccent="项目管理"
          compact={Boolean(selectedId)}
          description={
            <>
              打通靶点立项评估、构建体筛选、表达纯化制样与客户交付，实时对接
              <span className="font-medium text-foreground/80"> Genius LIMS </span>
              并自动沉淀结构化实验参数至知识库。
            </>
          }
          chips={['构建体矩阵', 'Genius 实时同步', '3D/PPTX/ZIP 预览', '甘特图与风险预警', 'Word/客户门户', '负载看板']}
        />

        {notice && (
          <div className="flex items-center justify-between rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-700 dark:text-emerald-300">
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice(null)} className="ml-2 opacity-70 hover:opacity-100">
              <X className="size-3.5" />
            </button>
          </div>
        )}

        {/* KPI 概览条 */}
        <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-border bg-card p-3.5">
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span>纳管项目 / 执行中</span>
              <FolderKanban className="size-3.5 text-primary/75" />
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-2xl font-bold tabular-nums">{projects.length}</span>
              <span className="text-xs text-muted-foreground">({inExecCount} 推进中)</span>
            </div>
            <div className="mt-0.5 text-[10.5px] text-muted-foreground/80">全生命周期追踪</div>
          </div>

          <div className="rounded-xl border border-border bg-card p-3.5">
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span>沉淀构建体与实验</span>
              <FlaskConical className="size-3.5 text-cyan-600/80" />
            </div>
            <div className="mt-1 text-2xl font-bold tabular-nums">{totalRecords}</div>
            <div className="mt-0.5 text-[10.5px] text-muted-foreground/80">实时自动同步知识库</div>
          </div>

          <button
            type="button"
            onClick={() => setAlertOnly(v => !v)}
            className={cn(
              'rounded-xl border p-3.5 text-left transition',
              alertOnly
                ? 'border-rose-500/50 bg-rose-500/[0.08]'
                : alertCount > 0
                  ? 'border-amber-500/40 bg-amber-500/[0.04] hover:border-amber-500/60'
                  : 'border-border bg-card',
            )}
          >
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span>逾期 / 临期预警</span>
              <AlertTriangle className={cn('size-3.5', alertCount > 0 ? 'text-rose-500' : 'text-muted-foreground/60')} />
            </div>
            <div className={cn('mt-1 text-2xl font-bold tabular-nums', alertCount > 0 && 'text-rose-600 dark:text-rose-400')}>
              {alertCount}
            </div>
            <div className="mt-0.5 text-[10.5px] text-muted-foreground/80">
              {alertOnly ? '已筛选预警项目（点击取消）' : '点击仅看 3 天内到期或已逾期'}
            </div>
          </button>

          <div className="rounded-xl border border-border bg-card p-3.5">
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span>已交付结题</span>
              <CheckCircle2 className="size-3.5 text-emerald-600/80" />
            </div>
            <div className="mt-1 text-2xl font-bold tabular-nums">{deliveredCount}</div>
            <div className="mt-0.5 text-[10.5px] text-muted-foreground/80">支持一键导出结题周报</div>
          </div>
        </section>

        {/* 工具栏：搜索、阶段、优先级、预警筛选、视图切换 */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] max-w-sm flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              value={searchQ}
              onChange={e => setSearchQ(e.target.value)}
              placeholder="按项目编号、名称、客户单位、负责人或靶点筛选…"
              className="h-8 w-full rounded-lg border border-border bg-background pr-3 pl-8 text-xs outline-none focus:ring-2 focus:ring-ring/30"
            />
          </div>
          <select
            value={stageFilter}
            onChange={e => setStageFilter(e.target.value)}
            className="h-8 rounded-lg border border-border bg-background px-2.5 text-xs outline-none"
          >
            <option value="">全部阶段</option>
            {PROJECT_STAGES.map(s => (
              <option key={s.key} value={s.key}>{s.label}</option>
            ))}
          </select>
          <select
            value={priorityFilter}
            onChange={e => setPriorityFilter(e.target.value)}
            className="h-8 rounded-lg border border-border bg-background px-2.5 text-xs outline-none"
          >
            <option value="">全部优先级</option>
            {PRIORITY_OPTIONS.map(p => (
              <option key={p.key} value={p.key}>{p.label}</option>
            ))}
          </select>
          {(stageFilter || priorityFilter || alertOnly || searchQ) && (
            <button
              type="button"
              onClick={() => { setSearchQ(''); setStageFilter(''); setPriorityFilter(''); setAlertOnly(false) }}
              className="h-8 rounded-lg border border-border px-2.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              重置筛选
            </button>
          )}
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <a
              href="/api/projects/export"
              download
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-background px-2.5 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <Download className="size-3.5" />
              导出 Excel
            </a>
            <div className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('kanban')}
                className={cn(
                  'inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition',
                  viewMode === 'kanban' ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground',
                )}
              >
                <LayoutGrid className="size-3.5" />
                看板
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={cn(
                  'inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition',
                  viewMode === 'list' ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground',
                )}
              >
                <List className="size-3.5" />
                列表
              </button>
              <button
                type="button"
                onClick={() => { setViewMode('gantt'); setSelectedId(null); setDetail(null) }}
                className={cn(
                  'inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition',
                  viewMode === 'gantt' ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground',
                )}
              >
                <CalendarRange className="size-3.5" />
                甘特图
              </button>
              <button
                type="button"
                onClick={() => { setViewMode('workload'); setSelectedId(null); setDetail(null) }}
                className={cn(
                  'inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition',
                  viewMode === 'workload' ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground',
                )}
              >
                <Users className="size-3.5" />
                工作负载
              </button>
              <button
                type="button"
                onClick={() => { setViewMode('analytics'); setSelectedId(null); setDetail(null) }}
                className={cn(
                  'inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition',
                  viewMode === 'analytics' ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground',
                )}
              >
                <BarChart3 className="size-3.5" />
                运营统计
              </button>
            </div>
          </div>
        </div>

        {/* 风险与停滞预警聚合筛选条 */}
        {riskCounts.all > 0 && (
          <div className="mb-3 flex flex-wrap items-center gap-1.5 rounded-xl border border-amber-500/30 bg-amber-500/[0.05] px-3 py-2 text-[11px]">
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
                    : 'border-border bg-background/80 text-muted-foreground hover:text-foreground',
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

        {/* 主体区域：左侧项目列表/看板 + 右侧详情工作台 */}
        <div className={cn('grid gap-4', selectedId ? 'lg:grid-cols-12' : 'grid-cols-1')}>
          <div className={selectedId ? 'lg:col-span-4 xl:col-span-4' : ''}>
            {loading ? (
              <div className="flex items-center justify-center gap-2 py-16 text-xs text-muted-foreground">
                <LoaderCircle className="size-4 animate-spin text-primary" />
                正在加载项目列表…
              </div>
            ) : filteredProjects.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2.5 rounded-xl border border-dashed border-border bg-muted/20 py-14 text-center">
                <FolderKanban className="size-8 text-primary/60" />
                <p className="text-sm font-medium">暂无匹配项目</p>
                <p className="max-w-md text-xs text-muted-foreground">
                  点击右上角「新建项目」，或在靶点评估历史 / 报告页点击「转为项目」，即可自动带入客户与靶点信息并打通知识库。
                </p>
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
              />
            ) : viewMode === 'list' && !selectedId ? (
              <ProjectTableView
                projects={filteredProjects}
                staleDaysThreshold={staleDaysThreshold}
                onSelect={handleSelectProject}
              />
            ) : (
              <ProjectSidebarList
                projects={filteredProjects}
                selectedId={selectedId}
                onSelect={handleSelectProject}
              />
            )}
          </div>

          {/* 右侧项目全生命周期详情工作台 */}
          {selectedId && (
            <div className="rounded-xl border border-border bg-card p-4 lg:col-span-8 xl:col-span-8">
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

                  {/* ================= 子标签 0：Genius 实况 ================= */}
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

                  {/* ================= 子标签 1：构建体矩阵 ================= */}
                  {detailTab === 'constructs' && (
                    <ConstructsTab
                      detail={detail}
                      onDetailUpdated={handleDetailUpdated}
                      onNotice={setNotice}
                    />
                  )}

                  {/* ================= 子标签 2：实验进展与复盘 ================= */}
                  {detailTab === 'milestones' && (
                    <MilestonesTab
                      detail={detail}
                      showGeniusMilestones={showGeniusMilestones}
                      onToggleShowGeniusMilestones={() => setShowGeniusMilestones(v => !v)}
                      onDetailUpdated={handleDetailUpdated}
                    />
                  )}

                  {/* ================= 子标签 3：交付物与本地目录 ================= */}
                  {detailTab === 'deliverables' && (
                    <DeliverablesTab
                      detail={detail}
                      onDetailUpdated={handleDetailUpdated}
                      onNotice={setNotice}
                      onPreviewFile={setPreviewFile}
                    />
                  )}

                  {/* ================= 子标签 4：评估复盘与相似项目 ================= */}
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

      {/* 新建 / 编辑项目弹窗 */}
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
              }
            : undefined
        }
        onClose={() => setFormModalMode(null)}
        onSubmit={handleProjectFormSubmit}
      />

      {/* 项目进展报告 / AI 周报 / AI 瓶颈诊断弹窗 */}
      <ProjectReportModal
        open={reportModalOpen}
        projectId={detail?.id ?? null}
        projectCode={detail?.code ?? ''}
        projectName={detail?.name ?? ''}
        onClose={() => setReportModalOpen(false)}
      />

      {/* Genius LIMS 数据拉取与同步弹窗 */}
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

      {/* 客户只读分享链接弹窗 */}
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

      {/* Genius LIMS 定时自动同步策略弹窗 */}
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

      {/* 知识库问答抽屉（支持单项目锁定） */}
      <KbChatDrawer
        open={chatOpen}
        onOpenChange={setChatOpen}
        activeJob={chatScope}
        onClearActiveJob={() => setChatScope(null)}
      />

      {/* 交付物通用文档 / PPTX / 图片预览弹窗 */}
      <GeniusFilePreviewModal file={previewFile} onClose={() => setPreviewFile(null)} />
    </div>
  )
}
