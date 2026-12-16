'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import {
  AlertTriangle,
  BarChart3,
  Bell,
  CalendarRange,
  CheckCircle2,
  Clock,
  ClipboardList,
  CloudDownload,
  Copy,
  Dna,
  Download,
  FolderOpen,
  ExternalLink,
  FileCheck2,
  FileText,
  FlaskConical,
  FolderKanban,
  LayoutGrid,
  Link2,
  List,
  LoaderCircle,
  MessageSquare,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Share2,
  Shield,
  Sparkles,
  Trash2,
  Unlink,
  Upload,
  Users,
  X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { KbChatDrawer, type KbActiveJobScope } from '@/components/eval/kb-chat-drawer'
import { ProjectFormModal, ProjectReportModal, type ProjectFormValues } from '@/components/projects/project-modals'
import { GeniusSyncModal } from '@/components/projects/genius-sync-modal'
import { LocalDirBrowser } from '@/components/projects/folder-browser'
import { GeniusBindingBar } from '@/components/projects/genius-binding-bar'
import { SimilarProjectsCard } from '@/components/projects/similar-projects-card'
import { WorkloadView } from '@/components/projects/workload-view'
import { GanttView } from '@/components/projects/gantt-view'
import { AnalyticsView } from '@/components/projects/analytics-view'
import { EvalVsActualCard } from '@/components/projects/eval-vs-actual-card'
import { GeniusLiveTab } from '@/components/projects/genius-live-tab'
import { GeniusFilePreviewModal, type PreviewFileTarget } from '@/components/projects/genius-file-preview-modal'
import { ProjectTableView } from '@/components/projects/project-table-view'
import { GeniusScheduleModal, ProjectShareModal } from '@/components/projects/share-schedule-modals'
import { computeProjectRisks, type ProjectRiskKind } from '@/lib/projects/risk'
import type { ProjectGeniusMeta, ProjectGeniusServiceMeta } from '@/lib/projects/service'
import { PROJECT_ROLES, canDeleteProject, type ProjectRole } from '@/lib/projects/role'
import {
  CONSTRUCT_STATUSES,
  DELIVERABLE_KINDS,
  DELIVERABLE_STATUSES,
  MILESTONE_STATUSES,
  MILESTONE_TEMPLATES,
  PRIORITY_OPTIONS,
  PROJECT_STAGES,
  STAGE_MAP,
  computeDueAlert,
  type MilestoneParams,
} from '@/lib/projects/constants'

interface ProjectSummary {
  id: string
  code: string
  name: string
  clientOrg: string | null
  clientContact: string | null
  owner: string | null
  stage: string
  priority: string
  methodGoal: string | null
  targetIds: string[]
  jobIds: string[]
  sampleNames?: string[]
  latestActivitySummary?: string | null
  batchReportId: string | null
  summary: string | null
  startDate: string | null
  dueDate: string | null
  deliveredAt: string | null
  geniusServiceId?: string | null
  geniusOrderId?: string | null
  geniusCode?: string | null
  geniusMeta?: ProjectGeniusMeta | null
  geniusLastSyncedAt?: string | null
  hasBlockedMilestone?: boolean
  latestMilestoneFailed?: boolean
  latestMilestoneAt?: string | null
  unreadChanges?: number
  shareToken?: string | null
  shareExpiresAt?: string | null
  createdAt?: string
  updatedAt: string
  _count: { constructs: number; milestones: number; deliverables: number; activities: number }
}

interface ProjectConstructRow {
  id: string
  name: string
  targetId: string | null
  range: string | null
  mutation: string | null
  vector: string | null
  tag: string | null
  host: string | null
  status: string
  expressionLevel: string | null
  solubility: string | null
  sequence?: string | null
  notes: string | null
}

interface ProjectMilestoneRow {
  id: string
  stage: string
  title: string
  status: string
  owner: string | null
  params: MilestoneParams
  notes: string | null
  lessonsLearned: string | null
  recordedAt: string | null
}

interface ProjectDeliverableRow {
  id: string
  kind: string
  title: string
  version: string | null
  status: string
  fileRef: string | null
  notes: string | null
  deliveredAt: string | null
}

interface ProjectActivityRow {
  id: string
  action: string
  detail: string
  actor: string | null
  createdAt: string
}

interface LinkedJobRow {
  id: string
  title: string | null
  uniprotId: string | null
  mode: string
  status: string
  createdAt: string
  proteinName?: string | null
  overallScore?: number | null
  overallRating?: string | null
  cryoemScore?: number | null
  xrayScore?: number | null
  directPdbCount?: number | null
  coverage?: string | null
}

interface ProjectDetail extends ProjectSummary {
  constructs: ProjectConstructRow[]
  milestones: ProjectMilestoneRow[]
  deliverables: ProjectDeliverableRow[]
  activities: ProjectActivityRow[]
  linkedJobs: LinkedJobRow[]
}

function isProjectAllDelivered(p: Pick<ProjectSummary, 'stage' | 'deliveredAt' | 'geniusMeta'>): boolean {
  if (p.stage === 'delivered' || Boolean(p.deliveredAt)) return true
  const svcs = p.geniusMeta?.services ?? []
  if (svcs.length === 0) return false
  const allNodes = svcs.flatMap(s => s.nodes ?? [])
  if (allNodes.length > 0) {
    return allNodes.every(
      n => Boolean(n.actualDeliveredDate) || ['completed', 'done', 'delivered'].includes((n.status || '').toLowerCase()),
    )
  }
  return svcs.every(
    s => ['completed', 'done', 'delivered'].includes((s.status || '').toLowerCase()),
  )
}

interface AvailableJobOption {
  id: string
  title: string
  uniprotId: string | null
  proteinName: string | null
  status: string
  createdAt: string
}

const KANBAN_GROUPS = [
  { key: '评估立项', label: '评估与立项', stages: ['evaluating', 'contracted'], accent: 'border-indigo-500/30 bg-indigo-500/[0.04]' },
  { key: '实验执行', label: '构建 · 表达 · 纯化 · 制样', stages: ['construct_design', 'expression', 'purification', 'cryoem_grid'], accent: 'border-cyan-500/30 bg-cyan-500/[0.04]' },
  { key: '结构解析', label: '数据收集与解析', stages: ['data_collection', 'structure_solved'], accent: 'border-amber-500/30 bg-amber-500/[0.04]' },
  { key: '结果交付', label: '已交付结题 / 暂停', stages: ['delivered', 'paused'], accent: 'border-emerald-500/30 bg-emerald-500/[0.04]' },
] as const

const STAGE_BADGE: Record<string, string> = {
  evaluating: 'border-slate-400/40 bg-slate-500/10 text-slate-700 dark:text-slate-300',
  contracted: 'border-indigo-500/30 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300',
  construct_design: 'border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-300',
  expression: 'border-cyan-500/30 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300',
  purification: 'border-teal-500/30 bg-teal-500/10 text-teal-700 dark:text-teal-300',
  cryoem_grid: 'border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300',
  data_collection: 'border-purple-500/30 bg-purple-500/10 text-purple-700 dark:text-purple-300',
  structure_solved: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  delivered: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  paused: 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300',
}

const CONSTRUCT_CLS: Record<string, string> = {
  selected: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  dropped: 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300 line-through',
  screening: 'border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300',
  purifying: 'border-teal-500/30 bg-teal-500/10 text-teal-700 dark:text-teal-300',
  expressing: 'border-cyan-500/30 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300',
  cloning: 'border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-300',
  designing: 'border-border bg-muted/50 text-muted-foreground',
}

const MSTATUS_CLS: Record<string, string> = {
  succeeded: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  failed: 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300',
  blocked: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  in_progress: 'border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-300',
  planned: 'border-border bg-muted/50 text-muted-foreground',
}

function isLinkableRef(ref: string | null | undefined): boolean {
  if (!ref) return false
  return ref.startsWith('/api/projects/') || ref.startsWith('/?') || /^https?:\/\//i.test(ref)
}

