'use client'

import Link from 'next/link'
import {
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

  return (
    <>
      {/* 项目头部 */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-primary">
              {detail.code}
            </span>
            {detail.geniusCode && detail.geniusCode !== detail.code && (
              <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                {detail.geniusCode}
              </span>
            )}
            <span className={cn('rounded border px-1.5 py-0.5 text-[10.5px] font-medium', STAGE_BADGE[detail.stage] ?? 'border-border')}>
              {STAGE_MAP[detail.stage]?.label ?? detail.stage}
            </span>
            {detail.priority === 'high' && (
              <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-rose-600 dark:text-rose-300">
                高优先
              </span>
            )}
            {detail.methodGoal && (
              <span className="rounded border border-border px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground">
                {detail.methodGoal}
              </span>
            )}
            {due.level !== 'none' && (
              <span className={cn(
                'rounded px-1.5 py-0.5 text-[10px] font-medium',
                due.level === 'overdue'
                  ? 'bg-rose-500/15 text-rose-600 dark:text-rose-300'
                  : due.level === 'soon'
                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    : 'bg-muted text-muted-foreground',
              )}>
                {due.label}
              </span>
            )}
          </div>
          <h2 className="mt-1.5 text-base font-semibold">{meta.displayName}</h2>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
            <span>
              单位：<span className={meta.hasOrg ? 'font-medium text-foreground/90' : 'text-muted-foreground/60'}>{meta.orgLabel}{meta.contactLabel ? ` (${meta.contactLabel})` : ''}</span>
            </span>
            <span>
              负责人：<span className={meta.hasOwner ? 'font-medium text-foreground/90' : 'text-muted-foreground/60'}>{meta.ownerLabel}</span>
            </span>
            {detail.startDate && <span>立项：{detail.startDate}</span>}
            {detail.dueDate && <span>目标交付：{detail.dueDate}</span>}
            {detail.targetIds.length > 0 && <span>靶点：{detail.targetIds.join(', ')}</span>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {(detail.stage === 'lead' || detail.stage === 'evaluating') && (
            <Link
              href={`/eval?projectId=${encodeURIComponent(detail.id)}`}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground shadow-xs hover:bg-primary/90"
            >
              <Microscope className="size-3.5" />
              一键发起评估
            </Link>
          )}
          {(detail.stage === 'lead' || detail.stage === 'evaluating') && (
            <button
              type="button"
              onClick={() => onStageChange(detail.id, 'contracted')}
              className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#0d9488] px-2.5 text-xs font-medium text-white shadow-xs hover:opacity-90"
            >
              <CheckCircle2 className="size-3.5" />
              转正式立项
            </button>
          )}
          <button
            type="button"
            onClick={onEdit}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-border px-2.5 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <Pencil className="size-3.5" />
            编辑
          </button>
          <button
            type="button"
            onClick={onOpenGeniusModal}
            title="从 Genius LIMS 同步实验动态与交付报告到本项目"
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-border px-2.5 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <CloudDownload className="size-3.5 text-primary" />
            同步 Genius
          </button>
          <button
            type="button"
            onClick={onOpenShareModal}
            title="生成带访问码的只读客户进展分享页"
            className={cn(
              'inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium transition',
              detail.shareToken
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300'
                : 'border-border text-muted-foreground hover:bg-accent hover:text-foreground',
            )}
          >
            <Share2 className="size-3.5" />
            {detail.shareToken ? '已分享' : '分享客户'}
          </button>
          <button
            type="button"
            onClick={onOpenReportModal}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-border px-2.5 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <FileText className="size-3.5 text-primary" />
            进展报告
          </button>
          <button
            type="button"
            onClick={onAskProject}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground shadow-xs hover:opacity-90"
          >
            <Sparkles className="size-3.5" />
            问本项目
          </button>
          <button
            type="button"
            onClick={() => onDeleteProject(detail.id)}
            disabled={!canDeleteProject(role)}
            title={canDeleteProject(role) ? '删除项目' : '仅管理员角色可删除项目'}
            className="inline-flex size-8 items-center justify-center rounded-lg border border-border text-muted-foreground hover:bg-rose-500/10 hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Trash2 className="size-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            title="收起详情"
            className="inline-flex size-8 items-center justify-center rounded-lg border border-border text-muted-foreground hover:bg-accent"
          >
            <X className="size-4" />
          </button>
        </div>
      </div>

      {/* 意向线索商机信息卡（当处于线索阶段或存在线索跟进字段时展示） */}
      {(detail.stage === 'lead' || detail.leadMeta) && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/[0.04] px-3.5 py-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="font-semibold text-amber-800 dark:text-amber-300">意向线索 · 商机档案</span>
              {detail.leadMeta?.bdOwner && (
                <span className="text-muted-foreground">BD 跟进：<strong className="text-foreground">{detail.leadMeta.bdOwner}</strong></span>
              )}
              {detail.leadMeta?.leadSource && (
                <span className="text-muted-foreground">来源：<strong className="text-foreground">{detail.leadMeta.leadSource}</strong></span>
              )}
              {detail.leadMeta?.estimatedBudget && (
                <span className="text-muted-foreground">预算：<strong className="font-mono text-foreground">{detail.leadMeta.estimatedBudget}</strong></span>
              )}
              {typeof detail.leadMeta?.winProbability === 'number' && (
                <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                  意向概率
                  <span className="inline-block h-1.5 w-16 overflow-hidden rounded-full bg-amber-500/20">
                    <span className="block h-full rounded-full bg-amber-500" style={{ width: `${detail.leadMeta.winProbability}%` }} />
                  </span>
                  <strong className="font-mono text-amber-700 dark:text-amber-300">{detail.leadMeta.winProbability}%</strong>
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
            <p className="mt-1.5 text-[11.5px] leading-relaxed text-muted-foreground">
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
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-[11px] text-muted-foreground">
          <span>项目阶段流转（自动记日志并同步知识库）</span>
          <span className="font-mono font-medium text-foreground">
            进度 {STAGE_MAP[detail.stage]?.progress ?? 0}%
          </span>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-gradient-to-r from-[#5e6ad2] to-[#2d8f8f] transition-all duration-300"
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
                'rounded-md border px-2 py-1 text-[11px] font-medium transition',
                detail.stage === s.key
                  ? 'border-primary bg-primary text-primary-foreground shadow-xs'
                  : 'border-border bg-muted/30 text-muted-foreground hover:border-primary/40 hover:text-foreground',
              )}
            >
              {s.short}
            </button>
          ))}
        </div>
      </div>

      {detail.summary && (
        <div className="whitespace-pre-wrap rounded-lg border border-border/70 bg-muted/20 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
          {detail.summary}
        </div>
      )}

      {/* 核心业务子标签 */}
      <div className="flex flex-wrap items-center gap-1 border-b border-border pb-2">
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
              'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition',
              detailTab === k ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-accent',
            )}
          >
            <Icon className="size-3.5" />
            {lbl}
          </button>
        ))}
      </div>
    </>
  )
}
