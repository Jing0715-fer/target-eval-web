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
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-medium text-[#7b8394] dark:text-[#868e9c]">SOP 快捷模板：</span>
          {MILESTONE_TEMPLATES.map(tpl => (
            <button
              key={tpl.label}
              type="button"
              onClick={() => applyMilestoneTemplate(tpl)}
              className="rounded-md bg-[#f6f7fa] px-2 py-0.5 text-[10.5px] font-medium text-[#4b5563] ring-1 ring-black/[0.06] transition hover:bg-[#eef2ff] hover:text-[#3b5bdb] hover:ring-[#3b5bdb]/25 dark:bg-white/[0.04] dark:text-[#b4bcc9] dark:ring-white/[0.07] dark:hover:bg-[#5c7cfa]/15 dark:hover:text-[#91a7ff]"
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
          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg bg-[#18181b] px-3 text-[12px] font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_1px_2px_rgba(16,24,40,0.18)] transition hover:bg-[#27272a] dark:bg-[#4c6ef5] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_1px_3px_rgba(0,0,0,0.5)] dark:hover:bg-[#3b5bdb]"
        >
          <Plus className="size-3.5" />
          {mFormOpen ? '收起表单' : '记录实验'}
        </button>
      </div>

      {mFormOpen && (
        <form onSubmit={handleSaveMilestone} className="space-y-2.5 rounded-xl bg-[#f8f9fb] p-4 ring-1 ring-black/[0.06] dark:bg-[#0d0f15] dark:ring-white/[0.07]">
          <div className="text-[12.5px] font-semibold tracking-[-0.01em] text-[#111318] dark:text-[#f3f4f6]">
            {editingMilestoneId ? '编辑实验节点' : '记录新实验节点（自动沉淀至知识库）'}
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
            <select value={mStage} onChange={e => setMStage(e.target.value)} className="h-8 rounded-lg bg-white px-2.5 text-[12px] text-[#111318] ring-1 ring-black/[0.08] outline-none focus:ring-2 focus:ring-[#3b5bdb]/35 dark:bg-[#151821] dark:text-[#f3f4f6] dark:ring-white/[0.09]">
              {PROJECT_STAGES.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
            <input value={mTitle} onChange={e => setMTitle(e.target.value)} required placeholder="节点标题（如 HEK293F 表达 + DDM 纯化）*" className="h-8 rounded-lg bg-white px-2.5 text-[12px] text-[#111318] ring-1 ring-black/[0.08] outline-none focus:ring-2 focus:ring-[#3b5bdb]/35 dark:bg-[#151821] dark:text-[#f3f4f6] dark:ring-white/[0.09] sm:col-span-2" />
            <select value={mStatus} onChange={e => setMStatus(e.target.value)} className="h-8 rounded-lg bg-white px-2.5 text-[12px] text-[#111318] ring-1 ring-black/[0.08] outline-none focus:ring-2 focus:ring-[#3b5bdb]/35 dark:bg-[#151821] dark:text-[#f3f4f6] dark:ring-white/[0.09]">
              {MILESTONE_STATUSES.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <input value={mConstruct} onChange={e => setMConstruct(e.target.value)} placeholder="构建区间（如 1-360 aa）" className="h-8 rounded-lg bg-white px-2.5 text-[11.5px] text-[#111318] ring-1 ring-black/[0.08] outline-none focus:ring-2 focus:ring-[#3b5bdb]/35 dark:bg-[#151821] dark:text-[#f3f4f6] dark:ring-white/[0.09]" />
            <input value={mHost} onChange={e => setMHost(e.target.value)} placeholder="表达宿主（如 Sf9 / HEK293F）" className="h-8 rounded-lg bg-white px-2.5 text-[11.5px] text-[#111318] ring-1 ring-black/[0.08] outline-none focus:ring-2 focus:ring-[#3b5bdb]/35 dark:bg-[#151821] dark:text-[#f3f4f6] dark:ring-white/[0.09]" />
            <input value={mDetergent} onChange={e => setMDetergent(e.target.value)} placeholder="去垢剂（如 0.01% GDN）" className="h-8 rounded-lg bg-white px-2.5 text-[11.5px] text-[#111318] ring-1 ring-black/[0.08] outline-none focus:ring-2 focus:ring-[#3b5bdb]/35 dark:bg-[#151821] dark:text-[#f3f4f6] dark:ring-white/[0.09]" />
            <input value={mBuffer} onChange={e => setMBuffer(e.target.value)} placeholder="缓冲液（如 20mM HEPES pH7.5）" className="h-8 rounded-lg bg-white px-2.5 text-[11.5px] text-[#111318] ring-1 ring-black/[0.08] outline-none focus:ring-2 focus:ring-[#3b5bdb]/35 dark:bg-[#151821] dark:text-[#f3f4f6] dark:ring-white/[0.09]" />
            <input value={mYield} onChange={e => setMYield(e.target.value)} placeholder="产率/纯度（如 1.2 mg/L）" className="h-8 rounded-lg bg-white px-2.5 text-[11.5px] text-[#111318] ring-1 ring-black/[0.08] outline-none focus:ring-2 focus:ring-[#3b5bdb]/35 dark:bg-[#151821] dark:text-[#f3f4f6] dark:ring-white/[0.09]" />
            <input value={mRes} onChange={e => setMRes(e.target.value)} placeholder="分辨率 Å（如 2.8）" className="h-8 rounded-lg bg-white px-2.5 text-[11.5px] text-[#111318] ring-1 ring-black/[0.08] outline-none focus:ring-2 focus:ring-[#3b5bdb]/35 dark:bg-[#151821] dark:text-[#f3f4f6] dark:ring-white/[0.09]" />
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <textarea value={mNotes} onChange={e => setMNotes(e.target.value)} rows={2} placeholder="实验过程记录（SEC 峰形、2D 分类、制样冰层等）" className="rounded-lg bg-white p-2.5 text-[12px] text-[#111318] ring-1 ring-black/[0.08] outline-none focus:ring-2 focus:ring-[#3b5bdb]/35 dark:bg-[#151821] dark:text-[#f3f4f6] dark:ring-white/[0.09]" />
            <textarea value={mLessons} onChange={e => setMLessons(e.target.value)} rows={2} placeholder="复盘 / 避坑经验（如易聚集原因、换去垢剂后改善…）" className="rounded-lg bg-white p-2.5 text-[12px] text-[#111318] ring-1 ring-black/[0.08] outline-none focus:ring-2 focus:ring-[#3b5bdb]/35 dark:bg-[#151821] dark:text-[#f3f4f6] dark:ring-white/[0.09]" />
          </div>
          <div className="flex items-center justify-between gap-2">
            <input value={mOwner} onChange={e => setMOwner(e.target.value)} placeholder="执行人（选填）" className="h-8 w-44 rounded-lg bg-white px-2.5 text-[11.5px] text-[#111318] ring-1 ring-black/[0.08] outline-none focus:ring-2 focus:ring-[#3b5bdb]/35 dark:bg-[#151821] dark:text-[#f3f4f6] dark:ring-white/[0.09]" />
            <div className="flex gap-2">
              <button type="button" onClick={() => { setMFormOpen(false); resetMilestoneForm() }} className="h-8 rounded-lg bg-white px-3 text-[12px] font-medium text-[#4b5563] ring-1 ring-black/[0.08] transition hover:bg-[#f2f3f6] dark:bg-white/[0.04] dark:text-[#b4bcc9] dark:ring-white/[0.08] dark:hover:bg-white/[0.08]">
                取消
              </button>
              <button type="submit" disabled={submitting} className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#18181b] px-3 text-[12px] font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_1px_2px_rgba(16,24,40,0.18)] transition hover:bg-[#27272a] disabled:opacity-50 dark:bg-[#4c6ef5] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_1px_3px_rgba(0,0,0,0.5)] dark:hover:bg-[#3b5bdb]">
                {editingMilestoneId ? '保存修改' : '保存并同步知识库'}
              </button>
            </div>
          </div>
        </form>
      )}

      {detail.milestones.some(m => m.title.startsWith('[Genius]')) && (
        <div className="flex items-center justify-between rounded-xl bg-[#f8f9fb] px-3.5 py-2 text-[11px] text-[#646b7a] ring-1 ring-black/[0.05] dark:bg-[#0d0f15] dark:text-[#98a0b0] dark:ring-white/[0.06]">
          <span>
            {showGeniusMilestones
              ? `当前显示全部实验记录（含 ${detail.milestones.filter(m => m.title.startsWith('[Genius]')).length} 条 Genius 自动同步记录）`
              : `已自动隐藏 ${detail.milestones.filter(m => m.title.startsWith('[Genius]')).length} 条 Genius 系统流水（可在「Genius 实况」标签查看）`}
          </span>
          <button
            type="button"
            onClick={onToggleShowGeniusMilestones}
            className="font-medium text-[#3b5bdb] hover:underline dark:text-[#748ffc]"
          >
            {showGeniusMilestones ? '隐藏 Genius 流水' : '显示 Genius 流水'}
          </button>
        </div>
      )}

      <div className="space-y-2.5">
        {detail.milestones
          .filter(m => showGeniusMilestones || !m.title.startsWith('[Genius]'))
          .map(m => (
            <div key={m.id} className="rounded-xl bg-white p-3.5 text-[12px] shadow-[0_1px_2px_rgba(16,24,40,0.04),0_2px_6px_-1px_rgba(16,24,40,0.03),0_0_0_1px_rgba(16,24,40,0.065)] transition dark:bg-[#151821] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.065),0_1px_3px_rgba(0,0,0,0.5),0_0_0_1px_rgba(255,255,255,0.075)]">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-md bg-[#f2f3f6] px-2 py-0.5 text-[10.5px] font-medium text-[#374151] ring-1 ring-black/[0.05] dark:bg-white/[0.06] dark:text-[#d5dae3] dark:ring-white/[0.07]">
                  {STAGE_MAP[m.stage]?.label ?? m.stage}
                </span>
                <span className="font-semibold text-[#111318] dark:text-[#f3f4f6]">{m.title}</span>
                <div className="ml-auto flex items-center gap-1.5">
                  <span className="font-mono text-[10.5px] tabular-nums text-[#8b92a2] dark:text-[#767f8f]">
                    {m.recordedAt || ''} {m.owner ? `· ${m.owner}` : ''}
                  </span>
                  <select
                    value={m.status}
                    onChange={e => void handleMilestoneStatus(m.id, e.target.value)}
                    className={cn('h-6 rounded-md border px-2 text-[10px] font-medium outline-none', MSTATUS_CLS[m.status] ?? 'border-black/[0.08] bg-white dark:border-white/[0.1] dark:bg-[#151821]')}
                  >
                    {MILESTONE_STATUSES.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
                  </select>
                  <button type="button" onClick={() => startEditMilestone(m)} title="编辑实验节点" className="inline-flex size-6 items-center justify-center rounded-md bg-white text-[#7b8394] ring-1 ring-black/[0.08] transition hover:bg-[#f2f3f6] hover:text-[#111318] dark:bg-white/[0.04] dark:text-[#868e9c] dark:ring-white/[0.08] dark:hover:bg-white/[0.08] dark:hover:text-white">
                    <Pencil className="size-3" />
                  </button>
                  <button type="button" onClick={() => void handleDeleteMilestone(m.id)} title="删除实验节点" className="inline-flex size-6 items-center justify-center rounded-md bg-white text-[#7b8394] ring-1 ring-black/[0.08] transition hover:bg-rose-50 hover:text-rose-600 hover:ring-rose-500/25 dark:bg-white/[0.04] dark:text-[#868e9c] dark:ring-white/[0.08] dark:hover:bg-rose-500/15 dark:hover:text-rose-400">
                    <Trash2 className="size-3" />
                  </button>
                </div>
              </div>
              {Object.values(m.params ?? {}).some(Boolean) && (
                <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] text-[#4b5563] dark:text-[#b4bcc9]">
                  {m.params.constructRange && <span className="rounded-md bg-[#f6f7fa] px-2 py-0.5 font-mono text-[10.5px] ring-1 ring-black/[0.045] dark:bg-white/[0.05] dark:ring-white/[0.06]">构建: {m.params.constructRange}</span>}
                  {m.params.host && <span className="rounded-md bg-[#f6f7fa] px-2 py-0.5 font-mono text-[10.5px] ring-1 ring-black/[0.045] dark:bg-white/[0.05] dark:ring-white/[0.06]">宿主: {m.params.host}</span>}
                  {m.params.detergent && <span className="rounded-md bg-[#f6f7fa] px-2 py-0.5 font-mono text-[10.5px] ring-1 ring-black/[0.045] dark:bg-white/[0.05] dark:ring-white/[0.06]">去垢剂: {m.params.detergent}</span>}
                  {m.params.buffer && <span className="rounded-md bg-[#f6f7fa] px-2 py-0.5 font-mono text-[10.5px] ring-1 ring-black/[0.045] dark:bg-white/[0.05] dark:ring-white/[0.06]">缓冲液: {m.params.buffer}</span>}
                  {m.params.yieldMgPerL && <span className="rounded-md bg-[#f6f7fa] px-2 py-0.5 font-mono text-[10.5px] ring-1 ring-black/[0.045] dark:bg-white/[0.05] dark:ring-white/[0.06]">产率: {m.params.yieldMgPerL}</span>}
                  {m.params.resolutionA && <span className="rounded-md bg-emerald-500/[0.1] px-2 py-0.5 font-mono text-[10.5px] font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">{m.params.resolutionA} Å</span>}
                </div>
              )}
              {m.notes && <p className="mt-2 whitespace-pre-wrap leading-relaxed text-[#374151] dark:text-[#d5dae3]">{m.notes}</p>}
              {m.lessonsLearned && (
                <div className="mt-2 rounded-lg bg-amber-500/[0.07] px-3 py-2 text-[11.5px] text-amber-800 ring-1 ring-amber-500/20 dark:bg-amber-500/[0.09] dark:text-amber-300 dark:ring-amber-400/20">
                  <strong className="font-semibold">复盘/避坑：</strong>{m.lessonsLearned}
                </div>
              )}
            </div>
          ))}
        {detail.milestones.length === 0 && (
          <div className="rounded-xl border border-dashed border-black/[0.1] bg-[#f8f9fb] py-10 text-center text-xs text-[#7b8394] dark:border-white/[0.1] dark:bg-[#0d0f15] dark:text-[#868e9c]">
            暂无实验节点记录，点击上方 SOP 快捷模板或「记录实验」开始记录。
          </div>
        )}
      </div>
    </div>
  )
}
