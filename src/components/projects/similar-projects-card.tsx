'use client'

import { useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, History, Sparkles } from 'lucide-react'
import { getSubpanelCache, setSubpanelCache } from './detail-subpanel-cache'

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
    const cacheKey = `similar:${projectId}`
    const cached = getSubpanelCache<SimilarItem[]>(cacheKey, 90_000)
    if (cached) {
      setItems(cached.data)
      setLoading(false)
      if (cached.fresh) return
    } else {
      setLoading(true)
    }
    const ac = new AbortController()
    fetch(`/api/projects/${encodeURIComponent(projectId)}/similar`, { signal: ac.signal })
      .then(r => r.json())
      .then(data => {
        if (!ac.signal.aborted && data?.ok && Array.isArray(data.items)) {
          setSubpanelCache(cacheKey, data.items)
          setItems(data.items)
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (!ac.signal.aborted) setLoading(false)
      })
    return () => ac.abort()
  }, [projectId])

  if (loading || items.length === 0) return null

  return (
    <div className="rounded-xl border border-amber-200/80 bg-amber-50/45 px-3.5 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.02)] dark:border-amber-500/25 dark:bg-amber-500/[0.04]">
      <button
        type="button"
        onClick={() => setExpanded(v => !v)}
        className="flex w-full items-center gap-2 text-left"
      >
        <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-600 dark:bg-amber-500/20 dark:text-amber-300">
          <History className="size-3.5" />
        </span>
        <span className="text-xs font-semibold text-foreground">
          跨项目经验复用 · 找到 {items.length} 个历史相似先例与避坑记录
        </span>
        <span className="ml-auto inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition hover:bg-amber-500/10">
          {expanded ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        </span>
      </button>

      {expanded && (
        <div className="mt-3 grid grid-cols-1 gap-2.5 md:grid-cols-2">
          {items.map(it => (
            <div
              key={it.id}
              className="flex flex-col gap-2 rounded-xl border border-slate-200/80 bg-white p-3 text-[11.5px] shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition hover:border-indigo-300/60 dark:border-white/[0.08] dark:bg-white/[0.03] dark:hover:border-indigo-400/35"
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onSelectProject(it.id)}
                  className="rounded-full border border-indigo-200/80 bg-indigo-50 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-indigo-700 transition hover:bg-indigo-100/80 dark:border-indigo-400/30 dark:bg-indigo-500/15 dark:text-indigo-200"
                >
                  {it.code}
                </button>
                <span className="truncate font-medium text-foreground">{it.name}</span>
                <span className="ml-auto rounded-full border border-slate-200/80 bg-slate-50 px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:border-white/10 dark:bg-white/[0.05] dark:text-slate-300">
                  {it.stageLabel}
                </span>
              </div>

              <div className="flex flex-wrap gap-1">
                {it.matchReasons.map(r => (
                  <span
                    key={r}
                    className="inline-flex items-center gap-0.5 rounded-full bg-indigo-500/10 px-2 py-0.5 text-[10px] font-medium text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-200"
                  >
                    <Sparkles className="size-2.5" />
                    {r}
                  </span>
                ))}
              </div>

              {it.winningConditions.length > 0 && (
                <div className="space-y-1 rounded-lg border border-emerald-200/70 bg-emerald-50/50 px-2.5 py-1.5 text-[11px] text-emerald-700 dark:border-emerald-500/25 dark:bg-emerald-500/[0.06] dark:text-emerald-300">
                  {it.winningConditions.slice(0, 2).map((w, i) => (
                    <div key={i} className="flex items-start gap-1.5">
                      <CheckCircle2 className="mt-0.5 size-3 shrink-0" />
                      <span className="line-clamp-2">{w}</span>
                    </div>
                  ))}
                </div>
              )}

              {it.pitfalls.length > 0 && (
                <div className="space-y-1 rounded-lg border border-amber-200/70 bg-amber-50/60 px-2.5 py-1.5 text-[11px] text-amber-800 dark:border-amber-500/25 dark:bg-amber-500/[0.06] dark:text-amber-300">
                  {it.pitfalls.slice(0, 2).map((pf, i) => (
                    <div key={i} className="flex items-start gap-1.5">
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
