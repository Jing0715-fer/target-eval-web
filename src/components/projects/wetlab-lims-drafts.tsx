'use client'

import { useState } from 'react'
import { Check, Edit3, FileSpreadsheet, LoaderCircle, Sparkles, X } from 'lucide-react'
import type {
  LimsOutcomeDraft,
  LimsOutcomeDraftConfidence,
  OutcomeStage,
  OutcomeVerdict,
} from '@/lib/genius/outcome-draft'
import { FAILURE_TAXONOMY_LABELS } from '@/lib/projects/target-outcome-schema'
import { cn } from '@/lib/utils'

const STAGE_LABELS: Record<OutcomeStage, string> = {
  expression: '表达测试',
  purification: '蛋白纯化',
  neg_stain: '负染质控',
  cryo_screen: '冷冻筛样',
  data_collect: '电镜收集',
  model_build: '三维建模',
}

const VERDICT_OPTIONS: Array<{ value: OutcomeVerdict; label: string }> = [
  { value: 'success', label: '成功达标' },
  { value: 'partial', label: '部分达标' },
  { value: 'blocked', label: '阶段受阻' },
  { value: 'failed', label: '实验失败' },
]

const CONFIDENCE_BADGE: Record<LimsOutcomeDraftConfidence, { label: string; cls: string }> = {
  high: {
    label: '高置信',
    cls: 'bg-emerald-500/12 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
  },
  medium: {
    label: '中置信',
    cls: 'bg-blue-500/12 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300',
  },
  low: {
    label: '待核对',
    cls: 'bg-amber-500/12 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
  },
}

