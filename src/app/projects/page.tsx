'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
  CheckCircle2,
  ClipboardList,
  Database,
  FileCheck2,
  FlaskConical,
  FolderKanban,
  LayoutGrid,
  List,
  LoaderCircle,
  MessageSquare,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { KbChatDrawer, type KbActiveJobScope } from '@/components/eval/kb-chat-drawer'
import {
  DELIVERABLE_KINDS,
  DELIVERABLE_STATUSES,
  MILESTONE_STATUSES,
  PRIORITY_OPTIONS,
  PROJECT_STAGES,
  STAGE_MAP,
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
  batchReportId: string | null
  summary: string | null
  startDate: string | null
  dueDate: string | null
  deliveredAt: string | null
  updatedAt: string
  _count: { milestones: number; deliverables: number; activities: number }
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

interface ProjectDetail extends ProjectSummary {
  milestones: ProjectMilestoneRow[]
  deliverables: ProjectDeliverableRow[]
  activities: ProjectActivityRow[]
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

const MSTATUS_CLS: Record<string, string> = {
  succeeded: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  failed: 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300',
  blocked: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  in_progress: 'border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-300',
  planned: 'border-border bg-muted/50 text-muted-foreground',
}

export default function ProjectsPage() {
  const [projects, setProjects] = useState<ProjectSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [viewMode, setViewMode] = useState<'kanban' | 'list'>('kanban')
  const [searchQ, setSearchQ] = useState('')
  const [stageFilter, setStageFilter] = useState('')

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<ProjectDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailTab, setDetailTab] = useState<'milestones' | 'deliverables' | 'timeline'>('milestones')

  const [createOpen, setCreateOpen] = useState(false)
  const [newName, setNewName] = useState('')
  const [newClientOrg, setNewClientOrg] = useState('')
  const [newClientContact, setNewClientContact] = useState('')
  const [newOwner, setNewOwner] = useState('')
  const [newMethod, setNewMethod] = useState('Cryo-EM')
  const [newPriority, setNewPriority] = useState('normal')
  const [newTargets, setNewTargets] = useState('')
  const [newDueDate, setNewDueDate] = useState('')
  const [newSummary, setNewSummary] = useState('')
  const [submitting, setSubmitting] = useState(false)

  // 新增实验节点表单
  const [mStage, setMStage] = useState('expression')
  const [mTitle, setMTitle] = useState('')
  const [mStatus, setMStatus] = useState('succeeded')
  const [mOwner, setMOwner] = useState('')
  const [mConstruct, setMConstruct] = useState('')
  const [mHost, setMHost] = useState('')
  const [mDetergent, setMDetergent] = useState('')
  const [mBuffer, setMBuffer] = useState('')
  const [mYield, setMYield] = useState('')
  const [mRes, setMRes] = useState('')
  const [mNotes, setMNotes] = useState('')
  const [mLessons, setMLessons] = useState('')

  // 新增交付物表单
  const [dKind, setDKind] = useState('construct_plan')
  const [dTitle, setDTitle] = useState('')
  const [dVersion, setDVersion] = useState('v1.0')
  const [dStatus, setDStatus] = useState('ready')
  const [dFileRef, setDFileRef] = useState('')
  const [dNotes, setDNotes] = useState('')

  const [notice, setNotice] = useState<string | null>(null)
  const [chatOpen, setChatOpen] = useState(false)
  const [chatScope, setChatScope] = useState<KbActiveJobScope | null>(null)

  const loadProjects = useCallback(async () => {
    setLoading(true)
    try {
      const qs = new URLSearchParams()
      if (searchQ.trim()) qs.set('q', searchQ.trim())
      if (stageFilter) qs.set('stage', stageFilter)
      const res = await fetch(`/api/projects?${qs.toString()}`).then(r => r.json()).catch(() => null)
      if (res?.ok && Array.isArray(res.items)) {
        setProjects(res.items)
      }
    } finally {
      setLoading(false)
    }
  }, [searchQ, stageFilter])

  const loadDetail = useCallback(async (id: string) => {
    setDetailLoading(true)
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(id)}`).then(r => r.json()).catch(() => null)
      if (res?.ok && res.project) {
        setDetail(res.project)
      }
    } finally {
      setDetailLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadProjects()
  }, [loadProjects])

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const pid = new URLSearchParams(window.location.search).get('id')
      if (pid) {
        setSelectedId(pid)
        void loadDetail(pid)
      }
    }
  }, [loadDetail])

  async function handleCreateProject(e: React.FormEvent) {
    e.preventDefault()
    if (!newName.trim() || submitting) return
    setSubmitting(true)
    try {
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newName,
          clientOrg: newClientOrg,
          clientContact: newClientContact,
          owner: newOwner,
          methodGoal: newMethod,
          priority: newPriority,
          targetIds: newTargets.split(/[,，\s]+/).map(s => s.trim()).filter(Boolean),
          dueDate: newDueDate || undefined,
          summary: newSummary,
        }),
      }).then(r => r.json())
      if (res?.ok && res.project) {
        setCreateOpen(false)
        setNewName(''); setNewClientOrg(''); setNewClientContact(''); setNewOwner('')
        setNewTargets(''); setNewDueDate(''); setNewSummary('')
        setNotice(`已创建项目「${res.project.code} · ${res.project.name}」并自动同步至知识库`)
        await loadProjects()
        setSelectedId(res.project.id)
        setDetail(res.project)
      } else {
        setNotice(res?.error || '创建项目失败')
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
      setNotice(`项目阶段已更新为「${STAGE_MAP[nextStage]?.label ?? nextStage}」并同步知识库`)
      void loadProjects()
    }
  }

  async function handleDeleteProject(projectId: string) {
    if (!confirm('确认删除该项目及其全部实验记录与交付清单？')) return
    const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, { method: 'DELETE' }).then(r => r.json()).catch(() => null)
    if (res?.ok) {
      setSelectedId(null)
      setDetail(null)
      setNotice('项目已删除并同步清理对应知识库切片')
      void loadProjects()
    }
  }

  async function handleAddMilestone(e: React.FormEvent) {
    e.preventDefault()
    if (!detail || !mTitle.trim() || submitting) return
    setSubmitting(true)
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}/milestones`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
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
        }),
      }).then(r => r.json())
      if (res?.ok && res.project) {
        setDetail(res.project)
        setMTitle(''); setMConstruct(''); setMHost(''); setMDetergent(''); setMBuffer(''); setMYield(''); setMRes(''); setMNotes(''); setMLessons('')
        setNotice('已记录实验进展与复盘，并自动沉淀到知识库（可供后续靶点问答引用）')
        void loadProjects()
      }
    } finally {
      setSubmitting(false)
    }
  }

  async function handleAddDeliverable(e: React.FormEvent) {
    e.preventDefault()
    if (!detail || !dTitle.trim() || submitting) return
    setSubmitting(true)
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}/deliverables`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: dKind,
          title: dTitle,
          version: dVersion,
          status: dStatus,
          fileRef: dFileRef,
          notes: dNotes,
        }),
      }).then(r => r.json())
      if (res?.ok && res.project) {
        setDetail(res.project)
        setDTitle(''); setDFileRef(''); setDNotes('')
        setNotice('已新增项目交付物并同步至知识库')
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

  const totalMilestones = projects.reduce((s, p) => s + (p._count?.milestones ?? 0), 0)
  const inExecCount = projects.filter(p => !['evaluating', 'delivered', 'paused'].includes(p.stage)).length
  const deliveredCount = projects.filter(p => p.stage === 'delivered').length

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
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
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

      <main className="mx-auto max-w-[1520px] space-y-5 px-4 py-5 sm:px-6">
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
          {[
            { label: '项目总数', value: projects.length, sub: '全生命周期纳管', icon: FolderKanban },
            { label: '执行推进中', value: inExecCount, sub: '立项至解析阶段', icon: FlaskConical },
            { label: '已交付结题', value: deliveredCount, sub: '完成验收交付', icon: CheckCircle2 },
            { label: '沉淀实验节点', value: totalMilestones, sub: '已自动入库知识库', icon: Database },
          ].map(item => (
            <div key={item.label} className="rounded-xl border border-border bg-card p-3.5">
              <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                <span>{item.label}</span>
                <item.icon className="size-3.5 text-primary/75" />
              </div>
              <div className="mt-1 text-2xl font-bold tabular-nums">{item.value}</div>
              <div className="mt-0.5 text-[10.5px] text-muted-foreground/80">{item.sub}</div>
            </div>
          ))}
        </section>

        {/* 工具栏：搜索、阶段筛选、视图切换 */}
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
          <div className="ml-auto inline-flex rounded-lg border border-border bg-muted/40 p-0.5">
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
          </div>
        </div>

        {/* 主体区域：左侧项目列表/看板 + 右侧详情工作台 */}
        <div className={cn('grid gap-4', selectedId ? 'lg:grid-cols-12' : 'grid-cols-1')}>
          <div className={selectedId ? 'lg:col-span-5 xl:col-span-5' : ''}>
            {loading ? (
              <div className="flex items-center justify-center gap-2 py-16 text-xs text-muted-foreground">
                <LoaderCircle className="size-4 animate-spin text-primary" />
                正在加载项目列表…
              </div>
            ) : projects.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2.5 rounded-xl border border-dashed border-border bg-muted/20 py-14 text-center">
                <FolderKanban className="size-8 text-primary/60" />
                <p className="text-sm font-medium">暂无项目记录</p>
                <p className="max-w-md text-xs text-muted-foreground">
                  你可以点击右上角「新建项目」，或在靶点评估历史 / 报告页点击「转为项目」，自动带入客户与靶点信息并打通知识库。
                </p>
              </div>
            ) : viewMode === 'kanban' && !selectedId ? (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
                {KANBAN_GROUPS.map(grp => {
                  const items = projects.filter(p => (grp.stages as readonly string[]).includes(p.stage))
                  return (
                    <div key={grp.key} className={cn('flex flex-col gap-2.5 rounded-xl border p-3', grp.accent)}>
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold">{grp.label}</span>
                        <span className="rounded-full bg-background/80 px-2 py-0.5 font-mono text-[10.5px] text-muted-foreground">
                          {items.length}
                        </span>
                      </div>
                      <div className="flex flex-col gap-2">
                        {items.map(p => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => { setSelectedId(p.id); void loadDetail(p.id) }}
                            className="flex flex-col gap-1.5 rounded-lg border border-border bg-card p-3 text-left transition hover:border-primary/40 hover:shadow-sm"
                          >
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="font-mono text-[10.5px] text-muted-foreground">{p.code}</span>
                              <span className={cn('rounded border px-1.5 py-0.5 text-[10px] font-medium', STAGE_BADGE[p.stage] ?? 'border-border')}>
                                {STAGE_MAP[p.stage]?.label ?? p.stage}
                              </span>
                            </div>
                            <div className="line-clamp-2 text-xs font-semibold text-foreground">{p.name}</div>
                            {(p.clientOrg || p.owner) && (
                              <div className="truncate text-[11px] text-muted-foreground">
                                {[p.clientOrg, p.owner ? `负责: ${p.owner}` : ''].filter(Boolean).join(' · ')}
                              </div>
                            )}
                            <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[10px] text-muted-foreground">
                              {p.targetIds.slice(0, 3).map(tid => (
                                <span key={tid} className="rounded bg-primary/10 px-1.5 py-0.5 font-mono text-primary">
                                  {tid}
                                </span>
                              ))}
                              <span className="ml-auto font-mono">
                                {p._count.milestones} 实验 · {p._count.deliverables} 交付
                              </span>
                            </div>
                          </button>
                        ))}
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
            ) : (
              <div className="overflow-hidden rounded-xl border border-border bg-card">
                <div className="divide-y divide-border/70">
                  {projects.map(p => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => { setSelectedId(p.id); void loadDetail(p.id) }}
                      className={cn(
                        'flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-accent/50',
                        selectedId === p.id && 'bg-primary/[0.06]',
                      )}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[11px] text-muted-foreground">{p.code}</span>
                          <span className="truncate text-xs font-semibold">{p.name}</span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                          {p.clientOrg && <span>{p.clientOrg}</span>}
                          {p.owner && <span>负责人: {p.owner}</span>}
                          {p.targetIds.length > 0 && <span className="font-mono text-primary">{p.targetIds.slice(0, 3).join(', ')}</span>}
                          <span>· {p._count.milestones} 实验 / {p._count.deliverables} 交付</span>
                        </div>
                      </div>
                      <span className={cn('shrink-0 rounded border px-2 py-0.5 text-[10.5px] font-medium', STAGE_BADGE[p.stage] ?? 'border-border')}>
                        {STAGE_MAP[p.stage]?.label ?? p.stage}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* 右侧项目全生命周期详情工作台 */}
          {selectedId && (
            <div className="rounded-xl border border-border bg-card p-4 lg:col-span-7 xl:col-span-7">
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
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-primary">
                          {detail.code}
                        </span>
                        <span className={cn('rounded border px-1.5 py-0.5 text-[10.5px] font-medium', STAGE_BADGE[detail.stage] ?? 'border-border')}>
                          {STAGE_MAP[detail.stage]?.label ?? detail.stage}
                        </span>
                        {detail.methodGoal && (
                          <span className="rounded border border-border px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground">
                            {detail.methodGoal}
                          </span>
                        )}
                      </div>
                      <h2 className="mt-1.5 text-base font-semibold">{detail.name}</h2>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {[
                          detail.clientOrg ? `客户: ${detail.clientOrg}${detail.clientContact ? ` (${detail.clientContact})` : ''}` : '',
                          detail.owner ? `负责人: ${detail.owner}` : '',
                          detail.startDate ? `立项: ${detail.startDate}` : '',
                          detail.dueDate ? `目标交付: ${detail.dueDate}` : '',
                        ].filter(Boolean).join(' · ') || '未填写客户与周期信息'}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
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
                        问本项目知识库
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteProject(detail.id)}
                        title="删除项目"
                        className="inline-flex size-8 items-center justify-center rounded-lg border border-border text-muted-foreground hover:bg-rose-500/10 hover:text-rose-600"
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

                  {/* 生命周期阶段一键流转条 */}
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-medium text-muted-foreground">点击流转项目阶段（自动记录日志并同步知识库）：</div>
                    <div className="flex flex-wrap gap-1.5">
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

                  {/* 详情子标签 */}
                  <div className="flex items-center gap-1 border-b border-border pb-2">
                    {([
                      ['milestones', `实验进展与复盘 (${detail.milestones.length})`, FlaskConical],
                      ['deliverables', `交付物清单 (${detail.deliverables.length})`, FileCheck2],
                      ['timeline', `时间线与关联 (${detail.activities.length})`, ClipboardList],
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

                  {/* 子标签 1：实验进展与避坑复盘 */}
                  {detailTab === 'milestones' && (
                    <div className="space-y-4">
                      <form onSubmit={handleAddMilestone} className="space-y-2.5 rounded-xl border border-border bg-muted/20 p-3">
                        <div className="text-xs font-semibold">记录新实验节点（自动沉淀至知识库）</div>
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
                        <div className="flex items-center justify-between">
                          <input value={mOwner} onChange={e => setMOwner(e.target.value)} placeholder="执行人（选填）" className="h-7 w-40 rounded-md border border-border bg-background px-2 text-[11px]" />
                          <button type="submit" disabled={submitting} className="inline-flex h-7 items-center gap-1 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50">
                            <Plus className="size-3.5" />
                            保存并同步知识库
                          </button>
                        </div>
                      </form>

                      <div className="space-y-2">
                        {detail.milestones.map(m => (
                          <div key={m.id} className="rounded-lg border border-border bg-background p-3 text-xs">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="rounded bg-muted px-1.5 py-0.5 text-[10.5px] font-medium">
                                {STAGE_MAP[m.stage]?.label ?? m.stage}
                              </span>
                              <span className={cn('rounded border px-1.5 py-0.5 text-[10px] font-medium', MSTATUS_CLS[m.status] ?? 'border-border')}>
                                {MILESTONE_STATUSES.find(s => s.key === m.status)?.label ?? m.status}
                              </span>
                              <span className="font-semibold">{m.title}</span>
                              <span className="ml-auto font-mono text-[10.5px] text-muted-foreground">
                                {m.recordedAt || ''} {m.owner ? `· ${m.owner}` : ''}
                              </span>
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
                            {m.notes && <p className="mt-1.5 leading-relaxed text-foreground/85">{m.notes}</p>}
                            {m.lessonsLearned && (
                              <div className="mt-1.5 rounded bg-amber-500/[0.08] px-2.5 py-1.5 text-[11.5px] text-amber-800 dark:text-amber-300">
                                <b>复盘/避坑：</b>{m.lessonsLearned}
                              </div>
                            )}
                          </div>
                        ))}
                        {detail.milestones.length === 0 && (
                          <div className="py-6 text-center text-xs text-muted-foreground">暂无实验节点记录</div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* 子标签 2：交付物清单 */}
                  {detailTab === 'deliverables' && (
                    <div className="space-y-4">
                      <form onSubmit={handleAddDeliverable} className="space-y-2 rounded-xl border border-border bg-muted/20 p-3">
                        <div className="text-xs font-semibold">新增交付物</div>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                          <select value={dKind} onChange={e => setDKind(e.target.value)} className="h-8 rounded-md border border-border bg-background px-2 text-xs">
                            {DELIVERABLE_KINDS.map(k => <option key={k.key} value={k.key}>{k.label}</option>)}
                          </select>
                          <input value={dTitle} onChange={e => setDTitle(e.target.value)} required placeholder="交付物名称*" className="h-8 rounded-md border border-border bg-background px-2 text-xs sm:col-span-2" />
                          <select value={dStatus} onChange={e => setDStatus(e.target.value)} className="h-8 rounded-md border border-border bg-background px-2 text-xs">
                            {DELIVERABLE_STATUSES.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
                          </select>
                        </div>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                          <input value={dVersion} onChange={e => setDVersion(e.target.value)} placeholder="版本（如 v1.0）" className="h-7 rounded-md border border-border bg-background px-2 text-[11px]" />
                          <input value={dFileRef} onChange={e => setDFileRef(e.target.value)} placeholder="文件存储路径 / 网盘或 PDB 链接" className="h-7 rounded-md border border-border bg-background px-2 text-[11px] sm:col-span-2" />
                        </div>
                        <div className="flex items-center gap-2">
                          <input value={dNotes} onChange={e => setDNotes(e.target.value)} placeholder="交付与验收说明（选填）" className="h-7 flex-1 rounded-md border border-border bg-background px-2 text-[11px]" />
                          <button type="submit" disabled={submitting} className="inline-flex h-7 items-center gap-1 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50">
                            <Plus className="size-3.5" />
                            添加交付物
                          </button>
                        </div>
                      </form>

                      <div className="space-y-2">
                        {detail.deliverables.map(d => (
                          <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 py-2.5 text-xs">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <span className="rounded bg-muted px-1.5 py-0.5 text-[10.5px]">
                                  {DELIVERABLE_KINDS.find(k => k.key === d.kind)?.label ?? d.kind}
                                </span>
                                <span className="font-semibold">{d.title}</span>
                                {d.version && <span className="font-mono text-[10.5px] text-muted-foreground">{d.version}</span>}
                              </div>
                              {(d.fileRef || d.notes) && (
                                <div className="mt-1 truncate text-[11px] text-muted-foreground">
                                  {[d.fileRef, d.notes].filter(Boolean).join(' · ')}
                                </div>
                              )}
                            </div>
                            <select
                              value={d.status}
                              onChange={e => void handleDeliverableStatus(d.id, e.target.value)}
                              className="h-7 rounded-md border border-border bg-background px-2 text-[11px]"
                            >
                              {DELIVERABLE_STATUSES.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
                            </select>
                          </div>
                        ))}
                        {detail.deliverables.length === 0 && (
                          <div className="py-6 text-center text-xs text-muted-foreground">暂无交付物</div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* 子标签 3：时间线与关联靶点 */}
                  {detailTab === 'timeline' && (
                    <div className="space-y-3 text-xs">
                      <div className="flex flex-wrap gap-1.5">
                        <span className="text-muted-foreground">关联靶点：</span>
                        {detail.targetIds.length > 0 ? detail.targetIds.map(tid => (
                          <span key={tid} className="rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[11px] text-primary">{tid}</span>
                        )) : <span className="text-muted-foreground">未绑定</span>}
                      </div>
                      <div className="space-y-2 border-l-2 border-border pl-3">
                        {detail.activities.map(a => (
                          <div key={a.id} className="text-xs">
                            <div className="font-medium text-foreground">{a.detail}</div>
                            <div className="font-mono text-[10.5px] text-muted-foreground">
                              {new Date(a.createdAt).toLocaleString()} {a.actor ? `· ${a.actor}` : ''}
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

      {/* 新建项目弹窗 */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px]">
          <form onSubmit={handleCreateProject} className="w-full max-w-lg space-y-3 rounded-xl border border-border bg-background p-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">新建结构解析项目</h3>
              <button type="button" onClick={() => setCreateOpen(false)} className="text-muted-foreground hover:text-foreground">
                <X className="size-4" />
              </button>
            </div>
            <input value={newName} onChange={e => setNewName(e.target.value)} required placeholder="项目名称（如 TGFB1 冷冻电镜结构解析）*" className="h-9 w-full rounded-lg border border-border bg-background px-3 text-xs" />
            <div className="grid grid-cols-2 gap-2">
              <input value={newClientOrg} onChange={e => setNewClientOrg(e.target.value)} placeholder="客户/合作单位" className="h-8 rounded-lg border border-border bg-background px-2.5 text-xs" />
              <input value={newClientContact} onChange={e => setNewClientContact(e.target.value)} placeholder="客户联系人" className="h-8 rounded-lg border border-border bg-background px-2.5 text-xs" />
              <input value={newOwner} onChange={e => setNewOwner(e.target.value)} placeholder="内部负责人" className="h-8 rounded-lg border border-border bg-background px-2.5 text-xs" />
              <input value={newTargets} onChange={e => setNewTargets(e.target.value)} placeholder="关联 UniProt IDs（逗号分隔）" className="h-8 rounded-lg border border-border bg-background px-2.5 text-xs" />
              <select value={newMethod} onChange={e => setNewMethod(e.target.value)} className="h-8 rounded-lg border border-border bg-background px-2.5 text-xs">
                <option value="Cryo-EM">Cryo-EM</option>
                <option value="X-ray">X-ray</option>
                <option value="NMR">NMR</option>
                <option value="Hybrid">Hybrid</option>
              </select>
              <select value={newPriority} onChange={e => setNewPriority(e.target.value)} className="h-8 rounded-lg border border-border bg-background px-2.5 text-xs">
                {PRIORITY_OPTIONS.map(o => <option key={o.key} value={o.key}>{o.label}</option>)}
              </select>
            </div>
            <div className="flex items-center gap-2 text-xs">
              <span className="text-muted-foreground">目标交付日期：</span>
              <input type="date" value={newDueDate} onChange={e => setNewDueDate(e.target.value)} className="h-8 rounded-lg border border-border bg-background px-2 text-xs" />
            </div>
            <textarea value={newSummary} onChange={e => setNewSummary(e.target.value)} rows={3} placeholder="项目目标、推荐技术策略与背景说明（将同步写入知识库）" className="w-full rounded-lg border border-border bg-background p-2.5 text-xs" />
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setCreateOpen(false)} className="h-8 rounded-lg border border-border px-3 text-xs text-muted-foreground hover:bg-accent">
                取消
              </button>
              <button type="submit" disabled={submitting} className="h-8 rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50">
                {submitting ? '创建中…' : '创建项目'}
              </button>
            </div>
          </form>
        </div>
      )}

      <KbChatDrawer
        open={chatOpen}
        onOpenChange={setChatOpen}
        activeJob={chatScope}
        onClearActiveJob={() => setChatScope(null)}
      />
    </div>
  )
}
