'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  AlertTriangle,
  Calculator,
  Check,
  Copy,
  Download,
  LoaderCircle,
  Lock,
  Sparkles,
  X,
} from 'lucide-react'
import {
  PROTEIN_FAMILY_DEFS,
  type ProteinFamilyKey,
} from '@/lib/projects/center-playbook-matrix'
import {
  PROPOSAL_METHOD_LABELS,
  proposalBudgetToMarkdown,
  type ProposalBudgetReport,
  type ProposalMethodRoute,
} from '@/lib/projects/proposal-budget'
import { buildProjectAuthHeaders } from '@/lib/projects/role'
import { cn } from '@/lib/utils'

function downloadTextFile(filename: string, content: string, mime = 'text/markdown;charset=utf-8') {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

export function ProposalBudgetDrawer({
  open,
  onClose,
  defaultTargetLabel = '新评估靶点',
  defaultFamily = 'gpcr',
  defaultEvalScore = '',
}: {
  open: boolean
  onClose: () => void
  defaultTargetLabel?: string
  defaultFamily?: ProteinFamilyKey
  defaultEvalScore?: string
}) {
  const [targetLabel, setTargetLabel] = useState(defaultTargetLabel)
  const [family, setFamily] = useState<ProteinFamilyKey>(defaultFamily)
  const [methodRoute, setMethodRoute] = useState<ProposalMethodRoute>('cryoem_spa')
  const [evalScoreStr, setEvalScoreStr] = useState(defaultEvalScore)
  const [targetMarginPct, setTargetMarginPct] = useState(35)

  const [report, setReport] = useState<ProposalBudgetReport | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [viewMode, setViewMode] = useState<'client' | 'internal'>('client')
  const [copied, setCopied] = useState(false)

  const runEstimate = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const trimmedScore = evalScoreStr.trim()
      const parsedScore = trimmedScore === '' ? null : Number(trimmedScore)
      if (parsedScore !== null && (!Number.isFinite(parsedScore) || parsedScore < 0 || parsedScore > 100)) {
        setError('AI 可行性评分需在 0–100 之间')
        setLoading(false)
        return
      }

      const res = await fetch('/api/projects/proposal-budget', {
        method: 'POST',
        headers: buildProjectAuthHeaders({ json: true }),
        body: JSON.stringify({
          targetLabel: targetLabel.trim() || '新评估靶点',
          family,
          methodRoute,
          evalScore: parsedScore,
          targetMarginPct,
        }),
      })
      const json = (await res.json()) as {
        ok?: boolean
        report?: ProposalBudgetReport
        error?: string
      }
      if (!res.ok || !json.ok || !json.report) {
        throw new Error(json.error || `HTTP ${res.status}`)
      }
      setReport(json.report)
      if (!json.report.includeInternal) {
        setViewMode('client')
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '测算失败，请稍后重试')
    } finally {
      setLoading(false)
    }
  }, [targetLabel, family, methodRoute, evalScoreStr, targetMarginPct])

  useEffect(() => {
    if (!open) return
    if (!report) {
      void runEstimate()
    }
  }, [open, report, runEstimate])

  async function handleCopyMarkdown() {
    if (!report) return
    const md = proposalBudgetToMarkdown(report, viewMode)
    await navigator.clipboard.writeText(md).catch(() => undefined)
    setCopied(true)
    setTimeout(() => setCopied(false), 1800)
  }

  function handleDownloadMarkdown() {
    if (!report) return
    const md = proposalBudgetToMarkdown(report, viewMode)
    const slug = (report.targetLabel || 'target').replace(/[^\w\u4e00-\u9fa5-]+/g, '_').slice(0, 40)
    const suffix = viewMode === 'client' ? 'client_proposal' : 'internal_budget'
    downloadTextFile(`${slug}_${suffix}.md`, md)
  }

  if (!open) return null

  const activeMode = report?.includeInternal ? viewMode : 'client'

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/35 backdrop-blur-[2px]">
      <div className="flex h-full w-full max-w-[620px] flex-col border-l border-black/[0.08] bg-white shadow-2xl dark:border-white/[0.1] dark:bg-[#11131a]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-black/[0.07] px-4 py-3 dark:border-white/[0.08]">
          <div className="flex items-center gap-2.5">
            <span className="flex size-7 items-center justify-center rounded-lg bg-[#3b5bdb]/12 text-[#3b5bdb] dark:bg-[#5c7cfa]/20 dark:text-[#91a7ff]">
              <Calculator className="size-4" />
            </span>
            <div>
              <h3 className="text-[13.5px] font-semibold text-[#111318] dark:text-[#f3f4f6]">
                商业立项报价与机时预算测算
              </h3>
              <p className="text-[11px] text-[#7b8394] dark:text-[#868e9c]">
                自动联动中心机时单价与历史同家族胜率，支持客户版 / 内部毛利版双格式导出
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex size-7 items-center justify-center rounded-md text-[#646b7a] hover:bg-black/[0.05] dark:text-[#98a0b0] dark:hover:bg-white/[0.07]"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          {/* Input Form */}
          <div className="space-y-3 rounded-xl border border-black/[0.07] bg-[#fafbfc] p-3.5 dark:border-white/[0.08] dark:bg-white/[0.025]">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <label className="space-y-1 text-[11px] font-medium text-[#52525b] dark:text-slate-300">
                靶点名称 / 编号
                <input
                  type="text"
                  value={targetLabel}
                  onChange={e => setTargetLabel(e.target.value)}
                  placeholder="例如：Orphan GPCR X"
                  className="h-8 w-full rounded-md border border-black/[0.1] bg-white px-2.5 text-[12px] font-normal text-[#111318] outline-none focus:border-[#3b5bdb] dark:border-white/[0.12] dark:bg-[#161923] dark:text-[#f3f4f6]"
                />
              </label>

              <label className="space-y-1 text-[11px] font-medium text-[#52525b] dark:text-slate-300">
                蛋白家族
                <select
                  value={family}
                  onChange={e => setFamily(e.target.value as ProteinFamilyKey)}
                  className="h-8 w-full rounded-md border border-black/[0.1] bg-white px-2 text-[12px] font-normal text-[#111318] outline-none focus:border-[#3b5bdb] dark:border-white/[0.12] dark:bg-[#161923] dark:text-[#f3f4f6]"
                >
                  {PROTEIN_FAMILY_DEFS.map(def => (
                    <option key={def.key} value={def.key}>
                      {def.label}{def.isMembrane ? '（膜蛋白）' : ''}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1 text-[11px] font-medium text-[#52525b] dark:text-slate-300 sm:col-span-2">
                交付技术路线
                <select
                  value={methodRoute}
                  onChange={e => setMethodRoute(e.target.value as ProposalMethodRoute)}
                  className="h-8 w-full rounded-md border border-black/[0.1] bg-white px-2 text-[12px] font-normal text-[#111318] outline-none focus:border-[#3b5bdb] dark:border-white/[0.12] dark:bg-[#161923] dark:text-[#f3f4f6]"
                >
                  {(Object.keys(PROPOSAL_METHOD_LABELS) as ProposalMethodRoute[]).map(key => (
                    <option key={key} value={key}>
                      {PROPOSAL_METHOD_LABELS[key]}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1 text-[11px] font-medium text-[#52525b] dark:text-slate-300">
                AI 可行性评分（0–100，可选）
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={evalScoreStr}
                  onChange={e => setEvalScoreStr(e.target.value)}
                  placeholder="留空则按家族先验"
                  className="h-8 w-full rounded-md border border-black/[0.1] bg-white px-2.5 text-[12px] font-normal tabular-nums text-[#111318] outline-none focus:border-[#3b5bdb] dark:border-white/[0.12] dark:bg-[#161923] dark:text-[#f3f4f6]"
                />
              </label>

              <label className="space-y-1 text-[11px] font-medium text-[#52525b] dark:text-slate-300">
                目标毛利率（%）
                <input
                  type="number"
                  min={5}
                  max={80}
                  value={targetMarginPct}
                  onChange={e => setTargetMarginPct(Math.max(5, Math.min(80, Number(e.target.value) || 35)))}
                  className="h-8 w-full rounded-md border border-black/[0.1] bg-white px-2.5 text-[12px] font-normal tabular-nums text-[#111318] outline-none focus:border-[#3b5bdb] dark:border-white/[0.12] dark:bg-[#161923] dark:text-[#f3f4f6]"
                />
              </label>
            </div>

            <div className="flex items-center justify-between pt-1">
              <span className="text-[10.5px] text-[#7b8394]">
                自动采用「安全与治理 / 机时口径」中保存的 200kV/300kV/湿实验单价
              </span>
              <button
                type="button"
                disabled={loading}
                onClick={() => void runEstimate()}
                className="inline-flex h-7.5 items-center gap-1.5 rounded-md bg-[#18181b] px-3 text-[11.5px] font-medium text-white transition hover:bg-[#27272a] disabled:opacity-50 dark:bg-[#4c6ef5] dark:hover:bg-[#3b5bdb]"
              >
                {loading ? (
                  <LoaderCircle className="size-3.5 animate-spin" />
                ) : (
                  <Sparkles className="size-3.5" />
                )}
                重新测算
              </button>
            </div>
          </div>

          {error && (
            <div className="rounded-lg border border-rose-500/25 bg-rose-500/[0.07] px-3 py-2 text-[11.5px] text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          {report && (
            <>
              {/* 4 KPI Strip */}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div className="rounded-lg border border-black/[0.06] bg-[#fafbfc] p-2.5 dark:border-white/[0.08] dark:bg-white/[0.03]">
                  <div className="text-[10.5px] text-[#7b8394]">建议报价区间</div>
                  <div className="mt-0.5 font-mono text-[14px] font-semibold tabular-nums text-[#3b5bdb] dark:text-[#91a7ff]">
                    ¥{report.quoteRangeK.min.toFixed(1)}–{report.quoteRangeK.max.toFixed(1)}k
                  </div>
                </div>
                <div className="rounded-lg border border-black/[0.06] bg-[#fafbfc] p-2.5 dark:border-white/[0.08] dark:bg-white/[0.03]">
                  <div className="text-[10.5px] text-[#7b8394]">预计交付周期</div>
                  <div className="mt-0.5 font-mono text-[14px] font-semibold tabular-nums text-[#111318] dark:text-white">
                    {report.deliveryWeeksRange.min}–{report.deliveryWeeksRange.max} 周
                  </div>
                </div>
                <div className="rounded-lg border border-black/[0.06] bg-[#fafbfc] p-2.5 dark:border-white/[0.08] dark:bg-white/[0.03]">
                  <div className="text-[10.5px] text-[#7b8394]">估算成功率</div>
                  <div className="mt-0.5 flex items-baseline gap-1">
                    <span className="font-mono text-[14px] font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                      {report.estimatedSuccessProbPct}%
                    </span>
                    <span className="text-[10px] text-[#7b8394]">n={report.familySampleCount}</span>
                  </div>
                </div>
                <div className="rounded-lg border border-black/[0.06] bg-[#fafbfc] p-2.5 dark:border-white/[0.08] dark:bg-white/[0.03]">
                  <div className="text-[10.5px] text-[#7b8394]">基准风险缓冲</div>
                  <div className="mt-0.5 font-mono text-[14px] font-semibold tabular-nums text-amber-600 dark:text-amber-400">
                    +{report.tiers[1]?.bufferPct ?? 0}%
                  </div>
                </div>
              </div>

              {/* Dual-view toggle + export actions */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1 rounded-lg bg-black/[0.045] p-0.5 dark:bg-white/[0.06]">
                  <button
                    type="button"
                    onClick={() => setViewMode('client')}
                    className={cn(
                      'rounded-md px-2.5 py-1 text-[11px] font-medium transition',
                      activeMode === 'client'
                        ? 'bg-white text-[#111318] shadow-xs dark:bg-[#1e2230] dark:text-[#f8f9fb]'
                        : 'text-[#646b7a] hover:text-[#111318] dark:text-[#98a0b0]',
                    )}
                  >
                    客户版（已脱敏）
                  </button>
                  <button
                    type="button"
                    disabled={!report.includeInternal}
                    onClick={() => setViewMode('internal')}
                    title={report.includeInternal ? '查看内部机时成本与目标毛利拆分' : '仅管理员或项目经理角色可查看内部核算明细'}
                    className={cn(
                      'inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition disabled:cursor-not-allowed disabled:opacity-45',
                      activeMode === 'internal'
                        ? 'bg-white text-[#111318] shadow-xs dark:bg-[#1e2230] dark:text-[#f8f9fb]'
                        : 'text-[#646b7a] hover:text-[#111318] dark:text-[#98a0b0]',
                    )}
                  >
                    {!report.includeInternal && <Lock className="size-3" />}
                    内部核算版
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleCopyMarkdown()}
                    className="inline-flex h-7 items-center gap-1 rounded-md border border-black/[0.09] bg-white px-2.5 text-[11px] font-medium text-[#374151] hover:bg-[#f4f5f8] dark:border-white/[0.1] dark:bg-white/[0.04] dark:text-[#d1d5db]"
                  >
                    {copied ? <Check className="size-3 text-emerald-500" /> : <Copy className="size-3" />}
                    {copied ? '已复制' : '复制 MD'}
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadMarkdown}
                    className="inline-flex h-7 items-center gap-1 rounded-md border border-[#3b5bdb]/30 bg-[#3b5bdb]/[0.07] px-2.5 text-[11px] font-medium text-[#3b5bdb] hover:bg-[#3b5bdb]/[0.14] dark:text-[#91a7ff]"
                  >
                    <Download className="size-3" />
                    导出 {activeMode === 'client' ? '客户版' : '内部版'} .md
                  </button>
                </div>
              </div>

              {/* 3-tier comparison table */}
              <div className="overflow-x-auto rounded-lg border border-black/[0.07] dark:border-white/[0.08]">
                <table className="w-full text-left text-[11.5px]">
                  <thead className="border-b border-black/[0.06] bg-[#fafbfc] text-[10.5px] font-medium text-[#646b7a] dark:border-white/[0.07] dark:bg-white/[0.03] dark:text-[#98a0b0]">
                    {activeMode === 'client' ? (
                      <tr>
                        <th className="px-3 py-2">档位</th>
                        <th className="px-2 py-2 text-right">湿实验轮次</th>
                        <th className="px-2 py-2 text-right">200kV 筛网</th>
                        <th className="px-2 py-2 text-right">300kV Krios</th>
                        <th className="px-2 py-2 text-right">预计周期</th>
                        <th className="px-3 py-2 text-right">建议预算</th>
                      </tr>
                    ) : (
                      <tr>
                        <th className="px-3 py-2">档位</th>
                        <th className="px-2 py-2 text-right">直接成本</th>
                        <th className="px-2 py-2 text-right">风险缓冲</th>
                        <th className="px-2 py-2 text-right">总成本</th>
                        <th className="px-2 py-2 text-right">建议报价</th>
                        <th className="px-3 py-2 text-right">目标毛利</th>
                      </tr>
                    )}
                  </thead>
                  <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
                    {report.tiers.map(t => (
                      <tr
                        key={t.tier}
                        className={cn(
                          t.tier === 'baseline' && 'bg-[#3b5bdb]/[0.035] dark:bg-[#5c7cfa]/[0.06]',
                        )}
                      >
                        <td className="px-3 py-2.5 font-medium text-[#111318] dark:text-[#f3f4f6]">
                          {t.label}
                        </td>
                        {activeMode === 'client' ? (
                          <>
                            <td className="px-2 py-2.5 text-right font-mono tabular-nums">
                              {t.wetlabAttempts} 轮
                            </td>
                            <td className="px-2 py-2.5 text-right font-mono tabular-nums">
                              {t.screeningHours} h
                            </td>
                            <td className="px-2 py-2.5 text-right font-mono tabular-nums">
                              {t.kriosHours} h
                            </td>
                            <td className="px-2 py-2.5 text-right font-mono tabular-nums">
                              {t.deliveryWeeks} 周
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-[#3b5bdb] dark:text-[#91a7ff]">
                              ¥{t.suggestedQuoteK.toFixed(1)}k
                            </td>
                          </>
                        ) : (
                          <>
                            <td className="px-2 py-2.5 text-right font-mono tabular-nums">
                              ¥{t.internal!.directCostK.toFixed(1)}k
                            </td>
                            <td className="px-2 py-2.5 text-right font-mono tabular-nums text-amber-600 dark:text-amber-400">
                              ¥{t.internal!.bufferCostK.toFixed(1)}k
                            </td>
                            <td className="px-2 py-2.5 text-right font-mono tabular-nums">
                              ¥{t.internal!.totalInternalCostK.toFixed(1)}k
                            </td>
                            <td className="px-2 py-2.5 text-right font-mono font-semibold tabular-nums text-[#3b5bdb] dark:text-[#91a7ff]">
                              ¥{t.suggestedQuoteK.toFixed(1)}k
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                              ¥{t.internal!.grossProfitK.toFixed(1)}k
                            </td>
                          </>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Risk notes */}
              <div className="space-y-1.5 rounded-lg border border-amber-500/20 bg-amber-500/[0.05] p-3">
                <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-amber-800 dark:text-amber-200">
                  <AlertTriangle className="size-3.5" />
                  风险提示与合同建议
                </div>
                <ul className="space-y-1 pl-4 text-[11.5px] leading-relaxed text-[#4b5563] list-disc dark:text-[#cbd5e1]">
                  {report.riskNotes.map((note, idx) => (
                    <li key={idx}>{note}</li>
                  ))}
                </ul>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
