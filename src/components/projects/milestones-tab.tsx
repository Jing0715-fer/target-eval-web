'use client'

import { useEffect, useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import {
  MILESTONE_STATUSES,
  MILESTONE_TEMPLATES,
  PROJECT_STAGES,
  STAGE_MAP,
} from '@/lib/projects/constants'
import { cn } from '@/lib/utils'
import { MSTATUS_CLS, type ProjectDetail, type ProjectMilestoneRow } from './types'

export function MilestonesTab({
  detail,
  showGeniusMilestones,
  onToggleShowGeniusMilestones,
  onDetailUpdated,
}: {
  detail: ProjectDetail
  showGeniusMilestones: boolean
  onToggleShowGeniusMilestones: () => void
  onDetailUpdated: (proj: ProjectDetail, msg?: string) => void
}) {
  const [mFormOpen, setMFormOpen] = useState(false)
  const [editingMilestoneId, setEditingMilestoneId] = useState<string | null>(null)
  const [mStage, setMStage] = useState('expression')
  const [mTitle, setMTitle] = useState('')
  const [mStatus, setMStatus] = useState('in_progress')
  const [mOwner, setMOwner] = useState('')
  const [mConstruct, setMConstruct] = useState('')
  const [mHost, setMHost] = useState('')
  const [mDetergent, setMDetergent] = useState('')
  const [mBuffer, setMBuffer] = useState('')
  const [mYield, setMYield] = useState('')
  const [mRes, setMRes] = useState('')
  const [mNotes, setMNotes] = useState('')
  const [mLessons, setMLessons] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    setMFormOpen(false)
    setEditingMilestoneId(null)
  }, [detail.id])

  function resetMilestoneForm() {
    setEditingMilestoneId(null)
    setMStage(detail.stage || 'expression')
    setMTitle('')
    setMStatus('in_progress')
    setMOwner(detail.owner ?? '')
    setMConstruct('')
    setMHost('')
    setMDetergent('')
    setMBuffer('')
    setMYield('')
    setMRes('')
    setMNotes('')
    setMLessons('')
  }

  function applyMilestoneTemplate(tpl: (typeof MILESTONE_TEMPLATES)[number]) {
    setEditingMilestoneId(null)
    setMStage(tpl.stage)
    setMTitle(tpl.title)
    setMStatus(tpl.status)
    setMConstruct(tpl.params.constructRange ?? '')
    setMHost(tpl.params.host ?? '')
    setMDetergent(tpl.params.detergent ?? '')
    setMBuffer(tpl.params.buffer ?? '')
    setMYield(tpl.params.yieldMgPerL ?? '')
    setMRes(tpl.params.resolutionA ?? '')
    setMNotes(tpl.notes)
    setMLessons('')
    setMFormOpen(true)
  }

  function startEditMilestone(m: ProjectMilestoneRow) {
    setEditingMilestoneId(m.id)
    setMStage(m.stage)
    setMTitle(m.title)
    setMStatus(m.status)
    setMOwner(m.owner ?? '')
    setMConstruct(m.params?.constructRange ?? '')
    setMHost(m.params?.host ?? '')
    setMDetergent(m.params?.detergent ?? '')
    setMBuffer(m.params?.buffer ?? '')
    setMYield(m.params?.yieldMgPerL ?? '')
    setMRes(m.params?.resolutionA ?? '')
    setMNotes(m.notes ?? '')
    setMLessons(m.lessonsLearned ?? '')
    setMFormOpen(true)
  }

  async function handleSaveMilestone(e: React.FormEvent) {
    e.preventDefault()
    if (!mTitle.trim() || submitting) return
    setSubmitting(true)
    try {
      const payload = {
        ...(editingMilestoneId ? { milestoneId: editingMilestoneId } : {}),
        stage: mStage,
        title: mTitle,
        status: mStatus,
        owner: mOwner,
        params: {
          constructRange: mConstruct || undefined,
          host: mHost || undefined,
          detergent: mDetergent || undefined,
          buffer: mBuffer || undefined,
          yieldMgPerL: mYield || undefined,
          resolutionA: mRes || undefined,
        },
        notes: mNotes,
        lessonsLearned: mLessons,
      }
      const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}/milestones`, {
        method: editingMilestoneId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }).then(r => r.json())
      if (res?.ok && res.project) {
        const isEdit = Boolean(editingMilestoneId)
        resetMilestoneForm()
        setMFormOpen(false)
        onDetailUpdated(
          res.project as ProjectDetail,
          isEdit ? '实验节点已更新并同步知识库' : '已记录实验进展与复盘，并自动沉淀到知识库',
        )
      }
    } finally {
      setSubmitting(false)
    }
  }

  async function handleMilestoneStatus(milestoneId: string, status: string) {
    const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}/milestones`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ milestoneId, status }),
    }).then(r => r.json()).catch(() => null)
    if (res?.ok && res.project) {
      onDetailUpdated(res.project as ProjectDetail)
    }
  }

  async function handleDeleteMilestone(milestoneId: string) {
    if (!confirm('确认删除该实验节点记录？')) return
    const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}/milestones?milestoneId=${encodeURIComponent(milestoneId)}`, {
      method: 'DELETE',
    }).then(r => r.json()).catch(() => null)
    if (res?.ok && res.project) {
      onDetailUpdated(res.project as ProjectDetail, '已删除实验节点并同步知识库')
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          <span className="text-[11px] text-muted-foreground">SOP 快捷模板：</span>
          {MILESTONE_TEMPLATES.map(tpl => (
            <button
              key={tpl.label}
              type="button"
              onClick={() => applyMilestoneTemplate(tpl)}
              className="rounded-md border border-border bg-muted/40 px-2 py-0.5 text-[10.5px] font-medium text-muted-foreground transition hover:border-primary/40 hover:text-primary"
            >
              + {tpl.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => {
            if (mFormOpen) { setMFormOpen(false); resetMilestoneForm() }
            else { resetMilestoneForm(); setMFormOpen(true) }
          }}
          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground hover:opacity-90"
        >
          <Plus className="size-3.5" />
          {mFormOpen ? '收起表单' : '记录实验'}
        </button>
      </div>

      {mFormOpen && (
        <form onSubmit={handleSaveMilestone} className="space-y-2.5 rounded-xl border border-primary/25 bg-muted/20 p-3">
          <div className="text-xs font-semibold">
            {editingMilestoneId ? '编辑实验节点' : '记录新实验节点（自动沉淀至知识库）'}
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
            <select value={mStage} onChange={e => setMStage(e.target.value)} className="h-8 rounded-md border border-border bg-background px-2 text-xs">
              {PROJECT_STAGES.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
            <input value={mTitle} onChange={e => setMTitle(e.target.value)} required placeholder="节点标题（如 HEK293F 表达 + DDM 纯化）*" className="h-8 rounded-md border border-border bg-background px-2 text-xs sm:col-span-2" />
            <select value={mStatus} onChange={e => setMStatus(e.target.value)} className="h-8 rounded-md border border-border bg-background px-2 text-xs">
              {MILESTONE_STATUSES.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <input value={mConstruct} onChange={e => setMConstruct(e.target.value)} placeholder="构建区间（如 1-360 aa）" className="h-7 rounded-md border border-border bg-background px-2 text-[11px]" />
            <input value={mHost} onChange={e => setMHost(e.target.value)} placeholder="表达宿主（如 Sf9 / HEK293F）" className="h-7 rounded-md border border-border bg-background px-2 text-[11px]" />
            <input value={mDetergent} onChange={e => setMDetergent(e.target.value)} placeholder="去垢剂（如 0.01% GDN）" className="h-7 rounded-md border border-border bg-background px-2 text-[11px]" />
            <input value={mBuffer} onChange={e => setMBuffer(e.target.value)} placeholder="缓冲液（如 20mM HEPES pH7.5）" className="h-7 rounded-md border border-border bg-background px-2 text-[11px]" />
            <input value={mYield} onChange={e => setMYield(e.target.value)} placeholder="产率/纯度（如 1.2 mg/L）" className="h-7 rounded-md border border-border bg-background px-2 text-[11px]" />
            <input value={mRes} onChange={e => setMRes(e.target.value)} placeholder="分辨率 Å（如 2.8）" className="h-7 rounded-md border border-border bg-background px-2 text-[11px]" />
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <textarea value={mNotes} onChange={e => setMNotes(e.target.value)} rows={2} placeholder="实验过程记录（SEC 峰形、2D 分类、制样冰层等）" className="rounded-md border border-border bg-background p-2 text-xs" />
            <textarea value={mLessons} onChange={e => setMLessons(e.target.value)} rows={2} placeholder="复盘 / 避坑经验（如易聚集原因、换去垢剂后改善…）" className="rounded-md border border-border bg-background p-2 text-xs" />
          </div>
          <div className="flex items-center justify-between gap-2">
            <input value={mOwner} onChange={e => setMOwner(e.target.value)} placeholder="执行人（选填）" className="h-7 w-40 rounded-md border border-border bg-background px-2 text-[11px]" />
            <div className="flex gap-2">
              <button type="button" onClick={() => { setMFormOpen(false); resetMilestoneForm() }} className="h-7 rounded-md border border-border px-2.5 text-xs text-muted-foreground hover:bg-accent">
                取消
              </button>
              <button type="submit" disabled={submitting} className="inline-flex h-7 items-center gap-1 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50">
                {editingMilestoneId ? '保存修改' : '保存并同步知识库'}
              </button>
            </div>
          </div>
        </form>
      )}

      {detail.milestones.some(m => m.title.startsWith('[Genius]')) && (
        <div className="flex items-center justify-between rounded-lg border border-border/70 bg-muted/20 px-3 py-1.5 text-[11px] text-muted-foreground">
          <span>
            {showGeniusMilestones
              ? `当前显示全部实验记录（含 ${detail.milestones.filter(m => m.title.startsWith('[Genius]')).length} 条 Genius 自动同步记录）`
              : `已自动隐藏 ${detail.milestones.filter(m => m.title.startsWith('[Genius]')).length} 条 Genius 系统流水（可在「Genius 实况」标签查看）`}
          </span>
          <button
            type="button"
            onClick={onToggleShowGeniusMilestones}
            className="text-primary hover:underline"
          >
            {showGeniusMilestones ? '隐藏 Genius 流水' : '显示 Genius 流水'}
          </button>
        </div>
      )}

      <div className="space-y-2">
        {detail.milestones
          .filter(m => showGeniusMilestones || !m.title.startsWith('[Genius]'))
          .map(m => (
            <div key={m.id} className="rounded-lg border border-border bg-background p-3 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded bg-muted px-1.5 py-0.5 text-[10.5px] font-medium">
                  {STAGE_MAP[m.stage]?.label ?? m.stage}
                </span>
                <span className="font-semibold">{m.title}</span>
                <div className="ml-auto flex items-center gap-1.5">
                  <span className="font-mono text-[10.5px] text-muted-foreground">
                    {m.recordedAt || ''} {m.owner ? `· ${m.owner}` : ''}
                  </span>
                  <select
                    value={m.status}
                    onChange={e => void handleMilestoneStatus(m.id, e.target.value)}
                    className={cn('h-6 rounded border px-1.5 text-[10px] font-medium outline-none', MSTATUS_CLS[m.status] ?? 'border-border bg-background')}
                  >
                    {MILESTONE_STATUSES.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
                  </select>
                  <button type="button" onClick={() => startEditMilestone(m)} title="编辑实验节点" className="inline-flex size-6 items-center justify-center rounded border border-border text-muted-foreground hover:bg-accent hover:text-foreground">
                    <Pencil className="size-3" />
                  </button>
                  <button type="button" onClick={() => void handleDeleteMilestone(m.id)} title="删除实验节点" className="inline-flex size-6 items-center justify-center rounded border border-border text-muted-foreground hover:bg-rose-500/10 hover:text-rose-600">
                    <Trash2 className="size-3" />
                  </button>
                </div>
              </div>
              {Object.values(m.params ?? {}).some(Boolean) && (
                <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11px] text-muted-foreground">
                  {m.params.constructRange && <span className="rounded bg-muted/60 px-1.5 py-0.5">构建: {m.params.constructRange}</span>}
                  {m.params.host && <span className="rounded bg-muted/60 px-1.5 py-0.5">宿主: {m.params.host}</span>}
                  {m.params.detergent && <span className="rounded bg-muted/60 px-1.5 py-0.5">去垢剂: {m.params.detergent}</span>}
                  {m.params.buffer && <span className="rounded bg-muted/60 px-1.5 py-0.5">缓冲液: {m.params.buffer}</span>}
                  {m.params.yieldMgPerL && <span className="rounded bg-muted/60 px-1.5 py-0.5">产率: {m.params.yieldMgPerL}</span>}
                  {m.params.resolutionA && <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 font-mono text-emerald-700 dark:text-emerald-300">{m.params.resolutionA} Å</span>}
                </div>
              )}
              {m.notes && <p className="mt-1.5 whitespace-pre-wrap leading-relaxed text-foreground/85">{m.notes}</p>}
              {m.lessonsLearned && (
                <div className="mt-1.5 rounded bg-amber-500/[0.08] px-2.5 py-1.5 text-[11.5px] text-amber-800 dark:text-amber-300">
                  <b>复盘/避坑：</b>{m.lessonsLearned}
                </div>
              )}
            </div>
          ))}
        {detail.milestones.length === 0 && (
          <div className="rounded-lg border border-dashed border-border py-8 text-center text-xs text-muted-foreground">
            暂无实验节点记录，点击上方 SOP 快捷模板或「记录实验」开始记录。
          </div>
        )}
      </div>
    </div>
  )
}
