'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileText,
  FlaskConical,
  GitCompareArrows,
  Layers,
  LoaderCircle,
  RefreshCw,
  X,
} from 'lucide-react'
import type { GeniusSyncDiff, GeniusSyncFieldKey } from '@/lib/genius/sync-diff'
import { cn } from '@/lib/utils'

export function GeniusDiffModal({
  open,
  projectId,
  onClose,
  onSynced,
  onNeedConfig,
}: {
  open: boolean
  projectId: string
  onClose: () => void
  onSynced: (project: unknown, message: string) => void
  onNeedConfig: () => void
}) {
  const [loading, setLoading] = useState(false)
  const [applying, setApplying] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [diff, setDiff] = useState<GeniusSyncDiff | null>(null)
  const [selectedFields, setSelectedFields] = useState<Set<GeniusSyncFieldKey>>(new Set())
  const [tab, setTab] = useState<'constructs' | 'milestones' | 'deliverables'>('constructs')

  const fetchDiff = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/genius/diff?projectId=${encodeURIComponent(projectId)}`).then(r => r.json())
      if (res?.needConfig) {
        onClose()
        onNeedConfig()
        return
      }
      if (!res?.ok || !res.diff) {
        setError(res?.error || '拉取 Genius 同步差异失败')
        return
      }
      const d = res.diff as GeniusSyncDiff
      setDiff(d)
      setSelectedFields(new Set(d.fieldChanges.filter(f => f.defaultApply).map(f => f.field)))
      if (d.newConstructs.length === 0 && d.newTargets.length === 0) {
        if (d.newMilestones.length > 0) setTab('milestones')
        else if (d.newDeliverables.length > 0) setTab('deliverables')
      } else {
        setTab('constructs')
      }
    } catch {
      setError('差异预检请求异常，请检查网络或 Genius 连接')
    } finally {
      setLoading(false)
    }
  }, [onClose, onNeedConfig, projectId])

  useEffect(() => {
    if (open) {
      void fetchDiff()
    } else {
      setDiff(null)
      setError(null)
    }
  }, [open, fetchDiff])

  if (!open) return null

  function toggleField(field: GeniusSyncFieldKey) {
    setSelectedFields(prev => {
      const next = new Set(prev)
      if (next.has(field)) next.delete(field)
      else next.add(field)
      return next
    })
  }

  async function handleApplySync() {
    if (applying) return
    setApplying(true)
    setError(null)
    try {
      const res = await fetch('/api/genius/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId,
          applyFields: [...selectedFields],
        }),
      }).then(r => r.json())
      if (res?.needConfig) {
        onClose()
        onNeedConfig()
        return
      }
      if (!res?.ok || !res.project) {
        setError(res?.error || '执行同步失败')
        return
      }
      const s = res.stats ?? {}
      const updatedFields = Array.isArray(s.fieldsUpdated) && s.fieldsUpdated.length > 0
        ? `、更新字段（${s.fieldsUpdated.join('、')}）`
        : ''
      onSynced(
        res.project,
        `Genius 差异同步完成：+${s.constructsAdded ?? 0} 构建体、+${s.milestonesAdded ?? 0} 动态、+${s.deliverablesAdded ?? 0} 交付物${updatedFields}`,
      )
      onClose()
    } catch {
      setError('执行同步请求异常')
    } finally {
      setApplying(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[3px]">
      <div className="relative flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border-0 bg-white shadow-[0_16px_48px_-12px_rgba(16,24,40,0.22),0_0_0_1px_rgba(16,24,40,0.08)] dark:bg-[#151821] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.07),0_20px_56px_-12px_rgba(0,0,0,0.75),0_0_0_1px_rgba(255,255,255,0.09)]">
        {/* 顶栏 */}
        <div className="flex items-center justify-between gap-3 border-b border-border/75 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex size-8 items-center justify-center rounded-lg bg-[#3b5bdb]/[0.08] text-[#3b5bdb] ring-1 ring-[#3b5bdb]/15 dark:bg-[#5c7cfa]/15 dark:text-[#91a7ff] dark:ring-[#5c7cfa]/25">
              <GitCompareArrows className="size-4" />
            </span>
            <div>
              <h3 className="text-sm font-semibold text-foreground">Genius 增量同步差异预检</h3>
              <p className="text-[11px] text-muted-foreground">
                只读对比本地项目与 Genius LIMS 最新状态，勾选需覆盖或回填的字段后再执行写入
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={loading || applying}
              onClick={() => void fetchDiff()}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200/80 bg-white px-2.5 text-[11px] font-medium text-slate-700 shadow-2xs transition hover:border-indigo-300/70 hover:text-indigo-700 disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200"
            >
              <RefreshCw className={cn('size-3', loading && 'animate-spin')} />
              重新检测
            </button>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex size-7 items-center justify-center rounded-lg text-muted-foreground transition hover:bg-slate-100 hover:text-foreground dark:hover:bg-white/10"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>

        {/* 主体 */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {loading ? (
            <div className="flex flex-col items-center justify-center gap-2 py-12 text-xs text-muted-foreground">
              <LoaderCircle className="size-5 animate-spin text-indigo-600 dark:text-indigo-400" />
              正在拉取 Genius LIMS 远端数据并比对本地差异…
            </div>
          ) : error ? (
            <div className="rounded-xl border border-rose-200/80 bg-rose-50/70 px-3.5 py-2.5 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
              {error}
            </div>
          ) : diff ? (
            <>
              {/* 顶部摘要 */}
              <div className="grid grid-cols-3 gap-2.5">
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/55 p-3 shadow-[0_1px_2px_rgba(15,23,42,0.02)] dark:border-white/[0.08] dark:bg-white/[0.02]">
                  <div className="text-[11px] text-muted-foreground">字段冲突</div>
                  <div className={cn('mt-1 text-lg font-bold tabular-nums', diff.summary.conflictCount > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-foreground')}>
                    {diff.summary.conflictCount}
                  </div>
                  <div className="text-[10px] text-muted-foreground">默认保留本地值，可手动勾选覆盖</div>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/55 p-3 shadow-[0_1px_2px_rgba(15,23,42,0.02)] dark:border-white/[0.08] dark:bg-white/[0.02]">
                  <div className="text-[11px] text-muted-foreground">待回填 / 阶段推进</div>
                  <div className="mt-1 text-lg font-bold tabular-nums text-indigo-600 dark:text-indigo-400">
                    {diff.summary.fillCount + diff.summary.advanceCount}
                  </div>
                  <div className="text-[10px] text-muted-foreground">空字段回填或向前阶段推进</div>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/55 p-3 shadow-[0_1px_2px_rgba(15,23,42,0.02)] dark:border-white/[0.08] dark:bg-white/[0.02]">
                  <div className="text-[11px] text-muted-foreground">预计新增条目</div>
                  <div className="mt-1 text-lg font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                    +{diff.summary.totalNewItems}
                  </div>
                  <div className="text-[10px] text-muted-foreground">
                    靶点/构建体 {diff.newTargets.length + diff.newConstructs.length} · 动态 {diff.newMilestones.length} · 交付 {diff.newDeliverables.length}
                  </div>
                </div>
              </div>

              {!diff.summary.hasChanges && (
                <div className="flex items-center gap-2 rounded-xl border border-emerald-200/80 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
                  <CheckCircle2 className="size-4 shrink-0" />
                  本地项目已与 Genius LIMS（{diff.geniusCode}）完全一致，暂无字段差异或新增条目。
                </div>
              )}

              {/* 字段差异与冲突决策表 */}
              {diff.fieldChanges.length > 0 && (
                <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white dark:border-white/[0.08] dark:bg-white/[0.02]">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5 dark:border-white/[0.08] dark:bg-white/[0.03]">
                    <div className="flex items-center gap-1.5 text-xs font-semibold">
                      <AlertTriangle className="size-3.5 text-amber-500" />
                      基础字段差异与冲突策略（已选 {selectedFields.size} / {diff.fieldChanges.length}）
                    </div>
                    <div className="flex items-center gap-1.5 text-[10.5px]">
                      <button
                        type="button"
                        onClick={() => setSelectedFields(new Set(diff.fieldChanges.filter(f => f.defaultApply).map(f => f.field)))}
                        className="rounded-lg border border-slate-200/80 bg-white px-2 py-0.5 font-medium text-slate-700 transition hover:border-indigo-300/70 hover:text-indigo-700 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200"
                      >
                        保守策略
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedFields(new Set(diff.fieldChanges.map(f => f.field)))}
                        className="rounded-lg border border-slate-200/80 bg-white px-2 py-0.5 font-medium text-slate-700 transition hover:border-indigo-300/70 hover:text-indigo-700 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200"
                      >
                        全选远端
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedFields(new Set())}
                        className="rounded-lg border border-slate-200/80 bg-white px-2 py-0.5 font-medium text-slate-700 transition hover:border-indigo-300/70 hover:text-indigo-700 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200"
                      >
                        全部跳过
                      </button>
                    </div>
                  </div>
                  <div className="divide-y divide-slate-200/60 dark:divide-white/[0.06]">
                    {diff.fieldChanges.map(item => {
                      const checked = selectedFields.has(item.field)
                      return (
                        <label
                          key={item.field}
                          className="flex cursor-pointer items-center gap-3 px-3.5 py-2.5 text-xs transition hover:bg-indigo-500/[0.025]"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleField(item.field)}
                            className="size-3.5 accent-indigo-600"
                          />
                          <div className="w-24 shrink-0 font-medium text-foreground">{item.label}</div>
                          <span
                            className={cn(
                              'shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium',
                              item.kind === 'conflict'
                                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                : item.kind === 'advance'
                                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                  : 'bg-indigo-500/12 text-indigo-700 dark:text-indigo-300',
                            )}
                          >
                            {item.kind === 'conflict' ? '本地冲突' : item.kind === 'advance' ? '阶段推进' : '空值回填'}
                          </span>
                          <div className="flex min-w-0 flex-1 items-center gap-2 text-[11px]">
                            <span className="truncate rounded-md bg-slate-100 px-2 py-0.5 text-slate-600 dark:bg-white/[0.06] dark:text-slate-300" title={item.localDisplay}>
                              {item.localDisplay}
                            </span>
                            <ArrowRight className="size-3 shrink-0 text-muted-foreground" />
                            <span className={cn('truncate rounded-md px-2 py-0.5 font-medium', checked ? 'bg-indigo-500/12 text-indigo-700 dark:text-indigo-200' : 'bg-slate-100/70 text-foreground dark:bg-white/[0.04]')} title={item.remoteDisplay}>
                              {item.remoteDisplay}
                            </span>
                          </div>
                        </label>
                      )
                    })}
                  </div>
                </div>
              )}

              {/* 新增条目明细预览 */}
              {diff.summary.totalNewItems > 0 && (
                <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white dark:border-white/[0.08] dark:bg-white/[0.02]">
                  <div className="flex flex-wrap items-center gap-1 border-b border-slate-200/80 bg-slate-50/70 px-3 py-2 dark:border-white/[0.08] dark:bg-white/[0.03]">
                    <div className="inline-flex flex-wrap gap-0.5 rounded-lg border border-slate-200/80 bg-slate-100/75 p-0.5 dark:border-white/[0.08] dark:bg-white/[0.04]">
                      <button
                        type="button"
                        onClick={() => setTab('constructs')}
                        className={cn(
                          'inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition',
                          tab === 'constructs'
                            ? 'bg-white font-semibold text-indigo-700 shadow-2xs ring-1 ring-indigo-500/15 dark:bg-white/10 dark:text-indigo-300'
                            : 'text-slate-600 hover:text-slate-900 dark:text-slate-400',
                        )}
                      >
                        <Layers className="size-3" />
                        靶点/构建体 (+{diff.newTargets.length + diff.newConstructs.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setTab('milestones')}
                        className={cn(
                          'inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition',
                          tab === 'milestones'
                            ? 'bg-white font-semibold text-indigo-700 shadow-2xs ring-1 ring-indigo-500/15 dark:bg-white/10 dark:text-indigo-300'
                            : 'text-slate-600 hover:text-slate-900 dark:text-slate-400',
                        )}
                      >
                        <FlaskConical className="size-3" />
                        实验动态 (+{diff.newMilestones.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setTab('deliverables')}
                        className={cn(
                          'inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition',
                          tab === 'deliverables'
                            ? 'bg-white font-semibold text-indigo-700 shadow-2xs ring-1 ring-indigo-500/15 dark:bg-white/10 dark:text-indigo-300'
                            : 'text-slate-600 hover:text-slate-900 dark:text-slate-400',
                        )}
                      >
                        <FileText className="size-3" />
                        交付物/报告 (+{diff.newDeliverables.length})
                      </button>
                    </div>
                  </div>

                  <div className="max-h-56 divide-y divide-slate-200/60 overflow-y-auto px-3.5 py-1.5 text-[11px] dark:divide-white/[0.06]">
                    {tab === 'constructs' && (
                      <>
                        {diff.newTargets.length > 0 && (
                          <div className="py-2">
                            <span className="text-muted-foreground">新增 UniProt 靶点：</span>
                            <span className="font-mono font-semibold text-indigo-700 dark:text-indigo-300">{diff.newTargets.join(', ')}</span>
                          </div>
                        )}
                        {diff.newConstructs.length === 0 && diff.newTargets.length === 0 ? (
                          <div className="py-6 text-center text-muted-foreground">无新增靶点或构建体</div>
                        ) : (
                          diff.newConstructs.map((c, idx) => (
                            <div key={`${c.name}-${idx}`} className="flex items-center justify-between gap-2 py-2">
                              <div className="min-w-0">
                                <div className="truncate font-medium text-foreground">{c.name}</div>
                                <div className="text-[10px] text-muted-foreground">
                                  {[c.targetId, c.host, c.vector, c.source].filter(Boolean).join(' · ')}
                                </div>
                              </div>
                            </div>
                          ))
                        )}
                      </>
                    )}

                    {tab === 'milestones' && (
                      diff.newMilestones.length === 0 ? (
                        <div className="py-6 text-center text-muted-foreground">无新增实验动态</div>
                      ) : (
                        diff.newMilestones.map((m, idx) => (
                          <div key={`${m.title}-${idx}`} className="flex items-center justify-between gap-2 py-2">
                            <div className="min-w-0">
                              <div className="truncate font-medium text-foreground">{m.title}</div>
                              <div className="text-[10px] text-muted-foreground">
                                {[m.stage, m.owner, m.recordedAt].filter(Boolean).join(' · ')}
                              </div>
                            </div>
                            <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] text-slate-600 dark:bg-white/[0.08] dark:text-slate-300">
                              {m.source === 'prep' ? '制样信息' : '实验动态'}
                            </span>
                          </div>
                        ))
                      )
                    )}

                    {tab === 'deliverables' && (
                      diff.newDeliverables.length === 0 ? (
                        <div className="py-6 text-center text-muted-foreground">无新增交付物或报告</div>
                      ) : (
                        diff.newDeliverables.map((d, idx) => (
                          <div key={`${d.title}-${idx}`} className="flex items-center justify-between gap-2 py-2">
                            <div className="min-w-0">
                              <div className="truncate font-medium text-foreground">{d.title}</div>
                              <div className="text-[10px] text-muted-foreground">
                                版本 {d.version} · 状态 {d.status}
                              </div>
                            </div>
                            <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] text-slate-600 dark:bg-white/[0.08] dark:text-slate-300">
                              {d.source === 'report' ? '交付报告' : '节点交付物'}
                            </span>
                          </div>
                        ))
                      )
                    )}
                  </div>
                </div>
              )}
            </>
          ) : null}
        </div>

        {/* 底栏 */}
        <div className="flex items-center justify-between gap-2 border-t border-slate-200/80 bg-slate-50/70 px-5 py-3 dark:border-white/[0.08] dark:bg-white/[0.02]">
          <div className="text-[11px] text-muted-foreground">
            {diff ? `绑定来源：${diff.geniusCode}（${diff.bindingKind === 'experiment_project' ? '研发项目' : '实验服务单'}）` : ''}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={applying}
              onClick={onClose}
              className="inline-flex h-8 items-center rounded-lg border border-slate-200/80 bg-white px-3 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200"
            >
              取消
            </button>
            <button
              type="button"
              disabled={loading || applying || !diff}
              onClick={() => void handleApplySync()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#18181b] px-3.5 text-xs font-medium text-white shadow-[0_1px_2px_rgba(0,0,0,0.18),inset_0_1px_0_rgba(255,255,255,0.12)] transition hover:bg-[#27272a] disabled:opacity-50 dark:bg-[#4c6ef5] dark:hover:bg-[#5c7cfa] dark:shadow-[0_1px_2px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.18)]"
            >
              {applying ? <LoaderCircle className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
              {applying ? '同步写入中…' : '按所选策略执行同步'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
