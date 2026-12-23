'use client'

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  LoaderCircle,
  Square,
  X,
} from 'lucide-react'
import { cn } from '@/lib/utils'

export type BgSyncDomain = 'kb' | 'project' | 'other'
export type BgSyncStatus = 'running' | 'done' | 'stopped' | 'error'

export interface BgSyncProgress {
  done: number
  total: number
  failed: number
  currentLabel?: string
  homologEnriched?: number
  ligandsLinked?: number
}

export interface BgSyncTask {
  id: string
  label: string
  domain: BgSyncDomain
  status: BgSyncStatus
  progress?: BgSyncProgress
  summary?: string
  startedAt: number
  finishedAt?: number
  canStop?: boolean
}

export interface StartSingleOpParams {
  id: string
  label: string
  domain?: BgSyncDomain
  endpoint: string
  body?: Record<string, unknown>
  formatSummary: (data: Record<string, unknown>) => string
}

export interface BatchEnrichTargetItem {
  id: string
  uniprotId?: string | null
  proteinName?: string | null
}

export interface StartKbBatchEnrichParams {
  targets: BatchEnrichTargetItem[]
  mode: 'all' | 'homolog_pdb'
}

interface BgSyncContextValue {
  tasks: BgSyncTask[]
  runningCount: number
  kbRevision: number
  projectRevision: number
  isTaskRunning: (id: string) => boolean
  getTask: (id: string) => BgSyncTask | undefined
  startSingleOp: (params: StartSingleOpParams) => Promise<void>
  startKbBatchEnrich: (params: StartKbBatchEnrichParams) => Promise<void>
  stopTask: (id: string) => void
  dismissTask: (id: string) => void
  clearFinishedTasks: () => void
}

const BgSyncContext = createContext<BgSyncContextValue | null>(null)

export function useBgSync(): BgSyncContextValue {
  const ctx = useContext(BgSyncContext)
  if (!ctx) {
    throw new Error('useBgSync must be used inside <BgSyncProvider>')
  }
  return ctx
}

