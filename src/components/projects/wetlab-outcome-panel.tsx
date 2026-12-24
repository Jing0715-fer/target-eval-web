'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  FlaskConical,
  LoaderCircle,
  Sparkles,
  AlertTriangle,
} from 'lucide-react'
import type { ProjectDetail } from './types'
import { buildProjectAuthHeaders } from '@/lib/projects/role'
import {
  FAILURE_TAXONOMY_LABELS,
  FAILURE_TAXONOMY_VALUES,
  GRID_SCREENING_VERDICTS,
  GRID_VERDICT_LABELS,
  OLIGOMER_STATES,
  OUTCOME_STAGES,
  OUTCOME_VERDICTS,
  TARGET_OUTCOME_SCHEMA_VERSION,
  type TargetPriorSummary,
} from '@/lib/projects/target-outcome-schema'

const STAGE_LABELS: Record<(typeof OUTCOME_STAGES)[number], string> = {
  expression: '表达测试',
  purification: '蛋白纯化',
  neg_stain: '负染质控',
  cryo_screen: '冷冻制样筛查',
  data_collect: '电镜数据收集',
  model_build: '三维重构 / 建模',
}

const VERDICT_LABELS: Record<(typeof OUTCOME_VERDICTS)[number], string> = {
  success: '成功达标',
  partial: '部分达标',
  blocked: '阶段受阻',
  failed: '实验失败',
}

const OLIGOMER_LABELS: Record<(typeof OLIGOMER_STATES)[number], string> = {
  monomer: '单体',
  dimer: '二聚体',
  trimer: '三聚体',
  tetramer: '四聚体',
  complex: '多亚基复合物',
  aggregate: '聚集体',
  heterogeneous: '多态不均一',
  unknown: '未知',
}

type FailureKey = (typeof FAILURE_TAXONOMY_VALUES)[number]

interface OutcomeListItem {
  kbChunkId: string
  targetId: string | null
  title: string
  markdown?: string
  meta?: Record<string, unknown>
  updatedAt: string
}

interface WetlabOutcomePanelProps {
  detail: ProjectDetail
  onDetailUpdated: (proj: ProjectDetail, msg?: string) => void
}

