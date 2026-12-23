'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  Copy,
  Download,
  LoaderCircle,
  Radar,
  Sparkles,
  X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import type { StandupOnePagerResult } from '@/lib/projects/risk-radar'

export function RiskRadarModal({
  open,
  staleDaysThreshold,
  onClose,
  onSelectProject,
}: {
  open: boolean
  staleDaysThreshold: number
  onClose: () => void
  onSelectProject: (projectId: string) => void
}) {
  const [view, setView] = useState<'radar' | 'standup'>('radar')
  const [loading, setLoading] = useState(false)
  const [aiLoading, setAiLoading] = useState(false)
  const [downloading, setDownloading] = useState<'md' | 'html' | null>(null)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [brief, setBrief] = useState<StandupOnePagerResult | null>(null)

  const loadFallback = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/projects/risk-radar?staleDays=${staleDaysThreshold}`)
      const data = await res.json().catch(() => null)
      if (!res.ok || !data?.ok || !data.brief) {
        setError(data?.error || '加载跨项目风险雷达失败')
        return
      }
      setBrief(data.brief as StandupOnePagerResult)
    } catch {
      setError('网络请求失败，请稍后重试')
    } finally {
      setLoading(false)
    }
  }, [staleDaysThreshold])

  useEffect(() => {
    if (!open) return
    void loadFallback()
  }, [open, loadFallback])

  if (!open) return null

  async function handleAiAnalyze() {
    setAiLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/projects/risk-radar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ staleDaysThreshold, useLlm: true, format: 'json' }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok || !data?.ok || !data.brief) {
        setError(data?.error || 'AI 研判失败，已保留规则速览')
        return
      }
      setBrief(data.brief as StandupOnePagerResult)
    } catch {
      setError('AI 研判请求失败，请稍后重试')
    } finally {
      setAiLoading(false)
    }
  }

  async function handleCopy() {
    if (!brief?.markdown) return
    await navigator.clipboard.writeText(brief.markdown).catch(() => undefined)
    setCopied(true)
    setTimeout(() => setCopied(false), 1800)
  }

  async function handleDownload(format: 'md' | 'html') {
    setDownloading(format)
    setError(null)
    try {
      const res = await fetch('/api/projects/risk-radar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ staleDaysThreshold, useLlm: false, format }),
      })
      if (!res.ok) {
        setError('导出站会一页纸失败')
        return
      }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `monday-standup-${new Date().toISOString().slice(0, 10)}.${format}`
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } finally {
      setDownloading(null)
    }
  }

  const healthMeta =
    brief?.portfolioHealth === 'critical'
      ? { label: '高风险预警', cls: 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300' }
      : brief?.portfolioHealth === 'watch'
        ? { label: '需重点关注', cls: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300' }
        : { label: '整体健康', cls: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[3px]">
      <div className="relative flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border-0 bg-white shadow-[0_16px_48px_-12px_rgba(16,24,40,0.22),0_0_0_1px_rgba(16,24,40,0.08)] dark:bg-[#151821] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.07),0_20px_56px_-12px_rgba(0,0,0,0.75),0_0_0_1px_rgba(255,255,255,0.09)]">
        {/* 顶栏 */}
        <div className="flex items-center justify-between border-b border-border/75 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex size-8 items-center justify-center rounded-lg bg-[#3b5bdb]/[0.08] text-[#3b5bdb] ring-1 ring-[#3b5bdb]/15 dark:bg-[#5c7cfa]/15 dark:text-[#91a7ff] dark:ring-[#5c7cfa]/25">
              <Radar className="size-4" />
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold tracking-tight text-foreground">AI 跨项目风险雷达 · 周一站会一页纸</h3>
                {brief && (
                  <span className={cn('rounded-full border px-2 py-0.5 text-[10px] font-medium', healthMeta.cls)}>
                    {healthMeta.label}
                  </span>
                )}
                {brief && (
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-white/10 dark:text-slate-300">
                    {brief.mode === 'llm' ? 'AI 研判' : '规则速览'}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-muted-foreground">聚合超期、阻塞、停滞与未评估风险，一键生成周一站会跟进一页纸</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex size-7 items-center justify-center rounded-lg text-muted-foreground transition hover:bg-slate-100 hover:text-foreground dark:hover:bg-white/10"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* 切换与 AI 按钮栏 */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/75 bg-slate-50/60 px-5 py-2.5 text-xs dark:border-white/[0.08] dark:bg-white/[0.02]">
          <div className="inline-flex rounded-lg border border-slate-200/80 bg-slate-100/75 p-0.5 dark:border-white/10 dark:bg-white/[0.04]">
            {([
              ['radar', '风险雷达视图'],
              ['standup', '周一站会一页纸'],
            ] as const).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setView(k)}
                className={cn(
                  'rounded-md px-3 py-1 text-[11px] transition',
                  view === k
                    ? 'bg-white font-semibold text-indigo-700 shadow-2xs ring-1 ring-indigo-500/15 dark:bg-white/15 dark:text-indigo-200'
                    : 'font-medium text-muted-foreground hover:text-foreground',
                )}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={loading || aiLoading || !brief || brief.radarItems.length === 0}
            onClick={() => void handleAiAnalyze()}
            className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-[#18181b] px-3 text-[11px] font-medium text-white shadow-[0_1px_2px_rgba(0,0,0,0.18),inset_0_1px_0_rgba(255,255,255,0.12)] transition hover:bg-[#27272a] disabled:opacity-50 dark:bg-[#4c6ef5] dark:hover:bg-[#5c7cfa] dark:shadow-[0_1px_2px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.18)]"
          >
            {aiLoading ? <LoaderCircle className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
            {aiLoading ? 'AI 研判中…' : 'AI 深度研判'}
          </button>
        </div>

        {/* 主体内容 */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {error && (
            <div className="mb-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          {loading ? (
            <div className="flex items-center justify-center gap-2 py-16 text-xs text-muted-foreground">
              <LoaderCircle className="size-4 animate-spin text-indigo-500" />
              正在扫描在研项目风险信号…
            </div>
          ) : brief ? (
            <div className="space-y-4">
              {/* 顶部核心判断 */}
              <div className="rounded-xl border border-indigo-500/20 bg-gradient-to-r from-indigo-500/[0.06] via-white to-teal-500/[0.05] px-4 py-3 text-xs leading-relaxed text-foreground dark:from-indigo-500/10 dark:via-card dark:to-teal-500/10">
                {brief.headline}
              </div>

              {/* KPI 行 */}
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                {[
                  { label: '在研项目', value: brief.stats.activeProjects, cls: 'text-foreground' },
                  { label: '风险项目', value: brief.stats.atRiskCount, cls: 'text-amber-600 dark:text-amber-300' },
                  { label: '高危项', value: brief.stats.highRiskCount, cls: brief.stats.highRiskCount > 0 ? 'text-rose-600 dark:text-rose-300' : 'text-emerald-600' },
                  { label: '超期交付', value: brief.stats.overdueCount, cls: brief.stats.overdueCount > 0 ? 'text-rose-600 dark:text-rose-300' : 'text-muted-foreground' },
                  { label: '阻塞/失败', value: brief.stats.blockedCount, cls: brief.stats.blockedCount > 0 ? 'text-rose-600 dark:text-rose-300' : 'text-muted-foreground' },
                  { label: `停滞≥${brief.staleDaysThreshold}天`, value: brief.stats.staleCount, cls: brief.stats.staleCount > 0 ? 'text-amber-600 dark:text-amber-300' : 'text-muted-foreground' },
                ].map(kpi => (
                  <div key={kpi.label} className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-2 dark:border-white/[0.08] dark:bg-white/[0.03]">
                    <div className="text-[10px] text-muted-foreground">{kpi.label}</div>
                    <div className={cn('mt-0.5 text-lg font-semibold tabular-nums', kpi.cls)}>{kpi.value}</div>
                  </div>
                ))}
              </div>

              {view === 'radar' ? (
                brief.radarItems.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-emerald-500/35 bg-emerald-500/[0.04] py-10 text-center text-xs text-emerald-700 dark:text-emerald-300">
                    当前所有在研项目均无超期、阻塞、停滞或待评估风险。
                  </div>
                ) : (
                  <div className="space-y-2">
                    {brief.radarItems.map(item => (
                      <div
                        key={item.id}
                        className="rounded-xl border border-slate-200/80 bg-white p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition hover:border-indigo-300/60 dark:border-white/[0.08] dark:bg-white/[0.02]"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={cn(
                                  'inline-flex h-5 min-w-[2.2rem] items-center justify-center rounded-full px-1.5 font-mono text-[10px] font-semibold tabular-nums',
                                  item.topSeverity === 'high'
                                    ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                    : item.topSeverity === 'medium'
                                      ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                      : 'bg-slate-100 text-slate-600 dark:bg-white/10 dark:text-slate-300',
                                )}
                                title="风险评分（0–100）"
                              >
                                {item.riskScore}
                              </span>
                              <span className="font-mono text-[10.5px] font-semibold text-indigo-600 dark:text-indigo-300">{item.code}</span>
                              <span className="text-xs font-semibold text-foreground">{item.name}</span>
                              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] text-slate-600 dark:bg-white/10 dark:text-slate-300">
                                {item.stageLabel}
                              </span>
                              {item.owner && (
                                <span className="text-[11px] text-muted-foreground">· {item.owner}</span>
                              )}
                            </div>

                            <div className="mt-1.5 flex flex-wrap gap-1.5">
                              {item.risks.map((r, ri) => (
                                <span
                                  key={ri}
                                  title={r.detail}
                                  className={cn(
                                    'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium',
                                    r.severity === 'high'
                                      ? 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                                      : r.severity === 'medium'
                                        ? 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                                        : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-300',
                                  )}
                                >
                                  <AlertTriangle className="size-2.5" />
                                  {r.label}
                                </span>
                              ))}
                            </div>

                            <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">
                              建议动作：<span className="text-foreground/90">{item.recommendedAction}</span>
                            </p>
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              onSelectProject(item.id)
                              onClose()
                            }}
                            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-slate-200/85 bg-white px-2.5 text-[11px] font-medium text-indigo-700 transition hover:border-indigo-300 hover:bg-indigo-50/60 dark:border-white/10 dark:bg-white/[0.04] dark:text-indigo-300"
                          >
                            打开项目
                            <ArrowUpRight className="size-3" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )
              ) : (
                <div className="space-y-3">
                  {/* 议题卡片 */}
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {brief.agenda.map((a, idx) => (
                      <div key={idx} className="rounded-xl border border-slate-200/80 bg-white p-3 dark:border-white/[0.08] dark:bg-white/[0.02]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-foreground">{idx + 1}. {a.topic}</span>
                          <span
                            className={cn(
                              'rounded-full px-2 py-0.5 text-[10px] font-medium',
                              a.priority === 'high'
                                ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                : a.priority === 'medium'
                                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                  : 'bg-slate-100 text-slate-600 dark:bg-white/10 dark:text-slate-300',
                            )}
                          >
                            {a.priority === 'high' ? '高优' : a.priority === 'medium' ? '关注' : '常规'}
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] text-muted-foreground">{a.summary}</p>
                        <p className="mt-1 text-[11px] font-medium text-indigo-700 dark:text-indigo-300">→ {a.action}</p>
                      </div>
                    ))}
                  </div>

                  {/* Markdown 一页纸预览 */}
                  <pre className="max-h-[42vh] overflow-auto rounded-xl border border-slate-200/80 bg-slate-50/60 p-4 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-slate-800 dark:border-white/[0.08] dark:bg-white/[0.02] dark:text-slate-200">
                    {brief.markdown}
                  </pre>
                </div>
              )}
            </div>
          ) : null}
        </div>

        {/* 底栏 */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/75 bg-slate-50/50 px-5 py-3 dark:border-white/[0.08] dark:bg-white/[0.02]">
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded-lg border border-slate-200/85 bg-white px-3 text-xs text-muted-foreground transition hover:bg-slate-50 dark:border-white/10 dark:bg-white/[0.04]"
          >
            关闭
          </button>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!brief}
              onClick={() => void handleCopy()}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200/85 bg-white px-3 text-xs font-medium transition hover:bg-slate-50 disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.04]"
            >
              {copied ? <Check className="size-3.5 text-emerald-600" /> : <Copy className="size-3.5" />}
              {copied ? '已复制站会一页纸' : '复制 Markdown'}
            </button>
            <button
              type="button"
              disabled={!brief || Boolean(downloading)}
              onClick={() => void handleDownload('md')}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200/85 bg-white px-3 text-xs font-medium transition hover:bg-slate-50 disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.04]"
            >
              {downloading === 'md' ? <LoaderCircle className="size-3.5 animate-spin" /> : <Download className="size-3.5" />}
              导出 .md
            </button>
            <button
              type="button"
              disabled={!brief || Boolean(downloading)}
              onClick={() => void handleDownload('html')}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#18181b] px-3.5 text-xs font-medium text-white shadow-[0_1px_2px_rgba(0,0,0,0.18),inset_0_1px_0_rgba(255,255,255,0.12)] transition hover:bg-[#27272a] disabled:opacity-50 dark:bg-[#4c6ef5] dark:hover:bg-[#5c7cfa] dark:shadow-[0_1px_2px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.18)]"
            >
              {downloading === 'html' ? <LoaderCircle className="size-3.5 animate-spin" /> : <Download className="size-3.5" />}
              导出 HTML 一页纸
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
