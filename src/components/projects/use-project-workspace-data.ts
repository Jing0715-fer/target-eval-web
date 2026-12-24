'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useBgSync } from '@/components/providers/bg-sync-provider'
import type { ProjectFormValues } from '@/components/projects/project-modals'
import type {
  AvailableJobOption,
  DetailTabKey,
  ProjectDetail,
  ProjectSummary,
} from '@/components/projects/types'
import { computeProjectRisks, type ProjectRiskKind } from '@/lib/projects/risk'
import { canDeleteProject, type ProjectRole } from '@/lib/projects/role'
import { STAGE_MAP } from '@/lib/projects/constants'

const DETAIL_CACHE_FRESH_MS = 30_000
const DETAIL_CACHE_MAX = 40

function defaultTabForProject(p: { stage: string; geniusServiceId?: string | null }): DetailTabKey {
  if (p.stage === 'lead' || p.stage === 'evaluating') return 'timeline'
  return p.geniusServiceId ? 'genius' : 'constructs'
}

function buildOptimisticDetailFromSummary(summary: ProjectSummary): ProjectDetail {
  return {
    ...summary,
    constructs: [],
    milestones: [],
    deliverables: [],
    activities: [],
    linkedJobs: [],
  }
}

function mergeDetailIntoSummary(prev: ProjectSummary, proj: ProjectDetail): ProjectSummary {
  return {
    ...prev,
    code: proj.code,
    name: proj.name,
    clientOrg: proj.clientOrg,
    clientContact: proj.clientContact,
    owner: proj.owner,
    stage: proj.stage,
    priority: proj.priority,
    methodGoal: proj.methodGoal,
    targetIds: proj.targetIds,
    jobIds: proj.jobIds,
    summary: proj.summary,
    startDate: proj.startDate,
    dueDate: proj.dueDate,
    deliveredAt: proj.deliveredAt,
    geniusServiceId: proj.geniusServiceId,
    geniusOrderId: proj.geniusOrderId,
    geniusCode: proj.geniusCode,
    geniusLastSyncedAt: proj.geniusLastSyncedAt,
    leadMeta: proj.leadMeta,
    unreadChanges: proj.unreadChanges ?? 0,
    shareToken: proj.shareToken,
    hasSharePasscode: proj.hasSharePasscode,
    shareExpiresAt: proj.shareExpiresAt,
    updatedAt: proj.updatedAt,
    _count: {
      constructs: proj.constructs.length,
      milestones: proj.milestones.length,
      deliverables: proj.deliverables.length,
      activities: proj.activities.length,
    },
  }
}

export type LifecycleScope = 'all' | 'lead' | 'evaluating' | 'active' | 'delivered'

export const ACTIVE_STAGES = new Set([
  'contracted',
  'construct_design',
  'expression',
  'purification',
  'cryoem_grid',
  'data_collection',
  'structure_solved',
])

