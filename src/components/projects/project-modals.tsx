'use client'

import { useEffect, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  Check,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  LoaderCircle,
  Printer,
  Sparkles,
  Stethoscope,
  X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { getLlmEngineOverride } from '@/components/eval/api'
import { PRIORITY_OPTIONS, PROJECT_STAGES } from '@/lib/projects/constants'

export interface ProjectFormValues {
  name: string
  clientOrg: string
  clientContact: string
  owner: string
  methodGoal: string
  priority: string
  stage: string
  targetIds: string
  startDate: string
  dueDate: string
  geniusCode: string
  summary: string
}

export function ProjectFormModal({
  open,
  mode,
  initial,
  submitting,
  onClose,
  onSubmit,
}: {
  open: boolean
  mode: 'create' | 'edit'
  initial?: Partial<ProjectFormValues>
  submitting: boolean
  onClose: () => void
  onSubmit: (values: ProjectFormValues) => Promise<void>
}) {
  const [name, setName] = useState('')
  const [clientOrg, setClientOrg] = useState('')
  const [clientContact, setClientContact] = useState('')
  const [owner, setOwner] = useState('')
  const [methodGoal, setMethodGoal] = useState('Cryo-EM')
  const [priority, setPriority] = useState('normal')
  const [stage, setStage] = useState('evaluating')
  const [targetIds, setTargetIds] = useState('')
  const [startDate, setStartDate] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [geniusCode, setGeniusCode] = useState('')
  const [summary, setSummary] = useState('')

  useEffect(() => {
    if (!open) return
    setName(initial?.name ?? '')
    setClientOrg(initial?.clientOrg ?? '')
    setClientContact(initial?.clientContact ?? '')
    setOwner(initial?.owner ?? '')
    setMethodGoal(initial?.methodGoal ?? 'Cryo-EM')
    setPriority(initial?.priority ?? 'normal')
    setStage(initial?.stage ?? 'evaluating')
    setTargetIds(initial?.targetIds ?? '')
    setStartDate(initial?.startDate ?? new Date().toISOString().slice(0, 10))
    setDueDate(initial?.dueDate ?? '')
    setGeniusCode(initial?.geniusCode ?? '')
    setSummary(initial?.summary ?? '')
  }, [open, initial])

  if (!open) return null

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]">
      <div className="w-full max-w-xl rounded-xl border border-border bg-background p-5 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold">
              {mode === 'edit' ? '编辑项目基础信息' : '新建结构解析项目'}
            </h3>
            <p className="text-[11px] text-muted-foreground">
              {mode === 'edit'
                ? '修改保存后将自动同步更新知识库项目档案'
                : '从立项评估到实验执行与交付全生命周期追踪，并自动同步知识库'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent"
          >
            <X className="size-4" />
          </button>
        </div>

        <form
          onSubmit={e => {
            e.preventDefault()
            if (!name.trim() || submitting) return
            void onSubmit({
              name,
              clientOrg,
              clientContact,
              owner,
              methodGoal,
              priority,
              stage,
              targetIds,
              startDate,
              dueDate,
              geniusCode,
              summary,
            })
          }}
          className="space-y-3 text-xs"
        >
          <div>
            <label className="mb-1 block font-medium">项目名称 *</label>
            <input
              value={name}
              onChange={e => setName(e.target.value)}
              required
              placeholder="如：EGFR 激酶域 Cryo-EM 复合物结构解析"
              className="h-8 w-full rounded-md border border-border bg-background px-2.5 outline-none focus:ring-2 focus:ring-ring/30"
            />
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block font-medium">客户 / 合作单位</label>
              <input
                value={clientOrg}
                onChange={e => setClientOrg(e.target.value)}
                placeholder="如：南方医科大学第三附属医院"
                className="h-8 w-full rounded-md border border-border bg-background px-2.5 outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium">客户联系人</label>
              <input
                value={clientContact}
                onChange={e => setClientContact(e.target.value)}
                placeholder="如：王老师"
                className="h-8 w-full rounded-md border border-border bg-background px-2.5 outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium">内部负责人</label>
              <input
                value={owner}
                onChange={e => setOwner(e.target.value)}
                placeholder="如：张博士"
                className="h-8 w-full rounded-md border border-border bg-background px-2.5 outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium">目标技术路线</label>
              <select
                value={methodGoal}
                onChange={e => setMethodGoal(e.target.value)}
                className="h-8 w-full rounded-md border border-border bg-background px-2 outline-none"
              >
                <option value="Cryo-EM">Cryo-EM（冷冻电镜）</option>
                <option value="X-ray">X-ray（晶体学）</option>
                <option value="Cryo-EM / X-ray">Cryo-EM / X-ray 双路线</option>
                <option value="NMR">NMR</option>
                <option value="Protein Production">仅蛋白表达纯化</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium">优先级</label>
              <select
                value={priority}
                onChange={e => setPriority(e.target.value)}
                className="h-8 w-full rounded-md border border-border bg-background px-2 outline-none"
              >
                {PRIORITY_OPTIONS.map(p => (
                  <option key={p.key} value={p.key}>{p.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium">当前阶段</label>
              <select
                value={stage}
                onChange={e => setStage(e.target.value)}
                className="h-8 w-full rounded-md border border-border bg-background px-2 outline-none"
              >
                {PROJECT_STAGES.map(s => (
                  <option key={s.key} value={s.key}>{s.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium">立项日期</label>
              <input
                type="date"
                value={startDate}
                onChange={e => setStartDate(e.target.value)}
                className="h-8 w-full rounded-md border border-border bg-background px-2.5 outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium">目标交付日期</label>
              <input
                type="date"
                value={dueDate}
                onChange={e => setDueDate(e.target.value)}
                className="h-8 w-full rounded-md border border-border bg-background px-2.5 outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block font-medium">关联靶点 UniProt ID（逗号分隔）</label>
              <input
                value={targetIds}
                onChange={e => setTargetIds(e.target.value)}
                placeholder="如：P00533, Q9Y6K9"
                className="h-8 w-full rounded-md border border-border bg-background px-2.5 font-mono outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium">Genius LIMS 编号（选填，便于自动对接）</label>
              <input
                value={geniusCode}
                onChange={e => setGeniusCode(e.target.value)}
                placeholder="如：GN-2026-018 或合同号"
                className="h-8 w-full rounded-md border border-border bg-background px-2.5 font-mono outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block font-medium">项目背景与交付目标</label>
            <textarea
              value={summary}
              onChange={e => setSummary(e.target.value)}
              rows={3}
              placeholder="简述目标复合物/配体、分辨率预期、关键风险及交付标准…"
              className="w-full rounded-md border border-border bg-background p-2.5 outline-none"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="h-8 rounded-lg border border-border px-3 text-xs font-medium text-muted-foreground hover:bg-accent"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
            >
              {submitting && <LoaderCircle className="size-3.5 animate-spin" />}
              {mode === 'edit' ? '保存修改并同步知识库' : '创建并同步知识库'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export function ProjectReportModal({
  open,
  projectId,
  projectCode,
  projectName,
  onClose,
}: {
  open: boolean
  projectId: string | null
  projectCode: string
  projectName: string
  onClose: () => void
}) {
  const [markdown, setMarkdown] = useState('')
  const [loading, setLoading] = useState(false)
  const [aiLoading, setAiLoading] = useState<'weekly' | 'diagnosis' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [viewRaw, setViewRaw] = useState(false)
  const [copied, setCopied] = useState(false)
  const [reportLabel, setReportLabel] = useState('结构化项目档案（实时生成）')

  useEffect(() => {
    if (!open || !projectId) return
    setLoading(true)
    setError(null)
    setReportLabel('结构化项目档案（实时生成）')
    fetch(`/api/projects/${encodeURIComponent(projectId)}/report`)
      .then(r => r.json())
      .then(data => {
        if (data?.ok) setMarkdown(data.markdown || '')
        else setError(data?.error || '生成失败')
      })
      .catch(() => setError('网络请求异常'))
      .finally(() => setLoading(false))
  }, [open, projectId])

  if (!open || !projectId) return null

  async function handleAiPolish(mode: 'weekly' | 'diagnosis') {
    if (!projectId || aiLoading) return
    setAiLoading(mode)
    setError(null)
    try {
      const llm = getLlmEngineOverride()
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode, llm }),
      }).then(r => r.json())
      if (res?.ok && res.markdown) {
        setMarkdown(res.markdown)
        setReportLabel(mode === 'weekly' ? 'AI 润色 · 客户进展周报' : 'AI 诊断 · 技术瓶颈与下步实验建议')
      } else {
        setError(res?.error || 'AI 生成失败')
      }
    } catch {
      setError('AI 生成请求异常')
    } finally {
      setAiLoading(null)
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
    a.download = `${projectCode}_${new Date().toISOString().slice(0, 10)}.md`
    a.click()
    URL.revokeObjectURL(url)
  }

  function handleDownloadDocx() {
    if (!projectId) return
    window.open(`/api/projects/${encodeURIComponent(projectId)}/report?format=docx`, '_blank')
  }

  return (
    <div className="print-modal-root fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]">
      <div className="flex max-h-[88vh] w-full max-w-4xl flex-col rounded-xl border border-border bg-background shadow-2xl">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-3.5 print:hidden">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <FileText className="size-4 text-primary" />
              <h3 className="truncate text-sm font-semibold">{projectCode} · {projectName}</h3>
            </div>
            <p className="mt-0.5 text-[11px] text-muted-foreground">{reportLabel}</p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleAiPolish('weekly')}
              disabled={Boolean(aiLoading) || loading}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-primary/35 bg-primary/5 px-2.5 text-[11px] font-medium text-primary hover:bg-primary/15 disabled:opacity-50"
            >
              {aiLoading === 'weekly' ? <LoaderCircle className="size-3 animate-spin" /> : <Sparkles className="size-3" />}
              AI 客户周报
            </button>
            <button
              type="button"
              onClick={() => void handleAiPolish('diagnosis')}
              disabled={Boolean(aiLoading) || loading}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/5 px-2.5 text-[11px] font-medium text-amber-700 hover:bg-amber-500/15 disabled:opacity-50 dark:text-amber-300"
            >
              {aiLoading === 'diagnosis' ? <LoaderCircle className="size-3 animate-spin" /> : <Stethoscope className="size-3" />}
              AI 瓶颈诊断
            </button>
            <button
              type="button"
              onClick={() => setViewRaw(v => !v)}
              className={cn(
                'h-7 rounded-md border px-2 text-[11px] font-medium',
                viewRaw ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground hover:bg-accent',
              )}
            >
              {viewRaw ? '预览排版' : '源码'}
            </button>
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-border px-2 text-[11px] font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              {copied ? <Check className="size-3 text-emerald-600" /> : <Copy className="size-3" />}
              {copied ? '已复制' : '复制'}
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-border px-2 text-[11px] font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <Printer className="size-3" />
              打印/PDF
            </button>
            <button
              type="button"
              onClick={handleDownloadDocx}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-indigo-500/40 bg-indigo-500/10 px-2.5 text-[11px] font-medium text-indigo-700 hover:bg-indigo-500/20 dark:text-indigo-300"
            >
              <FileSpreadsheet className="size-3" />
              导出 Word
            </button>
            <button
              type="button"
              onClick={handleDownloadMd}
              className="inline-flex h-7 items-center gap-1 rounded-md bg-primary px-2.5 text-[11px] font-medium text-primary-foreground hover:opacity-90"
            >
              <Download className="size-3" />
              .md
            </button>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-4">
          {error && (
            <div className="mb-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}
          {loading || aiLoading ? (
            <div className="flex items-center justify-center gap-2 py-20 text-xs text-muted-foreground">
              <LoaderCircle className="size-4 animate-spin text-primary" />
              {aiLoading ? '正在调用 LLM 基于项目真实数据生成专业汇报…' : '正在汇总项目最新数据…'}
            </div>
          ) : viewRaw ? (
            <pre className="whitespace-pre-wrap rounded-lg border border-border bg-muted/30 p-4 font-mono text-xs leading-relaxed">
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
