'use client'

import { ArrowUpRight, ChevronDown, ChevronUp } from 'lucide-react'
import type { ProjectBusinessScope } from '@/lib/projects/constants'
import type {
  KillSwitchVerdict,
  MicroscopeRoiItem,
} from '@/lib/projects/microscope-roi-advisor'
import { FAILURE_TAXONOMY_LABELS } from '@/lib/projects/target-outcome-schema'
import { cn } from '@/lib/utils'

const VERDICT_STYLE: Record<
  KillSwitchVerdict,
  { badge: string; bar: string; short: string }
> = {
  kill_switch: {
    badge:
      'bg-rose-500/12 text-rose-700 ring-1 ring-rose-500/25 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-500/30',
    bar: 'bg-rose-500',
    short: '建议止损',
  },
  pivot_before_beamtime: {
    badge:
      'bg-amber-500/12 text-amber-800 ring-1 ring-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-500/30',
    bar: 'bg-amber-500',
    short: '先改生化',
  },
  greenlight_beamtime: {
    badge:
      'bg-emerald-500/12 text-emerald-700 ring-1 ring-emerald-500/25 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-500/30',
    bar: 'bg-emerald-500',
    short: '优先放行',
  },
  monitor: {
    badge:
      'bg-slate-500/10 text-slate-600 ring-1 ring-slate-500/20 dark:bg-white/[0.06] dark:text-slate-300 dark:ring-white/[0.1]',
    bar: 'bg-slate-400 dark:bg-slate-500',
    short: '常规观察',
  },
}

const PRIORITY_BADGE: Record<'high' | 'normal' | 'low', string> = {
  high: 'bg-rose-500/10 text-rose-600 dark:text-rose-400',
  normal: 'bg-black/[0.04] text-[#646b7a] dark:bg-white/[0.06] dark:text-[#98a0b0]',
  low: 'bg-black/[0.03] text-[#8b92a2] dark:bg-white/[0.04] dark:text-[#767f8f]',
}

function formatTagLabel(tag: string): string {
  return (FAILURE_TAXONOMY_LABELS as Record<string, string>)[tag] ?? tag
}

