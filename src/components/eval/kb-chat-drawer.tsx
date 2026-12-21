'use client'

import { useEffect, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  BookOpen,
  Database,
  Download,
  RotateCcw,
  ExternalLink,
  LoaderCircle,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  X,
  ChevronDown,
  ChevronUp,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { getLlmEngineOverride } from './api'

interface KbStatsData {
  fts5Enabled: boolean
  embeddingConfigured: boolean
  counts: {
    targets: number
    structures: number
    ligands: number
    literature: number
    methodsLiterature?: number
    notes: number
    chunks: number
    embeddedChunks: number
  }
}

interface KbTargetOption {
  id: string
  uniprotId: string | null
  proteinName: string
  geneNames: string[]
  counts: { structures: number; literatures: number; chunks: number }
}

interface KbCitation {
  anchor: string
  entityType: 'target' | 'structure' | 'literature' | 'ligand' | 'project_note' | 'report'
  entityId: string
  title: string
  snippet: string
  url?: string
}

interface KbToolTrace {
  tool: string
  args: Record<string, unknown>
  hitCount: number
}

interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  citations?: KbCitation[]
  toolTrace?: KbToolTrace[]
  engine?: string
  durationMs?: number
  error?: boolean
}

const STARTER_QUESTIONS = [
  '按表达宿主和方法聚合统计知识库中结构的分布与最优分辨率',
  '汇总分辨率 ≤2.5Å 的共晶配体结构及结晶条件',
  '汇总文献 Methods 中的蛋白表达载体、纯化缓冲液、去垢剂与制样条件',
  '横向对比知识库中已评估靶点的结构覆盖、宿主偏好与实验可行性',
]

const JOB_STARTER_QUESTIONS = [
  '总结本次评估推荐的表达宿主、截短构建区间与纯化/制样关键参数',
  '对比本次任务命中的 X-ray 与 Cryo-EM 代表结构条件及分辨率',
  '本次评估中该靶点的主要结构解析风险点与稳定化突变策略有哪些？',
  '汇总本次任务关联文献 Methods 中的表达载体、缓冲液与去垢剂配方',
]

const BATCH_STARTER_QUESTIONS = [
  '对比本合并报告中各靶点的结构覆盖度、表达宿主偏好与解析可行性',
  '本组靶点是否存在共有复合物结构？有哪些可复用的共表达或制样条件？',
  '给出本批次靶点的实验推进优先级与构建截短策略建议',
  '汇总本批次关联文献 Methods 中的蛋白表达与纯化方案',
]

const PROJECT_STARTER_QUESTIONS = [
  '总结本项目当前阶段进展、已验证的表达纯化参数与下一步实验建议',
  '梳理本项目迄今的踩坑/失败复盘，并结合公共库文献给出优化方案',
  '盘点本项目交付物清单、当前验收状态与待补齐材料',
  '对比本项目前期评估结论与实际执行数据的差异',
]

export interface KbActiveJobScope {
  id: string
  label: string
  targetId?: string | null
  kind: 'job' | 'batch' | 'project'
}

/** 将正文中的引用锚点 [PDB:8KFX] / [PMC:PMCxxx] / [PMID:xxx] / [UniProt:xxx] / [评估任务:xxx] 转为可点击内联胶囊链接 */
function linkifyCitationAnchors(md: string): string {
  return md.replace(
    /\[(PDB:[0-9A-Z]{4}|PMC:PMC\d+|PMID:\d+|UniProt:[A-Z0-9]{6,10}|Ligand:[A-Z0-9]{1,5}|ChEMBL:CHEMBL\d+|AlphaFold:[A-Z0-9]+|EMDB:EMD-\d+|PDBe-KB:[A-Z0-9]+|STRING:[A-Z0-9]+|EuropePMC:[A-Z0-9_-]+|OpenTargets:[A-Z0-9]+|内部记录:[a-zA-Z0-9_-]+|评估表:[a-zA-Z0-9_-]+|评估任务:[a-zA-Z0-9_-]+|报告:[a-zA-Z0-9_-]+|合并报告:[a-zA-Z0-9_-]+|项目:[a-zA-Z0-9_-]+|项目构建体:[a-zA-Z0-9_-]+|项目实验:[a-zA-Z0-9_-]+|项目交付:[a-zA-Z0-9_-]+)\](?!\()/gi,
    (_m, inner: string) => `[\[${inner}\]](#kb-cite-${encodeURIComponent(`[${inner}]`)})`,
  )
}

export interface KbChatDrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 当前结果页正在查看的靶点 UniProt ID（若存在则自动预选范围） */
  activeTargetId?: string | null
  /** Phase 4B：锁定到单个评估任务或合并报告上下文 */
  activeJob?: KbActiveJobScope | null
  /** 解除单任务锁定（切回全库/靶点模式） */
  onClearActiveJob?: () => void
}

