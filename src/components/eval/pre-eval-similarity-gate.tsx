'use client'

import { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  Sparkles,
  X,
} from 'lucide-react'
import {
  GATE_FAILURE_LABELS,
  type PreEvalGateResult,
} from '@/lib/eval/pre-eval-similarity-gate'
import { cn } from '@/lib/utils'

interface PreEvalSimilarityGateProps {
  targetIds: string[]
  queryText?: string
  onApplyConstraint: (constraintText: string) => void
}

export function PreEvalSimilarityGate({
  targetIds,
  queryText = '',
  onApplyConstraint,
}: PreEvalSimilarityGateProps) {
  const [result, setResult] = useState<PreEvalGateResult | null>(null)
  const [dismissedKey, setDismissedKey] = useState<string | null>(null)
  const [applied, setApplied] = useState(false)

  const queryKey = useMemo(() => {
    const ids = [...new Set(targetIds.map(t => t.trim().toUpperCase()).filter(Boolean))].sort().join(',')
    const text = queryText.trim().slice(0, 120)
    return `${ids}::${text}`
  }, [targetIds, queryText])

  useEffect(() => {
    setApplied(false)
    const cleanIds = [...new Set(targetIds.map(t => t.trim().toUpperCase()).filter(Boolean))]
    const cleanText = queryText.trim()

    if (cleanIds.length === 0 && cleanText.length < 3) {
      setResult(null)
      return
    }

    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch('/api/eval/pre-eval-gate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ targetIds: cleanIds, queryText: cleanText }),
          signal: controller.signal,
        })
        const json = await res.json()
        if (res.ok && json?.ok) {
          setResult(json as PreEvalGateResult)
        }
      } catch {
        // 静默降级，不阻断正常评估提交
      }
    }, 350)

    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [targetIds, queryText])

  if (!result || result.matches.length === 0 || dismissedKey === queryKey) {
    return null
  }

  const isHighRisk = result.highestRisk === 'high'

  return (
    <div
      className={cn(
        'mx-4 mb-3 rounded-lg border px-3.5 py-3 sm:mx-5',
        isHighRisk
          ? 'border-amber-500/35 bg-amber-500/[0.07] dark:border-amber-400/30 dark:bg-amber-500/[0.1]'
          : 'border-[#3b5bdb]/25 bg-[#3b5bdb]/[0.05] dark:border-[#5c7cfa]/30 dark:bg-[#5c7cfa]/[0.09]',
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-2">
          {isHighRisk ? (
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
          ) : (
            <Sparkles className="mt-0.5 size-4 shrink-0 text-[#3b5bdb] dark:text-[#91a7ff]" />
          )}
          <div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[12px] font-semibold text-foreground">
                {isHighRisk ? '本中心历史踩坑前置预警' : '命中本中心历史实测先验'}
              </span>
              {result.inferredFamilyLabel && (
                <span className="rounded bg-black/[0.05] px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground dark:bg-white/[0.08]">
                  {result.inferredFamilyLabel}
                </span>
              )}
              <span className="font-mono text-[10.5px] text-muted-foreground">
                Top {result.matches.length} 相似靶点
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              启动评估前已自动比对本中心知识库与项目实测记录，可一键带入已验证条件与避坑约束
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {result.suggestedConstraintText && (
            <button
              type="button"
              onClick={() => {
                onApplyConstraint(result.suggestedConstraintText!)
                setApplied(true)
              }}
              className={cn(
                'inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-[11px] font-medium transition',
                applied
                  ? 'bg-emerald-600 text-white'
                  : 'bg-[#18181b] text-white hover:bg-[#27272a] dark:bg-[#4c6ef5] dark:hover:bg-[#5c7cfa]',
              )}
            >
              {applied ? <Check className="size-3" /> : <Sparkles className="size-3" />}
              {applied ? '已带入评估目标' : '一键带入优选条件'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setDismissedKey(queryKey)}
            title="忽略本次提示"
            className="rounded-md p-1 text-muted-foreground transition hover:bg-black/[0.06] hover:text-foreground dark:hover:bg-white/[0.1]"
          >
            <X className="size-3.5" />
          </button>
        </div>
      </div>

      <div className="mt-2.5 space-y-1.5">
        {result.matches.map(m => (
          <div
            key={m.targetId}
            className="rounded-md bg-white/85 px-2.5 py-2 text-[11px] ring-1 ring-black/[0.05] dark:bg-[#151821]/85 dark:ring-white/[0.07]"
          >
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-mono font-semibold text-[#3b5bdb] dark:text-[#91a7ff]">
                  {m.targetId}
                </span>
                <span className="font-medium text-foreground">{m.proteinName}</span>
                <span
                  className={cn(
                    'rounded px-1.5 py-0.5 text-[10px]',
                    m.matchType === 'exact_uniprot'
                      ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : 'bg-slate-500/10 text-slate-600 dark:text-slate-300',
                  )}
                >
                  {m.matchType === 'exact_uniprot' ? '同靶点' : m.matchType === 'same_family' ? '同家族' : '关键词相似'}
                </span>
              </div>

              {m.relatedProjects.length > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  {m.relatedProjects.map(p => (
                    <a
                      key={p.projectId}
                      href={`/?projectId=${encodeURIComponent(p.projectId)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-0.5 rounded border border-border/75 bg-white px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground transition hover:border-[#3b5bdb]/50 hover:text-[#3b5bdb] dark:bg-[#0d0f15]"
                    >
                      {p.projectCode}
                      {p.resolutionA !== null ? ` · ${p.resolutionA}Å` : ''}
                      <ArrowUpRight className="size-2.5" />
                    </a>
                  ))}
                </div>
              )}
            </div>

            <p className="mt-1 leading-relaxed text-muted-foreground">{m.warningSummary}</p>

            {m.topFailures.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1">
                {m.topFailures.map(f => (
                  <span
                    key={f}
                    className="rounded bg-rose-500/10 px-1.5 py-0.5 text-[10px] text-rose-700 dark:text-rose-300"
                  >
                    避坑：{GATE_FAILURE_LABELS[f] ?? f}
                  </span>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
