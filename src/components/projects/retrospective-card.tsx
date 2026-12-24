'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  LoaderCircle,
  RefreshCw,
  Scale,
  Sparkles,
} from 'lucide-react'
import type {
  KbTargetExperienceWeights,
  ProjectRetrospectiveCard,
} from '@/lib/projects/retrospective'
import { getSubpanelCache, invalidateSubpanelCachePrefix, setSubpanelCache } from './detail-subpanel-cache'
import { cn } from '@/lib/utils'

const OUTCOME_STYLE: Record<string, { label: string; cls: string }> = {
  success: { label: '交付验证成功', cls: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' },
  partial: { label: '阶段推进 / 局部波折', cls: 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300' },
  blocked: { label: '存在阻塞节点', cls: 'border-orange-500/35 bg-orange-500/10 text-orange-700 dark:text-orange-300' },
  failed: { label: '存在失败节点', cls: 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300' },
}

export function RetrospectiveCard({
  projectId,
  onSyncNotice,
}: {
  projectId: string
  onSyncNotice?: (msg: string) => void
}) {
  const [card, setCard] = useState<ProjectRetrospectiveCard | null>(null)
  const [calibrations, setCalibrations] = useState<Array<{ targetId: string; weights: KbTargetExperienceWeights }>>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [syncing, setSyncing] = useState(false)
  const [feedback, setFeedback] = useState<string | null>(null)

  const loadSnapshot = useCallback(
    async (opts?: { signal?: AbortSignal; forceFresh?: boolean }) => {
      const cacheKey = `retro:${projectId}`
      const cached = !opts?.forceFresh
        ? getSubpanelCache<{
            card: ProjectRetrospectiveCard
            calibrations: Array<{ targetId: string; weights: KbTargetExperienceWeights }>
          }>(cacheKey, 60_000)
        : null

      if (cached) {
        setCard(cached.data.card)
        setCalibrations(cached.data.calibrations)
        setLoading(false)
        setLoadError(null)
        if (cached.fresh) return
      } else {
        setLoading(true)
        setLoadError(null)
      }

      try {
        const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/retrospective`, {
          signal: opts?.signal,
        })
          .then(r => r.json())
          .catch(() => null)
        if (opts?.signal?.aborted) return
        if (res?.ok && res.card) {
          const payload = {
            card: res.card as ProjectRetrospectiveCard,
            calibrations: (res.targetCalibrations ?? []) as Array<{ targetId: string; weights: KbTargetExperienceWeights }>,
          }
          setSubpanelCache(cacheKey, payload)
          setCard(payload.card)
          setCalibrations(payload.calibrations)
        } else if (!cached) {
          setLoadError(res?.error || '复盘数据加载失败')
        }
      } catch (e) {
        if (!opts?.signal?.aborted && !cached) {
          setLoadError(e instanceof Error ? e.message : '复盘数据请求异常')
        }
      } finally {
        if (!opts?.signal?.aborted) setLoading(false)
      }
    },
    [projectId],
  )

  useEffect(() => {
    const ac = new AbortController()
    void loadSnapshot({ signal: ac.signal })
    return () => ac.abort()
  }, [loadSnapshot])

  async function handleRunRetrospective() {
    if (syncing) return
    setSyncing(true)
    setFeedback(null)
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/retrospective`, {
        method: 'POST',
      }).then(r => r.json())
      if (res?.ok && res.card) {
        invalidateSubpanelCachePrefix(`retro:${projectId}`)
        setCard(res.card)
        const msg = `已生成结构化复盘卡并入库知识库${res.targetsUpdated ? `，同步回写 ${res.targetsUpdated} 个 KbTarget 经验权重` : ''}`
        setFeedback(msg)
        onSyncNotice?.(msg)
        await loadSnapshot({ forceFresh: true })
      } else {
        setFeedback(res?.error || '复盘写入失败')
      }
    } finally {
      setSyncing(false)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-slate-200/80 bg-slate-50/50 p-3.5 text-xs text-muted-foreground dark:border-white/[0.08] dark:bg-white/[0.02]">
        <LoaderCircle className="size-3.5 animate-spin text-indigo-600 dark:text-indigo-400" />
        正在计算项目预测偏差与复盘权重…
      </div>
    )
  }

  if (loadError && !card) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-200/80 bg-rose-50/60 p-3.5 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
        <span>复盘卡片加载失败：{loadError}</span>
        <button
          type="button"
          onClick={() => void loadSnapshot()}
          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-rose-300/70 bg-white px-2.5 text-[11px] font-medium transition hover:bg-rose-50 dark:border-rose-500/35 dark:bg-transparent dark:hover:bg-rose-500/15"
        >
          <RefreshCw className="size-3" />
          重试
        </button>
      </div>
    )
  }

  if (!card) return null

  const badge = OUTCOME_STYLE[card.outcome] ?? OUTCOME_STYLE.partial

  return (
    <div className="space-y-3 rounded-xl border border-slate-200/80 bg-white p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-white/[0.08] dark:bg-white/[0.02]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex size-6 items-center justify-center rounded-lg bg-indigo-500/10 text-indigo-600 dark:bg-indigo-500/20 dark:text-indigo-300">
            <Scale className="size-3.5" />
          </span>
          <span className="text-xs font-semibold text-foreground">执行复盘闭环与经验权重校准</span>
          <span className={cn('rounded-full border px-2 py-0.5 text-[10px] font-medium', badge.cls)}>
            {badge.label}
          </span>
        </div>
        <button
          type="button"
          disabled={syncing}
          onClick={() => void handleRunRetrospective()}
          className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-indigo-200/80 bg-indigo-50/80 px-2.5 text-[11px] font-medium text-indigo-700 transition hover:bg-indigo-100/80 disabled:opacity-50 dark:border-indigo-400/30 dark:bg-indigo-500/15 dark:text-indigo-200 dark:hover:bg-indigo-500/25"
        >
          <RefreshCw className={cn('size-3', syncing && 'animate-spin')} />
          {syncing ? '回写中…' : '刷新复盘并回写权重'}
        </button>
      </div>

      {feedback && (
        <div className="flex items-center gap-1.5 rounded-lg border border-emerald-200/80 bg-emerald-50/70 px-3 py-2 text-[11px] text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
          <CheckCircle2 className="size-3.5 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      <div className="rounded-xl border border-indigo-200/75 bg-indigo-500/[0.03] px-3 py-2.5 text-[11.5px] leading-relaxed text-foreground dark:border-indigo-400/20 dark:bg-indigo-500/[0.05]">
        <span className="font-semibold text-indigo-700 dark:text-indigo-300">校准建议：</span>
        {card.recommendedCalibration}
      </div>

      {/* 预测 vs 实测偏差列表 */}
      {card.deviations.length > 0 && (
        <div className="grid gap-2.5 sm:grid-cols-2">
          {card.deviations.map(dev => (
            <div
              key={dev.dimension}
              className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-2.5 text-[11px] dark:border-white/[0.08] dark:bg-white/[0.02]"
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="font-semibold text-foreground">{dev.label}</span>
                <span
                  className={cn(
                    'rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums',
                    dev.delta > 0
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : dev.delta < 0
                        ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                        : 'bg-slate-200/70 text-slate-600 dark:bg-white/10 dark:text-slate-300',
                  )}
                >
                  {dev.delta > 0 ? `+${dev.delta}` : dev.delta}
                </span>
              </div>
              <div className="mt-1.5 grid grid-cols-2 gap-1.5 text-[10.5px]">
                <div className="rounded-lg border border-slate-200/70 bg-white px-2 py-1 dark:border-white/[0.06] dark:bg-white/[0.03]">
                  <span className="text-muted-foreground">预测：</span>
                  <span className="font-medium text-foreground">{dev.predicted}</span>
                </div>
                <div className="rounded-lg border border-slate-200/70 bg-white px-2 py-1 dark:border-white/[0.06] dark:bg-white/[0.03]">
                  <span className="text-muted-foreground">实测：</span>
                  <span className="font-medium text-foreground">{dev.actual}</span>
                </div>
              </div>
              <p className="mt-1.5 text-[10.5px] leading-relaxed text-muted-foreground">{dev.note}</p>
            </div>
          ))}
        </div>
      )}

      {/* 阻塞与避坑要点 */}
      {card.pitfalls.length > 0 && (
        <div className="space-y-1 rounded-xl border border-amber-200/80 bg-amber-50/55 px-3 py-2.5 text-[11px] dark:border-amber-500/25 dark:bg-amber-500/[0.06]">
          <div className="flex items-center gap-1.5 font-semibold text-amber-800 dark:text-amber-300">
            <AlertTriangle className="size-3.5" />
            关键阻塞与失败复盘（已沉淀至知识库）
          </div>
          {card.pitfalls.map((p, idx) => (
            <div key={idx} className="leading-relaxed text-amber-900/80 dark:text-amber-200/85">• {p}</div>
          ))}
        </div>
      )}

      {/* 已回写的 KbTarget 经验权重 */}
      {calibrations.length > 0 && (
        <div className="space-y-2 border-t border-slate-200/70 pt-2.5 dark:border-white/[0.08]">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-muted-foreground">
            <Sparkles className="size-3 text-indigo-600 dark:text-indigo-400" />
            已生效的 KbTarget 历史经验权重
          </div>
          <div className="space-y-1.5">
            {calibrations.map(({ targetId, weights }) => (
              <div
                key={targetId}
                className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200/80 bg-slate-50/50 px-2.5 py-2 text-[11px] dark:border-white/[0.08] dark:bg-white/[0.02]"
              >
                <span className="rounded-full border border-indigo-200/80 bg-indigo-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-indigo-700 dark:border-indigo-400/30 dark:bg-indigo-500/15 dark:text-indigo-200">
                  {targetId}
                </span>
                <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
                  累计复盘 {weights.retrospectiveCount} 次
                </span>
                {weights.recommendedHostOverride && (
                  <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                    优先宿主: {weights.recommendedHostOverride}
                  </span>
                )}
                {weights.avgResolutionA !== null && (
                  <span className="rounded-full bg-teal-500/10 px-2 py-0.5 font-mono text-[10px] font-medium text-teal-700 dark:text-teal-300">
                    均分辨: {weights.avgResolutionA} Å
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
