'use client'

import { useState } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { OUTCOME_VERDICTS } from '@/lib/projects/target-outcome-schema'
import { OUTCOME_VERDICT_LABELS } from './wetlab-outcome-form'

export interface OutcomeListItem {
  kbChunkId: string
  targetId: string | null
  title: string
  markdown?: string
  meta?: Record<string, unknown>
  updatedAt: string
}

export function WetlabOutcomeList({
  outcomes,
  revokingId,
  onRevoke,
}: {
  outcomes: OutcomeListItem[]
  revokingId: string | null
  onRevoke: (kbChunkId: string) => void
}) {
  const [historyOpen, setHistoryOpen] = useState(false)
  const [expandedChunkId, setExpandedChunkId] = useState<string | null>(null)
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null)

  if (outcomes.length === 0) return null

  return (
    <div className="mt-3 border-t border-border/60 pt-2.5">
      <button
        type="button"
        onClick={() => setHistoryOpen(v => !v)}
        className="flex w-full items-center justify-between rounded-md px-1.5 py-1 text-left text-[11.5px] font-medium text-muted-foreground transition hover:bg-[#f2f3f6]/70 hover:text-foreground dark:hover:bg-[#0d0f15]"
      >
        <span>最近回流记录（KbChunk）· 共 {outcomes.length} 条</span>
        {historyOpen ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
      </button>

      {historyOpen && (
        <div className="mt-2 space-y-1.5">
          {outcomes.map(item => {
            const isExpanded = expandedChunkId === item.kbChunkId
            const sourceSystem =
              typeof item.meta?.sourceSystem === 'string' && item.meta.sourceSystem
                ? item.meta.sourceSystem
                : null
            const resA =
              typeof item.meta?.finalResolutionA === 'number'
                ? item.meta.finalResolutionA
                : null
            const verdictKey =
              typeof item.meta?.verdict === 'string' ? item.meta.verdict : null
            const verdictStyle =
              verdictKey === 'success'
                ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : verdictKey === 'partial'
                  ? 'bg-amber-500/10 text-amber-700 dark:text-amber-300'
                  : verdictKey === 'blocked' || verdictKey === 'failed'
                    ? 'bg-rose-500/10 text-rose-700 dark:text-rose-300'
                    : 'bg-[#f2f3f6] text-muted-foreground dark:bg-[#0d0f15]'
            const shortDate = item.updatedAt ? item.updatedAt.slice(0, 10) : ''
            const isRevoked = item.meta?.revoked === true
            const isConfirming = confirmRevokeId === item.kbChunkId
            const isRevoking = revokingId === item.kbChunkId

            return (
              <div
                key={item.kbChunkId}
                className={`rounded-lg border border-border/65 bg-[#fafafb] dark:bg-[#0d0f15] ${isRevoked ? 'opacity-60' : ''}`}
              >
                <button
                  type="button"
                  onClick={() => setExpandedChunkId(prev => (prev === item.kbChunkId ? null : item.kbChunkId))}
                  className="flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2 text-left transition hover:bg-[#f2f3f6]/60 dark:hover:bg-[#151821]"
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    {item.targetId && (
                      <span className="rounded bg-[#3b5bdb]/[0.08] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#3b5bdb] dark:bg-[#5c7cfa]/15 dark:text-[#91a7ff]">
                        {item.targetId}
                      </span>
                    )}
                    {sourceSystem && (
                      <span className="rounded bg-slate-500/10 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:text-slate-300">
                        {sourceSystem}
                      </span>
                    )}
                    {isRevoked && (
                      <span className="rounded bg-slate-500/15 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:text-slate-300">
                        已撤销
                      </span>
                    )}
                    <span className={`truncate text-[11.5px] font-medium text-foreground ${isRevoked ? 'line-through' : ''}`}>
                      {item.title}
                    </span>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {resA !== null && (
                      <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[10px] text-foreground/85 ring-1 ring-black/[0.06] dark:bg-[#151821] dark:ring-white/[0.08]">
                        {resA} Å
                      </span>
                    )}
                    {verdictKey && (
                      <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${verdictStyle}`}>
                        {OUTCOME_VERDICT_LABELS[verdictKey as (typeof OUTCOME_VERDICTS)[number]] ?? verdictKey}
                      </span>
                    )}
                    {shortDate && (
                      <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
                        {shortDate}
                      </span>
                    )}
                    {isExpanded ? <ChevronUp className="size-3 text-muted-foreground" /> : <ChevronDown className="size-3 text-muted-foreground" />}
                  </div>
                </button>

                {isExpanded && item.markdown && (
                  <div className="border-t border-border/55 bg-white px-3 py-2.5 dark:bg-[#151821]">
                    <pre className="whitespace-pre-wrap break-words font-sans text-[11px] leading-relaxed text-foreground/85">
                      {item.markdown}
                    </pre>
                    {!isRevoked && (
                      <div className="mt-2.5 flex items-center justify-end gap-2 border-t border-border/50 pt-2">
                        {isConfirming ? (
                          <>
                            <span className="text-[10.5px] text-rose-600 dark:text-rose-400">
                              撤销后将从零态重算靶点经验权重，确认？
                            </span>
                            <button
                              type="button"
                              disabled={isRevoking}
                              onClick={() => setConfirmRevokeId(null)}
                              className="rounded px-2 py-0.5 text-[10.5px] text-muted-foreground hover:bg-muted/60"
                            >
                              取消
                            </button>
                            <button
                              type="button"
                              disabled={isRevoking}
                              onClick={() => {
                                setConfirmRevokeId(null)
                                onRevoke(item.kbChunkId)
                              }}
                              className="rounded bg-rose-600 px-2.5 py-0.5 text-[10.5px] font-medium text-white hover:bg-rose-700 disabled:opacity-50"
                            >
                              {isRevoking ? '重算中...' : '确认撤销并重算'}
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmRevokeId(item.kbChunkId)}
                            className="rounded border border-rose-500/25 px-2 py-0.5 text-[10.5px] font-medium text-rose-600 transition hover:bg-rose-500/10 dark:text-rose-400"
                          >
                            撤销并重算权重
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
