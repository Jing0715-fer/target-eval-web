'use client'

import { useCallback, useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import { ArrowRight, CircleAlert, Download, FolderPlus, History, Layers, LoaderCircle, MessageSquareText, Search, ShieldCheck, Trash2 } from 'lucide-react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { toast } from '@/hooks/use-toast'
import { deleteJobById, downloadHtReportArchive, fetchBatchReportList, fetchJobList, isStatelessEnv } from './api'
import { mergeBatchListWithCache, mergeJobListWithCache, removeCachedJob } from './job-cache'
import { removeSessionJob, sessionJobToListItem, getSessionJobs } from './session-history'
import { STAGE_MAP } from '@/lib/projects/constants'
import { StatusBadge } from './badges'
import { formatDateTime, formatPercent } from './format'
import { MultiTargetCompareDialog } from './multi-target-compare-panel'
import type { BatchReportListItem, JobListItem, LinkedProjectBadge } from './types'

/* ---------------- 共享关联项目胶囊（P6-3 双向联动） ---------------- */

function LinkedProjectPills({
  projects,
  dense = false,
}: {
  projects?: LinkedProjectBadge[]
  dense?: boolean
}) {
  if (!projects || projects.length === 0) return null
  const shown = dense ? projects.slice(0, 1) : projects.slice(0, 2)
  const extra = projects.length - shown.length
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {shown.map(p => {
        const stageShort = STAGE_MAP[p.stage]?.short ?? p.stage
        return (
          <a
            key={p.id}
            href={`/?projectId=${encodeURIComponent(p.id)}`}
            onClick={(e) => e.stopPropagation()}
            title={`查看关联项目：${p.code} ${p.name}（${stageShort}）`}
            className="inline-flex items-center gap-1 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-1.5 py-0.2 font-mono text-[9.5px] font-semibold text-emerald-700 transition hover:bg-emerald-500/20 dark:text-emerald-300"
          >
            <span className="size-1 rounded-full bg-emerald-500" />
            {p.code}
            {!dense && <span className="font-sans font-medium opacity-80">· {stageShort}</span>}
          </a>
        )
      })}
      {extra > 0 && (
        <span className="font-mono text-[9.5px] text-muted-foreground">+{extra}</span>
      )}
    </span>
  )
}

/* ---------------- 共享行组件 ---------------- */

