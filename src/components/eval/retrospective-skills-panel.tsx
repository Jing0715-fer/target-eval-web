'use client'

import { useCallback, useEffect, useState } from 'react'
import { Check, EyeOff, LoaderCircle, Pencil, Pin, RefreshCw, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { RetrospectiveSourceRecord } from '@/lib/agent/skills/retrospective-skills'

/**
 * P4-4：复盘技能审核台（人机共治动态技能面板）。
 * 展示将注入 Specialist Agent 的历史项目复盘规则，支持置顶金标准、屏蔽脏记录与在线修订教训文案。
 */
export function RetrospectiveSkillsPanel() {
  const [records, setRecords] = useState<RetrospectiveSourceRecord[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draftText, setDraftText] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/agent/skills')
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean
        records?: RetrospectiveSourceRecord[]
        error?: string
      }
      if (!res.ok || !json.ok || !Array.isArray(json.records)) {
        setError(json.error || '加载复盘技能列表失败')
        return
      }
      setRecords(json.records)
    } catch {
      setError('网络异常，无法读取复盘技能审核列表')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function patchRecord(
    milestoneId: string,
    patch: { disabled?: boolean; pinned?: boolean; editedLesson?: string },
  ) {
    setBusyId(milestoneId)
    setError(null)
    try {
      let role = 'admin'
      let actor = '管理员'
      try {
        const savedRole = window.localStorage.getItem('targeteval.projectRole')
        if (savedRole === 'admin' || savedRole === 'pm' || savedRole === 'researcher') {
          role = savedRole
        }
        const savedActor = window.localStorage.getItem('targeteval.projectActor')
        if (savedActor?.trim()) actor = savedActor.trim()
      } catch {
        // 忽略隐私模式 localStorage 异常
      }
      const res = await fetch('/api/agent/skills', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-project-role': role,
          'x-project-actor': encodeURIComponent(actor),
        },
        body: JSON.stringify({ milestoneId, ...patch }),
      })
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean
        error?: string
        override?: { disabled?: boolean; pinned?: boolean; editedLesson?: string }
      }
      if (res.ok && json.ok && json.override) {
        setRecords(prev =>
          prev.map(r =>
            r.milestoneId === milestoneId
              ? {
                  ...r,
                  disabled: json.override?.disabled ?? r.disabled,
                  pinned: json.override?.pinned ?? r.pinned,
                  editedLesson: json.override?.editedLesson,
                }
              : r,
          ),
        )
        if (patch.editedLesson !== undefined) setEditingId(null)
      } else if (json.error) {
        setError(json.error)
      }
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="space-y-2.5 border-t border-black/[0.06] pt-3 dark:border-white/[0.06]">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-foreground">
          <ShieldCheck className="size-3.5 text-emerald-600 dark:text-emerald-400" />
          复盘技能审核台（<span className="font-mono tabular-nums">{records.filter(r => !r.disabled).length}/{records.length}</span> 条生效）
        </span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={loading}
          onClick={() => void load()}
          className="h-6 gap-1 px-2 text-[10.5px]"
        >
          {loading ? <LoaderCircle className="size-3 animate-spin" /> : <RefreshCw className="size-3" />}
          刷新
        </Button>
      </div>

      {error && <p className="text-[11px] text-red-600 dark:text-red-400">{error}</p>}

      {!loading && records.length === 0 ? (
        <p className="text-[11px] text-muted-foreground">
          暂无可沉淀的项目复盘里程碑；在「项目管理」中记录实验教训或参数后会自动出现在此供审核。
        </p>
      ) : (
        <div className="eval-scroll max-h-56 space-y-1.5 overflow-y-auto pr-1">
          {records.slice(0, 12).map(r => {
            const id = r.milestoneId ?? `${r.projectCode}-${r.title}`
            const isEditing = editingId === id
            const displayText = r.editedLesson?.trim() || r.lessonsLearned?.trim() || r.notes?.trim() || r.title
            return (
              <div
                key={id}
                className={cn(
                  'rounded-lg px-3 py-2 text-[11px] transition',
                  r.disabled
                    ? 'border border-black/[0.05] bg-black/[0.02] opacity-60 dark:border-white/[0.05] dark:bg-white/[0.02]'
                    : r.pinned
                      ? 'border border-emerald-500/35 bg-emerald-500/[0.05]'
                      : 'te-card rounded-lg',
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
                    <span className="font-semibold text-[#3b5bdb] dark:text-[#748ffc]">[{r.projectCode}]</span>
                    <span className="text-muted-foreground">{r.stage}</span>
                    {r.pinned && (
                      <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-700 dark:text-emerald-300">
                        置顶金标准
                      </span>
                    )}
                    {r.disabled && (
                      <span className="rounded bg-black/[0.05] px-1.5 py-0.5 text-muted-foreground dark:bg-white/[0.07]">已屏蔽</span>
                    )}
                  </div>
                  {r.milestoneId && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={busyId === r.milestoneId}
                        onClick={() => void patchRecord(r.milestoneId!, { pinned: !r.pinned })}
                        title={r.pinned ? '取消置顶' : '置顶为实验室金标准'}
                        className={cn(
                          'inline-flex h-5 items-center gap-0.5 rounded border px-1.5 text-[10px]',
                          r.pinned
                            ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                            : 'border-border text-muted-foreground hover:text-foreground',
                        )}
                      >
                        <Pin className="size-2.5" />
                        {r.pinned ? '已置顶' : '置顶'}
                      </button>
                      <button
                        type="button"
                        disabled={busyId === r.milestoneId}
                        onClick={() => {
                          setEditingId(isEditing ? null : id)
                          setDraftText(displayText)
                        }}
                        title="修订注入 Agent 的教训文案"
                        className="inline-flex h-5 items-center gap-0.5 rounded border border-border px-1.5 text-[10px] text-muted-foreground hover:text-foreground"
                      >
                        <Pencil className="size-2.5" />
                        编辑
                      </button>
                      <button
                        type="button"
                        disabled={busyId === r.milestoneId}
                        onClick={() => void patchRecord(r.milestoneId!, { disabled: !r.disabled })}
                        title={r.disabled ? '恢复启用' : '屏蔽该条记录（不注入 Agent）'}
                        className={cn(
                          'inline-flex h-5 items-center gap-0.5 rounded border px-1.5 text-[10px]',
                          r.disabled
                            ? 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                            : 'border-border text-muted-foreground hover:text-red-600',
                        )}
                      >
                        <EyeOff className="size-2.5" />
                        {r.disabled ? '启用' : '屏蔽'}
                      </button>
                    </div>
                  )}
                </div>

                {isEditing && r.milestoneId ? (
                  <div className="mt-1.5 flex items-center gap-1.5">
                    <input
                      type="text"
                      value={draftText}
                      onChange={e => setDraftText(e.target.value)}
                      maxLength={400}
                      className="h-7 min-w-0 flex-1 rounded border border-border bg-background px-2 text-[11px] outline-none focus:border-primary/60"
                    />
                    <Button
                      type="button"
                      size="sm"
                      disabled={busyId === r.milestoneId}
                      onClick={() => void patchRecord(r.milestoneId!, { editedLesson: draftText })}
                      className="h-7 gap-1 px-2 text-[10.5px]"
                    >
                      <Check className="size-3" />
                      保存
                    </Button>
                  </div>
                ) : (
                  <p className="mt-1 leading-relaxed text-foreground/85">{displayText}</p>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
