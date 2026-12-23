'use client'

import { useState } from 'react'
import Link from 'next/link'
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  FlaskConical,
  Layers,
  Link2,
  LoaderCircle,
  Play,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react'
import type { MilestoneParams } from '@/lib/projects/constants'
import type {
  EvalConstructMatrixPreview,
  ProposedConstructItem,
} from '@/lib/projects/eval-to-constructs'
import { cn } from '@/lib/utils'

export interface LinkedJobSummary {
  id: string
  title: string | null
  uniprotId: string | null
  mode: string
  status: string
  createdAt: string
  proteinName?: string | null
  overallScore?: number | null
  overallRating?: string | null
  cryoemScore?: number | null
  xrayScore?: number | null
  directPdbCount?: number | null
  coverage?: string | null
}

export interface ConstructLite {
  id: string
  name: string
  targetId: string | null
  host: string | null
  vector: string | null
  sequence?: string | null
}

const CATEGORY_LABELS: Record<string, string> = {
  literature_method: '文献 Method',
  full_length: '全长/ΔSP',
  tm_boundary: '跨膜边界',
  domain: '结构域截短',
  pdb_validated: 'PDB 验证',
}

export function EvalVsActualCard({
  projectId,
  targetIds,
  linkedJobs,
  constructs,
  milestones,
  onProjectUpdated,
}: {
  projectId: string
  targetIds: string[]
  linkedJobs: LinkedJobSummary[]
  constructs: ConstructLite[]
  milestones: Array<{ title: string; params: MilestoneParams; status: string }>
  onProjectUpdated: (project: unknown, msg: string) => void
}) {
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [matrixPreview, setMatrixPreview] = useState<EvalConstructMatrixPreview | null>(null)
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set())
  const [drafts, setDrafts] = useState<Record<string, ProposedConstructItem>>({})
  const [tweakedKeys, setTweakedKeys] = useState<Set<string>>(new Set())
  const [editingKey, setEditingKey] = useState<string | null>(null)
  const [savePurificationPlan, setSavePurificationPlan] = useState(true)

  const bestJob = linkedJobs.find(j => j.status === 'done') ?? linkedJobs[0] ?? null
  const canGenerateMatrix = Boolean(bestJob || targetIds.length > 0 || constructs.some(c => c.targetId))

  // 汇总实测参数
  const actualHosts = [...new Set([
    ...constructs.map(c => c.host).filter(Boolean),
    ...milestones.map(m => m.params?.host).filter(Boolean),
  ])] as string[]
  const actualVectors = [...new Set(constructs.map(c => c.vector).filter(Boolean))] as string[]
  const actualBuffers = [...new Set(milestones.map(m => m.params?.buffer).filter(Boolean))] as string[]
  const actualGrids = [...new Set(milestones.map(m => m.params?.gridType).filter(Boolean))] as string[]
  const actualRes = milestones.map(m => m.params?.resolutionA).filter(Boolean) as string[]

  async function handleAutoLink() {
    if (busy) return
    setBusy('auto_link')
    setErr(null)
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/evaluate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'auto_link' }),
      }).then(r => r.json())
      if (res?.ok && res.project) {
        onProjectUpdated(
          res.project,
          res.linked > 0 ? `已自动匹配并挂载 ${res.linked} 份本地靶点评估报告` : '暂未找到新的本地匹配评估报告，可直接点击下方「一键发起评估」',
        )
      } else {
        setErr(res?.error || '自动匹配失败')
      }
    } finally {
      setBusy(null)
    }
  }

  async function handleStartEval(opts: { constructId?: string; uniprotId?: string; label?: string }) {
    if (busy) return
    setBusy(opts.constructId || opts.uniprotId || 'start')
    setErr(null)
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/evaluate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(opts),
      }).then(r => r.json())
      if (res?.ok && res.project) {
        onProjectUpdated(res.project, `已发起靶点可行性评估（任务 ${String(res.jobId).slice(0, 8)}），完成后将自动同步至本项目与知识库`)
      } else {
        setErr(res?.error || '发起评估失败')
      }
    } finally {
      setBusy(null)
    }
  }

  async function handlePreviewMatrix() {
    if (busy) return
    setBusy('matrix_preview')
    setErr(null)
    try {
      const qs = bestJob ? `?jobId=${encodeURIComponent(bestJob.id)}` : ''
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/constructs/from-eval${qs}`).then(r => r.json())
      if (!res?.ok || !res.preview) {
        setErr(res?.error || '无法从评估报告生成构建体预览')
        return
      }
      const p = res.preview as EvalConstructMatrixPreview
      setMatrixPreview(p)
      setSelectedKeys(new Set(p.proposals.filter(x => !x.alreadyExists).map(x => x.key)))
      setDrafts(Object.fromEntries(p.proposals.map(x => [x.key, { ...x, purification: x.purification ? { ...x.purification } : undefined }])))
      setTweakedKeys(new Set())
      setEditingKey(null)
    } catch {
      setErr('请求构建体矩阵预览失败')
    } finally {
      setBusy(null)
    }
  }

  function updateDraft(key: string, patch: Partial<ProposedConstructItem>) {
    setDrafts(prev => {
      const cur = prev[key]
      if (!cur) return prev
      return { ...prev, [key]: { ...cur, ...patch } }
    })
    setTweakedKeys(prev => new Set(prev).add(key))
  }

  function updateDraftPurification(key: string, patch: Partial<NonNullable<ProposedConstructItem['purification']>>) {
    setDrafts(prev => {
      const cur = prev[key]
      if (!cur) return prev
      return {
        ...prev,
        [key]: {
          ...cur,
          purification: { ...(cur.purification ?? {}), ...patch },
        },
      }
    })
    setTweakedKeys(prev => new Set(prev).add(key))
  }

  async function handleApplyMatrix() {
    if (busy || !matrixPreview || selectedKeys.size === 0) return
    setBusy('matrix_apply')
    setErr(null)
    try {
      const customItems = matrixPreview.proposals
        .filter(p => selectedKeys.has(p.key))
        .map(p => drafts[p.key] ?? p)
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/constructs/from-eval`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jobId: matrixPreview.sourceJobId || undefined,
          selectedKeys: [...selectedKeys],
          customItems,
          savePurificationPlan,
        }),
      }).then(r => r.json())
      if (res?.ok && res.project) {
        setMatrixPreview(null)
        setEditingKey(null)
        onProjectUpdated(
          res.project,
          `已写入 ${res.createdCount ?? 0} 个构建体方案${res.milestoneCreated ? '并生成纯化方案进展记录' : ''}${res.skippedCount ? `（跳过重复 ${res.skippedCount} 个）` : ''}，已同步知识库`,
        )
      } else {
        setErr(res?.error || '写入构建体矩阵失败')
      }
    } catch {
      setErr('批量写入构建体失败')
    } finally {
      setBusy(null)
    }
  }

  const evalCandidates = constructs.filter(c => c.targetId || (c.sequence && c.sequence.length >= 15))

  return (
    <div className="rounded-xl border border-slate-200/80 bg-white p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-white/[0.08] dark:bg-white/[0.02]">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
          <span className="inline-flex size-6 items-center justify-center rounded-lg bg-indigo-500/10 text-indigo-600 dark:bg-indigo-500/20 dark:text-indigo-300">
            <Sparkles className="size-3.5" />
          </span>
          评估预测 vs Genius 实测进展复盘
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {canGenerateMatrix && (
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => void handlePreviewMatrix()}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-indigo-200/80 bg-indigo-50/80 px-2.5 text-[11px] font-medium text-indigo-700 transition hover:bg-indigo-100/80 disabled:opacity-50 dark:border-indigo-400/30 dark:bg-indigo-500/15 dark:text-indigo-200 dark:hover:bg-indigo-500/25"
            >
              {busy === 'matrix_preview' ? <LoaderCircle className="size-3 animate-spin" /> : <Layers className="size-3" />}
              文献纯化方案与构建体选型
            </button>
          )}
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={handleAutoLink}
            className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200/80 bg-white px-2.5 text-[11px] font-medium text-slate-700 shadow-2xs transition hover:border-indigo-300/70 hover:text-indigo-700 disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200 dark:hover:border-indigo-400/35"
          >
            {busy === 'auto_link' ? <LoaderCircle className="size-3 animate-spin" /> : <Link2 className="size-3" />}
            自动匹配已有评估
          </button>
          {evalCandidates.length === 0 && targetIds[0] && (
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => handleStartEval({ uniprotId: targetIds[0], label: targetIds[0] })}
              className="inline-flex h-7 items-center gap-1 rounded-lg bg-[#18181b] px-2.5 text-[11px] font-medium text-white shadow-[0_1px_2px_rgba(0,0,0,0.18),inset_0_1px_0_rgba(255,255,255,0.12)] transition hover:bg-[#27272a] disabled:opacity-50 dark:bg-[#4c6ef5] dark:hover:bg-[#5c7cfa] dark:shadow-[0_1px_2px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.18)]"
            >
              {busy === targetIds[0] ? <LoaderCircle className="size-3 animate-spin" /> : <Play className="size-3" />}
              一键评估 {targetIds[0]}
            </button>
          )}
        </div>
      </div>

      {err && (
        <div className="mb-2.5 rounded-lg border border-rose-200/80 bg-rose-50/70 px-3 py-2 text-[11px] text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
          {err}
        </div>
      )}

      {/* 评估 → 文献纯化方案选型与载体微调面板 */}
      {matrixPreview && (
        <div className="mb-3 rounded-xl border border-indigo-200/75 bg-indigo-500/[0.025] p-3.5 dark:border-indigo-400/20 dark:bg-indigo-500/[0.04]">
          <div className="mb-2.5 flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-1.5 text-xs font-semibold text-indigo-700 dark:text-indigo-300">
                <Layers className="size-3.5" />
                载体设计与文献纯化方案选型（{matrixPreview.proteinName}
                {matrixPreview.targetId ? ` · ${matrixPreview.targetId}` : ''}）
              </div>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                优先宿主：<strong className="text-foreground">{matrixPreview.preferredHost}</strong>（备选 {matrixPreview.backupHost}）
                {matrixPreview.tmCount > 0 ? ` · ${matrixPreview.tmCount} 次跨膜 (${matrixPreview.tmSpan})` : ''}
                {matrixPreview.signalEnd ? ` · 信号肽 1-${matrixPreview.signalEnd}` : ''}
                {' · '}
                {matrixPreview.hostReason}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setMatrixPreview(null)}
              className="inline-flex size-6 items-center justify-center rounded-lg text-muted-foreground transition hover:bg-white hover:text-foreground dark:hover:bg-white/10"
            >
              <X className="size-3.5" />
            </button>
          </div>

          {/* 自动载体设计与纯化方案总结卡片 */}
          {matrixPreview.autoVectorSummary && (
            <div className="mb-2.5 rounded-xl border border-amber-200/80 bg-amber-50/60 px-3 py-2.5 text-[11px] dark:border-amber-500/25 dark:bg-amber-500/[0.06]">
              <div className="flex flex-wrap items-center gap-1.5 font-semibold text-amber-800 dark:text-amber-300">
                <BookOpen className="size-3.5 shrink-0" />
                <span>自动载体与纯化设计总结</span>
                {matrixPreview.autoVectorSummary.protocolCount > 0 && (
                  <span className="rounded-full bg-amber-500/15 px-2 py-0.5 font-mono text-[10px]">
                    基于 {matrixPreview.autoVectorSummary.protocolCount} 篇文献 Methods
                  </span>
                )}
              </div>
              <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[10.5px] text-foreground/90">
                <span>宿主：<strong>{matrixPreview.autoVectorSummary.recommendedHost}</strong></span>
                <span>载体：<strong>{matrixPreview.autoVectorSummary.recommendedVector}</strong></span>
                <span>标签：<strong>{matrixPreview.autoVectorSummary.recommendedTag}</strong></span>
                <span>酶切：<strong>{matrixPreview.autoVectorSummary.recommendedCleavage}</strong></span>
                <span>亲和：<strong>{matrixPreview.autoVectorSummary.recommendedAffinity}</strong></span>
                <span>抛光：<strong>{matrixPreview.autoVectorSummary.recommendedPolishing}</strong></span>
                {matrixPreview.autoVectorSummary.recommendedDetergent && (
                  <span>去垢剂：<strong>{matrixPreview.autoVectorSummary.recommendedDetergent}</strong></span>
                )}
              </div>
            </div>
          )}

          <div className="divide-y divide-slate-200/70 rounded-xl border border-slate-200/80 bg-white dark:divide-white/[0.07] dark:border-white/[0.08] dark:bg-slate-950/30">
            {matrixPreview.proposals.map(rawItem => {
              const item = drafts[rawItem.key] ?? rawItem
              const checked = selectedKeys.has(rawItem.key)
              const isEditing = editingKey === rawItem.key
              const isTweaked = tweakedKeys.has(rawItem.key)
              const isLit = rawItem.category === 'literature_method'

              return (
                <div key={rawItem.key} className={cn('px-3 py-2.5 text-[11px]', rawItem.alreadyExists && 'opacity-60')}>
                  <div className="flex items-start gap-2.5">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={rawItem.alreadyExists}
                      onChange={() => {
                        setSelectedKeys(prev => {
                          const next = new Set(prev)
                          if (next.has(rawItem.key)) next.delete(rawItem.key)
                          else next.add(rawItem.key)
                          return next
                        })
                      }}
                      className="mt-0.5 size-3.5 shrink-0 cursor-pointer accent-indigo-600"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono font-semibold text-foreground">{item.name}</span>
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 font-mono text-[10px] text-slate-600 dark:bg-white/[0.08] dark:text-slate-300">{item.range}</span>
                        <span className={cn(
                          'rounded-full px-2 py-0.5 text-[10px] font-medium',
                          isLit
                            ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                            : 'bg-indigo-500/10 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-200',
                        )}>
                          {CATEGORY_LABELS[rawItem.category] || rawItem.category}
                        </span>
                        <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                          {item.host} · {item.vector} · {item.tag}
                        </span>
                        {isTweaked && (
                          <span className="rounded-full bg-violet-500/15 px-2 py-0.5 text-[10px] font-medium text-violet-700 dark:text-violet-300">
                            已人工微调
                          </span>
                        )}
                        {rawItem.alreadyExists && (
                          <span className="inline-flex items-center gap-0.5 text-[10px] text-muted-foreground">
                            <CheckCircle2 className="size-2.5" /> 已存在
                          </span>
                        )}
                        {!rawItem.alreadyExists && (
                          <button
                            type="button"
                            onClick={() => setEditingKey(isEditing ? null : rawItem.key)}
                            className="ml-auto inline-flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200/80 bg-white px-2 text-[10.5px] text-slate-600 transition hover:border-indigo-300/70 hover:text-indigo-700 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-300"
                          >
                            <SlidersHorizontal className="size-3" />
                            {isEditing ? '收起微调' : '微调方案'}
                          </button>
                        )}
                      </div>
                      <div className="mt-1 text-[10.5px] leading-relaxed text-muted-foreground">{item.rationale}</div>
                      {item.purification && (item.purification.detergent || item.purification.lysisBuffer || item.purification.affinityStep || item.purification.polishingSteps) && (
                        <div className="mt-1.5 flex flex-wrap gap-1.5 text-[10px]">
                          {item.purification.detergent && (
                            <span className="rounded-full border border-sky-200/80 bg-sky-50 px-2 py-0.5 text-sky-700 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-300">
                              去垢剂：{item.purification.detergent}
                            </span>
                          )}
                          {item.purification.affinityStep && (
                            <span className="rounded-full border border-slate-200/80 bg-slate-50 px-2 py-0.5 text-slate-700 dark:border-white/10 dark:bg-white/[0.05] dark:text-slate-300">
                              亲和：{item.purification.affinityStep}
                            </span>
                          )}
                          {item.purification.polishingSteps && (
                            <span className="max-w-md truncate rounded-full border border-slate-200/80 bg-slate-50 px-2 py-0.5 text-slate-700 dark:border-white/10 dark:bg-white/[0.05] dark:text-slate-300" title={item.purification.polishingSteps}>
                              抛光：{item.purification.polishingSteps}
                            </span>
                          )}
                        </div>
                      )}

                      {/* 展开人工微调编辑器（支持在文献方案基础上按实际情况调整） */}
                      {isEditing && (
                        <div className="mt-2.5 space-y-2 rounded-xl border border-indigo-200/75 bg-indigo-500/[0.025] p-3 dark:border-indigo-400/20 dark:bg-indigo-500/[0.04]">
                          <div className="text-[10.5px] font-semibold text-indigo-700 dark:text-indigo-300">
                            在推荐/文献方案基础上按实验室实际情况微调：
                          </div>
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                            <label className="space-y-0.5">
                              <span className="text-[10px] text-muted-foreground">构建体名称</span>
                              <input
                                value={item.name}
                                onChange={e => updateDraft(rawItem.key, { name: e.target.value })}
                                className="h-7 w-full rounded-lg border border-slate-200/80 bg-white px-2 font-mono text-[11px] outline-none focus:border-indigo-400/70 focus:ring-2 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-slate-900/60"
                              />
                            </label>
                            <label className="space-y-0.5">
                              <span className="text-[10px] text-muted-foreground">截短区间 (Range)</span>
                              <input
                                value={item.range}
                                onChange={e => updateDraft(rawItem.key, { range: e.target.value })}
                                className="h-7 w-full rounded-lg border border-slate-200/80 bg-white px-2 font-mono text-[11px] outline-none focus:border-indigo-400/70 focus:ring-2 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-slate-900/60"
                              />
                            </label>
                            <label className="space-y-0.5">
                              <span className="text-[10px] text-muted-foreground">突变位点 (可选)</span>
                              <input
                                value={item.mutation ?? ''}
                                onChange={e => updateDraft(rawItem.key, { mutation: e.target.value })}
                                placeholder="如 D123N / Δloop"
                                className="h-7 w-full rounded-lg border border-slate-200/80 bg-white px-2 font-mono text-[11px] outline-none focus:border-indigo-400/70 focus:ring-2 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-slate-900/60"
                              />
                            </label>
                            <label className="space-y-0.5">
                              <span className="text-[10px] text-muted-foreground">表达宿主</span>
                              <input
                                value={item.host}
                                onChange={e => updateDraft(rawItem.key, { host: e.target.value })}
                                className="h-7 w-full rounded-lg border border-slate-200/80 bg-white px-2 text-[11px] outline-none focus:border-indigo-400/70 focus:ring-2 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-slate-900/60"
                              />
                            </label>
                            <label className="space-y-0.5">
                              <span className="text-[10px] text-muted-foreground">表达载体</span>
                              <input
                                value={item.vector}
                                onChange={e => updateDraft(rawItem.key, { vector: e.target.value })}
                                className="h-7 w-full rounded-lg border border-slate-200/80 bg-white px-2 text-[11px] outline-none focus:border-indigo-400/70 focus:ring-2 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-slate-900/60"
                              />
                            </label>
                            <label className="space-y-0.5">
                              <span className="text-[10px] text-muted-foreground">纯化标签 / 酶切位点</span>
                              <input
                                value={item.tag}
                                onChange={e => updateDraft(rawItem.key, { tag: e.target.value })}
                                className="h-7 w-full rounded-lg border border-slate-200/80 bg-white px-2 text-[11px] outline-none focus:border-indigo-400/70 focus:ring-2 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-slate-900/60"
                              />
                            </label>
                          </div>

                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <label className="space-y-0.5">
                              <span className="text-[10px] text-muted-foreground">去垢剂策略（膜蛋白可微调）</span>
                              <input
                                value={item.purification?.detergent ?? ''}
                                onChange={e => updateDraftPurification(rawItem.key, { detergent: e.target.value })}
                                placeholder="如 1% LMNG/0.1% CHS → 0.005% GDN"
                                className="h-7 w-full rounded-lg border border-slate-200/80 bg-white px-2 text-[11px] outline-none focus:border-indigo-400/70 focus:ring-2 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-slate-900/60"
                              />
                            </label>
                            <label className="space-y-0.5">
                              <span className="text-[10px] text-muted-foreground">亲和纯化步骤</span>
                              <input
                                value={item.purification?.affinityStep ?? ''}
                                onChange={e => updateDraftPurification(rawItem.key, { affinityStep: e.target.value })}
                                placeholder="如 Strep-Tactin / Ni-NTA"
                                className="h-7 w-full rounded-lg border border-slate-200/80 bg-white px-2 text-[11px] outline-none focus:border-indigo-400/70 focus:ring-2 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-slate-900/60"
                              />
                            </label>
                            <label className="space-y-0.5 sm:col-span-2">
                              <span className="text-[10px] text-muted-foreground">裂解与缓冲液配方</span>
                              <input
                                value={item.purification?.lysisBuffer ?? ''}
                                onChange={e => updateDraftPurification(rawItem.key, { lysisBuffer: e.target.value })}
                                placeholder="如 20 mM HEPES pH 7.5, 150 mM NaCl, 5% glycerol, 1 mM TCEP"
                                className="h-7 w-full rounded-lg border border-slate-200/80 bg-white px-2 text-[11px] outline-none focus:border-indigo-400/70 focus:ring-2 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-slate-900/60"
                              />
                            </label>
                            <label className="space-y-0.5 sm:col-span-2">
                              <span className="text-[10px] text-muted-foreground">离子交换 / 分子筛抛光步骤</span>
                              <input
                                value={item.purification?.polishingSteps ?? ''}
                                onChange={e => updateDraftPurification(rawItem.key, { polishingSteps: e.target.value })}
                                placeholder="如 Superose 6 Increase 10/300 GL"
                                className="h-7 w-full rounded-lg border border-slate-200/80 bg-white px-2 text-[11px] outline-none focus:border-indigo-400/70 focus:ring-2 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-slate-900/60"
                              />
                            </label>
                          </div>

                          {item.purification?.methodExcerpt && (
                            <details className="rounded-lg border border-slate-200/70 bg-white/80 px-2.5 py-1.5 text-[10px] text-muted-foreground dark:border-white/10 dark:bg-white/[0.03]">
                              <summary className="cursor-pointer font-medium text-foreground/80">
                                查看文献 Methods 原文摘录（PMID {item.purification.sourcePmid}）
                              </summary>
                              <p className="mt-1 leading-relaxed">{item.purification.methodExcerpt}</p>
                            </details>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>

          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
              <span className="tabular-nums">已勾选 {selectedKeys.size} / {matrixPreview.proposals.length} 个方案</span>
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-foreground/90">
                <input
                  type="checkbox"
                  checked={savePurificationPlan}
                  onChange={e => setSavePurificationPlan(e.target.checked)}
                  className="size-3.5 accent-indigo-600"
                />
                同步将纯化配方写入「实验进展」
              </label>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setMatrixPreview(null)}
                className="inline-flex h-7 items-center rounded-lg border border-slate-200/80 bg-white px-2.5 text-[11px] font-medium text-slate-700 transition hover:bg-slate-50 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200"
              >
                取消
              </button>
              <button
                type="button"
                disabled={busy === 'matrix_apply' || selectedKeys.size === 0}
                onClick={() => void handleApplyMatrix()}
                className="inline-flex h-7 items-center gap-1 rounded-lg bg-[#18181b] px-3 text-[11px] font-medium text-white shadow-[0_1px_2px_rgba(0,0,0,0.18),inset_0_1px_0_rgba(255,255,255,0.12)] transition hover:bg-[#27272a] disabled:opacity-50 dark:bg-[#4c6ef5] dark:hover:bg-[#5c7cfa] dark:shadow-[0_1px_2px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.18)]"
              >
                {busy === 'matrix_apply' ? <LoaderCircle className="size-3 animate-spin" /> : <Layers className="size-3" />}
                确认写入所选方案 ({selectedKeys.size})
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="grid gap-3 md:grid-cols-2">
        {/* 左：TargetEval 预测 */}
        <div className="rounded-xl border border-slate-200/80 bg-slate-50/55 p-3 dark:border-white/[0.08] dark:bg-white/[0.02]">
          <div className="mb-1.5 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300">TargetEval 可行性预测</div>
          {bestJob ? (
            <div className="space-y-1.5 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-medium text-foreground">{bestJob.proteinName || bestJob.title || bestJob.uniprotId}</span>
                <span className="shrink-0 rounded-full border border-slate-200/80 bg-white px-2 py-0.5 font-mono text-[10px] text-slate-600 dark:border-white/10 dark:bg-white/[0.05] dark:text-slate-300">{bestJob.status}</span>
              </div>
              {bestJob.overallScore != null && (
                <div className="flex flex-wrap gap-x-2.5 gap-y-1 text-[11px] tabular-nums">
                  <span>综合：<strong className="text-foreground">{bestJob.overallScore}</strong> ({bestJob.overallRating || '—'})</span>
                  {bestJob.cryoemScore != null && <span>Cryo-EM：<strong className="text-foreground">{bestJob.cryoemScore}</strong></span>}
                  {bestJob.xrayScore != null && <span>X-ray：<strong className="text-foreground">{bestJob.xrayScore}</strong></span>}
                  {bestJob.directPdbCount != null && <span>PDB：<strong className="text-foreground">{bestJob.directPdbCount}</strong></span>}
                </div>
              )}
              <Link
                href={`/?job=${encodeURIComponent(bestJob.id)}`}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600 transition hover:text-indigo-700 hover:underline dark:text-indigo-400"
              >
                查看完整评估报告 <ArrowRight className="size-3" />
              </Link>
            </div>
          ) : (
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              尚未关联 TargetEval 评估报告。可点击右上角「自动匹配已有评估」，或直接对下方靶点发起一键评估。
            </p>
          )}
        </div>

        {/* 右：Genius 实测进展 */}
        <div className="rounded-xl border border-emerald-200/70 bg-emerald-50/40 p-3 dark:border-emerald-500/20 dark:bg-emerald-500/[0.04]">
          <div className="mb-1.5 flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
            <FlaskConical className="size-3" />
            Genius LIMS 实测参数汇总
          </div>
          <div className="space-y-1 text-[11px] text-muted-foreground">
            <div>表达宿主：{actualHosts.length ? <strong className="text-foreground">{actualHosts.join('、')}</strong> : '暂无记录'}</div>
            <div>表达载体：{actualVectors.length ? <strong className="font-mono text-foreground">{actualVectors.join('、')}</strong> : '暂无记录'}</div>
            <div>缓冲液 / 载网：{actualBuffers[0] || actualGrids[0] ? <strong className="text-foreground">{[actualBuffers[0], actualGrids[0]].filter(Boolean).join(' · ')}</strong> : '暂无记录'}</div>
            <div>实测分辨率：{actualRes.length ? <strong className="tabular-nums text-emerald-700 dark:text-emerald-300">{actualRes.join(' / ')} Å</strong> : '待解析'}</div>
          </div>
        </div>
      </div>

      {/* 可一键发起评估的构建体/靶点快捷栏 */}
      {evalCandidates.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-slate-200/70 pt-2.5 dark:border-white/[0.08]">
          <span className="text-[10.5px] font-medium text-muted-foreground">快捷评估靶点：</span>
          {evalCandidates.slice(0, 6).map(c => (
            <button
              key={c.id}
              type="button"
              disabled={Boolean(busy)}
              onClick={() => handleStartEval({ constructId: c.id, label: c.name })}
              className="inline-flex h-6 items-center gap-1 rounded-full border border-indigo-200/80 bg-indigo-50/70 px-2.5 text-[10px] font-medium text-indigo-700 transition hover:bg-indigo-100/80 disabled:opacity-50 dark:border-indigo-400/30 dark:bg-indigo-500/15 dark:text-indigo-200 dark:hover:bg-indigo-500/25"
              title={c.targetId ? `使用 UniProt ${c.targetId} 发起评估` : `使用表达序列 (${c.sequence?.length ?? 0} aa) 发起评估`}
            >
              {busy === c.id ? <LoaderCircle className="size-2.5 animate-spin" /> : <Play className="size-2.5" />}
              {c.name} {c.targetId ? `(${c.targetId})` : `(${c.sequence?.length ?? 0}aa)`}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