export function WetlabOutcomePanel({ detail, onDetailUpdated }: WetlabOutcomePanelProps) {
  const [priors, setPriors] = useState<Record<string, TargetPriorSummary>>({})
  const [outcomes, setOutcomes] = useState<OutcomeListItem[]>([])
  const [historyOpen, setHistoryOpen] = useState(false)
  const [expandedChunkId, setExpandedChunkId] = useState<string | null>(null)
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null)
  const [revokingId, setRevokingId] = useState<string | null>(null)
  const [loadingPriors, setLoadingPriors] = useState(false)
  const [formOpen, setFormOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [successMsg, setSuccessMsg] = useState<string | null>(null)
  const [exportingContract, setExportingContract] = useState(false)
  const [copiedCurl, setCopiedCurl] = useState(false)

  // 表单字段
  const [stage, setStage] = useState<(typeof OUTCOME_STAGES)[number]>('cryo_screen')
  const [verdict, setVerdict] = useState<(typeof OUTCOME_VERDICTS)[number]>('success')
  const [targetId, setTargetId] = useState(detail.targetIds[0] ?? '')
  const [constructName, setConstructName] = useState(detail.constructs[0]?.name ?? '')
  const [expressionHost, setExpressionHost] = useState(detail.constructs[0]?.host ?? '')
  const [detergent, setDetergent] = useState('')
  const [buffer, setBuffer] = useState('')
  const [yieldMgPerL, setYieldMgPerL] = useState('')
  const [purityPct, setPurityPct] = useState('')
  const [oligomerState, setOligomerState] = useState<'' | (typeof OLIGOMER_STATES)[number]>('')
  const [gridType, setGridType] = useState('')
  const [gridScreeningVerdict, setGridScreeningVerdict] = useState<'' | (typeof GRID_SCREENING_VERDICTS)[number]>('')
  const [finalResolutionA, setFinalResolutionA] = useState('')
  const [particleCount, setParticleCount] = useState('')
  const [failureTaxonomy, setFailureTaxonomy] = useState<FailureKey[]>([])
  const [rescueActionTaken, setRescueActionTaken] = useState('')
  const [notes, setNotes] = useState('')

  const loadPriors = useCallback(async () => {
    setLoadingPriors(true)
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}/outcomes`).then(r => r.json())
      if (res?.ok) {
        setPriors(res.priors ?? {})
        setOutcomes(Array.isArray(res.outcomes) ? (res.outcomes as OutcomeListItem[]) : [])
      }
    } catch {
      // 静默降级，不阻断工作台主视图
    } finally {
      setLoadingPriors(false)
    }
  }, [detail.id])

  async function handleRevokeOutcome(kbChunkId: string) {
    setRevokingId(kbChunkId)
    setError(null)
    setSuccessMsg(null)
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}/outcomes/revoke`, {
        method: 'POST',
        headers: buildProjectAuthHeaders({ json: true }),
        body: JSON.stringify({ kbChunkId }),
      })
      const json = (await res.json()) as { ok?: boolean; error?: string; priors?: Record<string, TargetPriorSummary> }
      if (!res.ok || !json.ok) {
        setError(json.error || '撤销并重算权重失败')
        return
      }
      if (json.priors) setPriors(json.priors)
      setConfirmRevokeId(null)
      setSuccessMsg('已撤销该条实测回流并从零态重算靶点经验权重')
      await loadPriors()
    } catch {
      setError('网络异常，撤销实测回流失败')
    } finally {
      setRevokingId(null)
    }
  }

  useEffect(() => {
    setTargetId(detail.targetIds[0] ?? '')
    setConstructName(detail.constructs[0]?.name ?? '')
    setExpressionHost(detail.constructs[0]?.host ?? '')
    setError(null)
    setSuccessMsg(null)
    void loadPriors()
  }, [detail.id, detail.targetIds, detail.constructs, loadPriors])

  function toggleFailure(key: FailureKey) {
    setFailureTaxonomy(prev => (prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key].slice(0, 6)))
  }

  async function handleExportContract() {
    if (exportingContract) return
    setExportingContract(true)
    setError(null)
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}/outcome-contract`)
      const data = await res.json()
      if (!res.ok || !data?.ok) {
        setError(data?.error || '导出先验契约 JSON 失败')
        return
      }
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      const safeCode = (detail.geniusCode || detail.code || detail.id).replace(/[^A-Za-z0-9._-]+/g, '-')
      a.href = url
      a.download = `${safeCode}-outcome-contract-v1.json`
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
      setSuccessMsg('已导出脱敏先验契约 JSON（可直接供 StructAgent / MolVision 初始化消费）')
    } catch {
      setError('导出先验契约 JSON 异常，请稍后重试')
    } finally {
      setExportingContract(false)
    }
  }

  async function handleCopyIngestCurl() {
    setError(null)
    const origin = typeof window !== 'undefined' ? window.location.origin : ''
    const projectCode = detail.geniusCode || detail.code
    const firstTarget = detail.targetIds[0] || ''
    const sampleBody = JSON.stringify({
      schemaVersion: TARGET_OUTCOME_SCHEMA_VERSION,
      sourceSystem: 'struct_agent',
      projectCode,
      externalRunId: `run-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-001`,
      ...(firstTarget ? { targetId: firstTarget } : {}),
      constructName: detail.constructs[0]?.name || 'WT',
      stage: 'data_collect',
      verdict: 'success',
      finalResolutionA: 2.8,
      particleCount: 180000,
    })
    const cmd = [
      `curl -X POST "${origin}/api/integrations/outcomes/ingest"`,
      '  -H "Content-Type: application/json"',
      '  -H "Authorization: Bearer $INTEGRATION_API_TOKEN"',
      `  -d '${sampleBody}'`,
    ].join(' \\\n')
    try {
      await navigator.clipboard.writeText(cmd)
      setCopiedCurl(true)
      window.setTimeout(() => setCopiedCurl(false), 1800)
    } catch {
      setError('无法写入剪贴板，请检查浏览器权限')
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (submitting) return
    setSubmitting(true)
    setError(null)
    setSuccessMsg(null)

    const payload: Record<string, unknown> = {
      schemaVersion: TARGET_OUTCOME_SCHEMA_VERSION,
      stage,
      verdict,
      ...(targetId.trim() ? { targetId: targetId.trim() } : {}),
      ...(constructName.trim() ? { constructName: constructName.trim() } : {}),
      ...(expressionHost.trim() ? { expressionHost: expressionHost.trim() } : {}),
      ...(detergent.trim() ? { detergent: detergent.trim() } : {}),
      ...(buffer.trim() ? { buffer: buffer.trim() } : {}),
      ...(yieldMgPerL.trim() ? { yieldMgPerL: Number(yieldMgPerL) } : {}),
      ...(purityPct.trim() ? { purityPct: Number(purityPct) } : {}),
      ...(oligomerState ? { oligomerState } : {}),
      ...(gridType.trim() ? { gridType: gridType.trim() } : {}),
      ...(gridScreeningVerdict ? { gridScreeningVerdict } : {}),
      ...(finalResolutionA.trim() ? { finalResolutionA: Number(finalResolutionA) } : {}),
      ...(particleCount.trim() ? { particleCount: Math.round(Number(particleCount)) } : {}),
      ...(failureTaxonomy.length > 0 ? { failureTaxonomy } : {}),
      ...(rescueActionTaken.trim() ? { rescueActionTaken: rescueActionTaken.trim() } : {}),
      ...(notes.trim() ? { notes: notes.trim() } : {}),
      recordedAt: new Date().toISOString().slice(0, 10),
    }

    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}/outcomes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }).then(r => r.json())

      if (!res?.ok) {
        setError(res?.error || '回流湿实验结果失败')
        return
      }

      if (res.priors) setPriors(res.priors)
      void loadPriors()
      setSuccessMsg(
        res.updatedTargets?.length
          ? `已回流并更新 ${res.updatedTargets.join(', ')} 的本中心经验权重`
          : '已记录实测回流并写入项目里程碑与知识库',
      )
      setFormOpen(false)
      setDetergent('')
      setBuffer('')
      setYieldMgPerL('')
      setPurityPct('')
      setFinalResolutionA('')
      setParticleCount('')
      setFailureTaxonomy([])
      setRescueActionTaken('')
      setNotes('')

      if (res.project) {
        onDetailUpdated(res.project as ProjectDetail, '已回流湿实验/制样结果并同步校准知识库先验')
      }
    } catch {
      setError('网络请求异常，请稍后重试')
    } finally {
      setSubmitting(false)
    }
  }

  const priorEntries = Object.entries(priors)
  const activePriors = priorEntries.filter(([, p]) => p.hasPrior)

  return (
    <section className="mb-4 rounded-xl border border-border/75 bg-white p-4 shadow-[0_1px_2px_rgba(16,24,40,0.035)] dark:bg-[#151821]">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2">
          <span className="flex size-7 items-center justify-center rounded-lg bg-[#3b5bdb]/[0.08] text-[#3b5bdb] dark:bg-[#5c7cfa]/15 dark:text-[#91a7ff]">
            <Sparkles className="size-3.5" />
          </span>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-[13px] font-semibold text-foreground">本中心历史实测先验 · TargetOutcome v1.0</h3>
              {outcomes.length > 0 && (
                <span className="rounded-md bg-[#f2f3f6] px-1.5 py-0.5 font-mono text-[10.5px] tabular-nums text-muted-foreground dark:bg-[#0d0f15]">
                  {outcomes.length} 条回流
                </span>
              )}
            </div>
            <p className="text-[11px] text-muted-foreground">
              回填表达纯化与冷冻筛样实测结果，自动校准靶点经验权重并反哺后续评估与构建体设计
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleExportContract()}
            disabled={exportingContract}
            title="下载当前项目的脱敏构建体序列与本中心实测先验 JSON"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border/80 bg-white px-2.5 text-[11.5px] font-medium text-foreground/85 transition hover:bg-[#f2f3f6] disabled:opacity-60 dark:bg-[#0d0f15] dark:hover:bg-[#1e222e]"
          >
            {exportingContract ? <LoaderCircle className="size-3.5 animate-spin" /> : <Download className="size-3.5" />}
            导出先验 JSON
          </button>
          <button
            type="button"
            onClick={() => void handleCopyIngestCurl()}
            title="复制下游工具链回推 /api/integrations/outcomes/ingest 的标准 curl 示例"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border/80 bg-white px-2.5 text-[11.5px] font-medium text-foreground/85 transition hover:bg-[#f2f3f6] dark:bg-[#0d0f15] dark:hover:bg-[#1e222e]"
          >
            {copiedCurl ? <Check className="size-3.5 text-emerald-600 dark:text-emerald-400" /> : <Copy className="size-3.5" />}
            {copiedCurl ? '已复制 curl' : '复制回推示例'}
          </button>
          <button
            type="button"
            onClick={() => {
              setFormOpen(v => !v)
              setError(null)
            }}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#18181b] px-3 text-xs font-medium text-white shadow-[0_1px_2px_rgba(0,0,0,0.16)] transition hover:bg-[#27272a] dark:bg-[#4c6ef5] dark:hover:bg-[#5c7cfa]"
          >
            <FlaskConical className="size-3.5" />
            回流湿实验 / 制样结果
            {formOpen ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
          </button>
        </div>
      </div>

      {/* 本中心实测先验卡片区 */}
      <div className="mt-3">
        {loadingPriors ? (
          <div className="flex items-center gap-1.5 py-2 text-xs text-muted-foreground">
            <LoaderCircle className="size-3.5 animate-spin" />
            正在读取本中心实测先验…
          </div>
        ) : activePriors.length > 0 ? (
          <div className="grid gap-2.5 sm:grid-cols-2">
            {activePriors.map(([tid, p]) => (
              <div
                key={tid}
                className="rounded-lg bg-[#f8f9fb] p-3 ring-1 ring-black/[0.05] dark:bg-[#0d0f15] dark:ring-white/[0.06]"
              >
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="font-mono text-xs font-semibold text-[#3b5bdb] dark:text-[#91a7ff]">{tid}</span>
                  <span className="rounded-md bg-emerald-500/10 px-2 py-0.5 font-mono text-[10.5px] font-medium text-emerald-700 dark:text-emerald-300">
                    {p.badgeLabel}
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
                  {p.recommendedHost && (
                    <span className="rounded-md bg-white px-2 py-0.5 text-foreground/85 ring-1 ring-black/[0.06] dark:bg-[#151821] dark:ring-white/[0.08]">
                      优选宿主：{p.recommendedHost}
                    </span>
                  )}
                  {p.avgResolutionA !== null && (
                    <span className="rounded-md bg-white px-2 py-0.5 font-mono text-foreground/85 ring-1 ring-black/[0.06] dark:bg-[#151821] dark:ring-white/[0.08]">
                      均值 {p.avgResolutionA} Å
                    </span>
                  )}
                  {p.preferredDetergents.map(d => (
                    <span
                      key={`ok-${d}`}
                      className="rounded-md bg-emerald-500/10 px-2 py-0.5 text-emerald-700 dark:text-emerald-300"
                    >
                      可用去垢剂：{d}
                    </span>
                  ))}
                  {p.avoidDetergents.map(d => (
                    <span
                      key={`no-${d}`}
                      className="rounded-md bg-rose-500/10 px-2 py-0.5 text-rose-700 dark:text-rose-300"
                    >
                      慎用：{d}
                    </span>
                  ))}
                </div>
                {p.recentCalibrationNotes.length > 0 && (
                  <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
                    {p.recentCalibrationNotes[0]}
                  </p>
                )}
              </div>
            ))}
          </div>
        ) : (
          <div className="rounded-lg bg-[#f8f9fb] px-3 py-2 text-[11.5px] text-muted-foreground ring-1 ring-black/[0.045] dark:bg-[#0d0f15] dark:ring-white/[0.06]">
            {detail.targetIds.length > 0
              ? `关联靶点 ${detail.targetIds.join(', ')} 暂无本中心历史实测先验——点击右上角按钮录入首批表达/制样结果即可开启经验校准。`
              : '本项目尚未关联标准 UniProt 靶点，仍可录入实测回流沉淀至项目里程碑与知识库。'}
          </div>
        )}
      </div>

      {successMsg && (
        <div className="mt-2.5 flex items-center gap-1.5 rounded-lg border border-emerald-500/25 bg-emerald-500/[0.07] px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="size-3.5 shrink-0" />
          {successMsg}
        </div>
      )}

      {error && (
        <div className="mt-2.5 flex items-center gap-1.5 rounded-lg border border-rose-500/25 bg-rose-500/[0.07] px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
          <AlertTriangle className="size-3.5 shrink-0" />
          {error}
        </div>
      )}

      {/* 湿实验 / 冷冻制样结果一键回流表单 */}
      {formOpen && (
        <form
          onSubmit={e => void handleSubmit(e)}
          className="mt-3.5 space-y-3 rounded-lg border border-border/70 bg-[#fafafb] p-3.5 dark:bg-[#0d0f15]"
        >
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            <label className="space-y-1 text-[11px] text-muted-foreground">
              <span>实验阶段 *</span>
              <select
                value={stage}
                onChange={e => setStage(e.target.value as (typeof OUTCOME_STAGES)[number])}
                className="h-8 w-full rounded-md border border-border bg-white px-2 text-xs text-foreground dark:bg-[#151821]"
              >
                {OUTCOME_STAGES.map(s => (
                  <option key={s} value={s}>{STAGE_LABELS[s]}</option>
                ))}
              </select>
            </label>

            <label className="space-y-1 text-[11px] text-muted-foreground">
              <span>实测结论 *</span>
              <select
                value={verdict}
                onChange={e => setVerdict(e.target.value as (typeof OUTCOME_VERDICTS)[number])}
                className="h-8 w-full rounded-md border border-border bg-white px-2 text-xs text-foreground dark:bg-[#151821]"
              >
                {OUTCOME_VERDICTS.map(v => (
                  <option key={v} value={v}>{VERDICT_LABELS[v]}</option>
                ))}
              </select>
            </label>

            <label className="space-y-1 text-[11px] text-muted-foreground">
              <span>靶点 ID（UniProt）</span>
              <input
                value={targetId}
                onChange={e => setTargetId(e.target.value)}
                placeholder="如 P12345"
                className="h-8 w-full rounded-md border border-border bg-white px-2 font-mono text-xs text-foreground dark:bg-[#151821]"
              />
            </label>

            <label className="space-y-1 text-[11px] text-muted-foreground">
              <span>构建体名称</span>
              <input
                value={constructName}
                onChange={e => setConstructName(e.target.value)}
                placeholder="如 GPCR-dN20"
                className="h-8 w-full rounded-md border border-border bg-white px-2 text-xs text-foreground dark:bg-[#151821]"
              />
            </label>

            <label className="space-y-1 text-[11px] text-muted-foreground">
              <span>表达宿主</span>
              <input
                value={expressionHost}
                onChange={e => setExpressionHost(e.target.value)}
                placeholder="HEK293F / Sf9 / E. coli"
                className="h-8 w-full rounded-md border border-border bg-white px-2 text-xs text-foreground dark:bg-[#151821]"
              />
            </label>

            <label className="space-y-1 text-[11px] text-muted-foreground">
              <span>去垢剂 / 膜体系</span>
              <input
                value={detergent}
                onChange={e => setDetergent(e.target.value)}
                placeholder="如 LMNG/CHS、GDN"
                className="h-8 w-full rounded-md border border-border bg-white px-2 text-xs text-foreground dark:bg-[#151821]"
              />
            </label>

            <label className="space-y-1 text-[11px] text-muted-foreground">
              <span>产率（mg/L）</span>
              <input
                type="number"
                step="0.01"
                min="0"
                value={yieldMgPerL}
                onChange={e => setYieldMgPerL(e.target.value)}
                placeholder="如 2.5"
                className="h-8 w-full rounded-md border border-border bg-white px-2 font-mono text-xs text-foreground dark:bg-[#151821]"
              />
            </label>

            <label className="space-y-1 text-[11px] text-muted-foreground">
              <span>纯度（%）</span>
              <input
                type="number"
                step="0.5"
                min="0"
                max="100"
                value={purityPct}
                onChange={e => setPurityPct(e.target.value)}
                placeholder="如 95"
                className="h-8 w-full rounded-md border border-border bg-white px-2 font-mono text-xs text-foreground dark:bg-[#151821]"
              />
            </label>

            <label className="space-y-1 text-[11px] text-muted-foreground">
              <span>寡聚态</span>
              <select
                value={oligomerState}
                onChange={e => setOligomerState(e.target.value as '' | (typeof OLIGOMER_STATES)[number])}
                className="h-8 w-full rounded-md border border-border bg-white px-2 text-xs text-foreground dark:bg-[#151821]"
              >
                <option value="">— 未记录 —</option>
                {OLIGOMER_STATES.map(o => (
                  <option key={o} value={o}>{OLIGOMER_LABELS[o]}</option>
                ))}
              </select>
            </label>

            <label className="space-y-1 text-[11px] text-muted-foreground">
              <span>冷冻筛样结论</span>
              <select
                value={gridScreeningVerdict}
                onChange={e => setGridScreeningVerdict(e.target.value as '' | (typeof GRID_SCREENING_VERDICTS)[number])}
                className="h-8 w-full rounded-md border border-border bg-white px-2 text-xs text-foreground dark:bg-[#151821]"
              >
                <option value="">— 未记录 —</option>
                {GRID_SCREENING_VERDICTS.map(g => (
                  <option key={g} value={g}>{GRID_VERDICT_LABELS[g]}</option>
                ))}
              </select>
            </label>

            <label className="space-y-1 text-[11px] text-muted-foreground">
              <span>载网型号</span>
              <input
                value={gridType}
                onChange={e => setGridType(e.target.value)}
                placeholder="Quantifoil R1.2/1.3 Au"
                className="h-8 w-full rounded-md border border-border bg-white px-2 text-xs text-foreground dark:bg-[#151821]"
              />
            </label>

            <label className="space-y-1 text-[11px] text-muted-foreground">
              <span>实测分辨率（Å）</span>
              <input
                type="number"
                step="0.05"
                min="0.8"
                max="25"
                value={finalResolutionA}
                onChange={e => setFinalResolutionA(e.target.value)}
                placeholder="如 2.8"
                className="h-8 w-full rounded-md border border-border bg-white px-2 font-mono text-xs text-foreground dark:bg-[#151821]"
              />
            </label>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2">
            <label className="space-y-1 text-[11px] text-muted-foreground">
              <span>缓冲液配方</span>
              <input
                value={buffer}
                onChange={e => setBuffer(e.target.value)}
                placeholder="如 20 mM HEPES pH 7.5, 150 mM NaCl"
                className="h-8 w-full rounded-md border border-border bg-white px-2 text-xs text-foreground dark:bg-[#151821]"
              />
            </label>
            <label className="space-y-1 text-[11px] text-muted-foreground">
              <span>有效粒子数（可选）</span>
              <input
                type="number"
                min="0"
                value={particleCount}
                onChange={e => setParticleCount(e.target.value)}
                placeholder="如 350000"
                className="h-8 w-full rounded-md border border-border bg-white px-2 font-mono text-xs text-foreground dark:bg-[#151821]"
              />
            </label>
          </div>

          {/* 异常分类标签（多选） */}
          <div className="space-y-1.5">
            <div className="text-[11px] text-muted-foreground">异常分类（若遇受阻/失败可多选，最多 6 项）</div>
            <div className="flex flex-wrap gap-1.5">
              {FAILURE_TAXONOMY_VALUES.map(key => {
                const active = failureTaxonomy.includes(key)
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => toggleFailure(key)}
                    className={`rounded-md px-2 py-1 text-[11px] transition ${
                      active
                        ? 'bg-rose-500/15 font-medium text-rose-700 ring-1 ring-rose-500/35 dark:text-rose-300'
                        : 'bg-white text-muted-foreground ring-1 ring-black/[0.06] hover:text-foreground dark:bg-[#151821] dark:ring-white/[0.08]'
                    }`}
                  >
                    {FAILURE_TAXONOMY_LABELS[key]}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2">
            <label className="space-y-1 text-[11px] text-muted-foreground">
              <span>救援 / 优化措施</span>
              <textarea
                rows={2}
                value={rescueActionTaken}
                onChange={e => setRescueActionTaken(e.target.value)}
                placeholder="如：更换 GDN + 0.05% FFC 消除优势取向"
                className="w-full rounded-md border border-border bg-white p-2 text-xs text-foreground dark:bg-[#151821]"
              />
            </label>
            <label className="space-y-1 text-[11px] text-muted-foreground">
              <span>补充实验备注</span>
              <textarea
                rows={2}
                value={notes}
                onChange={e => setNotes(e.target.value)}
                placeholder="SEC 峰形、负染均一性或制样冰层观察"
                className="w-full rounded-md border border-border bg-white p-2 text-xs text-foreground dark:bg-[#151821]"
              />
            </label>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="h-8 rounded-md px-3 text-xs text-muted-foreground transition hover:bg-muted/50"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#3b5bdb] px-3.5 text-xs font-medium text-white transition hover:bg-[#364fc7] disabled:opacity-50"
            >
              {submitting && <LoaderCircle className="size-3.5 animate-spin" />}
              保存回流并校准知识库
            </button>
          </div>
        </form>
      )}

      {/* 最近回流记录（KbChunk）折叠查看列表 */}
      {outcomes.length > 0 && (
        <div className="mt-3 border-t border-border/60 pt-2.5">
          <button
            type="button"
            onClick={() => setHistoryOpen(v => !v)}
            className="flex w-full items-center justify-between rounded-md px-1.5 py-1 text-left text-[11.5px] font-medium text-muted-foreground transition hover:bg-[#f2f3f6]/70 hover:text-foreground dark:hover:bg-[#0d0f15]"
          >
            <span>最近回流记录（KbChunk）· 共 {outcomes.length} 条</span>
            {historyOpen ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
          </button>

          {historyOpen && (
            <div className="mt-2 space-y-1.5">
              {outcomes.map(item => {
                const isExpanded = expandedChunkId === item.kbChunkId
                const sourceSystem =
                  typeof item.meta?.sourceSystem === 'string' && item.meta.sourceSystem
                    ? item.meta.sourceSystem
                    : null
                const resA =
                  typeof item.meta?.finalResolutionA === 'number'
                    ? item.meta.finalResolutionA
                    : null
                const verdictKey =
                  typeof item.meta?.verdict === 'string' ? item.meta.verdict : null
                const verdictStyle =
                  verdictKey === 'success'
                    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : verdictKey === 'partial'
                      ? 'bg-amber-500/10 text-amber-700 dark:text-amber-300'
                      : verdictKey === 'blocked' || verdictKey === 'failed'
                        ? 'bg-rose-500/10 text-rose-700 dark:text-rose-300'
                        : 'bg-[#f2f3f6] text-muted-foreground dark:bg-[#0d0f15]'
                const shortDate = item.updatedAt ? item.updatedAt.slice(0, 10) : ''
                const isRevoked = item.meta?.revoked === true
                const isConfirming = confirmRevokeId === item.kbChunkId
                const isRevoking = revokingId === item.kbChunkId

                return (
                  <div
                    key={item.kbChunkId}
                    className={`rounded-lg border border-border/65 bg-[#fafafb] dark:bg-[#0d0f15] ${isRevoked ? 'opacity-60' : ''}`}
                  >
                    <button
                      type="button"
                      onClick={() => setExpandedChunkId(prev => (prev === item.kbChunkId ? null : item.kbChunkId))}
                      className="flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2 text-left transition hover:bg-[#f2f3f6]/60 dark:hover:bg-[#151821]"
                    >
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        {item.targetId && (
                          <span className="rounded bg-[#3b5bdb]/[0.08] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#3b5bdb] dark:bg-[#5c7cfa]/15 dark:text-[#91a7ff]">
                            {item.targetId}
                          </span>
                        )}
                        {sourceSystem && (
                          <span className="rounded bg-slate-500/10 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:text-slate-300">
                            {sourceSystem}
                          </span>
                        )}
                        {isRevoked && (
                          <span className="rounded bg-slate-500/15 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:text-slate-300">
                            已撤销
                          </span>
                        )}
                        <span className={`truncate text-[11.5px] font-medium text-foreground ${isRevoked ? 'line-through' : ''}`}>
                          {item.title}
                        </span>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        {resA !== null && (
                          <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[10px] text-foreground/85 ring-1 ring-black/[0.06] dark:bg-[#151821] dark:ring-white/[0.08]">
                            {resA} Å
                          </span>
                        )}
                        {verdictKey && (
                          <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${verdictStyle}`}>
                            {VERDICT_LABELS[verdictKey as (typeof OUTCOME_VERDICTS)[number]] ?? verdictKey}
                          </span>
                        )}
                        {shortDate && (
                          <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
                            {shortDate}
                          </span>
                        )}
                        {isExpanded ? <ChevronUp className="size-3 text-muted-foreground" /> : <ChevronDown className="size-3 text-muted-foreground" />}
                      </div>
                    </button>

                    {isExpanded && item.markdown && (
                      <div className="border-t border-border/55 bg-white px-3 py-2.5 dark:bg-[#151821]">
                        <pre className="whitespace-pre-wrap break-words font-sans text-[11px] leading-relaxed text-foreground/85">
                          {item.markdown}
                        </pre>
                        {!isRevoked && (
                          <div className="mt-2.5 flex items-center justify-end gap-2 border-t border-border/50 pt-2">
                            {isConfirming ? (
                              <>
                                <span className="text-[10.5px] text-rose-600 dark:text-rose-400">
                                  撤销后将从零态重算靶点经验权重，确认？
                                </span>
                                <button
                                  type="button"
                                  disabled={isRevoking}
                                  onClick={() => setConfirmRevokeId(null)}
                                  className="rounded px-2 py-0.5 text-[10.5px] text-muted-foreground hover:bg-muted/60"
                                >
                                  取消
                                </button>
                                <button
                                  type="button"
                                  disabled={isRevoking}
                                  onClick={() => void handleRevokeOutcome(item.kbChunkId)}
                                  className="rounded bg-rose-600 px-2.5 py-0.5 text-[10.5px] font-medium text-white hover:bg-rose-700 disabled:opacity-50"
                                >
                                  {isRevoking ? '重算中...' : '确认撤销并重算'}
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmRevokeId(item.kbChunkId)}
                                className="rounded border border-rose-500/25 px-2 py-0.5 text-[10.5px] font-medium text-rose-600 transition hover:bg-rose-500/10 dark:text-rose-400"
                              >
                                撤销并重算权重
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
