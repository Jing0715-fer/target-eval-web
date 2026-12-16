'use client'

import { useState } from 'react'
import Link from 'next/link'
import {
  ArrowRight,
  CheckCircle2,
  FlaskConical,
  Layers,
  Link2,
  LoaderCircle,
  Play,
  Sparkles,
  X,
} from 'lucide-react'
import type { MilestoneParams } from '@/lib/projects/constants'
import type { EvalConstructMatrixPreview } from '@/lib/projects/eval-to-constructs'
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
    } catch {
      setErr('请求构建体矩阵预览失败')
    } finally {
      setBusy(null)
    }
  }

  async function handleApplyMatrix() {
    if (busy || !matrixPreview || selectedKeys.size === 0) return
    setBusy('matrix_apply')
    setErr(null)
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/constructs/from-eval`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jobId: matrixPreview.sourceJobId || undefined,
          selectedKeys: [...selectedKeys],
        }),
      }).then(r => r.json())
      if (res?.ok && res.project) {
        setMatrixPreview(null)
        onProjectUpdated(
          res.project,
          `已从评估结果一键预填 ${res.createdCount ?? 0} 个构建体${res.skippedCount ? `（跳过重复 ${res.skippedCount} 个）` : ''}并同步知识库`,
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
    <div className="rounded-xl border border-border bg-card p-3.5">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold">
          <Sparkles className="size-3.5 text-primary" />
          评估预测 vs Genius 实测进展复盘
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {canGenerateMatrix && (
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => void handlePreviewMatrix()}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-primary/40 bg-primary/10 px-2.5 text-[11px] font-medium text-primary hover:bg-primary/15 disabled:opacity-50"
            >
              {busy === 'matrix_preview' ? <LoaderCircle className="size-3 animate-spin" /> : <Layers className="size-3" />}
              从评估预填构建体矩阵
            </button>
          )}
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={handleAutoLink}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-border px-2 text-[11px] hover:bg-accent disabled:opacity-50"
          >
            {busy === 'auto_link' ? <LoaderCircle className="size-3 animate-spin" /> : <Link2 className="size-3" />}
            自动匹配已有评估
          </button>
          {evalCandidates.length === 0 && targetIds[0] && (
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => handleStartEval({ uniprotId: targetIds[0], label: targetIds[0] })}
              className="inline-flex h-7 items-center gap-1 rounded-md bg-primary px-2.5 text-[11px] font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
            >
              {busy === targetIds[0] ? <LoaderCircle className="size-3 animate-spin" /> : <Play className="size-3" />}
              一键评估 {targetIds[0]}
            </button>
          )}
        </div>
      </div>

      {err && (
        <div className="mb-2 rounded-md border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-[11px] text-destructive">
          {err}
        </div>
      )}

      {/* 评估 → 构建体矩阵预填确认面板 */}
      {matrixPreview && (
        <div className="mb-3 rounded-xl border border-primary/30 bg-primary/[0.04] p-3">
          <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-1.5 text-xs font-semibold text-primary">
                <Layers className="size-3.5" />
                推荐构建体初始矩阵（{matrixPreview.proteinName}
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
              className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          </div>

          <div className="divide-y divide-border rounded-lg border border-border bg-card">
            {matrixPreview.proposals.map(item => {
              const checked = selectedKeys.has(item.key)
              return (
                <label
                  key={item.key}
                  className={cn(
                    'flex cursor-pointer items-start gap-2.5 px-3 py-2 text-[11px] hover:bg-accent/40',
                    item.alreadyExists && 'opacity-60',
                  )}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={item.alreadyExists}
                    onChange={() => {
                      setSelectedKeys(prev => {
                        const next = new Set(prev)
                        if (next.has(item.key)) next.delete(item.key)
                        else next.add(item.key)
                        return next
                      })
                    }}
                    className="mt-0.5 size-3.5 accent-primary"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono font-semibold text-foreground">{item.name}</span>
                      <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px]">{item.range}</span>
                      <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                        {CATEGORY_LABELS[item.category] || item.category}
                      </span>
                      <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-700 dark:text-emerald-300">
                        {item.host} · {item.vector} · {item.tag}
                      </span>
                      {item.alreadyExists && (
                        <span className="inline-flex items-center gap-0.5 text-[10px] text-muted-foreground">
                          <CheckCircle2 className="size-2.5" /> 已存在
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[10.5px] text-muted-foreground">{item.rationale}</div>
                  </div>
                </label>
              )
            })}
          </div>

          <div className="mt-2.5 flex items-center justify-between gap-2">
            <span className="text-[11px] text-muted-foreground">
              已勾选 {selectedKeys.size} / {matrixPreview.proposals.length} 个推荐构建体
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setMatrixPreview(null)}
                className="inline-flex h-7 items-center rounded-md border border-border px-2.5 text-[11px] hover:bg-accent"
              >
                取消
              </button>
              <button
                type="button"
                disabled={busy === 'matrix_apply' || selectedKeys.size === 0}
                onClick={() => void handleApplyMatrix()}
                className="inline-flex h-7 items-center gap-1 rounded-md bg-primary px-3 text-[11px] font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
              >
                {busy === 'matrix_apply' ? <LoaderCircle className="size-3 animate-spin" /> : <Layers className="size-3" />}
                一键写入所选构建体 ({selectedKeys.size})
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="grid gap-3 md:grid-cols-2">
        {/* 左：TargetEval 预测 */}
        <div className="rounded-lg border border-border bg-background/60 p-3">
          <div className="mb-1.5 text-[11px] font-semibold text-primary">TargetEval 可行性预测</div>
          {bestJob ? (
            <div className="space-y-1.5 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-medium">{bestJob.proteinName || bestJob.title || bestJob.uniprotId}</span>
                <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px]">{bestJob.status}</span>
              </div>
              {bestJob.overallScore != null && (
                <div className="flex flex-wrap gap-2 text-[11px]">
                  <span>综合：<strong>{bestJob.overallScore}</strong> ({bestJob.overallRating || '—'})</span>
                  {bestJob.cryoemScore != null && <span>Cryo-EM：<strong>{bestJob.cryoemScore}</strong></span>}
                  {bestJob.xrayScore != null && <span>X-ray：<strong>{bestJob.xrayScore}</strong></span>}
                  {bestJob.directPdbCount != null && <span>PDB：{bestJob.directPdbCount}</span>}
                </div>
              )}
              <Link
                href={`/?job=${encodeURIComponent(bestJob.id)}`}
                className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline"
              >
                查看完整评估报告 <ArrowRight className="size-3" />
              </Link>
            </div>
          ) : (
            <p className="text-[11px] text-muted-foreground">
              尚未关联 TargetEval 评估报告。可点击右上角「自动匹配已有评估」，或直接对下方靶点发起一键评估。
            </p>
          )}
        </div>

        {/* 右：Genius 实测进展 */}
        <div className="rounded-lg border border-border bg-background/60 p-3">
          <div className="mb-1.5 flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
            <FlaskConical className="size-3" />
            Genius LIMS 实测参数汇总
          </div>
          <div className="space-y-1 text-[11px] text-muted-foreground">
            <div>表达宿主：{actualHosts.length ? <strong className="text-foreground">{actualHosts.join('、')}</strong> : '暂无记录'}</div>
            <div>表达载体：{actualVectors.length ? <strong className="font-mono text-foreground">{actualVectors.join('、')}</strong> : '暂无记录'}</div>
            <div>缓冲液 / 载网：{actualBuffers[0] || actualGrids[0] ? <strong className="text-foreground">{[actualBuffers[0], actualGrids[0]].filter(Boolean).join(' · ')}</strong> : '暂无记录'}</div>
            <div>实测分辨率：{actualRes.length ? <strong className="text-foreground">{actualRes.join(' / ')} Å</strong> : '待解析'}</div>
          </div>
        </div>
      </div>

      {/* 可一键发起评估的构建体/靶点快捷栏 */}
      {evalCandidates.length > 0 && (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-border pt-2.5">
          <span className="text-[10px] text-muted-foreground">快捷评估靶点：</span>
          {evalCandidates.slice(0, 6).map(c => (
            <button
              key={c.id}
              type="button"
              disabled={Boolean(busy)}
              onClick={() => handleStartEval({ constructId: c.id, label: c.name })}
              className="inline-flex h-6 items-center gap-1 rounded-md border border-primary/30 bg-primary/5 px-2 text-[10px] font-medium text-primary hover:bg-primary/15 disabled:opacity-50"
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
