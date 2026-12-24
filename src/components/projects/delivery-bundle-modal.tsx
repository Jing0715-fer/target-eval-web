'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileArchive,
  FileSpreadsheet,
  FileText,
  LoaderCircle,
  Paperclip,
  RefreshCw,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import type {
  DeliveryAttachmentCandidate,
  DeliveryReadinessReport,
} from '@/lib/projects/delivery-bundle'

const MAX_TOTAL_ATTACHMENT_BYTES = 80 * 1024 * 1024

interface BundlePreviewResponse {
  ok: boolean
  error?: string
  project?: {
    id: string
    code: string
    name: string
    stage: string
    clientOrg: string | null
  }
  readiness?: DeliveryReadinessReport
  attachments?: DeliveryAttachmentCandidate[]
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function parseFilenameFromHeader(header: string | null, fallback: string): string {
  if (!header) return fallback
  const utf8Match = header.match(/filename\*=UTF-8''([^;]+)/i)
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1].trim())
    } catch {
      // ignore decode error
    }
  }
  const plainMatch = header.match(/filename="?([^";]+)"?/i)
  if (plainMatch?.[1]) {
    try {
      return decodeURIComponent(plainMatch[1].trim())
    } catch {
      return plainMatch[1].trim()
    }
  }
  return fallback
}

