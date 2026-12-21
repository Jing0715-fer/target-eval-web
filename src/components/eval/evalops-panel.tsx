'use client'

import { useCallback, useEffect, useState } from 'react'
import { Activity, ChevronDown, ChevronUp, LoaderCircle, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { EvalOpsMetricsReport } from '@/lib/agent/evalops-metrics'
import { RetrospectiveSkillsPanel } from './retrospective-skills-panel'

/**
 * P4-1：EvalOps 质量观测与分角色模型路由面板（对接 GET /api/agent/metrics）。
 * 嵌入 LLM 引擎配置面板底部，默认折叠以保持主配置简洁，展开后按需拉取指标。
 */
export function EvalOpsPanel() {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [metrics, setMetrics] = useState<EvalOpsMetricsReport | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/agent/metrics?limit=100')
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean
        metrics?: EvalOpsMetricsReport
        error?: string
      }
      if (!res.ok || !json.ok || !json.metrics) {
        setError(json.error || '获取 EvalOps 指标失败')
        return
      }
      setMetrics(json.metrics)
    } catch {
      setError('网络异常，无法获取 Agent 指标')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (open && !metrics && !loading) {
      void load()
    }
  }, [open, metrics, loading, load])

  return (
    <div className="rounded-lg border border-border/80 bg-muted/20">
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-xs font-medium text-foreground hover:bg-muted/40"
      >
        <span className="inline-flex items-center gap-1.5">
          <Activity className="size-3.5 text-primary" />
          EvalOps Agent 质量看板与分角色路由观测
        </span>
        {open ? <ChevronUp className="size-3.5 text-muted-foreground" /> : <ChevronDown className="size-3.5 text-muted-foreground" />}
      </button>

      {open && (
        <div className="space-y-3 border-t border-border/70 px-3 py-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-muted-foreground">
              分角色模型可通过环境变量 <code className="font-mono">AGENT_MODEL_CRITIC</code> /{' '}
              <code className="font-mono">AGENT_MODEL_REPAIR</code> 单独指定轻量低延迟模型
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={loading}
              onClick={() => void load()}
              className="h-7 gap-1 px-2 text-[11px]"
            >
              {loading ? <LoaderCircle className="size-3 animate-spin" /> : <RefreshCw className="size-3" />}
              刷新
            </Button>
          </div>

          {error && <p className="text-[11px] text-red-600 dark:text-red-400">{error}</p>}

          {metrics && (
            <>
              {/* 核心 KPI 卡片 */}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div className="rounded-md border border-border bg-background/85 px-2.5 py-2">
                  <div className="text-[10px] text-muted-foreground">Agent 复核作业</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-foreground">
                    {metrics.jobs.withAgentMeta}
                    <span className="ml-1 text-[10px] font-normal text-muted-foreground">
                      / {metrics.jobs.scanned}
                    </span>
                  </div>
                </div>
                <div className="rounded-md border border-border bg-background/85 px-2.5 py-2">
                  <div className="text-[10px] text-muted-foreground">Critic 首轮通过率</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                    {Math.round(metrics.jobs.criticFirstPassRate * 100)}%
                  </div>
                </div>
                <div className="rounded-md border border-border bg-background/85 px-2.5 py-2">
                  <div className="text-[10px] text-muted-foreground">平均复核耗时</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-foreground">
                    {(metrics.jobs.avgReviewDurationMs / 1000).toFixed(1)}s
                  </div>
                </div>
                <div className="rounded-md border border-border bg-background/85 px-2.5 py-2">
                  <div className="text-[10px] text-muted-foreground">定向修订 / 重评</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-foreground">
                    {metrics.jobs.criticRevisionCount} / {metrics.jobs.reevalCount}
                  </div>
                </div>
              </div>

              {/* 领域技能触发分布 */}
              {metrics.skills.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10.5px] text-muted-foreground">技能触发：</span>
                  {metrics.skills.slice(0, 8).map(sk => (
                    <span
                      key={sk.id}
                      className="rounded-md border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] text-foreground/85"
                    >
                      {sk.id} ×{sk.count}
                    </span>
                  ))}
                </div>
              )}

              {/* 工具命中率 */}
              {metrics.tools.length > 0 && (
                <div className="overflow-x-auto rounded-md border border-border bg-background/85">
                  <table className="w-full text-left text-[11px]">
                    <thead className="border-b border-border bg-muted/40 text-[10px] text-muted-foreground">
                      <tr>
                        <th className="px-2 py-1.5 font-medium">工具</th>
                        <th className="px-2 py-1.5 font-medium">调用</th>
                        <th className="px-2 py-1.5 font-medium">命中率</th>
                        <th className="px-2 py-1.5 font-medium">均耗时</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60 font-mono">
                      {metrics.tools.slice(0, 8).map(t => (
                        <tr key={t.name}>
                          <td className="px-2 py-1 text-foreground">{t.name}</td>
                          <td className="px-2 py-1 text-muted-foreground">{t.calls}</td>
                          <td className="px-2 py-1 text-emerald-700 dark:text-emerald-400">
                            {Math.round(t.hitRate * 100)}%
                          </td>
                          <td className="px-2 py-1 text-muted-foreground">{t.avgDurationMs}ms</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* 进程内分角色模型路由统计 */}
              {metrics.roleRouting.length > 0 && (
                <div className="overflow-x-auto rounded-md border border-border bg-background/85">
                  <table className="w-full text-left text-[11px]">
                    <thead className="border-b border-border bg-muted/40 text-[10px] text-muted-foreground">
                      <tr>
                        <th className="px-2 py-1.5 font-medium">Agent 角色</th>
                        <th className="px-2 py-1.5 font-medium">模型</th>
                        <th className="px-2 py-1.5 font-medium">成功率</th>
                        <th className="px-2 py-1.5 font-medium">均耗时</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60 font-mono">
                      {metrics.roleRouting.map(r => (
                        <tr key={r.role}>
                          <td className="px-2 py-1 text-foreground">{r.role}</td>
                          <td className="px-2 py-1 text-muted-foreground">{r.modelsUsed.join(', ') || '—'}</td>
                          <td className="px-2 py-1 text-emerald-700 dark:text-emerald-400">
                            {Math.round(r.successRate * 100)}%
                          </td>
                          <td className="px-2 py-1 text-muted-foreground">{r.avgDurationMs}ms</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* P5-4：基准回归趋势对比表（离线 / 真实模型漂移观测） */}
              {metrics.benchTrend.length > 0 ? (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[10.5px] text-muted-foreground">
                    <span className="font-medium text-foreground/85">基准回归历史（最近 {Math.min(6, metrics.benchTrend.length)} 次）</span>
                    <span className="font-mono text-[10px]">db/bench-history.jsonl</span>
                  </div>
                  <div className="overflow-x-auto rounded-md border border-border bg-background/85">
                    <table className="w-full text-left text-[11px]">
                      <thead className="border-b border-border bg-muted/40 text-[10px] text-muted-foreground">
                        <tr>
                          <th className="px-2 py-1.5 font-medium">模式 / 模型</th>
                          <th className="px-2 py-1.5 font-medium">通过率</th>
                          <th className="px-2 py-1.5 font-medium">总耗时</th>
                          <th className="px-2 py-1.5 text-right font-medium">时间</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/60 font-mono">
                        {metrics.benchTrend
                          .slice(-6)
                          .reverse()
                          .map((b, i) => {
                            const pct = Math.round(b.passRate * 100)
                            return (
                              <tr key={`${b.timestamp}-${i}`}>
                                <td className="px-2 py-1 text-foreground">
                                  <span
                                    className={
                                      b.mode === 'live'
                                        ? 'mr-1.5 rounded bg-violet-500/15 px-1 py-0.5 text-[9.5px] text-violet-700 dark:text-violet-300'
                                        : 'mr-1.5 rounded bg-muted px-1 py-0.5 text-[9.5px] text-muted-foreground'
                                    }
                                  >
                                    {b.mode}
                                  </span>
                                  <span className="text-[10.5px]">{b.model}</span>
                                </td>
                                <td className="px-2 py-1">
                                  <div className="flex items-center gap-1.5">
                                    <div className="h-1.5 w-14 overflow-hidden rounded-full bg-muted">
                                      <div
                                        className={pct >= 90 ? 'h-full bg-emerald-500' : pct >= 70 ? 'h-full bg-amber-500' : 'h-full bg-rose-500'}
                                        style={{ width: `${Math.max(4, Math.min(100, pct))}%` }}
                                      />
                                    </div>
                                    <span className="text-[10.5px] text-foreground">
                                      {b.passed}/{b.total} ({pct}%)
                                    </span>
                                  </div>
                                </td>
                                <td className="px-2 py-1 text-muted-foreground">
                                  {b.totalDurationMs >= 1000
                                    ? `${(b.totalDurationMs / 1000).toFixed(1)}s`
                                    : `${b.totalDurationMs}ms`}
                                </td>
                                <td className="px-2 py-1 text-right text-[10px] text-muted-foreground">
                                  {b.timestamp.slice(5, 16).replace('T', ' ')}
                                </td>
                              </tr>
                            )
                          })}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
                <div className="rounded-md border border-dashed border-border/80 bg-background/60 px-2.5 py-2 text-[10.5px] text-muted-foreground">
                  尚无基准趋势记录，可在终端执行 <code className="font-mono text-foreground">bun run eval:bench -- --record</code> 或加 <code className="font-mono text-foreground">--live</code> 写入模型对比基线。
                </div>
              )}
            </>
          )}

          {/* P4-4：复盘动态技能人机共治审核台 */}
          <RetrospectiveSkillsPanel />
        </div>
      )}
    </div>
  )
}
