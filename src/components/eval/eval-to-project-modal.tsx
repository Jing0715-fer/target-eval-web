'use client'

import { useEffect, useMemo, useState } from 'react'
import { Check, FolderPlus, Link2, LoaderCircle, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { STAGE_MAP } from '@/lib/projects/constants'
import { formatProjectDisplayMeta } from '@/lib/projects/display'
import { cn } from '@/lib/utils'

export interface EvalToProjectTarget {
  fromJobId?: string
  fromJobIds?: string[]
  fromBatchReportId?: string
  sourceLabel?: string
}

interface ExistingProjectOption {
  id: string
  code: string
  name: string
  clientOrg: string | null
  clientContact: string | null
  owner: string | null
  stage: string
  geniusCode?: string | null
  targetIds: string[]
  jobIds: string[]
  batchReportId?: string | null
  sampleNames?: string[]
}

export function EvalToProjectModal({
  target,
  defaultLinkedProjectId = null,
  onClose,
  onSuccess,
}: {
  target: EvalToProjectTarget | null
  defaultLinkedProjectId?: string | null
  onClose: () => void
  onSuccess: (result: {
    mode: 'create' | 'link'
    project: { id: string; code: string; name: string }
    count?: number
    skippedCount?: number
  }) => void
}) {
  const open = Boolean(target)
  const batchJobIds = target?.fromJobIds?.length ? target.fromJobIds : null
  const isBatchLink = Boolean(batchJobIds && batchJobIds.length > 0)
  const [mode, setMode] = useState<'create' | 'link'>('create')
  const [projects, setProjects] = useState<ExistingProjectOption[]>([])
  const [loadingProjects, setLoadingProjects] = useState(false)
  const [search, setSearch] = useState('')
  const [selectedProjectId, setSelectedProjectId] = useState<string>('')

  // 新建项目表单字段
  const [projectName, setProjectName] = useState('')
  const [clientOrg, setClientOrg] = useState('')
  const [owner, setOwner] = useState('')
  const [priority, setPriority] = useState<'normal' | 'high'>('normal')
  const [summary, setSummary] = useState('')

  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!target) return
    setError(null)
    setSearch('')
    setClientOrg('')
    setOwner('')
    setPriority('normal')
    setSummary('')
    setProjectName(target.sourceLabel ? `${target.sourceLabel} 结构解析项目` : '')

    const batchMode = Boolean(target.fromJobIds && target.fromJobIds.length > 0)
    if (batchMode || defaultLinkedProjectId) {
      setMode('link')
      setSelectedProjectId(defaultLinkedProjectId ?? '')
    } else {
      setMode('create')
      setSelectedProjectId('')
    }

    let cancelled = false
    setLoadingProjects(true)
    fetch('/api/projects')
      .then(r => r.json())
      .then((json: { ok?: boolean; items?: ExistingProjectOption[] }) => {
        if (cancelled) return
        if (json?.ok && Array.isArray(json.items)) {
          setProjects(json.items)
          if (!defaultLinkedProjectId && json.items.length > 0) {
            setSelectedProjectId(prev => prev || json.items![0].id)
          }
        }
      })
      .catch(() => {
        // 列表加载失败时仍允许新建项目
      })
      .finally(() => {
        if (!cancelled) setLoadingProjects(false)
      })
    return () => {
      cancelled = true
    }
  }, [target, defaultLinkedProjectId])

  const filteredProjects = useMemo(() => {
    const kw = search.trim().toLowerCase()
    if (!kw) return projects
    return projects.filter(p => {
      const meta = formatProjectDisplayMeta(p, 3)
      const haystack = [
        meta.displayCode,
        p.code,
        meta.displayName,
        p.name,
        p.clientOrg,
        p.clientContact,
        p.owner,
        ...(p.targetIds ?? []),
        ...(p.sampleNames ?? []),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      return haystack.includes(kw)
    })
  }, [projects, search])

  const handleConfirm = async () => {
    if (!target || submitting) return
    setSubmitting(true)
    setError(null)
    try {
      if (mode === 'link' || isBatchLink) {
        if (!selectedProjectId) {
          setError('请先选择要关联的已有项目')
          return
        }
        const payload = isBatchLink
          ? { jobIds: batchJobIds }
          : { jobId: target.fromJobId, batchReportId: target.fromBatchReportId }
        const res = await fetch(`/api/projects/${encodeURIComponent(selectedProjectId)}/links`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })
          .then(r => r.json())
          .catch(() => null)
        if (res?.ok && res.project) {
          onSuccess({
            mode: 'link',
            project: { id: res.project.id, code: res.project.code, name: res.project.name },
            count: typeof res.linkedCount === 'number' ? res.linkedCount : undefined,
            skippedCount: typeof res.skippedCount === 'number' ? res.skippedCount : undefined,
          })
          return
        }
        setError(res?.error || '关联到已有项目失败，请稍后重试')
        return
      }

      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fromJobId: target.fromJobId,
          fromBatchReportId: target.fromBatchReportId,
          name: projectName.trim() || undefined,
          clientOrg: clientOrg.trim() || undefined,
          owner: owner.trim() || undefined,
          priority,
          summary: summary.trim() || undefined,
        }),
      })
        .then(r => r.json())
        .catch(() => null)
      if (res?.ok && res.project) {
        onSuccess({
          mode: 'create',
          project: { id: res.project.id, code: res.project.code, name: res.project.name },
        })
        return
      }
      setError(res?.error || '新建项目失败，请稍后重试')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={v => { if (!v && !submitting) onClose() }}>
      <DialogContent className="relative flex max-h-[85vh] w-full flex-col gap-4 overflow-hidden rounded-xl border-0 bg-white shadow-[0_16px_48px_-12px_rgba(16,24,40,0.18),0_0_0_1px_rgba(16,24,40,0.08)] dark:bg-[#151821] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.07),0_20px_56px_-12px_rgba(0,0,0,0.7),0_0_0_1px_rgba(255,255,255,0.09)] sm:max-w-xl">
        <DialogHeader className="text-left">
          <DialogTitle className="flex items-center gap-2.5 text-base font-semibold text-foreground">
            <span className="flex size-7 items-center justify-center rounded-lg bg-[#3b5bdb]/[0.08] text-[#3b5bdb] ring-1 ring-[#3b5bdb]/15 dark:bg-[#5c7cfa]/15 dark:text-[#91a7ff] dark:ring-[#5c7cfa]/25">
              {mode === 'create' && !isBatchLink ? <FolderPlus className="size-3.5" /> : <Link2 className="size-3.5" />}
            </span>
            {isBatchLink ? '批量关联评估任务到项目' : '评估结果转项目'}
          </DialogTitle>
          <DialogDescription>
            {isBatchLink
              ? `已勾选 ${batchJobIds!.length} 个评估任务，请选择目标项目进行统一挂载，系统将自动合并其靶点 ID 并补齐报告交付物。`
              : target?.sourceLabel
                ? `来源评估：${target.sourceLabel}。可选择新建独立项目，或直接挂载关联到已有项目档案。`
                : '选择新建独立项目，或直接挂载关联到已有项目档案。'}
          </DialogDescription>
        </DialogHeader>

        {/* 模式切换（批量关联时直接进入已有项目选择） */}
        {!isBatchLink && (
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#f2f3f6] p-1 ring-1 ring-black/[0.05] dark:bg-[#0d0f15] dark:ring-white/[0.06]">
            <button
              type="button"
              onClick={() => { setMode('create'); setError(null) }}
              className={cn(
                'inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition',
                mode === 'create'
                  ? 'bg-white font-semibold text-foreground shadow-[0_1px_2px_rgba(16,24,40,0.08),0_0_0_1px_rgba(16,24,40,0.06)] dark:bg-[#1a1e29] dark:text-[#f4f5f7] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_1px_2px_rgba(0,0,0,0.4)]'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <FolderPlus className="size-3.5" />
              新建项目
            </button>
            <button
              type="button"
              onClick={() => { setMode('link'); setError(null) }}
              className={cn(
                'inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition',
                mode === 'link'
                  ? 'bg-white font-semibold text-foreground shadow-[0_1px_2px_rgba(16,24,40,0.08),0_0_0_1px_rgba(16,24,40,0.06)] dark:bg-[#1a1e29] dark:text-[#f4f5f7] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_1px_2px_rgba(0,0,0,0.4)]'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <Link2 className="size-3.5" />
              关联到已有项目
              {projects.length > 0 && (
                <span className="rounded-full bg-[#3b5bdb]/10 px-1.5 py-0.2 font-mono text-[10px] font-semibold text-[#3b5bdb] dark:bg-[#5c7cfa]/20 dark:text-[#91a7ff]">
                  {projects.length}
                </span>
              )}
            </button>
          </div>
        )}

        {mode === 'create' && !isBatchLink ? (
          <div className="space-y-3 text-xs">
            <div className="space-y-1">
              <label className="font-semibold text-slate-700 dark:text-slate-200">项目名称（留空则按靶点自动命名）</label>
              <input
                type="text"
                value={projectName}
                onChange={e => setProjectName(e.target.value)}
                placeholder="例如：TP53 结构解析项目"
                className="h-9 w-full rounded-xl border border-slate-200/85 bg-slate-50/50 px-3 text-xs outline-none transition focus:border-indigo-400 focus:bg-white focus:ring-2 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/[0.04]"
              />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="font-semibold text-slate-700 dark:text-slate-200">客户单位（可选）</label>
                <input
                  type="text"
                  value={clientOrg}
                  onChange={e => setClientOrg(e.target.value)}
                  placeholder="例如：中国科学院某研究所"
                  className="h-9 w-full rounded-xl border border-slate-200/85 bg-slate-50/50 px-3 text-xs outline-none transition focus:border-indigo-400 focus:bg-white focus:ring-2 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/[0.04]"
                />
              </div>
              <div className="space-y-1">
                <label className="font-semibold text-slate-700 dark:text-slate-200">项目负责人（可选）</label>
                <input
                  type="text"
                  value={owner}
                  onChange={e => setOwner(e.target.value)}
                  placeholder="例如：李京"
                  className="h-9 w-full rounded-xl border border-slate-200/85 bg-slate-50/50 px-3 text-xs outline-none transition focus:border-indigo-400 focus:bg-white focus:ring-2 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/[0.04]"
                />
              </div>
            </div>
            <div className="space-y-1">
              <label className="font-semibold text-slate-700 dark:text-slate-200">优先级</label>
              <div className="flex gap-2">
                {([
                  ['normal', '常规'],
                  ['high', '高优先'],
                ] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setPriority(key)}
                    className={cn(
                      'rounded-lg border px-3 py-1.5 text-xs font-medium transition',
                      priority === key
                        ? 'border-indigo-400/60 bg-indigo-50/70 font-semibold text-indigo-700 dark:border-indigo-400/40 dark:bg-indigo-500/15 dark:text-indigo-300'
                        : 'border-slate-200/85 bg-white text-slate-600 hover:text-slate-900 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-300',
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="space-y-1">
              <label className="font-semibold text-slate-700 dark:text-slate-200">立项备注（可选）</label>
              <textarea
                rows={2}
                value={summary}
                onChange={e => setSummary(e.target.value)}
                placeholder="留空将自动带入评估目标与来源记录"
                className="w-full resize-none rounded-xl border border-slate-200/85 bg-slate-50/50 px-3 py-2 text-xs outline-none transition focus:border-indigo-400 focus:bg-white focus:ring-2 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/[0.04]"
              />
            </div>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col gap-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="搜索项目编号、名称、单位、负责人或靶点…"
                className="h-9 w-full rounded-xl border border-slate-200/85 bg-slate-50/50 pr-3 pl-9 text-xs outline-none transition focus:border-indigo-400 focus:bg-white focus:ring-2 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/[0.04]"
              />
            </div>

            <div className="max-h-[260px] space-y-2 overflow-y-auto pr-0.5">
              {loadingProjects ? (
                <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
                  <LoaderCircle className="size-3.5 animate-spin text-indigo-600" />
                  正在加载已有项目…
                </div>
              ) : filteredProjects.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300/80 py-8 text-center text-xs text-muted-foreground dark:border-white/15">
                  {projects.length === 0
                    ? (isBatchLink ? '暂无已有项目，请先在项目工作台创建项目' : '暂无已有项目，请切换至「新建项目」')
                    : '未找到匹配的已有项目'}
                </div>
              ) : (
                filteredProjects.map(p => {
                  const meta = formatProjectDisplayMeta(p, 2)
                  const selected = selectedProjectId === p.id
                  const matchedBatchCount = isBatchLink
                    ? batchJobIds!.filter(jid => p.jobIds?.includes(jid)).length
                    : 0
                  const alreadyLinked = isBatchLink
                    ? matchedBatchCount === batchJobIds!.length
                    : Boolean(
                        (target?.fromJobId && p.jobIds?.includes(target.fromJobId)) ||
                        (target?.fromBatchReportId && p.batchReportId === target.fromBatchReportId),
                      )
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setSelectedProjectId(p.id)}
                      className={cn(
                        'flex w-full flex-col gap-1.5 rounded-xl border px-3.5 py-2.5 text-left transition',
                        selected
                          ? 'border-indigo-400/70 bg-indigo-500/[0.06] ring-1 ring-indigo-500/25'
                          : 'border-slate-200/80 bg-white hover:border-indigo-300/60 hover:bg-indigo-500/[0.02] dark:border-white/[0.08] dark:bg-white/[0.02]',
                      )}
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-md border border-slate-200/80 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700 dark:border-white/10 dark:bg-white/[0.05] dark:text-slate-200">
                          {meta.displayCode}
                        </span>
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-white/10 dark:text-slate-300">
                          {STAGE_MAP[p.stage]?.short ?? p.stage}
                        </span>
                        {alreadyLinked ? (
                          <span className="rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-500/20 dark:text-emerald-300">
                            {isBatchLink ? '已全部关联' : '已关联'}
                          </span>
                        ) : matchedBatchCount > 0 ? (
                          <span className="rounded-full bg-amber-500/12 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-700 ring-1 ring-amber-500/20 dark:text-amber-300">
                            已关联 {matchedBatchCount}/{batchJobIds!.length}
                          </span>
                        ) : null}
                        {selected && <Check className="ml-auto size-4 text-indigo-600 dark:text-indigo-400" />}
                      </div>
                      <div className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100" title={meta.displayName}>
                        {meta.displayName}
                      </div>
                      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 text-[10.5px] text-muted-foreground">
                        <span className="truncate">
                          单位：<span className={meta.hasOrg ? 'text-slate-700 dark:text-slate-300' : 'text-muted-foreground/60'}>{meta.orgLabel}</span>
                        </span>
                        <span className="shrink-0 whitespace-nowrap">
                          负责人：<span className={meta.hasOwner ? 'font-medium text-slate-700 dark:text-slate-200' : 'text-muted-foreground/60'}>{meta.ownerLabel}</span>
                        </span>
                      </div>
                    </button>
                  )
                })
              )}
            </div>
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 border-t border-border/70 pt-3">
          <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={submitting} className="rounded-lg">
            取消
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => void handleConfirm()}
            disabled={submitting || ((mode === 'link' || isBatchLink) && !selectedProjectId)}
            className="gap-1.5 rounded-lg bg-[#18181b] text-white shadow-[0_1px_2px_rgba(0,0,0,0.18),inset_0_1px_0_rgba(255,255,255,0.12)] hover:bg-[#27272a] dark:bg-[#4c6ef5] dark:hover:bg-[#5c7cfa] dark:shadow-[0_1px_2px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.18)]"
          >
            {submitting && <LoaderCircle className="size-3.5 animate-spin" />}
            {isBatchLink
              ? `确认关联 ${batchJobIds!.length} 个任务`
              : mode === 'create'
                ? '确认新建项目'
                : '确认关联到所选项目'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
