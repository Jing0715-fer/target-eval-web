'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowUpRight,
  Download,
  Grid3X3,
  LoaderCircle,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react'
import {
  PROTEIN_FAMILY_DEFS,
  playbookMatrixToCsv,
  type CenterPlaybookMatrixResult,
  type MatrixCellStats,
  type MatrixViewMode,
  type ProteinFamilyKey,
} from '@/lib/projects/center-playbook-matrix'
import type { ProjectBusinessScope } from '@/lib/projects/constants'
import { cn } from '@/lib/utils'

const MODE_OPTIONS: Array<{ key: MatrixViewMode; label: string; hint: string }> = [
  { key: 'family_host', label: '家族 × 宿主', hint: '宏观表达宿主选型' },
  { key: 'family_detergent', label: '家族 × 去垢剂', hint: '膜蛋白去垢剂/膜体系胜率' },
  { key: 'host_detergent', label: '宿主 × 去垢剂', hint: '按家族下钻二维交叉' },
]

const FAILURE_TAG_LABELS: Record<string, string> = {
  no_expression: '无表达/低表达',
  insoluble: '包涵体/不可溶',
  proteolysis: '蛋白降解',
  aggregation: '聚集不均一',
  preferred_orientation: '优势取向',
  ice_thickness: '冰层异常',
  flexibility: '构象柔性',
  ligand_dissociation: '配体解离',
  other: '其他异常',
}

function cellToneClass(cell: MatrixCellStats, selected: boolean): string {
  const ring = selected
    ? 'ring-2 ring-[#3b5bdb] dark:ring-[#748ffc]'
    : cell.lowConfidence
      ? 'border border-dashed border-black/15 dark:border-white/20'
      : 'ring-1 ring-black/[0.06] dark:ring-white/[0.08]'

  if (cell.winRatePct >= 75) {
    return cn(
      ring,
      cell.lowConfidence
        ? 'bg-emerald-500/[0.08] text-emerald-800 dark:bg-emerald-500/[0.12] dark:text-emerald-200'
        : 'bg-emerald-500/[0.16] text-emerald-900 dark:bg-emerald-500/[0.24] dark:text-emerald-100',
    )
  }
  if (cell.winRatePct >= 45) {
    return cn(
      ring,
      cell.lowConfidence
        ? 'bg-amber-500/[0.08] text-amber-800 dark:bg-amber-500/[0.12] dark:text-amber-200'
        : 'bg-amber-500/[0.16] text-amber-900 dark:bg-amber-500/[0.24] dark:text-amber-100',
    )
  }
  return cn(
    ring,
    cell.lowConfidence
      ? 'bg-rose-500/[0.08] text-rose-800 dark:bg-rose-500/[0.12] dark:text-rose-200'
      : 'bg-rose-500/[0.16] text-rose-900 dark:bg-rose-500/[0.24] dark:text-rose-100',
  )
}

