'use client'

import { useState } from 'react'
import dynamic from 'next/dynamic'
import {
  Activity,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Eye,
  FileCheck,
  FileText,
  FlaskConical,
  GitBranch,
  History,
  Image as ImageIcon,
  RefreshCw,
  ScrollText,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import type { ProjectGeniusMeta, ProjectGeniusServiceMeta } from '@/lib/projects/service'
import { MultiServicePanel } from './multi-service-panel'
import { GeniusStepGantt } from './genius-step-gantt'
import type { PreviewFileTarget } from './genius-file-preview-modal'

const GeniusReportViewer = dynamic(() => import('./genius-report-viewer').then(m => m.GeniusReportViewer), { ssr: false })
const GeniusFilePreviewModal = dynamic(() => import('./genius-file-preview-modal').then(m => m.GeniusFilePreviewModal), { ssr: false })

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'bmp'])

export function GeniusLiveTab({
  geniusMeta,
  geniusServiceId,
  selectedServiceCode,
  onSelectServiceCode,
  onPreviewFile,
  onRefreshService,
  refreshingServiceId,
  onRefreshAll,
  refreshingAll,
}: {
  geniusMeta: ProjectGeniusMeta | null | undefined
  geniusServiceId: string | null | undefined
  selectedServiceCode: string | null
  onSelectServiceCode: (code: string | null) => void
  onPreviewFile?: (target: PreviewFileTarget) => void
  onRefreshService?: (svc: ProjectGeniusServiceMeta) => void
  refreshingServiceId?: string | null
  onRefreshAll?: () => void
  refreshingAll?: boolean
}) {
  const [expandedReportId, setExpandedReportId] = useState<string | null>(null)
  const [showFeeds, setShowFeeds] = useState(false)
  const [localPreviewFile, setLocalPreviewFile] = useState<PreviewFileTarget | null>(null)
  const openPreview = (target: PreviewFileTarget) => {
    if (onPreviewFile) onPreviewFile(target)
    else setLocalPreviewFile(target)
  }

  const services = geniusMeta?.services ?? []
  const visibleServices = selectedServiceCode
    ? services.filter(s => s.code === selectedServiceCode)
    : services

  const contracts = visibleServices
    .map(svc => svc.contract)
    .filter((c): c is NonNullable<typeof c> => Boolean(c))
  const uniqueContracts = Array.from(new Map(contracts.map(c => [c.contractNo, c])).values())

  const allSamples = visibleServices.flatMap(svc =>
    (svc.samples ?? []).map(sm => ({ ...sm, serviceCode: svc.code })),
  )
  const allNodes = visibleServices.flatMap(svc =>
    (svc.nodes ?? []).map(n => ({ ...n, serviceCode: svc.code, serviceName: svc.name })),
  )
  const allMsRecords = visibleServices.flatMap(svc =>
    (svc.molecularSieveRecords ?? []).map(r => ({ ...r, serviceCode: svc.code })),
  )
  const allCryoReports = visibleServices.flatMap(svc =>
    (svc.cryoReports ?? []).map(cr => ({ ...cr, serviceCode: svc.code })),
  )
  const allReports = visibleServices.flatMap(svc =>
    (svc.reports ?? []).map(r => ({ ...r, serviceCode: svc.code })),
  )
  const allFeeds = visibleServices.flatMap(svc =>
    (svc.feeds ?? []).map(f => ({ ...f, serviceCode: svc.code })),
  )

  if (!geniusServiceId) {
    return (
      <div className="rounded-xl border border-dashed border-black/[0.1] bg-[#f8f9fb] py-10 text-center text-xs text-[#7b8394] dark:border-white/[0.1] dark:bg-[#0d0f15] dark:text-[#868e9c]">
        当前项目尚未绑定 Genius LIMS。请在上方单行绑定条粘贴 Genius 编号 / 链接，或点击「自动识别」即可拉取合同周期、实验步骤、样品明细与可预览的交付报告。
      </div>
    )
  }

  if (services.length === 0) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-black/[0.1] bg-[#f8f9fb] py-10 text-center text-xs text-[#7b8394] dark:border-white/[0.1] dark:bg-[#0d0f15] dark:text-[#868e9c]">
        <p>当前项目尚未缓存最新版 Genius 结构化快照（含合同周期、步骤交付附件与 SEC/冷冻制样报告）。</p>
        {onRefreshAll && (
          <button
            type="button"
            disabled={refreshingAll}
            onClick={onRefreshAll}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#18181b] px-3.5 text-[12px] font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_1px_2px_rgba(16,24,40,0.18)] transition hover:bg-[#27272a] disabled:opacity-50 dark:bg-[#4c6ef5] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_1px_3px_rgba(0,0,0,0.5)] dark:hover:bg-[#3b5bdb]"
          >
            <RefreshCw className={cn('size-3.5', refreshingAll && 'animate-spin')} />
            立即同步最新 Genius 实况
          </button>
        )}
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {/* 1. 多服务单聚合切换面板 */}
      <MultiServicePanel
        services={services}
        selectedCode={selectedServiceCode}
        onSelectCode={onSelectServiceCode}
        onRefreshService={onRefreshService}
        refreshingId={refreshingServiceId}
      />

      {/* 2. 合同信息卡 */}
      {uniqueContracts.length > 0 && (
        <div className="rounded-xl bg-[#f8f9fb] p-3.5 ring-1 ring-black/[0.05] dark:bg-[#0d0f15] dark:ring-white/[0.06]">
          <div className="mb-2.5 flex items-center gap-2 text-[12.5px] font-semibold tracking-[-0.01em] text-[#111318] dark:text-[#f3f4f6]">
            <span className="flex size-6 items-center justify-center rounded-md bg-[#3b5bdb]/[0.09] text-[#3b5bdb] dark:bg-[#5c7cfa]/15 dark:text-[#748ffc]">
              <ScrollText className="size-3.5" />
            </span>
            关联合同信息（{uniqueContracts.length}）
          </div>
          <div className="space-y-2">
            {uniqueContracts.map(ct => (
              <div key={ct.contractNo} className="rounded-xl bg-white p-3.5 text-[11.5px] shadow-[0_1px_2px_rgba(16,24,40,0.04),0_0_0_1px_rgba(16,24,40,0.06)] dark:bg-[#151821] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_1px_3px_rgba(0,0,0,0.5),0_0_0_1px_rgba(255,255,255,0.07)]">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-md bg-[#f2f3f6] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#1f2430] ring-1 ring-black/[0.05] dark:bg-white/[0.06] dark:text-[#e5e7eb] dark:ring-white/[0.07]">{ct.contractNo}</span>
                  {ct.totalAmount && (
                    <span className="rounded-md bg-emerald-500/[0.1] px-2 py-0.5 font-mono text-[10.5px] font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                      {ct.currency || 'CNY'} {Number(ct.totalAmount).toLocaleString()}
                    </span>
                  )}
                  {ct.status && <span className="rounded-md bg-[#f2f3f6] px-2 py-0.5 text-[10px] font-medium text-[#4b5563] dark:bg-white/[0.07] dark:text-[#c9cfd9]">{ct.status}</span>}
                  {ct.signDateStart && <span className="text-[#7b8394] dark:text-[#868e9c]">签署日期：{ct.signDateStart}</span>}
                  {ct.companyName && <span className="text-[#7b8394] dark:text-[#868e9c]">签约主体：{ct.companyName}</span>}
                </div>
                <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[#646b7a] dark:text-[#98a0b0]">
                  {ct.unitName && <span>客户单位：{ct.unitName}{ct.customerName ? ` (${ct.customerName})` : ''}</span>}
                  {ct.salesName && <span>销售：{ct.salesName}</span>}
                  {ct.operatorNames.length > 0 && <span>运营：{ct.operatorNames.join('、')}</span>}
                </div>
                {ct.serviceTypes && (
                  <div className="mt-2 whitespace-pre-line rounded-lg bg-[#f8f9fb] px-2.5 py-1.5 text-[10.5px] text-[#374151] ring-1 ring-black/[0.04] dark:bg-[#0d0f15] dark:text-[#c9cfd9] dark:ring-white/[0.05]">
                    {ct.serviceTypes}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 3. 合同周期步骤甘特图（预期交付 vs 实际交付图形化展示） */}
      {allNodes.length > 0 && <GeniusStepGantt nodes={allNodes} />}

      {/* 4. 按实验步骤归档结果（每个步骤下归档交付物、可预览文档/图片、SEC与冷冻制样记录） */}
      {allNodes.length > 0 && (
        <div className="rounded-xl bg-[#f8f9fb] p-3.5 ring-1 ring-black/[0.05] dark:bg-[#0d0f15] dark:ring-white/[0.06]">
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[12.5px] font-semibold tracking-[-0.01em] text-[#111318] dark:text-[#f3f4f6]">
              <span className="flex size-6 items-center justify-center rounded-md bg-teal-500/[0.1] text-teal-600 dark:bg-teal-500/15 dark:text-teal-400">
                <GitBranch className="size-3.5" />
              </span>
              按实验步骤归档交付结果（{allNodes.length} 个步骤）
            </div>
            <span className="text-[10.5px] text-[#8b92a2] dark:text-[#6f7785]">点击任意文档或图片可直接在线预览</span>
          </div>
          <div className="space-y-2.5">
            {allNodes.map((n, idx) => {
              const isDone = ['completed', 'done', 'delivered'].includes(n.status.toLowerCase())
              const isCryoStep = /冷冻|制样|cryo/i.test(n.name)
              const isSecStep = /预处理|分子筛|纯化|sec/i.test(n.name)
              const stepCryo = isCryoStep ? allCryoReports.filter(c => c.serviceCode === n.serviceCode) : []
              const stepSec = isSecStep ? allMsRecords.filter(r => r.serviceCode === n.serviceCode) : []

              return (
                <div key={`${n.serviceCode}-${n.id}-${idx}`} className="rounded-xl bg-white p-3.5 shadow-[0_1px_2px_rgba(16,24,40,0.04),0_0_0_1px_rgba(16,24,40,0.06)] dark:bg-[#151821] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_1px_3px_rgba(0,0,0,0.5),0_0_0_1px_rgba(255,255,255,0.07)]">
                  {/* 步骤头 */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex size-5 items-center justify-center rounded-full bg-[#f2f3f6] font-mono text-[10px] font-semibold text-[#1f2430] ring-1 ring-black/[0.05] dark:bg-white/[0.08] dark:text-[#f3f4f6] dark:ring-white/[0.08]">
                        {idx + 1}
                      </span>
                      {isDone
                        ? <CheckCircle2 className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                        : <Clock className="size-3.5 text-amber-500 dark:text-amber-400" />}
                      <span className="text-[12.5px] font-semibold text-[#111318] dark:text-[#f3f4f6]">{n.name}</span>
                      <span className="font-mono text-[10px] text-[#8b92a2] dark:text-[#767f8f]">{n.serviceCode}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                      {n.plannedDueDate && (
                        <span className="rounded-md bg-[#f2f3f6] px-2 py-0.5 font-mono font-medium text-[#4b5563] dark:bg-white/[0.06] dark:text-[#c9cfd9]">
                          预期交付：{n.plannedDueDate}
                        </span>
                      )}
                      {n.actualDeliveredDate && (
                        <span className={cn(
                          'rounded-md px-2 py-0.5 font-mono font-medium',
                          (n.varianceDays ?? 0) > 0
                            ? 'bg-rose-500/[0.1] text-rose-700 dark:bg-rose-500/15 dark:text-rose-300'
                            : 'bg-emerald-500/[0.1] text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
                        )}>
                          实际交付：{n.actualDeliveredDate}
                        </span>
                      )}
                      <span className={cn(
                        'rounded-md px-2 py-0.5 font-medium',
                        isDone ? 'bg-emerald-500/[0.1] text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300' : 'bg-amber-500/[0.1] text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
                      )}>
                        {n.status}
                      </span>
                    </div>
                  </div>
                  {n.cycleDescription && (
                    <p className="mt-1 text-[10.5px] text-[#7b8394] dark:text-[#868e9c]">合同周期条款：{n.cycleDescription}</p>
                  )}

                  {/* 该步骤下归档的交付物与附件（支持直接预览 PDF/DOCX/XLSX/图片） */}
                  {n.deliverables.length > 0 && (
                    <div className="mt-2.5 space-y-1.5">
                      {n.deliverables.map(d => (
                        <div key={d.id} className="rounded-lg bg-[#f8f9fb] px-3 py-2 text-[11px] ring-1 ring-black/[0.045] dark:bg-[#0d0f15] dark:ring-white/[0.055]">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5">
                              <FileCheck className="size-3.5 text-[#3b5bdb] dark:text-[#748ffc]" />
                              <span className="font-medium text-[#1f2430] dark:text-[#e5e7eb]">{d.name}</span>
                              {d.category && <span className="rounded bg-white px-1.5 py-0.5 text-[9.5px] text-[#646b7a] ring-1 ring-black/[0.06] dark:bg-white/[0.06] dark:text-[#b4bcc9] dark:ring-white/[0.07]">{d.category}</span>}
                            </div>
                            <span className="font-mono text-[10px] text-[#8b92a2] dark:text-[#767f8f]">
                              {d.status}{d.submittedAt || d.updatedAt ? ` · ${d.submittedAt || d.updatedAt}` : ''}
                            </span>
                          </div>
                          {d.attachments && d.attachments.length > 0 && (
                            <div className="mt-1.5 flex flex-wrap gap-1.5">
                              {d.attachments.map(att => {
                                const isImg = IMAGE_EXTS.has(att.fileExtension.toLowerCase())
                                return (
                                  <button
                                    key={att.id || att.filePath}
                                    type="button"
                                    onClick={() => openPreview({
                                      fileName: att.fileName,
                                      filePath: att.filePath,
                                      fileExtension: att.fileExtension,
                                      fileSize: att.fileSize,
                                    })}
                                    className="inline-flex items-center gap-1.5 rounded-md bg-[#3b5bdb]/[0.09] px-2 py-1 text-[10.5px] font-medium text-[#3b5bdb] transition hover:bg-[#3b5bdb]/[0.15] dark:bg-[#5c7cfa]/15 dark:text-[#91a7ff] dark:hover:bg-[#5c7cfa]/25"
                                  >
                                    {isImg ? <ImageIcon className="size-3" /> : <FileText className="size-3" />}
                                    <span className="max-w-[260px] truncate">{att.fileName}</span>
                                    <Eye className="size-3 shrink-0 opacity-75" />
                                  </button>
                                )
                              })}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* 归档至该步骤的冷冻制样报告摘要 */}
                  {stepCryo.length > 0 && (
                    <div className="mt-2 rounded-lg bg-teal-500/[0.06] px-2.5 py-1.5 text-[11px] ring-1 ring-teal-500/18 dark:bg-teal-500/[0.08] dark:ring-teal-400/20">
                      <div className="font-semibold text-teal-800 dark:text-teal-300">冷冻制样记录（{stepCryo.length} 份）</div>
                      {stepCryo.map(cr => (
                        <div key={cr.id} className="mt-0.5 text-[10.5px] text-[#646b7a] dark:text-[#98a0b0]">
                          • {cr.prepDate || '近期'} · {cr.boxCount} 盒 / {cr.sampleCount} 样 · 实验员：{cr.experimenter || '—'}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* 归档至该步骤的分子筛 / SEC 纯化记录 */}
                  {stepSec.length > 0 && (
                    <div className="mt-2 rounded-lg bg-[#3b5bdb]/[0.05] px-2.5 py-1.5 text-[11px] ring-1 ring-[#3b5bdb]/18 dark:bg-[#5c7cfa]/[0.08] dark:ring-[#5c7cfa]/20">
                      <div className="flex items-center gap-1 font-semibold text-[#3b5bdb] dark:text-[#91a7ff]">
                        <Activity className="size-3" />
                        分子筛 / SEC 记录（{stepSec.length} 份）
                      </div>
                      {stepSec.map(sr => (
                        <div key={sr.id} className="mt-1 space-y-1 text-[10.5px]">
                          <div className="text-[#646b7a] dark:text-[#98a0b0]">
                            • <strong className="font-medium text-[#111318] dark:text-[#f3f4f6]">{sr.title}</strong>
                            {sr.columnType ? ` · 柱型 ${sr.columnType}` : ''}
                            {sr.buffer ? ` · 缓冲液 ${sr.buffer}` : ''}
                            {sr.peakSummary ? ` · ${sr.peakSummary}` : ''}
                          </div>
                          {sr.attachments.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {sr.attachments.map(att => (
                                <button
                                  key={att.id || att.filePath}
                                  type="button"
                                  onClick={() => openPreview(att)}
                                  className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-0.5 text-[10px] font-medium text-[#3b5bdb] ring-1 ring-[#3b5bdb]/20 transition hover:bg-[#eef2ff] dark:bg-white/[0.06] dark:text-[#91a7ff] dark:ring-[#5c7cfa]/25"
                                >
                                  <Eye className="size-2.5" />
                                  {att.fileName}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* 5. 独立分子筛 / SEC 记录区（若步骤名未匹配到预处理步骤时兜底展示） */}
      {allMsRecords.length > 0 && !allNodes.some(n => /预处理|分子筛|纯化|sec/i.test(n.name)) && (
        <div className="rounded-xl bg-[#f8f9fb] p-3.5 ring-1 ring-black/[0.05] dark:bg-[#0d0f15] dark:ring-white/[0.06]">
          <div className="mb-2 flex items-center gap-2 text-[12.5px] font-semibold tracking-[-0.01em] text-[#111318] dark:text-[#f3f4f6]">
            <span className="flex size-6 items-center justify-center rounded-md bg-[#3b5bdb]/[0.09] text-[#3b5bdb] dark:bg-[#5c7cfa]/15 dark:text-[#748ffc]">
              <Activity className="size-3.5" />
            </span>
            分子筛 / SEC 报告与记录（{allMsRecords.length}）
          </div>
          <div className="space-y-2 text-[11px]">
            {allMsRecords.map(sr => (
              <div key={sr.id} className="rounded-xl bg-white p-3 shadow-[0_1px_2px_rgba(16,24,40,0.04),0_0_0_1px_rgba(16,24,40,0.06)] dark:bg-[#151821] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_1px_3px_rgba(0,0,0,0.5),0_0_0_1px_rgba(255,255,255,0.07)]">
                <div className="font-semibold text-[#111318] dark:text-[#f3f4f6]">{sr.title} {sr.recordedAt ? `(${sr.recordedAt})` : ''}</div>
                <div className="mt-0.5 text-[#646b7a] dark:text-[#98a0b0]">
                  {[sr.columnType, sr.buffer, sr.flowRate, sr.peakSummary].filter(Boolean).join(' · ') || '—'}
                </div>
                {sr.attachments.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {sr.attachments.map(att => (
                      <button
                        key={att.id || att.filePath}
                        type="button"
                        onClick={() => openPreview(att)}
                        className="inline-flex items-center gap-1 rounded-md bg-[#3b5bdb]/[0.09] px-2 py-0.5 text-[10.5px] font-medium text-[#3b5bdb] transition hover:bg-[#3b5bdb]/[0.15] dark:bg-[#5c7cfa]/15 dark:text-[#91a7ff] dark:hover:bg-[#5c7cfa]/25"
                      >
                        <Eye className="size-3" />
                        {att.fileName}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 6. 结构化样品明细表 */}
      <div className="rounded-xl bg-[#f8f9fb] p-3.5 ring-1 ring-black/[0.05] dark:bg-[#0d0f15] dark:ring-white/[0.06]">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[12.5px] font-semibold tracking-[-0.01em] text-[#111318] dark:text-[#f3f4f6]">
            <span className="flex size-6 items-center justify-center rounded-md bg-[#3b5bdb]/[0.09] text-[#3b5bdb] dark:bg-[#5c7cfa]/15 dark:text-[#748ffc]">
              <FlaskConical className="size-3.5" />
            </span>
            Genius 样品明细表（{allSamples.length}）
          </div>
          {allCryoReports.length > 0 && (
            <span className="text-[11px] text-[#7b8394] dark:text-[#868e9c]">
              冷冻制样记录 {allCryoReports.length} 份 · 最近 {allCryoReports[0].prepDate || '近期'}（{allCryoReports[0].boxCount} 盒 / {allCryoReports[0].sampleCount} 样 · {allCryoReports[0].experimenter || '—'}）
            </span>
          )}
        </div>
        {allSamples.length === 0 ? (
          <p className="text-[11px] text-[#7b8394] dark:text-[#868e9c]">当前服务单暂无详细样品信息单数据。</p>
        ) : (
          <div className="overflow-x-auto rounded-lg bg-white ring-1 ring-black/[0.06] dark:bg-[#151821] dark:ring-white/[0.07]">
            <table className="w-full text-left text-[11px]">
              <thead className="border-b border-black/[0.06] bg-[#f8f9fb] text-[10.5px] text-[#646b7a] dark:border-white/[0.07] dark:bg-[#11131a] dark:text-[#98a0b0]">
                <tr>
                  <th className="px-3 py-2 font-medium">样品名</th>
                  <th className="px-3 py-2 font-medium">类型</th>
                  <th className="px-3 py-2 font-medium">分子量</th>
                  <th className="px-3 py-2 font-medium">浓度 / 体积</th>
                  <th className="px-3 py-2 font-medium">缓冲液</th>
                  <th className="px-3 py-2 font-medium">保存条件</th>
                  <th className="px-3 py-2 font-medium">所属服务</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.045] dark:divide-white/[0.055]">
                {allSamples.map((sm, idx) => (
                  <tr key={`${sm.serviceCode}-${sm.sampleCode || sm.sampleName}-${idx}`} className="transition-colors hover:bg-[#f6f7fa] dark:hover:bg-white/[0.03]">
                    <td className="px-3 py-2">
                      <div className="font-semibold text-[#111318] dark:text-[#f3f4f6]">{sm.sampleName}</div>
                      {sm.sampleCode && <div className="font-mono text-[9.5px] text-[#8b92a2] dark:text-[#767f8f]">{sm.sampleCode}</div>}
                    </td>
                    <td className="px-3 py-2 text-[#4b5563] dark:text-[#c9cfd9]">{sm.sampleType || '—'}</td>
                    <td className="px-3 py-2 font-mono text-[#374151] dark:text-[#d5dae3]">{sm.molecularWeight || '—'}</td>
                    <td className="px-3 py-2 text-[#4b5563] dark:text-[#c9cfd9]">{[sm.concentration, sm.volume].filter(Boolean).join(' / ') || '—'}</td>
                    <td className="px-3 py-2 text-[#4b5563] dark:text-[#c9cfd9]">{sm.bufferComposition || '—'}</td>
                    <td className="px-3 py-2 text-[#4b5563] dark:text-[#c9cfd9]">{sm.preFreezeStorage || sm.longTermStorage || '—'}</td>
                    <td className="px-3 py-2 font-mono text-[10px] text-[#8b92a2] dark:text-[#767f8f]">{sm.serviceCode}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 7. Genius 结题/表征报告富内容预览 */}
      {allReports.length > 0 && (
        <div className="rounded-xl bg-[#f8f9fb] p-3.5 ring-1 ring-black/[0.05] dark:bg-[#0d0f15] dark:ring-white/[0.06]">
          <div className="mb-2.5 flex items-center gap-2 text-[12.5px] font-semibold tracking-[-0.01em] text-[#111318] dark:text-[#f3f4f6]">
            <span className="flex size-6 items-center justify-center rounded-md bg-teal-500/[0.1] text-teal-600 dark:bg-teal-500/15 dark:text-teal-400">
              <FileText className="size-3.5" />
            </span>
            Genius 结题与表征报告富预览（{allReports.length}）
          </div>
          <div className="space-y-2">
            {allReports.map(rep => {
              const isOpen = expandedReportId === rep.id
              return (
                <div key={rep.id} className="rounded-xl bg-white p-3.5 shadow-[0_1px_2px_rgba(16,24,40,0.04),0_0_0_1px_rgba(16,24,40,0.06)] dark:bg-[#151821] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_1px_3px_rgba(0,0,0,0.5),0_0_0_1px_rgba(255,255,255,0.07)]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[12.5px] font-semibold text-[#111318] dark:text-[#f3f4f6]">{rep.title}</span>
                        <span className="rounded-md bg-[#f2f3f6] px-1.5 py-0.5 font-mono text-[10px] text-[#4b5563] dark:bg-white/[0.07] dark:text-[#c9cfd9]">{rep.version}</span>
                        <span className="rounded-md bg-[#f2f3f6] px-1.5 py-0.5 text-[10px] text-[#4b5563] dark:bg-white/[0.07] dark:text-[#c9cfd9]">{rep.status}</span>
                        <span className="font-mono text-[10px] text-[#8b92a2] dark:text-[#767f8f]">{rep.serviceCode}</span>
                      </div>
                      {rep.summary && <p className="mt-1 text-[11px] text-[#646b7a] dark:text-[#98a0b0]">{rep.summary}</p>}
                    </div>
                    <button
                      type="button"
                      onClick={() => setExpandedReportId(isOpen ? null : rep.id)}
                      className="inline-flex h-7 items-center gap-1 rounded-md bg-[#3b5bdb]/[0.09] px-2.5 text-[11px] font-medium text-[#3b5bdb] transition hover:bg-[#3b5bdb]/[0.15] dark:bg-[#5c7cfa]/15 dark:text-[#91a7ff] dark:hover:bg-[#5c7cfa]/25"
                    >
                      {isOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
                      {isOpen ? '收起报告详情' : '展开报告与电镜图'}
                    </button>
                  </div>
                  {isOpen && <GeniusReportViewer reportId={rep.id} />}
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* 8. 系统流水动态（默认折叠） */}
      {allFeeds.length > 0 && (
        <div className="rounded-xl bg-[#f8f9fb] ring-1 ring-black/[0.05] dark:bg-[#0d0f15] dark:ring-white/[0.06]">
          <button
            type="button"
            onClick={() => setShowFeeds(v => !v)}
            className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-[12px] font-medium text-[#646b7a] transition hover:text-[#111318] dark:text-[#98a0b0] dark:hover:text-[#f3f4f6]"
          >
            <span className="inline-flex items-center gap-1.5">
              <History className="size-3.5" />
              Genius 系统流水动态（{allFeeds.length} 条，默认折叠减少噪音）
            </span>
            {showFeeds ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
          </button>
          {showFeeds && (
            <div className="divide-y divide-black/[0.045] border-t border-black/[0.06] px-3.5 py-1 dark:divide-white/[0.055] dark:border-white/[0.07]">
              {allFeeds.map((f, i) => (
                <div key={`${f.id}-${i}`} className="flex items-start justify-between gap-3 py-2 text-[11px]">
                  <div className="min-w-0">
                    <span className="text-[#1f2430] dark:text-[#e5e7eb]">{f.message}</span>
                    {f.actor && <span className="ml-2 text-[#8b92a2] dark:text-[#767f8f]">· {f.actor}</span>}
                  </div>
                  <span className="shrink-0 font-mono text-[10px] tabular-nums text-[#8b92a2] dark:text-[#767f8f]">{f.createdAt}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 通用文档 / 图片在线预览弹窗（仅未由父级接管且实际打开时按需挂载） */}
      {!onPreviewFile && localPreviewFile && (
        <GeniusFilePreviewModal file={localPreviewFile} onClose={() => setLocalPreviewFile(null)} />
      )}
    </div>
  )
}
