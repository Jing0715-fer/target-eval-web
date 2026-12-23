'use client'

import { LoaderCircle } from 'lucide-react'
import type { GeniusExperimentProjectItem } from './genius-sync-types'

export function GeniusSyncExpProjectsTab({
  expProjects,
  boundMap,
  activeProjectId,
  activeProjectLabel,
  syncingId,
  previewKey,
  previewLoading,
  previewData,
  onTogglePreview,
  onImportExpProject,
}: {
  expProjects: GeniusExperimentProjectItem[]
  boundMap: Record<string, string | boolean>
  activeProjectId?: string | null
  activeProjectLabel?: string | null
  syncingId: string | null
  previewKey: string | null
  previewLoading: boolean
  previewData: Record<string, unknown> | null
  onTogglePreview: (id: string) => void
  onImportExpProject: (ep: GeniusExperimentProjectItem, targetProjectId?: string) => void
}) {
  if (expProjects.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-slate-300/80 bg-slate-50/50 py-10 text-center text-xs text-muted-foreground dark:border-white/15 dark:bg-white/[0.02]">
        未找到匹配的 Genius 研发项目
      </div>
    )
  }

  return (
    <div className="space-y-2.5">
      {expProjects.map(ep => {
        const isBound = Boolean(boundMap[`ep:${ep.id}`])
        return (
          <div key={ep.id} className="rounded-xl border border-slate-200/80 bg-white p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition hover:border-indigo-300/60 dark:border-white/[0.08] dark:bg-white/[0.02]">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-mono text-[10px] font-semibold text-indigo-600 dark:text-indigo-300">{ep.code}</span>
                  <span className="text-xs font-semibold text-foreground">{ep.name}</span>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-white/10 dark:text-slate-300">
                    {ep.projectType === 'protein' ? '蛋白' : ep.projectType === 'electron_microscopy' ? '电镜' : ep.projectType}
                  </span>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-white/10 dark:text-slate-300">
                    {ep.businessType === 'self_developed' ? '内部自研' : '商业合作'}
                  </span>
                  {isBound && (
                    <span className="rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                      已同步
                    </span>
                  )}
                </div>
                <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
                  {ep.customerOrg && <span>客户：{ep.customerOrg}{ep.customerName ? ` (${ep.customerName})` : ''}</span>}
                  {(ep.scientistNames.length > 0 || ep.creatorName) && (
                    <span>负责：{ep.scientistNames.join('、') || ep.creatorName}</span>
                  )}
                  <span className="tabular-nums">进度：{ep.progressPercent}%</span>
                  <span className="tabular-nums">关联实验：{ep.experimentCount}</span>
                  {ep.startDate && <span>周期：{ep.startDate} ~ {ep.endDate || '—'}</span>}
                </div>
                {ep.primaryTarget && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px]">
                    <span className="rounded-full border border-indigo-500/25 bg-indigo-500/[0.08] px-2 py-0.5 font-medium text-indigo-700 dark:text-indigo-300">
                      靶点：{ep.primaryTarget.name}
                      {ep.primaryTarget.uniprotId ? ` (${ep.primaryTarget.uniprotId})` : ''}
                    </span>
                    {ep.primaryTarget.proteinType && (
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-600 dark:bg-white/10 dark:text-slate-300">{ep.primaryTarget.proteinType}</span>
                    )}
                    {ep.primaryTarget.expressionSystem && (
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-600 dark:bg-white/10 dark:text-slate-300">{ep.primaryTarget.expressionSystem}</span>
                    )}
                    {ep.primaryTarget.expressionVector && (
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 font-mono text-slate-600 dark:bg-white/10 dark:text-slate-300">{ep.primaryTarget.expressionVector}</span>
                    )}
                  </div>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onTogglePreview(ep.id)}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200/85 bg-white px-2 text-[11px] font-medium text-muted-foreground transition hover:bg-slate-50 hover:text-foreground dark:border-white/10 dark:bg-white/[0.04]"
                >
                  {previewKey === `experiment_project:${ep.id}` ? '收起预览' : '预览详情'}
                </button>
                {activeProjectId && (
                  <button
                    type="button"
                    disabled={Boolean(syncingId)}
                    onClick={() => onImportExpProject(ep, activeProjectId)}
                    className="inline-flex h-7 items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50/60 px-2 text-[11px] font-medium text-indigo-700 transition hover:bg-indigo-100/70 disabled:opacity-50 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-300"
                    title={`绑定并同步到当前项目：${activeProjectLabel || ''}`}
                  >
                    {syncingId === ep.id && <LoaderCircle className="size-3 animate-spin" />}
                    同步到当前项目
                  </button>
                )}
                <button
                  type="button"
                  disabled={Boolean(syncingId)}
                  onClick={() => onImportExpProject(ep)}
                  className="inline-flex h-7 items-center gap-1 rounded-lg bg-[#18181b] px-2.5 text-[11px] font-medium text-white shadow-[0_1px_2px_rgba(0,0,0,0.18),inset_0_1px_0_rgba(255,255,255,0.12)] transition hover:bg-[#27272a] disabled:opacity-50 dark:bg-[#4c6ef5] dark:hover:bg-[#5c7cfa] dark:shadow-[0_1px_2px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.18)]"
                >
                  {syncingId === ep.id && <LoaderCircle className="size-3 animate-spin" />}
                  {isBound ? '增量更新' : '导入项目'}
                </button>
              </div>
            </div>
            {previewKey === `experiment_project:${ep.id}` && (
              <div className="mt-2.5 rounded-xl border border-slate-200/75 bg-slate-50/70 p-3 text-[11px] dark:border-white/[0.08] dark:bg-white/[0.03]">
                {previewLoading ? (
                  <div className="flex items-center gap-1.5 text-muted-foreground">
                    <LoaderCircle className="size-3 animate-spin text-indigo-500" />
                    正在拉取完整靶点、样品与关联实验预览…
                  </div>
                ) : previewData ? (
                  <div className="space-y-1.5">
                    {Array.isArray(previewData.targets) && previewData.targets.length > 0 && (
                      <div>
                        <span className="font-semibold text-foreground">靶点构建信息：</span>
                        {(previewData.targets as Array<{ name: string; uniprotId: string; expressionSystem: string; expressionVector: string; seqLength: number }>).map((t, ti) => (
                          <span key={ti} className="mr-2 inline-block rounded-md border border-slate-200/75 bg-white px-1.5 py-0.5 font-mono text-[10px] dark:border-white/10 dark:bg-white/[0.04]">
                            {t.name}{t.uniprotId ? ` (${t.uniprotId})` : ''} · {t.expressionSystem || '—'}/{t.expressionVector || '—'}{t.seqLength > 0 ? ` · ${t.seqLength}aa` : ''}
                          </span>
                        ))}
                      </div>
                    )}
                    {Array.isArray(previewData.services) && previewData.services.length > 0 ? (
                      <div className="space-y-1">
                        <div className="font-semibold text-foreground">关联实验服务（{previewData.services.length}）：</div>
                        {(previewData.services as Array<{ code: string; name: string; status: string; samples: Array<{ sampleName: string }>; reports: Array<{ title: string }> }>).map((sv, si) => (
                          <div key={si} className="rounded-lg border border-slate-200/70 bg-white px-2.5 py-1.5 text-[10.5px] dark:border-white/[0.08] dark:bg-white/[0.04]">
                            <span className="font-mono font-medium text-indigo-600 dark:text-indigo-300">{sv.code}</span> {sv.name} ({sv.status})
                            {sv.samples.length > 0 && <span className="ml-2 text-muted-foreground">样品：{sv.samples.map(x => x.sampleName).join(', ')}</span>}
                            {sv.reports.length > 0 && <span className="ml-2 text-emerald-700 dark:text-emerald-400">报告：{sv.reports.length} 份</span>}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="text-muted-foreground">该项目下暂无关联实验服务单。</div>
                    )}
                  </div>
                ) : (
                  <div className="text-muted-foreground">暂无预览详情</div>
                )}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