export function MicroscopeRoiItemRow({
  item,
  isOpen,
  businessType,
  onToggle,
  onSelectProject,
}: {
  item: MicroscopeRoiItem
  isOpen: boolean
  businessType: ProjectBusinessScope
  onToggle: () => void
  onSelectProject?: (id: string) => void
}) {
  const style = VERDICT_STYLE[item.verdict]

  return (
    <div className="bg-white dark:bg-transparent">
      <div className="flex flex-wrap items-center gap-3 px-3.5 py-2.5 transition-colors hover:bg-[#f9fafc] dark:hover:bg-white/[0.025]">
        {/* 项目编号与家族 */}
        <div className="min-w-[180px] flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            {onSelectProject ? (
              <button
                type="button"
                onClick={() => onSelectProject(item.projectId)}
                className="inline-flex items-center gap-0.5 font-mono text-[12px] font-semibold text-[#111318] hover:text-[#3b5bdb] dark:text-[#f3f4f6] dark:hover:text-[#748ffc]"
              >
                {item.projectCode}
                <ArrowUpRight className="size-3 opacity-60" />
              </button>
            ) : (
              <span className="font-mono text-[12px] font-semibold text-[#111318] dark:text-[#f3f4f6]">
                {item.projectCode}
              </span>
            )}
            <span
              className={cn(
                'rounded px-1.5 py-0.5 text-[10px] font-medium',
                style.badge,
              )}
            >
              {style.short}
            </span>
            <span className="rounded bg-black/[0.04] px-1.5 py-0.5 text-[10px] text-[#5c6372] dark:bg-white/[0.06] dark:text-[#a6aebc]">
              {item.familyLabel}
            </span>
            <span className="rounded bg-black/[0.03] px-1.5 py-0.5 text-[10px] text-[#7b8394] dark:bg-white/[0.04]">
              {item.stageLabel}
            </span>
            {businessType === 'all' && (
              <span
                className={cn(
                  'rounded px-1.5 py-0.5 text-[10px]',
                  item.businessType === 'self_developed'
                    ? 'bg-violet-500/10 text-violet-700 dark:text-violet-300'
                    : 'bg-sky-500/10 text-sky-700 dark:text-sky-300',
                )}
              >
                {item.businessType === 'self_developed' ? '自研' : '商业'}
              </span>
            )}
            {item.priority === 'high' && (
              <span
                className={cn(
                  'rounded px-1.5 py-0.5 text-[10px] font-medium',
                  PRIORITY_BADGE.high,
                )}
              >
                高优先
              </span>
            )}
          </div>
          <div className="mt-1 truncate text-[11px] text-[#646b7a] dark:text-[#98a0b0]">
            {item.triggerReasons[0]}
          </div>
        </div>

        {/* 预期胜率条 */}
        <div className="w-[108px] shrink-0">
          <div className="flex items-center justify-between text-[10.5px]">
            <span className="text-[#8b92a2]">预期胜率</span>
            <span className="font-mono font-semibold tabular-nums text-[#111318] dark:text-[#e5e7eb]">
              {item.successProbabilityPct}%
            </span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[#e8eaf0] dark:bg-white/[0.08]">
            <div
              className={cn('h-full rounded-full', style.bar)}
              style={{ width: `${item.successProbabilityPct}%` }}
            />
          </div>
        </div>

        {/* ROI 评分 */}
        <div className="w-[62px] shrink-0 text-right">
          <div className="text-[10px] text-[#8b92a2]">机时 ROI</div>
          <div className="font-mono text-[14px] font-semibold tabular-nums text-[#111318] dark:text-[#f3f4f6]">
            {item.roiScore}
          </div>
        </div>

        {/* 沉没机时与成本 */}
        <div className="w-[128px] shrink-0 text-right font-mono text-[10.5px] tabular-nums">
          <div className="text-[#111318] dark:text-[#e5e7eb]">
            沉没 ¥{item.sunk.estimatedTotalCostK}k
          </div>
          <div className="text-[#8b92a2]">
            Krios {item.sunk.estimatedKriosHours}h · 筛网 {item.sunk.estimatedScreeningHours}h
          </div>
        </div>

        {/* 展开按钮 */}
        <button
          type="button"
          onClick={onToggle}
          className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-[#7b8394] transition hover:bg-black/[0.05] dark:hover:bg-white/[0.07]"
          aria-label="展开决策详情"
        >
          {isOpen ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
        </button>
      </div>

      {/* 展开决策依据与行动建议 */}
      {isOpen && (
        <div className="border-t border-black/[0.05] bg-[#fafbfc] px-4 py-3 text-[11.5px] dark:border-white/[0.06] dark:bg-white/[0.02]">
          <div className="grid gap-3 md:grid-cols-2">
            <div>
              <div className="mb-1 text-[10.5px] font-semibold text-[#525866] dark:text-[#a8b0be]">
                触发依据与实测信号
              </div>
              <ul className="space-y-1 text-[#4a5160] dark:text-[#c7ccd6]">
                {item.triggerReasons.map((reason, idx) => (
                  <li key={idx} className="flex items-start gap-1.5">
                    <span className="mt-1.5 size-1 shrink-0 rounded-full bg-[#8b92a2]" />
                    <span>{reason}</span>
                  </li>
                ))}
              </ul>
              {item.failureTags.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1">
                  {item.failureTags.map(tag => (
                    <span
                      key={tag}
                      className="rounded bg-rose-500/10 px-1.5 py-0.5 text-[10px] text-rose-700 dark:text-rose-300"
                    >
                      {formatTagLabel(tag)}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <div>
                <div className="mb-1 text-[10.5px] font-semibold text-[#525866] dark:text-[#a8b0be]">
                  建议执行动作（{item.verdictLabel}）
                </div>
                <p className="rounded-md border border-black/[0.06] bg-white p-2.5 leading-relaxed text-[#111318] dark:border-white/[0.07] dark:bg-white/[0.03] dark:text-[#e5e7eb]">
                  {item.recommendedAction}
                </p>
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-[10.5px] text-[#7b8394]">
                <span>评估分：{item.evalScore ?? '—'}</span>
                <span>
                  预计剩余机时：Krios {item.remainingKriosHours}h / 筛网 {item.remainingScreeningHours}h
                </span>
                <span>预计剩余成本：¥{item.remainingCostK}k</span>
                {item.bestResolutionA !== null && (
                  <span>最佳分辨率：{item.bestResolutionA} Å</span>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
