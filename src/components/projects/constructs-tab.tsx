'use client'

import { useEffect, useState } from 'react'
import { Copy, Pencil, Plus, Trash2, Wrench } from 'lucide-react'
import { CONSTRUCT_STATUSES } from '@/lib/projects/constants'
import { cn } from '@/lib/utils'
import { TroubleshootPanel } from './troubleshoot-panel'
import { CONSTRUCT_CLS, type ProjectConstructRow, type ProjectDetail } from './types'

export function ConstructsTab({
  detail,
  autoOpenTroubleshoot,
  onDetailUpdated,
  onNotice,
}: {
  detail: ProjectDetail
  autoOpenTroubleshoot?: number
  onDetailUpdated: (proj: ProjectDetail, msg?: string) => void
  onNotice: (msg: string) => void
}) {
  const [cFormOpen, setCFormOpen] = useState(false)
  const [troubleshootOpen, setTroubleshootOpen] = useState(false)
  const [editingConstructId, setEditingConstructId] = useState<string | null>(null)
  const [cName, setCName] = useState('')
  const [cTargetId, setCTargetId] = useState('')
  const [cRange, setCRange] = useState('')
  const [cMutation, setCMutation] = useState('')
  const [cVector, setCVector] = useState('')
  const [cTag, setCTag] = useState('')
  const [cHost, setCHost] = useState('')
  const [cStatus, setCStatus] = useState('designing')
  const [cExpr, setCExpr] = useState('')
  const [cSol, setCSol] = useState('')
  const [cNotes, setCNotes] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [expandedSeqIds, setExpandedSeqIds] = useState<Record<string, boolean>>({})

  useEffect(() => {
    setCFormOpen(false)
    setTroubleshootOpen(false)
    setEditingConstructId(null)
    setExpandedSeqIds({})
  }, [detail.id])

  useEffect(() => {
    if (autoOpenTroubleshoot && autoOpenTroubleshoot > 0) {
      setTroubleshootOpen(true)
    }
  }, [autoOpenTroubleshoot])

  function resetConstructForm() {
    setEditingConstructId(null)
    setCName('')
    setCTargetId(detail.targetIds[0] ?? '')
    setCRange('')
    setCMutation('')
    setCVector('')
    setCTag('')
    setCHost('')
    setCStatus('designing')
    setCExpr('')
    setCSol('')
    setCNotes('')
  }

  function startEditConstruct(c: ProjectConstructRow) {
    setEditingConstructId(c.id)
    setCName(c.name)
    setCTargetId(c.targetId ?? '')
    setCRange(c.range ?? '')
    setCMutation(c.mutation ?? '')
    setCVector(c.vector ?? '')
    setCTag(c.tag ?? '')
    setCHost(c.host ?? '')
    setCStatus(c.status)
    setCExpr(c.expressionLevel ?? '')
    setCSol(c.solubility ?? '')
    setCNotes(c.notes ?? '')
    setCFormOpen(true)
  }

  async function handleSaveConstruct(e: React.FormEvent) {
    e.preventDefault()
    if (!cName.trim() || submitting) return
    setSubmitting(true)
    try {
      const payload = {
        ...(editingConstructId ? { constructId: editingConstructId } : {}),
        name: cName,
        targetId: cTargetId,
        range: cRange,
        mutation: cMutation,
        vector: cVector,
        tag: cTag,
        host: cHost,
        status: cStatus,
        expressionLevel: cExpr,
        solubility: cSol,
        notes: cNotes,
      }
      const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}/constructs`, {
        method: editingConstructId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }).then(r => r.json())
      if (res?.ok && res.project) {
        const isEdit = Boolean(editingConstructId)
        resetConstructForm()
        setCFormOpen(false)
        onDetailUpdated(res.project as ProjectDetail, isEdit ? '构建体已更新并同步知识库' : '已新增构建体并同步知识库')
      }
    } finally {
      setSubmitting(false)
    }
  }

  async function handleConstructStatus(constructId: string, status: string) {
    const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}/constructs`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ constructId, status }),
    }).then(r => r.json()).catch(() => null)
    if (res?.ok && res.project) {
      onDetailUpdated(res.project as ProjectDetail)
    }
  }

  async function handleDeleteConstruct(constructId: string) {
    if (!confirm('确认删除该构建体记录？')) return
    const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}/constructs?constructId=${encodeURIComponent(constructId)}`, {
      method: 'DELETE',
    }).then(r => r.json()).catch(() => null)
    if (res?.ok && res.project) {
      onDetailUpdated(res.project as ProjectDetail, '已删除构建体并同步知识库')
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11.5px] text-[#7b8394] dark:text-[#868e9c]">
          集中追踪每个截短/突变构建体的载体、标签、表达量与淘汰原因，自动入库知识库供后续参考。
        </p>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setTroubleshootOpen(v => !v)}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-amber-500/[0.09] px-2.5 text-[12px] font-medium text-amber-800 ring-1 ring-amber-500/25 transition hover:bg-amber-500/[0.15] dark:bg-amber-500/12 dark:text-amber-300 dark:ring-amber-400/25"
          >
            <Wrench className="size-3.5" />
            {troubleshootOpen ? '收起故障诊断' : 'AI 故障诊断 / 二轮救场'}
          </button>
          <button
            type="button"
            onClick={() => {
              if (cFormOpen) { setCFormOpen(false); resetConstructForm() }
              else { resetConstructForm(); setCFormOpen(true) }
            }}
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg bg-[#18181b] px-3 text-[12px] font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_1px_2px_rgba(16,24,40,0.18)] transition hover:bg-[#27272a] dark:bg-[#4c6ef5] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_1px_3px_rgba(0,0,0,0.5)] dark:hover:bg-[#3b5bdb]"
          >
            <Plus className="size-3.5" />
            {cFormOpen ? '收起表单' : '新增构建体'}
          </button>
        </div>
      </div>

      {troubleshootOpen && (
        <TroubleshootPanel
          detail={detail}
          onDetailUpdated={onDetailUpdated}
          onClose={() => setTroubleshootOpen(false)}
        />
      )}

      {cFormOpen && (
        <form onSubmit={handleSaveConstruct} className="space-y-2.5 rounded-xl bg-[#f8f9fb] p-4 ring-1 ring-black/[0.06] dark:bg-[#0d0f15] dark:ring-white/[0.07]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[12.5px] font-semibold tracking-[-0.01em] text-[#111318] dark:text-[#f3f4f6]">
              {editingConstructId ? '编辑构建体' : '新增构建体设计'}
            </span>
            <div className="flex flex-wrap items-center gap-1 text-[10.5px]">
              <span className="text-[#7b8394] dark:text-[#868e9c]">常用体系：</span>
              {[
                { lbl: 'HEK293F · BacMam', vec: 'pEG BacMam', tag: 'C-TwinStrep-GFP', host: 'HEK293F' },
                { lbl: 'Sf9 · Bac-to-Bac', vec: 'pFastBac1', tag: 'N-His8-FLAG', host: 'Sf9' },
                { lbl: 'E. coli · SUMO', vec: 'pET28a-SUMO', tag: 'N-His6-SUMO', host: 'E. coli BL21(DE3)' },
              ].map(pr => (
                <button
                  key={pr.lbl}
                  type="button"
                  onClick={() => { setCVector(pr.vec); setCTag(pr.tag); setCHost(pr.host) }}
                  className="rounded-md bg-white px-2 py-0.5 font-medium text-[#4b5563] ring-1 ring-black/[0.07] transition hover:bg-[#eef2ff] hover:text-[#3b5bdb] hover:ring-[#3b5bdb]/25 dark:bg-[#151821] dark:text-[#b4bcc9] dark:ring-white/[0.08] dark:hover:bg-[#5c7cfa]/15 dark:hover:text-[#91a7ff]"
                >
                  {pr.lbl}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
            <input value={cName} onChange={e => setCName(e.target.value)} required placeholder="构建体编号/名称（如 FL-WT / ΔN30）*" className="h-8 rounded-lg bg-white px-2.5 text-[12px] text-[#111318] ring-1 ring-black/[0.08] outline-none focus:ring-2 focus:ring-[#3b5bdb]/35 dark:bg-[#151821] dark:text-[#f3f4f6] dark:ring-white/[0.09] sm:col-span-2" />
            <input value={cTargetId} onChange={e => setCTargetId(e.target.value)} placeholder="UniProt ID（选填）" className="h-8 rounded-lg bg-white px-2.5 font-mono text-[12px] text-[#111318] ring-1 ring-black/[0.08] outline-none focus:ring-2 focus:ring-[#3b5bdb]/35 dark:bg-[#151821] dark:text-[#f3f4f6] dark:ring-white/[0.09]" />
            <select value={cStatus} onChange={e => setCStatus(e.target.value)} className="h-8 rounded-lg bg-white px-2.5 text-[12px] text-[#111318] ring-1 ring-black/[0.08] outline-none focus:ring-2 focus:ring-[#3b5bdb]/35 dark:bg-[#151821] dark:text-[#f3f4f6] dark:ring-white/[0.09]">
              {CONSTRUCT_STATUSES.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <input value={cRange} onChange={e => setCRange(e.target.value)} placeholder="残基区间（如 25-680 aa）" className="h-8 rounded-lg bg-white px-2.5 text-[11.5px] text-[#111318] ring-1 ring-black/[0.08] outline-none focus:ring-2 focus:ring-[#3b5bdb]/35 dark:bg-[#151821] dark:text-[#f3f4f6] dark:ring-white/[0.09]" />
            <input value={cMutation} onChange={e => setCMutation(e.target.value)} placeholder="突变/截短（如 D166N / ΔLoop）" className="h-8 rounded-lg bg-white px-2.5 text-[11.5px] text-[#111318] ring-1 ring-black/[0.08] outline-none focus:ring-2 focus:ring-[#3b5bdb]/35 dark:bg-[#151821] dark:text-[#f3f4f6] dark:ring-white/[0.09]" />
            <input value={cVector} onChange={e => setCVector(e.target.value)} placeholder="载体（如 pEG BacMam / pET28a）" className="h-8 rounded-lg bg-white px-2.5 text-[11.5px] text-[#111318] ring-1 ring-black/[0.08] outline-none focus:ring-2 focus:ring-[#3b5bdb]/35 dark:bg-[#151821] dark:text-[#f3f4f6] dark:ring-white/[0.09]" />
            <input value={cTag} onChange={e => setCTag(e.target.value)} placeholder="纯化标签（如 C-TwinStrep-GFP）" className="h-8 rounded-lg bg-white px-2.5 text-[11.5px] text-[#111318] ring-1 ring-black/[0.08] outline-none focus:ring-2 focus:ring-[#3b5bdb]/35 dark:bg-[#151821] dark:text-[#f3f4f6] dark:ring-white/[0.09]" />
            <input value={cHost} onChange={e => setCHost(e.target.value)} placeholder="表达宿主（如 HEK293F / Sf9）" className="h-8 rounded-lg bg-white px-2.5 text-[11.5px] text-[#111318] ring-1 ring-black/[0.08] outline-none focus:ring-2 focus:ring-[#3b5bdb]/35 dark:bg-[#151821] dark:text-[#f3f4f6] dark:ring-white/[0.09]" />
            <input value={cExpr} onChange={e => setCExpr(e.target.value)} placeholder="表达量/产率（如 1.8 mg/L）" className="h-8 rounded-lg bg-white px-2.5 text-[11.5px] text-[#111318] ring-1 ring-black/[0.08] outline-none focus:ring-2 focus:ring-[#3b5bdb]/35 dark:bg-[#151821] dark:text-[#f3f4f6] dark:ring-white/[0.09]" />
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <input value={cSol} onChange={e => setCSol(e.target.value)} placeholder="可溶性/单分散性（如 FSEC 单峰）" className="h-8 rounded-lg bg-white px-2.5 text-[11.5px] text-[#111318] ring-1 ring-black/[0.08] outline-none focus:ring-2 focus:ring-[#3b5bdb]/35 dark:bg-[#151821] dark:text-[#f3f4f6] dark:ring-white/[0.09]" />
            <input value={cNotes} onChange={e => setCNotes(e.target.value)} placeholder="结论 / 优选或淘汰原因说明" className="h-8 rounded-lg bg-white px-2.5 text-[11.5px] text-[#111318] ring-1 ring-black/[0.08] outline-none focus:ring-2 focus:ring-[#3b5bdb]/35 dark:bg-[#151821] dark:text-[#f3f4f6] dark:ring-white/[0.09] sm:col-span-2" />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => { setCFormOpen(false); resetConstructForm() }} className="h-8 rounded-lg bg-white px-3 text-[12px] font-medium text-[#4b5563] ring-1 ring-black/[0.08] transition hover:bg-[#f2f3f6] dark:bg-white/[0.04] dark:text-[#b4bcc9] dark:ring-white/[0.08] dark:hover:bg-white/[0.08]">
              取消
            </button>
            <button type="submit" disabled={submitting} className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#18181b] px-3 text-[12px] font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_1px_2px_rgba(16,24,40,0.18)] transition hover:bg-[#27272a] disabled:opacity-50 dark:bg-[#4c6ef5] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_1px_3px_rgba(0,0,0,0.5)] dark:hover:bg-[#3b5bdb]">
              {editingConstructId ? '保存修改' : '保存并同步知识库'}
            </button>
          </div>
        </form>
      )}

      {detail.constructs.length === 0 ? (
        <div className="rounded-xl border border-dashed border-black/[0.1] bg-[#f8f9fb] py-10 text-center text-xs text-[#7b8394] dark:border-white/[0.1] dark:bg-[#0d0f15] dark:text-[#868e9c]">
          暂无构建体设计记录，点击右上角「新增构建体」开始追踪克隆与筛选矩阵。
        </div>
      ) : (
        <div className="space-y-2.5">
          {detail.constructs.map(c => (
            <div key={c.id} className="rounded-xl bg-white p-3.5 text-[12px] shadow-[0_1px_2px_rgba(16,24,40,0.04),0_2px_6px_-1px_rgba(16,24,40,0.03),0_0_0_1px_rgba(16,24,40,0.065)] transition dark:bg-[#151821] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.065),0_1px_3px_rgba(0,0,0,0.5),0_0_0_1px_rgba(255,255,255,0.075)]">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-[#111318] dark:text-[#f3f4f6]">{c.name}</span>
                {c.targetId && (
                  <span className="rounded-md bg-[#f2f3f6] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#374151] ring-1 ring-black/[0.05] dark:bg-white/[0.06] dark:text-[#d5dae3] dark:ring-white/[0.07]">{c.targetId}</span>
                )}
                {c.range && <span className="rounded-md bg-[#f6f7fa] px-1.5 py-0.5 font-mono text-[10.5px] text-[#4b5563] ring-1 ring-black/[0.045] dark:bg-white/[0.05] dark:text-[#c9cfd9] dark:ring-white/[0.06]">{c.range}</span>}
                {c.mutation && <span className="rounded-md bg-amber-500/[0.1] px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">{c.mutation}</span>}
                <div className="ml-auto flex items-center gap-1.5">
                  <select
                    value={c.status}
                    onChange={e => void handleConstructStatus(c.id, e.target.value)}
                    className={cn('h-6 rounded-md border px-2 text-[10.5px] font-medium outline-none', CONSTRUCT_CLS[c.status] ?? 'border-black/[0.08] bg-white dark:border-white/[0.1] dark:bg-[#151821]')}
                  >
                    {CONSTRUCT_STATUSES.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
                  </select>
                  <button type="button" onClick={() => startEditConstruct(c)} title="编辑构建体" className="inline-flex size-6 items-center justify-center rounded-md bg-white text-[#7b8394] ring-1 ring-black/[0.08] transition hover:bg-[#f2f3f6] hover:text-[#111318] dark:bg-white/[0.04] dark:text-[#868e9c] dark:ring-white/[0.08] dark:hover:bg-white/[0.08] dark:hover:text-white">
                    <Pencil className="size-3" />
                  </button>
                  <button type="button" onClick={() => void handleDeleteConstruct(c.id)} title="删除构建体" className="inline-flex size-6 items-center justify-center rounded-md bg-white text-[#7b8394] ring-1 ring-black/[0.08] transition hover:bg-rose-50 hover:text-rose-600 hover:ring-rose-500/25 dark:bg-white/[0.04] dark:text-[#868e9c] dark:ring-white/[0.08] dark:hover:bg-rose-500/15 dark:hover:text-rose-400">
                    <Trash2 className="size-3" />
                  </button>
                </div>
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] text-[#4b5563] dark:text-[#b4bcc9]">
                {c.vector && <span className="rounded-md bg-[#f6f7fa] px-2 py-0.5 font-mono text-[10.5px] ring-1 ring-black/[0.045] dark:bg-white/[0.05] dark:ring-white/[0.06]">载体: {c.vector}</span>}
                {c.tag && <span className="rounded-md bg-[#f6f7fa] px-2 py-0.5 font-mono text-[10.5px] ring-1 ring-black/[0.045] dark:bg-white/[0.05] dark:ring-white/[0.06]">标签: {c.tag}</span>}
                {c.host && <span className="rounded-md bg-[#f6f7fa] px-2 py-0.5 font-mono text-[10.5px] ring-1 ring-black/[0.045] dark:bg-white/[0.05] dark:ring-white/[0.06]">宿主: {c.host}</span>}
                {c.expressionLevel && <span className="rounded-md bg-emerald-500/[0.1] px-2 py-0.5 font-medium text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">表达: {c.expressionLevel}</span>}
                {c.solubility && <span className="rounded-md bg-teal-500/[0.1] px-2 py-0.5 font-medium text-teal-700 dark:bg-teal-500/15 dark:text-teal-300">可溶性: {c.solubility}</span>}
              </div>
              {c.sequence && (
                <div className="mt-2.5 rounded-lg bg-[#f8f9fb] px-3 py-2 ring-1 ring-black/[0.05] dark:bg-[#0d0f15] dark:ring-white/[0.06]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-[10.5px] text-[#7b8394] dark:text-[#868e9c]">
                      氨基酸序列：<strong className="font-semibold text-[#111318] dark:text-[#f3f4f6]">{c.sequence.length} aa</strong>
                      {!expandedSeqIds[c.id] && (
                        <span className="ml-2 text-[#4b5563] dark:text-[#b4bcc9]">
                          {c.sequence.slice(0, 40)}{c.sequence.length > 40 ? '…' : ''}
                        </span>
                      )}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setExpandedSeqIds(prev => ({ ...prev, [c.id]: !prev[c.id] }))}
                        className="inline-flex h-6 items-center gap-1 rounded-md bg-white px-2 text-[10.5px] font-medium text-[#374151] ring-1 ring-black/[0.07] transition hover:bg-[#f2f3f6] dark:bg-white/[0.05] dark:text-[#d5dae3] dark:ring-white/[0.08] dark:hover:bg-white/[0.09]"
                      >
                        {expandedSeqIds[c.id] ? '收起序列' : '展开完整序列'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(c.sequence || '').catch(() => undefined)
                          onNotice(`已复制 ${c.name} 完整序列（${c.sequence?.length ?? 0} aa）`)
                        }}
                        className="inline-flex h-6 items-center gap-1 rounded-md bg-[#3b5bdb]/[0.09] px-2 text-[10.5px] font-medium text-[#3b5bdb] transition hover:bg-[#3b5bdb]/[0.15] dark:bg-[#5c7cfa]/15 dark:text-[#91a7ff] dark:hover:bg-[#5c7cfa]/25"
                      >
                        <Copy className="size-2.5" />
                        复制完整序列
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const fasta = `>${c.name}${c.targetId ? `|${c.targetId}` : ''}\n${(c.sequence || '').replace(/(.{60})/g, '$1\n').trim()}`
                          void navigator.clipboard.writeText(fasta).catch(() => undefined)
                          onNotice(`已复制 ${c.name} FASTA 格式序列`)
                        }}
                        className="inline-flex h-6 items-center gap-1 rounded-md bg-white px-2 text-[10.5px] font-medium text-[#4b5563] ring-1 ring-black/[0.07] transition hover:bg-[#f2f3f6] hover:text-[#111318] dark:bg-white/[0.05] dark:text-[#b4bcc9] dark:ring-white/[0.08] dark:hover:bg-white/[0.09]"
                      >
                        FASTA
                      </button>
                    </div>
                  </div>
                  {expandedSeqIds[c.id] && (
                    <pre className="mt-2 max-h-48 overflow-y-auto whitespace-pre-wrap break-all rounded-md bg-white p-2.5 font-mono text-[10.5px] leading-relaxed text-[#1f2430] ring-1 ring-black/[0.05] select-all dark:bg-[#151821] dark:text-[#d5dae3] dark:ring-white/[0.06]">
                      {c.sequence}
                    </pre>
                  )}
                </div>
              )}
              {c.notes && <p className="mt-2 text-[11.5px] leading-relaxed text-[#374151] dark:text-[#d5dae3]">{c.notes}</p>}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
