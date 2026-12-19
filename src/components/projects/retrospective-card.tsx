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

  const loadSnapshot = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/retrospective`)
        .then(r => r.json())
        .catch(() => null)
      if (res?.ok && res.card) {
        setCard(res.card)
        setCalibrations(res.targetCalibrations ?? [])
      } else {
        setLoadError(res?.error || '复盘数据加载失败')
      }
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : '复盘数据请求异常')
    } finally {
      setLoading(false)
    }
  }, [projectId])

  useEffect(() => {
    void loadSnapshot()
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
        setCard(res.card)
        const msg = `已生成结构化复盘卡并入库知识库${res.targetsUpdated ? `，同步回写 ${res.targetsUpdated} 个 KbTarget 经验权重` : ''}`
        setFeedback(msg)
        onSyncNotice?.(msg)
        await loadSnapshot()
      } else {
        setFeedback(res?.error || '复盘写入失败')
      }
    } finally {
      setSyncing(false)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-border bg-muted/20 p-3 text-xs text-muted-foreground">
        <LoaderCircle className="size-3.5 animate-spin text-primary" />
        正在计算项目预测偏差与复盘权重…
      </div>
    )
  }

  if (loadError && !card) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-500/5 p-3 text-xs text-rose-600 dark:text-rose-300">
        <span>复盘卡片加载失败：{loadError}</span>
        <button
          type="button"
          onClick={() => void loadSnapshot()}
          className="inline-flex h-6 shrink-0 items-center gap-1 rounded border border-rose-500/30 px-2 text-[11px] hover:bg-rose-500/10"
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
    <div className="space-y-3 rounded-xl border border-border bg-card p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Scale className="size-4 text-primary" />
          <span className="text-xs font-semibold">执行复盘闭环与经验权重校准</span>
          <span className={cn('rounded-full border px-2 py-0.5 text-[10px] font-medium', badge.cls)}>
            {badge.label}
          </span>
        </div>
        <button
          type="button"
          disabled={syncing}
          onClick={() => void handleRunRetrospective()}
          className="inline-flex h-7 items-center gap-1.5 rounded-md border border-primary/35 bg-primary/5 px-2.5 text-[11px] font-medium text-primary hover:bg-primary/15 disabled:opacity-50"
        >
          <RefreshCw className={cn('size-3', syncing && 'animate-spin')} />
          {syncing ? '回写中…' : '刷新复盘并回写权重'}
        </button>
      </div>

      {feedback && (
        <div className="flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="size-3.5 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      <div className="rounded-lg border border-primary/20 bg-primary/[0.04] px-3 py-2 text-[11.5px] leading-relaxed text-foreground">
        <span className="font-semibold text-primary">校准建议：</span>
        {card.recommendedCalibration}
      </div>

      {/* 预测 vs 实测偏差列表 */}
      {card.deviations.length > 0 && (
        <div className="grid gap-2 sm:grid-cols-2">
          {card.deviations.map(dev => (
            <div key={dev.dimension} className="rounded-lg border border-border/80 bg-muted/20 p-2.5 text-[11px]">
              <div className="flex items-center justify-between gap-1.5">
                <span className="font-semibold text-foreground">{dev.label}</span>
                <span
                  className={cn(
                    'rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold',
                    dev.delta > 0
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : dev.delta < 0
                        ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                        : 'bg-muted text-muted-foreground',
                  )}
                >
                  {dev.delta > 0 ? `+${dev.delta}` : dev.delta}
                </span>
              </div>
              <div className="mt-1 grid grid-cols-2 gap-1.5 text-[10.5px]">
                <div className="rounded bg-background/80 px-1.5 py-1">
                  <span className="text-muted-foreground">预测：</span>
                  <span className="font-medium">{dev.predicted}</span>
                </div>
                <div className="rounded bg-background/80 px-1.5 py-1">
                  <span className="text-muted-foreground">实测：</span>
                  <span className="font-medium">{dev.actual}</span>
                </div>
              </div>
              <p className="mt-1 text-[10.5px] text-muted-foreground">{dev.note}</p>
            </div>
          ))}
        </div>
      )}

      {/* 阻塞与避坑要点 */}
      {card.pitfalls.length > 0 && (
        <div className="space-y-1 rounded-lg border border-amber-500/30 bg-amber-500/[0.05] px-3 py-2 text-[11px]">
          <div className="flex items-center gap-1 font-semibold text-amber-700 dark:text-amber-300">
            <AlertTriangle className="size-3.5" />
            关键阻塞与失败复盘（已沉淀至知识库）
          </div>
          {card.pitfalls.map((p, idx) => (
            <div key={idx} className="text-muted-foreground">• {p}</div>
          ))}
        </div>
      )}

      {/* 已回写的 KbTarget 经验权重 */}
      {calibrations.length > 0 && (
        <div className="space-y-1.5 border-t border-border/70 pt-2">
          <div className="flex items-center gap-1 text-[11px] font-semibold text-muted-foreground">
            <Sparkles className="size-3 text-primary" />
            已生效的 KbTarget 历史经验权重
          </div>
          <div className="space-y-1">
            {calibrations.map(({ targetId, weights }) => (
              <div key={targetId} className="flex flex-wrap items-center gap-1.5 rounded-md border border-border/70 bg-muted/20 px-2.5 py-1.5 text-[11px]">
                <span className="rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-primary">
                  {targetId}
                </span>
                <span className="font-mono text-[10px] text-muted-foreground">
                  累计复盘 {weights.retrospectiveCount} 次
                </span>
                {weights.recommendedHostOverride && (
                  <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] text-emerald-700 dark:text-emerald-300">
                    优先宿主: {weights.recommendedHostOverride}
                  </span>
                )}
                {weights.avgResolutionA !== null && (
                  <span className="rounded bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[10px] text-cyan-700 dark:text-cyan-300">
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
