'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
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
  const [detailTab, setDetailTab] = useState<DetailTabKey>('genius')
  const [availableJobs, setAvailableJobs] = useState<AvailableJobOption[]>([])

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
    [loadProjects, setNotice],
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
          setDetail(res.project)
          onDone()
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
          onDone()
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
    },
    [detail, loadProjects, setNotice],
  )

  const handleStageChange = useCallback(
    async (projectId: string, nextStage: string) => {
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
    },
    [loadProjects, setNotice],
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
        setSelectedId(null)
        setDetail(null)
        setNotice('已删除并同步清理对应知识库切片')
        void loadProjects()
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
    handleSelectProject,
    handleDetailUpdated,
    handleBatchRefreshGenius,
    submitProjectForm,
    handleStageChange,
    handleDeleteProject,
  }
}
