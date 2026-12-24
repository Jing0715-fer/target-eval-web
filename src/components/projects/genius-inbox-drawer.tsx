'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  Check,
  CheckCheck,
  CheckCircle2,
  Clock,
  FileText,
  LoaderCircle,
  RefreshCw,
  Settings2,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react'
import { STAGE_MAP } from '@/lib/projects/constants'
import { cn } from '@/lib/utils'
import { getLlmEngineOverride } from '@/components/eval/api'
import type {
  GeniusInboxAiItem,
  GeniusInboxDigest,
  GeniusInboxProject,
} from '@/lib/genius/inbox-shared'
import { STAGE_BADGE } from './types'

interface GeniusInboxDrawerProps {
  open: boolean
  onClose: () => void
  onOpenProject: (projectId: string, initialTab?: 'genius' | 'constructs' | 'milestones') => void
  onOpenSchedule: () => void
  onUnreadCleared: (projectIds: string[] | 'all') => void
  onAdvanceStage?: (projectId: string, nextStage: string) => Promise<void>
}

const SIGNAL_STYLES: Record<
  GeniusInboxAiItem['signal'],
  { box: string; icon: string; badge: string; label: string }
> = {
  attention: {
    box: 'border-rose-500/25 bg-rose-500/[0.05] text-rose-900 dark:text-rose-200',
    icon: 'text-rose-500',
    badge: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
    label: '需关注',
  },
  positive: {
    box: 'border-emerald-500/25 bg-emerald-500/[0.05] text-emerald-900 dark:text-emerald-200',
    icon: 'text-emerald-600 dark:text-emerald-400',
    badge: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
    label: '正向推进',
  },
  neutral: {
    box: 'border-indigo-500/20 bg-indigo-500/[0.04] text-foreground',
    icon: 'text-indigo-500',
    badge: 'bg-indigo-500/12 text-indigo-700 dark:text-indigo-300',
    label: '常规同步',
  },
}

