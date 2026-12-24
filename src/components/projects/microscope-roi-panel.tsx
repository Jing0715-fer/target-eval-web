'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertOctagon,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Download,
  Gauge,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react'
import type {
  KillSwitchVerdict,
  MicroscopeRoiConfig,
  MicroscopeRoiItem,
  MicroscopeRoiReport,
} from '@/lib/projects/microscope-roi-advisor'
import type { ProjectBusinessScope } from '@/lib/projects/constants'
import { buildProjectAuthHeaders } from '@/lib/projects/role'
import { FAILURE_TAXONOMY_LABELS } from '@/lib/projects/target-outcome-schema'
import { cn } from '@/lib/utils'

type VerdictFilter = 'all' | KillSwitchVerdict
type SortMode = 'triage' | 'roi_desc' | 'sunk_desc'

const VERDICT_STYLE: Record<
  KillSwitchVerdict,
  { badge: string; bar: string; short: string }
> = {
  kill_switch: {
    badge:
      'bg-rose-500/12 text-rose-700 ring-1 ring-rose-500/25 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-500/30',
    bar: 'bg-rose-500',
    short: '建议止损',
  },
  pivot_before_beamtime: {
    badge:
      'bg-amber-500/12 text-amber-800 ring-1 ring-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-500/30',
    bar: 'bg-amber-500',
    short: '先改生化',
  },
  greenlight_beamtime: {
    badge:
      'bg-emerald-500/12 text-emerald-700 ring-1 ring-emerald-500/25 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-500/30',
    bar: 'bg-emerald-500',
    short: '优先放行',
  },
  monitor: {
    badge:
      'bg-slate-500/10 text-slate-600 ring-1 ring-slate-500/20 dark:bg-white/[0.06] dark:text-slate-300 dark:ring-white/[0.1]',
    bar: 'bg-slate-400 dark:bg-slate-500',
    short: '常规观察',
  },
}

const PRIORITY_BADGE: Record<'high' | 'normal' | 'low', string> = {
  high: 'bg-rose-500/10 text-rose-600 dark:text-rose-400',
  normal: 'bg-black/[0.04] text-[#646b7a] dark:bg-white/[0.06] dark:text-[#98a0b0]',
  low: 'bg-black/[0.03] text-[#8b92a2] dark:bg-white/[0.04] dark:text-[#767f8f]',
}

function formatTagLabel(tag: string): string {
  return (FAILURE_TAXONOMY_LABELS as Record<string, string>)[tag] ?? tag
}

