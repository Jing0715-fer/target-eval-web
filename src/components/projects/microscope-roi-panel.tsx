'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertOctagon,
  Download,
  Gauge,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react'
import type { ProjectBusinessScope } from '@/lib/projects/constants'
import type {
  KillSwitchVerdict,
  MicroscopeRoiConfig,
  MicroscopeRoiItem,
  MicroscopeRoiReport,
} from '@/lib/projects/microscope-roi-advisor'
import { buildProjectAuthHeaders } from '@/lib/projects/role'
import { cn } from '@/lib/utils'
import { MicroscopeRoiItemRow } from './microscope-roi-item-row'
import { MicroscopeRoiSettings } from './microscope-roi-settings'

type VerdictFilter = 'all' | KillSwitchVerdict
type SortMode = 'triage' | 'roi_desc' | 'sunk_desc'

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
            <MicroscopeRoiSettings
              draftConfig={draftConfig}
              savingConfig={savingConfig}
              configMsg={configMsg}
              onChangeField={(key, val) => {
                setDraftConfig(prev => (prev ? { ...prev, [key]: val } : prev))
              }}
              onReset={() => void handleResetConfig()}
              onSave={() => void handleSaveConfig()}
            />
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
                  const isOpen = expandedId === item.projectId
                  return (
                    <MicroscopeRoiItemRow
                      key={item.projectId}
                      item={item}
                      isOpen={isOpen}
                      businessType={businessType}
                      onToggle={() => setExpandedId(isOpen ? null : item.projectId)}
                      onSelectProject={onSelectProject}
                    />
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
