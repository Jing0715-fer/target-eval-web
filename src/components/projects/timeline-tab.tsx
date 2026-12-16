'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ExternalLink, Link2, Unlink } from 'lucide-react'
import { EvalVsActualCard } from './eval-vs-actual-card'
import { RetrospectiveCard } from './retrospective-card'
import { SimilarProjectsCard } from './similar-projects-card'
import type { AvailableJobOption, ProjectDetail } from './types'

export function TimelineTab({
  detail,
  availableJobs,
  onDetailUpdated,
  onSelectProject,
}: {
  detail: ProjectDetail
  availableJobs: AvailableJobOption[]
  onDetailUpdated: (proj: ProjectDetail, msg?: string) => void
  onSelectProject: (id: string) => void
}) {
  const [selectedLinkJobId, setSelectedLinkJobId] = useState('')

  useEffect(() => {
    setSelectedLinkJobId('')
  }, [detail.id])

  async function handleLinkJob() {
    if (!selectedLinkJobId) return
    const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}/links`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jobId: selectedLinkJobId }),
    }).then(r => r.json()).catch(() => null)
    if (res?.ok && res.project) {
      setSelectedLinkJobId('')
      onDetailUpdated(res.project as ProjectDetail, '已关联评估任务并自动合并其靶点 ID 到项目档案')
    }
  }

  async function handleUnlinkJob(jobId: string) {
    const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}/links?jobId=${encodeURIComponent(jobId)}`, {
      method: 'DELETE',
    }).then(r => r.json()).catch(() => null)
    if (res?.ok && res.project) {
      onDetailUpdated(res.project as ProjectDetail, '已解除该评估任务关联')
    }
  }

  return (
    <div className="space-y-4">
      {/* 评估预测 vs Genius 实测进展复盘 + 一键发起靶点评估 + 构建体预填 */}
      <EvalVsActualCard
        projectId={detail.id}
        targetIds={detail.targetIds}
        linkedJobs={detail.linkedJobs}
        constructs={detail.constructs}
        milestones={detail.milestones}
        onProjectUpdated={(proj, msgText) => {
          onDetailUpdated(proj as ProjectDetail, msgText)
        }}
      />

      {/* 跨项目经验复用与历史相似项目避坑卡片 */}
      <RetrospectiveCard projectId={detail.id} />

      <SimilarProjectsCard
        projectId={detail.id}
        onSelectProject={onSelectProject}
      />

      {/* 双向关联评估任务 */}
      <div className="space-y-2.5 rounded-xl border border-border bg-muted/20 p-3">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
            <Link2 className="size-3.5 text-primary" />
            关联的靶点评估任务（{detail.linkedJobs.length}）
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedLinkJobId}
            onChange={e => setSelectedLinkJobId(e.target.value)}
            className="h-8 min-w-[220px] flex-1 rounded-md border border-border bg-background px-2 text-xs outline-none"
          >
            <option value="">选择历史评估任务关联到本项目…</option>
            {availableJobs
              .filter(j => !detail.jobIds.includes(j.id))
              .map(j => (
                <option key={j.id} value={j.id}>
                  {j.uniprotId ? `[${j.uniprotId}] ` : ''}{j.proteinName || j.title} ({j.createdAt.slice(0, 10)})
                </option>
              ))}
          </select>
          <button
            type="button"
            disabled={!selectedLinkJobId}
            onClick={() => void handleLinkJob()}
            className="inline-flex h-8 items-center gap-1 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-40"
          >
            <Link2 className="size-3.5" />
            关联任务
          </button>
        </div>

        {detail.linkedJobs.length > 0 ? (
          <div className="space-y-1.5">
            {detail.linkedJobs.map(j => (
              <div key={j.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-background px-3 py-2 text-xs">
                {j.uniprotId && (
                  <span className="rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-primary">
                    {j.uniprotId}
                  </span>
                )}
                <span className="truncate font-medium">{j.title || `评估任务 #${j.id.slice(0, 8)}`}</span>
                <span className="font-mono text-[10.5px] text-muted-foreground">
                  {j.createdAt.slice(0, 10)}
                </span>
                <div className="ml-auto flex items-center gap-1.5">
                  <Link
                    href={`/?jobId=${encodeURIComponent(j.id)}`}
                    className="inline-flex h-6 items-center gap-1 rounded border border-primary/30 bg-primary/5 px-2 text-[11px] font-medium text-primary hover:bg-primary/15"
                  >
                    查看完整报告
                    <ExternalLink className="size-3" />
                  </Link>
                  <button
                    type="button"
                    onClick={() => void handleUnlinkJob(j.id)}
                    title="解除关联"
                    className="inline-flex size-6 items-center justify-center rounded border border-border text-muted-foreground hover:bg-rose-500/10 hover:text-rose-600"
                  >
                    <Unlink className="size-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-[11px] text-muted-foreground">
            暂未关联评估任务，可在上方下拉框选择历史评估任务进行绑定，绑定后知识库问答将自动引用该任务全部数据。
          </p>
        )}
      </div>

      {/* 生命周期操作动态 */}
      <div className="space-y-2">
        <div className="text-xs font-semibold">项目全生命周期动态</div>
        {detail.activities.map(a => (
          <div key={a.id} className="flex items-start gap-2.5 rounded-lg border border-border/70 bg-background px-3 py-2 text-xs">
            <span className="mt-1 size-1.5 shrink-0 rounded-full bg-primary" />
            <div className="min-w-0 flex-1">
              <div>{a.detail}</div>
              <div className="mt-0.5 font-mono text-[10.5px] text-muted-foreground">
                {a.createdAt.slice(0, 16).replace('T', ' ')} {a.actor ? `· ${a.actor}` : ''}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