export function CenterPlaybookMatrix({
  onSelectProject,
  businessType = 'all',
}: {
  onSelectProject?: (id: string) => void
  businessType?: ProjectBusinessScope
}) {
  const [mode, setMode] = useState<MatrixViewMode>('family_host')
  const [familyFilter, setFamilyFilter] = useState<ProteinFamilyKey | 'all'>('all')
  const [data, setData] = useState<CenterPlaybookMatrixResult | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selectedKey, setSelectedKey] = useState<string | null>(null)

  const loadMatrix = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams({ mode })
      if (mode === 'host_detergent' && familyFilter !== 'all') {
        qs.set('family', familyFilter)
      }
      if (businessType !== 'all') {
        qs.set('businessType', businessType)
      }
      const res = await fetch(`/api/projects/playbook-matrix?${qs.toString()}`)
      const json = await res.json()
      if (!res.ok || !json?.ok) {
        setError(json?.error || '加载中心实测胜率热力图失败')
        return
      }
      setData(json as CenterPlaybookMatrixResult)
      setSelectedKey(null)
    } catch {
      setError('网络请求异常，请稍后重试')
    } finally {
      setLoading(false)
    }
  }, [mode, familyFilter, businessType])

  useEffect(() => {
    void loadMatrix()
  }, [loadMatrix])

  const cellLookup = useMemo(() => {
    const map = new Map<string, MatrixCellStats>()
    for (const c of data?.cells ?? []) {
      map.set(`${c.rowKey}::${c.colKey}`, c)
    }
    return map
  }, [data])

  const selectedCell = selectedKey ? cellLookup.get(selectedKey) ?? null : null
  const rowLabelMap = useMemo(
    () => new Map((data?.rows ?? []).map(r => [r.key, r.label])),
    [data],
  )
  const colLabelMap = useMemo(
    () => new Map((data?.cols ?? []).map(c => [c.key, c.label])),
    [data],
  )

  function handleExportCsv() {
    if (!data || data.cells.length === 0) return
    const csv = '\uFEFF' + playbookMatrixToCsv(data)
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    const suffix = mode === 'host_detergent' && familyFilter !== 'all' ? `${mode}-${familyFilter}` : mode
    a.href = url
    a.download = `center-playbook-matrix-${suffix}.csv`
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
  }

  return (
    <section className="te-card p-4">
      {/* 顶部标题与三视角切换 */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-[#3b5bdb]/[0.08] text-[#3b5bdb] dark:bg-[#5c7cfa]/15 dark:text-[#91a7ff]">
            <Grid3X3 className="size-3.5" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="text-[13px] font-semibold tracking-[-0.01em] text-[#111318] dark:text-[#f3f4f6]">
                本中心实测胜率热力图 · Center Playbook Matrix
              </h4>
              {data && (
                <span className="rounded-md bg-[#f2f3f6] px-1.5 py-0.5 font-mono text-[10.5px] tabular-nums text-[#646b7a] dark:bg-[#0d0f15] dark:text-[#98a0b0]">
                  {data.coverage.totalSamples} 条实测 · {data.coverage.totalProjects} 个项目
                  {data.coverage.withResolutionCount > 0 ? ` · ${data.coverage.withResolutionCount} 条含分辨率` : ''}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-[11px] text-[#646b7a] dark:text-[#8e96a6]">
              聚合历史里程碑与 TargetOutcome v1.0 实测回流（严格脱敏），点击任意单元格可下钻失败原因与关联项目
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex rounded-lg border border-border/80 bg-[#f6f7fa] p-0.5 dark:bg-[#0d0f15]">
            {MODE_OPTIONS.map(opt => (
              <button
                key={opt.key}
                type="button"
                title={opt.hint}
                onClick={() => setMode(opt.key)}
                className={cn(
                  'rounded-md px-2.5 py-1 text-[11px] font-medium transition',
                  mode === opt.key
                    ? 'bg-white text-[#111318] shadow-[0_1px_2px_rgba(16,24,40,0.08)] dark:bg-[#1e2330] dark:text-white'
                    : 'text-[#646b7a] hover:text-[#111318] dark:text-[#8e96a6] dark:hover:text-white',
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {mode === 'host_detergent' && (
            <select
              value={familyFilter}
              onChange={e => setFamilyFilter(e.target.value as ProteinFamilyKey | 'all')}
              className="h-8 rounded-lg border border-border/80 bg-white px-2 text-[11px] text-foreground dark:bg-[#0d0f15]"
            >
              <option value="all">全部蛋白家族</option>
              {PROTEIN_FAMILY_DEFS.map(f => (
                <option key={f.key} value={f.key}>{f.label}</option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={!data || data.cells.length === 0}
            title="导出当前热力图脱敏 CSV"
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-border/80 bg-white px-2.5 text-[11px] font-medium text-foreground/85 transition hover:bg-[#f2f3f6] disabled:opacity-45 dark:bg-[#0d0f15] dark:hover:bg-[#1e222e]"
          >
            <Download className="size-3.5" />
            导出 CSV
          </button>

          <button
            type="button"
            onClick={() => void loadMatrix()}
            disabled={loading}
            title="重新聚合最新实测数据"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border/80 bg-white text-muted-foreground transition hover:bg-[#f2f3f6] hover:text-foreground disabled:opacity-50 dark:bg-[#0d0f15] dark:hover:bg-[#1e222e]"
          >
            <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
          </button>
        </div>
      </div>

      {/* 自动提炼的优选实践与避坑提示 */}
      {data && data.recommendations.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {data.recommendations.map((rec, idx) => (
            <div
              key={`${rec.kind}-${rec.family}-${idx}`}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px]',
                rec.kind === 'best_practice'
                  ? 'bg-emerald-500/[0.09] text-emerald-800 ring-1 ring-emerald-500/20 dark:bg-emerald-500/15 dark:text-emerald-200'
                  : 'bg-rose-500/[0.09] text-rose-800 ring-1 ring-rose-500/20 dark:bg-rose-500/15 dark:text-rose-200',
              )}
            >
              {rec.kind === 'best_practice' ? (
                <Sparkles className="size-3 shrink-0" />
              ) : (
                <AlertTriangle className="size-3 shrink-0" />
              )}
              <span>{rec.summary}</span>
            </div>
          ))}
        </div>
      )}

      {/* 主矩阵区域 */}
      <div className="mt-3">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
            <LoaderCircle className="size-4 animate-spin" />
            正在聚合全中心实测胜率矩阵…
          </div>
        ) : error ? (
          <div className="flex items-center gap-2 rounded-lg border border-rose-500/25 bg-rose-500/[0.07] px-3 py-2.5 text-xs text-rose-700 dark:text-rose-300">
            <AlertTriangle className="size-3.5 shrink-0" />
            {error}
          </div>
        ) : !data || data.rows.length === 0 || data.cols.length === 0 ? (
          <div className="rounded-lg bg-[#f8f9fb] px-4 py-6 text-center text-xs text-muted-foreground ring-1 ring-black/[0.045] dark:bg-[#0d0f15] dark:ring-white/[0.06]">
            当前筛选条件下暂无可聚合的实测记录。可在项目工作台「进展与回流」中录入表达宿主、去垢剂或冷冻筛样结果，即可自动点亮全中心热力图。
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg ring-1 ring-black/[0.06] dark:ring-white/[0.07]">
            <table className="w-full border-collapse text-left text-[11.5px]">
              <thead>
                <tr className="border-b border-black/[0.06] bg-[#f8f9fb] text-[10.5px] text-[#646b7a] dark:border-white/[0.07] dark:bg-[#11131a] dark:text-[#98a0b0]">
                  <th className="sticky left-0 z-10 min-w-[136px] bg-[#f8f9fb] px-3 py-2 font-medium dark:bg-[#11131a]">
                    {mode === 'host_detergent' ? '表达宿主 \\ 去垢剂' : mode === 'family_host' ? '蛋白家族 \\ 表达宿主' : '蛋白家族 \\ 去垢剂'}
                  </th>
                  {data.cols.map(col => (
                    <th key={col.key} className="min-w-[104px] px-2 py-2 text-center font-medium">
                      <div>{col.label}</div>
                      <div className="font-mono text-[9.5px] font-normal text-muted-foreground">n={col.totalSamples}</div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
                {data.rows.map(row => (
                  <tr key={row.key} className="bg-white dark:bg-[#151821]">
                    <td className="sticky left-0 z-10 border-r border-black/[0.05] bg-white px-3 py-2 font-medium text-[#111318] dark:border-white/[0.06] dark:bg-[#151821] dark:text-[#e5e7eb]">
                      <div>{row.label}</div>
                      <div className="font-mono text-[9.5px] font-normal text-muted-foreground">n={row.totalSamples}</div>
                    </td>
                    {data.cols.map(col => {
                      const key = `${row.key}::${col.key}`
                      const cell = cellLookup.get(key)
                      if (!cell) {
                        return (
                          <td key={col.key} className="px-1.5 py-1.5 text-center text-[11px] text-muted-foreground/45">
                            —
                          </td>
                        )
                      }
                      const selected = selectedKey === key
                      return (
                        <td key={col.key} className="p-1.5">
                          <button
                            type="button"
                            onClick={() => setSelectedKey(prev => (prev === key ? null : key))}
                            className={cn(
                              'flex w-full flex-col items-center justify-center rounded-lg px-2 py-2 text-center transition hover:brightness-95',
                              cellToneClass(cell, selected),
                            )}
                          >
                            <span className="font-mono text-[14px] leading-tight font-semibold tabular-nums">
                              {cell.winRatePct}%
                            </span>
                            <span className="mt-0.5 font-mono text-[10px] tabular-nums opacity-85">
                              n={cell.sampleCount}
                              {cell.medianResolutionA !== null ? ` · ${cell.medianResolutionA}Å` : ''}
                            </span>
                            {cell.lowConfidence && (
                              <span className="mt-0.5 rounded bg-black/[0.06] px-1 text-[9px] leading-tight dark:bg-white/[0.1]">
                                样本偏少
                              </span>
                            )}
                          </button>
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 图例说明 */}
      {data && data.cells.length > 0 && (
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-muted-foreground">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <span className="size-2.5 rounded-sm bg-emerald-500/35" /> 高胜率 ≥75%
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="size-2.5 rounded-sm bg-amber-500/35" /> 中等 45–74%
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="size-2.5 rounded-sm bg-rose-500/35" /> 低胜率 &lt;45%
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="size-2.5 rounded-sm border border-dashed border-black/30 dark:border-white/35" /> 虚线表示 n &lt; 3（低置信度）
            </span>
          </div>
          <span>点击色块查看明细与关联项目</span>
        </div>
      )}

      {/* 单元格交互下钻抽屉（Cell Inspector） */}
      {selectedCell && (
        <div className="mt-3 rounded-lg border border-[#3b5bdb]/25 bg-[#f8f9fd] p-3.5 dark:border-[#5c7cfa]/30 dark:bg-[#111522]">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h5 className="text-xs font-semibold text-foreground">
                  {rowLabelMap.get(selectedCell.rowKey) ?? selectedCell.rowKey} ×{' '}
                  {colLabelMap.get(selectedCell.colKey) ?? selectedCell.colKey}
                </h5>
                <span className="rounded bg-[#3b5bdb]/10 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-[#3b5bdb] dark:bg-[#5c7cfa]/20 dark:text-[#91a7ff]">
                  胜率 {selectedCell.winRatePct}%
                </span>
                {selectedCell.lowConfidence && (
                  <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-700 dark:text-amber-300">
                    样本量 n={selectedCell.sampleCount} &lt; 3，仅供参考
                  </span>
                )}
              </div>
              <div className="mt-1.5 flex flex-wrap gap-3 font-mono text-[11px] tabular-nums text-muted-foreground">
                <span>成功 {selectedCell.successCount}</span>
                {selectedCell.partialCount > 0 && <span>部分 {selectedCell.partialCount}</span>}
                <span>受阻/失败 {selectedCell.failedCount}</span>
                <span>覆盖项目 {selectedCell.projectCount}</span>
                {selectedCell.medianResolutionA !== null && (
                  <span>中位分辨率 {selectedCell.medianResolutionA} Å（最佳 {selectedCell.bestResolutionA} Å）</span>
                )}
                {selectedCell.avgYieldMgPerL !== null && <span>均产率 {selectedCell.avgYieldMgPerL} mg/L</span>}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSelectedKey(null)}
              className="rounded-md p-1 text-muted-foreground transition hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
              aria-label="关闭明细"
            >
              <X className="size-3.5" />
            </button>
          </div>

          {selectedCell.topFailures.length > 0 && (
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="text-muted-foreground">高频踩坑：</span>
              {selectedCell.topFailures.map(f => (
                <span
                  key={f.tag}
                  className="rounded-md bg-rose-500/10 px-2 py-0.5 text-rose-700 dark:text-rose-300"
                >
                  {FAILURE_TAG_LABELS[f.tag] ?? f.tag} ×{f.count}
                </span>
              ))}
            </div>
          )}

          {selectedCell.sampleProjects.length > 0 && (
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="text-muted-foreground">脱敏关联项目：</span>
              {selectedCell.sampleProjects.map(p => (
                <button
                  key={p.projectId}
                  type="button"
                  disabled={!onSelectProject}
                  onClick={() => onSelectProject?.(p.projectId)}
                  className="inline-flex items-center gap-1 rounded-md border border-border/80 bg-white px-2 py-0.5 font-mono text-[10.5px] text-foreground transition hover:border-[#3b5bdb]/50 hover:text-[#3b5bdb] disabled:cursor-default dark:bg-[#151821]"
                >
                  <span>{p.projectCode}</span>
                  {p.resolutionA !== null && <span className="text-muted-foreground">{p.resolutionA}Å</span>}
                  {onSelectProject && <ArrowUpRight className="size-3 opacity-60" />}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
