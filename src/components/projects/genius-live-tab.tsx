'use client'

import { useState } from 'react'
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
import { GeniusReportViewer } from './genius-report-viewer'
import { GeniusStepGantt } from './genius-step-gantt'
import { GeniusFilePreviewModal, type PreviewFileTarget } from './genius-file-preview-modal'

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'bmp'])

export function GeniusLiveTab({
  geniusMeta,
  geniusServiceId,
  selectedServiceCode,
  onSelectServiceCode,
  onRefreshService,
  refreshingServiceId,
  onRefreshAll,
  refreshingAll,
}: {
  geniusMeta: ProjectGeniusMeta | null | undefined
  geniusServiceId: string | null | undefined
  selectedServiceCode: string | null
  onSelectServiceCode: (code: string | null) => void
  onRefreshService?: (svc: ProjectGeniusServiceMeta) => void
  refreshingServiceId?: string | null
  onRefreshAll?: () => void
  refreshingAll?: boolean
}) {
  const [expandedReportId, setExpandedReportId] = useState<string | null>(null)
  const [showFeeds, setShowFeeds] = useState(false)
  const [previewFile, setPreviewFile] = useState<PreviewFileTarget | null>(null)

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
      <div className="rounded-xl border border-dashed border-border py-10 text-center text-xs text-muted-foreground">
        当前项目尚未绑定 Genius LIMS。请在上方单行绑定条粘贴 Genius 编号 / 链接，或点击「自动识别」即可拉取合同周期、实验步骤、样品明细与可预览的交付报告。
      </div>
    )
  }

  if (services.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2.5 rounded-xl border border-dashed border-border py-10 text-center text-xs text-muted-foreground">
        <p>当前项目尚未缓存最新版 Genius 结构化快照（含合同周期、步骤交付附件与 SEC/冷冻制样报告）。</p>
        {onRefreshAll && (
          <button
            type="button"
            disabled={refreshingAll}
            onClick={onRefreshAll}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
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
        <div className="rounded-xl border border-border bg-card p-3.5">
          <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold">
            <ScrollText className="size-3.5 text-primary" />
            关联合同信息（{uniqueContracts.length}）
          </div>
          <div className="space-y-2">
            {uniqueContracts.map(ct => (
              <div key={ct.contractNo} className="rounded-lg border border-border bg-background/60 p-2.5 text-[11px]">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono font-semibold text-primary">{ct.contractNo}</span>
                  {ct.totalAmount && (
                    <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono font-medium text-emerald-700 dark:text-emerald-400">
                      {ct.currency || 'CNY'} {Number(ct.totalAmount).toLocaleString()}
                    </span>
                  )}
                  {ct.status && <span className="rounded bg-muted px-1.5 py-0.5 text-[10px]">{ct.status}</span>}
                  {ct.signDateStart && <span className="text-muted-foreground">签署日期：{ct.signDateStart}</span>}
                  {ct.companyName && <span className="text-muted-foreground">签约主体：{ct.companyName}</span>}
                </div>
                <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-muted-foreground">
                  {ct.unitName && <span>客户单位：{ct.unitName}{ct.customerName ? ` (${ct.customerName})` : ''}</span>}
                  {ct.salesName && <span>销售：{ct.salesName}</span>}
                  {ct.operatorNames.length > 0 && <span>运营：{ct.operatorNames.join('、')}</span>}
                </div>
                {ct.serviceTypes && (
                  <div className="mt-1.5 whitespace-pre-line rounded bg-muted/30 px-2 py-1 text-[10.5px] text-foreground/85">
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
        <div className="rounded-xl border border-border bg-card p-3.5">
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold">
              <GitBranch className="size-3.5 text-primary" />
              按实验步骤归档交付结果（{allNodes.length} 个步骤）
            </div>
            <span className="text-[10.5px] text-muted-foreground">点击任意文档或图片可直接在线预览</span>
          </div>
          <div className="space-y-2.5">
            {allNodes.map((n, idx) => {
              const isDone = ['completed', 'done', 'delivered'].includes(n.status.toLowerCase())
              const isCryoStep = /冷冻|制样|cryo/i.test(n.name)
              const isSecStep = /预处理|分子筛|纯化|sec/i.test(n.name)
              const stepCryo = isCryoStep ? allCryoReports.filter(c => c.serviceCode === n.serviceCode) : []
              const stepSec = isSecStep ? allMsRecords.filter(r => r.serviceCode === n.serviceCode) : []

              return (
                <div key={`${n.serviceCode}-${n.id}-${idx}`} className="rounded-lg border border-border bg-background/60 p-3">
                  {/* 步骤头 */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex size-5 items-center justify-center rounded-full bg-primary/15 font-mono text-[10px] font-semibold text-primary">
                        {idx + 1}
                      </span>
                      {isDone
                        ? <CheckCircle2 className="size-3.5 text-emerald-600" />
                        : <Clock className="size-3.5 text-amber-500" />}
                      <span className="text-xs font-semibold">{n.name}</span>
                      <span className="font-mono text-[10px] text-muted-foreground">{n.serviceCode}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                      {n.plannedDueDate && (
                        <span className="rounded bg-blue-500/10 px-1.5 py-0.5 text-blue-700 dark:text-blue-300">
                          预期交付：{n.plannedDueDate}
                        </span>
                      )}
                      {n.actualDeliveredDate && (
                        <span className={cn(
                          'rounded px-1.5 py-0.5 font-medium',
                          (n.varianceDays ?? 0) > 0
                            ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                            : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400',
                        )}>
                          实际交付：{n.actualDeliveredDate}
                        </span>
                      )}
                      <span className={cn(
                        'rounded px-1.5 py-0.5 font-medium',
                        isDone ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400' : 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
                      )}>
                        {n.status}
                      </span>
                    </div>
                  </div>
                  {n.cycleDescription && (
                    <p className="mt-1 text-[10.5px] text-muted-foreground">合同周期条款：{n.cycleDescription}</p>
                  )}

                  {/* 该步骤下归档的交付物与附件（支持直接预览 PDF/DOCX/XLSX/图片） */}
                  {n.deliverables.length > 0 && (
                    <div className="mt-2 space-y-1.5">
                      {n.deliverables.map(d => (
                        <div key={d.id} className="rounded-md border border-border/80 bg-card px-2.5 py-2 text-[11px]">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5">
                              <FileCheck className="size-3.5 text-primary" />
                              <span className="font-medium">{d.name}</span>
                              {d.category && <span className="rounded bg-muted px-1 py-0.2 text-[9.5px]">{d.category}</span>}
                            </div>
                            <span className="text-[10px] text-muted-foreground">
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
                                    onClick={() => setPreviewFile({
                                      fileName: att.fileName,
                                      filePath: att.filePath,
                                      fileExtension: att.fileExtension,
                                      fileSize: att.fileSize,
                                    })}
                                    className="inline-flex items-center gap-1.5 rounded-md border border-primary/35 bg-primary/8 px-2 py-1 text-[10.5px] font-medium text-primary transition hover:bg-primary/15"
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
                    <div className="mt-2 rounded-md border border-cyan-500/25 bg-cyan-500/[0.05] px-2.5 py-1.5 text-[11px]">
                      <div className="font-medium text-cyan-800 dark:text-cyan-300">冷冻制样记录（{stepCryo.length} 份）</div>
                      {stepCryo.map(cr => (
                        <div key={cr.id} className="mt-0.5 text-[10.5px] text-muted-foreground">
                          • {cr.prepDate || '近期'} · {cr.boxCount} 盒 / {cr.sampleCount} 样 · 实验员：{cr.experimenter || '—'}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* 归档至该步骤的分子筛 / SEC 纯化记录 */}
                  {stepSec.length > 0 && (
                    <div className="mt-2 rounded-md border border-violet-500/25 bg-violet-500/[0.05] px-2.5 py-1.5 text-[11px]">
                      <div className="flex items-center gap-1 font-medium text-violet-800 dark:text-violet-300">
                        <Activity className="size-3" />
                        分子筛 / SEC 记录（{stepSec.length} 份）
                      </div>
                      {stepSec.map(sr => (
                        <div key={sr.id} className="mt-1 space-y-1 text-[10.5px]">
                          <div className="text-muted-foreground">
                            • <strong className="text-foreground">{sr.title}</strong>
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
                                  onClick={() => setPreviewFile(att)}
                                  className="inline-flex items-center gap-1 rounded border border-violet-500/35 bg-violet-500/10 px-2 py-0.5 text-[10px] font-medium text-violet-700 hover:bg-violet-500/20 dark:text-violet-300"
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
        <div className="rounded-xl border border-border bg-card p-3.5">
          <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold">
            <Activity className="size-3.5 text-primary" />
            分子筛 / SEC 报告与记录（{allMsRecords.length}）
          </div>
          <div className="space-y-2 text-[11px]">
            {allMsRecords.map(sr => (
              <div key={sr.id} className="rounded-lg border border-border bg-background/60 p-2.5">
                <div className="font-medium">{sr.title} {sr.recordedAt ? `(${sr.recordedAt})` : ''}</div>
                <div className="mt-0.5 text-muted-foreground">
                  {[sr.columnType, sr.buffer, sr.flowRate, sr.peakSummary].filter(Boolean).join(' · ') || '—'}
                </div>
                {sr.attachments.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {sr.attachments.map(att => (
                      <button
                        key={att.id || att.filePath}
                        type="button"
                        onClick={() => setPreviewFile(att)}
                        className="inline-flex items-center gap-1 rounded border border-primary/35 bg-primary/10 px-2 py-0.5 text-[10.5px] text-primary hover:bg-primary/20"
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
      <div className="rounded-xl border border-border bg-card p-3.5">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold">
            <FlaskConical className="size-3.5 text-primary" />
            Genius 样品明细表（{allSamples.length}）
          </div>
          {allCryoReports.length > 0 && (
            <span className="text-[11px] text-muted-foreground">
              冷冻制样记录 {allCryoReports.length} 份 · 最近 {allCryoReports[0].prepDate || '近期'}（{allCryoReports[0].boxCount} 盒 / {allCryoReports[0].sampleCount} 样 · {allCryoReports[0].experimenter || '—'}）
            </span>
          )}
        </div>
        {allSamples.length === 0 ? (
          <p className="text-[11px] text-muted-foreground">当前服务单暂无详细样品信息单数据。</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-left text-[11px]">
              <thead className="bg-muted/40 text-muted-foreground">
                <tr>
                  <th className="px-2.5 py-1.5 font-medium">样品名</th>
                  <th className="px-2.5 py-1.5 font-medium">类型</th>
                  <th className="px-2.5 py-1.5 font-medium">分子量</th>
                  <th className="px-2.5 py-1.5 font-medium">浓度 / 体积</th>
                  <th className="px-2.5 py-1.5 font-medium">缓冲液</th>
                  <th className="px-2.5 py-1.5 font-medium">保存条件</th>
                  <th className="px-2.5 py-1.5 font-medium">所属服务</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {allSamples.map((sm, idx) => (
                  <tr key={`${sm.serviceCode}-${sm.sampleCode || sm.sampleName}-${idx}`} className="hover:bg-accent/30">
                    <td className="px-2.5 py-1.5">
                      <div className="font-medium text-primary">{sm.sampleName}</div>
                      {sm.sampleCode && <div className="font-mono text-[9.5px] text-muted-foreground">{sm.sampleCode}</div>}
                    </td>
                    <td className="px-2.5 py-1.5">{sm.sampleType || '—'}</td>
                    <td className="px-2.5 py-1.5 font-mono">{sm.molecularWeight || '—'}</td>
                    <td className="px-2.5 py-1.5">{[sm.concentration, sm.volume].filter(Boolean).join(' / ') || '—'}</td>
                    <td className="px-2.5 py-1.5">{sm.bufferComposition || '—'}</td>
                    <td className="px-2.5 py-1.5">{sm.preFreezeStorage || sm.longTermStorage || '—'}</td>
                    <td className="px-2.5 py-1.5 font-mono text-[10px] text-muted-foreground">{sm.serviceCode}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 7. Genius 结题/表征报告富内容预览 */}
      {allReports.length > 0 && (
        <div className="rounded-xl border border-border bg-card p-3.5">
          <div className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold">
            <FileText className="size-3.5 text-primary" />
            Genius 结题与表征报告富预览（{allReports.length}）
          </div>
          <div className="space-y-2">
            {allReports.map(rep => {
              const isOpen = expandedReportId === rep.id
              return (
                <div key={rep.id} className="rounded-lg border border-border bg-background/60 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-semibold">{rep.title}</span>
                        <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px]">{rep.version}</span>
                        <span className="rounded bg-muted px-1.5 py-0.5 text-[10px]">{rep.status}</span>
                        <span className="font-mono text-[10px] text-muted-foreground">{rep.serviceCode}</span>
                      </div>
                      {rep.summary && <p className="mt-0.5 text-[11px] text-muted-foreground">{rep.summary}</p>}
                    </div>
                    <button
                      type="button"
                      onClick={() => setExpandedReportId(isOpen ? null : rep.id)}
                      className="inline-flex h-7 items-center gap-1 rounded-md border border-primary/40 bg-primary/10 px-2.5 text-[11px] font-medium text-primary hover:bg-primary/20"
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
        <div className="rounded-xl border border-border bg-card">
          <button
            type="button"
            onClick={() => setShowFeeds(v => !v)}
            className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            <span className="inline-flex items-center gap-1.5">
              <History className="size-3.5" />
              Genius 系统流水动态（{allFeeds.length} 条，默认折叠减少噪音）
            </span>
            {showFeeds ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
          </button>
          {showFeeds && (
            <div className="divide-y divide-border border-t border-border px-3.5 py-1">
              {allFeeds.map((f, i) => (
                <div key={`${f.id}-${i}`} className="flex items-start justify-between gap-3 py-2 text-[11px]">
                  <div className="min-w-0">
                    <span className="text-foreground">{f.message}</span>
                    {f.actor && <span className="ml-2 text-muted-foreground">· {f.actor}</span>}
                  </div>
                  <span className="shrink-0 font-mono text-[10px] text-muted-foreground">{f.createdAt}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 通用文档 / 图片在线预览弹窗 */}
      <GeniusFilePreviewModal file={previewFile} onClose={() => setPreviewFile(null)} />
    </div>
  )
}