function JobRow({
  job,
  onOpen,
  onAskKb,
  onCreateProject,
  onDelete,
  deleting,
  selected,
  onToggleSelect,
  dense = false,
}: {
  job: JobListItem
  onOpen: (id: string) => void
  onAskKb?: (job: JobListItem) => void
  onCreateProject?: (job: JobListItem) => void
  onDelete?: (id: string) => void
  deleting?: boolean
  selected?: boolean
  onToggleSelect?: (id: string) => void
  /** 紧凑模式（侧栏列表：无卡片边框、更小字号） */
  dense?: boolean
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onOpen(job.id)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onOpen(job.id)
        }
      }}
      className={cn(
        'group cursor-pointer items-center gap-2.5 outline-none transition-all duration-200 focus-visible:ring-[3px] focus-visible:ring-ring/30',
        dense
          ? 'flex min-h-11 rounded-lg px-2.5 py-1.5 hover:-translate-y-px hover:bg-accent/80'
          : 'flex min-h-14 rounded-xl border border-slate-200/85 bg-white px-4 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-indigo-300/60 hover:bg-indigo-500/[0.02] dark:border-white/[0.08] dark:bg-card',
      )}
    >
      {!dense && onToggleSelect && job.status === 'done' && (
        <input
          type="checkbox"
          checked={Boolean(selected)}
          aria-label={`选择 ${job.proteinName || job.title || job.uniprotId || job.id} 参与横向对比`}
          onClick={(e) => e.stopPropagation()}
          onChange={() => onToggleSelect(job.id)}
          className="size-3.5 shrink-0 cursor-pointer accent-indigo-600"
        />
      )}
      <div className="min-w-0 flex-1">
        <div className={cn(
          'truncate font-medium text-foreground',
          dense ? 'text-[13px]' : 'text-sm',
        )}>
          {job.proteinName || job.title || job.uniprotId || '未命名评估'}
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10.5px] tabular-nums text-muted-foreground">
          {job.uniprotId && <span className="font-mono">{job.uniprotId}</span>}
          <span className="font-mono tabular-nums">{formatDateTime(job.createdAt)}</span>
          {job.pdbCount != null && <span>· {job.pdbCount} PDB</span>}
          {job.coverage != null && <span>· 覆盖 {formatPercent(job.coverage)}</span>}
          <LinkedProjectPills projects={job.linkedProjects} dense={dense} />
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {job.fromCache && (
          <span
            className="inline-flex items-center rounded-md border border-amber-500/30 bg-amber-500/[0.08] px-1.5 py-0.5 text-[9.5px] font-medium text-amber-600 dark:text-amber-400"
            title="服务端数据已随部署实例回收（Serverless），该记录来自浏览器本地缓存副本"
          >
            本地副本
          </span>
        )}
        {job.overallScore != null && (
          <span className="num-glow text-[13px] font-semibold tabular-nums text-foreground">
            {Number(job.overallScore.toFixed(1))}
          </span>
        )}
        <StatusBadge status={job.status} />
        {onAskKb && job.status === 'done' && (
          <Button
            variant="ghost"
            size="icon"
            aria-label="基于该评估任务向知识库提问"
            title="问知识库（锁定本次评估数据）"
            className={cn(
              'text-primary/80 hover:bg-primary/10 hover:text-primary',
              dense ? 'size-7 opacity-80 transition-opacity group-hover:opacity-100' : 'size-8',
            )}
            onClick={(e) => {
              e.stopPropagation()
              onAskKb(job)
            }}
          >
            <MessageSquareText className="size-3.5" />
          </Button>
        )}
        {onCreateProject && job.status === 'done' && (
          <Button
            variant="ghost"
            size="icon"
            aria-label="转为项目管理"
            title="一键转为立项项目"
            className={cn(
              'text-emerald-600/80 hover:bg-emerald-500/10 hover:text-emerald-600 dark:text-emerald-400',
              dense ? 'size-7 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100' : 'size-8',
            )}
            onClick={(e) => {
              e.stopPropagation()
              onCreateProject(job)
            }}
          >
            <FolderPlus className="size-3.5" />
          </Button>
        )}
        {onDelete && (
          <Button
            variant="ghost"
            size="icon"
            aria-label="删除该评估记录"
            className={cn(
              'text-muted-foreground/80 hover:bg-red-500/[0.08] hover:text-red-600',
              dense ? 'size-7 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100' : 'size-8',
            )}
            disabled={deleting}
            onClick={(e) => {
              e.stopPropagation()
              onDelete(job.id)
            }}
          >
            {deleting ? (
              <LoaderCircle className="size-3.5 animate-spin" />
            ) : (
              <Trash2 className="size-3.5" />
            )}
          </Button>
        )}
      </div>
    </div>
  )
}

function EmptyHistoryState({ compact = false }: { compact?: boolean }) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center gap-2.5 rounded-xl border border-dashed border-border/80 bg-muted/30 text-center',
        compact ? 'py-8' : 'py-12'
      )}
    >
      <div className="flex size-12 items-center justify-center rounded-2xl bg-primary/[0.07] ring-1 ring-primary/15 ring-inset">
        <History className="size-5 text-primary/70" />
      </div>
      <p className="text-sm font-medium text-muted-foreground">暂无评估记录</p>
      <p className="text-xs text-muted-foreground/85">
        完成第一次靶点评估后，记录将显示在此处（仅你自己的记录可见）
      </p>
    </div>
  )
}

