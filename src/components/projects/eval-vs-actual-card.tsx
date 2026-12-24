'use client'

import { useState } from 'react'
import Link from 'next/link'
import {
  ArrowRight,
  FlaskConical,
  Layers,
  Link2,
  LoaderCircle,
  Play,
  Sparkles,
} from 'lucide-react'
import type { MilestoneParams } from '@/lib/projects/constants'
import type { EvalConstructMatrixPreview } from '@/lib/projects/eval-to-constructs'
import { EvalConstructMatrixPanel } from './eval-construct-matrix-panel'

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

  const bestJob = linkedJobs.find(j => j.status === 'done') ?? linkedJobs[0] ?? null
  const canGenerateMatrix = Boolean(bestJob || targetIds.length > 0 || constructs.some(c => c.targetId))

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
      setMatrixPreview(res.preview as EvalConstructMatrixPreview)
    } catch {
      setErr('请求构建体矩阵预览失败')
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

      {matrixPreview && (
        <EvalConstructMatrixPanel
          projectId={projectId}
          preview={matrixPreview}
          busy={busy}
          onBusyChange={setBusy}
          onError={setErr}
          onClose={() => setMatrixPreview(null)}
          onApplied={(proj, msg) => {
            setMatrixPreview(null)
            onProjectUpdated(proj, msg)
          }}
        />
      )}

      <div className="grid gap-3 md:grid-cols-2">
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