export function BgSyncProvider({ children }: { children: ReactNode }) {
  const [tasks, setTasks] = useState<BgSyncTask[]>([])
  const [kbRevision, setKbRevision] = useState(0)
  const [projectRevision, setProjectRevision] = useState(0)
  const [trayMinimized, setTrayMinimized] = useState(false)

  const controllersRef = useRef<Map<string, AbortController>>(new Map())
  const cancelledIdsRef = useRef<Set<string>>(new Set())
  const runningIdsRef = useRef<Set<string>>(new Set())

  const bumpRevision = useCallback((domain: BgSyncDomain) => {
    if (domain === 'kb') setKbRevision(v => v + 1)
    else if (domain === 'project') setProjectRevision(v => v + 1)
  }, [])

  const upsertTask = useCallback((next: BgSyncTask) => {
    setTasks(prev => {
      const idx = prev.findIndex(t => t.id === next.id)
      if (idx === -1) return [next, ...prev].slice(0, 12)
      const copy = [...prev]
      copy[idx] = next
      return copy
    })
  }, [])

  const patchTask = useCallback((id: string, patch: Partial<BgSyncTask>) => {
    setTasks(prev => prev.map(t => (t.id === id ? { ...t, ...patch } : t)))
  }, [])

  const isTaskRunning = useCallback(
    (id: string) => tasks.some(t => t.id === id && t.status === 'running'),
    [tasks],
  )

  const getTask = useCallback(
    (id: string) => tasks.find(t => t.id === id),
    [tasks],
  )

  const stopTask = useCallback((id: string) => {
    cancelledIdsRef.current.add(id)
    const ctrl = controllersRef.current.get(id)
    if (ctrl) {
      ctrl.abort()
      controllersRef.current.delete(id)
    }
  }, [])

  const dismissTask = useCallback((id: string) => {
    setTasks(prev => prev.filter(t => t.id !== id))
  }, [])

  const clearFinishedTasks = useCallback(() => {
    setTasks(prev => prev.filter(t => t.status === 'running'))
  }, [])

  const startSingleOp = useCallback(async (params: StartSingleOpParams) => {
    const { id, label, domain = 'kb', endpoint, body, formatSummary } = params
    if (runningIdsRef.current.has(id)) return

    runningIdsRef.current.add(id)
    cancelledIdsRef.current.delete(id)
    const controller = new AbortController()
    controllersRef.current.set(id, controller)

    upsertTask({
      id,
      label,
      domain,
      status: 'running',
      startedAt: Date.now(),
      canStop: true,
    })

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body ?? {}),
        signal: controller.signal,
      })
      const data = (await res.json().catch(() => null)) as Record<string, unknown> | null
      if (data?.ok) {
        patchTask(id, {
          status: 'done',
          summary: formatSummary(data),
          finishedAt: Date.now(),
          canStop: false,
        })
        bumpRevision(domain)
      } else {
        patchTask(id, {
          status: 'error',
          summary: (typeof data?.error === 'string' && data.error) || '操作失败',
          finishedAt: Date.now(),
          canStop: false,
        })
      }
    } catch {
      if (cancelledIdsRef.current.has(id)) {
        patchTask(id, {
          status: 'stopped',
          summary: '已手动取消（服务端已开始的步骤可能仍在后台收尾）',
          finishedAt: Date.now(),
          canStop: false,
        })
      } else {
        patchTask(id, {
          status: 'error',
          summary: '请求异常，请检查服务状态',
          finishedAt: Date.now(),
          canStop: false,
        })
      }
    } finally {
      controllersRef.current.delete(id)
      runningIdsRef.current.delete(id)
    }
  }, [bumpRevision, patchTask, upsertTask])

  const startKbBatchEnrich = useCallback(async ({ targets, mode }: StartKbBatchEnrichParams) => {
    const id = 'kb_batch_enrich'
    if (runningIdsRef.current.has(id) || targets.length === 0) return

    runningIdsRef.current.add(id)
    cancelledIdsRef.current.delete(id)

    const total = targets.length
    const modeLabel = mode === 'homolog_pdb' ? '同源 PDB 元数据与配体' : '全源扩展 + 同源 PDB'
    const label = `批量补全（${modeLabel}）`

    let done = 0
    let failed = 0
    let homologEnriched = 0
    let ligandsLinked = 0

    upsertTask({
      id,
      label,
      domain: 'kb',
      status: 'running',
      startedAt: Date.now(),
      canStop: true,
      progress: {
        done: 0,
        total,
        failed: 0,
        currentLabel: targets[0].uniprotId || targets[0].id,
        homologEnriched: 0,
        ligandsLinked: 0,
      },
    })

    try {
      for (let i = 0; i < targets.length; i++) {
        if (cancelledIdsRef.current.has(id)) break
        const t = targets[i]
        const currentLabel = t.uniprotId || t.id
        patchTask(id, {
          progress: { done, total, failed, currentLabel, homologEnriched, ligandsLinked },
        })

        const controller = new AbortController()
        controllersRef.current.set(id, controller)
        try {
          const res = await fetch('/api/kb/enrich', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ mode, targetId: t.id, limit: 1 }),
            signal: controller.signal,
          })
          const data = (await res.json().catch(() => null)) as Record<string, unknown> | null
          if (data?.ok) {
            const hp = data.homologPdb as { enriched?: number; ligandsLinked?: number } | null
            homologEnriched += hp?.enriched ?? 0
            ligandsLinked += hp?.ligandsLinked ?? 0
          } else {
            failed++
          }
        } catch {
          if (cancelledIdsRef.current.has(id)) break
          failed++
        } finally {
          controllersRef.current.delete(id)
        }

        done++
        patchTask(id, {
          progress: { done, total, failed, currentLabel, homologEnriched, ligandsLinked },
        })
        if (done % 3 === 0 || done === total) {
          bumpRevision('kb')
        }
      }

      bumpRevision('kb')
      const stopped = cancelledIdsRef.current.has(id)
      patchTask(id, {
        status: stopped ? 'stopped' : 'done',
        finishedAt: Date.now(),
        canStop: false,
        progress: { done, total, failed, homologEnriched, ligandsLinked },
        summary: `${stopped ? '已停止' : '已完成'} ${done}/${total} 个靶点${failed > 0 ? `（失败 ${failed}）` : ''} · 同源 PDB +${homologEnriched}（配体 +${ligandsLinked}）`,
      })
    } finally {
      controllersRef.current.delete(id)
      runningIdsRef.current.delete(id)
    }
  }, [bumpRevision, patchTask, upsertTask])

  const runningCount = useMemo(
    () => tasks.filter(t => t.status === 'running').length,
    [tasks],
  )

  const value = useMemo<BgSyncContextValue>(
    () => ({
      tasks,
      runningCount,
      kbRevision,
      projectRevision,
      isTaskRunning,
      getTask,
      startSingleOp,
      startKbBatchEnrich,
      stopTask,
      dismissTask,
      clearFinishedTasks,
    }),
    [
      tasks,
      runningCount,
      kbRevision,
      projectRevision,
      isTaskRunning,
      getTask,
      startSingleOp,
      startKbBatchEnrich,
      stopTask,
      dismissTask,
      clearFinishedTasks,
    ],
  )

  return (
    <BgSyncContext.Provider value={value}>
      {children}
      {tasks.length > 0 && (
        <aside
          aria-label="后台同步任务状态"
          className="fixed bottom-4 left-4 z-40 w-[340px] max-w-[calc(100vw-2rem)] rounded-xl border border-border bg-card/95 shadow-lg backdrop-blur-md print:hidden"
        >
          <div className="flex items-center justify-between gap-2 border-b border-border/70 px-3 py-2 text-xs">
            <button
              type="button"
              onClick={() => setTrayMinimized(v => !v)}
              className="flex min-w-0 flex-1 items-center gap-2 text-left font-medium text-foreground"
            >
              {runningCount > 0 ? (
                <LoaderCircle className="size-3.5 shrink-0 animate-spin text-[#0d9488]" />
              ) : (
                <CheckCircle2 className="size-3.5 shrink-0 text-emerald-500" />
              )}
              <span className="truncate">
                {runningCount > 0
                  ? `后台同步运行中（${runningCount} 项 · 切换页面不中断）`
                  : `后台同步任务（${tasks.length} 项已完成）`}
              </span>
            </button>
            <div className="flex shrink-0 items-center gap-1">
              {runningCount === 0 && (
                <button
                  type="button"
                  onClick={clearFinishedTasks}
                  className="rounded px-1.5 py-0.5 text-[10.5px] text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  清空
                </button>
              )}
              <button
                type="button"
                onClick={() => setTrayMinimized(v => !v)}
                aria-label={trayMinimized ? '展开后台同步详情' : '收起后台同步详情'}
                className="inline-flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                {trayMinimized ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
              </button>
            </div>
          </div>

          {!trayMinimized && (
            <div className="max-h-64 divide-y divide-border/60 overflow-y-auto px-3 py-1.5 text-[11px]">
              {tasks.map(t => {
                const pct = t.progress && t.progress.total > 0
                  ? Math.round((t.progress.done / t.progress.total) * 100)
                  : null
                return (
                  <div key={t.id} className="space-y-1 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        {t.status === 'running' && (
                          <LoaderCircle className="size-3 shrink-0 animate-spin text-[#0d9488]" />
                        )}
                        {t.status === 'done' && (
                          <CheckCircle2 className="size-3 shrink-0 text-emerald-500" />
                        )}
                        {(t.status === 'error' || t.status === 'stopped') && (
                          <AlertCircle className="size-3 shrink-0 text-amber-500" />
                        )}
                        <span className="truncate font-medium text-foreground" title={t.label}>
                          {t.label}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {t.status === 'running' && t.canStop && (
                          <button
                            type="button"
                            onClick={() => stopTask(t.id)}
                            className="inline-flex items-center gap-0.5 rounded border border-rose-500/35 bg-rose-500/10 px-1.5 py-0.5 text-[10px] font-medium text-rose-600 hover:bg-rose-500/15 dark:text-rose-400"
                          >
                            <Square className="size-2.5 fill-current" />
                            停止
                          </button>
                        )}
                        {t.status !== 'running' && (
                          <button
                            type="button"
                            onClick={() => dismissTask(t.id)}
                            aria-label="关闭通知"
                            className="inline-flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
                          >
                            <X className="size-3" />
                          </button>
                        )}
                      </div>
                    </div>

                    {t.status === 'running' && t.progress && (
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-x-2 text-[10.5px] text-muted-foreground">
                          <span className="font-mono text-foreground">
                            {t.progress.done}/{t.progress.total}
                          </span>
                          {t.progress.currentLabel && <span>当前：{t.progress.currentLabel}</span>}
                          {(t.progress.homologEnriched ?? 0) > 0 && (
                            <span>同源PDB +{t.progress.homologEnriched}</span>
                          )}
                          {(t.progress.ligandsLinked ?? 0) > 0 && (
                            <span>配体 +{t.progress.ligandsLinked}</span>
                          )}
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                          <div
                            className={cn(
                              'h-full rounded-full bg-[#0d9488] transition-all duration-300',
                            )}
                            style={{ width: `${pct ?? 0}%` }}
                          />
                        </div>
                      </div>
                    )}

                    {t.summary && (
                      <p className="text-[10.5px] leading-snug text-muted-foreground">
                        {t.summary}
                      </p>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </aside>
      )}
    </BgSyncContext.Provider>
  )
}