/** 隐私隔离标识：按来源网络隔离的记录可见性提示 */
function PrivacyBadge({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/[0.07] px-1.5 py-0.5 text-[10px] font-medium text-emerald-600 dark:text-emerald-400',
        className,
      )}
      title="评估记录按浏览器会话隔离，其他用户不可见"
    >
      <ShieldCheck className="size-3" aria-hidden />
      仅自己可见
    </span>
  )
}

/* ---------------- 合并报告行组件 ---------------- */

function BatchReportRow({
  report,
  onOpen,
  onAskKb,
  onCreateProject,
  dense = false,
}: {
  report: BatchReportListItem
  onOpen: (id: string) => void
  onAskKb?: (report: BatchReportListItem) => void
  onCreateProject?: (report: BatchReportListItem) => void
  /** 紧凑模式（侧栏列表） */
  dense?: boolean
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onOpen(report.id)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onOpen(report.id)
        }
      }}
      className={cn(
        'group cursor-pointer items-center gap-2.5 outline-none transition-all duration-200 focus-visible:ring-[3px] focus-visible:ring-ring/30',
        dense
          ? 'flex min-h-11 rounded-lg px-2.5 py-1.5 hover:-translate-y-px hover:bg-accent/80'
          : 'flex min-h-14 rounded-xl border border-slate-200/85 bg-white px-4 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-indigo-300/60 hover:bg-indigo-500/[0.02] dark:border-white/[0.08] dark:bg-card',
      )}
    >
      <div className={cn(
        'flex shrink-0 items-center justify-center rounded-md bg-violet-500/10 text-violet-600 transition-colors dark:bg-violet-500/15 dark:text-violet-400',
        dense ? 'size-7' : 'size-9',
      )}>
        <Layers className={dense ? 'size-3.5' : 'size-4'} />
      </div>
      <div className="min-w-0 flex-1">
        <div className={cn(
          'truncate font-medium text-foreground',
          dense ? 'text-[13px]' : 'text-sm',
        )}>
          {report.title}
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10.5px] tabular-nums text-muted-foreground">
          <span>{report.jobIds.length} 个靶点</span>
          <span className="font-mono tabular-nums">{formatDateTime(report.createdAt)}</span>
          {report.status === 'running' && <span className="text-amber-600">· 生成中</span>}
          {report.status === 'error' && <span className="text-red-500">· 生成失败</span>}
          <LinkedProjectPills projects={report.linkedProjects} dense={dense} />
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {onAskKb && report.status === 'done' && (
          <Button
            variant="ghost"
            size="icon"
            aria-label="基于该合并报告向知识库提问"
            title="问知识库（锁定本合并报告数据）"
            className={cn(
              'text-violet-600/80 hover:bg-violet-500/10 hover:text-violet-600 dark:text-violet-400',
              dense ? 'size-7 opacity-80 transition-opacity group-hover:opacity-100' : 'size-8',
            )}
            onClick={(e) => {
              e.stopPropagation()
              onAskKb(report)
            }}
          >
            <MessageSquareText className="size-3.5" />
          </Button>
        )}
        {onCreateProject && report.status === 'done' && (
          <Button
            variant="ghost"
            size="icon"
            aria-label="将合并报告转为立项项目"
            title="一键转为立项项目或挂载已有项目"
            className={cn(
              'text-emerald-600/80 hover:bg-emerald-500/10 hover:text-emerald-600 dark:text-emerald-400',
              dense ? 'size-7 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100' : 'size-8',
            )}
            onClick={(e) => {
              e.stopPropagation()
              onCreateProject(report)
            }}
          >
            <FolderPlus className="size-3.5" />
          </Button>
        )}
        <ArrowRight className="size-3.5 shrink-0 text-muted-foreground/40 transition-colors group-hover:text-violet-500" />
      </div>
    </div>
  )
}

/* ---------------- 历史记录 Dialog ---------------- */

