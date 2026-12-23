'use client'

import { useEffect, useState } from 'react'
import {
  AlertTriangle,
  Box,
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  FileSpreadsheet,
  FlaskConical,
  FolderPlus,
  LoaderCircle,
  Sparkles,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { toast } from '@/hooks/use-toast'
import type { ConstructDesignPlan, SequenceTrackBundle } from '@/lib/agent/construct-designer-agent'
import {
  formatConstructHandoverCsv,
  formatConstructHandoverMarkdown,
  type ConstructBiophysics,
  type ConstructStructure3dMeta,
} from '@/lib/eval/construct-biophysics'
import type { ProposedConstructItem } from '@/lib/projects/eval-to-constructs'
import { getLlmEngineOverride } from './api'
import { Construct3dPreview } from './construct-3d-preview'
import { SequenceConstructTrack } from './sequence-construct-track'

export interface ConstructDesignPanelProps {
  jobId: string
  targetLabel?: string
}

interface ProjectLite {
  id: string
  code: string
  name: string
}

interface DesignResponse {
  ok: boolean
  plan?: ConstructDesignPlan
  projectConstructs?: ProposedConstructItem[]
  sequenceTracks?: SequenceTrackBundle
  constructBiophysics?: Array<ConstructBiophysics | null>
  structure3d?: ConstructStructure3dMeta | null
  usedFallback?: boolean
  warning?: string
  agentMeta?: {
    durationMs: number
    internalHitCount: number
  }
  error?: string
}

const METHOD_OPTIONS: Array<{ value: 'auto' | 'X-ray' | 'Cryo-EM' | 'NMR'; label: string }> = [
  { value: 'auto', label: '自动推荐' },
  { value: 'Cryo-EM', label: 'Cryo-EM' },
  { value: 'X-ray', label: 'X-ray' },
  { value: 'NMR', label: 'NMR' },
]

/**
 * P4-1：AI 构建体与表达纯化初筛方案面板（对接 POST /api/jobs/[id]/design-constructs）。
 * 支持一键生成 3–5 个可执行构建体、查看去垢剂/缓冲液初筛矩阵，并批量导入到指定立项项目。
 */
export function ConstructDesignPanel({ jobId, targetLabel }: ConstructDesignPanelProps) {
  const [open, setOpen] = useState(false)
  const [preferredMethod, setPreferredMethod] = useState<'auto' | 'X-ray' | 'Cryo-EM' | 'NMR'>('auto')
  const [constraints, setConstraints] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<DesignResponse | null>(null)

  // P5-1：3D 边界联动预览状态
  const [show3d, setShow3d] = useState(false)
  const [active3dIndex, setActive3dIndex] = useState(0)

  // 一键导入立项项目
  const [projects, setProjects] = useState<ProjectLite[]>([])
  const [selectedProjectId, setSelectedProjectId] = useState('')
  const [importing, setImporting] = useState(false)
  const [importedCount, setImportedCount] = useState<number | null>(null)

  useEffect(() => {
    setResult(null)
    setError(null)
    setImportedCount(null)
    setShow3d(false)
    setActive3dIndex(0)
  }, [jobId])

  useEffect(() => {
    if (!result?.ok || projects.length > 0) return
    let cancelled = false
    fetch('/api/projects')
      .then(r => r.json())
      .then((d: { ok?: boolean; items?: ProjectLite[]; projects?: ProjectLite[] }) => {
        const list = Array.isArray(d.items) ? d.items : Array.isArray(d.projects) ? d.projects : []
        if (!cancelled && d.ok && list.length > 0) {
          setProjects(list)
          setSelectedProjectId(list[0].id)
        }
      })
      .catch(() => { /* 无项目权限或未立项时静默忽略 */ })
    return () => {
      cancelled = true
    }
  }, [result?.ok, projects.length])

  async function handleGenerate() {
    if (loading) return
    setLoading(true)
    setError(null)
    setImportedCount(null)
    try {
      const llm = getLlmEngineOverride()
      const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/design-constructs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          preferredMethod,
          constraints: constraints.trim() || undefined,
          llm: llm
            ? {
                providerKey: llm.providerKey,
                baseUrl: llm.baseUrl,
                apiKey: llm.apiKey,
                model: llm.model,
              }
            : undefined,
        }),
      })
      const data = (await res.json().catch(() => ({}))) as DesignResponse
      if (!res.ok || !data.ok || !data.plan) {
        setError(data.error || '构建体设计生成失败')
        return
      }
      setResult(data)
      setOpen(true)
    } catch {
      setError('网络异常，构建体设计请求失败')
    } finally {
      setLoading(false)
    }
  }

  async function handleImportToProject() {
    if (!selectedProjectId || !result?.projectConstructs?.length || importing) return
    setImporting(true)
    let okCount = 0
    try {
      for (const item of result.projectConstructs) {
        const res = await fetch(`/api/projects/${encodeURIComponent(selectedProjectId)}/constructs`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: item.name,
            targetId: item.targetId,
            range: item.range,
            mutation: item.mutation,
            vector: item.vector,
            tag: item.tag,
            host: item.host,
            status: 'designing',
            notes: item.rationale,
          }),
        })
        if (res.ok) okCount += 1
      }
      setImportedCount(okCount)
      toast({
        title: `已导入 ${okCount} 个构建体`,
        description: '已写入所选立项项目的构建体矩阵，可在「项目管理 → 构建体」中继续跟进。',
      })
    } catch {
      toast({ title: '导入失败', description: '写入项目构建体时发生网络错误', variant: 'destructive' })
    } finally {
      setImporting(false)
    }
  }

  function handleDownloadHandover(format: 'csv' | 'md') {
    if (!result?.plan) return
    const label = targetLabel || jobId
    const bioList = result.constructBiophysics ?? []
    const content =
      format === 'csv'
        ? formatConstructHandoverCsv(label, result.plan.constructs, bioList)
        : formatConstructHandoverMarkdown(label, result.plan.strategySummary, result.plan.constructs, bioList)
    const mime = format === 'csv' ? 'text/csv;charset=utf-8' : 'text/markdown;charset=utf-8'
    const safeName = label.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 48) || 'constructs'
    const blob = new Blob([content], { type: mime })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${safeName}-construct-handover.${format}`
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
  }

  const plan = result?.plan
  const biophysicsList = result?.constructBiophysics ?? []

  return (
    <div className="flex flex-col gap-3 border-t border-black/[0.06] pt-4 dark:border-white/[0.06]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="te-badge-cobalt inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold">
            <FlaskConical className="size-3" />
            AI 构建体与纯化初筛方案
          </span>
          <span className="text-xs text-muted-foreground">
            基于结构域、PDB 先例边界与实验室经验生成 3–5 个可执行构建体
          </span>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setOpen(v => !v)}
          className="h-7 gap-1.5 rounded-md px-2.5 text-[11px] font-medium"
        >
          {open ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />}
          {open ? '收起构建体设计' : plan ? '查看构建体方案' : '生成构建体方案'}
        </Button>
      </div>

      {open && (
        <div className="te-tray space-y-3.5 rounded-xl border p-4">
          {/* 控制条 */}
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="flex flex-wrap items-center gap-1">
              {METHOD_OPTIONS.map(opt => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setPreferredMethod(opt.value)}
                  className={cn(
                    'h-7 rounded-md px-2.5 text-[11px] font-medium transition-all',
                    preferredMethod === opt.value
                      ? 'te-btn-primary'
                      : 'te-btn-secondary text-muted-foreground hover:text-foreground',
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={constraints}
              onChange={e => setConstraints(e.target.value)}
              placeholder={`可选约束（如：${targetLabel ? `${targetLabel} ` : ''}优先 HEK293F、避免高浓度 DDM、需保留配体口袋…）`}
              maxLength={500}
              className="h-8 min-w-0 flex-1 rounded-md border border-black/[0.09] bg-white px-2.5 text-xs outline-none transition focus:border-[#3b5bdb] focus:ring-2 focus:ring-[#3b5bdb]/20 dark:border-white/[0.1] dark:bg-[#151821] dark:focus:border-[#5c7cfa] dark:focus:ring-[#5c7cfa]/20"
            />
            <Button
              type="button"
              size="sm"
              disabled={loading}
              onClick={() => void handleGenerate()}
              className="h-8 shrink-0 gap-1.5 px-3 text-xs font-medium"
            >
              {loading ? <LoaderCircle className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
              {loading ? 'Agent 设计中…' : plan ? '重新生成' : '生成构建体方案'}
            </Button>
          </div>

          {error && (
            <div className="flex items-start gap-2 rounded-md border border-red-500/30 bg-red-500/[0.06] px-3 py-2 text-xs text-red-700 dark:text-red-300">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {plan && (
            <div className="space-y-3">
              {/* 策略总览 */}
              <div className="te-card p-3.5 text-xs leading-relaxed">
                <div className="mb-1.5 flex flex-wrap items-center gap-2">
                  <span className="font-semibold tracking-tight text-foreground">总体策略</span>
                  <span className="rounded-md border border-emerald-600/20 bg-emerald-500/[0.08] px-1.5 py-0.5 font-mono text-[10.5px] text-emerald-700 dark:border-emerald-400/25 dark:bg-emerald-500/[0.12] dark:text-emerald-300">
                    首选宿主：{plan.preferredHost}
                  </span>
                  <span className="rounded-md bg-black/[0.04] px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground dark:bg-white/[0.06]">
                    备选：{plan.backupHost}
                  </span>
                  {result?.usedFallback && (
                    <span className="rounded-md border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10.5px] text-amber-700 dark:text-amber-300">
                      确定性基线兜底
                    </span>
                  )}
                  {result?.agentMeta && (
                    <span className="ml-auto font-mono text-[10px] tabular-nums text-muted-foreground">
                      {(result.agentMeta.durationMs / 1000).toFixed(1)}s · 内部经验 {result.agentMeta.internalHitCount} 条
                    </span>
                  )}
                </div>
                <p className="text-foreground/85">{plan.strategySummary}</p>
                {result?.warning && (
                  <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-300">提示：{result.warning}</p>
                )}
              </div>

              {/* P4-3：1D 序列域与构建体边界对齐轨道图 */}
              {result?.sequenceTracks && (
                <SequenceConstructTrack tracks={result.sequenceTracks} constructs={plan.constructs} />
              )}

              {/* P5-1：Mol* 3D 构建体边界联动预览 */}
              {show3d && result?.structure3d && (
                <Construct3dPreview
                  structure3d={result.structure3d}
                  constructs={plan.constructs}
                  biophysicsList={biophysicsList}
                  activeIndex={active3dIndex}
                  onSelectIndex={setActive3dIndex}
                  onClose={() => setShow3d(false)}
                />
              )}

              {/* 构建体清单表（含 P5-1 理化参数与边界预警） */}
              <div className="te-card overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="te-tray border-b text-[11px] text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2.5 font-medium">构建体名称</th>
                      <th className="px-3 py-2.5 font-medium">残基与理化参数</th>
                      <th className="px-3 py-2.5 font-medium">路线 / 宿主</th>
                      <th className="px-3 py-2.5 font-medium">载体 / 标签</th>
                      <th className="px-3 py-2.5 font-medium">设计依据与缓冲/风险预警</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.05]">
                    {plan.constructs.map((c, idx) => {
                      const bio = biophysicsList[idx] ?? null
                      return (
                        <tr key={`${c.name}-${idx}`} className="align-top transition-colors hover:bg-black/[0.015] dark:hover:bg-white/[0.02]">
                          <td className="px-3 py-2.5 font-mono font-medium text-foreground">
                            <div className="flex items-center gap-1.5">
                              <span>{c.name}</span>
                              {result?.structure3d && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActive3dIndex(idx)
                                    setShow3d(true)
                                  }}
                                  title="在 3D 结构中定位该构建体区间"
                                  className="inline-flex items-center gap-0.5 rounded-md border border-[#3b5bdb]/25 bg-[#3b5bdb]/[0.07] px-1.5 py-0.5 text-[9.5px] font-medium text-[#3b5bdb] transition-colors hover:bg-[#3b5bdb]/[0.14] dark:border-[#748ffc]/30 dark:bg-[#4c6ef5]/[0.14] dark:text-[#91a7ff] dark:hover:bg-[#4c6ef5]/[0.24]"
                                >
                                  <Box className="size-2.5" />
                                  3D
                                </button>
                              )}
                            </div>
                            <div className="mt-0.5 text-[10px] font-normal text-muted-foreground">
                              {bio
                                ? `${bio.mwKda.toFixed(1)} kDa · pI ${bio.theoreticalPi.toFixed(2)}`
                                : c.expectedKda != null
                                  ? `~${c.expectedKda.toFixed(1)} kDa`
                                  : null}
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-2.5 py-2 font-mono text-[11px] text-foreground/85">
                            <div>
                              {c.startAa}–{c.endAa} aa
                              {bio ? <span className="ml-1 text-[10px] text-muted-foreground">({bio.lengthAa})</span> : null}
                            </div>
                            {bio && (
                              <div className="mt-0.5 text-[9.5px] text-muted-foreground">
                                A280(0.1%): {bio.abs01Percent.toFixed(2)} · GRAVY: {bio.gravy.toFixed(2)}
                              </div>
                            )}
                            {bio && (bio.cysCount > 0 || bio.nGlycoSites.length > 0) && (
                              <div className="text-[9.5px] text-muted-foreground">
                                {bio.cysCount} Cys · {bio.nGlycoSites.length} N-Glyco
                              </div>
                            )}
                            {c.mutation && (
                              <div className="text-[10px] text-amber-700 dark:text-amber-300">{c.mutation}</div>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-[11px]">
                            <span className="rounded-md border border-[#3b5bdb]/20 bg-[#3b5bdb]/[0.07] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#3b5bdb] dark:border-[#748ffc]/25 dark:bg-[#4c6ef5]/[0.14] dark:text-[#91a7ff]">
                              {c.targetMethod}
                            </span>
                            <div className="mt-1 text-muted-foreground">{c.host}</div>
                          </td>
                          <td className="px-2.5 py-2 font-mono text-[11px] text-foreground/80">
                            <div>{c.vector}</div>
                            <div className="text-[10px] text-muted-foreground">{c.tag}</div>
                          </td>
                          <td className="px-2.5 py-2 text-[11px] leading-relaxed text-foreground/85">
                            <div>{c.rationale}</div>
                            {c.detergentOrBuffer && (
                              <div className="mt-0.5 font-mono text-[10px] text-emerald-700 dark:text-emerald-400">
                                体系：{c.detergentOrBuffer}
                              </div>
                            )}
                            {bio && bio.boundaryWarnings.length > 0 && (
                              <div className="mt-1 flex items-start gap-1 rounded border border-amber-500/30 bg-amber-500/[0.08] px-1.5 py-0.5 text-[10px] text-amber-800 dark:text-amber-300">
                                <AlertTriangle className="mt-0.5 size-3 shrink-0" />
                                <span>{bio.boundaryWarnings.join('；')}</span>
                              </div>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>

              {/* 初筛矩阵与风险 */}
              <div className="grid gap-2.5 md:grid-cols-2">
                <div className="te-card p-3 text-[11px]">
                  <div className="mb-1.5 font-semibold text-foreground">纯化与去垢剂初筛矩阵</div>
                  <div className="space-y-1 text-muted-foreground">
                    <div>
                      <span className="font-medium text-foreground/80">体系：</span>
                      {plan.screeningMatrix.detergentsOrBuffers.join(' / ')}
                    </div>
                    <div>
                      <span className="font-medium text-foreground/80">QC 检查点：</span>
                      {plan.screeningMatrix.qcCheckpoints.join(' → ')}
                    </div>
                  </div>
                </div>
                {plan.keyRisks.length > 0 && (
                  <div className="rounded-xl border border-amber-500/25 bg-amber-500/[0.04] p-3 text-[11px] dark:bg-amber-500/[0.06]">
                    <div className="mb-1.5 font-semibold text-amber-800 dark:text-amber-300">关键实验风险</div>
                    <ul className="list-disc space-y-0.5 pl-4 text-foreground/80">
                      {plan.keyRisks.map((r, i) => (
                        <li key={i}>{r}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              {/* P5-1：湿实验交接导出、3D 联动与一键写入立项项目 */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-black/[0.06] pt-3 dark:border-white/[0.06]">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => handleDownloadHandover('csv')}
                    className="h-7 gap-1 border-black/[0.09] bg-white px-2.5 text-[11px] hover:bg-black/[0.025] dark:border-white/[0.1] dark:bg-white/[0.04] dark:hover:bg-white/[0.08]"
                  >
                    <FileSpreadsheet className="size-3 text-emerald-600 dark:text-emerald-400" />
                    导出交接表 (CSV)
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => handleDownloadHandover('md')}
                    className="h-7 gap-1 border-black/[0.09] bg-white px-2.5 text-[11px] hover:bg-black/[0.025] dark:border-white/[0.1] dark:bg-white/[0.04] dark:hover:bg-white/[0.08]"
                  >
                    <Download className="size-3" />
                    交接单 (MD)
                  </Button>
                  {result?.structure3d && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setShow3d(v => !v)}
                      className="h-7 gap-1 border-[#3b5bdb]/25 bg-[#3b5bdb]/[0.06] px-2.5 text-[11px] font-medium text-[#3b5bdb] hover:bg-[#3b5bdb]/[0.12] dark:border-[#748ffc]/30 dark:bg-[#4c6ef5]/[0.12] dark:text-[#91a7ff] dark:hover:bg-[#4c6ef5]/[0.22]"
                    >
                      <Box className="size-3" />
                      {show3d ? '隐藏 3D 边界' : '3D 边界校验'}
                    </Button>
                  )}
                </div>

                {projects.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] font-medium text-muted-foreground">同步至项目：</span>
                    <select
                      value={selectedProjectId}
                      onChange={e => setSelectedProjectId(e.target.value)}
                      className="h-7 max-w-56 rounded-md border border-black/[0.09] bg-white px-2 text-xs text-foreground dark:border-white/[0.1] dark:bg-[#151821]"
                    >
                      {projects.map(p => (
                        <option key={p.id} value={p.id}>
                          {p.code} · {p.name}
                        </option>
                      ))}
                    </select>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={importing || !selectedProjectId}
                      onClick={() => void handleImportToProject()}
                      className="h-7 gap-1.5 border-[#3b5bdb]/25 bg-[#3b5bdb]/[0.06] px-2.5 text-[11px] font-medium text-[#3b5bdb] hover:bg-[#3b5bdb]/[0.12] dark:border-[#748ffc]/30 dark:bg-[#4c6ef5]/[0.12] dark:text-[#91a7ff] dark:hover:bg-[#4c6ef5]/[0.22]"
                    >
                      {importing ? (
                        <LoaderCircle className="size-3 animate-spin" />
                      ) : importedCount != null ? (
                        <Check className="size-3" />
                      ) : (
                        <FolderPlus className="size-3" />
                      )}
                      {importedCount != null ? `已导入 ${importedCount} 个` : `导入全部 ${plan.constructs.length} 个`}
                    </Button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
