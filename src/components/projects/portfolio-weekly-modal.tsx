'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  Check,
  Copy,
  Download,
  FileText,
  LoaderCircle,
  Printer,
  RefreshCw,
  X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import type { PortfolioWeeklyReportResult } from '@/lib/projects/portfolio-weekly-report'

export function PortfolioWeeklyModal({
  open,
  projectIds,
  scopeLabel,
  onClose,
}: {
  open: boolean
  projectIds: string[]
  scopeLabel: string
  onClose: () => void
}) {
  const [rangeDays, setRangeDays] = useState(7)
  const [sanitizeForClient, setSanitizeForClient] = useState(true)
  const [maskClientTargetPairing, setMaskClientTargetPairing] = useState(true)
  const [title, setTitle] = useState('')
  const [loading, setLoading] = useState(false)
  const [downloading, setDownloading] = useState<'html' | 'md' | 'pdf' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [report, setReport] = useState<PortfolioWeeklyReportResult | null>(null)
  const [copied, setCopied] = useState(false)

  const loadReport = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/projects/portfolio-report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ids: projectIds,
          rangeDays,
          sanitizeForClient,
          maskClientTargetPairing,
          title: title.trim() || undefined,
          format: 'json',
        }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok || !data?.ok || !data.report) {
        setError(data?.error || '生成跨项目周报汇总失败')
        return
      }
      setReport(data.report as PortfolioWeeklyReportResult)
    } catch {
      setError('网络请求失败，请稍后重试')
    } finally {
      setLoading(false)
    }
  }, [projectIds, rangeDays, sanitizeForClient, maskClientTargetPairing, title])

  useEffect(() => {
    if (!open) return
    void loadReport()
  }, [open, rangeDays, sanitizeForClient, maskClientTargetPairing]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!open) return null

  async function handleCopy() {
    if (!report?.markdown) return
    await navigator.clipboard.writeText(report.markdown).catch(() => undefined)
    setCopied(true)
    setTimeout(() => setCopied(false), 1800)
  }

  async function handleDownload(format: 'html' | 'md' | 'pdf') {
    setDownloading(format)
    setError(null)
    try {
      const isPdfPreview = format === 'pdf'
      const res = await fetch('/api/projects/portfolio-report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ids: projectIds,
          rangeDays,
          sanitizeForClient,
          maskClientTargetPairing,
          title: title.trim() || undefined,
          format: isPdfPreview ? 'html' : format,
          preview: isPdfPreview,
        }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => null)
        setError(data?.error || '导出失败')
        return
      }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      if (isPdfPreview) {
        window.open(url, '_blank', 'noopener,noreferrer')
        setTimeout(() => URL.revokeObjectURL(url), 60_000)
        return
      }
      const a = document.createElement('a')
      a.href = url
      a.download = `portfolio-weekly-${new Date().toISOString().slice(0, 10)}.${format}`
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } finally {
      setDownloading(null)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[3px]">
      <div className="relative flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border-0 bg-white shadow-[0_16px_48px_-12px_rgba(16,24,40,0.22),0_0_0_1px_rgba(16,24,40,0.08)] dark:bg-[#151821] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.07),0_20px_56px_-12px_rgba(0,0,0,0.75),0_0_0_1px_rgba(255,255,255,0.09)]">
        {/* 顶栏 */}
        <div className="flex items-center justify-between border-b border-border/75 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex size-8 items-center justify-center rounded-lg bg-[#3b5bdb]/[0.08] text-[#3b5bdb] ring-1 ring-[#3b5bdb]/15 dark:bg-[#5c7cfa]/15 dark:text-[#91a7ff] dark:ring-[#5c7cfa]/25">
              <FileText className="size-4" />
            </span>
            <div>
              <h3 className="text-sm font-semibold tracking-tight text-foreground">跨项目周报汇总</h3>
              <p className="text-[11px] text-muted-foreground">范围：{scopeLabel}</p>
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

        {/* 控制条 */}
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200/75 bg-slate-50/60 px-5 py-2.5 text-xs dark:border-white/[0.08] dark:bg-white/[0.02]">
          <div className="inline-flex rounded-lg border border-slate-200/80 bg-slate-100/75 p-0.5 dark:border-white/10 dark:bg-white/[0.04]">
            {([
              [7, '近 7 天'],
              [14, '近 14 天'],
              [30, '近 30 天'],
              [0, '全周期'],
            ] as const).map(([days, label]) => (
              <button
                key={days}
                type="button"
                onClick={() => setRangeDays(days)}
                className={cn(
                  'rounded-md px-2.5 py-1 text-[11px] transition',
                  rangeDays === days
                    ? 'bg-white font-semibold text-indigo-700 shadow-2xs ring-1 ring-indigo-500/15 dark:bg-white/15 dark:text-indigo-200'
                    : 'font-medium text-muted-foreground hover:text-foreground',
                )}
              >
                {label}
              </button>
            ))}
          </div>

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200/85 bg-white px-2.5 py-1 text-[11px] text-foreground dark:border-white/10 dark:bg-white/[0.04]">
            <input
              type="checkbox"
              checked={sanitizeForClient}
              onChange={e => setSanitizeForClient(e.target.checked)}
              className="size-3.5 accent-indigo-600"
            />
            对外脱敏口径
          </label>

          <label
            title="保密红线：汇总表中隐藏具体客户与具体靶点的一一对应关系"
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200/85 bg-white px-2.5 py-1 text-[11px] text-foreground dark:border-white/10 dark:bg-white/[0.04]"
          >
            <input
              type="checkbox"
              checked={maskClientTargetPairing}
              onChange={e => setMaskClientTargetPairing(e.target.checked)}
              className="size-3.5 accent-indigo-600"
            />
            客户-靶点保密脱敏
          </label>

          <input
            value={title}
            onChange={e => setTitle(e.target.value)}
            placeholder="自定义周报标题（选填）"
            className="h-7 min-w-[180px] flex-1 rounded-lg border border-slate-200/85 bg-white px-2.5 text-[11px] outline-none transition focus:border-indigo-400/70 focus:ring-2 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/[0.04]"
          />

          <button
            type="button"
            disabled={loading}
            onClick={() => void loadReport()}
            className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200/85 bg-white px-2.5 text-[11px] font-medium transition hover:bg-slate-50 disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.04]"
          >
            <RefreshCw className={cn('size-3', loading && 'animate-spin')} />
            重新生成
          </button>
        </div>

        {/* 内容区 */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {error && (
            <div className="mb-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          {loading ? (
            <div className="flex items-center justify-center gap-2 py-16 text-xs text-muted-foreground">
              <LoaderCircle className="size-4 animate-spin text-indigo-500" />
              正在汇总多项目进展、阶段分布与关键节点…
            </div>
          ) : report ? (
            <div className="space-y-3.5">
              {/* 指标卡片 */}
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
                {[
                  { label: '涵盖项目', value: report.stats.projectCount, tone: 'text-foreground' },
                  { label: '平均进度', value: `${report.stats.avgProgress}%`, tone: 'text-indigo-600 dark:text-indigo-300' },
                  { label: '高优先项目', value: report.stats.highPriorityCount, tone: 'text-amber-600 dark:text-amber-300' },
                  { label: '本期节点', value: report.stats.milestoneCountInWindow, tone: 'text-teal-600 dark:text-teal-300' },
                  { label: '含风险项目', value: report.stats.riskProjectCount, tone: report.stats.riskProjectCount > 0 ? 'text-rose-600 dark:text-rose-300' : 'text-emerald-600 dark:text-emerald-300' },
                ].map(kpi => (
                  <div key={kpi.label} className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-2.5 dark:border-white/[0.08] dark:bg-white/[0.03]">
                    <div className="text-[10.5px] text-muted-foreground">{kpi.label}</div>
                    <div className={cn('mt-0.5 text-lg font-semibold tabular-nums', kpi.tone)}>{kpi.value}</div>
                  </div>
                ))}
              </div>

              {/* 阶段分布胶囊 */}
              {report.stageBreakdown.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="font-medium text-muted-foreground">阶段分布：</span>
                  {report.stageBreakdown.map(s => (
                    <span key={s.stage} className="rounded-full border border-indigo-500/20 bg-indigo-500/[0.06] px-2.5 py-0.5 font-medium text-indigo-700 dark:text-indigo-300">
                      {s.label} · {s.count}
                    </span>
                  ))}
                </div>
              )}

              {/* Markdown 预览 */}
              <pre className="max-h-[46vh] overflow-auto rounded-xl border border-slate-200/80 bg-slate-50/60 p-4 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-slate-800 dark:border-white/[0.08] dark:bg-white/[0.02] dark:text-slate-200">
                {report.markdown}
              </pre>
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
              disabled={!report}
              onClick={() => void handleCopy()}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200/85 bg-white px-3 text-xs font-medium transition hover:bg-slate-50 disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.04]"
            >
              {copied ? <Check className="size-3.5 text-emerald-600" /> : <Copy className="size-3.5" />}
              {copied ? '已复制 Markdown' : '复制 Markdown'}
            </button>
            <button
              type="button"
              disabled={!report || Boolean(downloading)}
              onClick={() => void handleDownload('md')}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200/85 bg-white px-3 text-xs font-medium transition hover:bg-slate-50 disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.04]"
            >
              {downloading === 'md' ? <LoaderCircle className="size-3.5 animate-spin" /> : <Download className="size-3.5" />}
              导出 .md
            </button>
            <button
              type="button"
              disabled={!report || Boolean(downloading)}
              onClick={() => void handleDownload('html')}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200/85 bg-white px-3 text-xs font-medium transition hover:bg-slate-50 disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.04]"
            >
              {downloading === 'html' ? <LoaderCircle className="size-3.5 animate-spin" /> : <Download className="size-3.5" />}
              下载 HTML
            </button>
            <button
              type="button"
              disabled={!report || Boolean(downloading)}
              onClick={() => void handleDownload('pdf')}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#18181b] px-3.5 text-xs font-medium text-white shadow-[0_1px_2px_rgba(0,0,0,0.18),inset_0_1px_0_rgba(255,255,255,0.12)] transition hover:bg-[#27272a] disabled:opacity-50 dark:bg-[#4c6ef5] dark:hover:bg-[#5c7cfa] dark:shadow-[0_1px_2px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.18)]"
            >
              {downloading === 'pdf' ? <LoaderCircle className="size-3.5 animate-spin" /> : <Printer className="size-3.5" />}
              打印 / 存 PDF
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