export function HistoryDialog({
  open,
  onOpenChange,
  refreshKey,
  onOpenJob,
  onOpenBatchReport,
  onAskKbJob,
  onAskKbBatch,
  onCreateProjectFromJob,
  onCreateProjectFromBatch,
  onLinkJobsToProject,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  refreshKey: number
  onOpenJob: (id: string) => void
  onOpenBatchReport: (id: string) => void
  onAskKbJob?: (job: JobListItem) => void
  onAskKbBatch?: (report: BatchReportListItem) => void
  onCreateProjectFromJob?: (job: JobListItem) => void
  onCreateProjectFromBatch?: (report: BatchReportListItem) => void
  onLinkJobsToProject?: (jobs: JobListItem[]) => void
}) {
  const [jobs, setJobs] = useState<JobListItem[] | null>(null)
  const [batches, setBatches] = useState<BatchReportListItem[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<JobListItem | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [linkFilter, setLinkFilter] = useState<'all' | 'unlinked' | 'linked'>('all')
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [compareOpen, setCompareOpen] = useState(false)

  const toggleSelect = (id: string) => {
    setSelectedIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id].slice(0, 12)))
  }

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      // v2.4 无状态部署：服务器历史不可用 → 合并本会话的同步评估记录
      if (isStatelessEnv()) {
        setJobs(getSessionJobs().map(sessionJobToListItem))
        setBatches([])
        return
      }
      const [jobList, batchList] = await Promise.all([
        fetchJobList(),
        fetchBatchReportList().catch(() => [] as BatchReportListItem[]),
      ])
      // v2.36：合并本地缓存副本条目（部署实例回收后服务端列表丢失的记录）
      setJobs(mergeJobListWithCache(jobList))
      // v2.37：合并报告列表同样合并本地缓存副本
      setBatches(mergeBatchListWithCache(batchList))
    } catch {
      setJobs([])
      setBatches([])
      setError('无法获取评估记录（评估服务可能尚未就绪）')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (open) void load()
  }, [open, refreshKey, load])

  const handleDelete = async (id: string) => {
    setDeletingId(id)
    try {
      // v2.4：会话本地记录直接移除；服务器记录走 DELETE；v2.36：本地缓存副本同步清理
      if (isStatelessEnv() && getSessionJobs().some(j => j.job.id === id)) {
        removeSessionJob(id)
        setJobs((prev) => prev?.filter((j) => j.id !== id) ?? null)
      } else {
        await deleteJobById(id).catch(() => undefined) // 服务端可能已 404（实例回收），忽略
        removeCachedJob(id)
        setJobs((prev) => prev?.filter((j) => j.id !== id) ?? null)
      }
    } catch {
      setError('删除失败，请稍后重试')
    } finally {
      setDeletingId(null)
      setConfirmDelete(null)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[82vh] w-full flex-col gap-3 overflow-hidden rounded-xl sm:max-w-xl">
        <DialogHeader className="text-left">
          <p className="lin-eyebrow text-primary">History · 评估记录</p>
          <DialogTitle className="mt-1.5 flex items-center gap-2 text-lg font-semibold tracking-[-0.015em]">
            <History className="size-4 text-primary" />
            历史评估
            <PrivacyBadge className="ml-1" />
          </DialogTitle>
          <DialogDescription>
            点击记录查看报告，或点击右侧对话图标直接向知识库提问该次评估数据
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="按蛋白名、UniProt ID 或报告标题筛选…"
              className="h-8 w-full rounded-lg border border-slate-200/85 bg-white pr-3 pl-8 text-xs outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/[0.04]"
            />
          </div>
          {(() => {
            const allCount = (jobs?.length ?? 0) + (batches?.length ?? 0)
            const linkedCount = (jobs ?? []).filter(j => (j.linkedProjects?.length ?? 0) > 0).length
              + (batches ?? []).filter(b => (b.linkedProjects?.length ?? 0) > 0).length
            const unlinkedCount = Math.max(0, allCount - linkedCount)
            return (
              <div className="inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-slate-200/80 bg-slate-100/75 p-0.5 text-[11px] dark:border-white/[0.08] dark:bg-white/[0.04]">
                {([
                  ['all', `全部 ${allCount}`],
                  ['unlinked', `未转立项 ${unlinkedCount}`],
                  ['linked', `已立项 ${linkedCount}`],
                ] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setLinkFilter(key)}
                    className={cn(
                      'rounded-md px-2 py-1 font-medium transition',
                      linkFilter === key
                        ? 'bg-white font-semibold text-indigo-700 shadow-2xs ring-1 ring-indigo-500/15 dark:bg-white/10 dark:text-indigo-300'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100',
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )
          })()}
        </div>

        {selectedIds.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200/80 bg-indigo-50/70 px-3 py-2 text-xs dark:border-indigo-400/25 dark:bg-indigo-500/10">
            <span className="text-foreground/90">
              已勾选 <b className="font-mono text-indigo-700 dark:text-indigo-300">{selectedIds.length}</b> 个任务
              {selectedIds.length < 2 ? '（可关联至项目，勾选 2 个及以上支持横向对比）' : ''}
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setSelectedIds([])}
                className="h-7 rounded-lg px-2 text-[11px] text-muted-foreground hover:text-foreground"
              >
                清空
              </Button>
              {onLinkJobsToProject && (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    const picked = (jobs ?? []).filter(j => selectedIds.includes(j.id))
                    if (picked.length > 0) onLinkJobsToProject(picked)
                  }}
                  className="h-7 gap-1 rounded-md bg-[#18181b] px-2.5 text-[11px] font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_1px_2px_rgba(16,24,40,0.18)] transition hover:bg-[#27272a] dark:bg-[#4c6ef5] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_1px_3px_rgba(0,0,0,0.5)] dark:hover:bg-[#3b5bdb]"
                >
                  <FolderPlus className="size-3" />
                  批量关联到项目
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={selectedIds.length < 2}
                onClick={() => setCompareOpen(true)}
                className="h-7 gap-1 rounded-md border-0 bg-white px-2.5 text-[11px] font-medium text-[#3b5bdb] ring-1 ring-[#3b5bdb]/25 hover:bg-[#eef2ff] dark:bg-white/[0.04] dark:text-[#91a7ff] dark:ring-[#5c7cfa]/30 dark:hover:bg-[#5c7cfa]/15"
              >
                <Layers className="size-3" />
                横向对比
              </Button>
            </div>
          </div>
        )}

        <div className="eval-scroll -mx-1 min-h-0 flex-1 overflow-y-auto px-1">
          {loading && jobs === null ? (
            <div className="flex flex-col gap-2">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="shimmer animate-none h-14 w-full rounded-lg" />
              ))}
            </div>
          ) : error ? (
            <div className="flex flex-col items-center gap-2 py-8 text-center">
              <CircleAlert className="size-5 text-red-500" />
              <p className="text-sm text-muted-foreground">{error}</p>
              <Button variant="outline" size="sm" onClick={() => void load()} className="mt-1 h-9 gap-1.5 rounded-lg">
                <LoaderCircle className="size-3.5" />
                重新加载
              </Button>
            </div>
          ) : (
            <>
              {(() => {
                const kw = searchQuery.trim().toLowerCase()
                const matchLink = (linkedCount: number) =>
                  linkFilter === 'all' || (linkFilter === 'linked' ? linkedCount > 0 : linkedCount === 0)
                const filteredBatches = (batches ?? []).filter((b) =>
                  matchLink(b.linkedProjects?.length ?? 0)
                  && (!kw || b.title.toLowerCase().includes(kw) || b.id.toLowerCase().includes(kw)
                    || (b.linkedProjects ?? []).some(p => p.code.toLowerCase().includes(kw) || p.name.toLowerCase().includes(kw))),
                )
                const filteredJobs = (jobs ?? []).filter((j) =>
                  matchLink(j.linkedProjects?.length ?? 0)
                  && (!kw
                    || (j.proteinName ?? '').toLowerCase().includes(kw)
                    || (j.title ?? '').toLowerCase().includes(kw)
                    || (j.uniprotId ?? '').toLowerCase().includes(kw)
                    || j.id.toLowerCase().includes(kw)
                    || (j.linkedProjects ?? []).some(p => p.code.toLowerCase().includes(kw) || p.name.toLowerCase().includes(kw))),
                )
                if (filteredBatches.length === 0 && filteredJobs.length === 0) {
                  return kw || linkFilter !== 'all' ? (
                    <div className="py-10 text-center text-xs text-muted-foreground">
                      {kw ? `未找到匹配「${searchQuery}」的评估记录` : '当前筛选条件下暂无评估记录'}
                    </div>
                  ) : (
                    <EmptyHistoryState />
                  )
                }
                return (
                  <>
                    {filteredBatches.length > 0 && (
                      <div className="mb-4">
                        <div className="lin-eyebrow mb-2 flex items-center gap-1.5 text-violet-600 dark:text-violet-400">
                          <Layers className="size-3.5" />
                          合并报告（{filteredBatches.length}）
                        </div>
                        <div className="flex flex-col gap-2">
                          {filteredBatches.map((b) => (
                            <BatchReportRow
                              key={b.id}
                              report={b}
                              onOpen={onOpenBatchReport}
                              onAskKb={onAskKbBatch}
                              onCreateProject={onCreateProjectFromBatch}
                            />
                          ))}
                        </div>
                      </div>
                    )}
                    {filteredJobs.length > 0 && (
                      <div>
                        {filteredBatches.length > 0 && (
                          <div className="lin-eyebrow mb-2 flex items-center gap-1.5 text-muted-foreground">
                            <History className="size-3.5" />
                            单靶点评估（{filteredJobs.length}）
                          </div>
                        )}
                        <div className="flex flex-col gap-2">
                          {filteredJobs.map((j) => (
                            <JobRow
                              key={j.id}
                              job={j}
                              onOpen={onOpenJob}
                              onAskKb={onAskKbJob}
                              onCreateProject={onCreateProjectFromJob}
                              onDelete={(id) => setConfirmDelete((jobs ?? []).find((x) => x.id === id) ?? null)}
                              deleting={deletingId === j.id}
                              selected={selectedIds.includes(j.id)}
                              onToggleSelect={toggleSelect}
                            />
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                )
              })()}
            </>
          )}
        </div>
      </DialogContent>

      {/* P4-1 多靶点横向对比弹窗 */}
      <MultiTargetCompareDialog
        open={compareOpen}
        onOpenChange={setCompareOpen}
        jobIds={selectedIds}
        jobLabels={Object.fromEntries(
          (jobs ?? []).map(j => [j.id, j.proteinName || j.title || j.uniprotId || j.id]),
        )}
      />

      {/* 删除确认 */}
      <AlertDialog open={confirmDelete != null} onOpenChange={(v) => !v && setConfirmDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除这条评估记录？</AlertDialogTitle>
            <AlertDialogDescription>
              将删除「{confirmDelete?.proteinName || confirmDelete?.title || confirmDelete?.uniprotId || '未命名评估'}」的作业记录与生成的报告，且不可恢复。上传的实验图片由系统按保留策略统一回收，不受本次删除影响。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 text-white hover:bg-red-700 focus-visible:ring-red-400/40"
              onClick={() => confirmDelete && void handleDelete(confirmDelete.id)}
            >
              删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Dialog>
  )
}

/* ---------------- 侧栏「最近评估」（Linear recent list） ---------------- */

export function RecentEvaluations({
  refreshKey,
  onOpenJob,
  onOpenBatchReport,
  onOpenHistory,
  onAskKbJob,
  onAskKbBatch,
  onCreateProjectFromJob,
  onCreateProjectFromBatch,
}: {
  refreshKey: number
  onOpenJob: (id: string) => void
  onOpenBatchReport: (id: string) => void
  onOpenHistory: () => void
  onAskKbJob?: (job: JobListItem) => void
  onAskKbBatch?: (report: BatchReportListItem) => void
  onCreateProjectFromJob?: (job: JobListItem) => void
  onCreateProjectFromBatch?: (report: BatchReportListItem) => void
}) {
  /** v2.25 批量下载：本列表全部已完成报告打包 zip（合并报告 + 单靶点报告平铺根目录） */
  const [archivingAll, setArchivingAll] = useState(false)

  const archiveAll = async () => {
    if (!jobs || !batches) return
    const entries = [
      ...batches.filter((b) => b.status === 'done').map((b) => ({ mergedId: b.id })),
      ...jobs.filter((j) => j.status === 'done').map((j) => ({ jobId: j.id, label: j.uniprotId ?? j.proteinName ?? j.title })),
    ]
    if (entries.length === 0) {
      toast({ title: '没有可下载的报告', description: '当前列表没有已完成的评估报告。', variant: 'destructive' })
      return
    }
    setArchivingAll(true)
    try {
      // v2.36：本地缓存副本无服务端文件，不参与服务端打包（点击单条可另存 markdown）
      const entries = [
        ...batches.filter((b) => b.status === 'done').map((b) => ({ mergedId: b.id })),
        ...jobs
          .filter((j) => j.status === 'done' && !j.fromCache)
          .map((j) => ({ jobId: j.id, label: j.uniprotId ?? j.proteinName ?? j.title })),
      ]
      await downloadHtReportArchive(entries, 'recent')
      toast({ title: '批量下载已开始', description: `已打包 ${entries.length} 份报告为 zip（合并报告 + 单靶点报告）。` })
    } catch (e) {
      toast({ title: '批量下载失败', description: e instanceof Error ? e.message : '归档服务暂不可用，请稍后重试', variant: 'destructive' })
    } finally {
      setArchivingAll(false)
    }
  }

  const [jobs, setJobs] = useState<JobListItem[] | null>(null)
  const [batches, setBatches] = useState<BatchReportListItem[] | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<JobListItem | null>(null)

  useEffect(() => {
    let cancelled = false
    // v2.4 无状态部署：服务器历史不可用 → 展示本会话的同步评估记录
    if (isStatelessEnv()) {
      setJobs(getSessionJobs().map(sessionJobToListItem))
      setBatches([])
      return
    }
    Promise.all([
      fetchJobList().catch(() => [] as JobListItem[]),
      fetchBatchReportList().catch(() => [] as BatchReportListItem[]),
    ]).then(([jobList, batchList]) => {
      if (!cancelled) {
        // v2.36：合并本地缓存副本条目（部署实例回收后服务端列表丢失的记录）
        setJobs(mergeJobListWithCache(jobList))
        // v2.37：合并报告列表同样合并本地缓存副本
        setBatches(mergeBatchListWithCache(batchList))
      }
    })
    return () => {
      cancelled = true
    }
  }, [refreshKey])

  const handleDelete = async (id: string) => {
    setDeletingId(id)
    try {
      // v2.4：会话本地记录直接移除；服务器记录走 DELETE；v2.36：本地缓存副本同步清理
      if (isStatelessEnv() && getSessionJobs().some(j => j.job.id === id)) {
        removeSessionJob(id)
        setJobs((prev) => prev?.filter((j) => j.id !== id) ?? null)
      } else {
        await deleteJobById(id).catch(() => undefined) // 服务端可能已 404（实例回收），忽略
        removeCachedJob(id)
        setJobs((prev) => prev?.filter((j) => j.id !== id) ?? null)
      }
    } catch {
      // 忽略删除失败
    } finally {
      setDeletingId(null)
      setConfirmDelete(null)
    }
  }

  const empty = jobs != null && batches != null && jobs.length === 0 && batches.length === 0

  return (
    <motion.section
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.3, delay: 0.1, ease: 'easeOut' }}
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
      aria-label="最近评估"
    >
      <div className="flex shrink-0 items-center gap-2 px-4 pb-2">
        <span className="lin-eyebrow shrink-0 text-muted-foreground/85">最近评估</span>
        <PrivacyBadge className="hidden xl:inline-flex" />
        {/* v2.25 批量下载：全部已完成报告打包 zip */}
        <Button
          variant="ghost"
          size="sm"
          disabled={archivingAll || empty || jobs == null || batches == null}
          onClick={() => void archiveAll()}
          className="ml-auto h-7 shrink-0 gap-1 rounded-lg px-2 text-[11px] text-muted-foreground hover:text-foreground disabled:opacity-40"
          title="把最近评估的全部已完成报告（合并报告 + 单靶点报告）打包为单个 zip 下载"
        >
          {archivingAll ? <LoaderCircle className="size-3 animate-spin" /> : <Download className="size-3" />}
          批量下载
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={onOpenHistory}
          className="h-7 shrink-0 gap-1 rounded-lg px-2 text-[11px] text-muted-foreground hover:text-foreground"
        >
          查看全部
          <ArrowRight className="size-3" />
        </Button>
      </div>

      {jobs === null || batches === null ? (
        <div className="flex flex-col gap-2 px-3 py-2">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="shimmer animate-none h-10 w-full rounded-lg" />
          ))}
        </div>
      ) : empty ? (
        <div className="flex flex-1 flex-col items-center justify-center px-4 py-6">
          <div className="flex w-full max-w-[280px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border/80 bg-muted/30 px-4 py-7 text-center">
            <div className="flex size-9 items-center justify-center rounded-xl bg-primary/[0.07] ring-1 ring-primary/15 ring-inset">
              <History className="size-4 text-primary/70" />
            </div>
            <p className="text-[12.5px] font-medium text-muted-foreground">暂无评估记录</p>
            <p className="text-[11px] leading-relaxed text-muted-foreground/85">
              完成第一次靶点评估后，记录将显示在此处
            </p>
          </div>
        </div>
      ) : (
        <div className="eval-scroll eval-scroll-fade min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {batches.slice(0, 4).map((b) => (
            <BatchReportRow
              key={b.id}
              report={b}
              onOpen={onOpenBatchReport}
              onAskKb={onAskKbBatch}
              onCreateProject={onCreateProjectFromBatch}
              dense
            />
          ))}
          {jobs.slice(0, 8).map((j) => (
            <JobRow
              key={j.id}
              job={j}
              onOpen={onOpenJob}
              onAskKb={onAskKbJob}
              onCreateProject={onCreateProjectFromJob}
              onDelete={(id) => setConfirmDelete(jobs.find((x) => x.id === id) ?? null)}
              deleting={deletingId === j.id}
              dense
            />
          ))}
          {(jobs.length > 8 || batches.length > 4) && (
            <div className="px-2.5 pt-1.5 pb-1 text-center">
              <span className="font-mono text-[10px] text-muted-foreground/80">
                共 {batches.length} 份合并报告 · {jobs.length} 条单靶点记录
              </span>
            </div>
          )}
        </div>
      )}

      {/* 卡底锚点：全部历史入口 */}
      <div className="shrink-0 border-t border-sidebar-border px-2 py-2">
        <button
          type="button"
          onClick={onOpenHistory}
          className="flex min-h-8 w-full items-center justify-center gap-1.5 rounded-lg text-[11.5px] font-medium text-muted-foreground transition-all duration-200 outline-none hover:-translate-y-px hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/30"
        >
          <History className="size-3.5" aria-hidden />
          查看全部历史评估
          <ArrowRight className="size-3" aria-hidden />
        </button>
      </div>

      {/* 删除确认 */}
      <AlertDialog open={confirmDelete != null} onOpenChange={(v) => !v && setConfirmDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除这条评估记录？</AlertDialogTitle>
            <AlertDialogDescription>
              将删除「{confirmDelete?.proteinName || confirmDelete?.title || confirmDelete?.uniprotId || '未命名评估'}」的作业记录与生成的报告，且不可恢复。上传的实验图片由系统按保留策略统一回收，不受本次删除影响。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 text-white hover:bg-red-700 focus-visible:ring-red-400/40"
              onClick={() => confirmDelete && void handleDelete(confirmDelete.id)}
            >
              删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </motion.section>
  )
}