export function WetlabLimsDrafts({
  drafts,
  confirmingRunId,
  onConfirm,
  onEditInForm,
  onDismiss,
}: {
  drafts: LimsOutcomeDraft[]
  confirmingRunId: string | null
  onConfirm: (draft: LimsOutcomeDraft, verdictOverride: OutcomeVerdict) => void
  onEditInForm: (draft: LimsOutcomeDraft, verdictOverride: OutcomeVerdict) => void
  onDismiss: (externalRunId: string) => void
}) {
  const [verdictOverrides, setVerdictOverrides] = useState<Record<string, OutcomeVerdict>>({})

  if (drafts.length === 0) return null

  return (
    <div className="mt-3 rounded-lg border border-[#3b5bdb]/25 bg-[#f8faff] p-3 dark:border-[#5c7cfa]/30 dark:bg-[#5c7cfa]/[0.07]">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <FileSpreadsheet className="size-3.5 text-[#3b5bdb] dark:text-[#91a7ff]" />
          <span className="text-[12px] font-semibold text-[#111318] dark:text-[#f3f4f6]">
            Genius LIMS 新报告自动提取草稿（{drafts.length} 条待确认）
          </span>
        </div>
        <span className="inline-flex items-center gap-1 text-[10.5px] text-[#646b7a] dark:text-[#98a0b0]">
          <Sparkles className="size-3 text-[#3b5bdb] dark:text-[#91a7ff]" />
          核对结论后点「一键确认入库」，自动校准靶点先验权重
        </span>
      </div>

      <div className="space-y-2">
        {drafts.map(draft => {
          const p = draft.payload
          const verdict = verdictOverrides[draft.externalRunId] ?? p.verdict
          const conf = CONFIDENCE_BADGE[draft.confidence]
          const isBusy = confirmingRunId === draft.externalRunId

          return (
            <div
              key={draft.externalRunId}
              className="rounded-lg border border-black/[0.06] bg-white p-2.5 shadow-[0_1px_2px_rgba(16,24,40,0.03)] dark:border-white/[0.08] dark:bg-[#12151f]"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-[200px] flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[12px] font-medium text-foreground">{draft.sourceTitle}</span>
                    <span className={cn('rounded px-1.5 py-0.5 text-[10px] font-medium', conf.cls)}>
                      {conf.label}
                    </span>
                    <span className="rounded bg-[#f2f3f6] px-1.5 py-0.5 text-[10px] font-medium text-[#4b5563] dark:bg-white/[0.07] dark:text-[#c9cfd9]">
                      {STAGE_LABELS[p.stage]}
                    </span>
                    {draft.recordedAt && (
                      <span className="font-mono text-[10px] text-muted-foreground">{draft.recordedAt}</span>
                    )}
                  </div>

                  <div className="mt-1.5 flex flex-wrap gap-1 text-[10.5px]">
                    {p.expressionHost && (
                      <span className="rounded bg-[#f8f9fb] px-1.5 py-0.5 text-foreground/85 ring-1 ring-black/[0.06] dark:bg-white/[0.04] dark:ring-white/[0.08]">
                        宿主：{p.expressionHost}
                      </span>
                    )}
                    {p.detergent && (
                      <span className="rounded bg-[#f8f9fb] px-1.5 py-0.5 text-foreground/85 ring-1 ring-black/[0.06] dark:bg-white/[0.04] dark:ring-white/[0.08]">
                        去垢剂：{p.detergent}
                      </span>
                    )}
                    {p.gridType && (
                      <span className="rounded bg-[#f8f9fb] px-1.5 py-0.5 text-foreground/85 ring-1 ring-black/[0.06] dark:bg-white/[0.04] dark:ring-white/[0.08]">
                        载网：{p.gridType}
                      </span>
                    )}
                    {typeof p.finalResolutionA === 'number' && (
                      <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 font-mono font-medium text-emerald-700 dark:text-emerald-300">
                        {p.finalResolutionA} Å
                      </span>
                    )}
                    {typeof p.purityPct === 'number' && (
                      <span className="rounded bg-[#f8f9fb] px-1.5 py-0.5 font-mono text-foreground/85 ring-1 ring-black/[0.06] dark:bg-white/[0.04] dark:ring-white/[0.08]">
                        纯度 {p.purityPct}%
                      </span>
                    )}
                    {typeof p.yieldMgPerL === 'number' && (
                      <span className="rounded bg-[#f8f9fb] px-1.5 py-0.5 font-mono text-foreground/85 ring-1 ring-black/[0.06] dark:bg-white/[0.04] dark:ring-white/[0.08]">
                        产率 {p.yieldMgPerL} mg/L
                      </span>
                    )}
                    {p.failureTaxonomy.map(tag => (
                      <span
                        key={tag}
                        className="rounded bg-rose-500/10 px-1.5 py-0.5 text-rose-700 dark:text-rose-300"
                      >
                        {FAILURE_TAXONOMY_LABELS[tag]}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <select
                    aria-label="结论"
                    value={verdict}
                    disabled={isBusy}
                    onChange={e =>
                      setVerdictOverrides(prev => ({
                        ...prev,
                        [draft.externalRunId]: e.target.value as OutcomeVerdict,
                      }))
                    }
                    className="h-7 rounded-md border border-border bg-white px-2 text-[11px] text-foreground dark:bg-[#0d0f15]"
                  >
                    {VERDICT_OPTIONS.map(opt => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => onConfirm(draft, verdict)}
                    className="inline-flex h-7 items-center gap-1 rounded-md bg-[#18181b] px-2.5 text-[11px] font-medium text-white transition hover:bg-[#27272a] disabled:opacity-50 dark:bg-[#4c6ef5] dark:hover:bg-[#3b5bdb]"
                  >
                    {isBusy ? <LoaderCircle className="size-3 animate-spin" /> : <Check className="size-3" />}
                    一键确认入库
                  </button>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => onEditInForm(draft, verdict)}
                    title="带入表单微调更多参数后再入库"
                    className="inline-flex h-7 items-center gap-1 rounded-md border border-border/80 bg-white px-2 text-[11px] font-medium text-foreground/80 transition hover:bg-[#f2f3f6] disabled:opacity-50 dark:bg-[#0d0f15] dark:hover:bg-[#1e222e]"
                  >
                    <Edit3 className="size-3" />
                    微调
                  </button>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => onDismiss(draft.externalRunId)}
                    title="本次会话暂不处理"
                    aria-label="忽略草稿"
                    className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.07]"
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
