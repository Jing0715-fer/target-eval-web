'use client'

import { LoaderCircle, Sparkles } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { GeniusLeadAttachment, GeniusLeadItem } from './genius-sync-types'

export function GeniusSyncLeadsTab({
  leads,
  onlyEvalLeads,
  syncingId,
  onLeadEvalForm,
  onImportLead,
}: {
  leads: GeniusLeadItem[]
  onlyEvalLeads: boolean
  syncingId: string | null
  onLeadEvalForm: (lead: GeniusLeadItem, att: GeniusLeadAttachment) => void
  onImportLead: (lead: GeniusLeadItem) => void
}) {
  if (leads.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-slate-300/80 bg-slate-50/50 py-10 text-center text-xs text-muted-foreground dark:border-white/15 dark:bg-white/[0.02]">
        未找到匹配的 CRM 线索
      </div>
    )
  }

  const visibleLeads = onlyEvalLeads
    ? leads.filter(l => l.hasEvalForm || /evaluation|new_active|deep_solution|await_online/i.test(l.statusCode))
    : leads

  return (
    <div className="space-y-2.5">
      {visibleLeads.map(l => {
        const docxAtts = (l.attachments || []).filter(a => a.fileExtension === 'docx')
        return (
          <div key={l.leadId} className="rounded-xl border border-slate-200/80 bg-white p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition hover:border-indigo-300/60 dark:border-white/[0.08] dark:bg-white/[0.02]">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs font-semibold text-foreground">{l.organization || l.contactName || '未命名客户'}</span>
                  {l.contactName && <span className="text-[11px] text-muted-foreground">· {l.contactName}</span>}
                  <span
                    className={cn(
                      'rounded-full px-2 py-0.5 text-[10px] font-medium',
                      l.isWon
                        ? 'border border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : l.hasEvalForm
                          ? 'border border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                          : 'bg-slate-100 text-slate-600 dark:bg-white/10 dark:text-slate-300',
                    )}
                  >
                    {l.statusName}
                  </span>
                  {l.uniprots.map(u => (
                    <span key={u} className="rounded-full border border-indigo-500/20 bg-indigo-500/[0.08] px-2 py-0.5 font-mono text-[10px] font-medium text-indigo-700 dark:text-indigo-300">
                      {u}
                    </span>
                  ))}
                </div>
                {l.services.length > 0 && (
                  <p className="mt-1 text-[11px] text-muted-foreground">意向服务：{l.services.join('、')}</p>
                )}
                {l.remark && (
                  <p className="mt-1 text-[11px] text-foreground/80">备注：{l.remark}</p>
                )}
                {l.feasibilityExcerpt && (
                  <p className="mt-1 line-clamp-2 text-[11px] text-muted-foreground">{l.feasibilityExcerpt}</p>
                )}
                {docxAtts.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {docxAtts.map(att => (
                      <button
                        key={att.filePath}
                        type="button"
                        disabled={Boolean(syncingId)}
                        onClick={() => onLeadEvalForm(l, att)}
                        className="inline-flex h-6 items-center gap-1 rounded-full border border-indigo-500/30 bg-indigo-500/[0.08] px-2.5 text-[10.5px] font-medium text-indigo-700 transition hover:bg-indigo-500/15 disabled:opacity-50 dark:text-indigo-300"
                        title={`从 Genius 拉取《${att.fileName}》自动解析并开始靶点评估`}
                      >
                        {syncingId === `eval:${att.filePath}`
                          ? <LoaderCircle className="size-3 animate-spin" />
                          : <Sparkles className="size-3" />}
                        拉取评估表并开始评估：{att.fileName.slice(0, 32)}{att.fileName.length > 32 ? '…' : ''}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <button
                type="button"
                disabled={Boolean(syncingId)}
                onClick={() => onImportLead(l)}
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-slate-200/85 bg-white px-2.5 text-[11px] font-medium transition hover:bg-slate-50 disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.04]"
              >
                {syncingId === l.leadId && <LoaderCircle className="size-3 animate-spin" />}
                仅导入项目
              </button>
            </div>
          </div>
        )
      })}
    </div>
  )
}
