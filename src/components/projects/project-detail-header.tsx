'use client'

import Link from 'next/link'
import {
  Building2,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  CloudDownload,
  Dna,
  FileCheck2,
  FileText,
  FlaskConical,
  Microscope,
  Pencil,
  Share2,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import { PROJECT_STAGES, STAGE_MAP, computeDueAlert } from '@/lib/projects/constants'
import { formatProjectDisplayMeta } from '@/lib/projects/display'
import { canDeleteProject, type ProjectRole } from '@/lib/projects/role'
import { cn } from '@/lib/utils'
import { GeniusBindingBar } from './genius-binding-bar'
import {
  STAGE_BADGE,
  isProjectAllDelivered,
  type DetailTabKey,
  type ProjectDetail,
} from './types'

export function ProjectDetailHeader({
  detail,
  role,
  detailTab,
  showGeniusMilestones,
  onSelectTab,
  onEdit,
  onOpenGeniusModal,
  onOpenShareModal,
  onOpenReportModal,
  onAskProject,
  onDeleteProject,
  onClose,
  onStageChange,
  onProjectUpdated,
}: {
  detail: ProjectDetail
  role: ProjectRole
  detailTab: DetailTabKey
  showGeniusMilestones: boolean
  onSelectTab: (tab: DetailTabKey) => void
  onEdit: () => void
  onOpenGeniusModal: () => void
  onOpenShareModal: () => void
  onOpenReportModal: () => void
  onAskProject: () => void
  onDeleteProject: (projectId: string) => void
  onClose: () => void
  onStageChange: (projectId: string, nextStage: string) => void
  onProjectUpdated: (proj: ProjectDetail, msg: string) => void
}) {
  const due = computeDueAlert(detail.dueDate, detail.stage, { allDelivered: isProjectAllDelivered(detail) })
  const meta = formatProjectDisplayMeta(detail, 6)
  const ownerInitial = meta.hasOwner ? meta.ownerLabel.trim().slice(0, 1) : ''

  return (
    <>
      {/* 项目头部 */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-black/[0.06] pb-4 dark:border-white/[0.07]">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded-md bg-[#f2f3f6] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#111318] ring-1 ring-black/[0.06] dark:bg-white/[0.06] dark:text-[#e5e7eb] dark:ring-white/[0.08]">
              {detail.code}
            </span>
            {detail.geniusCode && detail.geniusCode !== detail.code && (
              <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/[0.1] px-2 py-0.5 font-mono text-[10.5px] font-medium text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                <span className="size-1.5 rounded-full bg-emerald-500" />
                {detail.geniusCode}
              </span>
            )}
            <span className={cn('rounded-md border px-2 py-0.5 text-[10.5px] font-medium', STAGE_BADGE[detail.stage] ?? 'border-border')}>
              {STAGE_MAP[detail.stage]?.label ?? detail.stage}
            </span>
            {detail.priority === 'high' && (
              <span className="rounded-md bg-rose-500/[0.1] px-2 py-0.5 text-[10.5px] font-medium text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">
                高优先
              </span>
            )}
            {detail.methodGoal && (
              <span className="inline-flex items-center gap-1.5 rounded-md bg-[#f6f7fa] px-2 py-0.5 font-mono text-[10.5px] font-medium text-[#374151] ring-1 ring-black/[0.055] dark:bg-white/[0.045] dark:text-[#c9cfd9] dark:ring-white/[0.07]">
                <span className="size-1.5 rounded-full bg-[#3b5bdb] dark:bg-[#748ffc]" />
                {detail.methodGoal}
              </span>
            )}
            {due.level !== 'none' && (
              <span className={cn(
                'rounded-md px-2 py-0.5 text-[10.5px] font-medium',
                due.level === 'overdue'
                  ? 'bg-rose-500/[0.1] text-rose-700 dark:bg-rose-500/15 dark:text-rose-300'
                  : due.level === 'soon'
                    ? 'bg-amber-500/[0.1] text-amber-700 dark:bg-amber-500/15 dark:text-amber-300'
                    : 'bg-[#f2f3f6] text-[#4b5563] dark:bg-white/[0.08] dark:text-[#c9cfd9]',
              )}>
                {due.label}
              </span>
            )}
          </div>
          <h2 className="mt-2 text-[17px] font-semibold tracking-[-0.015em] text-[#111318] dark:text-[#f8f9fb]">
            {meta.displayName}
          </h2>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-[12px] text-[#646b7a] dark:text-[#98a0b0]">
            <span className="inline-flex items-center gap-1.5">
              <Building2 className="size-3.5 text-[#8b92a2] dark:text-[#6f7785]" />
              <span className={meta.hasOrg ? 'font-medium text-[#1f2430] dark:text-[#e5e7eb]' : 'text-[#9ca3af] dark:text-[#646b7a]'}>
                {meta.orgLabel}{meta.contactLabel ? ` (${meta.contactLabel})` : ''}
              </span>
            </span>
            {meta.hasOwner ? (
              <span className="inline-flex items-center gap-1.5 rounded-md bg-[#f6f7fa] py-0.5 pl-1 pr-2 text-[11px] font-medium text-[#374151] ring-1 ring-black/[0.055] dark:bg-white/[0.045] dark:text-[#d5dae3] dark:ring-white/[0.07]">
                <span className="inline-flex size-4 items-center justify-center rounded-full bg-[#e5e7eb] text-[9.5px] font-semibold text-[#1f2430] dark:bg-white/[0.12] dark:text-[#f3f4f6]">
                  {ownerInitial}
                </span>
                {meta.ownerLabel}
              </span>
            ) : (
              <span className="text-[#9ca3af] dark:text-[#646b7a]">负责人：{meta.ownerLabel}</span>
            )}
            {detail.startDate && <span className="font-mono text-[11px] text-[#7b8394] dark:text-[#868e9c]">立项 {detail.startDate}</span>}
            {detail.dueDate && <span className="font-mono text-[11px] text-[#7b8394] dark:text-[#868e9c]">目标交付 {detail.dueDate}</span>}
            {detail.targetIds.length > 0 && (
              <span className="inline-flex flex-wrap items-center gap-1">
                {detail.targetIds.slice(0, 4).map(t => (
                  <span
                    key={t}
                    className="rounded bg-[#f2f3f6] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#374151] ring-1 ring-black/[0.05] dark:bg-white/[0.06] dark:text-[#c9cfd9] dark:ring-white/[0.07]"
                  >
                    {t}
                  </span>
                ))}
                {detail.targetIds.length > 4 && (
                  <span className="rounded bg-[#f2f3f6] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#646b7a] dark:bg-white/[0.06] dark:text-[#98a0b0]">
                    +{detail.targetIds.length - 4}
                  </span>
                )}
              </span>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {(detail.stage === 'lead' || detail.stage === 'evaluating') && (
            <Link
              href={`/eval?projectId=${encodeURIComponent(detail.id)}`}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#18181b] px-3 text-[12px] font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_1px_2px_rgba(16,24,40,0.18)] transition hover:bg-[#27272a] dark:bg-[#4c6ef5] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_1px_3px_rgba(0,0,0,0.5)] dark:hover:bg-[#3b5bdb]"
            >
              <Microscope className="size-3.5" />
              一键发起评估
            </Link>
          )}
          {(detail.stage === 'lead' || detail.stage === 'evaluating') && (
            <button
              type="button"
              onClick={() => onStageChange(detail.id, 'contracted')}
              className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 px-2.5 text-[12px] font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_1px_2px_rgba(16,24,40,0.12)] transition hover:bg-emerald-700"
            >
              <CheckCircle2 className="size-3.5" />
              转正式立项
            </button>
          )}
          <button
            type="button"
            onClick={onEdit}
            className="inline-flex h-8 items-center gap-1 rounded-lg bg-white px-2.5 text-[12px] font-medium text-[#374151] ring-1 ring-black/[0.08] transition hover:bg-[#f6f7fa] hover:text-[#111318] dark:bg-white/[0.04] dark:text-[#d5dae3] dark:ring-white/[0.08] dark:hover:bg-white/[0.08] dark:hover:text-white"
          >
            <Pencil className="size-3.5 text-[#7b8394]" />
            编辑
          </button>
          <button
            type="button"
            onClick={onOpenGeniusModal}
            title="从 Genius LIMS 同步实验动态与交付报告到本项目"
            className="inline-flex h-8 items-center gap-1 rounded-lg bg-white px-2.5 text-[12px] font-medium text-[#374151] ring-1 ring-black/[0.08] transition hover:bg-[#f6f7fa] hover:text-[#111318] dark:bg-white/[0.04] dark:text-[#d5dae3] dark:ring-white/[0.08] dark:hover:bg-white/[0.08] dark:hover:text-white"
          >
            <CloudDownload className="size-3.5 text-[#3b5bdb] dark:text-[#748ffc]" />
            同步 Genius
          </button>
          <button
            type="button"
            onClick={onOpenShareModal}
            title="生成带访问码的只读客户进展分享页"
            className={cn(
              'inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-[12px] font-medium ring-1 transition',
              detail.shareToken
                ? 'bg-emerald-500/[0.09] text-emerald-700 ring-emerald-500/25 hover:bg-emerald-500/[0.15] dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-400/25'
                : 'bg-white text-[#374151] ring-black/[0.08] hover:bg-[#f6f7fa] hover:text-[#111318] dark:bg-white/[0.04] dark:text-[#d5dae3] dark:ring-white/[0.08] dark:hover:bg-white/[0.08] dark:hover:text-white',
            )}
          >
            <Share2 className="size-3.5" />
            {detail.shareToken ? '已分享' : '分享客户'}
          </button>
          <button
            type="button"
            onClick={onOpenReportModal}
            className="inline-flex h-8 items-center gap-1 rounded-lg bg-white px-2.5 text-[12px] font-medium text-[#374151] ring-1 ring-black/[0.08] transition hover:bg-[#f6f7fa] hover:text-[#111318] dark:bg-white/[0.04] dark:text-[#d5dae3] dark:ring-white/[0.08] dark:hover:bg-white/[0.08] dark:hover:text-white"
          >
            <FileText className="size-3.5 text-[#7b8394]" />
            进展报告
          </button>
          <button
            type="button"
            onClick={onAskProject}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#18181b] px-3 text-[12px] font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_1px_2px_rgba(16,24,40,0.18)] transition hover:bg-[#27272a] dark:bg-[#4c6ef5] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_1px_3px_rgba(0,0,0,0.5)] dark:hover:bg-[#3b5bdb]"
          >
            <Sparkles className="size-3.5" />
            问本项目
          </button>
          <button
            type="button"
            onClick={() => onDeleteProject(detail.id)}
            disabled={!canDeleteProject(role)}
            title={canDeleteProject(role) ? '删除项目' : '仅管理员角色可删除项目'}
            className="inline-flex size-8 items-center justify-center rounded-lg bg-white text-[#7b8394] ring-1 ring-black/[0.08] transition hover:bg-rose-50 hover:text-rose-600 hover:ring-rose-500/25 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-white/[0.04] dark:text-[#868e9c] dark:ring-white/[0.08] dark:hover:bg-rose-500/15 dark:hover:text-rose-400"
          >
            <Trash2 className="size-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            title="收起详情"
            className="inline-flex size-8 items-center justify-center rounded-lg bg-white text-[#7b8394] ring-1 ring-black/[0.08] transition hover:bg-[#f2f3f6] hover:text-[#111318] dark:bg-white/[0.04] dark:text-[#868e9c] dark:ring-white/[0.08] dark:hover:bg-white/[0.1] dark:hover:text-white"
          >
            <X className="size-4" />
          </button>
        </div>
      </div>

      {/* 意向线索商机信息卡（当处于线索阶段或存在线索跟进字段时展示） */}
      {(detail.stage === 'lead' || detail.leadMeta) && (
        <div className="rounded-xl bg-amber-500/[0.05] px-3.5 py-2.5 text-xs ring-1 ring-amber-500/20 dark:bg-amber-500/[0.07] dark:ring-amber-400/20">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="font-semibold text-amber-800 dark:text-amber-300">意向线索 · 商机档案</span>
              {detail.leadMeta?.bdOwner && (
                <span className="text-[#646b7a] dark:text-[#98a0b0]">BD 跟进：<strong className="font-medium text-[#111318] dark:text-[#f3f4f6]">{detail.leadMeta.bdOwner}</strong></span>
              )}
              {detail.leadMeta?.leadSource && (
                <span className="text-[#646b7a] dark:text-[#98a0b0]">来源：<strong className="font-medium text-[#111318] dark:text-[#f3f4f6]">{detail.leadMeta.leadSource}</strong></span>
              )}
              {detail.leadMeta?.estimatedBudget && (
                <span className="text-[#646b7a] dark:text-[#98a0b0]">预算：<strong className="font-mono font-medium text-[#111318] dark:text-[#f3f4f6]">{detail.leadMeta.estimatedBudget}</strong></span>
              )}
              {typeof detail.leadMeta?.winProbability === 'number' && (
                <span className="inline-flex items-center gap-1.5 text-[#646b7a] dark:text-[#98a0b0]">
                  意向概率
                  <span className="inline-block h-[3px] w-16 overflow-hidden rounded-full bg-amber-500/20">
                    <span className="block h-full rounded-full bg-amber-500" style={{ width: `${detail.leadMeta.winProbability}%` }} />
                  </span>
                  <strong className="font-mono font-semibold text-amber-700 dark:text-amber-300">{detail.leadMeta.winProbability}%</strong>
                </span>
              )}
              {detail.leadMeta?.nextFollowUpAt && (
                <span className="inline-flex items-center gap-1 font-mono text-[11px] text-amber-800 dark:text-amber-300">
                  <CalendarClock className="size-3" />
                  下次跟进 {detail.leadMeta.nextFollowUpAt}
                </span>
              )}
            </div>
          </div>
          {detail.leadMeta?.leadNotes && (
            <p className="mt-1.5 text-[11.5px] leading-relaxed text-[#646b7a] dark:text-[#98a0b0]">
              跟进纪要：{detail.leadMeta.leadNotes}
            </p>
          )}
        </div>
      )}

      {/* Genius LIMS 单行绑定与一键增量刷新 */}
      <GeniusBindingBar
        projectId={detail.id}
        geniusServiceId={detail.geniusServiceId}
        geniusCode={detail.geniusCode}
        geniusLastSyncedAt={detail.geniusLastSyncedAt}
        onProjectUpdated={(proj, msgText) => onProjectUpdated(proj as ProjectDetail, msgText)}
        onNeedConfig={onOpenGeniusModal}
      />

      {/* 生命周期阶段流转 + 进度条 */}
      <div className="space-y-2.5 rounded-xl bg-[#f8f9fb] p-3.5 ring-1 ring-black/[0.05] dark:bg-[#0d0f15] dark:ring-white/[0.06]">
        <div className="flex items-center justify-between text-[11px]">
          <span className="font-medium text-[#4b5563] dark:text-[#b4bcc9]">项目阶段流转（自动记日志并同步知识库）</span>
          <span className="font-mono font-semibold tabular-nums text-[#3b5bdb] dark:text-[#748ffc]">
            进度 {STAGE_MAP[detail.stage]?.progress ?? 0}%
          </span>
        </div>
        <div className="h-[3px] w-full overflow-hidden rounded-full bg-[#e4e7ee] dark:bg-white/[0.08]">
          <div
            className="h-full rounded-full bg-gradient-to-r from-[#3b5bdb] to-[#4c6ef5] transition-all duration-300 dark:from-[#5c7cfa] dark:to-[#748ffc]"
            style={{ width: `${STAGE_MAP[detail.stage]?.progress ?? 0}%` }}
          />
        </div>
        <div className="flex flex-wrap gap-1.5 pt-0.5">
          {PROJECT_STAGES.map(s => (
            <button
              key={s.key}
              type="button"
              onClick={() => onStageChange(detail.id, s.key)}
              className={cn(
                'rounded-md px-2.5 py-1 text-[11px] font-medium transition',
                detail.stage === s.key
                  ? 'bg-[#18181b] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.14),0_1px_2px_rgba(16,24,40,0.18)] dark:bg-[#4c6ef5] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_1px_2px_rgba(0,0,0,0.45)]'
                  : 'bg-white text-[#4b5563] ring-1 ring-black/[0.065] hover:bg-[#f2f3f6] hover:text-[#111318] dark:bg-[#161922] dark:text-[#98a0b0] dark:ring-white/[0.07] dark:hover:bg-white/[0.08] dark:hover:text-[#f3f4f6]',
              )}
            >
              {s.short}
            </button>
          ))}
        </div>
      </div>

      {detail.summary && (
        <div className="whitespace-pre-wrap rounded-xl bg-[#f8f9fb] px-3.5 py-2.5 text-[12px] leading-relaxed text-[#4b5563] ring-1 ring-black/[0.05] dark:bg-[#0d0f15] dark:text-[#b4bcc9] dark:ring-white/[0.06]">
          {detail.summary}
        </div>
      )}

      {/* 核心业务子标签 */}
      <div className="border-b border-black/[0.06] pb-3 dark:border-white/[0.07]">
        <div className="inline-flex flex-wrap items-center gap-0.5 rounded-lg bg-[#f2f3f6] p-0.5 ring-1 ring-black/[0.05] dark:bg-[#0d0f15] dark:ring-white/[0.06]">
          {([
            ['genius', `Genius 实况 (${detail.geniusMeta?.services?.length ?? (detail.geniusServiceId ? 1 : 0)})`, CloudDownload],
            ['constructs', `靶点与构建体 (${detail.constructs.length})`, Dna],
            ['milestones', `实验进展 (${detail.milestones.filter(m => showGeniusMilestones || !m.title.startsWith('[Genius]')).length})`, FlaskConical],
            ['deliverables', `交付物与目录 (${detail.deliverables.length})`, FileCheck2],
            ['timeline', `评估复盘与相似项目 (${detail.linkedJobs.length})`, ClipboardList],
          ] as const).map(([k, lbl, Icon]) => (
            <button
              key={k}
              type="button"
              onClick={() => onSelectTab(k)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[12px] font-medium transition',
                detailTab === k
                  ? 'bg-white font-semibold text-[#111318] shadow-[0_1px_2px_rgba(16,24,40,0.06),0_0_0_1px_rgba(16,24,40,0.05)] dark:bg-[#1a1e29] dark:text-[#f8f9fb] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_1px_2px_rgba(0,0,0,0.45)]'
                  : 'text-[#646b7a] hover:text-[#111318] dark:text-[#868e9c] dark:hover:text-[#e5e7eb]',
              )}
            >
              <Icon className={cn('size-3.5', detailTab === k ? 'text-[#3b5bdb] dark:text-[#748ffc]' : 'text-[#8b92a2] dark:text-[#6f7785]')} />
              {lbl}
            </button>
          ))}
        </div>
      </div>
    </>
  )
}
