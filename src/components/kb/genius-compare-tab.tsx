'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
  FlaskConical,
  LoaderCircle,
  MessageSquare,
  RefreshCw,
  Search,
  Sparkles,
  Tag,
} from 'lucide-react'
import type { GeniusCompareResponse, GeniusPrepComparisonRow } from '@/lib/kb/genius-compare'
import { cn } from '@/lib/utils'

interface SearchHit {
  id: string
  targetId: string | null
  sourceType: string
  citationAnchor: string
  title: string
  content: string
  score?: number
}

export function GeniusCompareTab({
  onAskCompare,
}: {
  onAskCompare: (targetId: string | null, presetHint?: string) => void
}) {
  const [data, setData] = useState<GeniusCompareResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [q, setQ] = useState('')
  const [family, setFamily] = useState('')
  const [host, setHost] = useState('')
  const [detergent, setDetergent] = useState('')

  // sourceType = genius_report 专属全文检索
  const [searchMode, setSearchMode] = useState<'genius_only' | 'all_kb'>('genius_only')
  const [searchQuery, setSearchQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [searchHits, setSearchHits] = useState<SearchHit[] | null>(null)
  const [searchEngineMode, setSearchEngineMode] = useState<string>('')

  const loadComparison = useCallback(async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (q.trim()) params.set('q', q.trim())
      if (family) params.set('family', family)
      if (host) params.set('host', host)
      if (detergent) params.set('detergent', detergent)
      const res = await fetch(`/api/kb/genius-compare?${params.toString()}`)
        .then(r => r.json())
        .catch(() => null)
      if (res?.ok) {
        setData({
          totalChunks: res.totalChunks ?? 0,
          items: res.items ?? [],
          facets: res.facets ?? { families: [], hosts: [], detergents: [], targets: [] },
        })
      }
    } finally {
      setLoading(false)
    }
  }, [q, family, host, detergent])

  useEffect(() => {
    void loadComparison()
  }, [loadComparison])

  async function handleChunkSearch(e: React.FormEvent) {
    e.preventDefault()
    if (!searchQuery.trim() || searching) return
    setSearching(true)
    try {
      const res = await fetch('/api/kb/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: searchQuery.trim(),
          sourceTypes: searchMode === 'genius_only' ? ['genius_report', 'project_retrospective'] : undefined,
          limit: 10,
        }),
      }).then(r => r.json())
      if (res?.ok) {
        setSearchHits(res.items ?? [])
        setSearchEngineMode(res.mode || '')
      }
    } finally {
      setSearching(false)
    }
  }

  return (
    <section className="space-y-5">
      {/* 1. sourceType = genius_report 专属混合检索条 */}
      <div className="rounded-xl border-0 bg-white p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04),0_2px_6px_-1px_rgba(16,24,40,0.03),0_0_0_1px_rgba(16,24,40,0.065)] dark:bg-[#151821] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.065),0_1px_3px_rgba(0,0,0,0.55),0_0_0_1px_rgba(255,255,255,0.075)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="size-4 text-[#3b5bdb] dark:text-[#748ffc]" />
            <h3 className="text-sm font-semibold">跨项目 Genius 实测与复盘检索</h3>
            <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10.5px] font-medium text-emerald-700 dark:text-emerald-300">
              sourceType = genius_report
            </span>
          </div>
          <div className="inline-flex gap-0.5 rounded-lg bg-[#f2f3f6] p-0.5 text-[11px] ring-1 ring-black/[0.05] dark:bg-[#0d0f15] dark:ring-white/[0.06]">
            <button
              type="button"
              onClick={() => setSearchMode('genius_only')}
              className={cn(
                'rounded-md px-2.5 py-1 font-medium transition',
                searchMode === 'genius_only'
                  ? 'bg-white font-semibold text-foreground shadow-[0_1px_2px_rgba(16,24,40,0.08),0_0_0_1px_rgba(16,24,40,0.06)] dark:bg-[#1a1e29] dark:text-[#f4f5f7] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_1px_2px_rgba(0,0,0,0.4)]'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              仅 Genius 实测 / 复盘
            </button>
            <button
              type="button"
              onClick={() => setSearchMode('all_kb')}
              className={cn(
                'rounded-md px-2.5 py-1 font-medium transition',
                searchMode === 'all_kb'
                  ? 'bg-white font-semibold text-foreground shadow-[0_1px_2px_rgba(16,24,40,0.08),0_0_0_1px_rgba(16,24,40,0.06)] dark:bg-[#1a1e29] dark:text-[#f4f5f7] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_1px_2px_rgba(0,0,0,0.4)]'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              全库混合检索（含 PDB/PMC）
            </button>
          </div>
        </div>

        <form onSubmit={handleChunkSearch} className="mt-3 flex flex-wrap items-center gap-2">
          <div className="relative min-w-[240px] flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="检索历史去垢剂（LMNG/GDN/DDM）、载网（Quantifoil/UltrAuFoil）、Blot 参数或分辨率…"
              className="h-8 w-full rounded-lg border border-border bg-background pr-3 pl-8 text-xs outline-none focus:ring-2 focus:ring-ring/30"
            />
          </div>
          <button
            type="submit"
            disabled={searching || !searchQuery.trim()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#18181b] px-3 text-xs font-medium text-white shadow-[0_1px_2px_rgba(0,0,0,0.18),inset_0_1px_0_rgba(255,255,255,0.12)] hover:bg-[#27272a] disabled:opacity-40 dark:bg-[#4c6ef5] dark:hover:bg-[#5c7cfa] dark:shadow-[0_1px_2px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.18)]"
          >
            {searching ? <LoaderCircle className="size-3.5 animate-spin" /> : <Search className="size-3.5" />}
            检索切块
          </button>
          <button
            type="button"
            onClick={() => onAskCompare(null)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#3b5bdb]/25 bg-[#3b5bdb]/[0.06] px-3 text-xs font-medium text-[#3b5bdb] transition hover:bg-[#3b5bdb]/12 dark:border-[#5c7cfa]/30 dark:bg-[#5c7cfa]/12 dark:text-[#91a7ff] dark:hover:bg-[#5c7cfa]/20"
          >
            <MessageSquare className="size-3.5" />
            AI 对比内部实测与外部 PDB
          </button>
        </form>

        {searchHits !== null && (
          <div className="mt-3 space-y-2 border-t border-border/70 pt-3">
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span>
                命中 {searchHits.length} 条切块
                {searchEngineMode ? `（检索模式：${searchEngineMode}）` : ''}
              </span>
              <button
                type="button"
                onClick={() => setSearchHits(null)}
                className="text-primary hover:underline"
              >
                收起结果
              </button>
            </div>
            {searchHits.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                暂无匹配切块。请先在项目管理页点击「报告入库 KB」将 Genius 交付报告与附件索引至知识库。
              </p>
            ) : (
              <div className="grid gap-2 md:grid-cols-2">
                {searchHits.map(hit => (
                  <div key={hit.id} className="rounded-lg border border-border/80 bg-muted/20 p-2.5 text-xs">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-primary">
                        {hit.citationAnchor}
                      </span>
                      <span className="rounded border border-border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                        {hit.sourceType}
                      </span>
                      {hit.targetId && (
                        <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] text-emerald-700 dark:text-emerald-300">
                          {hit.targetId}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 font-medium text-foreground">{hit.title}</div>
                    <p className="mt-1 line-clamp-3 whitespace-pre-wrap text-[11px] leading-relaxed text-muted-foreground">
                      {hit.content}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 2. 历史制样条件横向对比表 */}
      <div className="space-y-3 rounded-xl border-0 bg-white p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04),0_2px_6px_-1px_rgba(16,24,40,0.03),0_0_0_1px_rgba(16,24,40,0.065)] dark:bg-[#151821] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.065),0_1px_3px_rgba(0,0,0,0.55),0_0_0_1px_rgba(255,255,255,0.075)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <FlaskConical className="size-4 text-[#3b5bdb] dark:text-[#748ffc]" />
              <h3 className="text-sm font-semibold">历史制样条件横向对比表（跨项目 Genius 实测）</h3>
              <span className="rounded-full bg-muted px-2 py-0.5 font-mono text-[10.5px] text-muted-foreground">
                {data?.items.length ?? 0} / {data?.totalChunks ?? 0} 条记录
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              按靶点与蛋白家族横向对比去垢剂、载网、Blot 参数、表达宿主与实测分辨率（Å），优先按最优分辨率排序。
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadComparison()}
            disabled={loading}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-border px-2.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
          >
            <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
            刷新对比表
          </button>
        </div>

        {/* 多维筛选条 */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] max-w-xs flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              value={q}
              onChange={e => setQ(e.target.value)}
              placeholder="按项目、靶点、缓冲液或载网过滤…"
              className="h-8 w-full rounded-lg border border-border bg-background pr-3 pl-8 text-xs outline-none focus:ring-2 focus:ring-ring/30"
            />
          </div>
          <select
            value={family}
            onChange={e => setFamily(e.target.value)}
            className="h-8 rounded-lg border border-border bg-background px-2.5 text-xs outline-none"
          >
            <option value="">全部蛋白家族</option>
            {(data?.facets.families ?? []).map(f => (
              <option key={f} value={f}>{f}</option>
            ))}
          </select>
          <select
            value={host}
            onChange={e => setHost(e.target.value)}
            className="h-8 rounded-lg border border-border bg-background px-2.5 text-xs outline-none"
          >
            <option value="">全部表达宿主</option>
            {(data?.facets.hosts ?? []).map(h => (
              <option key={h} value={h}>{h}</option>
            ))}
          </select>
          <select
            value={detergent}
            onChange={e => setDetergent(e.target.value)}
            className="h-8 rounded-lg border border-border bg-background px-2.5 text-xs outline-none"
          >
            <option value="">全部去垢剂</option>
            {(data?.facets.detergents ?? []).map(d => (
              <option key={d} value={d}>{d}</option>
            ))}
          </select>
          {(q || family || host || detergent) && (
            <button
              type="button"
              onClick={() => { setQ(''); setFamily(''); setHost(''); setDetergent('') }}
              className="h-8 rounded-lg border border-border px-2.5 text-xs text-muted-foreground hover:bg-accent"
            >
              重置筛选
            </button>
          )}
        </div>

        {/* 蛋白家族快捷胶囊 */}
        {(data?.facets.families.length ?? 0) > 1 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <Tag className="size-3 text-muted-foreground" />
            {(data?.facets.families ?? []).map(f => (
              <button
                key={f}
                type="button"
                onClick={() => setFamily(prev => (prev === f ? '' : f))}
                className={cn(
                  'rounded-full border px-2 py-0.5 text-[10.5px] transition',
                  family === f
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border bg-muted/30 text-muted-foreground hover:text-foreground',
                )}
              >
                {f}
              </button>
            ))}
          </div>
        )}

        {/* 横向对比主表 */}
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-xs text-muted-foreground">
            <LoaderCircle className="size-4 animate-spin text-primary" />
            正在汇总跨项目 Genius 制样条件…
          </div>
        ) : !data || data.items.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border bg-muted/15 py-12 text-center text-xs text-muted-foreground">
            当前暂无已入库的 Genius 制样/电镜报告（sourceType = genius_report）。
            <br />
            可在「项目管理」页面同步 Genius LIMS 或点击「报告入库 KB」自动写入后，在此横向对比。
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border bg-muted/40 text-[11px] text-muted-foreground">
                <tr>
                  <th className="px-3 py-2">项目 / Genius 编号</th>
                  <th className="px-3 py-2">靶点与蛋白家族</th>
                  <th className="px-3 py-2">表达宿主</th>
                  <th className="px-3 py-2">去垢剂 / 缓冲体系</th>
                  <th className="px-3 py-2">载网类型</th>
                  <th className="px-3 py-2">Blot 参数</th>
                  <th className="px-3 py-2">实测分辨率</th>
                  <th className="px-3 py-2 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {data.items.map((row: GeniusPrepComparisonRow) => (
                  <tr key={row.id} className="hover:bg-muted/20">
                    <td className="px-3 py-2 align-top">
                      <Link
                        href={`/projects?id=${encodeURIComponent(row.projectId)}`}
                        className="font-mono text-[11px] font-semibold text-primary hover:underline"
                      >
                        {row.projectCode}
                      </Link>
                      {row.geniusCode && (
                        <span className="ml-1.5 rounded bg-emerald-500/10 px-1 py-0.5 font-mono text-[10px] text-emerald-700 dark:text-emerald-300">
                          {row.geniusCode}
                        </span>
                      )}
                      <div className="mt-0.5 max-w-[180px] truncate text-[11px] text-muted-foreground" title={row.title}>
                        {row.projectName}
                      </div>
                    </td>
                    <td className="px-3 py-2 align-top">
                      <div className="flex flex-wrap items-center gap-1">
                        {row.targetId && (
                          <span className="rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-primary">
                            {row.targetId}
                          </span>
                        )}
                        <span className="rounded border border-border bg-muted/40 px-1.5 py-0.5 text-[10px] text-muted-foreground">
                          {row.proteinFamily}
                        </span>
                      </div>
                      {row.proteinName && (
                        <div className="mt-0.5 max-w-[170px] truncate text-[10.5px] text-muted-foreground" title={row.proteinName}>
                          {row.proteinName}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2 align-top">
                      {row.hosts.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {row.hosts.map(h => (
                            <span key={h} className="rounded bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[10.5px] text-cyan-700 dark:text-cyan-300">
                              {h}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-muted-foreground/60">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2 align-top">
                      <div className="flex flex-wrap gap-1">
                        {row.detergents.map(d => (
                          <span key={d} className="rounded bg-violet-500/10 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-violet-700 dark:text-violet-300">
                            {d}
                          </span>
                        ))}
                      </div>
                      {row.buffers.length > 0 && (
                        <div className="mt-0.5 max-w-[190px] truncate text-[10.5px] text-muted-foreground" title={row.buffers.join(' ; ')}>
                          {row.buffers[0]}
                        </div>
                      )}
                      {row.detergents.length === 0 && row.buffers.length === 0 && (
                        <span className="text-muted-foreground/60">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2 align-top">
                      {row.grids.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {row.grids.map(g => (
                            <span key={g} className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px]">
                              {g}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-muted-foreground/60">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2 align-top font-mono text-[10.5px] text-muted-foreground">
                      {row.blotSummary || '—'}
                    </td>
                    <td className="px-3 py-2 align-top font-mono">
                      {row.bestResolutionA !== null ? (
                        <span
                          className={cn(
                            'rounded px-1.5 py-0.5 text-[11px] font-semibold',
                            row.bestResolutionA <= 3.2
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : row.bestResolutionA <= 4.0
                                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                : 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
                          )}
                        >
                          {row.bestResolutionA} Å
                        </span>
                      ) : (
                        <span className="text-muted-foreground/60">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2 align-top text-right">
                      <button
                        type="button"
                        onClick={() => onAskCompare(row.targetId)}
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-primary/30 bg-primary/5 px-2 text-[11px] font-medium text-primary hover:bg-primary/15"
                      >
                        <MessageSquare className="size-3" />
                        对照 PDB
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  )
}
