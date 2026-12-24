'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Copy,
  Download,
  FlaskConical,
  LoaderCircle,
  Sparkles,
} from 'lucide-react'
import type { LimsOutcomeDraft, OutcomeVerdict } from '@/lib/genius/outcome-draft'
import type { WetlabNoteDraftPayload } from '@/lib/projects/wetlab-note-parser'
import type { ProjectDetail } from './types'
import { buildProjectAuthHeaders } from '@/lib/projects/role'
import {
  TARGET_OUTCOME_SCHEMA_VERSION,
  type TargetPriorSummary,
} from '@/lib/projects/target-outcome-schema'
import { WetlabLimsDrafts } from './wetlab-lims-drafts'
import { WetlabNoteParserBox } from './wetlab-note-parser-box'
import { WetlabOutcomeForm } from './wetlab-outcome-form'
import { WetlabOutcomeList, type OutcomeListItem } from './wetlab-outcome-list'
import { getSubpanelCache, invalidateSubpanelCachePrefix, setSubpanelCache } from './detail-subpanel-cache'

interface WetlabOutcomePanelProps {
  detail: ProjectDetail
  onDetailUpdated: (proj: ProjectDetail, msg?: string) => void
}

export function WetlabOutcomePanel({ detail, onDetailUpdated }: WetlabOutcomePanelProps) {
  const [priors, setPriors] = useState<Record<string, TargetPriorSummary>>({})
  const [outcomes, setOutcomes] = useState<OutcomeListItem[]>([])
  const [limsDrafts, setLimsDrafts] = useState<LimsOutcomeDraft[]>([])
  const [dismissedDraftIds, setDismissedDraftIds] = useState<Record<string, true>>({})
  const [confirmingRunId, setConfirmingRunId] = useState<string | null>(null)
  const [editingDraft, setEditingDraft] = useState<WetlabNoteDraftPayload | null>(null)
  const [noteParserOpen, setNoteParserOpen] = useState(false)
  const [revokingId, setRevokingId] = useState<string | null>(null)
  const [loadingPriors, setLoadingPriors] = useState(false)
  const [formOpen, setFormOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [successMsg, setSuccessMsg] = useState<string | null>(null)
  const [exportingContract, setExportingContract] = useState(false)
  const [copiedCurl, setCopiedCurl] = useState(false)

  const loadPriors = useCallback(
    async (opts?: { signal?: AbortSignal; forceFresh?: boolean }) => {
      const cacheKey = `outcomes:${detail.id}:${detail.updatedAt}`
      const cached = !opts?.forceFresh
        ? getSubpanelCache<{
            priors: Record<string, TargetPriorSummary>
            outcomes: OutcomeListItem[]
            limsDrafts: LimsOutcomeDraft[]
          }>(cacheKey, 60_000)
        : null
      if (cached) {
        setPriors(cached.data.priors)
        setOutcomes(cached.data.outcomes)
        setLimsDrafts(cached.data.limsDrafts ?? [])
        setLoadingPriors(false)
        if (cached.fresh) return
      } else {
        setLoadingPriors(true)
      }

      try {
        const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}/outcomes`, {
          signal: opts?.signal,
        }).then(r => r.json())
        if (opts?.signal?.aborted) return
        if (res?.ok) {
          const payload = {
            priors: (res.priors ?? {}) as Record<string, TargetPriorSummary>,
            outcomes: Array.isArray(res.outcomes) ? (res.outcomes as OutcomeListItem[]) : [],
            limsDrafts: Array.isArray(res.limsDrafts) ? (res.limsDrafts as LimsOutcomeDraft[]) : [],
          }
          setSubpanelCache(cacheKey, payload)
          setPriors(payload.priors)
          setOutcomes(payload.outcomes)
          setLimsDrafts(payload.limsDrafts)
        }
      } catch {
        // 静默降级，不阻断工作台主视图
      } finally {
        if (!opts?.signal?.aborted) setLoadingPriors(false)
      }
    },
    [detail.id, detail.updatedAt],
  )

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
      invalidateSubpanelCachePrefix(`outcomes:${detail.id}:`)
      if (json.priors) setPriors(json.priors)
      setSuccessMsg('已撤销该条实测回流并从零态重算靶点经验权重')
      await loadPriors({ forceFresh: true })
    } catch {
      setError('网络异常，撤销实测回流失败')
    } finally {
      setRevokingId(null)
    }
  }

  async function handleConfirmLimsDraft(draft: LimsOutcomeDraft, verdictOverride: OutcomeVerdict) {
    if (confirmingRunId) return
    setConfirmingRunId(draft.externalRunId)
    setError(null)
    setSuccessMsg(null)
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}/outcomes`, {
        method: 'POST',
        headers: buildProjectAuthHeaders({ json: true }),
        body: JSON.stringify({ ...draft.payload, verdict: verdictOverride }),
      }).then(r => r.json())
      if (!res?.ok) {
        setError(res?.error || '确认 LIMS 草稿入库失败')
        return
      }
      invalidateSubpanelCachePrefix(`outcomes:${detail.id}:`)
      if (res.priors) setPriors(res.priors)
      setLimsDrafts(prev => prev.filter(d => d.externalRunId !== draft.externalRunId))
      setSuccessMsg(
        res.updatedTargets?.length
          ? `已确认 LIMS 报告「${draft.sourceTitle}」入库并校准 ${res.updatedTargets.join(', ')} 经验权重`
          : `已确认 LIMS 报告「${draft.sourceTitle}」入库至项目里程碑与知识库`,
      )
      await loadPriors({ forceFresh: true })
      if (res.project) {
        onDetailUpdated(res.project, '已确认 Genius LIMS 实测草稿入库')
      }
    } catch {
      setError('网络异常，确认 LIMS 草稿入库失败')
    } finally {
      setConfirmingRunId(null)
    }
  }

  useEffect(() => {
    setError(null)
    setSuccessMsg(null)
    setEditingDraft(null)
    setNoteParserOpen(false)
    setDismissedDraftIds({})
    const ac = new AbortController()
    void loadPriors({ signal: ac.signal })
    return () => ac.abort()
  }, [detail.id, loadPriors])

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

  const activePriors = Object.entries(priors).filter(([, p]) => p.hasPrior)
  const visibleLimsDrafts = limsDrafts.filter(d => !dismissedDraftIds[d.externalRunId])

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
              setNoteParserOpen(v => !v)
              setError(null)
            }}
            title="粘贴周报或微信实验记录，AI 自动解析并回填下方表单"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#3b5bdb]/30 bg-[#3b5bdb]/[0.07] px-2.5 text-[11.5px] font-medium text-[#3b5bdb] transition hover:bg-[#3b5bdb]/[0.13] dark:border-[#5c7cfa]/35 dark:bg-[#5c7cfa]/15 dark:text-[#91a7ff] dark:hover:bg-[#5c7cfa]/25"
          >
            <ClipboardPaste className="size-3.5" />
            粘贴记录解析
          </button>
          <button
            type="button"
            onClick={() => {
              setEditingDraft(null)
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

      <WetlabLimsDrafts
        drafts={visibleLimsDrafts}
        confirmingRunId={confirmingRunId}
        onConfirm={(draft, verdict) => void handleConfirmLimsDraft(draft, verdict)}
        onEditInForm={(draft, verdict) => {
          setEditingDraft({ ...draft.payload, verdict })
          setFormOpen(true)
          setError(null)
        }}
        onDismiss={runId => setDismissedDraftIds(prev => ({ ...prev, [runId]: true }))}
      />

      {noteParserOpen && (
        <WetlabNoteParserBox
          projectId={detail.id}
          onClose={() => setNoteParserOpen(false)}
          onParsed={res => {
            setEditingDraft(res.draft)
            setFormOpen(true)
            setNoteParserOpen(false)
            setError(null)
            const modeLabel = res.parserMode === 'llm' ? 'AI 结构化解析' : '本地规则快速解析'
            setSuccessMsg(
              res.matchedSignals.length > 0
                ? `${modeLabel}已回填表单（命中：${res.matchedSignals.slice(0, 4).join(' · ')}），核对后点保存即可入库`
                : `${modeLabel}已回填表单，请核对后保存入库`,
            )
          }}
        />
      )}

      {formOpen && (
        <WetlabOutcomeForm
          detail={detail}
          initialDraft={editingDraft}
          onCancel={() => {
            setFormOpen(false)
            setEditingDraft(null)
          }}
          onError={setError}
          onSaved={res => {
            invalidateSubpanelCachePrefix(`outcomes:${detail.id}:`)
            if (res.priors) setPriors(res.priors)
            void loadPriors({ forceFresh: true })
            setSuccessMsg(
              res.updatedTargets?.length
                ? `已回流并更新 ${res.updatedTargets.join(', ')} 的本中心经验权重`
                : '已记录实测回流并写入项目里程碑与知识库',
            )
            setFormOpen(false)
            setEditingDraft(null)
            if (res.project) {
              onDetailUpdated(res.project, '已回流湿实验/制样结果并同步校准知识库先验')
            }
          }}
        />
      )}

      <WetlabOutcomeList
        outcomes={outcomes}
        revokingId={revokingId}
        onRevoke={id => void handleRevokeOutcome(id)}
      />
    </section>
  )
}