export function DeliveryBundleModal({
  open,
  projectId,
  projectName,
  projectCode,
  onClose,
  onBundled,
}: {
  open: boolean
  projectId: string
  projectName: string
  projectCode: string
  onClose: () => void
  onBundled?: (msg: string) => void
}) {
  const [loading, setLoading] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [readiness, setReadiness] = useState<DeliveryReadinessReport | null>(null)
  const [attachments, setAttachments] = useState<DeliveryAttachmentCandidate[]>([])

  // 打包选项
  const [rangeDays, setRangeDays] = useState<number>(0)
  const [sanitizeForClient, setSanitizeForClient] = useState(true)
  const [includeHtmlReport, setIncludeHtmlReport] = useState(true)
  const [includeMarkdownReport, setIncludeMarkdownReport] = useState(true)
  const [includeDocxReport, setIncludeDocxReport] = useState(true)
  const [includeConstructCsv, setIncludeConstructCsv] = useState(true)
  const [includeMilestoneCsv, setIncludeMilestoneCsv] = useState(true)
  const [includeDeliverableCsv, setIncludeDeliverableCsv] = useState(true)
  const [selectedAttachments, setSelectedAttachments] = useState<string[]>([])

  const loadPreview = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/projects/${projectId}/delivery-bundle`, { cache: 'no-store' })
      const data = (await res.json().catch(() => null)) as BundlePreviewResponse | null
      if (!res.ok || !data?.ok || !data.readiness) {
        setError(data?.error || '获取交付前就绪度预检失败')
        return
      }
      setReadiness(data.readiness)
      const list = data.attachments ?? []
      setAttachments(list)
      // 默认勾选未超限且累计不超过 80MB 的附件
      const autoSelected: string[] = []
      let acc = 0
      for (const item of list) {
        if (item.tooLarge) continue
        if (acc + item.sizeBytes > MAX_TOTAL_ATTACHMENT_BYTES) continue
        autoSelected.push(item.storedName)
        acc += item.sizeBytes
      }
      setSelectedAttachments(autoSelected)
    } catch {
      setError('网络请求失败，请稍后重试')
    } finally {
      setLoading(false)
    }
  }, [projectId])

  useEffect(() => {
    if (!open) return
    void loadPreview()
  }, [open, loadPreview])

  const selectableAttachments = useMemo(
    () => attachments.filter(a => !a.tooLarge),
    [attachments],
  )

  const selectedAttachmentBytes = useMemo(() => {
    const map = new Map(attachments.map(a => [a.storedName, a.sizeBytes]))
    return selectedAttachments.reduce((sum, name) => sum + (map.get(name) ?? 0), 0)
  }, [attachments, selectedAttachments])

  const selectedCoreCount = useMemo(() => {
    return [
      includeHtmlReport,
      includeMarkdownReport,
      includeDocxReport,
      includeConstructCsv,
      includeMilestoneCsv,
      includeDeliverableCsv,
    ].filter(Boolean).length
  }, [
    includeHtmlReport,
    includeMarkdownReport,
    includeDocxReport,
    includeConstructCsv,
    includeMilestoneCsv,
    includeDeliverableCsv,
  ])

  const overTotalLimit = selectedAttachmentBytes > MAX_TOTAL_ATTACHMENT_BYTES

  if (!open) return null

  function toggleAttachment(storedName: string) {
    setSelectedAttachments(prev =>
      prev.includes(storedName) ? prev.filter(n => n !== storedName) : [...prev, storedName],
    )
  }

  function selectAllAttachments() {
    setSelectedAttachments(selectableAttachments.map(a => a.storedName))
  }

  function clearAttachments() {
    setSelectedAttachments([])
  }

  async function handleDownloadBundle() {
    setDownloading(true)
    setError(null)
    try {
      const res = await fetch(`/api/projects/${projectId}/delivery-bundle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rangeDays,
          sanitizeForClient,
          includeHtmlReport,
          includeMarkdownReport,
          includeDocxReport,
          includeConstructCsv,
          includeMilestoneCsv,
          includeDeliverableCsv,
          attachmentNames: selectedAttachments,
          logActivity: true,
        }),
      })
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null
        setError(data?.error || '生成交付包失败')
        return
      }
      const blob = await res.blob()
      const fallbackName = `${projectCode || 'project'}-delivery-bundle-${new Date().toISOString().slice(0, 10)}.zip`
      const filename = parseFilenameFromHeader(res.headers.get('Content-Disposition'), fallbackName)
      const fileCount = res.headers.get('X-Bundle-Files')
      const skippedCount = Number(res.headers.get('X-Bundle-Skipped') || '0')

      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = filename
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)

      const skippedHint = skippedCount > 0 ? `（另有 ${skippedCount} 个超限附件已在清单注明）` : ''
      onBundled?.(
        `已生成并下载项目交付包「${filename}」${fileCount ? `，含 ${fileCount} 个文件` : ''}${skippedHint}`,
      )
      onClose()
    } catch {
      setError('网络请求失败，未能完成交付包下载')
    } finally {
      setDownloading(false)
    }
  }

  const levelMeta =
    readiness?.level === 'ready'
      ? {
          label: '交付就绪',
          badgeClass:
            'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
          scoreClass: 'text-emerald-600 dark:text-emerald-400',
        }
      : readiness?.level === 'attention'
        ? {
            label: '建议复核',
            badgeClass:
              'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
            scoreClass: 'text-amber-600 dark:text-amber-400',
          }
        : {
            label: '待补齐项',
            badgeClass: 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300',
            scoreClass: 'text-rose-600 dark:text-rose-400',
          }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[3px]">
      <div className="relative flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border-0 bg-white shadow-[0_16px_48px_-12px_rgba(16,24,40,0.22),0_0_0_1px_rgba(16,24,40,0.08)] dark:bg-[#151821] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.07),0_20px_56px_-12px_rgba(0,0,0,0.75),0_0_0_1px_rgba(255,255,255,0.09)]">
        {/* 顶栏 */}
        <div className="flex items-center justify-between border-b border-border/75 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex size-8 items-center justify-center rounded-lg bg-[#3b5bdb]/[0.08] text-[#3b5bdb] ring-1 ring-[#3b5bdb]/15 dark:bg-[#5c7cfa]/15 dark:text-[#91a7ff] dark:ring-[#5c7cfa]/25">
              <FileArchive className="size-4" />
            </span>
            <div>
              <h3 className="text-sm font-semibold tracking-tight text-foreground">
                一键打包项目交付包 (.zip)
              </h3>
              <p className="text-[11px] text-muted-foreground">
                {projectCode ? `${projectCode} · ` : ''}
                {projectName}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadPreview()}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200/85 bg-white px-2.5 text-[11px] font-medium text-muted-foreground transition hover:bg-slate-50 hover:text-foreground disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.04]"
            >
              <RefreshCw className={cn('size-3', loading && 'animate-spin')} />
              重新预检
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

        {/* 主体滚动区 */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {error && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          {loading && !readiness ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-muted-foreground">
              <LoaderCircle className="size-4 animate-spin text-[#3b5bdb]" />
              正在执行交付前就绪度预检并扫描项目附件…
            </div>
          ) : (
            <>
              {/* 1. 交付前就绪度预检 */}
              {readiness && (
                <div className="rounded-xl border border-slate-200/85 bg-slate-50/70 p-3.5 dark:border-white/[0.08] dark:bg-white/[0.025]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div className="flex items-baseline gap-1">
                        <span
                          className={cn(
                            'text-2xl font-bold tracking-tight tabular-nums',
                            levelMeta.scoreClass,
                          )}
                        >
                          {readiness.score}
                        </span>
                        <span className="text-[11px] text-muted-foreground">/ 100</span>
                      </div>
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-semibold text-foreground">
                            交付前就绪度预检
                          </span>
                          <span
                            className={cn(
                              'rounded-full border px-2 py-0.5 text-[10px] font-medium',
                              levelMeta.badgeClass,
                            )}
                          >
                            {levelMeta.label}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          {readiness.summary}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {readiness.checks.map(check => (
                      <div
                        key={check.id}
                        className="flex items-start gap-2 rounded-lg border border-slate-200/75 bg-white/90 px-2.5 py-1.5 text-[11px] dark:border-white/[0.07] dark:bg-white/[0.03]"
                      >
                        {check.status === 'pass' ? (
                          <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                        ) : check.status === 'warn' ? (
                          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                        ) : (
                          <XCircle className="mt-0.5 size-3.5 shrink-0 text-rose-600 dark:text-rose-400" />
                        )}
                        <div className="min-w-0">
                          <div className="font-medium text-foreground">{check.label}</div>
                          <div className="truncate text-[10.5px] text-muted-foreground" title={check.detail}>
                            {check.detail}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* 2. 口径与时间范围 */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-slate-200/85 bg-white p-3 dark:border-white/[0.08] dark:bg-white/[0.02]">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-medium text-muted-foreground">报告周期：</span>
                  <div className="inline-flex rounded-lg border border-slate-200/80 bg-slate-100/75 p-0.5 dark:border-white/10 dark:bg-white/[0.04]">
                    {(
                      [
                        [0, '全周期'],
                        [7, '近 7 天'],
                        [14, '近 14 天'],
                        [30, '近 30 天'],
                      ] as const
                    ).map(([days, label]) => (
                      <button
                        key={days}
                        type="button"
                        onClick={() => setRangeDays(days)}
                        className={cn(
                          'rounded-md px-2.5 py-1 text-[11px] transition',
                          rangeDays === days
                            ? 'bg-white font-semibold text-[#3b5bdb] shadow-2xs ring-1 ring-[#3b5bdb]/15 dark:bg-white/15 dark:text-[#91a7ff]'
                            : 'font-medium text-muted-foreground hover:text-foreground',
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200/85 bg-slate-50/70 px-3 py-1.5 text-[11px] text-foreground transition hover:bg-slate-100/80 dark:border-white/10 dark:bg-white/[0.04]">
                  <input
                    type="checkbox"
                    checked={sanitizeForClient}
                    onChange={e => setSanitizeForClient(e.target.checked)}
                    className="size-3.5 accent-[#3b5bdb]"
                  />
                  <ShieldCheck className="size-3.5 text-[#3b5bdb] dark:text-[#91a7ff]" />
                  <span className="font-medium">
                    {sanitizeForClient ? '对外脱敏版（剥离路径与废弃项）' : '内部完整版（含全部构建体）'}
                  </span>
                </label>
              </div>

              {/* 3. 报告与结构化数据 */}
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <h4 className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                    <FileText className="size-3.5 text-[#3b5bdb] dark:text-[#91a7ff]" />
                    报告与结构化台账
                  </h4>
                  <span className="text-[10.5px] text-muted-foreground">
                    自动附带 00_README_交付说明.md 与 SHA-256 校验清单
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {[
                    {
                      checked: includeHtmlReport,
                      onChange: setIncludeHtmlReport,
                      icon: FileText,
                      title: '客户版 A4 进展简报 (.html)',
                      desc: '内置打印/存 PDF 工具栏，适合直接发客户',
                    },
                    {
                      checked: includeMarkdownReport,
                      onChange: setIncludeMarkdownReport,
                      icon: FileText,
                      title: '结构化进展文档 (.md)',
                      desc: '纯文本 Markdown，便于归档与二次编辑',
                    },
                    {
                      checked: includeDocxReport,
                      onChange: setIncludeDocxReport,
                      icon: FileText,
                      title: 'Word 正式汇报 (.docx)',
                      desc: '标准图文汇报文档，可直接用 Word 打开',
                    },
                    {
                      checked: includeConstructCsv,
                      onChange: setIncludeConstructCsv,
                      icon: FileSpreadsheet,
                      title: '构建体清单 (.csv)',
                      desc: 'UTF-8 BOM 编码，Excel 打开不乱码',
                    },
                    {
                      checked: includeMilestoneCsv,
                      onChange: setIncludeMilestoneCsv,
                      icon: FileSpreadsheet,
                      title: '里程碑节点台账 (.csv)',
                      desc: '完整阶段节点与实验进度记录',
                    },
                    {
                      checked: includeDeliverableCsv,
                      onChange: setIncludeDeliverableCsv,
                      icon: FileSpreadsheet,
                      title: '交付物台账 (.csv)',
                      desc: '交付物状态、分类与对外说明清单',
                    },
                  ].map(opt => {
                    const Icon = opt.icon
                    return (
                      <label
                        key={opt.title}
                        className={cn(
                          'flex cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2.5 transition',
                          opt.checked
                            ? 'border-[#3b5bdb]/30 bg-[#3b5bdb]/[0.03] dark:border-[#5c7cfa]/35 dark:bg-[#5c7cfa]/[0.08]'
                            : 'border-slate-200/80 bg-white hover:bg-slate-50/70 dark:border-white/[0.08] dark:bg-white/[0.02]',
                        )}
                      >
                        <input
                          type="checkbox"
                          checked={opt.checked}
                          onChange={e => opt.onChange(e.target.checked)}
                          className="mt-0.5 size-3.5 accent-[#3b5bdb]"
                        />
                        <Icon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-foreground">{opt.title}</div>
                          <div className="text-[10.5px] text-muted-foreground">{opt.desc}</div>
                        </div>
                      </label>
                    )
                  })}
                </div>
              </div>

              {/* 4. 项目附件材料 */}
              <div>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <h4 className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                    <Paperclip className="size-3.5 text-[#3b5bdb] dark:text-[#91a7ff]" />
                    项目附件材料（03_附件材料/）
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10.5px] font-medium tabular-nums text-muted-foreground dark:bg-white/10">
                      {selectedAttachments.length} / {attachments.length}
                    </span>
                  </h4>
                  {attachments.length > 0 && (
                    <div className="flex items-center gap-2 text-[11px]">
                      <span
                        className={cn(
                          'tabular-nums',
                          overTotalLimit
                            ? 'font-medium text-amber-600 dark:text-amber-400'
                            : 'text-muted-foreground',
                        )}
                      >
                        已选 {formatBytes(selectedAttachmentBytes)} / 80 MB 上限
                      </span>
                      <button
                        type="button"
                        onClick={selectAllAttachments}
                        className="text-[#3b5bdb] hover:underline dark:text-[#91a7ff]"
                      >
                        全选可用
                      </button>
                      <button
                        type="button"
                        onClick={clearAttachments}
                        className="text-muted-foreground hover:text-foreground hover:underline"
                      >
                        清空
                      </button>
                    </div>
                  )}
                </div>

                {attachments.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-200/90 px-4 py-5 text-center text-[11.5px] text-muted-foreground dark:border-white/10">
                    当前项目暂未上传本地附件，交付包将包含报告、CSV 台账与校验清单。
                  </div>
                ) : (
                  <div className="max-h-44 space-y-1.5 overflow-y-auto rounded-xl border border-slate-200/80 bg-slate-50/50 p-2 dark:border-white/[0.08] dark:bg-white/[0.02]">
                    {attachments.map(att => {
                      const checked = selectedAttachments.includes(att.storedName)
                      return (
                        <label
                          key={att.storedName}
                          className={cn(
                            'flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs transition',
                            att.tooLarge
                              ? 'cursor-not-allowed border-amber-500/20 bg-amber-500/[0.04] opacity-75'
                              : checked
                                ? 'cursor-pointer border-[#3b5bdb]/25 bg-white dark:border-[#5c7cfa]/30 dark:bg-white/[0.05]'
                                : 'cursor-pointer border-transparent bg-white/70 hover:bg-white dark:bg-white/[0.02] dark:hover:bg-white/[0.04]',
                          )}
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <input
                              type="checkbox"
                              disabled={att.tooLarge}
                              checked={checked}
                              onChange={() => toggleAttachment(att.storedName)}
                              className="size-3.5 shrink-0 accent-[#3b5bdb]"
                            />
                            <span className="truncate font-medium text-foreground" title={att.displayName}>
                              {att.displayName}
                            </span>
                            {att.ext && (
                              <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] uppercase text-muted-foreground dark:bg-white/10">
                                {att.ext.replace(/^\./, '')}
                              </span>
                            )}
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            {att.tooLarge && (
                              <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                                超 20MB 已跳过
                              </span>
                            )}
                            <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                              {formatBytes(att.sizeBytes)}
                            </span>
                          </div>
                        </label>
                      )
                    })}
                  </div>
                )}

                {overTotalLimit && (
                  <p className="mt-1.5 text-[11px] text-amber-600 dark:text-amber-400">
                    已选附件总大小超过 80 MB，后端打包时将按顺序截断并在 MANIFEST.json 中注明跳过的附件。
                  </p>
                )}
              </div>
            </>
          )}
        </div>

        {/* 底栏 */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/75 bg-slate-50/50 px-5 py-3 dark:border-white/[0.08] dark:bg-white/[0.02]">
          <div className="text-[11px] text-muted-foreground tabular-nums">
            预计打包：核心报告/台账 {selectedCoreCount} 项 + 附件 {selectedAttachments.length} 项 + README/MANIFEST
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-8 rounded-lg border border-slate-200/85 bg-white px-3 text-xs text-muted-foreground transition hover:bg-slate-50 dark:border-white/10 dark:bg-white/[0.04]"
            >
              取消
            </button>
            <button
              type="button"
              disabled={loading || downloading}
              onClick={() => void handleDownloadBundle()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#18181b] px-3.5 text-xs font-medium text-white shadow-[0_1px_2px_rgba(0,0,0,0.18),inset_0_1px_0_rgba(255,255,255,0.12)] transition hover:bg-[#27272a] disabled:opacity-50 dark:bg-[#4c6ef5] dark:hover:bg-[#5c7cfa] dark:shadow-[0_1px_2px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.18)]"
            >
              {downloading ? (
                <LoaderCircle className="size-3.5 animate-spin" />
              ) : (
                <Download className="size-3.5" />
              )}
              {downloading ? '正在生成交付包…' : '一键打包下载 (.zip)'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
