'use client'

import { LoaderCircle } from 'lucide-react'
import type { PreviewFileTarget } from './genius-file-preview-modal'
import type { GeniusServiceItem } from './genius-sync-types'

export function GeniusSyncServicesTab({
  services,
  boundMap,
  activeProjectId,
  syncingId,
  previewKey,
  previewLoading,
  previewData,
  onTogglePreview,
  onImportService,
  onPreviewFile,
}: {
  services: GeniusServiceItem[]
  boundMap: Record<string, string | boolean>
  activeProjectId?: string | null
  syncingId: string | null
  previewKey: string | null
  previewLoading: boolean
  previewData: Record<string, unknown> | null
  onTogglePreview: (serviceId: string, orderId: string) => void
  onImportService: (svc: GeniusServiceItem, targetProjectId?: string) => void
  onPreviewFile: (file: PreviewFileTarget) => void
}) {
  if (services.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-slate-300/80 bg-slate-50/50 py-10 text-center text-xs text-muted-foreground dark:border-white/15 dark:bg-white/[0.02]">
        未找到匹配的 Genius 实验服务单
      </div>
    )
  }

  return (
    <div className="space-y-2.5">
      {services.map(s => {
        const isBound = Boolean(boundMap[s.serviceId])
        return (
          <div key={s.serviceId} className="rounded-xl border border-slate-200/80 bg-white p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition hover:border-indigo-300/60 dark:border-white/[0.08] dark:bg-white/[0.02]">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-mono text-[10px] font-semibold text-indigo-600 dark:text-indigo-300">{s.code}</span>
                  <span className="text-xs font-semibold text-foreground">{s.name}</span>
                  {s.category && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-white/10 dark:text-slate-300">{s.category}</span>}
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-white/10 dark:text-slate-300">{s.status}</span>
                  {isBound && (
                    <span className="rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                      已同步
                    </span>
                  )}
                </div>
                <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
                  {s.customer && <span>客户：{s.customer}{s.contactName && s.contactName !== s.customer ? ` (${s.contactName})` : ''}</span>}
                  {s.owner && <span>负责：{s.owner}</span>}
                  {s.experimentProjectCode && <span className="font-mono">研发项目：{s.experimentProjectCode}</span>}
                  {s.sampleCount > 0 && <span className="tabular-nums">样品：{s.sampleCount}</span>}
                  {s.nodeCount > 0 && <span className="tabular-nums">节点：{s.nodeCount}</span>}
                  {s.updatedAt && <span>更新：{s.updatedAt.slice(0, 10)}</span>}
                </div>
                {s.samples && s.samples.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[10px]">
                    <span className="text-muted-foreground">样品：</span>
                    {s.samples.slice(0, 5).map(sm => {
                      const meta = [sm.sampleType, sm.molecularWeight, sm.concentration].filter(Boolean).join(' · ')
                      const tip = [
                        sm.sampleName,
                        sm.sampleCode ? `编号: ${sm.sampleCode}` : '',
                        sm.sampleType ? `类型: ${sm.sampleType}` : '',
                        sm.molecularWeight ? `MW: ${sm.molecularWeight}` : '',
                        sm.concentration ? `浓度: ${sm.concentration}` : '',
                        sm.bufferComposition ? `缓冲液: ${sm.bufferComposition}` : '',
                      ].filter(Boolean).join('\n')
                      return (
                        <span
                          key={sm.sampleCode || sm.sampleName}
                          title={tip}
                          className="rounded-full border border-indigo-500/20 bg-indigo-500/[0.06] px-2 py-0.5 text-foreground"
                        >
                          <strong className="font-medium text-indigo-700 dark:text-indigo-300">{sm.sampleName}</strong>
                          {meta ? <span className="ml-1 text-muted-foreground">({meta})</span> : null}
                        </span>
                      )
                    })}
                    {s.samples.length > 5 && (
                      <span className="text-muted-foreground">等 {s.sampleCount} 个样品</span>
                    )}
                  </div>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onTogglePreview(s.serviceId, s.orderId)}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200/85 bg-white px-2 text-[11px] font-medium text-muted-foreground transition hover:bg-slate-50 hover:text-foreground dark:border-white/10 dark:bg-white/[0.04]"
                >
                  {previewKey === `service:${s.serviceId}` ? '收起预览' : '预览详情'}
                </button>
                {activeProjectId && (
                  <button
                    type="button"
                    disabled={Boolean(syncingId)}
                    onClick={() => onImportService(s, activeProjectId)}
                    className="inline-flex h-7 items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50/60 px-2 text-[11px] font-medium text-indigo-700 transition hover:bg-indigo-100/70 disabled:opacity-50 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-300"
                  >
                    {syncingId === s.serviceId && <LoaderCircle className="size-3 animate-spin" />}
                    同步到当前项目
                  </button>
                )}
                <button
                  type="button"
                  disabled={Boolean(syncingId)}
                  onClick={() => onImportService(s)}
                  className="inline-flex h-7 items-center gap-1 rounded-lg bg-[#18181b] px-2.5 text-[11px] font-medium text-white shadow-[0_1px_2px_rgba(0,0,0,0.18),inset_0_1px_0_rgba(255,255,255,0.12)] transition hover:bg-[#27272a] disabled:opacity-50 dark:bg-[#4c6ef5] dark:hover:bg-[#5c7cfa] dark:shadow-[0_1px_2px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.18)]"
                >
                  {syncingId === s.serviceId && <LoaderCircle className="size-3 animate-spin" />}
                  {isBound ? '增量更新' : '导入新项目'}
                </button>
              </div>
            </div>
            {previewKey === `service:${s.serviceId}` && (
              <div className="mt-2.5 rounded-xl border border-slate-200/75 bg-slate-50/70 p-3 text-[11px] dark:border-white/[0.08] dark:bg-white/[0.03]">
                {previewLoading ? (
                  <div className="flex items-center gap-1.5 text-muted-foreground">
                    <LoaderCircle className="size-3 animate-spin text-indigo-500" />
                    正在拉取合同、样品明细、步骤交付物与动态详情…
                  </div>
                ) : previewData ? (
                  <div className="space-y-2.5">
                    {Boolean(previewData.contract) && (() => {
                      const ct = previewData.contract as { contractNo: string; totalAmount: string; currency: string; companyName: string; signDateStart: string; salesName: string }
                      return (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-slate-200/75 bg-white px-2.5 py-1.5 text-[10.5px] dark:border-white/10 dark:bg-white/[0.04]">
                          <span className="font-semibold text-indigo-600 dark:text-indigo-300">合同 {ct.contractNo}</span>
                          {ct.totalAmount && <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400">{ct.currency} {Number(ct.totalAmount).toLocaleString()}</span>}
                          {ct.signDateStart && <span className="text-muted-foreground">签署：{ct.signDateStart}</span>}
                          {ct.salesName && <span className="text-muted-foreground">销售：{ct.salesName}</span>}
                          {ct.companyName && <span className="text-muted-foreground">{ct.companyName}</span>}
                        </div>
                      )
                    })()}

                    {Array.isArray(previewData.samples) && previewData.samples.length > 0 && (
                      <div>
                        <div className="mb-1 font-semibold text-foreground">样品明细（{previewData.samples.length}）：</div>
                        <div className="overflow-x-auto rounded-lg border border-slate-200/80 bg-white dark:border-white/[0.08] dark:bg-white/[0.02]">
                          <table className="w-full text-left text-[10px]">
                            <thead className="bg-slate-50/90 text-muted-foreground dark:bg-white/[0.04]">
                              <tr>
                                <th className="px-2 py-1.5 font-medium">样品名 / 编号</th>
                                <th className="px-2 py-1.5 font-medium">类型</th>
                                <th className="px-2 py-1.5 font-medium">MW</th>
                                <th className="px-2 py-1.5 font-medium">浓度 / 体积</th>
                                <th className="px-2 py-1.5 font-medium">缓冲液</th>
                                <th className="px-2 py-1.5 font-medium">保存条件</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200/60 dark:divide-white/[0.06]">
                              {(previewData.samples as Array<{ sampleCode: string; sampleName: string; sampleType: string; molecularWeight: string; concentration: string; volume: string; bufferComposition: string; preFreezeStorage: string }>).map((sm, si) => (
                                <tr key={si} className="transition hover:bg-indigo-500/[0.03]">
                                  <td className="px-2 py-1.5">
                                    <span className="font-medium text-indigo-700 dark:text-indigo-300">{sm.sampleName}</span>
                                    {sm.sampleCode && <span className="ml-1 font-mono text-[9px] text-muted-foreground">{sm.sampleCode}</span>}
                                  </td>
                                  <td className="px-2 py-1.5">{sm.sampleType || '—'}</td>
                                  <td className="px-2 py-1.5 font-mono tabular-nums">{sm.molecularWeight || '—'}</td>
                                  <td className="px-2 py-1.5">{[sm.concentration, sm.volume].filter(Boolean).join(' / ') || '—'}</td>
                                  <td className="px-2 py-1.5">{sm.bufferComposition || '—'}</td>
                                  <td className="px-2 py-1.5">{sm.preFreezeStorage || '—'}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}

                    {Array.isArray(previewData.nodes) && previewData.nodes.length > 0 && (
                      <div className="space-y-1">
                        <div className="font-semibold text-foreground">实验步骤与交付物（{previewData.nodes.length}）：</div>
                        {(previewData.nodes as Array<{ name: string; status: string; plannedDueDate?: string; actualDeliveredDate?: string; deliverables: Array<{ name: string; status: string; attachments?: PreviewFileTarget[] }> }>).map((n, ni) => (
                          <div key={ni} className="rounded-lg border border-slate-200/75 bg-white px-2.5 py-1.5 text-[10.5px] dark:border-white/[0.08] dark:bg-white/[0.04]">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-medium">{ni + 1}. {n.name} ({n.status})</span>
                              <span className="text-[10px] text-muted-foreground">
                                {n.plannedDueDate ? `预期 ${n.plannedDueDate}` : ''}
                                {n.actualDeliveredDate ? ` · 实际 ${n.actualDeliveredDate}` : ''}
                              </span>
                            </div>
                            {n.deliverables.length > 0 && (
                              <div className="mt-1 flex flex-wrap gap-1.5">
                                {n.deliverables.map((d, di) => (
                                  <span key={di} className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] dark:bg-white/10">
                                    {d.name} ({d.status})
                                    {(d.attachments ?? []).map((att, ai) => (
                                      <button
                                        key={ai}
                                        type="button"
                                        onClick={() => onPreviewFile(att)}
                                        className="ml-1 font-medium text-indigo-600 underline dark:text-indigo-300"
                                      >
                                        预览:{att.fileName.slice(0, 18)}
                                      </button>
                                    ))}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    {Array.isArray(previewData.reports) && previewData.reports.length > 0 && (
                      <div>
                        <span className="font-semibold text-foreground">结题/表征报告：</span>
                        {(previewData.reports as Array<{ title: string; version: string; status: string }>).map((r, ri) => (
                          <span key={ri} className="mr-1.5 inline-block rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                            {r.title} {r.version} ({r.status})
                          </span>
                        ))}
                      </div>
                    )}
                    {Array.isArray(previewData.feeds) && previewData.feeds.length > 0 && (
                      <div className="text-[10.5px] text-muted-foreground">
                        最新动态：{(previewData.feeds as Array<{ message: string; actor: string; createdAt: string }>)[0].message}（{(previewData.feeds as Array<{ actor: string }>)[0].actor || '系统'} · {(previewData.feeds as Array<{ createdAt: string }>)[0].createdAt}）
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="text-muted-foreground">暂无更多预览信息</div>
                )}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