export function MicroscopeRoiPanel({
  onSelectProject,
  businessType = 'all',
}: {
  onSelectProject?: (id: string) => void
  businessType?: ProjectBusinessScope
}) {
  const [report, setReport] = useState<MicroscopeRoiReport | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<VerdictFilter>('all')
  const [sortMode, setSortMode] = useState<SortMode>('triage')
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [customized, setCustomized] = useState(false)
  const [draftConfig, setDraftConfig] = useState<MicroscopeRoiConfig | null>(null)
  const [savingConfig, setSavingConfig] = useState(false)
  const [configMsg, setConfigMsg] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const qs = businessType !== 'all' ? `?businessType=${encodeURIComponent(businessType)}` : ''
      const [roiRes, cfgRes] = await Promise.all([
        fetch(`/api/projects/microscope-roi${qs}`, { cache: 'no-store' }),
        fetch('/api/projects/center-settings', { cache: 'no-store' }),
      ])
      if (!roiRes.ok) throw new Error(`HTTP ${roiRes.status}`)
      const data = (await roiRes.json()) as MicroscopeRoiReport
      setReport(data)
      setDraftConfig(data.config)
      if (cfgRes.ok) {
        const cfgJson = (await cfgRes.json()) as { customized?: boolean }
        setCustomized(Boolean(cfgJson.customized))
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载电镜机时止损分析失败')
    } finally {
      setLoading(false)
    }
  }, [businessType])

  async function handleSaveConfig() {
    if (!draftConfig) return
    setSavingConfig(true)
    setConfigMsg(null)
    try {
      const res = await fetch('/api/projects/center-settings', {
        method: 'PUT',
        headers: buildProjectAuthHeaders({ json: true }),
        body: JSON.stringify({ config: draftConfig }),
      })
      const json = (await res.json()) as { ok?: boolean; error?: string }
      if (!res.ok || !json.ok) {
        setConfigMsg(json.error || '保存失败')
        return
      }
      setCustomized(true)
      setConfigMsg('已保存并重算')
      await load()
    } catch {
      setConfigMsg('网络异常，保存失败')
    } finally {
      setSavingConfig(false)
    }
  }

  async function handleResetConfig() {
    setSavingConfig(true)
    setConfigMsg(null)
    try {
      const res = await fetch('/api/projects/center-settings', {
        method: 'DELETE',
        headers: buildProjectAuthHeaders(),
      })
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string }
      if (!res.ok || !json.ok) {
        setConfigMsg(json.error || '重置失败')
        return
      }
      setCustomized(false)
      setConfigMsg('已恢复默认口径')
      await load()
    } catch {
      setConfigMsg('重置失败，请稍后重试')
    } finally {
      setSavingConfig(false)
    }
  }

  useEffect(() => {
    void load()
  }, [load])

  const filteredItems = useMemo<MicroscopeRoiItem[]>(() => {
    if (!report) return []
    const base =
      filter === 'all'
        ? report.items
        : report.items.filter(item => item.verdict === filter)
    if (sortMode === 'triage') return base
    const copy = [...base]
    if (sortMode === 'roi_desc') {
      copy.sort((a, b) => b.roiScore - a.roiScore || b.successProbabilityPct - a.successProbabilityPct)
    } else if (sortMode === 'sunk_desc') {
      copy.sort((a, b) => b.sunk.estimatedTotalCostK - a.sunk.estimatedTotalCostK)
    }
    return copy
  }, [report, filter, sortMode])

  return (
    <div className="te-card overflow-hidden">
      {/* 顶栏 */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black/[0.06] px-4 py-3.5 dark:border-white/[0.07]">
        <div className="flex items-center gap-2.5">
          <span className="flex size-7 items-center justify-center rounded-lg bg-rose-500/[0.09] text-rose-600 dark:bg-rose-500/15 dark:text-rose-400">
            <Gauge className="size-4" />
          </span>
          <div>
            <h4 className="text-[13px] font-semibold tracking-[-0.01em] text-[#111318] dark:text-[#f3f4f6]">
              电镜机时止损与资源投入顾问 (Microscope ROI &amp; Kill-Switch)
            </h4>
            <p className="text-[11px] text-[#7b8394] dark:text-[#868e9c]">
              量化在研项目沉没机时与预期交付胜率，在分配 300kV Krios 机时前识别止损红线与高 ROI 放行队列
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setConfigMsg(null)
              setSettingsOpen(v => !v)
            }}
            className={cn(
              'inline-flex h-7 items-center gap-1 rounded-md border px-2.5 text-[11px] font-medium transition',
              settingsOpen || customized
                ? 'border-[#3b5bdb]/35 bg-[#3b5bdb]/[0.08] text-[#3b5bdb] dark:border-[#5c7cfa]/40 dark:bg-[#5c7cfa]/15 dark:text-[#91a7ff]'
                : 'border-black/[0.08] bg-white text-[#4a5160] hover:bg-[#f6f7fa] dark:border-white/[0.09] dark:bg-white/[0.03] dark:text-[#c7ccd6] dark:hover:bg-white/[0.06]',
            )}
          >
            <SlidersHorizontal className="size-3" />
            口径设置{customized ? ' · 已定制' : ''}
          </button>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-black/[0.08] bg-white px-2.5 text-[11px] font-medium text-[#4a5160] transition hover:bg-[#f6f7fa] disabled:opacity-50 dark:border-white/[0.09] dark:bg-white/[0.03] dark:text-[#c7ccd6] dark:hover:bg-white/[0.06]"
          >
            <RefreshCw className={cn('size-3', loading && 'animate-spin')} />
            刷新
          </button>
          <a
            href={`/api/projects/microscope-roi?format=csv${businessType !== 'all' ? `&businessType=${encodeURIComponent(businessType)}` : ''}`}
            download
            className="inline-flex h-7 items-center gap-1 rounded-md border border-black/[0.08] bg-white px-2.5 text-[11px] font-medium text-[#4a5160] transition hover:bg-[#f6f7fa] dark:border-white/[0.09] dark:bg-white/[0.03] dark:text-[#c7ccd6] dark:hover:bg-white/[0.06]"
          >
            <Download className="size-3" />
            导出 CSV
          </a>
        </div>
      </div>

      {error ? (
        <div className="p-4 text-[12px] text-rose-600 dark:text-rose-400">
          加载失败：{error}
        </div>
      ) : loading && !report ? (
        <div className="p-6 text-center text-[12px] text-[#8b92a2]">
          正在计算全中心电镜机时沉没成本与 ROI 队列...
        </div>
      ) : report ? (
        <div className="space-y-4 p-4">
          {/* Phase 20B：中心自定义机时单价与停滞阈值设置面板 */}
          {settingsOpen && draftConfig && (
            <div className="rounded-lg border border-[#3b5bdb]/20 bg-[#f8faff] p-3.5 dark:border-[#5c7cfa]/25 dark:bg-[#5c7cfa]/[0.06]">
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[12px] font-semibold text-[#111318] dark:text-[#f3f4f6]">
                    中心机时单价与止损口径设置（持久化生效）
                  </div>
                  <div className="text-[10.5px] text-[#646b7a] dark:text-[#98a0b0]">
                    调整本中心真实 300kV Krios / 200kV 筛网 / 湿实验成本与停滞阈值，保存后实时重算全中心 ROI 与可挽回成本
                  </div>
                </div>
                {configMsg && (
                  <span className="rounded bg-[#3b5bdb]/12 px-2 py-0.5 text-[10.5px] font-medium text-[#3b5bdb] dark:text-[#91a7ff]">
                    {configMsg}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                {(
                  [
                    { key: 'kriosCostPerHourK', label: '300kV Krios 单价 (千元/h)', step: 0.1 },
                    { key: 'kriosHoursPerCollectionRound', label: 'Krios 单轮机时 (h)', step: 1 },
                    { key: 'screeningCostPerHourK', label: '200kV 筛网单价 (千元/h)', step: 0.05 },
                    { key: 'screeningHoursPerGridRound', label: '筛网单轮机时 (h)', step: 0.5 },
                    { key: 'wetlabCostPerDayK', label: '湿实验日成本 (千元/天)', step: 0.1 },
                    { key: 'wetlabDaysPerAttempt', label: '上游单轮周期 (天)', step: 1 },
                    { key: 'staleDaysThreshold', label: '停滞预警阈值 (天)', step: 1 },
                  ] as Array<{ key: keyof MicroscopeRoiConfig; label: string; step: number }>
                ).map(field => (
                  <label key={field.key} className="block space-y-1">
                    <span className="block text-[10.5px] text-[#525866] dark:text-[#a8b0be]">
                      {field.label}
                    </span>
                    <input
                      type="number"
                      step={field.step}
                      value={draftConfig[field.key]}
                      onChange={e => {
                        const val = Number(e.target.value)
                        setDraftConfig(prev =>
                          prev ? { ...prev, [field.key]: Number.isFinite(val) ? val : 0 } : prev,
                        )
                      }}
                      className="h-7 w-full rounded-md border border-black/[0.1] bg-white px-2 font-mono text-[11.5px] text-[#111318] focus:border-[#3b5bdb] focus:outline-none dark:border-white/[0.12] dark:bg-[#11131a] dark:text-[#f3f4f6]"
                    />
                  </label>
                ))}
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={savingConfig}
                  onClick={() => void handleResetConfig()}
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-black/[0.09] bg-white px-2.5 text-[11px] font-medium text-[#525866] transition hover:bg-[#f4f5f8] disabled:opacity-50 dark:border-white/[0.1] dark:bg-white/[0.04] dark:text-[#c7ccd6]"
                >
                  <RotateCcw className="size-3" />
                  恢复默认
                </button>
                <button
                  type="button"
                  disabled={savingConfig}
                  onClick={() => void handleSaveConfig()}
                  className="inline-flex h-7 items-center gap-1 rounded-md bg-[#18181b] px-3 text-[11px] font-medium text-white transition hover:bg-[#27272a] disabled:opacity-50 dark:bg-[#4c6ef5] dark:hover:bg-[#3b5bdb]"
                >
                  <Save className="size-3" />
                  {savingConfig ? '保存中...' : '保存并重算'}
                </button>
              </div>
            </div>
          )}

          {/* KPI 4格摘要 */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-lg border border-black/[0.06] bg-[#fafbfc] p-3 dark:border-white/[0.06] dark:bg-white/[0.02]">
              <div className="flex items-center justify-between text-[11px] text-[#646b7a] dark:text-[#98a0b0]">
                <span>止损 / 先改生化</span>
                <AlertOctagon className="size-3.5 text-rose-500" />
              </div>
              <div className="mt-1.5 flex items-baseline gap-1.5 font-mono text-[22px] leading-none font-semibold tabular-nums">
                <span className="text-rose-600 dark:text-rose-400">
                  {report.summary.killSwitchCount}
                </span>
                <span className="text-[12px] font-normal text-[#8b92a2]">/</span>
                <span className="text-amber-600 dark:text-amber-400">
                  {report.summary.pivotCount}
                </span>
              </div>
              <div className="mt-1.5 text-[10.5px] text-[#8b92a2]">
                共分析 {report.summary.activeAnalyzedCount} 个在研活跃项目
              </div>
            </div>

            <div className="rounded-lg border border-black/[0.06] bg-[#fafbfc] p-3 dark:border-white/[0.06] dark:bg-white/[0.02]">
              <div className="flex items-center justify-between text-[11px] text-[#646b7a] dark:text-[#98a0b0]">
                <span>可挽回 Krios 机时</span>
                <PauseCircle className="size-3.5 text-amber-500" />
              </div>
              <div className="mt-1.5 font-mono text-[22px] leading-none font-semibold tabular-nums text-[#111318] dark:text-[#f8f9fb]">
                {report.summary.recoverableKriosHours}
                <span className="ml-1 text-[11.5px] font-normal text-[#8b92a2]">h</span>
              </div>
              <div className="mt-1.5 text-[10.5px] text-[#8b92a2]">
                折合可节省约 ¥{report.summary.recoverableCostK}k
              </div>
            </div>

            <div className="rounded-lg border border-black/[0.06] bg-[#fafbfc] p-3 dark:border-white/[0.06] dark:bg-white/[0.02]">
              <div className="flex items-center justify-between text-[11px] text-[#646b7a] dark:text-[#98a0b0]">
                <span>优先放行队列</span>
                <PlayCircle className="size-3.5 text-emerald-500" />
              </div>
              <div className="mt-1.5 font-mono text-[22px] leading-none font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                {report.summary.greenlightCount}
                <span className="ml-1 text-[11.5px] font-normal text-[#8b92a2]">项</span>
              </div>
              <div className="mt-1.5 text-[10.5px] text-[#8b92a2]">
                常规观察 {report.summary.monitorCount} 项
              </div>
            </div>

            <div className="rounded-lg border border-black/[0.06] bg-[#fafbfc] p-3 dark:border-white/[0.06] dark:bg-white/[0.02]">
              <div className="flex items-center justify-between text-[11px] text-[#646b7a] dark:text-[#98a0b0]">
                <span>在研累计沉没成本</span>
                <ShieldCheck className="size-3.5 text-[#3b5bdb] dark:text-[#748ffc]" />
              </div>
              <div className="mt-1.5 font-mono text-[22px] leading-none font-semibold tabular-nums text-[#111318] dark:text-[#f8f9fb]">
                ¥{report.summary.totalSunkCostK}
                <span className="ml-0.5 text-[11.5px] font-normal text-[#8b92a2]">k</span>
              </div>
              <div className="mt-1.5 text-[10.5px] text-[#8b92a2]">
                Krios {report.summary.totalSunkKriosHours}h · 筛网 {report.summary.totalSunkScreeningHours}h
              </div>
            </div>
          </div>

          {/* 中心调度洞察 */}
          {report.insights.length > 0 && (
            <div className="rounded-lg border border-[#3b5bdb]/15 bg-[#3b5bdb]/[0.04] px-3.5 py-2.5 dark:border-[#5c7cfa]/20 dark:bg-[#5c7cfa]/[0.07]">
              <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-[#3b5bdb] dark:text-[#91a7ff]">
                <Sparkles className="size-3.5" />
                机时调度与止损洞察
              </div>
              <ul className="space-y-1 text-[11.5px] leading-relaxed text-[#374151] dark:text-[#d1d5db]">
                {report.insights.map((line, idx) => (
                  <li key={idx} className="flex items-start gap-1.5">
                    <span className="mt-1.5 size-1 shrink-0 rounded-full bg-[#3b5bdb] dark:bg-[#748ffc]" />
                    <span>{line}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* 筛选与排序栏 */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { key: 'all', label: `全部 (${report.summary.activeAnalyzedCount})` },
                  { key: 'kill_switch', label: `建议止损 (${report.summary.killSwitchCount})` },
                  { key: 'pivot_before_beamtime', label: `先改生化 (${report.summary.pivotCount})` },
                  { key: 'greenlight_beamtime', label: `优先放行 (${report.summary.greenlightCount})` },
                  { key: 'monitor', label: `常规观察 (${report.summary.monitorCount})` },
                ] as Array<{ key: VerdictFilter; label: string }>
              ).map(tab => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setFilter(tab.key)}
                  className={cn(
                    'rounded-md px-2.5 py-1 text-[11px] font-medium transition',
                    filter === tab.key
                      ? 'bg-[#18181b] text-white dark:bg-[#4c6ef5]'
                      : 'bg-[#f4f5f8] text-[#525866] hover:bg-[#e9ecf2] dark:bg-white/[0.05] dark:text-[#a8b0be] dark:hover:bg-white/[0.09]',
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 text-[11px] text-[#7b8394]">
              <span>排序：</span>
              {(
                [
                  { key: 'triage', label: '止损优先' },
                  { key: 'roi_desc', label: 'ROI 降序' },
                  { key: 'sunk_desc', label: '沉没成本降序' },
                ] as Array<{ key: SortMode; label: string }>
              ).map(opt => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setSortMode(opt.key)}
                  className={cn(
                    'rounded px-2 py-0.5 transition',
                    sortMode === opt.key
                      ? 'bg-[#3b5bdb]/12 font-medium text-[#3b5bdb] dark:bg-[#5c7cfa]/20 dark:text-[#91a7ff]'
                      : 'hover:bg-black/[0.04] dark:hover:bg-white/[0.05]',
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* 项目决策列表 */}
          {filteredItems.length === 0 ? (
            <div className="rounded-lg border border-dashed border-black/[0.08] py-6 text-center text-[12px] text-[#8b92a2] dark:border-white/[0.09]">
              当前筛选条件下暂无在研项目
            </div>
          ) : (
            <div className="overflow-hidden rounded-lg ring-1 ring-black/[0.06] dark:ring-white/[0.07]">
              <div className="divide-y divide-black/[0.055] dark:divide-white/[0.06]">
                {filteredItems.map(item => {
                  const style = VERDICT_STYLE[item.verdict]
                  const isOpen = expandedId === item.projectId
                  return (
                    <div key={item.projectId} className="bg-white dark:bg-transparent">
                      <div className="flex flex-wrap items-center gap-3 px-3.5 py-2.5 transition-colors hover:bg-[#f9fafc] dark:hover:bg-white/[0.025]">
                        {/* 项目编号与家族 */}
                        <div className="min-w-[180px] flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {onSelectProject ? (
                              <button
                                type="button"
                                onClick={() => onSelectProject(item.projectId)}
                                className="inline-flex items-center gap-0.5 font-mono text-[12px] font-semibold text-[#111318] hover:text-[#3b5bdb] dark:text-[#f3f4f6] dark:hover:text-[#748ffc]"
                              >
                                {item.projectCode}
                                <ArrowUpRight className="size-3 opacity-60" />
                              </button>
                            ) : (
                              <span className="font-mono text-[12px] font-semibold text-[#111318] dark:text-[#f3f4f6]">
                                {item.projectCode}
                              </span>
                            )}
                            <span
                              className={cn(
                                'rounded px-1.5 py-0.5 text-[10px] font-medium',
                                style.badge,
                              )}
                            >
                              {style.short}
                            </span>
                            <span className="rounded bg-black/[0.04] px-1.5 py-0.5 text-[10px] text-[#5c6372] dark:bg-white/[0.06] dark:text-[#a6aebc]">
                              {item.familyLabel}
                            </span>
                            <span className="rounded bg-black/[0.03] px-1.5 py-0.5 text-[10px] text-[#7b8394] dark:bg-white/[0.04]">
                              {item.stageLabel}
                            </span>
                            {businessType === 'all' && (
                              <span
                                className={cn(
                                  'rounded px-1.5 py-0.5 text-[10px]',
                                  item.businessType === 'self_developed'
                                    ? 'bg-violet-500/10 text-violet-700 dark:text-violet-300'
                                    : 'bg-sky-500/10 text-sky-700 dark:text-sky-300',
                                )}
                              >
                                {item.businessType === 'self_developed' ? '自研' : '商业'}
                              </span>
                            )}
                            {item.priority === 'high' && (
                              <span
                                className={cn(
                                  'rounded px-1.5 py-0.5 text-[10px] font-medium',
                                  PRIORITY_BADGE.high,
                                )}
                              >
                                高优先
                              </span>
                            )}
                          </div>
                          <div className="mt-1 truncate text-[11px] text-[#646b7a] dark:text-[#98a0b0]">
                            {item.triggerReasons[0]}
                          </div>
                        </div>

                        {/* 预期胜率条 */}
                        <div className="w-[108px] shrink-0">
                          <div className="flex items-center justify-between text-[10.5px]">
                            <span className="text-[#8b92a2]">预期胜率</span>
                            <span className="font-mono font-semibold tabular-nums text-[#111318] dark:text-[#e5e7eb]">
                              {item.successProbabilityPct}%
                            </span>
                          </div>
                          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[#e8eaf0] dark:bg-white/[0.08]">
                            <div
                              className={cn('h-full rounded-full', style.bar)}
                              style={{ width: `${item.successProbabilityPct}%` }}
                            />
                          </div>
                        </div>

                        {/* ROI 评分 */}
                        <div className="w-[62px] shrink-0 text-right">
                          <div className="text-[10px] text-[#8b92a2]">机时 ROI</div>
                          <div className="font-mono text-[14px] font-semibold tabular-nums text-[#111318] dark:text-[#f3f4f6]">
                            {item.roiScore}
                          </div>
                        </div>

                        {/* 沉没机时与成本 */}
                        <div className="w-[128px] shrink-0 text-right font-mono text-[10.5px] tabular-nums">
                          <div className="text-[#111318] dark:text-[#e5e7eb]">
                            沉没 ¥{item.sunk.estimatedTotalCostK}k
                          </div>
                          <div className="text-[#8b92a2]">
                            Krios {item.sunk.estimatedKriosHours}h · 筛网 {item.sunk.estimatedScreeningHours}h
                          </div>
                        </div>

                        {/* 展开按钮 */}
                        <button
                          type="button"
                          onClick={() => setExpandedId(isOpen ? null : item.projectId)}
                          className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-[#7b8394] transition hover:bg-black/[0.05] dark:hover:bg-white/[0.07]"
                          aria-label="展开决策详情"
                        >
                          {isOpen ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                        </button>
                      </div>

                      {/* 展开决策依据与行动建议 */}
                      {isOpen && (
                        <div className="border-t border-black/[0.05] bg-[#fafbfc] px-4 py-3 text-[11.5px] dark:border-white/[0.06] dark:bg-white/[0.02]">
                          <div className="grid gap-3 md:grid-cols-2">
                            <div>
                              <div className="mb-1 text-[10.5px] font-semibold text-[#525866] dark:text-[#a8b0be]">
                                触发依据与实测信号
                              </div>
                              <ul className="space-y-1 text-[#4a5160] dark:text-[#c7ccd6]">
                                {item.triggerReasons.map((reason, idx) => (
                                  <li key={idx} className="flex items-start gap-1.5">
                                    <span className="mt-1.5 size-1 shrink-0 rounded-full bg-[#8b92a2]" />
                                    <span>{reason}</span>
                                  </li>
                                ))}
                              </ul>
                              {item.failureTags.length > 0 && (
                                <div className="mt-2 flex flex-wrap gap-1">
                                  {item.failureTags.map(tag => (
                                    <span
                                      key={tag}
                                      className="rounded bg-rose-500/10 px-1.5 py-0.5 text-[10px] text-rose-700 dark:text-rose-300"
                                    >
                                      {formatTagLabel(tag)}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>

                            <div className="space-y-2">
                              <div>
                                <div className="mb-1 text-[10.5px] font-semibold text-[#525866] dark:text-[#a8b0be]">
                                  建议执行动作（{item.verdictLabel}）
                                </div>
                                <p className="rounded-md border border-black/[0.06] bg-white p-2.5 leading-relaxed text-[#111318] dark:border-white/[0.07] dark:bg-white/[0.03] dark:text-[#e5e7eb]">
                                  {item.recommendedAction}
                                </p>
                              </div>
                              <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-[10.5px] text-[#7b8394]">
                                <span>评估分：{item.evalScore ?? '—'}</span>
                                <span>
                                  预计剩余机时：Krios {item.remainingKriosHours}h / 筛网 {item.remainingScreeningHours}h
                                </span>
                                <span>预计剩余成本：¥{item.remainingCostK}k</span>
                                {item.bestResolutionA !== null && (
                                  <span>最佳分辨率：{item.bestResolutionA} Å</span>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {/* 透明口径说明 */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-[#8b92a2] dark:text-[#767f8f]">
            <span>
              估算口径：200kV 筛网 {report.config.screeningHoursPerGridRound}h/轮（¥{report.config.screeningCostPerHourK}k/h）· 300kV Krios {report.config.kriosHoursPerCollectionRound}h/轮（¥{report.config.kriosCostPerHourK}k/h）· 上游湿实验 {report.config.wetlabDaysPerAttempt}天/轮（¥{report.config.wetlabCostPerDayK}k/天）
            </span>
            <span>已自动排除 {report.excludedCompletedCount} 个已交付/已暂停项目</span>
          </div>
        </div>
      ) : null}
    </div>
  )
}
