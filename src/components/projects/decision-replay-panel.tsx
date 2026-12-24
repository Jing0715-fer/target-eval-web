'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  GitBranch,
  History,
  LoaderCircle,
  Sparkles,
  Wrench,
} from 'lucide-react'
import type { ProjectDetail } from './types'
import type { ProjectDecisionReplay, ReplayNodeKind } from '@/lib/projects/decision-replay'
import { getSubpanelCache, setSubpanelCache } from './detail-subpanel-cache'
import { cn } from '@/lib/utils'

const NODE_STYLE: Record<ReplayNodeKind, { dot: string; badge: string }> = {
  eval_prediction: {
    dot: 'bg-[#3b5bdb] dark:bg-[#748ffc]',
    badge: 'bg-[#3b5bdb]/10 text-[#3b5bdb] dark:bg-[#5c7cfa]/20 dark:text-[#91a7ff]',
  },
  construct_decision: {
    dot: 'bg-teal-500',
    badge: 'bg-teal-500/10 text-teal-700 dark:text-teal-300',
  },
  lims_alert: {
    dot: 'bg-amber-500',
    badge: 'bg-amber-500/10 text-amber-700 dark:text-amber-300',
  },
  blocker: {
    dot: 'bg-rose-500',
    badge: 'bg-rose-500/10 text-rose-700 dark:text-rose-300',
  },
  rescue: {
    dot: 'bg-amber-500',
    badge: 'bg-amber-500/10 text-amber-700 dark:text-amber-300',
  },
  breakthrough: {
    dot: 'bg-emerald-500',
    badge: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  },
  delivery: {
    dot: 'bg-sky-500',
    badge: 'bg-sky-500/10 text-sky-700 dark:text-sky-300',
  },
}

