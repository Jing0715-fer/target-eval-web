'use client'

import { FileText, LoaderCircle, Trash2 } from 'lucide-react'
import { PRIORITY_OPTIONS, PROJECT_STAGES } from '@/lib/projects/constants'
import { canDeleteProject, type ProjectRole } from '@/lib/projects/role'
import type { ProjectSummary } from './types'

export function ProjectBatchBar({
  role,
  filteredProjects,
  batchSelectedIds,
  batchDeleting,
  batchUpdating,
  batchStage,
  batchOwner,
  batchPriority,
  onBatchStageChange,
  onBatchOwnerChange,
  onBatchPriorityChange,
  onToggleSelectAll,
  onClearSelection,
  onOpenPortfolioWeekly,
  onBatchUpdate,
  onBatchDelete,
  onClose,
}: {
  role: ProjectRole
  filteredProjects: ProjectSummary[]
  batchSelectedIds: Set<string>
  batchDeleting: boolean
  batchUpdating: boolean
  batchStage: string
  batchOwner: string
  batchPriority: string
  onBatchStageChange: (v: string) => void
  onBatchOwnerChange: (v: string) => void
  onBatchPriorityChange: (v: string) => void
  onToggleSelectAll: () => void
  onClearSelection: () => void
  onOpenPortfolioWeekly: () => void
  onBatchUpdate: () => void
  onBatchDelete: () => void
  onClose: () => void
}) {
  const selectedCount = filteredProjects.filter(p => batchSelectedIds.has(p.id)).length
  const hasSelection = selectedCount > 0
  const hasPatch = Boolean(batchStage || batchOwner.trim() || batchPriority)

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-indigo-500/25 bg-gradient-to-r from-indigo-500/[0.06] via-white to-teal-500/[0.05] px-3.5 py-2.5 text-xs shadow-2xs dark:from-indigo-500/10 dark:via-card dark:to-teal-500/10">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="font-semibold text-indigo-700 dark:text-indigo-300">
            批量操作：已选 <span className="tabular-nums">{selectedCount}</span> / <span className="tabular-nums">{filteredProjects.length}</span> 个项目
          </span>
          <button
            type="button"
            onClick={onToggleSelectAll}
            className="rounded-lg border border-slate-200/85 bg-white px-2 py-0.5 text-[11px] font-medium text-foreground transition hover:bg-slate-50 dark:border-white/10 dark:bg-white/[0.04]"
          >
            {filteredProjects.length > 0 && filteredProjects.every(p => batchSelectedIds.has(p.id))
              ? '取消全选'
              : '全选当前筛选'}
          </button>
          {batchSelectedIds.size > 0 && (
            <button
              type="button"
              onClick={onClearSelection}
              className="text-[11px] text-muted-foreground hover:text-foreground"
            >
              清空已选
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!hasSelection}
            onClick={onOpenPortfolioWeekly}
            className="inline-flex h-7 items-center gap-1 rounded-lg border border-indigo-200 bg-white px-2.5 text-[11px] font-medium text-indigo-700 transition hover:bg-indigo-50 disabled:opacity-50 dark:border-indigo-500/30 dark:bg-white/[0.04] dark:text-indigo-300"
          >
            <FileText className="size-3" />
            汇总所选周报 ({selectedCount})
          </button>
          {canDeleteProject(role) && (
            <button
              type="button"
              disabled={batchDeleting || !hasSelection}
              onClick={onBatchDelete}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 text-[11px] font-medium text-rose-700 transition hover:bg-rose-500/15 disabled:opacity-50 dark:text-rose-300"
            >
              {batchDeleting ? <LoaderCircle className="size-3 animate-spin" /> : <Trash2 className="size-3" />}
              {batchDeleting ? '删除中…' : `删除所选 (${selectedCount})`}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="h-7 rounded-lg border border-slate-200/85 bg-white px-2.5 text-[11px] text-muted-foreground transition hover:text-foreground dark:border-white/10 dark:bg-white/[0.04]"
          >
            完成
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-indigo-500/15 pt-2">
        <span className="text-[11px] font-medium text-muted-foreground">批量修改：</span>
        <select
          value={batchStage}
          onChange={e => onBatchStageChange(e.target.value)}
          className="h-7 rounded-lg border border-slate-200/85 bg-white px-2 text-[11px] outline-none transition focus:border-indigo-400/70 focus:ring-2 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/[0.04]"
        >
          <option value="">阶段（不修改）</option>
          {PROJECT_STAGES.map(s => (
            <option key={s.key} value={s.key}>{s.label}</option>
          ))}
        </select>
        <input
          value={batchOwner}
          onChange={e => onBatchOwnerChange(e.target.value)}
          placeholder="负责人（留空不修改）"
          className="h-7 w-40 rounded-lg border border-slate-200/85 bg-white px-2.5 text-[11px] outline-none transition focus:border-indigo-400/70 focus:ring-2 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/[0.04]"
        />
        <select
          value={batchPriority}
          onChange={e => onBatchPriorityChange(e.target.value)}
          className="h-7 rounded-lg border border-slate-200/85 bg-white px-2 text-[11px] outline-none transition focus:border-indigo-400/70 focus:ring-2 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/[0.04]"
        >
          <option value="">优先级（不修改）</option>
          {PRIORITY_OPTIONS.map(p => (
            <option key={p.key} value={p.key}>{p.label}</option>
          ))}
        </select>
        <button
          type="button"
          disabled={batchUpdating || !hasSelection || !hasPatch}
          onClick={onBatchUpdate}
          className="inline-flex h-7 items-center gap-1 rounded-lg bg-[#18181b] px-3 text-[11px] font-medium text-white shadow-[0_1px_2px_rgba(0,0,0,0.18),inset_0_1px_0_rgba(255,255,255,0.12)] transition hover:bg-[#27272a] disabled:opacity-50 dark:bg-[#4c6ef5] dark:hover:bg-[#5c7cfa] dark:shadow-[0_1px_2px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.18)]"
        >
          {batchUpdating && <LoaderCircle className="size-3 animate-spin" />}
          {batchUpdating ? '应用中…' : '应用修改'}
        </button>
      </div>
    </div>
  )
}
