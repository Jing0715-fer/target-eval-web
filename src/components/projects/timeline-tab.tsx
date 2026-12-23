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
      <div className="space-y-3 rounded-xl bg-[#f8f9fb] p-4 ring-1 ring-black/[0.05] dark:bg-[#0d0f15] dark:ring-white/[0.06]">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2 text-[12.5px] font-semibold tracking-[-0.01em] text-[#111318] dark:text-[#f3f4f6]">
            <span className="inline-flex size-6 items-center justify-center rounded-md bg-[#3b5bdb]/[0.09] text-[#3b5bdb] dark:bg-[#5c7cfa]/15 dark:text-[#748ffc]">
              <Link2 className="size-3.5" />
            </span>
            关联的靶点评估任务
            <span className="rounded-md bg-[#f2f3f6] px-1.5 py-0.5 font-mono text-[10.5px] font-medium tabular-nums text-[#4b5563] ring-1 ring-black/[0.05] dark:bg-white/[0.06] dark:text-[#c9cfd9] dark:ring-white/[0.07]">
              {detail.linkedJobs.length}
            </span>
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedLinkJobId}
            onChange={e => setSelectedLinkJobId(e.target.value)}
            className="h-8 min-w-[220px] flex-1 rounded-lg bg-white px-2.5 text-[12px] text-[#111318] ring-1 ring-black/[0.08] outline-none transition focus:ring-2 focus:ring-[#3b5bdb]/35 dark:bg-[#151821] dark:text-[#f3f4f6] dark:ring-white/[0.09] dark:focus:ring-[#5c7cfa]/40"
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
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#18181b] px-3 text-[12px] font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_1px_2px_rgba(16,24,40,0.18)] transition hover:bg-[#27272a] disabled:opacity-40 dark:bg-[#4c6ef5] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_1px_3px_rgba(0,0,0,0.5)] dark:hover:bg-[#3b5bdb]"
          >
            <Link2 className="size-3.5" />
            关联任务
          </button>
        </div>

        {detail.linkedJobs.length > 0 ? (
          <div className="space-y-2">
            {detail.linkedJobs.map(j => (
              <div
                key={j.id}
                className="flex flex-wrap items-center gap-2 rounded-xl bg-white px-3.5 py-2.5 text-[12px] shadow-[0_1px_2px_rgba(16,24,40,0.04),0_0_0_1px_rgba(16,24,40,0.06)] transition hover:shadow-[0_2px_6px_rgba(16,24,40,0.06),0_0_0_1px_rgba(59,91,219,0.25)] dark:bg-[#151821] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_1px_3px_rgba(0,0,0,0.45),0_0_0_1px_rgba(255,255,255,0.07)] dark:hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_2px_8px_rgba(0,0,0,0.55),0_0_0_1px_rgba(92,124,250,0.3)]"
              >
                {j.uniprotId && (
                  <span className="rounded-md bg-[#f2f3f6] px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-[#374151] ring-1 ring-black/[0.05] dark:bg-white/[0.06] dark:text-[#d5dae3] dark:ring-white/[0.07]">
                    {j.uniprotId}
                  </span>
                )}
                <span className="truncate font-medium text-[#111318] dark:text-[#f3f4f6]">
                  {j.title || `评估任务 #${j.id.slice(0, 8)}`}
                </span>
                <span className="font-mono text-[10.5px] tabular-nums text-[#8b92a2] dark:text-[#767f8f]">
                  {j.createdAt.slice(0, 10)}
                </span>
                <div className="ml-auto flex items-center gap-1.5">
                  <Link
                    href={`/?jobId=${encodeURIComponent(j.id)}`}
                    className="inline-flex h-7 items-center gap-1 rounded-md bg-[#3b5bdb]/[0.09] px-2.5 text-[11px] font-medium text-[#3b5bdb] transition hover:bg-[#3b5bdb]/[0.15] dark:bg-[#5c7cfa]/15 dark:text-[#91a7ff] dark:hover:bg-[#5c7cfa]/25"
                  >
                    查看完整报告
                    <ExternalLink className="size-3" />
                  </Link>
                  <button
                    type="button"
                    onClick={() => void handleUnlinkJob(j.id)}
                    title="解除关联"
                    className="inline-flex size-7 items-center justify-center rounded-md bg-white text-[#7b8394] ring-1 ring-black/[0.08] transition hover:bg-rose-50 hover:text-rose-600 hover:ring-rose-500/25 dark:bg-white/[0.04] dark:text-[#868e9c] dark:ring-white/[0.08] dark:hover:bg-rose-500/15 dark:hover:text-rose-400"
                  >
                    <Unlink className="size-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="rounded-lg border border-dashed border-black/[0.1] bg-white/70 px-4 py-6 text-center text-[11px] text-[#7b8394] dark:border-white/[0.1] dark:bg-[#151821]/50 dark:text-[#868e9c]">
            暂未关联评估任务，可在上方下拉框选择历史评估任务进行绑定，绑定后知识库问答将自动引用该任务全部数据。
          </div>
        )}
      </div>

      {/* 生命周期操作动态 */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-2 text-[12.5px] font-semibold tracking-[-0.01em] text-[#111318] dark:text-[#f3f4f6]">
          <span>项目全生命周期动态</span>
          <span className="rounded-md bg-[#f2f3f6] px-1.5 py-0.5 font-mono text-[10.5px] font-medium tabular-nums text-[#646b7a] dark:bg-white/[0.07] dark:text-[#98a0b0]">
            {detail.activities.length}
          </span>
        </div>
        {detail.activities.length > 0 ? (
          <div className="space-y-1.5">
            {detail.activities.map(a => (
              <div
                key={a.id}
                className="flex items-start gap-2.5 rounded-xl bg-white px-3.5 py-2.5 text-[12px] shadow-[0_1px_2px_rgba(16,24,40,0.035),0_0_0_1px_rgba(16,24,40,0.06)] dark:bg-[#151821] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.055),0_1px_2px_rgba(0,0,0,0.45),0_0_0_1px_rgba(255,255,255,0.07)]"
              >
                <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-[#3b5bdb] dark:bg-[#748ffc]" />
                <div className="min-w-0 flex-1">
                  <div className="leading-relaxed text-[#1f2430] dark:text-[#e5e7eb]">{a.detail}</div>
                  <div className="mt-0.5 font-mono text-[10.5px] tabular-nums text-[#8b92a2] dark:text-[#767f8f]">
                    {a.createdAt.slice(0, 16).replace('T', ' ')} {a.actor ? `· ${a.actor}` : ''}
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-black/[0.1] bg-[#f8f9fb] py-8 text-center text-xs text-[#7b8394] dark:border-white/[0.1] dark:bg-[#0d0f15] dark:text-[#868e9c]">
            暂无生命周期动态记录
          </div>
        )}
      </div>
    </div>
  )
}