export function DecisionReplayPanel({ detail }: { detail: ProjectDetail }) {
  const [replay, setReplay] = useState<ProjectDecisionReplay | null>(null)
  const [internalMd, setInternalMd] = useState('')
  const [clientSafeMd, setClientSafeMd] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [filterMode, setFilterMode] = useState<'all' | 'turning' | 'pivots'>('all')
  const [copiedMode, setCopiedMode] = useState<'internal' | 'client' | null>(null)

  const loadReplay = useCallback(
    async (signal?: AbortSignal) => {
      const cacheKey = `replay:${detail.id}:${detail.updatedAt}`
      const cached = getSubpanelCache<{
        replay: ProjectDecisionReplay
        internalMd: string
        clientSafeMd: string
      }>(cacheKey, 60_000)

      if (cached) {
        setReplay(cached.data.replay)
        setInternalMd(cached.data.internalMd)
        setClientSafeMd(cached.data.clientSafeMd)
        setLoading(false)
        setError(null)
        if (cached.fresh) return
      } else {
        setLoading(true)
        setError(null)
      }

      try {
        const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}/decision-replay`, { signal })
        const json = await res.json()
        if (signal?.aborted) return
        if (!res.ok || !json?.ok) {
          if (!cached) setError(json?.error || '加载项目决策回放失败')
          return
        }
        const payload = {
          replay: json.replay as ProjectDecisionReplay,
          internalMd: typeof json.internalMarkdown === 'string' ? json.internalMarkdown : '',
          clientSafeMd: typeof json.clientSafeMarkdown === 'string' ? json.clientSafeMarkdown : '',
        }
        setSubpanelCache(cacheKey, payload)
        setReplay(payload.replay)
        setInternalMd(payload.internalMd)
        setClientSafeMd(payload.clientSafeMd)
      } catch {
        if (!signal?.aborted && !cached) setError('网络请求异常，请稍后重试')
      } finally {
        if (!signal?.aborted) setLoading(false)
      }
    },
    [detail.id, detail.updatedAt],
  )

  useEffect(() => {
    const ac = new AbortController()
    void loadReplay(ac.signal)
    return () => ac.abort()
  }, [loadReplay])

  const visibleNodes = useMemo(() => {
    const nodes = replay?.nodes ?? []
    if (filterMode === 'turning') return nodes.filter(n => n.isTurningPoint)
    if (filterMode === 'pivots') return nodes.filter(n => n.pivots.length > 0)
    return nodes
  }, [replay, filterMode])

  async function handleCopy(kind: 'internal' | 'client') {
    const text = kind === 'client' ? clientSafeMd : internalMd
    if (!text) return
    try {
      await navigator.clipboard.writeText(text)
      setCopiedMode(kind)
      window.setTimeout(() => setCopiedMode(null), 1800)
    } catch {
      setError('无法写入剪贴板，请检查浏览器权限')
    }
  }

  function handleDownloadClientMd() {
    if (!clientSafeMd || !replay) return
    const blob = new Blob([clientSafeMd], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${replay.projectCode.replace(/[^A-Za-z0-9._-]+/g, '-')}-decision-replay-client.md`
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
  }

  return (
    <section className="mb-4 rounded-xl border border-border/75 bg-white p-4 shadow-[0_1px_2px_rgba(16,24,40,0.035)] dark:bg-[#151821]">
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="flex items-start gap-2">
          <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-[#3b5bdb]/[0.08] text-[#3b5bdb] dark:bg-[#5c7cfa]/15 dark:text-[#91a7ff]">
            <History className="size-3.5" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-[13px] font-semibold text-foreground">
                项目因果决策回放 · Project Decision Replay
              </h3>
              {replay && (
                <span className="rounded-md bg-[#f2f3f6] px-1.5 py-0.5 font-mono text-[10.5px] tabular-nums text-muted-foreground dark:bg-[#0d0f15]">
                  {replay.stats.totalNodes} 节点 · {replay.stats.turningPointsCount} 关键转折
                  {replay.stats.pivotCount > 0 ? ` · ${replay.stats.pivotCount} 次条件切换` : ''}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              自动串联「立项评估 → 构建体决策 → 受阻/条件切换 → 突破 → 交付」，30 秒复盘项目因果全貌
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleCopy('internal')}
            disabled={!internalMd}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-border/80 bg-white px-2 text-[11px] font-medium text-foreground/85 transition hover:bg-[#f2f3f6] disabled:opacity-45 dark:bg-[#0d0f15] dark:hover:bg-[#1e222e]"
          >
            {copiedMode === 'internal' ? <Check className="size-3 text-emerald-600" /> : <Copy className="size-3" />}
            {copiedMode === 'internal' ? '已复制交接版' : '复制交接 MD'}
          </button>
          <button
            type="button"
            onClick={handleDownloadClientMd}
            disabled={!clientSafeMd}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-border/80 bg-white px-2 text-[11px] font-medium text-foreground/85 transition hover:bg-[#f2f3f6] disabled:opacity-45 dark:bg-[#0d0f15] dark:hover:bg-[#1e222e]"
          >
            <Download className="size-3" />
            导出客户脱敏版
          </button>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center gap-1.5 py-5 text-xs text-muted-foreground">
          <LoaderCircle className="size-3.5 animate-spin" />
          正在构建项目因果决策链…
        </div>
      ) : error ? (
        <div className="mt-3 flex items-center gap-1.5 rounded-lg border border-rose-500/25 bg-rose-500/[0.07] px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
          <AlertTriangle className="size-3.5 shrink-0" />
          {error}
        </div>
      ) : !replay || replay.nodes.length === 0 ? (
        <div className="mt-3 rounded-lg bg-[#f8f9fb] px-3 py-3 text-xs text-muted-foreground ring-1 ring-black/[0.045] dark:bg-[#0d0f15] dark:ring-white/[0.06]">
          该项目尚未产生足够的评估、构建体或实验里程碑记录。录入里程碑或回流湿实验结果后，将自动生成因果回放时间轴。
        </div>
      ) : (
        <div className="mt-3 space-y-3">
          {/* 30 秒交接摘要 + 参数切换徽章 */}
          <div className="rounded-lg bg-[#f8f9fb] p-3 ring-1 ring-black/[0.05] dark:bg-[#0d0f15] dark:ring-white/[0.06]">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-foreground">
              <Sparkles className="size-3.5 text-[#3b5bdb] dark:text-[#91a7ff]" />
              30 秒交接摘要
            </div>
            <p className="mt-1 text-[11.5px] leading-relaxed text-foreground/85">
              {replay.handoverBrief}
            </p>
            {replay.parameterPivots.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {replay.parameterPivots.map((p, idx) => (
                  <span
                    key={`${p.nodeId}-${idx}`}
                    className="inline-flex items-center gap-1 rounded-md bg-amber-500/10 px-2 py-0.5 text-[10.5px] font-medium text-amber-800 dark:text-amber-200"
                  >
                    <GitBranch className="size-3" />
                    {p.fieldLabel}：{p.from} → {p.to}
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* 节点筛选条 */}
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['all', `全部 (${replay.nodes.length})`],
                ['turning', `关键转折 (${replay.stats.turningPointsCount})`],
                ['pivots', `条件切换 (${replay.stats.pivotCount})`],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setFilterMode(k)}
                className={cn(
                  'rounded-md px-2 py-1 text-[11px] font-medium transition',
                  filterMode === k
                    ? 'bg-[#18181b] text-white dark:bg-[#4c6ef5]'
                    : 'bg-[#f2f3f6] text-muted-foreground hover:text-foreground dark:bg-[#0d0f15]',
                )}
              >
                {label}
              </button>
            ))}
          </div>

          {/* 因果轨道列表 */}
          {visibleNodes.length === 0 ? (
            <p className="py-3 text-center text-xs text-muted-foreground">当前筛选条件下无匹配节点</p>
          ) : (
            <div className="relative space-y-2.5 pl-4 before:absolute before:top-2 before:bottom-2 before:left-[5px] before:w-px before:bg-border">
              {visibleNodes.map(node => {
                const style = NODE_STYLE[node.kind]
                return (
                  <div
                    key={node.id}
                    className="relative rounded-lg border border-border/65 bg-[#fafafb] px-3 py-2 text-[11.5px] dark:bg-[#0d0f15]"
                  >
                    <span
                      className={cn(
                        'absolute top-3 -left-[15px] size-2.5 rounded-full ring-2 ring-white dark:ring-[#151821]',
                        style.dot,
                      )}
                    />
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-[10.5px] tabular-nums text-muted-foreground">
                          {node.date}
                        </span>
                        <span className={cn('rounded px-1.5 py-0.5 text-[10px] font-medium', style.badge)}>
                          {node.kindLabel}
                        </span>
                        <span className="font-semibold text-foreground">{node.title}</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {node.resolutionA !== null && (
                          <span className="inline-flex items-center gap-0.5 rounded bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                            <CheckCircle2 className="size-2.5" />
                            {node.resolutionA} Å
                          </span>
                        )}
                        {node.owner && (
                          <span className="text-[10px] text-muted-foreground">{node.owner}</span>
                        )}
                      </div>
                    </div>

                    <p className="mt-1 text-[11px] leading-relaxed text-foreground/85">{node.summary}</p>

                    {node.pivots.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {node.pivots.map((pv, i) => (
                          <span
                            key={i}
                            className="inline-flex items-center gap-1 rounded bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-800 dark:text-amber-200"
                          >
                            <Wrench className="size-2.5" />
                            {pv}
                          </span>
                        ))}
                      </div>
                    )}

                    {node.details.length > 0 && (
                      <ul className="mt-1 space-y-0.5 text-[10.5px] text-muted-foreground">
                        {node.details.map((d, i) => (
                          <li key={i}>· {d}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
