'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  History,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react'
import {
  AUDIT_ACTION_LABELS,
  type AuditActorType,
  type AuditLogEntry,
} from '@/lib/projects/audit-log-schema'
import { buildProjectAuthHeaders } from '@/lib/projects/role'
import { cn } from '@/lib/utils'

const ACTION_FILTERS: Array<{ key: string; label: string }> = [
  { key: 'all', label: '全部操作' },
  { key: 'outcome.ingest', label: '实测回流' },
  { key: 'outcome.revoke', label: '回流撤销' },
  { key: 'center_settings.update', label: '口径变更' },
  { key: 'project.share_update', label: '外链权限' },
  { key: 'backup.create', label: '热备份' },
  { key: 'rescue_playbook.apply', label: '救场落地' },
]

const ACTOR_TYPE_BADGE: Record<AuditActorType, { label: string; cls: string }> = {
  ui: {
    label: 'UI',
    cls: 'bg-sky-500/10 text-sky-700 dark:text-sky-300',
  },
  integration: {
    label: '外部集成',
    cls: 'bg-violet-500/12 text-violet-700 dark:text-violet-300',
  },
  system: {
    label: '系统',
    cls: 'bg-slate-500/12 text-slate-600 dark:text-slate-300',
  },
}

function formatTime(iso: string): string {
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts)) return iso
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function AuditLogDrawer({
  open,
  onClose,
  onSelectProject,
  resourceId,
}: {
  open: boolean
  onClose: () => void
  onSelectProject?: (id: string) => void
  resourceId?: string
}) {
  const [items, setItems] = useState<AuditLogEntry[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [actionFilter, setActionFilter] = useState<string>('all')
  const [actorFilter, setActorFilter] = useState<'all' | AuditActorType>('all')
  const [expandedId, setExpandedId] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams({ limit: '80' })
      if (resourceId) qs.set('resourceId', resourceId)
      if (actionFilter !== 'all') qs.set('action', actionFilter)
      if (actorFilter !== 'all') qs.set('actorType', actorFilter)
      const res = await fetch(`/api/projects/audit-logs?${qs.toString()}`, {
        cache: 'no-store',
        headers: buildProjectAuthHeaders(),
      })
      const json = (await res.json()) as { ok?: boolean; items?: AuditLogEntry[]; error?: string }
      if (!res.ok || !json.ok) {
        throw new Error(json.error || `HTTP ${res.status}`)
      }
      setItems(json.items ?? [])
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载审计日志失败')
    } finally {
      setLoading(false)
    }
  }, [resourceId, actionFilter, actorFilter])

  useEffect(() => {
    if (open) {
      void load()
    }
  }, [open, load])

  if (!open) return null

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/35 backdrop-blur-[1px]">
      <div className="flex h-full w-full max-w-[540px] flex-col border-l border-black/[0.08] bg-white shadow-2xl dark:border-white/[0.09] dark:bg-[#11131a]">
        {/* 顶栏 */}
        <div className="flex items-center justify-between border-b border-black/[0.06] px-4 py-3.5 dark:border-white/[0.07]">
          <div className="flex items-center gap-2">
            <span className="flex size-7 items-center justify-center rounded-lg bg-[#3b5bdb]/10 text-[#3b5bdb] dark:bg-[#5c7cfa]/15 dark:text-[#748ffc]">
              <History className="size-4" />
            </span>
            <div>
              <h3 className="text-[13px] font-semibold text-[#111318] dark:text-[#f3f4f6]">
                中心关键操作审计日志 (AuditLog)
              </h3>
              <p className="text-[10.5px] text-[#7b8394]">
                只追加留痕 · 已自动剥离口令、Token、客户敏感信息与本地路径
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void load()}
              disabled={loading}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-black/[0.08] bg-white px-2 text-[11px] text-[#525866] hover:bg-[#f6f7fa] disabled:opacity-50 dark:border-white/[0.09] dark:bg-white/[0.04] dark:text-[#c7ccd6]"
            >
              <RefreshCw className={cn('size-3', loading && 'animate-spin')} />
              刷新
            </button>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex size-7 items-center justify-center rounded-md text-[#646b7a] hover:bg-black/[0.05] dark:hover:bg-white/[0.07]"
              aria-label="关闭审计日志"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>

        {/* 筛选栏 */}
        <div className="space-y-2 border-b border-black/[0.06] bg-[#fafbfc] px-4 py-2.5 dark:border-white/[0.07] dark:bg-white/[0.02]">
          <div className="flex flex-wrap gap-1">
            {ACTION_FILTERS.map(f => (
              <button
                key={f.key}
                type="button"
                onClick={() => setActionFilter(f.key)}
                className={cn(
                  'rounded-md px-2 py-0.5 text-[11px] font-medium transition',
                  actionFilter === f.key
                    ? 'bg-[#18181b] text-white dark:bg-[#4c6ef5]'
                    : 'bg-white text-[#525866] ring-1 ring-black/[0.07] hover:bg-[#f2f4f8] dark:bg-white/[0.04] dark:text-[#a8b0be] dark:ring-white/[0.08]',
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1.5 text-[10.5px] text-[#7b8394]">
            <span>来源：</span>
            {(
              [
                { key: 'all', label: '全部' },
                { key: 'ui', label: 'UI 操作' },
                { key: 'integration', label: '外部集成' },
              ] as Array<{ key: 'all' | AuditActorType; label: string }>
            ).map(opt => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setActorFilter(opt.key)}
                className={cn(
                  'rounded px-1.5 py-0.5 transition',
                  actorFilter === opt.key
                    ? 'bg-[#3b5bdb]/12 font-medium text-[#3b5bdb] dark:bg-[#5c7cfa]/20 dark:text-[#91a7ff]'
                    : 'hover:bg-black/[0.04] dark:hover:bg-white/[0.06]',
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* 日志列表 */}
        <div className="flex-1 overflow-y-auto p-4">
          {error ? (
            <div className="rounded-lg border border-rose-500/20 bg-rose-500/[0.06] p-3 text-[12px] text-rose-600 dark:text-rose-400">
              {error}
            </div>
          ) : loading && items.length === 0 ? (
            <div className="py-10 text-center text-[12px] text-[#8b92a2]">
              正在读取审计日志...
            </div>
          ) : items.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <ShieldCheck className="size-7 text-[#9ca3af]" />
              <p className="mt-2 text-[12px] font-medium text-[#525866] dark:text-[#c7ccd6]">
                当前筛选条件下暂无审计记录
              </p>
              <p className="mt-1 text-[11px] text-[#8b92a2]">
                实测回流、机时口径修改、外链配置与救场落地将自动记录于此
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {items.map(item => {
                const actorBadge = ACTOR_TYPE_BADGE[item.actorType] ?? ACTOR_TYPE_BADGE.ui
                const isOpen = expandedId === item.id
                return (
                  <div
                    key={item.id}
                    className="rounded-lg border border-black/[0.06] bg-white p-3 dark:border-white/[0.07] dark:bg-white/[0.02]"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded bg-[#3b5bdb]/10 px-1.5 py-0.5 text-[10px] font-medium text-[#3b5bdb] dark:bg-[#5c7cfa]/15 dark:text-[#91a7ff]">
                            {AUDIT_ACTION_LABELS[item.action] ?? item.action}
                          </span>
                          <span className={cn('rounded px-1.5 py-0.5 text-[10px] font-medium', actorBadge.cls)}>
                            {actorBadge.label}
                          </span>
                          {item.actor && (
                            <span className="text-[10.5px] text-[#646b7a] dark:text-[#98a0b0]">
                              {item.actor}
                            </span>
                          )}
                        </div>
                        <p className="mt-1.5 text-[11.5px] leading-relaxed text-[#111318] dark:text-[#e5e7eb]">
                          {item.summary}
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-[10px] text-[#8b92a2]">
                          <span>{formatTime(item.createdAt)}</span>
                          {item.resourceType === 'project' && onSelectProject && (
                            <button
                              type="button"
                              onClick={() => {
                                onClose()
                                onSelectProject(item.resourceId)
                              }}
                              className="inline-flex items-center gap-0.5 font-sans text-[#3b5bdb] hover:underline dark:text-[#748ffc]"
                            >
                              跳转项目
                              <ArrowUpRight className="size-2.5" />
                            </button>
                          )}
                        </div>
                      </div>
                      {item.diff && (
                        <button
                          type="button"
                          onClick={() => setExpandedId(isOpen ? null : item.id)}
                          className="inline-flex size-6 shrink-0 items-center justify-center rounded text-[#7b8394] hover:bg-black/[0.05] dark:hover:bg-white/[0.07]"
                          aria-label="查看脱敏变更详情"
                        >
                          {isOpen ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                        </button>
                      )}
                    </div>
                    {isOpen && item.diff && (
                      <pre className="mt-2 max-h-48 overflow-auto rounded-md bg-[#f6f7fa] p-2.5 font-mono text-[10.5px] leading-relaxed text-[#374151] dark:bg-[#0b0d12] dark:text-[#c7ccd6]">
                        {JSON.stringify(item.diff, null, 2)}
                      </pre>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
