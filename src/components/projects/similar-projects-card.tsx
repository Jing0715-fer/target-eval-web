'use client'

import { useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, History, Sparkles } from 'lucide-react'

interface SimilarItem {
  id: string
  code: string
  name: string
  stage: string
  stageLabel: string
  similarityScore: number
  matchReasons: string[]
  winningConditions: string[]
  pitfalls: string[]
}

export function SimilarProjectsCard({
  projectId,
  onSelectProject,
}: {
  projectId: string
  onSelectProject: (id: string) => void
}) {
  const [items, setItems] = useState<SimilarItem[]>([])
  const [loading, setLoading] = useState(false)
  const [expanded, setExpanded] = useState(true)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    fetch(`/api/projects/${encodeURIComponent(projectId)}/similar`)
      .then(r => r.json())
      .then(data => {
        if (!cancelled && data?.ok && Array.isArray(data.items)) {
          setItems(data.items)
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => { cancelled = true }
  }, [projectId])

  if (loading || items.length === 0) return null

  return (
    <div className="rounded-xl border border-amber-500/30 bg-amber-500/[0.04] px-3.5 py-2.5">
      <button
        type="button"
        onClick={() => setExpanded(v => !v)}
        className="flex w-full items-center gap-2 text-left"
      >
        <History className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
        <span className="text-xs font-semibold text-foreground">
          跨项目经验复用 · 找到 {items.length} 个历史相似先例与避坑记录
        </span>
        <span className="ml-auto text-muted-foreground">
          {expanded ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        </span>
      </button>

      {expanded && (
        <div className="mt-2.5 grid grid-cols-1 gap-2 md:grid-cols-2">
          {items.map(it => (
            <div
              key={it.id}
              className="flex flex-col gap-1.5 rounded-lg border border-border/80 bg-background/90 p-2.5 text-[11.5px]"
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onSelectProject(it.id)}
                  className="font-mono text-[10.5px] font-semibold text-primary hover:underline"
                >
                  {it.code}
                </button>
                <span className="truncate font-medium text-foreground">{it.name}</span>
                <span className="ml-auto rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                  {it.stageLabel}
                </span>
              </div>

              <div className="flex flex-wrap gap-1">
                {it.matchReasons.map(r => (
                  <span key={r} className="inline-flex items-center gap-0.5 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary">
                    <Sparkles className="size-2.5" />
                    {r}
                  </span>
                ))}
              </div>

              {it.winningConditions.length > 0 && (
                <div className="space-y-0.5 text-[11px] text-emerald-700 dark:text-emerald-300">
                  {it.winningConditions.slice(0, 2).map((w, i) => (
                    <div key={i} className="flex items-start gap-1">
                      <CheckCircle2 className="mt-0.5 size-3 shrink-0" />
                      <span className="line-clamp-2">{w}</span>
                    </div>
                  ))}
                </div>
              )}

              {it.pitfalls.length > 0 && (
                <div className="space-y-0.5 text-[11px] text-amber-700 dark:text-amber-300">
                  {it.pitfalls.slice(0, 2).map((pf, i) => (
                    <div key={i} className="flex items-start gap-1">
                      <AlertTriangle className="mt-0.5 size-3 shrink-0" />
                      <span className="line-clamp-2">{pf}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