export function KbChatDrawer({ open, onOpenChange, activeTargetId, activeJob, onClearActiveJob }: KbChatDrawerProps) {
  const [stats, setStats] = useState<KbStatsData | null>(null)
  const [targets, setTargets] = useState<KbTargetOption[]>([])
  const [selectedTarget, setSelectedTarget] = useState<string>('')
  const [sourceScope, setSourceScope] = useState<'all' | 'public_db' | 'internal_exp' | 'genius_report'>('all')
  const [enableExternalTools, setEnableExternalTools] = useState(true)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [streamStatus, setStreamStatus] = useState<string>('')
  const [liveTools, setLiveTools] = useState<KbToolTrace[]>([])
  const [backfilling, setBackfilling] = useState(false)
  const [fetchingPmc, setFetchingPmc] = useState(false)
  const [reindexing, setReindexing] = useState(false)
  const [backingUp, setBackingUp] = useState(false)
  const [backupLinks, setBackupLinks] = useState<{ db: string; raw?: string | null } | null>(null)
  const [backfillMsg, setBackfillMsg] = useState<string | null>(null)
  const [expandedCite, setExpandedCite] = useState<string | null>(null)
  const [expandedTrace, setExpandedTrace] = useState<Record<string, boolean>>({})
  const bottomRef = useRef<HTMLDivElement>(null)

  async function refreshMeta() {
    try {
      const [sRes, tRes] = await Promise.all([
        fetch('/api/kb/stats').then(r => r.json()).catch(() => null),
        fetch('/api/kb/targets?limit=80').then(r => r.json()).catch(() => null),
      ])
      if (sRes?.ok) setStats(sRes)
      if (tRes?.ok && Array.isArray(tRes.items)) setTargets(tRes.items)
    } catch { /* ignore */ }
  }

  useEffect(() => {
    if (!open) return
    void refreshMeta()
  }, [open])

  const prevJobKeyRef = useRef<string | null>(null)
  useEffect(() => {
    const key = activeJob ? `${activeJob.kind}:${activeJob.id}` : null
    if (key !== prevJobKeyRef.current) {
      prevJobKeyRef.current = key
      if (key) {
        setMessages([])
        setExpandedCite(null)
        if (activeJob?.targetId) {
          setSelectedTarget(activeJob.targetId.toUpperCase())
        } else {
          setSelectedTarget('')
        }
      }
    }
  }, [activeJob])

  useEffect(() => {
    if (!activeJob && activeTargetId && open) {
      setSelectedTarget(activeTargetId.toUpperCase())
    }
  }, [activeTargetId, activeJob, open])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, sending])

  async function handleBackfill() {
    if (backfilling) return
    setBackfilling(true)
    setBackfillMsg(null)
    try {
      const res = await fetch('/api/kb/backfill', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ limit: 100 }),
      })
      const data = await res.json()
      if (data?.ok) {
        setBackfillMsg(`已同步 ${data.processed} 条历史评估，入库 ${data.targets?.length ?? 0} 个靶点`)
        await refreshMeta()
      } else {
        setBackfillMsg(data?.error || '回填失败')
      }
    } catch (e) {
      setBackfillMsg(e instanceof Error ? e.message : '回填失败')
    } finally {
      setBackfilling(false)
    }
  }

  async function handleFetchPmcMethods() {
    if (fetchingPmc) return
    setFetchingPmc(true)
    setBackfillMsg(null)
    try {
      const res = await fetch('/api/kb/pmc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetId: selectedTarget || undefined,
          limit: 12,
        }),
      })
      const data = await res.json()
      if (data?.ok) {
        if (data.attempted === 0) {
          setBackfillMsg('当前范围的文献均已检查过 PMC 全文')
        } else {
          setBackfillMsg(
            `PMC Methods 抓取完成：新增 ${data.enriched} 篇全文方法（+${data.chunksUpserted} 检索块，${data.notOa} 篇非 OA）`,
          )
        }
        await refreshMeta()
      } else {
        setBackfillMsg(data?.error || 'PMC Methods 抓取失败')
      }
    } catch {
      setBackfillMsg('PMC Methods 抓取请求失败')
    } finally {
      setFetchingPmc(false)
    }
  }

  async function handleReindex() {
    if (reindexing) return
    setReindexing(true)
    setBackfillMsg(null)
    setBackupLinks(null)
    try {
      const res = await fetch('/api/kb/reindex', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rebuildFts: true }),
      })
      const data = await res.json()
      if (data?.ok) {
        setBackfillMsg(
          `离线重解析完成：UniProt ${data.uniprot} · PDB ${data.rcsbEntry} · PubMed ${data.pubmed} · PMC ${data.pmcFulltext} · FTS5 重建 ${data.ftsRebuilt} 块`,
        )
        await refreshMeta()
      } else {
        setBackfillMsg(data?.error || '离线重解析失败')
      }
    } catch {
      setBackfillMsg('离线重解析请求失败')
    } finally {
      setReindexing(false)
    }
  }

  async function handleHotBackup() {
    if (backingUp) return
    setBackingUp(true)
    setBackfillMsg(null)
    setBackupLinks(null)
    try {
      const res = await fetch('/api/kb/backup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ includeRawLake: true }),
      })
      const data = await res.json()
      if (data?.ok && data.backup) {
        const dbMb = (data.backup.dbBytes / (1024 * 1024)).toFixed(2)
        const rawMb = data.backup.rawArchiveBytes
          ? ` · Raw Lake ${(data.backup.rawArchiveBytes / (1024 * 1024)).toFixed(2)} MB`
          : ''
        setBackfillMsg(`热备份已生成（DB ${dbMb} MB${rawMb}）`)
        setBackupLinks({ db: data.downloadDbUrl, raw: data.downloadRawUrl })
      } else {
        setBackfillMsg(data?.error || '热备份失败')
      }
    } catch {
      setBackfillMsg('热备份请求失败')
    } finally {
      setBackingUp(false)
    }
  }

  async function handleSend(overrideQuestion?: string) {
    const q = (overrideQuestion ?? input).trim()
    if (!q || sending) return
    setInput('')
    const userMsg: ChatMessage = { id: `u_${Date.now()}`, role: 'user', content: q }
    const history = messages.slice(-6).map(m => ({ role: m.role, content: m.content }))
    setMessages(prev => [...prev, userMsg])
    setSending(true)
    setStreamStatus('正在连接知识库问答引擎…')
    setLiveTools([])
    try {
      const llm = getLlmEngineOverride()
      const res = await fetch('/api/kb/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        body: JSON.stringify({
          question: q,
          history,
          targetId: activeJob ? (activeJob.targetId || undefined) : (selectedTarget || undefined),
          jobId: activeJob?.kind === 'job' ? activeJob.id : undefined,
          batchReportId: activeJob?.kind === 'batch' ? activeJob.id : undefined,
          projectId: activeJob?.kind === 'project' ? activeJob.id : undefined,
          sourceScope,
          enableExternalTools: enableExternalTools && sourceScope !== 'internal_exp' && sourceScope !== 'genius_report',
          stream: true,
          llm,
        }),
      })

      const ct = res.headers.get('content-type') || ''
      if (!res.ok || !ct.includes('text/event-stream') || !res.body) {
        const data = await res.json().catch(() => null)
        if (!res.ok || !data?.ok) {
          setMessages(prev => [
            ...prev,
            {
              id: `a_${Date.now()}`,
              role: 'assistant',
              content: `查询失败：${data?.error || `HTTP ${res.status}`}`,
              error: true,
            },
          ])
          return
        }
        setMessages(prev => [
          ...prev,
          {
            id: `a_${Date.now()}`,
            role: 'assistant',
            content: data.answer,
            citations: data.citations ?? [],
            toolTrace: data.toolTrace ?? [],
            engine: data.engine,
            durationMs: data.durationMs,
          },
        ])
        return
      }

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buf = ''
      let settled = false

      const processLine = (line: string) => {
        if (!line.startsWith('data:')) return
        const raw = line.slice(5).trim()
        if (!raw) return
        try {
          const ev = JSON.parse(raw) as
            | { type: 'status'; message: string }
            | { type: 'tool'; trace: KbToolTrace }
            | { type: 'done'; result: { answer: string; citations?: KbCitation[]; toolTrace?: KbToolTrace[]; engine?: string; durationMs?: number } }
            | { type: 'error'; message: string }
          if (ev.type === 'status') {
            setStreamStatus(ev.message)
          } else if (ev.type === 'tool') {
            setLiveTools(prev => [...prev, ev.trace])
          } else if (ev.type === 'done') {
            settled = true
            setMessages(prev => [
              ...prev,
              {
                id: `a_${Date.now()}`,
                role: 'assistant',
                content: ev.result.answer,
                citations: ev.result.citations ?? [],
                toolTrace: ev.result.toolTrace ?? [],
                engine: ev.result.engine,
                durationMs: ev.result.durationMs,
              },
            ])
          } else if (ev.type === 'error') {
            settled = true
            setMessages(prev => [
              ...prev,
              {
                id: `a_${Date.now()}`,
                role: 'assistant',
                content: `查询失败：${ev.message}`,
                error: true,
              },
            ])
          }
        } catch { /* ignore malformed frame */ }
      }

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buf += decoder.decode(value, { stream: true })
        const lines = buf.split(/\r?\n/)
        buf = lines.pop() ?? ''
        for (const line of lines) processLine(line)
      }
      if (buf.trim()) processLine(buf)
      if (!settled) {
        setMessages(prev => [
          ...prev,
          { id: `a_${Date.now()}`, role: 'assistant', content: '连接提前中断，请重试。', error: true },
        ])
      }
    } catch (e) {
      setMessages(prev => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: 'assistant',
          content: `请求异常：${e instanceof Error ? e.message : String(e)}`,
          error: true,
        },
      ])
    } finally {
      setSending(false)
      setStreamStatus('')
      setLiveTools([])
    }
  }

  if (!open) return null

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40 backdrop-blur-[2px]">
      <div
        className="flex h-full w-full max-w-2xl flex-col border-l border-border bg-background shadow-2xl"
        role="dialog"
        aria-label="靶点结构知识库问答"
      >
        {/* 顶栏 */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Database className="size-4" />
            </span>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-semibold">靶点结构知识库问答</h2>
              <p className="truncate text-[11px] text-muted-foreground">
                {stats
                  ? `${stats.counts.targets} 靶点 · ${stats.counts.structures} PDB · ${stats.counts.literature} 文献 (${stats.counts.methodsLiterature ?? 0} Methods) · ${stats.counts.chunks} 切块`
                  : '正在读取知识库统计…'}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={handleFetchPmcMethods}
              disabled={fetchingPmc}
              title="为当前范围文献批量抓取 PMC 开源全文 Methods 章节并切块入库"
              className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-border px-2 text-[11px] font-medium text-muted-foreground transition hover:bg-accent hover:text-foreground disabled:opacity-50"
            >
              <BookOpen className={cn('size-3 shrink-0', fetchingPmc && 'animate-pulse text-primary')} />
              {fetchingPmc ? '抓取中…' : '抓 PMC'}
            </button>
            <button
              type="button"
              onClick={handleBackfill}
              disabled={backfilling}
              title="将历史已完成的评估作业一键同步到知识库"
              className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-border px-2 text-[11px] font-medium text-muted-foreground transition hover:bg-accent hover:text-foreground disabled:opacity-50"
            >
              <RefreshCw className={cn('size-3 shrink-0', backfilling && 'animate-spin')} />
              同步历史
            </button>
            {messages.length > 0 && (
              <button
                type="button"
                onClick={() => setMessages([])}
                title="清空对话"
                className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <Trash2 className="size-3.5" />
              </button>
            )}
            <a
              href="/kb"
              title="打开独立知识库浏览与管理页（支持内部记录导入、宿主聚合分析与热备份下载）"
              className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-primary/30 bg-primary/5 px-2 text-[11px] font-medium text-primary transition hover:bg-primary/15"
            >
              管理页
              <ExternalLink className="size-3 shrink-0" />
            </a>
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              aria-label="关闭知识库问答"
              className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>

        {/* Phase 4B：单评估任务 / 合并报告锁定横幅 */}
        {activeJob && (
          <div className="flex items-center justify-between gap-2 border-b border-primary/25 bg-primary/[0.07] px-4 py-2 text-xs">
            <div className="flex min-w-0 items-center gap-2">
              <span className="shrink-0 rounded bg-primary/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-primary">
                {activeJob.kind === 'batch' ? '合并报告' : activeJob.kind === 'project' ? '项目锁定' : '单任务锁定'}
              </span>
              <span className="truncate font-medium text-foreground" title={activeJob.label}>
                {activeJob.label}
              </span>
              <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                #{activeJob.id.slice(0, 8)}
              </span>
            </div>
            {onClearActiveJob && (
              <button
                type="button"
                onClick={onClearActiveJob}
                className="inline-flex shrink-0 items-center gap-1 rounded-md border border-primary/30 bg-background/80 px-2 py-0.5 text-[11px] font-medium text-primary transition hover:bg-primary/10"
              >
                切回全库
                <X className="size-3" />
              </button>
            )}
          </div>
        )}

        {/* 范围选择与回填提示 */}
        <div className="flex flex-wrap items-center gap-2 border-b border-border/70 bg-muted/30 px-4 py-2 text-xs">
          <label className="font-medium text-muted-foreground" htmlFor="kb-target-scope">
            查询范围：
          </label>
          {activeJob ? (
            <span className="inline-flex h-7 items-center rounded-md border border-primary/30 bg-background px-2 text-xs font-medium text-primary">
              仅限本{activeJob.kind === 'batch' ? '合并报告' : activeJob.kind === 'project' ? '项目全周期' : '评估任务'}关联数据
            </span>
          ) : (
            <select
              id="kb-target-scope"
              value={selectedTarget}
              onChange={e => setSelectedTarget(e.target.value)}
              className="h-7 max-w-[280px] rounded-md border border-border bg-background px-2 text-xs outline-none focus:ring-2 focus:ring-ring/30"
            >
              <option value="">全部知识库（跨靶点检索）</option>
              {targets.map(t => (
                <option key={t.id} value={t.id}>
                  {t.uniprotId || t.id} · {t.proteinName.slice(0, 28)} ({t.counts.structures} PDB / {t.counts.literatures} 文献)
                </option>
              ))}
            </select>
          )}
          <select
            aria-label="知识来源范围"
            value={sourceScope}
            onChange={e => setSourceScope(e.target.value as 'all' | 'public_db' | 'internal_exp' | 'genius_report')}
            className="h-7 rounded-md border border-border bg-background px-2 text-xs outline-none focus:ring-2 focus:ring-ring/30"
          >
            <option value="all">全部来源</option>
            <option value="public_db">仅公共库</option>
            <option value="internal_exp">仅内部记录</option>
            <option value="genius_report">仅 Genius 实测/复盘</option>
          </select>
          <button
            type="button"
            disabled={sourceScope === 'internal_exp' || sourceScope === 'genius_report'}
            onClick={() => setEnableExternalTools(v => !v)}
            title="允许 Copilot 按需联网补采 RCSB 实验元数据与 Europe PMC Methods 段落（本地 14 天缓存）"
            className={cn(
              'inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition disabled:cursor-not-allowed disabled:opacity-45',
              enableExternalTools && sourceScope !== 'internal_exp' && sourceScope !== 'genius_report'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'border-border bg-background text-muted-foreground hover:text-foreground',
            )}
          >
            <Sparkles className="size-3" />
            联网补采
          </button>
          <div className="ml-auto flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleReindex}
              disabled={reindexing}
              title="零外网请求：从本地 Raw Data Lake 离线重解析并重建 FTS5 索引"
              className="inline-flex h-6 items-center gap-1 rounded border border-border bg-background px-2 text-[10.5px] font-medium text-muted-foreground transition hover:bg-accent hover:text-foreground disabled:opacity-50"
            >
              <RotateCcw className={cn('size-2.5', reindexing && 'animate-spin')} />
              {reindexing ? '重解析中…' : '离线重解析'}
            </button>
            <button
              type="button"
              onClick={handleHotBackup}
              disabled={backingUp}
              title="执行 SQLite WAL 安全热备份（VACUUM INTO）并打包 Raw Data Lake"
              className="inline-flex h-6 items-center gap-1 rounded border border-border bg-background px-2 text-[10.5px] font-medium text-muted-foreground transition hover:bg-accent hover:text-foreground disabled:opacity-50"
            >
              <Download className={cn('size-2.5', backingUp && 'animate-bounce text-primary')} />
              {backingUp ? '备份中…' : '热备份'}
            </button>
          </div>
          {backfillMsg && (
            <div className="flex w-full flex-wrap items-center gap-2 pt-0.5 text-[11px] text-emerald-600 dark:text-emerald-400">
              <span>{backfillMsg}</span>
              {backupLinks && (
                <>
                  <a href={backupLinks.db} className="underline hover:text-primary">
                    下载 SQLite 备份
                  </a>
                  {backupLinks.raw && (
                    <a href={backupLinks.raw} className="underline hover:text-primary">
                      下载 Raw Lake 归档
                    </a>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        {/* 对话区 */}
        <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
          {messages.length === 0 ? (
            <div className="space-y-4 py-6">
              <div className="rounded-xl border border-border/80 bg-muted/20 p-4 text-xs leading-relaxed text-muted-foreground">
                <div className="mb-1.5 flex items-center gap-1.5 font-medium text-foreground">
                  <Sparkles className="size-3.5 text-primary" />
                  基于全量原始元数据 + 结构化精确筛选 + 混合检索作答
                </div>
                每次靶点评估完成后，UniProt 完整注释（含糖基化/突变/疾病）、RCSB 表达宿主/结晶与电镜条件、PubMed 完整摘要及客户评估表要点都会自动沉淀到独立知识库。所有回答均附带可点击溯源的引用锚点。
              </div>
              <div className="space-y-2">
                <p className="text-[11px] font-medium text-muted-foreground">
                  {activeJob
                    ? `针对本${activeJob.kind === 'batch' ? '合并报告' : activeJob.kind === 'project' ? '项目' : '评估任务'}的快速提问`
                    : '快速提问示例'}
                </p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {(activeJob
                    ? (activeJob.kind === 'batch' ? BATCH_STARTER_QUESTIONS : activeJob.kind === 'project' ? PROJECT_STARTER_QUESTIONS : JOB_STARTER_QUESTIONS)
                    : STARTER_QUESTIONS
                  ).map(q => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => void handleSend(q)}
                      className="rounded-lg border border-border bg-card px-3 py-2 text-left text-xs text-foreground/90 transition hover:border-primary/40 hover:bg-accent/50"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            messages.map(m => (
              <div
                key={m.id}
                className={cn(
                  'flex flex-col gap-1.5',
                  m.role === 'user' ? 'items-end' : 'items-start',
                )}
              >
                <div
                  className={cn(
                    'max-w-[92%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed',
                    m.role === 'user'
                      ? 'bg-primary text-primary-foreground'
                      : m.error
                        ? 'border border-destructive/40 bg-destructive/10 text-destructive'
                        : 'border border-border bg-card text-foreground',
                  )}
                >
                  {m.role === 'user' ? (
                    <p className="whitespace-pre-wrap">{m.content}</p>
                  ) : (
                    <div className="prose prose-xs dark:prose-invert max-w-none prose-p:my-1.5 prose-table:my-2 prose-th:px-2 prose-td:px-2">
                      <ReactMarkdown
                        remarkPlugins={[remarkGfm]}
                        components={{
                          a: ({ href, children }) => {
                            if (href?.startsWith('#kb-cite-')) {
                              const anchor = decodeURIComponent(href.slice('#kb-cite-'.length))
                              const key = `${m.id}:${anchor}`
                              const active = expandedCite === key
                              const matched = m.citations?.find(c => c.anchor.toUpperCase() === anchor.toUpperCase())
                              return (
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (matched) {
                                      setExpandedCite(active ? null : `${m.id}:${matched.anchor}`)
                                    }
                                  }}
                                  title={matched ? `${matched.title}（点击展开证据片段）` : anchor}
                                  className={cn(
                                    'mx-0.5 inline-flex items-center rounded border px-1 py-0 align-baseline font-mono text-[10px] font-medium no-underline transition',
                                    active
                                      ? 'border-primary bg-primary/15 text-primary'
                                      : 'border-primary/30 bg-primary/5 text-primary/90 hover:bg-primary/15',
                                  )}
                                >
                                  {children}
                                </button>
                              )
                            }
                            return (
                              <a href={href} target="_blank" rel="noreferrer" className="text-primary underline-offset-2 hover:underline">
                                {children}
                              </a>
                            )
                          },
                        }}
                      >
                        {linkifyCitationAnchors(m.content)}
                      </ReactMarkdown>
                    </div>
                  )}
                </div>

                {/* 引用溯源卡片 + 检索轨迹 */}
                {m.role === 'assistant' && !m.error && (
                  <div className="w-full max-w-[92%] space-y-1.5">
                    {m.citations && m.citations.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {m.citations.map(c => {
                          const key = `${m.id}:${c.anchor}`
                          const active = expandedCite === key
                          return (
                            <button
                              key={key}
                              type="button"
                              onClick={() => setExpandedCite(active ? null : key)}
                              className={cn(
                                'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[10.5px] transition',
                                active
                                  ? 'border-primary bg-primary/10 text-primary'
                                  : 'border-border bg-muted/40 text-muted-foreground hover:text-foreground',
                              )}
                            >
                              <BookOpen className="size-2.5" />
                              {c.anchor}
                            </button>
                          )
                        })}
                      </div>
                    )}

                    {m.citations?.map(c => {
                      const key = `${m.id}:${c.anchor}`
                      if (expandedCite !== key) return null
                      return (
                        <div
                          key={`${key}:panel`}
                          className="rounded-lg border border-primary/25 bg-muted/30 p-2.5 text-[11px]"
                        >
                          <div className="mb-1 flex items-center justify-between gap-2">
                            <span className="font-medium text-foreground">{c.title}</span>
                            {c.url && (
                              <a
                                href={c.url}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex shrink-0 items-center gap-0.5 text-primary hover:underline"
                              >
                                原站查看
                                <ExternalLink className="size-3" />
                              </a>
                            )}
                          </div>
                          <p className="whitespace-pre-wrap text-muted-foreground">{c.snippet}</p>
                        </div>
                      )
                    })}

                    {(m.toolTrace?.length || m.engine) && (
                      <div className="flex items-center gap-2 text-[10.5px] text-muted-foreground">
                        {m.toolTrace && m.toolTrace.length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedTrace(prev => ({ ...prev, [m.id]: !prev[m.id] }))
                            }
                            className="inline-flex items-center gap-0.5 hover:text-foreground"
                          >
                            检索轨迹（{m.toolTrace.length} 步）
                            {expandedTrace[m.id] ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />}
                          </button>
                        )}
                        {m.engine && <span>· {m.engine}</span>}
                        {m.durationMs != null && <span>· {(m.durationMs / 1000).toFixed(1)}s</span>}
                      </div>
                    )}

                    {expandedTrace[m.id] && m.toolTrace && (
                      <div className="rounded-md border border-border/60 bg-muted/20 p-2 font-mono text-[10.5px] text-muted-foreground">
                        {m.toolTrace.map((t, idx) => (
                          <div key={idx} className="truncate">
                            {idx + 1}. {t.tool}({JSON.stringify(t.args)}) → {t.hitCount} 条
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))
          )}

          {sending && (
            <div className="space-y-1.5 rounded-lg border border-border/70 bg-muted/25 px-3 py-2 text-xs text-muted-foreground">
              <div className="flex items-center gap-2">
                <LoaderCircle className="size-3.5 shrink-0 animate-spin text-primary" />
                <span>{streamStatus || '正在检索知识库并合成带引用回答…'}</span>
              </div>
              {liveTools.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pl-5">
                  {liveTools.map((t, i) => (
                    <span
                      key={i}
                      className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] text-foreground/80"
                    >
                      {t.tool} · {t.hitCount} 条
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        {/* 输入区 */}
        <form
          onSubmit={e => {
            e.preventDefault()
            void handleSend()
          }}
          className="border-t border-border p-3"
        >
          <div className="flex items-end gap-2">
            <textarea
              rows={2}
              value={input}
              onChange={e => setInput(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  void handleSend()
                }
              }}
              placeholder="输入关于靶点结构、表达宿主、结晶/电镜条件、配体或文献的问题…（Enter 发送，Shift+Enter 换行）"
              className="flex-1 resize-none rounded-lg border border-border bg-background px-3 py-2 text-xs outline-none focus:ring-2 focus:ring-ring/30"
            />
            <button
              type="submit"
              disabled={sending || !input.trim()}
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-primary px-3.5 text-xs font-medium text-primary-foreground transition hover:bg-primary/90 disabled:opacity-50"
            >
              <Send className="size-3.5" />
              发送
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
