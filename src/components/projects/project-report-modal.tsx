'use client'

import { useCallback, useEffect, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  Check,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  Globe,
  LoaderCircle,
  Printer,
  Send,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { getLlmEngineOverride } from '@/components/eval/api'

export function ProjectReportModal({
  open,
  projectId,
  projectCode,
  projectName,
  onClose,
  onPublished,
}: {
  open: boolean
  projectId: string | null
  projectCode: string
  projectName: string
  onClose: () => void
  onPublished?: () => void
}) {
  const [tabMode, setTabMode] = useState<'client_weekly' | 'internal' | 'diagnosis'>('client_weekly')
  const [rangeDays, setRangeDays] = useState<7 | 14 | 30 | 0>(7)
  const [sanitizeForClient, setSanitizeForClient] = useState(true)
  const [nextPlanNote, setNextPlanNote] = useState('')
  const [periodLabel, setPeriodLabel] = useState('')
  const [markdown, setMarkdown] = useState('')
  const [loading, setLoading] = useState(false)
  const [aiLoading, setAiLoading] = useState<'weekly' | 'diagnosis' | null>(null)
  const [publishing, setPublishing] = useState(false)
  const [publishedMsg, setPublishedMsg] = useState<string | null>(null)
  const [exportingHtml, setExportingHtml] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [viewRaw, setViewRaw] = useState(false)
  const [copied, setCopied] = useState(false)
  const [reportLabel, setReportLabel] = useState('客户进展周报（融合构建体 · 里程碑 · Genius 实况）')

  const fetchBaseReport = useCallback(
    async (mode: 'client_weekly' | 'internal', days: number, sanitize: boolean) => {
      if (!projectId) return
      setLoading(true)
      setError(null)
      setNotice(null)
      setPublishedMsg(null)
      try {
        const qs = mode === 'client_weekly'
          ? `?mode=client_weekly&rangeDays=${days}&sanitize=${sanitize ? '1' : '0'}`
          : ''
        const data = await fetch(`/api/projects/${encodeURIComponent(projectId)}/report${qs}`).then(r => r.json())
        if (data?.ok) {
          setMarkdown(data.markdown || '')
          setPeriodLabel(data.periodLabel || '')
          setReportLabel(
            mode === 'client_weekly'
              ? `客户进展周报 · ${data.periodLabel || (days > 0 ? `近 ${days} 天` : '全周期')}${sanitize ? '（已对外脱敏）' : '（含内部复盘）'}`
              : '完整内部结构化项目档案（实时生成）',
          )
        } else {
          setError(data?.error || '生成失败')
        }
      } catch {
        setError('网络请求异常')
      } finally {
        setLoading(false)
      }
    },
    [projectId],
  )

  useEffect(() => {
    if (!open || !projectId) return
    if (tabMode === 'diagnosis') return
    void fetchBaseReport(tabMode, rangeDays, sanitizeForClient)
  }, [open, projectId, tabMode, rangeDays, sanitizeForClient, fetchBaseReport])

  if (!open || !projectId) return null

  async function handleAiPolish(mode: 'weekly' | 'diagnosis') {
    if (!projectId || aiLoading) return
    setAiLoading(mode)
    setError(null)
    setNotice(null)
    setPublishedMsg(null)
    if (mode === 'diagnosis') setTabMode('diagnosis')
    else setTabMode('client_weekly')
    try {
      const llm = getLlmEngineOverride()
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          rangeDays,
          sanitizeForClient,
          nextPlanNote: nextPlanNote.trim() || undefined,
          llm,
        }),
      }).then(r => r.json())
      if (res?.ok && res.markdown) {
        setMarkdown(res.markdown)
        if (res.periodLabel) setPeriodLabel(res.periodLabel)
        if (res.notice) setNotice(res.notice)
        setReportLabel(
          mode === 'weekly'
            ? res.fallback
              ? '规则汇总 · 客户进展周报（AI 引擎暂不可用已自动回退）'
              : 'AI 润色 · 客户进展周报（可直接发送客户）'
            : 'AI 诊断 · 技术瓶颈与下步实验建议',
        )
      } else {
        setError(res?.error || 'AI 生成失败')
      }
    } catch {
      setError('AI 生成请求异常')
    } finally {
      setAiLoading(null)
    }
  }

  async function handlePublishDeliverable() {
    if (!projectId || !markdown || publishing) return
    setPublishing(true)
    setError(null)
    try {
      const today = new Date().toISOString().slice(0, 10)
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'publish_deliverable',
          title: `客户进展周报（${today}）`,
          periodLabel: periodLabel || today,
          markdown,
        }),
      }).then(r => r.json())
      if (res?.ok) {
        setPublishedMsg('已归档至交付物清单，客户分享门户将同步展示')
        onPublished?.()
      } else {
        setError(res?.error || '归档交付物失败')
      }
    } catch {
      setError('归档请求异常')
    } finally {
      setPublishing(false)
    }
  }

  async function handleExportHtml(mode: 'download' | 'preview') {
    if (!projectId || !markdown || exportingHtml) return
    setExportingHtml(true)
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'export_html',
          rangeDays,
          sanitizeForClient,
          periodLabel,
          markdown,
        }),
      })
      if (!res.ok) {
        setError(mode === 'preview' ? '打开 A4 打印预览失败' : '导出 HTML 简报失败')
        return
      }
      const html = await res.text()
      const blob = new Blob([html], { type: 'text/html;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      if (mode === 'preview') {
        window.open(url, '_blank', 'noopener,noreferrer')
        setTimeout(() => URL.revokeObjectURL(url), 60_000)
        return
      }
      const a = document.createElement('a')
      a.href = url
      a.download = `${projectCode}-客户进展周报-${new Date().toISOString().slice(0, 10)}.html`
      a.click()
      URL.revokeObjectURL(url)
    } catch {
      setError(mode === 'preview' ? '打开打印预览请求异常' : '导出 HTML 请求异常')
    } finally {
      setExportingHtml(false)
    }
  }

  async function handleCopy() {
    if (!markdown) return
    await navigator.clipboard.writeText(markdown).catch(() => undefined)
    setCopied(true)
    setTimeout(() => setCopied(false), 1800)
  }

  function handleDownloadMd() {
    if (!markdown) return
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${projectCode}_周报_${new Date().toISOString().slice(0, 10)}.md`
    a.click()
    URL.revokeObjectURL(url)
  }

  function handleDownloadDocx() {
    if (!projectId) return
    window.open(`/api/projects/${encodeURIComponent(projectId)}/report?format=docx`, '_blank')
  }

  return (
    <div className="print-modal-root fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[2px]">
      <div className="te-card relative flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden shadow-2xl dark:bg-[#11141c]">
        {/* 顶部标题与导出工具栏 */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/75 bg-white/95 px-5 pt-4 pb-3 dark:bg-[#151821]/95 print:hidden">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-[#3b5bdb]/[0.08] text-[#3b5bdb] ring-1 ring-[#3b5bdb]/15 dark:bg-[#5c7cfa]/15 dark:text-[#91a7ff] dark:ring-[#5c7cfa]/25">
                <FileText className="size-3.5" />
              </span>
              <h3 className="truncate text-[14.5px] font-semibold tracking-tight">{projectCode} · {projectName}</h3>
            </div>
            <p className="mt-1 text-[11px] text-muted-foreground">{reportLabel}</p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleAiPolish('weekly')}
              disabled={Boolean(aiLoading) || loading}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#18181b] px-3 text-[11.5px] font-medium text-white shadow-[0_1px_2px_rgba(0,0,0,0.18),inset_0_1px_0_rgba(255,255,255,0.12)] transition hover:bg-[#27272a] disabled:opacity-50 dark:bg-[#4c6ef5] dark:hover:bg-[#5c7cfa] dark:shadow-[0_1px_2px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.18)]"
            >
              {aiLoading === 'weekly' ? <LoaderCircle className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
              AI 润色周报
            </button>
            <button
              type="button"
              onClick={() => void handlePublishDeliverable()}
              disabled={publishing || loading || Boolean(aiLoading) || !markdown}
              title="将当前周报归档为项目交付物，并同步展示在客户分享门户"
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/[0.07] px-2.5 text-[11.5px] font-medium text-emerald-700 transition hover:bg-emerald-500/15 disabled:opacity-45 dark:text-emerald-300"
            >
              {publishing ? <LoaderCircle className="size-3 animate-spin" /> : <Send className="size-3" />}
              同步交付物
            </button>
            <button
              type="button"
              onClick={() => void handleExportHtml('download')}
              disabled={exportingHtml || loading || !markdown}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-indigo-500/35 bg-indigo-500/[0.07] px-2.5 text-[11.5px] font-medium text-indigo-700 transition hover:bg-indigo-500/15 disabled:opacity-45 dark:text-indigo-300"
            >
              {exportingHtml ? <LoaderCircle className="size-3 animate-spin" /> : <Globe className="size-3" />}
              导出 HTML
            </button>
            <button
              type="button"
              onClick={handleDownloadDocx}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200/90 bg-white px-2.5 text-[11.5px] font-medium text-foreground transition hover:bg-slate-50 dark:border-white/10 dark:bg-white/[0.05]"
            >
              <FileSpreadsheet className="size-3 text-indigo-600" />
              Word
            </button>
            <button
              type="button"
              onClick={handleDownloadMd}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200/90 bg-white px-2 text-[11.5px] font-medium text-foreground transition hover:bg-slate-50 dark:border-white/10 dark:bg-white/[0.05]"
            >
              <Download className="size-3" />
              .md
            </button>
            <button
              type="button"
              onClick={() => void handleExportHtml('preview')}
              disabled={exportingHtml || loading || !markdown}
              title="在新标签页打开 A4 排版简报，支持一键打印或另存为 PDF"
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200/90 bg-white px-2 text-[11.5px] font-medium text-muted-foreground transition hover:bg-slate-50 hover:text-foreground disabled:opacity-45 dark:border-white/10 dark:bg-white/[0.05]"
            >
              <Printer className="size-3" />
              A4 PDF
            </button>
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200/90 bg-white px-2 text-[11.5px] font-medium text-muted-foreground transition hover:bg-slate-50 hover:text-foreground dark:border-white/10 dark:bg-white/[0.05]"
            >
              {copied ? <Check className="size-3 text-emerald-600" /> : <Copy className="size-3" />}
              {copied ? '已复制' : '复制'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground transition hover:bg-slate-100 hover:text-foreground dark:hover:bg-white/10"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>

        {/* 二级配置栏：模式切换 + 时间窗口 + 脱敏开关 + 下周计划补充 */}
        <div className="flex flex-wrap items-center gap-2.5 border-b border-slate-200/75 bg-[#f4f6fb]/90 px-5 py-2.5 text-[11.5px] dark:border-white/[0.07] dark:bg-white/[0.02] print:hidden">
          <div className="inline-flex rounded-xl border border-slate-200/80 bg-white/90 p-0.5 dark:border-white/[0.08] dark:bg-white/[0.04]">
            <button
              type="button"
              onClick={() => setTabMode('client_weekly')}
              className={cn(
                'rounded-lg px-2.5 py-1 font-medium transition',
                tabMode === 'client_weekly'
                  ? 'bg-indigo-500/12 font-semibold text-indigo-700 dark:text-indigo-300'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              客户进展周报
            </button>
            <button
              type="button"
              onClick={() => setTabMode('internal')}
              className={cn(
                'rounded-lg px-2.5 py-1 font-medium transition',
                tabMode === 'internal'
                  ? 'bg-indigo-500/12 font-semibold text-indigo-700 dark:text-indigo-300'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              完整内部档案
            </button>
            <button
              type="button"
              disabled={Boolean(aiLoading) || loading}
              onClick={() => void handleAiPolish('diagnosis')}
              className={cn(
                'inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium transition',
                tabMode === 'diagnosis'
                  ? 'bg-amber-500/15 font-semibold text-amber-700 dark:text-amber-300'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <Stethoscope className="size-3" />
              AI 瓶颈诊断
            </button>
          </div>

          {tabMode === 'client_weekly' && (
            <>
              <div className="inline-flex items-center gap-1 rounded-xl border border-slate-200/80 bg-white/90 p-0.5 dark:border-white/[0.08] dark:bg-white/[0.04]">
                {([
                  [7, '近 7 天'],
                  [14, '近 14 天'],
                  [30, '近 30 天'],
                  [0, '全周期'],
                ] as const).map(([days, lbl]) => (
                  <button
                    key={days}
                    type="button"
                    onClick={() => setRangeDays(days)}
                    className={cn(
                      'rounded-lg px-2 py-1 text-[11px] font-medium transition',
                      rangeDays === days
                        ? 'bg-teal-500/14 font-semibold text-teal-700 dark:text-teal-300'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200/80 bg-white/90 px-2.5 py-1 text-[11px] font-medium text-foreground/85 select-none dark:border-white/[0.08] dark:bg-white/[0.04]">
                <input
                  type="checkbox"
                  checked={sanitizeForClient}
                  onChange={e => setSanitizeForClient(e.target.checked)}
                  className="size-3.5 accent-indigo-600"
                />
                <ShieldCheck className="size-3.5 text-emerald-600" />
                <span>对外脱敏</span>
              </label>

              <input
                value={nextPlanNote}
                onChange={e => setNextPlanNote(e.target.value)}
                placeholder="补充下周重点计划（可选，点击 AI 润色周报生效）…"
                className="h-7 min-w-[200px] flex-1 rounded-lg border border-slate-200/85 bg-white px-2.5 text-[11px] outline-none focus:border-indigo-500/50 focus:ring-2 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/[0.05]"
              />
            </>
          )}

          <button
            type="button"
            onClick={() => setViewRaw(v => !v)}
            className={cn(
              'ml-auto h-7 rounded-lg border px-2.5 text-[11px] font-medium transition',
              viewRaw
                ? 'border-indigo-500/40 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300'
                : 'border-slate-200/85 bg-white text-muted-foreground hover:text-foreground dark:border-white/10 dark:bg-white/[0.04]',
            )}
          >
            {viewRaw ? '预览排版' : 'Markdown 源码'}
          </button>
        </div>

        {/* 打印/PDF 专用纸面抬头 */}
        <div className="mb-4 hidden items-end justify-between border-b border-[#d8dce3] pb-3 print:flex">
          <div>
            <div className="font-mono text-[9.5px] font-semibold tracking-[0.1em] text-[#3b5bdb] uppercase">
              TargetEval · Project Report
            </div>
            <div className="mt-0.5 text-[16px] font-semibold tracking-tight text-[#111318]">
              {projectCode} · {projectName}
            </div>
            <div className="mt-0.5 text-[10.5px] text-[#4b5563]">{reportLabel}</div>
          </div>
          <div className="text-right font-mono text-[10px] tabular-nums text-[#6b7280]">
            导出日期 {new Date().toISOString().slice(0, 10)}
          </div>
        </div>

        {/* 正文预览区 */}
        <div className="eval-scroll flex-1 overflow-y-auto px-6 py-5 print:overflow-visible print:px-0 print:py-0">
          {error && (
            <div className="mb-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-700 dark:text-rose-300 print:hidden">
              {error}
            </div>
          )}
          {notice && (
            <div className="mb-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-800 dark:text-amber-300 print:hidden">
              {notice}
            </div>
          )}
          {publishedMsg && (
            <div className="mb-3 flex items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs font-medium text-emerald-700 dark:text-emerald-300 print:hidden">
              <Check className="size-3.5" />
              <span>{publishedMsg}</span>
            </div>
          )}
          {loading || aiLoading ? (
            <div className="flex items-center justify-center gap-2 py-20 text-xs text-muted-foreground">
              <LoaderCircle className="size-4 animate-spin text-primary" />
              {aiLoading ? '正在调用 LLM 基于构建体、里程碑与 Genius 实况润色汇报…' : '正在汇总项目构建体、里程碑与 Genius 实况…'}
            </div>
          ) : viewRaw ? (
            <pre className="whitespace-pre-wrap rounded-xl border border-border bg-muted/30 p-4 font-mono text-xs leading-relaxed">
              {markdown}
            </pre>
          ) : (
            <div className="prose prose-sm dark:prose-invert max-w-none prose-table:text-xs prose-th:px-2.5 prose-td:px-2.5">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{markdown}</ReactMarkdown>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
