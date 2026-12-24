'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Download,
  LoaderCircle,
  RefreshCw,
  TrendingDown,
  TrendingUp,
} from 'lucide-react'
import {
  calibrationDriftToCsv,
  type CalibrationDriftReport,
} from '@/lib/projects/calibration-drift'
import type { ProjectBusinessScope } from '@/lib/projects/constants'
import { cn } from '@/lib/utils'

const FAILURE_LABELS: Record<string, string> = {
  no_expression: '无表达/低表达',
  insoluble: '包涵体/不可溶',
  proteolysis: '蛋白降解',
  aggregation: '聚集不均一',
  preferred_orientation: '优势取向',
  ice_thickness: '冰层异常',
  flexibility: '构象柔性',
  ligand_dissociation: '配体解离',
}

export function CalibrationDriftPanel({
  onSelectProject,
  businessType = 'all',
}: {
  onSelectProject?: (id: string) => void
  businessType?: ProjectBusinessScope
}) {
  const [data, setData] = useState<CalibrationDriftReport | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const loadReport = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const qs = businessType !== 'all' ? `?businessType=${encodeURIComponent(businessType)}` : ''
      const res = await fetch(`/api/projects/calibration-drift${qs}`)
      const json = await res.json()
      if (!res.ok || !json?.ok) {
        setError(json?.error || '加载评估误差校准报告失败')
        return
      }
      setData(json as CalibrationDriftReport)
    } catch {
      setError('网络请求异常，请稍后重试')
    } finally {
      setLoading(false)
    }
  }, [businessType])

  useEffect(() => {
    void loadReport()
  }, [loadReport])

  function handleExportCsv() {
    if (!data || data.records.length === 0) return
    const csv = '\uFEFF' + calibrationDriftToCsv(data)
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `calibration-drift-${new Date().toISOString().slice(0, 10)}.csv`
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
  }

  const s = data?.summary

  return (
    <section className="te-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/[0.1] text-amber-600 dark:bg-amber-500/15 dark:text-amber-400">
            <Activity className="size-3.5" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="text-[13px] font-semibold tracking-[-0.01em] text-[#111318] dark:text-[#f3f4f6]">
                评估预测 vs 实测误差校准仪 · Calibration Drift
              </h4>
              {s && s.pairedCount > 0 && (
                <span
                  className={cn(
                    'rounded-md px-1.5 py-0.5 text-[10.5px] font-medium',
                    s.biasDirection === 'overconfident'
                      ? 'bg-rose-500/10 text-rose-700 dark:text-rose-300'
                      : s.biasDirection === 'underconfident'
                        ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : 'bg-[#f2f3f6] text-[#646b7a] dark:bg-[#0d0f15] dark:text-[#98a0b0]',
                  )}
                >
                  {s.biasDirection === 'overconfident'
                    ? '模型偏乐观'
                    : s.biasDirection === 'underconfident'
                      ? '模型偏保守'
                      : s.biasDirection === 'calibrated'
                        ? '校准良好'
                        : '样本积累中'}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-[11px] text-[#646b7a] dark:text-[#8e96a6]">
              自动比对立项评估得分与最终湿实验/电镜实测结果，持续暴露打分模型的系统性偏差与高分踩坑盲区
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={!data || data.records.length === 0}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-border/80 bg-white px-2.5 text-[11px] font-medium text-foreground/85 transition hover:bg-[#f2f3f6] disabled:opacity-45 dark:bg-[#0d0f15] dark:hover:bg-[#1e222e]"
          >
            <Download className="size-3.5" />
            导出 CSV
          </button>
          <button
            type="button"
            onClick={() => void loadReport()}
            disabled={loading}
            title="刷新校准统计"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border/80 bg-white text-muted-foreground transition hover:bg-[#f2f3f6] hover:text-foreground disabled:opacity-50 dark:bg-[#0d0f15] dark:hover:bg-[#1e222e]"
          >
            <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
          </button>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
          <LoaderCircle className="size-4 animate-spin" />
          正在计算预测与实测校准偏差…
        </div>
      ) : error ? (
        <div className="mt-3 flex items-center gap-2 rounded-lg border border-rose-500/25 bg-rose-500/[0.07] px-3 py-2.5 text-xs text-rose-700 dark:text-rose-300">
          <AlertTriangle className="size-3.5 shrink-0" />
          {error}
        </div>
      ) : !data || data.summary.pairedCount === 0 ? (
        <div className="mt-3 rounded-lg bg-[#f8f9fb] px-4 py-6 text-center text-xs text-muted-foreground ring-1 ring-black/[0.045] dark:bg-[#0d0f15] dark:ring-white/[0.06]">
          暂无同时具备「已完成靶点评估打分」与「湿实验/电镜实测结论」的配对项目。在项目工作台关联评估任务并回流实测结果后，将自动生成校准曲线。
        </div>
      ) : (
        <div className="mt-3.5 space-y-3.5">
          {/* 4 项核心校准指标 */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-lg bg-[#f8f9fb] p-3 ring-1 ring-black/[0.05] dark:bg-[#0d0f15] dark:ring-white/[0.06]">
              <div className="text-[10.5px] text-muted-foreground">配对样本项目</div>
              <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-foreground">
                {data.summary.pairedCount}
              </div>
              <div className="mt-0.5 text-[10px] text-muted-foreground">
                高分踩坑 {data.summary.overconfidentFailureCount} · 低分翻盘 {data.summary.underconfidentWinCount}
              </div>
            </div>

            <div className="rounded-lg bg-[#f8f9fb] p-3 ring-1 ring-black/[0.05] dark:bg-[#0d0f15] dark:ring-white/[0.06]">
              <div className="text-[10.5px] text-muted-foreground">校准误差 ECE</div>
              <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-foreground">
                {data.summary.ecePct}%
              </div>
              <div className="mt-0.5 text-[10px] text-muted-foreground">越接近 0% 越准</div>
            </div>

            <div className="rounded-lg bg-[#f8f9fb] p-3 ring-1 ring-black/[0.05] dark:bg-[#0d0f15] dark:ring-white/[0.06]">
              <div className="text-[10.5px] text-muted-foreground">Brier Score</div>
              <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-foreground">
                {data.summary.brierScore}
              </div>
              <div className="mt-0.5 text-[10px] text-muted-foreground">0 完美 · 0.25 随机</div>
            </div>

            <div className="rounded-lg bg-[#f8f9fb] p-3 ring-1 ring-black/[0.05] dark:bg-[#0d0f15] dark:ring-white/[0.06]">
              <div className="text-[10.5px] text-muted-foreground">系统性平均偏差</div>
              <div
                className={cn(
                  'mt-1 font-mono text-xl font-semibold tabular-nums',
                  (data.summary.meanBiasPct ?? 0) <= -8
                    ? 'text-rose-600 dark:text-rose-400'
                    : (data.summary.meanBiasPct ?? 0) >= 8
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-foreground',
                )}
              >
                {(data.summary.meanBiasPct ?? 0) > 0 ? '+' : ''}
                {data.summary.meanBiasPct}%
              </div>
              <div className="mt-0.5 text-[10px] text-muted-foreground">负值偏乐观 · 正值偏保守</div>
            </div>
          </div>

          {/* 校准诊断建议 */}
          {data.insights.length > 0 && (
            <div className="space-y-1">
              {data.insights.map((ins, i) => (
                <div
                  key={i}
                  className="rounded-md bg-[#f6f7fa] px-2.5 py-1.5 text-[11px] text-foreground/85 ring-1 ring-black/[0.045] dark:bg-[#0d0f15] dark:ring-white/[0.06]"
                >
                  {ins}
                </div>
              ))}
            </div>
          )}

          {/* 分档校准条 + 蛋白家族偏差榜 */}
          <div className="grid gap-3.5 lg:grid-cols-2">
            <div className="rounded-lg bg-[#fafafb] p-3 ring-1 ring-black/[0.05] dark:bg-[#0d0f15] dark:ring-white/[0.06]">
              <div className="mb-2.5 flex items-center justify-between text-[11.5px] font-semibold text-foreground">
                <span>预测分档 vs 实测胜率</span>
                <span className="font-normal text-[10px] text-muted-foreground">灰条=预测均值 · 彩条=实测胜率</span>
              </div>
              <div className="space-y-2.5">
                {data.buckets.map(b => (
                  <div key={b.key} className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-foreground/90">{b.label}</span>
                      {b.sampleCount === 0 ? (
                        <span className="font-mono text-[10px] text-muted-foreground">n=0</span>
                      ) : (
                        <span className="font-mono text-[10.5px] tabular-nums text-muted-foreground">
                          n={b.sampleCount} · 预 {b.avgPredictedPct}% / 实 {b.actualWinRatePct}% (
                          <span
                            className={cn(
                              b.driftPct <= -10
                                ? 'text-rose-600 dark:text-rose-400'
                                : b.driftPct >= 10
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : '',
                            )}
                          >
                            {b.driftPct > 0 ? '+' : ''}
                            {b.driftPct}%
                          </span>
                          )
                        </span>
                      )}
                    </div>
                    {b.sampleCount > 0 && (
                      <div className="space-y-1">
                        <div className="h-1.5 overflow-hidden rounded-full bg-black/[0.06] dark:bg-white/[0.08]">
                          <div
                            className="h-full rounded-full bg-slate-400/70"
                            style={{ width: `${Math.max(3, b.avgPredictedPct)}%` }}
                          />
                        </div>
                        <div className="h-1.5 overflow-hidden rounded-full bg-black/[0.06] dark:bg-white/[0.08]">
                          <div
                            className={cn(
                              'h-full rounded-full',
                              b.driftPct <= -15
                                ? 'bg-rose-500/80'
                                : b.driftPct >= 15
                                  ? 'bg-emerald-500/80'
                                  : 'bg-[#3b5bdb]/85',
                            )}
                            style={{ width: `${Math.max(3, b.actualWinRatePct)}%` }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-lg bg-[#fafafb] p-3 ring-1 ring-black/[0.05] dark:bg-[#0d0f15] dark:ring-white/[0.06]">
              <div className="mb-2.5 flex items-center justify-between text-[11.5px] font-semibold text-foreground">
                <span>蛋白家族预测偏差榜</span>
                <span className="font-normal text-[10px] text-muted-foreground">识别系统性高估盲区</span>
              </div>
              <div className="space-y-1.5">
                {data.byFamily.map(f => (
                  <div
                    key={f.family}
                    className="flex items-center justify-between rounded-md bg-white px-2.5 py-1.5 text-[11px] ring-1 ring-black/[0.045] dark:bg-[#151821] dark:ring-white/[0.06]"
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="font-medium text-foreground">{f.familyLabel}</span>
                      <span className="font-mono text-[10px] text-muted-foreground">n={f.sampleCount}</span>
                      {f.lowConfidence && (
                        <span className="rounded bg-black/[0.05] px-1 text-[9.5px] text-muted-foreground dark:bg-white/[0.08]">
                          样本少
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 font-mono text-[10.5px] tabular-nums">
                      <span className="text-muted-foreground">
                        {f.avgPredictedPct}% → {f.actualWinRatePct}%
                      </span>
                      <span
                        className={cn(
                          'rounded px-1.5 py-0.5 font-semibold',
                          f.biasPct <= -15
                            ? 'bg-rose-500/10 text-rose-700 dark:text-rose-300'
                            : f.biasPct >= 15
                              ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                              : 'bg-black/[0.045] text-muted-foreground dark:bg-white/[0.07]',
                        )}
                      >
                        {f.biasPct > 0 ? '+' : ''}
                        {f.biasPct}%
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* 典型偏差案例（高分踩坑 / 低分翻盘） */}
          {data.outliers.length > 0 && (
            <div>
              <div className="mb-2 text-[11.5px] font-semibold text-foreground">
                典型偏差复盘清单（高分踩坑 / 低分翻盘）
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {data.outliers.map(item => (
                  <div
                    key={item.projectId}
                    className="flex flex-col justify-between gap-1.5 rounded-lg border border-border/70 bg-white px-3 py-2 text-[11px] dark:bg-[#151821]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        {item.kind === 'overconfident_failure' ? (
                          <span className="inline-flex items-center gap-0.5 rounded bg-rose-500/10 px-1.5 py-0.5 text-[10px] font-medium text-rose-700 dark:text-rose-300">
                            <TrendingDown className="size-3" /> 高分踩坑
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-0.5 rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                            <TrendingUp className="size-3" /> 低分翻盘
                          </span>
                        )}
                        <span className="font-mono font-semibold text-foreground">{item.projectCode}</span>
                        <span className="text-[10.5px] text-muted-foreground">{item.familyLabel}</span>
                      </div>

                      {onSelectProject && (
                        <button
                          type="button"
                          onClick={() => onSelectProject(item.projectId)}
                          className="inline-flex items-center gap-0.5 text-[10.5px] font-medium text-[#3b5bdb] hover:underline dark:text-[#91a7ff]"
                        >
                          查看 <ArrowUpRight className="size-3" />
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 font-mono text-[10.5px] text-muted-foreground">
                      <span>预测 {item.predictedScore} 分</span>
                      <span>→ 实测 {item.actualOutcome === 'succeeded' ? '成功' : '受阻/失败'}</span>
                      {item.bestResolutionA !== null && <span>· {item.bestResolutionA} Å</span>}
                    </div>

                    {item.failureTags.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {item.failureTags.map(t => (
                          <span
                            key={t}
                            className="rounded bg-rose-500/10 px-1.5 py-0.5 text-[10px] text-rose-700 dark:text-rose-300"
                          >
                            {FAILURE_LABELS[t] ?? t}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