export default function ProjectsPage() {
  const [projects, setProjects] = useState<ProjectSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [viewMode, setViewMode] = useState<'kanban' | 'list' | 'gantt' | 'workload' | 'analytics'>('kanban')
  const [riskFilter, setRiskFilter] = useState<'' | 'all' | ProjectRiskKind>('')
  const [staleDaysThreshold, setStaleDaysThreshold] = useState(7)
  const [selectedServiceCode, setSelectedServiceCode] = useState<string | null>(null)
  const [refreshingServiceId, setRefreshingServiceId] = useState<string | null>(null)
  const [previewFile, setPreviewFile] = useState<PreviewFileTarget | null>(null)
  const [expandedSeqIds, setExpandedSeqIds] = useState<Record<string, boolean>>({})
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
  const [detailTab, setDetailTab] = useState<'genius' | 'constructs' | 'milestones' | 'deliverables' | 'timeline'>('genius')
  const [showGeniusMilestones, setShowGeniusMilestones] = useState(false)
  const [refreshingDetail, setRefreshingDetail] = useState(false)

  // 项目新建/编辑弹窗
  const [formModalMode, setFormModalMode] = useState<'create' | 'edit' | null>(null)
  const [reportModalOpen, setReportModalOpen] = useState(false)
  const [geniusModalOpen, setGeniusModalOpen] = useState(false)
  const [batchRefreshing, setBatchRefreshing] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  // 构建体表单（折叠 + 支持编辑）
  const [cFormOpen, setCFormOpen] = useState(false)
  const [editingConstructId, setEditingConstructId] = useState<string | null>(null)
  const [cName, setCName] = useState('')
  const [cTargetId, setCTargetId] = useState('')
  const [cRange, setCRange] = useState('')
  const [cMutation, setCMutation] = useState('')
  const [cVector, setCVector] = useState('')
  const [cTag, setCTag] = useState('')
  const [cHost, setCHost] = useState('')
  const [cStatus, setCStatus] = useState('designing')
  const [cExpr, setCExpr] = useState('')
  const [cSol, setCSol] = useState('')
  const [cNotes, setCNotes] = useState('')

  // 实验节点表单（折叠 + SOP 模板 + 支持编辑）
  const [mFormOpen, setMFormOpen] = useState(false)
  const [editingMilestoneId, setEditingMilestoneId] = useState<string | null>(null)
  const [mStage, setMStage] = useState('expression')
  const [mTitle, setMTitle] = useState('')
  const [mStatus, setMStatus] = useState('in_progress')
  const [mOwner, setMOwner] = useState('')
  const [mConstruct, setMConstruct] = useState('')
  const [mHost, setMHost] = useState('')
  const [mDetergent, setMDetergent] = useState('')
  const [mBuffer, setMBuffer] = useState('')
  const [mYield, setMYield] = useState('')
  const [mRes, setMRes] = useState('')
  const [mNotes, setMNotes] = useState('')
  const [mLessons, setMLessons] = useState('')

  // 交付物表单（折叠 + 真实文件上传 + 支持编辑）
  const [dFormOpen, setDFormOpen] = useState(false)
  const [editingDeliverableId, setEditingDeliverableId] = useState<string | null>(null)
  const [dKind, setDKind] = useState('protein_qc')
  const [dTitle, setDTitle] = useState('')
  const [dVersion, setDVersion] = useState('v1.0')
  const [dStatus, setDStatus] = useState('ready')
  const [dFileRef, setDFileRef] = useState('')
  const [dNotes, setDNotes] = useState('')
  const [dSourceMode, setDSourceMode] = useState<'upload' | 'local_dir' | 'link'>('upload')
  const [dLocalDirInput, setDLocalDirInput] = useState('')
  const [verifyingDir, setVerifyingDir] = useState(false)
  const [dirVerifyMsg, setDirVerifyMsg] = useState<string | null>(null)
  const [expandedDirIds, setExpandedDirIds] = useState<Record<string, boolean>>({})
  const [uploadingFile, setUploadingFile] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // 关联历史评估任务
  const [availableJobs, setAvailableJobs] = useState<AvailableJobOption[]>([])
  const [selectedLinkJobId, setSelectedLinkJobId] = useState('')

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

  function handleExportCsv() {
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`
    const header = ['项目编号', '项目名称', '当前阶段', '进度%', '优先级', '客户单位', '联系人', '负责人', '技术路线', '关联靶点', 'Genius编号', '立项日期', '目标交付', '构建体数', '实验数', '交付物数']
    const rows = filteredProjects.map(p => [
      p.code,
      p.name,
      STAGE_MAP[p.stage]?.label ?? p.stage,
      STAGE_MAP[p.stage]?.progress ?? 0,
      p.priority,
      p.clientOrg ?? '',
      p.clientContact ?? '',
      p.owner ?? '',
      p.methodGoal ?? '',
      p.targetIds.join('; '),
      p.geniusCode ?? '',
      p.startDate ?? '',
      p.dueDate ?? '',
      p._count.constructs ?? 0,
      p._count.milestones ?? 0,
      p._count.deliverables ?? 0,
    ])
    const csv = '\uFEFF' + [header, ...rows].map(r => r.map(esc).join(',')).join('\r\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `TargetEval_Projects_${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(url)
    setNotice(`已导出 ${filteredProjects.length} 个项目台账 CSV（可直接用 Excel 打开）`)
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

  /* ---------- 构建体 CRUD ---------- */

  function resetConstructForm() {
    setEditingConstructId(null)
    setCName(''); setCTargetId(detail?.targetIds[0] ?? ''); setCRange(''); setCMutation('')
    setCVector(''); setCTag(''); setCHost(''); setCStatus('designing')
    setCExpr(''); setCSol(''); setCNotes('')
  }

  function startEditConstruct(c: ProjectConstructRow) {
    setEditingConstructId(c.id)
    setCName(c.name)
    setCTargetId(c.targetId ?? '')
    setCRange(c.range ?? '')
    setCMutation(c.mutation ?? '')
    setCVector(c.vector ?? '')
    setCTag(c.tag ?? '')
    setCHost(c.host ?? '')
    setCStatus(c.status)
    setCExpr(c.expressionLevel ?? '')
    setCSol(c.solubility ?? '')
    setCNotes(c.notes ?? '')
    setCFormOpen(true)
  }

  async function handleSaveConstruct(e: React.FormEvent) {
    e.preventDefault()
    if (!detail || !cName.trim() || submitting) return
    setSubmitting(true)
    try {
      const payload = {
        ...(editingConstructId ? { constructId: editingConstructId } : {}),
        name: cName,
        targetId: cTargetId,
        range: cRange,
        mutation: cMutation,
        vector: cVector,
        tag: cTag,
        host: cHost,
        status: cStatus,
        expressionLevel: cExpr,
        solubility: cSol,
        notes: cNotes,
      }
      const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}/constructs`, {
        method: editingConstructId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }).then(r => r.json())
      if (res?.ok && res.project) {
        setDetail(res.project)
        resetConstructForm()
        setCFormOpen(false)
        setNotice(editingConstructId ? '构建体已更新并同步知识库' : '已新增构建体并同步知识库')
        void loadProjects()
      }
    } finally {
      setSubmitting(false)
    }
  }

  async function handleConstructStatus(constructId: string, status: string) {
    if (!detail) return
    const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}/constructs`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ constructId, status }),
    }).then(r => r.json()).catch(() => null)
    if (res?.ok && res.project) {
      setDetail(res.project)
      void loadProjects()
    }
  }

  async function handleDeleteConstruct(constructId: string) {
    if (!detail || !confirm('确认删除该构建体记录？')) return
    const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}/constructs?constructId=${encodeURIComponent(constructId)}`, {
      method: 'DELETE',
    }).then(r => r.json()).catch(() => null)
    if (res?.ok && res.project) {
      setDetail(res.project)
      setNotice('已删除构建体并同步知识库')
      void loadProjects()
    }
  }

  /* ---------- 实验节点 CRUD ---------- */

  function resetMilestoneForm() {
    setEditingMilestoneId(null)
    setMStage(detail?.stage || 'expression')
    setMTitle(''); setMStatus('in_progress'); setMOwner(detail?.owner ?? '')
    setMConstruct(''); setMHost(''); setMDetergent(''); setMBuffer('')
    setMYield(''); setMRes(''); setMNotes(''); setMLessons('')
  }

  function applyMilestoneTemplate(tpl: (typeof MILESTONE_TEMPLATES)[number]) {
    setEditingMilestoneId(null)
    setMStage(tpl.stage)
    setMTitle(tpl.title)
    setMStatus(tpl.status)
    setMConstruct(tpl.params.constructRange ?? '')
    setMHost(tpl.params.host ?? '')
    setMDetergent(tpl.params.detergent ?? '')
    setMBuffer(tpl.params.buffer ?? '')
    setMYield(tpl.params.yieldMgPerL ?? '')
    setMRes(tpl.params.resolutionA ?? '')
    setMNotes(tpl.notes)
    setMLessons('')
    setMFormOpen(true)
  }

  function startEditMilestone(m: ProjectMilestoneRow) {
    setEditingMilestoneId(m.id)
    setMStage(m.stage)
    setMTitle(m.title)
    setMStatus(m.status)
    setMOwner(m.owner ?? '')
    setMConstruct(m.params?.constructRange ?? '')
    setMHost(m.params?.host ?? '')
    setMDetergent(m.params?.detergent ?? '')
    setMBuffer(m.params?.buffer ?? '')
    setMYield(m.params?.yieldMgPerL ?? '')
    setMRes(m.params?.resolutionA ?? '')
    setMNotes(m.notes ?? '')
    setMLessons(m.lessonsLearned ?? '')
    setMFormOpen(true)
  }

  async function handleSaveMilestone(e: React.FormEvent) {
    e.preventDefault()
    if (!detail || !mTitle.trim() || submitting) return
    setSubmitting(true)
    try {
      const payload = {
        ...(editingMilestoneId ? { milestoneId: editingMilestoneId } : {}),
        stage: mStage,
        title: mTitle,
        status: mStatus,
        owner: mOwner,
        params: {
          constructRange: mConstruct || undefined,
          host: mHost || undefined,
          detergent: mDetergent || undefined,
          buffer: mBuffer || undefined,
          yieldMgPerL: mYield || undefined,
          resolutionA: mRes || undefined,
        },
        notes: mNotes,
        lessonsLearned: mLessons,
      }
      const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}/milestones`, {
        method: editingMilestoneId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }).then(r => r.json())
      if (res?.ok && res.project) {
        setDetail(res.project)
        resetMilestoneForm()
        setMFormOpen(false)
        setNotice(editingMilestoneId ? '实验节点已更新并同步知识库' : '已记录实验进展与复盘，并自动沉淀到知识库')
        void loadProjects()
      }
    } finally {
      setSubmitting(false)
    }
  }

  async function handleMilestoneStatus(milestoneId: string, status: string) {
    if (!detail) return
    const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}/milestones`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ milestoneId, status }),
    }).then(r => r.json()).catch(() => null)
    if (res?.ok && res.project) {
      setDetail(res.project)
      void loadProjects()
    }
  }

  async function handleDeleteMilestone(milestoneId: string) {
    if (!detail || !confirm('确认删除该实验节点记录？')) return
    const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}/milestones?milestoneId=${encodeURIComponent(milestoneId)}`, {
      method: 'DELETE',
    }).then(r => r.json()).catch(() => null)
    if (res?.ok && res.project) {
      setDetail(res.project)
      setNotice('已删除实验节点并同步知识库')
      void loadProjects()
    }
  }

  /* ---------- 交付物 CRUD + 真实附件上传 ---------- */

  function resetDeliverableForm() {
    setEditingDeliverableId(null)
    setDKind('protein_qc'); setDTitle(''); setDVersion('v1.0')
    setDStatus('ready'); setDFileRef(''); setDNotes('')
    setDSourceMode('upload'); setDLocalDirInput(''); setDirVerifyMsg(null)
  }

  function startEditDeliverable(d: ProjectDeliverableRow) {
    setEditingDeliverableId(d.id)
    setDKind(d.kind)
    setDTitle(d.title)
    setDVersion(d.version ?? 'v1.0')
    setDStatus(d.status)
    setDFileRef(d.fileRef ?? '')
    setDNotes(d.notes ?? '')
    if (d.fileRef?.startsWith('local-dir://')) {
      setDSourceMode('local_dir')
      setDLocalDirInput(d.fileRef.slice('local-dir://'.length))
    } else if (d.fileRef?.startsWith('/api/projects/')) {
      setDSourceMode('upload')
      setDLocalDirInput('')
    } else {
      setDSourceMode('link')
      setDLocalDirInput('')
    }
    setDirVerifyMsg(null)
    setDFormOpen(true)
  }

  async function handleVerifyLocalDir() {
    if (!detail || !dLocalDirInput.trim() || verifyingDir) return
    setVerifyingDir(true)
    setDirVerifyMsg(null)
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}/folder`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: dLocalDirInput.trim() }),
      }).then(r => r.json())
      if (res?.ok && res.fileRef) {
        setDFileRef(res.fileRef)
        setDLocalDirInput(res.resolvedPath)
        if (!dTitle.trim()) {
          const base = String(res.resolvedPath).split(/[/\\]/).filter(Boolean).pop() || '本地交付目录'
          setDTitle(`${base}（本地文件夹）`)
        }
        setDirVerifyMsg(`路径有效：含 ${res.fileCount} 个文件、${res.dirCount} 个子目录`)
      } else {
        setDirVerifyMsg(`校验失败：${res?.error || '无法读取该目录'}`)
      }
    } catch {
      setDirVerifyMsg('校验请求失败')
    } finally {
      setVerifyingDir(false)
    }
  }

  async function handleUploadFile(file: File) {
    if (!detail || uploadingFile) return
    setUploadingFile(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}/files`, {
        method: 'POST',
        body: fd,
      }).then(r => r.json())
      if (res?.ok && res.fileUrl) {
        setDFileRef(res.fileUrl)
        if (!dTitle.trim()) {
          setDTitle(res.fileName.replace(/\.[^.]+$/, ''))
        }
        setNotice(`附件「${res.fileName}」上传成功，请点击保存交付物`)
      } else {
        setNotice(res?.error || '附件上传失败')
      }
    } catch {
      setNotice('附件上传请求失败')
    } finally {
      setUploadingFile(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  async function handleSaveDeliverable(e: React.FormEvent) {
    e.preventDefault()
    if (!detail || !dTitle.trim() || submitting) return
    setSubmitting(true)
    try {
      const payload = {
        ...(editingDeliverableId ? { deliverableId: editingDeliverableId } : {}),
        kind: dKind,
        title: dTitle,
        version: dVersion,
        status: dStatus,
        fileRef: dSourceMode === 'local_dir' && dLocalDirInput.trim() && !dFileRef.startsWith('local-dir://')
          ? `local-dir://${dLocalDirInput.trim()}`
          : dFileRef,
        notes: dNotes,
      }
      const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}/deliverables`, {
        method: editingDeliverableId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }).then(r => r.json())
      if (res?.ok && res.project) {
        setDetail(res.project)
        resetDeliverableForm()
        setDFormOpen(false)
        setNotice(editingDeliverableId ? '交付物已更新并同步知识库' : '已新增项目交付物并同步至知识库')
        void loadProjects()
      }
    } finally {
      setSubmitting(false)
    }
  }

  async function handleDeliverableStatus(deliverableId: string, status: string) {
    if (!detail) return
    const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}/deliverables`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deliverableId, status }),
    }).then(r => r.json()).catch(() => null)
    if (res?.ok && res.project) {
      setDetail(res.project)
      void loadProjects()
    }
  }

  async function handleDeleteDeliverable(deliverableId: string) {
    if (!detail || !confirm('确认删除该交付物记录？')) return
    const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}/deliverables?deliverableId=${encodeURIComponent(deliverableId)}`, {
      method: 'DELETE',
    }).then(r => r.json()).catch(() => null)
    if (res?.ok && res.project) {
      setDetail(res.project)
      setNotice('已删除交付物并同步知识库')
      void loadProjects()
    }
  }

  /* ---------- 关联/解绑评估任务 ---------- */

  async function handleLinkJob() {
    if (!detail || !selectedLinkJobId) return
    const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}/links`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jobId: selectedLinkJobId }),
    }).then(r => r.json()).catch(() => null)
    if (res?.ok && res.project) {
      setDetail(res.project)
      setSelectedLinkJobId('')
      setNotice('已关联评估任务并自动合并其靶点 ID 到项目档案')
      void loadProjects()
    }
  }

  async function handleUnlinkJob(jobId: string) {
    if (!detail) return
    const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}/links?jobId=${encodeURIComponent(jobId)}`, {
      method: 'DELETE',
    }).then(r => r.json()).catch(() => null)
    if (res?.ok && res.project) {
      setDetail(res.project)
      setNotice('已解除该评估任务关联')
      void loadProjects()
    }
  }

  return (
    <div className="min-h-dvh bg-background text-foreground">
      {/* 统一三工作区顶栏 */}
      <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-border bg-background/95 px-4 backdrop-blur sm:px-6">
        <Link href="/" className="flex items-center gap-2 font-semibold">
          <span className="flex size-7 items-center justify-center rounded-lg bg-gradient-to-br from-[#6d74e0] via-[#5e6ad2] to-[#7a5ce4] text-xs font-bold text-white">
            T
          </span>
          <span className="text-sm font-bold">TargetEval</span>
        </Link>
        <span className="h-4 w-px bg-border" />
        <nav className="flex items-center gap-1" aria-label="主工作区导航">
          <Link href="/" className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition hover:bg-accent hover:text-foreground">
            靶点评估
          </Link>
          <Link href="/projects" className="rounded-lg bg-primary/10 px-2.5 py-1.5 text-xs font-semibold text-primary">
            项目管理
          </Link>
          <Link href="/kb" className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition hover:bg-accent hover:text-foreground">
            知识库
          </Link>
        </nav>

        <div className="ml-auto flex items-center gap-2">
          <div className="hidden items-center gap-1 rounded-lg border border-border bg-muted/40 px-2 py-1 lg:flex" title="切换操作角色（控制删除/分享等权限并写入审计日志）">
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
        </div>
      </header>

      <main className="mx-auto max-w-[1560px] space-y-5 px-4 py-5 sm:px-6">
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
              <AnalyticsView projects={filteredProjects} staleDaysThreshold={staleDaysThreshold} />
            ) : viewMode === 'gantt' && !selectedId ? (
              <GanttView
                projects={filteredProjects}
                activeId={selectedId}
                staleDaysThreshold={staleDaysThreshold}
                onSelect={id => {
                  setSelectedId(id)
                  setSelectedServiceCode(null)
                  void loadDetail(id)
                }}
              />
            ) : viewMode === 'workload' && !selectedId ? (
              <WorkloadView
                refreshKey={workloadKey}
                onSelectProject={id => {
                  setSelectedId(id)
                  void loadDetail(id)
                }}
              />
            ) : viewMode === 'kanban' && !selectedId ? (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
                {KANBAN_GROUPS.map(grp => {
                  const items = filteredProjects.filter(p => (grp.stages as readonly string[]).includes(p.stage))
                  return (
                    <div key={grp.key} className={cn('flex flex-col gap-2.5 rounded-xl border p-3', grp.accent)}>
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold">{grp.label}</span>
                        <span className="rounded-full bg-background/80 px-2 py-0.5 font-mono text-[10.5px] text-muted-foreground">
                          {items.length}
                        </span>
                      </div>
                      <div className="flex flex-col gap-2">
                        {items.map(p => {
                          const due = computeDueAlert(p.dueDate, p.stage, { allDelivered: isProjectAllDelivered(p) })
                          const pct = STAGE_MAP[p.stage]?.progress ?? 0
                          return (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => { setSelectedId(p.id); void loadDetail(p.id) }}
                              className="flex flex-col gap-1.5 rounded-lg border border-border bg-card p-3 text-left transition hover:border-primary/40 hover:shadow-sm"
                            >
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-mono text-[10.5px] font-semibold text-primary">{p.geniusCode || p.code}</span>
                                {p.priority === 'high' && (
                                  <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[9.5px] font-semibold text-rose-600 dark:text-rose-300">
                                    高优先
                                  </span>
                                )}
                                {p.geniusServiceId && (
                                  <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[9.5px] font-medium text-emerald-700 dark:text-emerald-300" title={`已对接 Genius: ${p.geniusCode || p.geniusServiceId}`}>
                                    Genius
                                  </span>
                                )}
                                {(p.unreadChanges ?? 0) > 0 && (
                                  <span className="inline-flex items-center gap-0.5 rounded bg-rose-500 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-white" title="Genius 自动同步发现新动态或报告">
                                    <Bell className="size-2.5" />+{p.unreadChanges}
                                  </span>
                                )}
                                <span className={cn('ml-auto rounded border px-1.5 py-0.5 text-[10px] font-medium', STAGE_BADGE[p.stage] ?? 'border-border')}>
                                  {STAGE_MAP[p.stage]?.label ?? p.stage}
                                </span>
                              </div>
                              <div className="line-clamp-2 text-xs font-semibold text-foreground">{p.name}</div>
                              {(p.clientOrg || p.clientContact || p.owner) && (
                                <div className="truncate text-[11px] text-muted-foreground">
                                  {[
                                    p.clientOrg ? `${p.clientOrg}${p.clientContact ? ` · ${p.clientContact}` : ''}` : p.clientContact,
                                    p.owner ? `负责: ${p.owner}` : '',
                                  ].filter(Boolean).join(' | ')}
                                </div>
                              )}
                              {/* 样品 / UniProt 靶点胶囊（高辨识度区分同客户多项目） */}
                              {((p.sampleNames?.length ?? 0) > 0 || p.targetIds.length > 0) && (
                                <div className="flex flex-wrap items-center gap-1 text-[10px]">
                                  {[...(p.sampleNames ?? []), ...p.targetIds.filter(t => !(p.sampleNames ?? []).includes(t))]
                                    .slice(0, 3)
                                    .map(tag => (
                                      <span key={tag} className="rounded border border-primary/25 bg-primary/8 px-1.5 py-0.5 font-mono font-medium text-primary">
                                        {tag}
                                      </span>
                                    ))}
                                </div>
                              )}
                              {p.latestActivitySummary && (
                                <div className="truncate text-[10.5px] text-muted-foreground/90" title={p.latestActivitySummary}>
                                  最近：{p.latestActivitySummary}
                                </div>
                              )}
                              {/* 进度条 + 逾期预警 */}
                              <div className="mt-0.5 space-y-1">
                                <div className="h-1 w-full overflow-hidden rounded-full bg-muted">
                                  <div className="h-full rounded-full bg-primary/75 transition-all" style={{ width: `${pct}%` }} />
                                </div>
                                <div className="flex flex-wrap items-center gap-1 text-[10px] text-muted-foreground">
                                  {(due.level === 'overdue' || due.level === 'soon') && (
                                    <span className={cn(
                                      'rounded px-1.5 py-0.5 font-medium',
                                      due.level === 'overdue'
                                        ? 'bg-rose-500/15 text-rose-600 dark:text-rose-300'
                                        : 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
                                    )}>
                                      {due.label}
                                    </span>
                                  )}
                                  <span className="ml-auto font-mono">
                                    {p._count.constructs ?? 0} 构建 · {p._count.milestones} 动态 · {p._count.deliverables} 交付
                                  </span>
                                </div>
                              </div>
                            </button>
                          )
                        })}
                        {items.length === 0 && (
                          <div className="rounded-lg border border-dashed border-border/60 py-6 text-center text-[11px] text-muted-foreground/70">
                            暂无项目
                          </div>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            ) : viewMode === 'list' && !selectedId ? (
              <ProjectTableView
                projects={filteredProjects}
                staleDaysThreshold={staleDaysThreshold}
                onSelect={id => {
                  setSelectedId(id)
                  setSelectedServiceCode(null)
                  void loadDetail(id)
                }}
              />
            ) : (
              <div className="overflow-hidden rounded-xl border border-border bg-card">
                <div className="divide-y divide-border/70">
                  {filteredProjects.map(p => {
                    const due = computeDueAlert(p.dueDate, p.stage, { allDelivered: isProjectAllDelivered(p) })
                    const pct = STAGE_MAP[p.stage]?.progress ?? 0
                    const pills = [...(p.sampleNames ?? []), ...p.targetIds.filter(t => !(p.sampleNames ?? []).includes(t))].slice(0, 2)
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => { setSelectedId(p.id); setSelectedServiceCode(null); void loadDetail(p.id) }}
                        className={cn(
                          'flex w-full flex-col gap-1.5 px-3.5 py-3 text-left transition hover:bg-accent/50',
                          selectedId === p.id && 'bg-primary/[0.07]',
                        )}
                      >
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-[10.5px] font-semibold text-primary">{p.geniusCode || p.code}</span>
                          {p.priority === 'high' && (
                            <span className="rounded bg-rose-500/15 px-1 py-0.5 text-[9.5px] font-semibold text-rose-600 dark:text-rose-300">高</span>
                          )}
                          {p.geniusServiceId && (
                            <span className="rounded bg-emerald-500/15 px-1 py-0.5 font-mono text-[9.5px] font-medium text-emerald-700 dark:text-emerald-300">G</span>
                          )}
                          {(p.unreadChanges ?? 0) > 0 && (
                            <span className="rounded bg-rose-500 px-1 py-0.5 font-mono text-[9.5px] font-semibold text-white">+{p.unreadChanges}</span>
                          )}
                          <span className="truncate text-xs font-semibold">{p.name}</span>
                          <span className={cn('ml-auto shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-medium', STAGE_BADGE[p.stage] ?? 'border-border')}>
                            {STAGE_MAP[p.stage]?.short ?? p.stage}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] text-muted-foreground">
                          {p.clientOrg && <span className="max-w-[150px] truncate">{p.clientOrg}{p.clientContact ? ` · ${p.clientContact}` : ''}</span>}
                          {p.owner && <span>{p.owner}</span>}
                          {pills.map(tag => (
                            <span key={tag} className="rounded bg-primary/10 px-1 py-0.2 font-mono text-[9.5px] text-primary">
                              {tag}
                            </span>
                          ))}
                          {(due.level === 'overdue' || due.level === 'soon') && (
                            <span className={due.level === 'overdue' ? 'font-medium text-rose-600' : 'font-medium text-amber-600'}>
                              {due.label}
                            </span>
                          )}
                          <span className="ml-auto font-mono">{pct}% · {p._count.constructs ?? 0}构建/{p._count.milestones}实验</span>
                        </div>
                      </button>
                    )
                  })}
                </div>
              </div>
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
                  {/* 项目头部 */}
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-primary">
                          {detail.code}
                        </span>
                        <span className={cn('rounded border px-1.5 py-0.5 text-[10.5px] font-medium', STAGE_BADGE[detail.stage] ?? 'border-border')}>
                          {STAGE_MAP[detail.stage]?.label ?? detail.stage}
                        </span>
                        {detail.priority === 'high' && (
                          <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-rose-600 dark:text-rose-300">
                            高优先
                          </span>
                        )}
                        {detail.methodGoal && (
                          <span className="rounded border border-border px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground">
                            {detail.methodGoal}
                          </span>
                        )}
                        {(() => {
                          const due = computeDueAlert(detail.dueDate, detail.stage, { allDelivered: isProjectAllDelivered(detail) })
                          if (due.level === 'none') return null
                          return (
                            <span className={cn(
                              'rounded px-1.5 py-0.5 text-[10px] font-medium',
                              due.level === 'overdue'
                                ? 'bg-rose-500/15 text-rose-600 dark:text-rose-300'
                                : due.level === 'soon'
                                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                  : 'bg-muted text-muted-foreground',
                            )}>
                              {due.label}
                            </span>
                          )
                        })()}
                      </div>
                      <h2 className="mt-1.5 text-base font-semibold">{detail.name}</h2>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {[
                          detail.clientOrg ? `客户: ${detail.clientOrg}${detail.clientContact ? ` (${detail.clientContact})` : ''}` : '',
                          detail.owner ? `负责人: ${detail.owner}` : '',
                          detail.startDate ? `立项: ${detail.startDate}` : '',
                          detail.dueDate ? `目标交付: ${detail.dueDate}` : '',
                          detail.targetIds.length ? `靶点: ${detail.targetIds.join(', ')}` : '',
                        ].filter(Boolean).join(' · ') || '点击右侧「编辑」补充客户、负责人与交付周期'}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setFormModalMode('edit')}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-border px-2.5 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
                      >
                        <Pencil className="size-3.5" />
                        编辑
                      </button>
                      <button
                        type="button"
                        onClick={() => setGeniusModalOpen(true)}
                        title="从 Genius LIMS 同步实验动态与交付报告到本项目"
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-border px-2.5 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
                      >
                        <CloudDownload className="size-3.5 text-primary" />
                        同步 Genius
                      </button>
                      <button
                        type="button"
                        onClick={() => setShareModalOpen(true)}
                        title="生成带访问码的只读客户进展分享页"
                        className={cn(
                          'inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium transition',
                          detail.shareToken
                            ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300'
                            : 'border-border text-muted-foreground hover:bg-accent hover:text-foreground',
                        )}
                      >
                        <Share2 className="size-3.5" />
                        {detail.shareToken ? '已分享' : '分享客户'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setReportModalOpen(true)}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-border px-2.5 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
                      >
                        <FileText className="size-3.5 text-primary" />
                        进展报告
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setChatScope({
                            id: detail.id,
                            label: `${detail.code} · ${detail.name}`,
                            targetId: detail.targetIds[0] ?? null,
                            kind: 'project',
                          })
                          setChatOpen(true)
                        }}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground shadow-xs hover:opacity-90"
                      >
                        <Sparkles className="size-3.5" />
                        问本项目
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteProject(detail.id)}
                        disabled={!canDeleteProject(role)}
                        title={canDeleteProject(role) ? '删除项目' : '仅管理员角色可删除项目'}
                        className="inline-flex size-8 items-center justify-center rounded-lg border border-border text-muted-foreground hover:bg-rose-500/10 hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => { setSelectedId(null); setDetail(null) }}
                        title="收起详情"
                        className="inline-flex size-8 items-center justify-center rounded-lg border border-border text-muted-foreground hover:bg-accent"
                      >
                        <X className="size-4" />
                      </button>
                    </div>
                  </div>

                  {/* Genius LIMS 单行绑定与一键增量刷新（精简顶部，完整实况收拢至下方「Genius 实况」Tab） */}
                  <GeniusBindingBar
                    projectId={detail.id}
                    geniusServiceId={detail.geniusServiceId}
                    geniusCode={detail.geniusCode}
                    geniusLastSyncedAt={detail.geniusLastSyncedAt}
                    onProjectUpdated={(proj, msgText) => {
                      const pd = proj as ProjectDetail
                      setDetail(pd)
                      setNotice(msgText)
                      void loadProjects()
                    }}
                    onNeedConfig={() => setGeniusModalOpen(true)}
                  />

                  {/* 生命周期阶段流转 + 进度条 */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>项目阶段流转（自动记日志并同步知识库）</span>
                      <span className="font-mono font-medium text-foreground">
                        进度 {STAGE_MAP[detail.stage]?.progress ?? 0}%
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-[#5e6ad2] to-[#2d8f8f] transition-all duration-300"
                        style={{ width: `${STAGE_MAP[detail.stage]?.progress ?? 0}%` }}
                      />
                    </div>
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {PROJECT_STAGES.map(s => (
                        <button
                          key={s.key}
                          type="button"
                          onClick={() => void handleStageChange(detail.id, s.key)}
                          className={cn(
                            'rounded-md border px-2 py-1 text-[11px] font-medium transition',
                            detail.stage === s.key
                              ? 'border-primary bg-primary text-primary-foreground shadow-xs'
                              : 'border-border bg-muted/30 text-muted-foreground hover:border-primary/40 hover:text-foreground',
                          )}
                        >
                          {s.short}
                        </button>
                      ))}
                    </div>
                  </div>

                  {detail.summary && (
                    <div className="rounded-lg border border-border/70 bg-muted/20 px-3 py-2 text-xs leading-relaxed text-muted-foreground whitespace-pre-wrap">
                      {detail.summary}
                    </div>
                  )}

                  {/* 核心业务子标签（Genius 实况独立分层，消除噪音） */}
                  <div className="flex flex-wrap items-center gap-1 border-b border-border pb-2">
                    {([
                      ['genius', `Genius 实况 (${detail.geniusMeta?.services?.length ?? (detail.geniusServiceId ? 1 : 0)})`, CloudDownload],
                      ['constructs', `靶点与构建体 (${detail.constructs.length})`, Dna],
                      ['milestones', `实验进展 (${detail.milestones.filter(m => showGeniusMilestones || !m.title.startsWith('[Genius]')).length})`, FlaskConical],
                      ['deliverables', `交付物与目录 (${detail.deliverables.length})`, FileCheck2],
                      ['timeline', `评估复盘与相似项目 (${detail.linkedJobs.length})`, ClipboardList],
                    ] as const).map(([k, lbl, Icon]) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setDetailTab(k)}
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition',
                          detailTab === k ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-accent',
                        )}
                      >
                        <Icon className="size-3.5" />
                        {lbl}
                      </button>
                    ))}
                  </div>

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
                            setDetail(res.project as ProjectDetail)
                            setNotice('已刷新 Genius 最新结构化实况（样品表 / 节点 / 报告）')
                            void loadProjects()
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
                            setDetail(res.project as ProjectDetail)
                            setNotice(`已单独刷新服务单 ${svc.code}`)
                            void loadProjects()
                          }
                        } finally {
                          setRefreshingServiceId(null)
                        }
                      }}
                    />
                  )}

                  {/* ================= 子标签 1：构建体矩阵 ================= */}
                  {detailTab === 'constructs' && (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <p className="text-[11px] text-muted-foreground">
                          集中追踪每个截短/突变构建体的载体、标签、表达量与淘汰原因，自动入库知识库供后续参考。
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            if (cFormOpen) { setCFormOpen(false); resetConstructForm() }
                            else { resetConstructForm(); setCFormOpen(true) }
                          }}
                          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground hover:opacity-90"
                        >
                          <Plus className="size-3.5" />
                          {cFormOpen ? '收起表单' : '新增构建体'}
                        </button>
                      </div>

                      {cFormOpen && (
                        <form onSubmit={handleSaveConstruct} className="space-y-2 rounded-xl border border-primary/25 bg-muted/20 p-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-semibold">
                              {editingConstructId ? '编辑构建体' : '新增构建体设计'}
                            </span>
                            <div className="flex flex-wrap items-center gap-1 text-[10.5px]">
                              <span className="text-muted-foreground">常用体系：</span>
                              {[
                                { lbl: 'HEK293F · BacMam', vec: 'pEG BacMam', tag: 'C-TwinStrep-GFP', host: 'HEK293F' },
                                { lbl: 'Sf9 · Bac-to-Bac', vec: 'pFastBac1', tag: 'N-His8-FLAG', host: 'Sf9' },
                                { lbl: 'E. coli · SUMO', vec: 'pET28a-SUMO', tag: 'N-His6-SUMO', host: 'E. coli BL21(DE3)' },
                              ].map(pr => (
                                <button
                                  key={pr.lbl}
                                  type="button"
                                  onClick={() => { setCVector(pr.vec); setCTag(pr.tag); setCHost(pr.host) }}
                                  className="rounded border border-border bg-background px-1.5 py-0.5 text-muted-foreground hover:border-primary/40 hover:text-primary"
                                >
                                  {pr.lbl}
                                </button>
                              ))}
                            </div>
                          </div>
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                            <input value={cName} onChange={e => setCName(e.target.value)} required placeholder="构建体编号/名称（如 FL-WT / ΔN30）*" className="h-8 rounded-md border border-border bg-background px-2 text-xs sm:col-span-2" />
                            <input value={cTargetId} onChange={e => setCTargetId(e.target.value)} placeholder="UniProt ID（选填）" className="h-8 rounded-md border border-border bg-background px-2 font-mono text-xs" />
                            <select value={cStatus} onChange={e => setCStatus(e.target.value)} className="h-8 rounded-md border border-border bg-background px-2 text-xs">
                              {CONSTRUCT_STATUSES.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
                            </select>
                          </div>
                          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                            <input value={cRange} onChange={e => setCRange(e.target.value)} placeholder="残基区间（如 25-680 aa）" className="h-7 rounded-md border border-border bg-background px-2 text-[11px]" />
                            <input value={cMutation} onChange={e => setCMutation(e.target.value)} placeholder="突变/截短（如 D166N / ΔLoop）" className="h-7 rounded-md border border-border bg-background px-2 text-[11px]" />
                            <input value={cVector} onChange={e => setCVector(e.target.value)} placeholder="载体（如 pEG BacMam / pET28a）" className="h-7 rounded-md border border-border bg-background px-2 text-[11px]" />
                            <input value={cTag} onChange={e => setCTag(e.target.value)} placeholder="纯化标签（如 C-TwinStrep-GFP）" className="h-7 rounded-md border border-border bg-background px-2 text-[11px]" />
                            <input value={cHost} onChange={e => setCHost(e.target.value)} placeholder="表达宿主（如 HEK293F / Sf9）" className="h-7 rounded-md border border-border bg-background px-2 text-[11px]" />
                            <input value={cExpr} onChange={e => setCExpr(e.target.value)} placeholder="表达量/产率（如 1.8 mg/L）" className="h-7 rounded-md border border-border bg-background px-2 text-[11px]" />
                          </div>
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                            <input value={cSol} onChange={e => setCSol(e.target.value)} placeholder="可溶性/单分散性（如 FSEC 单峰）" className="h-7 rounded-md border border-border bg-background px-2 text-[11px]" />
                            <input value={cNotes} onChange={e => setCNotes(e.target.value)} placeholder="结论 / 优选或淘汰原因说明" className="h-7 rounded-md border border-border bg-background px-2 text-[11px] sm:col-span-2" />
                          </div>
                          <div className="flex justify-end gap-2">
                            <button type="button" onClick={() => { setCFormOpen(false); resetConstructForm() }} className="h-7 rounded-md border border-border px-2.5 text-xs text-muted-foreground hover:bg-accent">
                              取消
                            </button>
                            <button type="submit" disabled={submitting} className="inline-flex h-7 items-center gap-1 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50">
                              {editingConstructId ? '保存修改' : '保存并同步知识库'}
                            </button>
                          </div>
                        </form>
                      )}

                      {detail.constructs.length === 0 ? (
                        <div className="rounded-lg border border-dashed border-border py-8 text-center text-xs text-muted-foreground">
                          暂无构建体设计记录，点击右上角「新增构建体」开始追踪克隆与筛选矩阵。
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {detail.constructs.map(c => (
                            <div key={c.id} className="rounded-lg border border-border bg-background p-3 text-xs">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-semibold">{c.name}</span>
                                {c.targetId && (
                                  <span className="rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[10px] text-primary">{c.targetId}</span>
                                )}
                                {c.range && <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10.5px]">{c.range}</span>}
                                {c.mutation && <span className="rounded bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10.5px] text-amber-700 dark:text-amber-300">{c.mutation}</span>}
                                <div className="ml-auto flex items-center gap-1.5">
                                  <select
                                    value={c.status}
                                    onChange={e => void handleConstructStatus(c.id, e.target.value)}
                                    className={cn('h-6 rounded border px-1.5 text-[10.5px] font-medium outline-none', CONSTRUCT_CLS[c.status] ?? 'border-border bg-background')}
                                  >
                                    {CONSTRUCT_STATUSES.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
                                  </select>
                                  <button type="button" onClick={() => startEditConstruct(c)} title="编辑构建体" className="inline-flex size-6 items-center justify-center rounded border border-border text-muted-foreground hover:bg-accent hover:text-foreground">
                                    <Pencil className="size-3" />
                                  </button>
                                  <button type="button" onClick={() => void handleDeleteConstruct(c.id)} title="删除构建体" className="inline-flex size-6 items-center justify-center rounded border border-border text-muted-foreground hover:bg-rose-500/10 hover:text-rose-600">
                                    <Trash2 className="size-3" />
                                  </button>
                                </div>
                              </div>
                              <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11px] text-muted-foreground">
                                {c.vector && <span className="rounded bg-muted/60 px-1.5 py-0.5">载体: {c.vector}</span>}
                                {c.tag && <span className="rounded bg-muted/60 px-1.5 py-0.5">标签: {c.tag}</span>}
                                {c.host && <span className="rounded bg-muted/60 px-1.5 py-0.5">宿主: {c.host}</span>}
                                {c.expressionLevel && <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-emerald-700 dark:text-emerald-300">表达: {c.expressionLevel}</span>}
                                {c.solubility && <span className="rounded bg-cyan-500/10 px-1.5 py-0.5 text-cyan-700 dark:text-cyan-300">可溶性: {c.solubility}</span>}
                              </div>
                              {c.sequence && (
                                <div className="mt-2 rounded-md border border-border/80 bg-muted/25 px-2.5 py-2">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="font-mono text-[10.5px] text-muted-foreground">
                                      氨基酸序列：<strong className="text-foreground">{c.sequence.length} aa</strong>
                                      {!expandedSeqIds[c.id] && (
                                        <span className="ml-2 text-foreground/75">
                                          {c.sequence.slice(0, 40)}{c.sequence.length > 40 ? '…' : ''}
                                        </span>
                                      )}
                                    </span>
                                    <div className="flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() => setExpandedSeqIds(prev => ({ ...prev, [c.id]: !prev[c.id] }))}
                                        className="inline-flex h-6 items-center gap-1 rounded border border-border bg-background px-2 text-[10.5px] font-medium text-foreground hover:bg-accent"
                                      >
                                        {expandedSeqIds[c.id] ? '收起序列' : '展开完整序列'}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          void navigator.clipboard.writeText(c.sequence || '').catch(() => undefined)
                                          setNotice(`已复制 ${c.name} 完整序列（${c.sequence?.length ?? 0} aa）`)
                                        }}
                                        className="inline-flex h-6 items-center gap-1 rounded border border-primary/35 bg-primary/8 px-2 text-[10.5px] font-medium text-primary hover:bg-primary/15"
                                      >
                                        <Copy className="size-2.5" />
                                        复制完整序列
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const fasta = `>${c.name}${c.targetId ? `|${c.targetId}` : ''}\n${(c.sequence || '').replace(/(.{60})/g, '$1\n').trim()}`
                                          void navigator.clipboard.writeText(fasta).catch(() => undefined)
                                          setNotice(`已复制 ${c.name} FASTA 格式序列`)
                                        }}
                                        className="inline-flex h-6 items-center gap-1 rounded border border-border bg-background px-2 text-[10.5px] text-muted-foreground hover:bg-accent hover:text-foreground"
                                      >
                                        FASTA
                                      </button>
                                    </div>
                                  </div>
                                  {expandedSeqIds[c.id] && (
                                    <pre className="mt-2 max-h-48 overflow-y-auto whitespace-pre-wrap break-all rounded border border-border/60 bg-background p-2 font-mono text-[10.5px] leading-relaxed text-foreground select-all">
                                      {c.sequence}
                                    </pre>
                                  )}
                                </div>
                              )}
                              {c.notes && <p className="mt-1.5 text-[11.5px] text-foreground/80">{c.notes}</p>}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* ================= 子标签 2：实验进展与避坑复盘 ================= */}
                  {detailTab === 'milestones' && (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1">
                          <span className="text-[11px] text-muted-foreground">SOP 快捷模板：</span>
                          {MILESTONE_TEMPLATES.map(tpl => (
                            <button
                              key={tpl.label}
                              type="button"
                              onClick={() => applyMilestoneTemplate(tpl)}
                              className="rounded-md border border-border bg-muted/40 px-2 py-0.5 text-[10.5px] font-medium text-muted-foreground transition hover:border-primary/40 hover:text-primary"
                            >
                              + {tpl.label}
                            </button>
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            if (mFormOpen) { setMFormOpen(false); resetMilestoneForm() }
                            else { resetMilestoneForm(); setMFormOpen(true) }
                          }}
                          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground hover:opacity-90"
                        >
                          <Plus className="size-3.5" />
                          {mFormOpen ? '收起表单' : '记录实验'}
                        </button>
                      </div>

                      {mFormOpen && (
                        <form onSubmit={handleSaveMilestone} className="space-y-2.5 rounded-xl border border-primary/25 bg-muted/20 p-3">
                          <div className="text-xs font-semibold">
                            {editingMilestoneId ? '编辑实验节点' : '记录新实验节点（自动沉淀至知识库）'}
                          </div>
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                            <select value={mStage} onChange={e => setMStage(e.target.value)} className="h-8 rounded-md border border-border bg-background px-2 text-xs">
                              {PROJECT_STAGES.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
                            </select>
                            <input value={mTitle} onChange={e => setMTitle(e.target.value)} required placeholder="节点标题（如 HEK293F 表达 + DDM 纯化）*" className="h-8 rounded-md border border-border bg-background px-2 text-xs sm:col-span-2" />
                            <select value={mStatus} onChange={e => setMStatus(e.target.value)} className="h-8 rounded-md border border-border bg-background px-2 text-xs">
                              {MILESTONE_STATUSES.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
                            </select>
                          </div>
                          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                            <input value={mConstruct} onChange={e => setMConstruct(e.target.value)} placeholder="构建区间（如 1-360 aa）" className="h-7 rounded-md border border-border bg-background px-2 text-[11px]" />
                            <input value={mHost} onChange={e => setMHost(e.target.value)} placeholder="表达宿主（如 Sf9 / HEK293F）" className="h-7 rounded-md border border-border bg-background px-2 text-[11px]" />
                            <input value={mDetergent} onChange={e => setMDetergent(e.target.value)} placeholder="去垢剂（如 0.01% GDN）" className="h-7 rounded-md border border-border bg-background px-2 text-[11px]" />
                            <input value={mBuffer} onChange={e => setMBuffer(e.target.value)} placeholder="缓冲液（如 20mM HEPES pH7.5）" className="h-7 rounded-md border border-border bg-background px-2 text-[11px]" />
                            <input value={mYield} onChange={e => setMYield(e.target.value)} placeholder="产率/纯度（如 1.2 mg/L）" className="h-7 rounded-md border border-border bg-background px-2 text-[11px]" />
                            <input value={mRes} onChange={e => setMRes(e.target.value)} placeholder="分辨率 Å（如 2.8）" className="h-7 rounded-md border border-border bg-background px-2 text-[11px]" />
                          </div>
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <textarea value={mNotes} onChange={e => setMNotes(e.target.value)} rows={2} placeholder="实验过程记录（SEC 峰形、2D 分类、制样冰层等）" className="rounded-md border border-border bg-background p-2 text-xs" />
                            <textarea value={mLessons} onChange={e => setMLessons(e.target.value)} rows={2} placeholder="复盘 / 避坑经验（如易聚集原因、换去垢剂后改善…）" className="rounded-md border border-border bg-background p-2 text-xs" />
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <input value={mOwner} onChange={e => setMOwner(e.target.value)} placeholder="执行人（选填）" className="h-7 w-40 rounded-md border border-border bg-background px-2 text-[11px]" />
                            <div className="flex gap-2">
                              <button type="button" onClick={() => { setMFormOpen(false); resetMilestoneForm() }} className="h-7 rounded-md border border-border px-2.5 text-xs text-muted-foreground hover:bg-accent">
                                取消
                              </button>
                              <button type="submit" disabled={submitting} className="inline-flex h-7 items-center gap-1 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50">
                                {editingMilestoneId ? '保存修改' : '保存并同步知识库'}
                              </button>
                            </div>
                          </div>
                        </form>
                      )}

                      {detail.milestones.some(m => m.title.startsWith('[Genius]')) && (
                        <div className="flex items-center justify-between rounded-lg border border-border/70 bg-muted/20 px-3 py-1.5 text-[11px] text-muted-foreground">
                          <span>
                            {showGeniusMilestones
                              ? `当前显示全部实验记录（含 ${detail.milestones.filter(m => m.title.startsWith('[Genius]')).length} 条 Genius 自动同步记录）`
                              : `已自动隐藏 ${detail.milestones.filter(m => m.title.startsWith('[Genius]')).length} 条 Genius 系统流水（可在「Genius 实况」标签查看）`}
                          </span>
                          <button
                            type="button"
                            onClick={() => setShowGeniusMilestones(v => !v)}
                            className="text-primary hover:underline"
                          >
                            {showGeniusMilestones ? '隐藏 Genius 流水' : '显示 Genius 流水'}
                          </button>
                        </div>
                      )}

                      <div className="space-y-2">
                        {detail.milestones
                          .filter(m => showGeniusMilestones || !m.title.startsWith('[Genius]'))
                          .map(m => (
                          <div key={m.id} className="rounded-lg border border-border bg-background p-3 text-xs">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="rounded bg-muted px-1.5 py-0.5 text-[10.5px] font-medium">
                                {STAGE_MAP[m.stage]?.label ?? m.stage}
                              </span>
                              <span className="font-semibold">{m.title}</span>
                              <div className="ml-auto flex items-center gap-1.5">
                                <span className="font-mono text-[10.5px] text-muted-foreground">
                                  {m.recordedAt || ''} {m.owner ? `· ${m.owner}` : ''}
                                </span>
                                <select
                                  value={m.status}
                                  onChange={e => void handleMilestoneStatus(m.id, e.target.value)}
                                  className={cn('h-6 rounded border px-1.5 text-[10px] font-medium outline-none', MSTATUS_CLS[m.status] ?? 'border-border bg-background')}
                                >
                                  {MILESTONE_STATUSES.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
                                </select>
                                <button type="button" onClick={() => startEditMilestone(m)} title="编辑实验节点" className="inline-flex size-6 items-center justify-center rounded border border-border text-muted-foreground hover:bg-accent hover:text-foreground">
                                  <Pencil className="size-3" />
                                </button>
                                <button type="button" onClick={() => void handleDeleteMilestone(m.id)} title="删除实验节点" className="inline-flex size-6 items-center justify-center rounded border border-border text-muted-foreground hover:bg-rose-500/10 hover:text-rose-600">
                                  <Trash2 className="size-3" />
                                </button>
                              </div>
                            </div>
                            {Object.values(m.params ?? {}).some(Boolean) && (
                              <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11px] text-muted-foreground">
                                {m.params.constructRange && <span className="rounded bg-muted/60 px-1.5 py-0.5">构建: {m.params.constructRange}</span>}
                                {m.params.host && <span className="rounded bg-muted/60 px-1.5 py-0.5">宿主: {m.params.host}</span>}
                                {m.params.detergent && <span className="rounded bg-muted/60 px-1.5 py-0.5">去垢剂: {m.params.detergent}</span>}
                                {m.params.buffer && <span className="rounded bg-muted/60 px-1.5 py-0.5">缓冲液: {m.params.buffer}</span>}
                                {m.params.yieldMgPerL && <span className="rounded bg-muted/60 px-1.5 py-0.5">产率: {m.params.yieldMgPerL}</span>}
                                {m.params.resolutionA && <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 font-mono text-emerald-700 dark:text-emerald-300">{m.params.resolutionA} Å</span>}
                              </div>
                            )}
                            {m.notes && <p className="mt-1.5 whitespace-pre-wrap leading-relaxed text-foreground/85">{m.notes}</p>}
                            {m.lessonsLearned && (
                              <div className="mt-1.5 rounded bg-amber-500/[0.08] px-2.5 py-1.5 text-[11.5px] text-amber-800 dark:text-amber-300">
                                <b>复盘/避坑：</b>{m.lessonsLearned}
                              </div>
                            )}
                          </div>
                        ))}
                        {detail.milestones.length === 0 && (
                          <div className="rounded-lg border border-dashed border-border py-8 text-center text-xs text-muted-foreground">
                            暂无实验节点记录，点击上方 SOP 快捷模板或「记录实验」开始记录。
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* ================= 子标签 3：交付物与真实附件 ================= */}
                  {detailTab === 'deliverables' && (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <p className="text-[11px] text-muted-foreground">
                          支持直接上传质检 PDF/胶图/SEC/PPT/PDB/CIF/ZIP 附件（最大 30 MB），或填写网盘与路径链接。
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            if (dFormOpen) { setDFormOpen(false); resetDeliverableForm() }
                            else { resetDeliverableForm(); setDFormOpen(true) }
                          }}
                          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground hover:opacity-90"
                        >
                          <Plus className="size-3.5" />
                          {dFormOpen ? '收起表单' : '新增交付物'}
                        </button>
                      </div>

                      {dFormOpen && (
                        <form onSubmit={handleSaveDeliverable} className="space-y-2 rounded-xl border border-primary/25 bg-muted/20 p-3">
                          <div className="text-xs font-semibold">
                            {editingDeliverableId ? '编辑交付物' : '新增项目交付物'}
                          </div>
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                            <select value={dKind} onChange={e => setDKind(e.target.value)} className="h-8 rounded-md border border-border bg-background px-2 text-xs">
                              {DELIVERABLE_KINDS.map(k => <option key={k.key} value={k.key}>{k.label}</option>)}
                            </select>
                            <input value={dTitle} onChange={e => setDTitle(e.target.value)} required placeholder="交付物名称*" className="h-8 rounded-md border border-border bg-background px-2 text-xs sm:col-span-2" />
                            <select value={dStatus} onChange={e => setDStatus(e.target.value)} className="h-8 rounded-md border border-border bg-background px-2 text-xs">
                              {DELIVERABLE_STATUSES.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
                            </select>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                            <span className="text-muted-foreground">文件来源：</span>
                            {([
                              ['upload', '上传附件'],
                              ['local_dir', '绑定本地文件夹'],
                              ['link', '外部链接 / 路径'],
                            ] as const).map(([mKey, mLbl]) => (
                              <button
                                key={mKey}
                                type="button"
                                onClick={() => { setDSourceMode(mKey); setDirVerifyMsg(null) }}
                                className={cn(
                                  'rounded border px-2 py-0.5 font-medium transition',
                                  dSourceMode === mKey
                                    ? 'border-primary bg-primary/10 text-primary'
                                    : 'border-border bg-background text-muted-foreground hover:text-foreground',
                                )}
                              >
                                {mLbl}
                              </button>
                            ))}
                          </div>
                          {dSourceMode === 'local_dir' ? (
                            <div className="space-y-1.5">
                              <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                                <input value={dVersion} onChange={e => setDVersion(e.target.value)} placeholder="版本（如 v1.0）" className="h-7 rounded-md border border-border bg-background px-2 text-[11px]" />
                                <input
                                  value={dLocalDirInput}
                                  onChange={e => {
                                    setDLocalDirInput(e.target.value)
                                    setDFileRef(e.target.value.trim() ? `local-dir://${e.target.value.trim()}` : '')
                                  }}
                                  placeholder="输入服务器/本机绝对目录，如 /data/cryoem/PRJ-001 或 D:\Data\EGFR"
                                  className="h-7 rounded-md border border-border bg-background px-2 font-mono text-[11px] sm:col-span-2"
                                />
                                <button
                                  type="button"
                                  disabled={verifyingDir || !dLocalDirInput.trim()}
                                  onClick={() => void handleVerifyLocalDir()}
                                  className="inline-flex h-7 w-full items-center justify-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 text-[11px] font-medium text-amber-700 hover:bg-amber-500/20 disabled:opacity-50 dark:text-amber-300"
                                >
                                  {verifyingDir ? <LoaderCircle className="size-3 animate-spin" /> : <FolderOpen className="size-3" />}
                                  {verifyingDir ? '校验中…' : '校验文件夹'}
                                </button>
                              </div>
                              {dirVerifyMsg && (
                                <div className={cn(
                                  'text-[11px]',
                                  dirVerifyMsg.startsWith('路径有效') ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400',
                                )}>
                                  {dirVerifyMsg}
                                </div>
                              )}
                            </div>
                          ) : (
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                              <input value={dVersion} onChange={e => setDVersion(e.target.value)} placeholder="版本（如 v1.0）" className="h-7 rounded-md border border-border bg-background px-2 text-[11px]" />
                              <input value={dFileRef} onChange={e => setDFileRef(e.target.value)} placeholder={dSourceMode === 'upload' ? '点击右侧上传文件（最大 30 MB）' : '填写网盘链接、NAS 路径或 PDB 链接'} className="h-7 rounded-md border border-border bg-background px-2 text-[11px] sm:col-span-2" />
                              {dSourceMode === 'upload' ? (
                                <div>
                                  <input
                                    ref={fileInputRef}
                                    type="file"
                                    className="hidden"
                                    onChange={e => {
                                      const f = e.target.files?.[0]
                                      if (f) void handleUploadFile(f)
                                    }}
                                  />
                                  <button
                                    type="button"
                                    disabled={uploadingFile}
                                    onClick={() => fileInputRef.current?.click()}
                                    className="inline-flex h-7 w-full items-center justify-center gap-1 rounded-md border border-primary/40 bg-primary/5 px-2 text-[11px] font-medium text-primary hover:bg-primary/15 disabled:opacity-50"
                                  >
                                    {uploadingFile ? <LoaderCircle className="size-3 animate-spin" /> : <Upload className="size-3" />}
                                    {uploadingFile ? '上传中…' : '上传附件'}
                                  </button>
                                </div>
                              ) : (
                                <div className="flex items-center text-[10.5px] text-muted-foreground">支持 https:// 或内部路径</div>
                              )}
                            </div>
                          )}
                          <div className="flex items-center gap-2">
                            <input value={dNotes} onChange={e => setDNotes(e.target.value)} placeholder="交付与验收说明（选填）" className="h-7 flex-1 rounded-md border border-border bg-background px-2 text-[11px]" />
                            <button type="button" onClick={() => { setDFormOpen(false); resetDeliverableForm() }} className="h-7 rounded-md border border-border px-2.5 text-xs text-muted-foreground hover:bg-accent">
                              取消
                            </button>
                            <button type="submit" disabled={submitting} className="inline-flex h-7 items-center gap-1 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50">
                              {editingDeliverableId ? '保存修改' : '添加交付物'}
                            </button>
                          </div>
                        </form>
                      )}

                      <div className="space-y-2">
                        {detail.deliverables.map(d => {
                          const isLocalDir = Boolean(d.fileRef?.startsWith('local-dir://'))
                          const localDirPath = isLocalDir ? d.fileRef!.slice('local-dir://'.length) : ''
                          const dirExpanded = Boolean(expandedDirIds[d.id])
                          let geniusFileTarget: PreviewFileTarget | null = null
                          if (d.fileRef?.startsWith('/api/genius/file?')) {
                            try {
                              const u = new URL(d.fileRef, 'http://localhost')
                              const fp = u.searchParams.get('path') || ''
                              const fn = u.searchParams.get('name') || fp.split('/').pop() || '附件'
                              if (fp) {
                                geniusFileTarget = {
                                  fileName: fn,
                                  filePath: fp,
                                  fileExtension: fn.split('.').pop()?.toLowerCase(),
                                }
                              }
                            } catch { /* ignore */ }
                          }
                          return (
                            <div key={d.id} className="overflow-hidden rounded-lg border border-border bg-background p-3 text-xs">
                              <div className="flex flex-wrap items-start gap-2">
                                <div className="min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="rounded bg-muted px-1.5 py-0.5 text-[10.5px]">
                                      {DELIVERABLE_KINDS.find(k => k.key === d.kind)?.label ?? d.kind}
                                    </span>
                                    {isLocalDir && (
                                      <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                                        <FolderOpen className="size-2.5" />
                                        本地文件夹
                                      </span>
                                    )}
                                    <span className="font-semibold">{d.title}</span>
                                    {d.version && <span className="font-mono text-[10.5px] text-muted-foreground">{d.version}</span>}
                                    {d.deliveredAt && <span className="font-mono text-[10px] text-muted-foreground">· {d.deliveredAt}</span>}
                                  </div>
                                  {(d.fileRef || d.notes) && (
                                    <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                                      {isLocalDir ? (
                                        <>
                                          <button
                                            type="button"
                                            onClick={() => setExpandedDirIds(prev => ({ ...prev, [d.id]: !prev[d.id] }))}
                                            className="inline-flex items-center gap-1 rounded border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-[10.5px] font-medium text-amber-700 hover:bg-amber-500/20 dark:text-amber-300"
                                          >
                                            <FolderOpen className="size-3" />
                                            {dirExpanded ? '收起文件浏览' : '浏览文件夹内容'}
                                          </button>
                                          <span className="truncate max-w-[260px] font-mono text-[10.5px]" title={localDirPath}>
                                            {localDirPath}
                                          </span>
                                          <button
                                            type="button"
                                            onClick={() => {
                                              void navigator.clipboard.writeText(localDirPath).catch(() => undefined)
                                              setNotice(`已复制本地文件夹路径：${localDirPath}`)
                                            }}
                                            title="复制本地路径"
                                            className="inline-flex items-center gap-0.5 rounded border border-border px-1.5 py-0.5 text-[10px] hover:bg-accent hover:text-foreground"
                                          >
                                            <Copy className="size-2.5" />
                                            复制
                                          </button>
                                        </>
                                      ) : geniusFileTarget ? (
                                        <>
                                          <button
                                            type="button"
                                            onClick={() => setPreviewFile(geniusFileTarget)}
                                            className="inline-flex max-w-full items-center gap-1 rounded-md border border-primary/35 bg-primary/8 px-2 py-0.5 text-[10.5px] font-medium text-primary hover:bg-primary/15"
                                            title={`在线预览 ${geniusFileTarget.fileName}`}
                                          >
                                            <FileText className="size-3 shrink-0" />
                                            <span className="max-w-[280px] truncate">{geniusFileTarget.fileName}</span>
                                            <span className="shrink-0 opacity-75">· 预览</span>
                                          </button>
                                          <a
                                            href={`/api/genius/file?path=${encodeURIComponent(geniusFileTarget.filePath)}&mode=download&name=${encodeURIComponent(geniusFileTarget.fileName)}`}
                                            download={geniusFileTarget.fileName}
                                            className="inline-flex items-center gap-0.5 text-[10.5px] text-muted-foreground hover:text-foreground hover:underline"
                                          >
                                            <Download className="size-3" />
                                            下载
                                          </a>
                                        </>
                                      ) : d.fileRef && isLinkableRef(d.fileRef) ? (
                                        <a
                                          href={d.fileRef}
                                          target={d.fileRef.startsWith('/?') ? '_self' : '_blank'}
                                          rel="noreferrer"
                                          className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                                        >
                                          {d.fileRef.startsWith('/api/projects/') ? <Download className="size-3" /> : <ExternalLink className="size-3" />}
                                          {d.fileRef.startsWith('/api/projects/') ? '预览 / 下载附件' : d.fileRef.startsWith('/?') ? '打开关联评估报告' : '打开外链'}
                                        </a>
                                      ) : d.fileRef ? (
                                        <span className="max-w-full break-all font-mono text-[10.5px]">{d.fileRef}</span>
                                      ) : null}
                                      {d.notes && <span className="break-words">{d.notes}</span>}
                                    </div>
                                  )}
                                </div>
                                <select
                                  value={d.status}
                                  onChange={e => void handleDeliverableStatus(d.id, e.target.value)}
                                  className="h-7 rounded-md border border-border bg-muted/40 px-2 text-[11px] font-medium outline-none"
                                >
                                  {DELIVERABLE_STATUSES.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
                                </select>
                                <button type="button" onClick={() => startEditDeliverable(d)} title="编辑交付物" className="inline-flex size-7 items-center justify-center rounded border border-border text-muted-foreground hover:bg-accent hover:text-foreground">
                                  <Pencil className="size-3" />
                                </button>
                                <button type="button" onClick={() => void handleDeleteDeliverable(d.id)} title="删除交付物" className="inline-flex size-7 items-center justify-center rounded border border-border text-muted-foreground hover:bg-rose-500/10 hover:text-rose-600">
                                  <Trash2 className="size-3" />
                                </button>
                              </div>
                              {isLocalDir && dirExpanded && (
                                <LocalDirBrowser projectId={detail.id} rootPath={localDirPath} />
                              )}
                            </div>
                          )
                        })}
                        {detail.deliverables.length === 0 && (
                          <div className="rounded-lg border border-dashed border-border py-8 text-center text-xs text-muted-foreground">
                            暂无交付物记录
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* ================= 子标签 4：关联评估任务与操作时间线 ================= */}
                  {detailTab === 'timeline' && (
                    <div className="space-y-4">
                      {/* 评估预测 vs Genius 实测进展复盘 + 一键发起靶点评估 */}
                      <EvalVsActualCard
                        projectId={detail.id}
                        targetIds={detail.targetIds}
                        linkedJobs={detail.linkedJobs}
                        constructs={detail.constructs}
                        milestones={detail.milestones}
                        onProjectUpdated={(proj, msgText) => {
                          setDetail(proj as ProjectDetail)
                          setNotice(msgText)
                          void loadProjects()
                        }}
                      />

                      {/* 跨项目经验复用与历史相似项目避坑卡片 */}
                      <SimilarProjectsCard
                        projectId={detail.id}
                        onSelectProject={id => {
                          setSelectedId(id)
                          setSelectedServiceCode(null)
                          void loadDetail(id)
                        }}
                      />

                      {/* 双向关联评估任务 */}
                      <div className="space-y-2.5 rounded-xl border border-border bg-muted/20 p-3">
                        <div className="flex items-center justify-between">
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                            <Link2 className="size-3.5 text-primary" />
                            关联的靶点评估任务（{detail.linkedJobs.length}）
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            value={selectedLinkJobId}
                            onChange={e => setSelectedLinkJobId(e.target.value)}
                            className="h-8 min-w-[220px] flex-1 rounded-md border border-border bg-background px-2 text-xs outline-none"
                          >
                            <option value="">选择历史评估任务关联到本项目…</option>
                            {availableJobs
                              .filter(j => !detail.jobIds.includes(j.id))
                              .map(j => (
                                <option key={j.id} value={j.id}>
                                  {j.uniprotId ? `[${j.uniprotId}] ` : ''}{j.proteinName || j.title} ({j.createdAt.slice(0, 10)})
                                </option>
                              ))}
                          </select>
                          <button
                            type="button"
                            disabled={!selectedLinkJobId}
                            onClick={() => void handleLinkJob()}
                            className="inline-flex h-8 items-center gap-1 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-40"
                          >
                            <Link2 className="size-3.5" />
                            关联任务
                          </button>
                        </div>

                        {detail.linkedJobs.length > 0 ? (
                          <div className="space-y-1.5">
                            {detail.linkedJobs.map(j => (
                              <div key={j.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-background px-3 py-2 text-xs">
                                {j.uniprotId && (
                                  <span className="rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-primary">
                                    {j.uniprotId}
                                  </span>
                                )}
                                <span className="truncate font-medium">{j.title || `评估任务 #${j.id.slice(0, 8)}`}</span>
                                <span className="font-mono text-[10.5px] text-muted-foreground">
                                  {j.createdAt.slice(0, 10)}
                                </span>
                                <div className="ml-auto flex items-center gap-1.5">
                                  <Link
                                    href={`/?jobId=${encodeURIComponent(j.id)}`}
                                    className="inline-flex h-6 items-center gap-1 rounded border border-primary/30 bg-primary/5 px-2 text-[11px] font-medium text-primary hover:bg-primary/15"
                                  >
                                    查看完整报告
                                    <ExternalLink className="size-3" />
                                  </Link>
                                  <button
                                    type="button"
                                    onClick={() => void handleUnlinkJob(j.id)}
                                    title="解除关联"
                                    className="inline-flex size-6 items-center justify-center rounded border border-border text-muted-foreground hover:bg-rose-500/10 hover:text-rose-600"
                                  >
                                    <Unlink className="size-3" />
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="text-[11px] text-muted-foreground">
                            暂未关联评估任务，可在上方下拉框选择历史评估任务进行绑定，绑定后知识库问答将自动引用该任务全部数据。
                          </p>
                        )}
                      </div>

                      {/* 生命周期操作动态 */}
                      <div className="space-y-2">
                        <div className="text-xs font-semibold">项目全生命周期动态</div>
                        {detail.activities.map(a => (
                          <div key={a.id} className="flex items-start gap-2.5 rounded-lg border border-border/70 bg-background px-3 py-2 text-xs">
                            <span className="mt-1 size-1.5 shrink-0 rounded-full bg-primary" />
                            <div className="min-w-0 flex-1">
                              <div>{a.detail}</div>
                              <div className="mt-0.5 font-mono text-[10.5px] text-muted-foreground">
                                {a.createdAt.slice(0, 16).replace('T', ' ')} {a.actor ? `· ${a.actor}` : ''}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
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
