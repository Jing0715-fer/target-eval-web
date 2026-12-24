'use client'

import { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  BookCheck,
  FileArchive,
  FileText,
  LoaderCircle,
  Sparkles,
  X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  evaluateProjectNextBestActions,
  type NextBestAction,
} from '@/lib/projects/next-best-action'
import type { ProjectDetail } from './types'

const DISMISS_STORAGE_KEY = 'te_nba_dismissed_v1'
const DISMISS_TTL_MS = 24 * 60 * 60 * 1000

function readActiveDismissedIds(): string[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(DISMISS_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as Record<string, number>
    const now = Date.now()
    return Object.entries(parsed)
      .filter(([, exp]) => typeof exp === 'number' && exp > now)
      .map(([id]) => id)
  } catch {
    return []
  }
}

function saveDismissedId(id: string): string[] {
  if (typeof window === 'undefined') return [id]
  try {
    const raw = window.localStorage.getItem(DISMISS_STORAGE_KEY)
    const parsed: Record<string, number> = raw ? (JSON.parse(raw) as Record<string, number>) : {}
    const now = Date.now()
    const cleaned: Record<string, number> = {}
    for (const [k, exp] of Object.entries(parsed)) {
      if (typeof exp === 'number' && exp > now) cleaned[k] = exp
    }
    cleaned[id] = now + DISMISS_TTL_MS
    window.localStorage.setItem(DISMISS_STORAGE_KEY, JSON.stringify(cleaned))
    return Object.keys(cleaned)
  } catch {
    return [id]
  }
}

const PRIORITY_STYLE: Record<
  NextBestAction['priority'],
  { wrap: string; badge: string; btn: string }
> = {
  critical: {
    wrap: 'border-rose-500/25 bg-rose-500/[0.06] dark:border-rose-500/30 dark:bg-rose-500/[0.09]',
    badge: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
    btn: 'bg-rose-600 text-white hover:bg-rose-700 dark:bg-rose-500 dark:hover:bg-rose-600',
  },
  growth: {
    wrap: 'border-emerald-500/25 bg-emerald-500/[0.06] dark:border-emerald-500/30 dark:bg-emerald-500/[0.09]',
    badge: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
    btn: 'bg-emerald-600 text-white hover:bg-emerald-700 dark:bg-emerald-500 dark:hover:bg-emerald-600',
  },
  ready: {
    wrap: 'border-[#3b5bdb]/25 bg-[#3b5bdb]/[0.05] dark:border-[#5c7cfa]/30 dark:bg-[#5c7cfa]/[0.1]',
    badge: 'bg-[#3b5bdb]/12 text-[#3b5bdb] dark:bg-[#5c7cfa]/20 dark:text-[#91a7ff]',
    btn: 'bg-[#18181b] text-white hover:bg-[#27272a] dark:bg-[#4c6ef5] dark:hover:bg-[#5c7cfa]',
  },
  routine: {
    wrap: 'border-slate-200/90 bg-slate-50/80 dark:border-white/[0.09] dark:bg-white/[0.035]',
    badge: 'bg-slate-200/80 text-slate-700 dark:bg-white/10 dark:text-slate-200',
    btn: 'bg-white text-foreground ring-1 ring-black/[0.09] hover:bg-slate-50 dark:bg-white/10 dark:ring-white/10 dark:hover:bg-white/15',
  },
}

/**
 * Phase 13C：项目详情页单行「静默副驾」下一步建议条
 * - 零新增重弹窗：一次点击直接路由至已有救场面板、一键交付包弹窗、A4 周报或知识库沉淀
 * - 无高价值建议时返回 null，保持界面零噪音
 */
export function SmartActionRibbon({
  detail,
  onOpenTroubleshoot,
  onOpenDeliveryBundle,
  onOpenWeeklyReport,
  onDetailUpdated,
  onNotice,
}: {
  detail: ProjectDetail
  onOpenTroubleshoot: () => void
  onOpenDeliveryBundle: () => void
  onOpenWeeklyReport: () => void
  onDetailUpdated: (proj: ProjectDetail, msg?: string) => void
  onNotice: (msg: string) => void
}) {
  const [dismissedIds, setDismissedIds] = useState<string[]>([])
  const [capturingRetro, setCapturingRetro] = useState(false)

  useEffect(() => {
    setDismissedIds(readActiveDismissedIds())
  }, [detail.id])

  const evaluation = useMemo(
    () => evaluateProjectNextBestActions(detail, { dismissedIds }),
    [detail, dismissedIds],
  )

  const action = evaluation.primary
  if (!action) return null

  const style = PRIORITY_STYLE[action.priority]

  async function handleExecute(target: NextBestAction) {
    if (target.kind === 'lims_rescue_needed') {
      onOpenTroubleshoot()
      return
    }
    if (target.kind === 'delivery_bundle_ready') {
      onOpenDeliveryBundle()
      return
    }
    if (target.kind === 'weekly_report_reminder') {
      onOpenWeeklyReport()
      return
    }
    if (target.kind === 'rescue_succeeded_retrospective') {
      if (capturingRetro) return
      setCapturingRetro(true)
      try {
        const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}/rescue-retrospective`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ milestoneId: target.meta?.milestoneId }),
        })
        const data = (await res.json().catch(() => null)) as {
          ok?: boolean
          error?: string
          clientNotice?: string
          project?: ProjectDetail
        } | null
        if (!res.ok || !data?.ok || !data.project) {
          onNotice(data?.error || '沉淀救场复盘失败')
          return
        }
        if (data.clientNotice) {
          await navigator.clipboard.writeText(data.clientNotice).catch(() => undefined)
        }
        onDetailUpdated(
          data.project,
          '救场经验已沉淀至知识库，客户进展恢复短讯已复制到剪贴板',
        )
      } catch {
        onNotice('网络请求失败，未能沉淀救场复盘')
      } finally {
        setCapturingRetro(false)
      }
    }
  }

  function handleDismiss(id: string) {
    setDismissedIds(saveDismissedId(id))
  }

  const Icon =
    action.kind === 'lims_rescue_needed'
      ? AlertTriangle
      : action.kind === 'rescue_succeeded_retrospective'
        ? BookCheck
        : action.kind === 'delivery_bundle_ready'
          ? FileArchive
          : action.kind === 'weekly_report_reminder'
            ? FileText
            : Sparkles

  return (
    <div
      className={cn(
        'flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-[11.5px] transition',
        style.wrap,
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <span
          className={cn(
            'inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold',
            style.badge,
          )}
        >
          <Icon className="size-3" />
          {action.badge}
        </span>
        <span className="truncate font-medium text-foreground" title={action.detail}>
          {action.title}
        </span>
        <span className="hidden truncate text-[11px] text-muted-foreground xl:inline" title={action.detail}>
          — {action.detail}
        </span>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          disabled={capturingRetro}
          onClick={() => void handleExecute(action)}
          className={cn(
            'inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-[11px] font-medium transition disabled:opacity-60',
            style.btn,
          )}
        >
          {capturingRetro ? (
            <LoaderCircle className="size-3 animate-spin" />
          ) : (
            <ArrowRight className="size-3" />
          )}
          {capturingRetro ? '沉淀中…' : action.ctaLabel}
        </button>
        <button
          type="button"
          title="24 小时内不再提醒此项"
          onClick={() => handleDismiss(action.id)}
          className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition hover:bg-black/[0.06] hover:text-foreground dark:hover:bg-white/10"
        >
          <X className="size-3.5" />
        </button>
      </div>
    </div>
  )
}