export function useProjectWorkspaceData({
  role,
  setRole,
  actorName,
  setActorName,
  setNotice,
  onOpenCreateLead,
}: {
  role: ProjectRole
  setRole: (role: ProjectRole) => void
  actorName: string
  setActorName: (name: string) => void
  setNotice: (msg: string | null) => void
  onOpenCreateLead: () => void
}) {
  const router = useRouter()
  const { projectRevision, isTaskRunning, startSingleOp } = useBgSync()
  const batchRefreshing = isTaskRunning('project_genius_refresh_all')

  const [projects, setProjects] = useState<ProjectSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [lifecycleScope, setLifecycleScope] = useState<LifecycleScope>('all')
  const [riskFilter, setRiskFilter] = useState<'' | 'all' | ProjectRiskKind>('')
  const [staleDaysThreshold, setStaleDaysThreshold] = useState(7)
  const [scheduleEnabled, setScheduleEnabled] = useState(false)
  const [workloadKey, setWorkloadKey] = useState(0)

  const [searchQ, setSearchQ] = useState('')
  const [debouncedSearchQ, setDebouncedSearchQ] = useState('')
  const [stageFilter, setStageFilter] = useState('')
  const [priorityFilter, setPriorityFilter] = useState('')
  const [alertOnly, setAlertOnly] = useState(false)

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<ProjectDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailHydrating, setDetailHydrating] = useState(false)
  const [detailTab, setDetailTab] = useState<DetailTabKey>('genius')
  const [availableJobs, setAvailableJobs] = useState<AvailableJobOption[]>([])

  // 详情 SWR 内存缓存 + 请求中止控制器 + 悬停预取去重
  const detailCacheRef = useRef<Map<string, { detail: ProjectDetail; ts: number }>>(new Map())
  const detailAbortRef = useRef<AbortController | null>(null)
  const prefetchInflightRef = useRef<Map<string, Promise<ProjectDetail | null>>>(new Map())
  const prefetchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const projectsRef = useRef<ProjectSummary[]>([])
  projectsRef.current = projects

  const putDetailCache = useCallback((proj: ProjectDetail) => {
    const cache = detailCacheRef.current
    if (cache.size >= DETAIL_CACHE_MAX && !cache.has(proj.id)) {
      const oldest = cache.keys().next().value
      if (oldest) cache.delete(oldest)
    }
    cache.set(proj.id, { detail: proj, ts: Date.now() })
  }, [])

  const fetchDetailNetwork = useCallback(
    async (id: string, signal?: AbortSignal): Promise<ProjectDetail | null> => {
      const res = await fetch(`/api/projects/${encodeURIComponent(id)}`, { signal })
        .then(r => r.json())
        .catch(() => null)
      if (signal?.aborted) return null
      if (res?.ok && res.project) {
        const proj = res.project as ProjectDetail
        putDetailCache(proj)
        return proj
      }
      return null
    },
    [putDetailCache],
  )

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearchQ(searchQ.trim()), 220)
    return () => clearTimeout(t)
  }, [searchQ])

  const loadProjects = useCallback(async (opts?: AbortSignal | { signal?: AbortSignal; silent?: boolean }) => {
    const signal = opts instanceof AbortSignal ? opts : opts?.signal
    const silent = !(opts instanceof AbortSignal) && Boolean(opts?.silent)
    if (!silent) setLoading(true)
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
      if (!signal?.aborted && !silent) setLoading(false)
    }
  }, [debouncedSearchQ, stageFilter, priorityFilter])

  const prefetchProject = useCallback(
    (id: string) => {
      if (!id) return
      const cached = detailCacheRef.current.get(id)
      if (cached && Date.now() - cached.ts < DETAIL_CACHE_FRESH_MS) return
      if (prefetchInflightRef.current.has(id)) return
      if (prefetchTimerRef.current) clearTimeout(prefetchTimerRef.current)
      prefetchTimerRef.current = setTimeout(() => {
        prefetchTimerRef.current = null
        const latest = detailCacheRef.current.get(id)
        if (latest && Date.now() - latest.ts < DETAIL_CACHE_FRESH_MS) return
        if (prefetchInflightRef.current.has(id)) return
        const p = fetchDetailNetwork(id)
          .catch(() => null)
          .finally(() => {
            prefetchInflightRef.current.delete(id)
          })
        prefetchInflightRef.current.set(id, p)
      }, 65)
    },
    [fetchDetailNetwork],
  )

  const loadDetail = useCallback(
    async (id: string, opts?: { preserveTab?: boolean; forceFresh?: boolean }) => {
      detailAbortRef.current?.abort()
      const ac = new AbortController()
      detailAbortRef.current = ac

      const cached = detailCacheRef.current.get(id)
      const summary = projectsRef.current.find(p => p.id === id)
      const hasCached = Boolean(cached)

      if (cached) {
        setDetail(cached.detail)
        if (!opts?.preserveTab) setDetailTab(defaultTabForProject(cached.detail))
        setDetailLoading(false)
        setDetailHydrating(false)
        setProjects(prev => prev.map(p => (p.id === id && p.unreadChanges ? { ...p, unreadChanges: 0 } : p)))
        // 缓存仍然新鲜且未强制刷新时，无需再次打后端
        if (!opts?.forceFresh && Date.now() - cached.ts < DETAIL_CACHE_FRESH_MS) {
          return
        }
      } else if (summary) {
        // 首次点击尚未缓存的项目：立即用列表已有摘要渲染顶部与阶段栏，消除全屏空白加载态
        setDetail(buildOptimisticDetailFromSummary(summary))
        if (!opts?.preserveTab) setDetailTab(defaultTabForProject(summary))
        setDetailLoading(false)
        setDetailHydrating(true)
      } else {
        setDetailLoading(true)
        setDetailHydrating(false)
      }

      try {
        // 若正在悬停预取同一项目，直接复用在途 Promise 避免重复请求
        const inflight = !opts?.forceFresh ? prefetchInflightRef.current.get(id) : undefined
        const proj = inflight ? await inflight : await fetchDetailNetwork(id, ac.signal)
        if (ac.signal.aborted || !proj) return
        setDetail(proj)
        if (!hasCached && !summary && !opts?.preserveTab) {
          setDetailTab(defaultTabForProject(proj))
        }
        setProjects(prev =>
          prev.map(p => (p.id === id ? mergeDetailIntoSummary(p, { ...proj, unreadChanges: 0 }) : p)),
        )
      } finally {
        if (!ac.signal.aborted) {
          setDetailLoading(false)
          setDetailHydrating(false)
        }
      }
    },
    [fetchDetailNetwork],
  )

  const handleSelectProject = useCallback(
    (id: string) => {
      setSelectedId(id)
      void loadDetail(id)
    },
    [loadDetail],
  )

  const handleDetailUpdated = useCallback(
    (proj: ProjectDetail, msg?: string) => {
      putDetailCache(proj)
      setDetail(proj)
      setProjects(prev => prev.map(p => (p.id === proj.id ? mergeDetailIntoSummary(p, proj) : p)))
      if (msg) setNotice(msg)
      void loadProjects({ silent: true })
    },
    [loadProjects, putDetailCache, setNotice],
  )

  useEffect(() => {
    const ac = new AbortController()
    void loadProjects({ signal: ac.signal, silent: projectsRef.current.length > 0 })
    setWorkloadKey(k => k + 1)
    return () => ac.abort()
  }, [loadProjects])

  useEffect(() => {
    if (projectRevision === 0) return
    detailCacheRef.current.clear()
    void loadProjects({ silent: true })
    if (selectedId) void loadDetail(selectedId, { preserveTab: true, forceFresh: true })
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
  }, [setActorName, setRole])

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
      onOpenCreateLead()
    }
  }, [loadDetail, onOpenCreateLead, router])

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

  const handleBatchRefreshGenius = useCallback(() => {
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
  }, [batchRefreshing, boundGeniusCount, startSingleOp])

  const submitProjectForm = useCallback(
    async (
      values: ProjectFormValues,
      mode: 'create' | 'create_lead' | 'edit' | null,
      onDone: () => void,
    ) => {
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

      if (mode === 'edit' && detail) {
        const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }).then(r => r.json())
        if (res?.ok && res.project) {
          putDetailCache(res.project as ProjectDetail)
          setDetail(res.project)
          setProjects(prev => prev.map(p => (p.id === res.project.id ? mergeDetailIntoSummary(p, res.project as ProjectDetail) : p)))
          onDone()
          setNotice(`已更新「${res.project.code} · ${res.project.name}」并同步知识库`)
          void loadProjects({ silent: true })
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
          putDetailCache(res.project as ProjectDetail)
          onDone()
          setNotice(
            res.project.stage === 'lead'
              ? `已创建意向线索「${res.project.code} · ${res.project.name}」，可随时一键发起靶点评估`
              : `已创建项目「${res.project.code} · ${res.project.name}」并同步知识库`,
          )
          setSelectedId(res.project.id)
          setDetail(res.project)
          void loadProjects({ silent: true })
        } else {
          setNotice(res?.error || '创建失败')
        }
      }
    },
    [detail, loadProjects, putDetailCache, setNotice],
  )

  const handleStageChange = useCallback(
    async (projectId: string, nextStage: string) => {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stage: nextStage }),
      }).then(r => r.json()).catch(() => null)
      if (res?.ok && res.project) {
        putDetailCache(res.project as ProjectDetail)
        setDetail(res.project)
        setProjects(prev => prev.map(p => (p.id === projectId ? mergeDetailIntoSummary(p, res.project as ProjectDetail) : p)))
        setNotice(`项目阶段已流转为「${STAGE_MAP[nextStage]?.label ?? nextStage}」并同步知识库`)
        void loadProjects({ silent: true })
      }
    },
    [loadProjects, putDetailCache, setNotice],
  )

  const handleDeleteProject = useCallback(
    async (projectId: string) => {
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
        detailCacheRef.current.delete(projectId)
        setSelectedId(null)
        setDetail(null)
        setProjects(prev => prev.filter(p => p.id !== projectId))
        setNotice('已删除并同步清理对应知识库切片')
        void loadProjects({ silent: true })
      } else if (res?.error) {
        setNotice(res.error)
      }
    },
    [actorName, loadProjects, role, setNotice],
  )

  return {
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
    handleSelectProject,
    handleDetailUpdated,
    handleBatchRefreshGenius,
    submitProjectForm,
    handleStageChange,
    handleDeleteProject,
  }
}
