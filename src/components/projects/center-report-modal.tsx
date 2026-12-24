'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  BarChart3,
  Check,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  LoaderCircle,
  Printer,
  RefreshCw,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import type { CenterStatsReportResult } from '@/lib/projects/center-stats-report'

interface CenterReportApiResponse {
  ok: boolean
  error?: string
  availableYears?: number[]
  totalProjectPool?: number
  report?: CenterStatsReportResult
}

export function CenterReportModal({
  open,
  onClose,
}: {
  open: boolean
  onClose: () => void
}) {
  const currentYear = new Date().getFullYear()
  const [year, setYear] = useState<number>(currentYear)
  const [quarter, setQuarter] = useState<0 | 1 | 2 | 3 | 4>(0)
  const [enableCompare, setEnableCompare] = useState<boolean>(true)
  const [maskClientTargetPairing, setMaskClientTargetPairing] = useState<boolean>(true)
  const [customTitle, setCustomTitle] = useState<string>('')
  const [methodDevelopment, setMethodDevelopment] = useState<string>('')
  const [processOptimization, setProcessOptimization] = useState<string>('')
  const [teamTraining, setTeamTraining] = useState<string>('')

  const [activeView, setActiveView] = useState<'visual' | 'markdown'>('visual')
  const [availableYears, setAvailableYears] = useState<number[]>([currentYear, currentYear - 1])
  const [totalProjectPool, setTotalProjectPool] = useState<number>(0)
  const [report, setReport] = useState<CenterStatsReportResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [downloading, setDownloading] = useState<'md' | 'csv' | 'html' | 'pdf' | null>(null)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const buildPayload = useCallback(
    (extra?: { format?: string; preview?: boolean }) => ({
      year,
      quarter,
      compareYear: enableCompare ? year - 1 : null,
      maskClientTargetPairing,
      title: customTitle.trim() || undefined,
      highlights:
        methodDevelopment.trim() || processOptimization.trim() || teamTraining.trim()
          ? {
              methodDevelopment: methodDevelopment.trim() || undefined,
              processOptimization: processOptimization.trim() || undefined,
              teamTraining: teamTraining.trim() || undefined,
            }
          : undefined,
      format: extra?.format ?? 'json',
      preview: extra?.preview === true,
    }),
    [
      year,
      quarter,
      enableCompare,
      maskClientTargetPairing,
      customTitle,
      methodDevelopment,
      processOptimization,
      teamTraining,
    ],
  )

  const loadReport = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/projects/center-report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildPayload({ format: 'json' })),
      })
      const data = (await res.json().catch(() => null)) as CenterReportApiResponse | null
      if (!res.ok || !data?.ok || !data.report) {
        setError(data?.error || '生成中心交付统计报表失败')
        return
      }
      setReport(data.report)
      if (Array.isArray(data.availableYears) && data.availableYears.length > 0) {
        setAvailableYears(data.availableYears)
      }
      if (typeof data.totalProjectPool === 'number') {
        setTotalProjectPool(data.totalProjectPool)
      }
    } catch {
      setError('网络请求失败，请稍后重试')
    } finally {
      setLoading(false)
    }
  }, [buildPayload])

  useEffect(() => {
    if (!open) return
    void loadReport()
  }, [open, year, quarter, enableCompare, maskClientTargetPairing]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!open) return null

  async function handleCopy() {
    if (!report?.markdown) return
    await navigator.clipboard.writeText(report.markdown).catch(() => undefined)
    setCopied(true)
    setTimeout(() => setCopied(false), 1800)
  }

  async function handleExport(mode: 'md' | 'csv' | 'html' | 'pdf') {
    setDownloading(mode)
    setError(null)
    try {
      const isPdf = mode === 'pdf'
      const res = await fetch('/api/projects/center-report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          buildPayload({
            format: isPdf ? 'html' : mode,
            preview: isPdf,
          }),
        ),
      })
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null
        setError(data?.error || '导出报表失败')
        return
      }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      if (isPdf) {
        window.open(url, '_blank', 'noopener,noreferrer')
        setTimeout(() => URL.revokeObjectURL(url), 60_000)
        return
      }
      const periodSlug = `${year}${quarter ? `-Q${quarter}` : ''}`
      const a = document.createElement('a')
      a.href = url
      a.download = `center-delivery-stats-${periodSlug}.${mode}`
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } catch {
      setError('导出请求异常，请稍后重试')
    } finally {
      setDownloading(null)
    }
  }

  const formatDelta = (delta: number | null | undefined) => {
    if (delta == null) return null
    return `${delta >= 0 ? '+' : ''}${delta}%`
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[3px]">
      <div className="relative flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border-0 bg-white shadow-[0_16px_48px_-12px_rgba(16,24,40,0.22),0_0_0_1px_rgba(16,24,40,0.08)] dark:bg-[#151821] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.07),0_20px_56px_-12px_rgba(0,0,0,0.75),0_0_0_1px_rgba(255,255,255,0.09)]">
        {/* 顶栏 */}
        <div className="flex items-center justify-between border-b border-border/75 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex size-8 items-center justify-center rounded-lg bg-[#3b5bdb]/[0.08] text-[#3b5bdb] ring-1 ring-[#3b5bdb]/15 dark:bg-[#5c7cfa]/15 dark:text-[#91a7ff] dark:ring-[#5c7cfa]/25">
              <BarChart3 className="size-4" />
            </span>
            <div>
              <h3 className="text-sm font-semibold tracking-tight text-foreground">
                电镜中心季度 / 年度交付统计与脱敏汇总
              </h3>
              <p className="text-[11px] text-muted-foreground">
                四段式标准汇报 · SPA 严格剔除 TOMO/负染 · 主责与参与双口径
                {totalProjectPool > 0 ? ` · 项目库共 ${totalProjectPool} 条` : ''}
              </p>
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

        {/* 筛选与口径控制条 */}
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200/75 bg-slate-50/60 px-5 py-2.5 text-xs dark:border-white/[0.08] dark:bg-white/[0.02]">
          <select
            value={year}
            onChange={e => setYear(Number(e.target.value))}
            className="h-7 rounded-lg border border-slate-200/85 bg-white px-2 text-[11.5px] font-semibold tabular-nums text-foreground outline-none focus:border-[#3b5bdb] dark:border-white/10 dark:bg-white/[0.04]"
          >
            {availableYears.map(y => (
              <option key={y} value={y}>
                {y} 年
              </option>
            ))}
          </select>

          <div className="inline-flex rounded-lg border border-slate-200/80 bg-slate-100/75 p-0.5 dark:border-white/10 dark:bg-white/[0.04]">
            {(
              [
                [0, '全年'],
                [1, 'Q1'],
                [2, 'Q2'],
                [3, 'Q3'],
                [4, 'Q4'],
              ] as const
            ).map(([q, label]) => (
              <button
                key={q}
                type="button"
                onClick={() => setQuarter(q)}
                className={cn(
                  'rounded-md px-2.5 py-1 text-[11px] transition',
                  quarter === q
                    ? 'bg-white font-semibold text-[#3b5bdb] shadow-2xs ring-1 ring-[#3b5bdb]/15 dark:bg-white/15 dark:text-[#91a7ff]'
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
              checked={enableCompare}
              onChange={e => setEnableCompare(e.target.checked)}
              className="size-3.5 accent-[#3b5bdb]"
            />
            同比 {year - 1} 年
          </label>

          <label
            title="保密红线：合作单位仅按分类聚合展示，严禁与具体靶点名称配对"
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/[0.06] px-2.5 py-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300"
          >
            <input
              type="checkbox"
              checked={maskClientTargetPairing}
              onChange={e => setMaskClientTargetPairing(e.target.checked)}
              className="size-3.5 accent-emerald-600"
            />
            <ShieldCheck className="size-3.5" />
            客户-靶点保密脱敏
          </label>

          <div className="ml-auto flex items-center gap-1.5">
            <div className="inline-flex rounded-lg border border-slate-200/80 bg-slate-100/75 p-0.5 dark:border-white/10 dark:bg-white/[0.04]">
              <button
                type="button"
                onClick={() => setActiveView('visual')}
                className={cn(
                  'rounded-md px-2.5 py-1 text-[11px] transition',
                  activeView === 'visual'
                    ? 'bg-white font-semibold text-foreground shadow-2xs dark:bg-white/15'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                可视化总览
              </button>
              <button
                type="button"
                onClick={() => setActiveView('markdown')}
                className={cn(
                  'rounded-md px-2.5 py-1 text-[11px] transition',
                  activeView === 'markdown'
                    ? 'bg-white font-semibold text-foreground shadow-2xs dark:bg-white/15'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                Markdown 预览
              </button>
            </div>
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadReport()}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200/85 bg-white px-2.5 text-[11px] font-medium transition hover:bg-slate-50 disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.04]"
            >
              <RefreshCw className={cn('size-3', loading && 'animate-spin')} />
              刷新统计
            </button>
          </div>
        </div>

        {/* 主体内容区 */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {error && (
            <div className="mb-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          {loading && !report ? (
            <div className="flex items-center justify-center gap-2 py-16 text-xs text-muted-foreground">
              <LoaderCircle className="size-4 animate-spin text-[#3b5bdb]" />
              正在按交付日期聚合年度/季度数据与双口径团队统计…
            </div>
          ) : report ? (
            <div className="space-y-4">
              {/* 顶部 4 栏 KPI 带 */}
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                {[
                  {
                    label: '本期总交付项数',
                    value: `${report.overview.totalDeliveredItems}`,
                    hint: formatDelta(report.yoy.totalDeltaPct)
                      ? `同比 ${formatDelta(report.yoy.totalDeltaPct)} · 对外 ${report.overview.externalItems} / 内部 ${report.overview.internalItems}`
                      : `对外 ${report.overview.externalItems} / 内部 ${report.overview.internalItems}`,
                    tone: 'text-foreground',
                  },
                  {
                    label: 'SPA 高分辨交付',
                    value: `${report.overview.spaItems}`,
                    hint: `不含 TOMO (${report.overview.tomoItems}) 与负染`,
                    tone: 'text-[#3b5bdb] dark:text-[#91a7ff]',
                  },
                  {
                    label: '表征 / 筛选 / 负染',
                    value: `${report.overview.screeningNsemItems}`,
                    hint: formatDelta(report.yoy.screeningDeltaPct)
                      ? `独立口径 · 同比 ${formatDelta(report.yoy.screeningDeltaPct)}`
                      : '独立统计口径',
                    tone: 'text-teal-600 dark:text-teal-400',
                  },
                  {
                    label: '平均交付周期',
                    value:
                      report.overview.avgCycleDays != null
                        ? `${report.overview.avgCycleDays} 天`
                        : '—',
                    hint: `当前在研管线 ${report.overview.activePipelineProjects} 项`,
                    tone: 'text-amber-600 dark:text-amber-400',
                  },
                ].map(kpi => (
                  <div
                    key={kpi.label}
                    className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5 dark:border-white/[0.08] dark:bg-white/[0.03]"
                  >
                    <div className="text-[10.5px] text-muted-foreground">{kpi.label}</div>
                    <div className={cn('mt-0.5 text-xl font-bold tabular-nums', kpi.tone)}>
                      {kpi.value}
                    </div>
                    <div className="mt-0.5 truncate text-[10.5px] text-muted-foreground">
                      {kpi.hint}
                    </div>
                  </div>
                ))}
              </div>

              {activeView === 'markdown' ? (
                <pre className="max-h-[48vh] overflow-auto rounded-xl border border-slate-200/80 bg-slate-50/60 p-4 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-slate-800 dark:border-white/[0.08] dark:bg-white/[0.02] dark:text-slate-200">
                  {report.markdown}
                </pre>
              ) : (
                <div className="space-y-4">
                  {/* 1. 季度拆解与表征/负染矩阵 */}
                  <div className="rounded-xl border border-slate-200/80 bg-white p-3.5 dark:border-white/[0.08] dark:bg-white/[0.02]">
                    <div className="mb-2 flex items-center justify-between">
                      <h4 className="text-xs font-semibold text-foreground">
                        {report.year} 年季度交付与表征 / 筛选 / 负染（NS-EM）分布
                      </h4>
                      <span className="text-[10.5px] text-muted-foreground">
                        按实际交付日期归属
                      </span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-[11.5px] tabular-nums">
                        <thead>
                          <tr className="border-b border-slate-200/80 text-[10.5px] text-muted-foreground dark:border-white/[0.08]">
                            <th className="py-1.5 pr-3 font-medium">季度</th>
                            <th className="py-1.5 px-2 text-right font-medium">SPA 高分辨</th>
                            <th className="py-1.5 px-2 text-right font-medium">TOMO</th>
                            <th className="py-1.5 px-2 text-right font-medium">负染/筛选/表征</th>
                            <th className="py-1.5 px-2 text-right font-medium">负染覆盖客户</th>
                            <th className="py-1.5 pl-2 text-right font-medium">季度合计</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-white/[0.05]">
                          {report.quarterlyBreakdown.map(q => (
                            <tr
                              key={q.quarter}
                              className={cn(
                                quarter === q.quarter && 'bg-[#3b5bdb]/[0.04] dark:bg-[#5c7cfa]/10',
                              )}
                            >
                              <td className="py-1.5 pr-3 font-medium text-foreground">{q.label}</td>
                              <td className="py-1.5 px-2 text-right font-medium text-[#3b5bdb] dark:text-[#91a7ff]">
                                {q.spaItems}
                              </td>
                              <td className="py-1.5 px-2 text-right text-muted-foreground">
                                {q.tomoItems}
                              </td>
                              <td className="py-1.5 px-2 text-right font-medium text-teal-600 dark:text-teal-400">
                                {q.screeningNsemItems}
                              </td>
                              <td className="py-1.5 px-2 text-right text-muted-foreground">
                                {q.screeningClientCount} 家
                              </td>
                              <td className="py-1.5 pl-2 text-right font-semibold text-foreground">
                                {q.totalItems}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* 2. 合作单位分类脱敏聚合 + 3. 团队交付双口径 */}
                  <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
                    <div className="rounded-xl border border-slate-200/80 bg-white p-3.5 dark:border-white/[0.08] dark:bg-white/[0.02]">
                      <div className="mb-2 flex items-center justify-between">
                        <h4 className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                          <ShieldCheck className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                          代表性合作单位分类（脱敏聚合）
                        </h4>
                        <span className="text-[10px] text-muted-foreground">不配对具体靶点</span>
                      </div>
                      {report.clientCategories.length === 0 ? (
                        <p className="py-6 text-center text-[11px] text-muted-foreground">
                          本期暂无已交付合作单位记录
                        </p>
                      ) : (
                        <div className="space-y-2">
                          {report.clientCategories.map(cat => (
                            <div
                              key={cat.category}
                              className="rounded-lg border border-slate-200/75 bg-slate-50/60 px-3 py-2 text-[11px] dark:border-white/[0.07] dark:bg-white/[0.025]"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold text-foreground">{cat.label}</span>
                                <span className="font-mono text-[10.5px] tabular-nums text-muted-foreground">
                                  {cat.orgCount} 家 · {cat.itemCount} 项（SPA {cat.trackMix.spa} / 负染 {cat.trackMix.screeningNsem}）
                                </span>
                              </div>
                              {cat.representativeOrgs.length > 0 && (
                                <p className="mt-1 text-[10.5px] text-muted-foreground">
                                  代表单位：{cat.representativeOrgs.join('、')}
                                </p>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="rounded-xl border border-slate-200/80 bg-white p-3.5 dark:border-white/[0.08] dark:bg-white/[0.02]">
                      <div className="mb-2 flex items-center justify-between">
                        <h4 className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                          <Users className="size-3.5 text-[#3b5bdb] dark:text-[#91a7ff]" />
                          团队交付双口径统计
                        </h4>
                        <span className="text-[10px] text-muted-foreground">
                          主责去重 vs 参与人次
                        </span>
                      </div>
                      {report.ownerMetrics.length === 0 ? (
                        <p className="py-6 text-center text-[11px] text-muted-foreground">
                          本期暂无已交付负责人记录
                        </p>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-[11px] tabular-nums">
                            <thead>
                              <tr className="border-b border-slate-200/80 text-[10.5px] text-muted-foreground dark:border-white/[0.08]">
                                <th className="py-1 pr-2 font-medium">成员</th>
                                <th className="py-1 px-1.5 text-right font-medium">主责(去重)</th>
                                <th className="py-1 px-1.5 text-right font-medium">参与人次</th>
                                <th className="py-1 px-1.5 text-right font-medium">SPA主责</th>
                                {report.compareYear !== null && (
                                  <th className="py-1 pl-1.5 text-right font-medium">
                                    {report.compareYear}主责
                                  </th>
                                )}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 dark:divide-white/[0.05]">
                              {report.ownerMetrics.map(o => (
                                <tr key={o.owner}>
                                  <td className="py-1.5 pr-2 font-medium text-foreground">
                                    {o.owner}
                                  </td>
                                  <td className="py-1.5 px-1.5 text-right font-semibold text-[#3b5bdb] dark:text-[#91a7ff]">
                                    {o.leadItems}
                                  </td>
                                  <td className="py-1.5 px-1.5 text-right text-foreground">
                                    {o.participantItems}
                                  </td>
                                  <td className="py-1.5 px-1.5 text-right text-muted-foreground">
                                    {o.spaLeadItems}
                                  </td>
                                  {report.compareYear !== null && (
                                    <td className="py-1.5 pl-1.5 text-right text-muted-foreground">
                                      {o.compareLeadItems ?? 0}
                                    </td>
                                  )}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* 4. 方法开发、流程优化与新人培训亮点 */}
                  <div className="rounded-xl border border-slate-200/80 bg-slate-50/60 p-3.5 dark:border-white/[0.08] dark:bg-white/[0.02]">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <h4 className="text-xs font-semibold text-foreground">
                        第四部分：方法开发、流程优化与新人培训（选填，将写入导出报告）
                      </h4>
                      <input
                        value={customTitle}
                        onChange={e => setCustomTitle(e.target.value)}
                        placeholder="自定义汇报标题（选填）"
                        className="h-7 w-64 rounded-lg border border-slate-200/85 bg-white px-2.5 text-[11px] outline-none focus:border-[#3b5bdb] dark:border-white/10 dark:bg-white/[0.04]"
                      />
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      <textarea
                        rows={2}
                        value={methodDevelopment}
                        onChange={e => setMethodDevelopment(e.target.value)}
                        placeholder="方法开发亮点（如膜蛋白制样、微晶/TOMO 方案突破…）"
                        className="rounded-lg border border-slate-200/85 bg-white p-2 text-[11px] outline-none focus:border-[#3b5bdb] dark:border-white/10 dark:bg-white/[0.04]"
                      />
                      <textarea
                        rows={2}
                        value={processOptimization}
                        onChange={e => setProcessOptimization(e.target.value)}
                        placeholder="流程优化亮点（如 LIMS 巡检、自动化质检、一键交付…）"
                        className="rounded-lg border border-slate-200/85 bg-white p-2 text-[11px] outline-none focus:border-[#3b5bdb] dark:border-white/10 dark:bg-white/[0.04]"
                      />
                      <textarea
                        rows={2}
                        value={teamTraining}
                        onChange={e => setTeamTraining(e.target.value)}
                        placeholder="新人培训与知识沉淀（如制样/解结构 SOP 带教…）"
                        className="rounded-lg border border-slate-200/85 bg-white p-2 text-[11px] outline-none focus:border-[#3b5bdb] dark:border-white/10 dark:bg-white/[0.04]"
                      />
                    </div>
                  </div>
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
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={!report}
              onClick={() => void handleCopy()}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200/85 bg-white px-2.5 text-xs font-medium transition hover:bg-slate-50 disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.04]"
            >
              {copied ? <Check className="size-3.5 text-emerald-600" /> : <Copy className="size-3.5" />}
              {copied ? '已复制' : '复制 MD'}
            </button>
            <button
              type="button"
              disabled={!report || Boolean(downloading)}
              onClick={() => void handleExport('md')}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200/85 bg-white px-2.5 text-xs font-medium transition hover:bg-slate-50 disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.04]"
            >
              {downloading === 'md' ? <LoaderCircle className="size-3.5 animate-spin" /> : <FileText className="size-3.5" />}
              导出 .md
            </button>
            <button
              type="button"
              disabled={!report || Boolean(downloading)}
              onClick={() => void handleExport('csv')}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200/85 bg-white px-2.5 text-xs font-medium transition hover:bg-slate-50 disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.04]"
            >
              {downloading === 'csv' ? <LoaderCircle className="size-3.5 animate-spin" /> : <FileSpreadsheet className="size-3.5" />}
              导出 .csv
            </button>
            <button
              type="button"
              disabled={!report || Boolean(downloading)}
              onClick={() => void handleExport('html')}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200/85 bg-white px-2.5 text-xs font-medium transition hover:bg-slate-50 disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.04]"
            >
              {downloading === 'html' ? <LoaderCircle className="size-3.5 animate-spin" /> : <Download className="size-3.5" />}
              下载 HTML
            </button>
            <button
              type="button"
              disabled={!report || Boolean(downloading)}
              onClick={() => void handleExport('pdf')}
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