export function GeniusInboxDrawer({
  open,
  onClose,
  onOpenProject,
  onOpenSchedule,
  onUnreadCleared,
  onAdvanceStage,
}: GeniusInboxDrawerProps) {
  const [projects, setProjects] = useState<GeniusInboxProject[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [filterMode, setFilterMode] = useState<'unread' | 'all'>('unread')
  const [markingId, setMarkingId] = useState<string | null>(null)
  const [markingAll, setMarkingAll] = useState(false)
  const [advancingId, setAdvancingId] = useState<string | null>(null)
  const [summarizing, setSummarizing] = useState(false)
  const [digest, setDigest] = useState<GeniusInboxDigest | null>(null)

  const loadInbox = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/genius/inbox?includeAll=1', { cache: 'no-store' })
      const data = await res.json()
      if (!data?.ok) {
        setError(data?.error || '读取 Genius 动态失败')
        return
      }
      const list = (data.projects ?? []) as GeniusInboxProject[]
      setProjects(list)
      // 若当前没有未读项，自动切到全部已绑定项目便于查阅
      if (list.every(p => p.unreadChanges === 0)) {
        setFilterMode('all')
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '网络异常')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!open) return
    void loadInbox()
  }, [open, loadInbox])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  const unreadProjects = useMemo(() => projects.filter(p => p.unreadChanges > 0), [projects])
  const totalUnread = useMemo(
    () => unreadProjects.reduce((sum, p) => sum + p.unreadChanges, 0),
    [unreadProjects],
  )
  const visibleProjects = filterMode === 'unread' ? unreadProjects : projects

  const aiByProject = useMemo(() => {
    const map = new Map<string, GeniusInboxAiItem>()
    for (const item of digest?.items ?? []) {
      map.set(item.projectId, item)
    }
    return map
  }, [digest])

  async function handleMarkRead(projectId: string) {
    if (markingId) return
    setMarkingId(projectId)
    try {
      const res = await fetch('/api/genius/inbox', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'mark_read', projectIds: [projectId] }),
      }).then(r => r.json())
      if (res?.ok) {
        setProjects(prev => prev.map(p => (p.id === projectId ? { ...p, unreadChanges: 0 } : p)))
        onUnreadCleared([projectId])
        // 同步静默该项目的 LIMS 增量风险告警，保持分析视图状态一致
        void fetch('/api/genius/alerts/ack', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ projectId, alertKeys: 'all' }),
        }).catch(() => undefined)
      }
    } finally {
      setMarkingId(null)
    }
  }

  async function handleMarkAllRead() {
    if (markingAll || totalUnread === 0) return
    setMarkingAll(true)
    try {
      const res = await fetch('/api/genius/inbox', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'mark_read', all: true }),
      }).then(r => r.json())
      if (res?.ok) {
        setProjects(prev => prev.map(p => ({ ...p, unreadChanges: 0 })))
        onUnreadCleared('all')
        setFilterMode('all')
      }
    } finally {
      setMarkingAll(false)
    }
  }

  async function handleSummarize() {
    if (summarizing) return
    const targetIds = (visibleProjects.length > 0 ? visibleProjects : projects).slice(0, 12).map(p => p.id)
    if (targetIds.length === 0) return
    setSummarizing(true)
    setError(null)
    try {
      const llm = getLlmEngineOverride()
      const res = await fetch('/api/genius/inbox', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'summarize',
          projectIds: targetIds,
          llm: llm
            ? {
                providerKey: llm.providerKey,
                baseUrl: llm.baseUrl,
                apiKey: llm.apiKey,
                model: llm.model,
              }
            : undefined,
        }),
      }).then(r => r.json())
      if (res?.ok && res.digest) {
        setDigest(res.digest as GeniusInboxDigest)
      } else {
        setError(res?.error || '生成变更摘要失败')
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '生成摘要请求失败')
    } finally {
      setSummarizing(false)
    }
  }

  async function handleAdvance(projectId: string, nextStage: string) {
    if (!onAdvanceStage || advancingId) return
    setAdvancingId(projectId)
    try {
      await onAdvanceStage(projectId, nextStage)
      setProjects(prev => prev.map(p => (p.id === projectId ? { ...p, stage: nextStage } : p)))
      setDigest(prev =>
        prev
          ? {
              ...prev,
              items: prev.items.map(i => (i.projectId === projectId ? { ...i, suggestStage: null } : i)),
            }
          : prev,
      )
    } finally {
      setAdvancingId(null)
    }
  }

  if (!open) return null

  return (
    <div className="fixed inset-0 z-50 flex justify-end print:hidden">
      <div
        className="fixed inset-0 bg-black/35 backdrop-blur-[2px] transition-opacity dark:bg-black/60"
        onClick={onClose}
      />

      <aside className="relative z-10 flex h-full w-full max-w-[560px] flex-col border-l border-black/[0.08] bg-[#fafafb] shadow-[0_24px_60px_rgba(16,24,40,0.18)] dark:border-white/[0.08] dark:bg-[#0e1015] dark:shadow-[0_24px_64px_rgba(0,0,0,0.75)]">
        {/* 抽屉头 */}
        <header className="shrink-0 border-b border-black/[0.06] bg-white/95 px-5 pt-4 pb-3.5 backdrop-blur-md dark:border-white/[0.07] dark:bg-[#12151d]/95">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-[#3b5bdb]/[0.09] text-[#3b5bdb] dark:bg-[#5c7cfa]/15 dark:text-[#748ffc]">
                <Bell className="size-4" />
              </span>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-[14.5px] font-semibold tracking-[-0.015em] text-[#111318] dark:text-[#f8f9fb]">
                    Genius 动态收件箱
                  </h2>
                  {totalUnread > 0 ? (
                    <span className="rounded-md bg-rose-500/[0.1] px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">
                      {totalUnread} 未读
                    </span>
                  ) : (
                    <span className="rounded-md bg-emerald-500/[0.1] px-1.5 py-0.5 text-[10.5px] font-medium text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                      已全部查阅
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-[11px] text-[#7b8394] dark:text-[#868e9c]">
                  聚合 Genius LIMS 同步变更，支持 AI 进展摘要、异常识别与一键已读
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="关闭动态收件箱"
              className="inline-flex size-8 items-center justify-center rounded-lg text-[#7b8394] transition hover:bg-[#f2f3f6] hover:text-[#111318] dark:text-[#868e9c] dark:hover:bg-white/[0.08] dark:hover:text-white"
            >
              <X className="size-4" />
            </button>
          </div>

          {/* 快捷操作栏 */}
          <div className="mt-3.5 flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={summarizing || loading || projects.length === 0}
              onClick={() => void handleSummarize()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#18181b] px-3 text-[12px] font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_1px_2px_rgba(16,24,40,0.18)] transition hover:bg-[#27272a] disabled:opacity-50 dark:bg-[#4c6ef5] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_1px_3px_rgba(0,0,0,0.5)] dark:hover:bg-[#3b5bdb]"
            >
              {summarizing ? <LoaderCircle className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
              {summarizing ? '正在生成 AI 摘要…' : digest ? '重新生成 AI 摘要' : 'AI 变更摘要'}
            </button>

            <button
              type="button"
              disabled={markingAll || totalUnread === 0}
              onClick={() => void handleMarkAllRead()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-white px-2.5 text-[12px] font-medium text-[#374151] ring-1 ring-black/[0.08] transition hover:bg-[#f6f7fa] hover:text-[#111318] disabled:opacity-45 dark:bg-white/[0.04] dark:text-[#d5dae3] dark:ring-white/[0.08] dark:hover:bg-white/[0.08] dark:hover:text-white"
            >
              {markingAll ? <LoaderCircle className="size-3.5 animate-spin" /> : <CheckCheck className="size-3.5 text-emerald-600 dark:text-emerald-400" />}
              全部标为已读
            </button>

            <button
              type="button"
              onClick={() => {
                onClose()
                onOpenSchedule()
              }}
              className="ml-auto inline-flex h-8 items-center gap-1 rounded-lg bg-white px-2.5 text-[12px] font-medium text-[#646b7a] ring-1 ring-black/[0.08] transition hover:bg-[#f6f7fa] hover:text-[#111318] dark:bg-white/[0.04] dark:text-[#98a0b0] dark:ring-white/[0.08] dark:hover:bg-white/[0.08] dark:hover:text-white"
              title="配置定时自动同步策略"
            >
              <Settings2 className="size-3.5" />
              同步策略
            </button>
          </div>

          {/* 过滤分段条 */}
          <div className="mt-3 flex items-center justify-between gap-2">
            <div className="inline-flex rounded-lg bg-[#f2f3f6] p-0.5 ring-1 ring-black/[0.05] dark:bg-[#0a0c10] dark:ring-white/[0.06]">
              <button
                type="button"
                onClick={() => setFilterMode('unread')}
                className={cn(
                  'rounded-md px-2.5 py-1 text-[11.5px] font-medium transition',
                  filterMode === 'unread'
                    ? 'bg-white font-semibold text-[#111318] shadow-[0_1px_2px_rgba(16,24,40,0.06)] dark:bg-[#1a1e29] dark:text-[#f8f9fb] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                    : 'text-[#646b7a] hover:text-[#111318] dark:text-[#868e9c] dark:hover:text-[#e5e7eb]',
                )}
              >
                仅看未读 ({unreadProjects.length})
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('all')}
                className={cn(
                  'rounded-md px-2.5 py-1 text-[11.5px] font-medium transition',
                  filterMode === 'all'
                    ? 'bg-white font-semibold text-[#111318] shadow-[0_1px_2px_rgba(16,24,40,0.06)] dark:bg-[#1a1e29] dark:text-[#f8f9fb] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                    : 'text-[#646b7a] hover:text-[#111318] dark:text-[#868e9c] dark:hover:text-[#e5e7eb]',
                )}
              >
                全部绑定项目 ({projects.length})
              </button>
            </div>

            <button
              type="button"
              disabled={loading}
              onClick={() => void loadInbox()}
              className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-medium text-[#646b7a] transition hover:bg-[#f2f3f6] hover:text-[#111318] dark:text-[#868e9c] dark:hover:bg-white/[0.07] dark:hover:text-white"
            >
              <RefreshCw className={cn('size-3', loading && 'animate-spin')} />
              刷新
            </button>
          </div>
        </header>

        {/* 主体列表 */}
        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          {error && (
            <div className="flex items-center justify-between rounded-xl bg-rose-500/[0.08] px-3.5 py-2.5 text-xs text-rose-700 ring-1 ring-rose-500/20 dark:bg-rose-500/12 dark:text-rose-300 dark:ring-rose-400/25">
              <span>{error}</span>
              <button type="button" onClick={() => setError(null)} className="ml-2 opacity-75 hover:opacity-100">
                <X className="size-3.5" />
              </button>
            </div>
          )}

          {/* AI 变更总览卡片 */}
          {digest && (
            <div className="rounded-xl bg-white p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04),0_2px_6px_-1px_rgba(16,24,40,0.03),0_0_0_1px_rgba(59,91,219,0.2)] dark:bg-[#151821] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.065),0_1px_3px_rgba(0,0,0,0.55),0_0_0_1px_rgba(92,124,250,0.25)]">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#3b5bdb] dark:text-[#748ffc]">
                  <Sparkles className="size-3.5" />
                  <span>{digest.mode === 'llm' ? 'AI 变更总览' : '规则变更速览'}</span>
                </div>
                <span className="font-mono text-[10px] text-[#8b92a2] dark:text-[#767f8f]">
                  {new Date(digest.generatedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}
                </span>
              </div>
              <p className="mt-1.5 text-[12px] leading-relaxed text-[#374151] dark:text-[#d5dae3]">{digest.overview}</p>
            </div>
          )}

          {loading && projects.length === 0 ? (
            <div className="flex items-center justify-center gap-2 rounded-xl bg-white py-12 text-xs text-[#646b7a] shadow-[0_1px_2px_rgba(16,24,40,0.04),0_0_0_1px_rgba(16,24,40,0.06)] dark:bg-[#151821] dark:text-[#98a0b0] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_0_0_1px_rgba(255,255,255,0.07)]">
              <LoaderCircle className="size-4 animate-spin text-[#3b5bdb] dark:text-[#748ffc]" />
              正在加载 Genius 动态…
            </div>
          ) : visibleProjects.length === 0 ? (
            <div className="rounded-xl border border-dashed border-black/[0.12] bg-white/70 py-12 text-center dark:border-white/[0.1] dark:bg-[#151821]/60">
              <CheckCircle2 className="mx-auto size-7 text-emerald-600/80 dark:text-emerald-400/80" />
              <div className="mt-2 text-[12.5px] font-semibold text-[#111318] dark:text-[#f3f4f6]">
                {filterMode === 'unread' ? '所有 Genius 同步变更均已查阅' : '暂无已绑定 Genius 的项目'}
              </div>
              <p className="mt-1 text-[11px] text-[#7b8394] dark:text-[#868e9c]">
                {filterMode === 'unread' ? '可切换至「全部绑定项目」回顾近期实验动态' : '点击顶栏「同步 Genius」关联项目后将自动汇总动态'}
              </p>
            </div>
          ) : (
            visibleProjects.map(p => {
              const ai = aiByProject.get(p.id)
              const sig = ai ? SIGNAL_STYLES[ai.signal] : null
              const suggestedStageInfo = ai?.suggestStage ? STAGE_MAP[ai.suggestStage] : null

              return (
                <div
                  key={p.id}
                  className="rounded-xl bg-white p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04),0_2px_6px_-1px_rgba(16,24,40,0.03),0_0_0_1px_rgba(16,24,40,0.065)] dark:bg-[#151821] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.065),0_1px_3px_rgba(0,0,0,0.55),0_0_0_1px_rgba(255,255,255,0.075)]"
                >
                  {/* 项目头 */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-md bg-[#f2f3f6] px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-[#1f2430] ring-1 ring-black/[0.05] dark:bg-white/[0.06] dark:text-[#e5e7eb] dark:ring-white/[0.07]">
                          {p.geniusCode || p.code}
                        </span>
                        <span
                          className={cn(
                            'rounded-md border px-1.5 py-0.5 text-[10px] font-medium',
                            STAGE_BADGE[p.stage] ?? 'border-border',
                          )}
                        >
                          {STAGE_MAP[p.stage]?.short ?? STAGE_MAP[p.stage]?.label ?? p.stage}
                        </span>
                        {p.unreadChanges > 0 && (
                          <span className="inline-flex items-center rounded-md bg-rose-500/[0.1] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">
                            +{p.unreadChanges}
                          </span>
                        )}
                      </div>
                      <h3 className="mt-1.5 truncate text-[13.5px] font-semibold tracking-[-0.01em] text-[#111318] dark:text-[#f8f9fb]" title={p.name}>
                        {p.name}
                      </h3>
                    </div>

                    {p.unreadChanges > 0 && (
                      <button
                        type="button"
                        disabled={markingId === p.id}
                        onClick={() => void handleMarkRead(p.id)}
                        className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-[#f6f7fa] px-2 text-[11px] font-medium text-[#4b5563] ring-1 ring-black/[0.06] transition hover:bg-emerald-500/[0.1] hover:text-emerald-700 hover:ring-emerald-500/25 disabled:opacity-50 dark:bg-white/[0.04] dark:text-[#98a0b0] dark:ring-white/[0.07] dark:hover:bg-emerald-500/15 dark:hover:text-emerald-300"
                      >
                        {markingId === p.id ? <LoaderCircle className="size-3 animate-spin" /> : <Check className="size-3" />}
                        已读
                      </button>
                    )}
                  </div>

                  {/* AI 洞察卡片 */}
                  {ai && sig && (
                    <div className={cn('mt-3 rounded-lg border p-3 text-[11.5px]', sig.box)}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 font-semibold">
                          {ai.signal === 'attention' ? (
                            <AlertTriangle className={cn('size-3.5 shrink-0', sig.icon)} />
                          ) : ai.signal === 'positive' ? (
                            <CheckCircle2 className={cn('size-3.5 shrink-0', sig.icon)} />
                          ) : (
                            <Sparkles className={cn('size-3.5 shrink-0', sig.icon)} />
                          )}
                          <span>{sig.label}</span>
                        </span>
                        <div className="flex items-center gap-1.5">
                          {ai.signal === 'attention' && (
                            <button
                              type="button"
                              onClick={() => {
                                onOpenProject(p.id)
                                onClose()
                              }}
                              className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-0.5 text-[10.5px] font-semibold text-rose-700 ring-1 ring-rose-500/30 transition hover:bg-rose-50 dark:bg-white/[0.08] dark:text-rose-300 dark:ring-rose-400/35"
                            >
                              进入救场诊断
                              <ArrowRight className="size-3" />
                            </button>
                          )}
                          {suggestedStageInfo && onAdvanceStage && (
                            <button
                              type="button"
                              disabled={advancingId === p.id}
                              onClick={() => void handleAdvance(p.id, ai.suggestStage!)}
                              className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-0.5 text-[10.5px] font-semibold text-[#3b5bdb] ring-1 ring-[#3b5bdb]/25 transition hover:bg-[#eef2ff] dark:bg-white/[0.08] dark:text-[#91a7ff] dark:ring-[#5c7cfa]/30"
                            >
                              {advancingId === p.id ? (
                                <LoaderCircle className="size-3 animate-spin" />
                              ) : (
                                <ArrowRight className="size-3" />
                              )}
                              推进至「{suggestedStageInfo.short}」
                            </button>
                          )}
                        </div>
                      </div>
                      <p className="mt-1.5 leading-relaxed">{ai.headline}</p>
                      <p className="mt-1 text-[11px] opacity-85">建议：{ai.recommendedAction}</p>
                    </div>
                  )}

                  {/* 最新同步动态与报告 */}
                  <div className="mt-3 space-y-1.5">
                    {p.recentMilestones.slice(0, 3).map(m => (
                      <div
                        key={m.id}
                        className="flex items-start gap-2 rounded-lg bg-[#f8f9fb] px-2.5 py-1.5 text-[11px] ring-1 ring-black/[0.04] dark:bg-[#0d0f15] dark:ring-white/[0.05]"
                      >
                        <Clock className="mt-0.5 size-3 shrink-0 text-[#3b5bdb]/75 dark:text-[#748ffc]/80" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate font-medium text-[#1f2430] dark:text-[#e5e7eb]">{m.title}</span>
                            <span className="shrink-0 font-mono text-[10px] text-[#8b92a2] dark:text-[#6f7785]">
                              {(m.recordedAt || m.createdAt).slice(5, 10)}
                            </span>
                          </div>
                          {m.notes && (
                            <p className="mt-0.5 line-clamp-1 text-[10.5px] text-[#646b7a] dark:text-[#868e9c]">
                              {m.notes}
                            </p>
                          )}
                        </div>
                      </div>
                    ))}
                    {p.recentDeliverables.slice(0, 2).map(d => (
                      <div
                        key={d.id}
                        className="flex items-center justify-between gap-2 rounded-lg bg-teal-500/[0.05] px-2.5 py-1.5 text-[11px] ring-1 ring-teal-500/15 dark:bg-teal-500/[0.08] dark:ring-teal-400/20"
                      >
                        <span className="flex min-w-0 items-center gap-1.5 truncate text-teal-800 dark:text-teal-300">
                          <FileText className="size-3 shrink-0" />
                          <span className="truncate font-medium">{d.title}</span>
                        </span>
                        <span className="shrink-0 font-mono text-[10px] text-[#7b8394] dark:text-[#868e9c]">
                          {(d.deliveredAt || d.createdAt).slice(5, 10)}
                        </span>
                      </div>
                    ))}
                  </div>

                  {/* 底部操作条 */}
                  <div className="mt-3 flex items-center justify-between gap-2 border-t border-black/[0.05] pt-2.5 dark:border-white/[0.06]">
                    <span className="text-[10.5px] text-[#8b92a2] dark:text-[#767f8f]">
                      {p.geniusLastSyncedAt
                        ? `同步于 ${new Date(p.geniusLastSyncedAt).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}`
                        : '尚未记录同步时间'}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          onClose()
                          onOpenProject(p.id, 'constructs')
                        }}
                        className="inline-flex h-7 items-center gap-1 rounded-md bg-white px-2 text-[11px] font-medium text-[#4b5563] ring-1 ring-black/[0.08] transition hover:bg-[#f6f7fa] hover:text-[#111318] dark:bg-white/[0.04] dark:text-[#b4bcc9] dark:ring-white/[0.08] dark:hover:bg-white/[0.08] dark:hover:text-white"
                      >
                        <Wrench className="size-3" />
                        排障
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onClose()
                          onOpenProject(p.id, 'genius')
                        }}
                        className="inline-flex h-7 items-center gap-1 rounded-md bg-[#3b5bdb]/[0.09] px-2.5 text-[11px] font-semibold text-[#3b5bdb] transition hover:bg-[#3b5bdb]/[0.15] dark:bg-[#5c7cfa]/15 dark:text-[#91a7ff] dark:hover:bg-[#5c7cfa]/25"
                      >
                        查看详情
                        <ArrowRight className="size-3" />
                      </button>
                    </div>
                  </div>
                </div>
              )
            })
          )}
        </div>
      </aside>
    </div>
  )
}
