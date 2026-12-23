'use client'

import { useEffect, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  ArrowUpRight,
  BookmarkPlus,
  BookOpen,
  Check,
  Copy,
  Database,
  Download,
  FileDown,
  History,
  Maximize2,
  MessageSquarePlus,
  Minimize2,
  Pencil,
  RotateCcw,
  ExternalLink,
  LoaderCircle,
  RefreshCw,
  Search,
  Send,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  X,
  ChevronDown,
  ChevronUp,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { linkifyCitationAnchors, resolveExternalBioUrl } from '@/lib/kb/citation-links'
import { KB_PROMPT_PRESETS } from '@/lib/kb/prompt-presets'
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

interface KbChatSessionItem {
  id: string
  title: string
  scopeKind: 'global' | 'target' | 'job' | 'batch' | 'project'
  scopeId: string | null
  scopeLabel: string | null
  sourceScope: 'all' | 'public_db' | 'internal_exp' | 'genius_report'
  messageCount: number
  createdAt: string
  updatedAt: string
}

function formatSessionTime(iso: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${mm}-${dd} ${hh}:${mi}`
}

function scopeBadgeLabel(kind: KbChatSessionItem['scopeKind']): string {
  switch (kind) {
    case 'project':
      return '项目'
    case 'job':
      return '单任务'
    case 'batch':
      return '合并报告'
    case 'target':
      return '靶点'
    default:
      return '全库'
  }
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

function isBioDatabaseUrl(href?: string): boolean {
  if (!href) return false
  return (
    href.startsWith('https://www.rcsb.org/structure/') ||
    href.startsWith('https://pubmed.ncbi.nlm.nih.gov/') ||
    href.startsWith('https://pmc.ncbi.nlm.nih.gov/articles/')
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
  /** 展示模式：overlay 浮层抽屉（默认）| docked 桌面端右侧并列分屏（移动端自动退化为抽屉） */
  layout?: 'overlay' | 'docked'
  /** 并列分屏模式默认宽度（px，默认 460） */
  defaultWidth?: number
}

const DOCK_WIDTH_STORAGE_KEY = 'kb-chat-dock-width'
const MIN_DOCK_WIDTH = 340
const MAX_DOCK_WIDTH = 720

/** 1280px 笔记本自适应夹紧：扣除紧凑侧栏(56px)后，确保主工作区至少保留 640px 阅读空间 */
function clampDockWidth(width: number, viewportWidth: number): number {
  const maxForViewport = Math.max(MIN_DOCK_WIDTH, Math.min(MAX_DOCK_WIDTH, viewportWidth - 56 - 640))
  return Math.max(MIN_DOCK_WIDTH, Math.min(maxForViewport, Math.round(width)))
}

export function KbChatDrawer({
  open,
  onOpenChange,
  activeTargetId,
  activeJob,
  onClearActiveJob,
  layout = 'overlay',
  defaultWidth = 460,
}: KbChatDrawerProps) {
  const [stats, setStats] = useState<KbStatsData | null>(null)
  const [targets, setTargets] = useState<KbTargetOption[]>([])
  const [selectedTarget, setSelectedTarget] = useState<string>('')
  const [sourceScope, setSourceScope] = useState<'all' | 'public_db' | 'internal_exp' | 'genius_report'>('all')
  const [enableExternalTools, setEnableExternalTools] = useState(true)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [streamStatus, setStreamStatus] = useState<string>('')
  const [streamingAnswer, setStreamingAnswer] = useState('')
  const [liveTools, setLiveTools] = useState<KbToolTrace[]>([])
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null)
  const [saveDraft, setSaveDraft] = useState<{
    msgId: string
    title: string
    targetId: string
    category: 'expression' | 'crystallization' | 'cryoem' | 'negative_result' | 'literature_note' | 'general'
    outcome: 'success' | 'failed' | 'in_progress' | 'info'
    content: string
  } | null>(null)
  const [savingNote, setSavingNote] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [savedMsgIds, setSavedMsgIds] = useState<Record<string, boolean>>({})
  const [backfilling, setBackfilling] = useState(false)
  const [fetchingPmc, setFetchingPmc] = useState(false)
  const [reindexing, setReindexing] = useState(false)
  const [backingUp, setBackingUp] = useState(false)
  const [backupLinks, setBackupLinks] = useState<{ db: string; raw?: string | null } | null>(null)
  const [backfillMsg, setBackfillMsg] = useState<string | null>(null)
  const [expandedCite, setExpandedCite] = useState<string | null>(null)
  const [expandedTrace, setExpandedTrace] = useState<Record<string, boolean>>({})
  const [sessions, setSessions] = useState<KbChatSessionItem[]>([])
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [sessionQuery, setSessionQuery] = useState('')
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null)
  const [editingTitle, setEditingTitle] = useState('')
  const [renamingSession, setRenamingSession] = useState(false)
  const [toolsOpen, setToolsOpen] = useState(false)
  const [presetsOpen, setPresetsOpen] = useState(false)
  const [loadingSessions, setLoadingSessions] = useState(false)
  const [loadingSessionId, setLoadingSessionId] = useState<string | null>(null)
  const [dockWidth, setDockWidth] = useState<number>(defaultWidth)
  const [resizing, setResizing] = useState(false)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const abortRef = useRef<AbortController | null>(null)
  const bottomRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) setIsFullscreen(false)
  }, [open])

  useEffect(() => {
    if (!isFullscreen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !editingSessionId) {
        setIsFullscreen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isFullscreen, editingSessionId])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const preferredDefault = window.innerWidth <= 1366 ? Math.min(defaultWidth, 380) : defaultWidth
    try {
      const saved = Number(window.localStorage.getItem(DOCK_WIDTH_STORAGE_KEY))
      const initial = Number.isFinite(saved) && saved >= MIN_DOCK_WIDTH && saved <= MAX_DOCK_WIDTH
        ? saved
        : preferredDefault
      setDockWidth(clampDockWidth(initial, window.innerWidth))
    } catch {
      setDockWidth(clampDockWidth(preferredDefault, window.innerWidth))
    }
    const onResize = () => {
      setDockWidth(prev => clampDockWidth(prev, window.innerWidth))
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [defaultWidth])

  useEffect(() => {
    if (!resizing) return
    const handleMove = (e: MouseEvent) => {
      const next = clampDockWidth(window.innerWidth - e.clientX, window.innerWidth)
      setDockWidth(next)
    }
    const handleUp = () => {
      setResizing(false)
      try {
        window.localStorage.setItem(DOCK_WIDTH_STORAGE_KEY, String(dockWidth))
      } catch { /* ignore */ }
    }
    window.addEventListener('mousemove', handleMove)
    window.addEventListener('mouseup', handleUp)
    return () => {
      window.removeEventListener('mousemove', handleMove)
      window.removeEventListener('mouseup', handleUp)
    }
  }, [resizing, dockWidth])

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

  async function loadSession(sessionId: string) {
    if (loadingSessionId) return
    setLoadingSessionId(sessionId)
    try {
      const res = await fetch(`/api/kb/sessions/${encodeURIComponent(sessionId)}`)
      const data = await res.json().catch(() => null)
      if (!res.ok || !data?.ok || !data.session) return
      setActiveSessionId(data.session.id)
      const restored: ChatMessage[] = Array.isArray(data.messages)
        ? data.messages.map((m: Record<string, unknown>) => ({
            id: String(m.id || `m_${Math.random()}`),
            role: m.role === 'assistant' ? 'assistant' : 'user',
            content: String(m.content || ''),
            citations: Array.isArray(m.citations) ? (m.citations as KbCitation[]) : [],
            toolTrace: Array.isArray(m.toolTrace) ? (m.toolTrace as KbToolTrace[]) : [],
            engine: typeof m.engine === 'string' ? m.engine : undefined,
            durationMs: typeof m.durationMs === 'number' ? m.durationMs : undefined,
            error: Boolean(m.error),
          }))
        : []
      setMessages(restored)
      setExpandedCite(null)
      if (!activeJob && data.session.scopeKind === 'target' && data.session.scopeId) {
        setSelectedTarget(String(data.session.scopeId).toUpperCase())
      }
      if (data.session.sourceScope) {
        setSourceScope(data.session.sourceScope)
      }
      setHistoryOpen(false)
    } catch { /* ignore */ } finally {
      setLoadingSessionId(null)
    }
  }

  async function refreshSessions(opts?: { autoSelectLatest?: boolean; scopeJob?: KbActiveJobScope | null; query?: string }) {
    setLoadingSessions(true)
    try {
      const jobScope = opts && 'scopeJob' in opts ? opts.scopeJob : activeJob
      const q = opts && 'query' in opts ? (opts.query ?? '') : sessionQuery
      const params = new URLSearchParams({ limit: '40' })
      if (jobScope) {
        params.set('scopeKind', jobScope.kind)
        params.set('scopeId', jobScope.id)
      }
      if (q.trim()) {
        params.set('q', q.trim())
      }
      const res = await fetch(`/api/kb/sessions?${params.toString()}`)
      const data = await res.json().catch(() => null)
      if (res.ok && data?.ok && Array.isArray(data.sessions)) {
        const list = data.sessions as KbChatSessionItem[]
        setSessions(list)
        if (opts?.autoSelectLatest && list.length > 0) {
          await loadSession(list[0].id)
        }
      }
    } catch { /* ignore */ } finally {
      setLoadingSessions(false)
    }
  }

  useEffect(() => {
    if (!historyOpen) return
    const timer = window.setTimeout(() => {
      void refreshSessions({ query: sessionQuery })
    }, 220)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionQuery, historyOpen])

  function handleNewChat() {
    setActiveSessionId(null)
    setMessages([])
    setExpandedCite(null)
    setHistoryOpen(false)
  }

  function handleStartRename(s: KbChatSessionItem, e: React.MouseEvent) {
    e.stopPropagation()
    setEditingSessionId(s.id)
    setEditingTitle(s.title)
  }

  async function handleConfirmRename(sessionId: string) {
    const nextTitle = editingTitle.trim()
    if (!nextTitle || renamingSession) return
    setRenamingSession(true)
    try {
      const res = await fetch(`/api/kb/sessions/${encodeURIComponent(sessionId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: nextTitle }),
      })
      const data = await res.json().catch(() => null)
      if (res.ok && data?.ok && data.session) {
        setSessions(prev => prev.map(item => (item.id === sessionId ? { ...item, title: data.session.title } : item)))
        setEditingSessionId(null)
        setEditingTitle('')
      }
    } catch { /* ignore */ } finally {
      setRenamingSession(false)
    }
  }

  function handleExportMarkdown() {
    if (messages.length === 0) return
    const activeMeta = sessions.find(s => s.id === activeSessionId)
    const title = activeMeta?.title || messages.find(m => m.role === 'user')?.content.slice(0, 36) || '知识库问答记录'
    const scopeLabel = activeJob?.label || (selectedTarget ? `靶点 ${selectedTarget}` : '全部知识库')
    const lines: string[] = [
      `# ${title}`,
      '',
      `- 范围：${scopeLabel}`,
      `- 导出时间：${new Date().toISOString().slice(0, 19).replace('T', ' ')}`,
      `- 消息数：${messages.length}`,
      '',
    ]
    let turnIdx = 0
    for (const m of messages) {
      if (m.role === 'user') {
        turnIdx += 1
        lines.push(`## Q${turnIdx}：用户提问`, '', m.content.trim(), '')
      } else {
        const eng = m.engine ? `（${m.engine}）` : ''
        lines.push(`### 助手回答${eng}`, '', m.content.trim(), '')
        if (m.citations && m.citations.length > 0) {
          lines.push('**引用来源**', '')
          for (const c of m.citations) {
            const label = [c.anchor, c.title].filter(Boolean).join(' ') || '引用'
            lines.push(c.url ? `- [${label}](${c.url})` : `- ${label}`)
          }
          lines.push('')
        }
      }
    }
    const md = `${lines.join('\n').trim()}\n`
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const safeName = title.replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40) || 'kb_chat'
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '')
    const a = document.createElement('a')
    a.href = url
    a.download = `kb-chat-${safeName}-${stamp}.md`
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
  }

  async function handleDeleteSession(sessionId: string, e: React.MouseEvent) {
    e.stopPropagation()
    try {
      const res = await fetch(`/api/kb/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' })
      if (res.ok) {
        setSessions(prev => prev.filter(s => s.id !== sessionId))
        if (activeSessionId === sessionId) {
          setActiveSessionId(null)
          setMessages([])
          setExpandedCite(null)
        }
      }
    } catch { /* ignore */ }
  }

  useEffect(() => {
    if (!open) return
    void refreshMeta()
    void refreshSessions({ autoSelectLatest: Boolean(activeJob) && !activeSessionId && messages.length === 0 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const prevJobKeyRef = useRef<string | null>(null)
  useEffect(() => {
    const key = activeJob ? `${activeJob.kind}:${activeJob.id}` : null
    if (key !== prevJobKeyRef.current) {
      prevJobKeyRef.current = key
      setActiveSessionId(null)
      setMessages([])
      setExpandedCite(null)
      setHistoryOpen(false)
      if (key) {
        if (activeJob?.targetId) {
          setSelectedTarget(activeJob.targetId.toUpperCase())
        } else {
          setSelectedTarget('')
        }
        if (open) {
          void refreshSessions({ autoSelectLatest: true, scopeJob: activeJob })
        }
      } else if (open) {
        void refreshSessions({ autoSelectLatest: false, scopeJob: null })
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeJob, open])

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

  function handleStop() {
    abortRef.current?.abort()
  }

  async function handleCopyMessage(msg: ChatMessage) {
    try {
      await navigator.clipboard.writeText(msg.content)
      setCopiedMsgId(msg.id)
      setTimeout(() => {
        setCopiedMsgId(prev => (prev === msg.id ? null : prev))
      }, 1800)
    } catch { /* ignore */ }
  }

  function handleRetryAt(msgIndex: number) {
    if (sending) return
    for (let i = msgIndex - 1; i >= 0; i--) {
      if (messages[i]?.role === 'user') {
        void handleSend(messages[i].content)
        return
      }
    }
  }

  async function handleSend(overrideQuestion?: string) {
    const q = (overrideQuestion ?? input).trim()
    if (!q || sending) return
    setInput('')
    const userMsg: ChatMessage = { id: `u_${Date.now()}`, role: 'user', content: q }
    const history = messages.slice(-10).map(m => ({ role: m.role, content: m.content }))
    setMessages(prev => [...prev, userMsg])
    setSending(true)
    setStreamStatus('正在连接知识库问答引擎…')
    setStreamingAnswer('')
    setLiveTools([])

    const ctrl = new AbortController()
    abortRef.current = ctrl
    let streamedText = ''

    try {
      const llm = getLlmEngineOverride()
      const res = await fetch('/api/kb/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        signal: ctrl.signal,
        body: JSON.stringify({
          question: q,
          sessionId: activeSessionId || undefined,
          scopeLabel: activeJob?.label || (selectedTarget || undefined),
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
        if (data.sessionId) {
          setActiveSessionId(data.sessionId)
          void refreshSessions()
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
            | { type: 'session'; sessionId: string; title?: string }
            | { type: 'status'; message: string }
            | { type: 'tool'; trace: KbToolTrace }
            | { type: 'delta'; text: string }
            | { type: 'done'; sessionId?: string; sessionTitle?: string; result: { answer: string; citations?: KbCitation[]; toolTrace?: KbToolTrace[]; engine?: string; durationMs?: number } }
            | { type: 'error'; message: string }
          if (ev.type === 'session') {
            setActiveSessionId(ev.sessionId)
          } else if (ev.type === 'status') {
            setStreamStatus(ev.message)
          } else if (ev.type === 'tool') {
            setLiveTools(prev => [...prev, ev.trace])
          } else if (ev.type === 'delta') {
            streamedText += ev.text
            setStreamingAnswer(streamedText)
          } else if (ev.type === 'done') {
            settled = true
            setStreamingAnswer('')
            if (ev.sessionId) {
              setActiveSessionId(ev.sessionId)
            }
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
            void refreshSessions()
          } else if (ev.type === 'error') {
            settled = true
            setStreamingAnswer('')
            setMessages(prev => [
              ...prev,
              {
                id: `a_${Date.now()}`,
                role: 'assistant',
                content: `查询失败：${ev.message}`,
                error: true,
              },
            ])
            void refreshSessions()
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
      if (!settled && !ctrl.signal.aborted) {
        setMessages(prev => [
          ...prev,
          { id: `a_${Date.now()}`, role: 'assistant', content: '连接提前中断，请重试。', error: true },
        ])
      }
    } catch (e) {
      if (ctrl.signal.aborted) {
        if (streamedText.trim()) {
          setMessages(prev => [
            ...prev,
            {
              id: `a_${Date.now()}`,
              role: 'assistant',
              content: `${streamedText.trim()}\n\n*（已手动停止生成）*`,
            },
          ])
        }
      } else {
        setMessages(prev => [
          ...prev,
          {
            id: `a_${Date.now()}`,
            role: 'assistant',
            content: `请求异常：${e instanceof Error ? e.message : String(e)}`,
            error: true,
          },
        ])
      }
    } finally {
      abortRef.current = null
      setSending(false)
      setStreamStatus('')
      setStreamingAnswer('')
      setLiveTools([])
    }
  }

  function openSaveDraft(msg: ChatMessage, msgIdx: number) {
    if (saveDraft?.msgId === msg.id) {
      setSaveDraft(null)
      setSaveError(null)
      return
    }
    let prevUser = ''
    for (let i = msgIdx - 1; i >= 0; i--) {
      if (messages[i]?.role === 'user') {
        prevUser = messages[i].content.trim()
        break
      }
    }
    const rawTitle = (prevUser || msg.content.split(/\r?\n/)[0] || '知识库问答结论')
      .replace(/^[#>*\-\s]+/, '')
      .replace(/\s+/g, ' ')
      .trim()
    const title = rawTitle.length > 60 ? `${rawTitle.slice(0, 60)}…` : rawTitle
    const combined = `${prevUser}\n${msg.content}`.toLowerCase()
    const category: 'expression' | 'crystallization' | 'cryoem' | 'negative_result' | 'literature_note' | 'general' =
      /cryo|冷冻|电镜|制样|微栅|emdb/.test(combined)
        ? 'cryoem'
        : /结晶|晶体|x-ray|xray|衍射|晶胞/.test(combined)
          ? 'crystallization'
          : /失败|阴性|包涵体|沉淀|聚集|无表达/.test(combined)
            ? 'negative_result'
            : /表达|纯化|载体|sf9|hek293|大肠杆菌|构体|construct/.test(combined)
              ? 'expression'
              : /pmid:|pmc:|文献|论文/.test(combined)
                ? 'literature_note'
                : 'general'
    const inferredTarget = (selectedTarget || activeTargetId || '').trim().toUpperCase()
    const content = prevUser ? `**问题**：${prevUser}\n\n${msg.content}` : msg.content
    setSaveError(null)
    setSaveDraft({
      msgId: msg.id,
      title,
      targetId: inferredTarget,
      category,
      outcome: 'info',
      content,
    })
  }

  async function handleSaveToKb() {
    if (!saveDraft || savingNote) return
    const title = saveDraft.title.trim()
    const content = saveDraft.content.trim()
    if (!title || !content) {
      setSaveError('标题和正文不能为空')
      return
    }
    setSavingNote(true)
    setSaveError(null)
    try {
      const res = await fetch('/api/kb/notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetId: saveDraft.targetId.trim() || undefined,
          title,
          category: saveDraft.category,
          outcome: saveDraft.outcome,
          content,
        }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok || !data?.ok) {
        setSaveError(data?.error || `保存失败（HTTP ${res.status}）`)
        return
      }
      const savedId = saveDraft.msgId
      setSavedMsgIds(prev => ({ ...prev, [savedId]: true }))
      setSaveDraft(null)
      setBackfillMsg(`已沉淀为内部实验记录「${title}」并同步建立知识库索引`)
      void refreshMeta()
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : String(e))
    } finally {
      setSavingNote(false)
    }
  }

  if (!open) return null

  const isMaintBusy = fetchingPmc || backfilling || reindexing || backingUp
  const isDocked = layout === 'docked'

  const panelContent = (
    <div
      className="flex h-full min-h-0 w-full flex-col bg-[#fafafb] dark:bg-[#0e1015]"
      role={isDocked ? 'complementary' : 'dialog'}
      aria-label="靶点结构知识库问答"
    >
      {/* 顶栏：单行精简，只保留高频对话控制 */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/75 bg-white/95 px-3.5 py-2.5 backdrop-blur-xs dark:bg-[#11141c]/95">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-[#3b5bdb]/[0.08] text-[#3b5bdb] ring-1 ring-[#3b5bdb]/15 dark:bg-[#5c7cfa]/15 dark:text-[#91a7ff] dark:ring-[#5c7cfa]/25">
            <Database className="size-3.5" />
          </span>
          <div className="min-w-0">
            <h2 className="truncate text-[13px] font-semibold leading-tight text-foreground">知识库问答</h2>
            <p className="truncate font-mono text-[10.5px] leading-tight tabular-nums text-muted-foreground">
              {stats
                ? `${stats.counts.targets} 靶点 · ${stats.counts.structures} PDB · ${stats.counts.literature} 文献`
                : '正在读取统计…'}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => {
              const next = !historyOpen
              setHistoryOpen(next)
              if (next) {
                setToolsOpen(false)
                void refreshSessions()
              }
            }}
            title="查看并回溯已保存的知识库对话历史"
            className={cn(
              'inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-md border px-2 text-[11px] font-medium transition',
              historyOpen
                ? 'border-primary/40 bg-primary/10 text-primary'
                : 'border-border text-muted-foreground hover:bg-accent hover:text-foreground',
            )}
          >
            <History className="size-3 shrink-0" />
            <span>历史</span>
            {sessions.length > 0 && (
              <span className="rounded-full bg-muted px-1.5 py-0 font-mono text-[10px] leading-4 text-muted-foreground">
                {sessions.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={handleNewChat}
            disabled={messages.length === 0 && !activeSessionId}
            title="开启新对话（当前对话已自动保存到历史）"
            className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-border px-2 text-[11px] font-medium text-muted-foreground transition hover:bg-accent hover:text-foreground disabled:opacity-45"
          >
            <MessageSquarePlus className="size-3 shrink-0" />
            <span>新对话</span>
          </button>
          <button
            type="button"
            onClick={handleExportMarkdown}
            disabled={messages.length === 0}
            aria-label="导出 Markdown"
            title="将当前对话（含引用来源）导出为 Markdown 文件"
            className="inline-flex size-7 shrink-0 items-center justify-center rounded-md border border-border text-muted-foreground transition hover:bg-accent hover:text-foreground disabled:opacity-40"
          >
            <FileDown className="size-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              const next = !toolsOpen
              setToolsOpen(next)
              if (next) setHistoryOpen(false)
            }}
            title="知识库维护工具（抓 PMC / 同步历史 / 离线重解析 / 热备份 / 管理页）"
            className={cn(
              'relative inline-flex size-7 shrink-0 items-center justify-center rounded-md border transition',
              toolsOpen || isMaintBusy
                ? 'border-primary/40 bg-primary/10 text-primary'
                : 'border-border text-muted-foreground hover:bg-accent hover:text-foreground',
            )}
          >
            <SlidersHorizontal className="size-3.5" />
            {isMaintBusy && <span className="absolute top-1 right-1 size-1.5 animate-pulse rounded-full bg-primary" />}
          </button>
          <button
            type="button"
            onClick={() => setIsFullscreen(v => !v)}
            aria-label={isFullscreen ? '退出全屏' : '全屏显示知识库问答'}
            title={isFullscreen ? '退出全屏 (Esc)' : '全屏显示'}
            className={cn(
              'inline-flex size-7 shrink-0 items-center justify-center rounded-md border transition',
              isFullscreen
                ? 'border-primary/40 bg-primary/10 text-primary'
                : 'border-border text-muted-foreground hover:bg-accent hover:text-foreground',
            )}
          >
            {isFullscreen ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => {
              setIsFullscreen(false)
              onOpenChange(false)
            }}
            aria-label="关闭知识库问答"
            title="收起知识库问答"
            className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition hover:bg-accent hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        </div>
      </div>

      {/* 统一紧凑上下文栏：融合范围锁定 + 来源筛选 + 联网补采 */}
      <div className="shrink-0 space-y-1.5 border-b border-border/70 bg-[#f4f5f7]/80 px-3.5 py-2 text-xs dark:bg-[#0b0d12]">
        {activeJob && (
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="shrink-0 rounded bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
                {activeJob.kind === 'batch' ? '合并报告' : activeJob.kind === 'project' ? '当前项目' : '当前报告'}
              </span>
              <span className="truncate text-[11.5px] font-medium text-foreground" title={activeJob.label}>
                {activeJob.label}
              </span>
            </div>
            {onClearActiveJob && (
              <button
                type="button"
                onClick={onClearActiveJob}
                className="inline-flex shrink-0 items-center gap-0.5 rounded px-1.5 py-0.5 text-[10.5px] font-medium text-primary transition hover:bg-primary/10"
              >
                切回全库
                <X className="size-2.5" />
              </button>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1.5">
          {!activeJob && (
            <select
              id="kb-target-scope"
              aria-label="靶点查询范围"
              value={selectedTarget}
              onChange={e => setSelectedTarget(e.target.value)}
              className="h-7 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-[11.5px] outline-none focus:ring-2 focus:ring-ring/30"
            >
              <option value="">全部知识库（跨靶点）</option>
              {targets.map(t => (
                <option key={t.id} value={t.id}>
                  {t.uniprotId || t.id} · {t.proteinName.slice(0, 22)} ({t.counts.structures} PDB)
                </option>
              ))}
            </select>
          )}
          <select
            aria-label="知识来源范围"
            value={sourceScope}
            onChange={e => setSourceScope(e.target.value as 'all' | 'public_db' | 'internal_exp' | 'genius_report')}
            className="h-7 rounded-md border border-border bg-background px-2 text-[11.5px] outline-none focus:ring-2 focus:ring-ring/30"
          >
            <option value="all">全部来源</option>
            <option value="public_db">仅公共库</option>
            <option value="internal_exp">仅内部记录</option>
            <option value="genius_report">仅实测/复盘</option>
          </select>
          <button
            type="button"
            disabled={sourceScope === 'internal_exp' || sourceScope === 'genius_report'}
            onClick={() => setEnableExternalTools(v => !v)}
            title="允许按需联网补采 RCSB 实验元数据与 Europe PMC Methods 段落（本地 14 天缓存）"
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
        </div>
      </div>

      {/* 可折叠数据维护工具栏（低频运维操作收拢） */}
      {toolsOpen && (
        <div className="shrink-0 border-b border-border bg-muted/15 px-3.5 py-2.5">
          <div className="mb-2 flex items-center justify-between text-[11px]">
            <span className="font-medium text-foreground">知识库数据维护</span>
            <a
              href="/kb"
              className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
            >
              打开独立管理页
              <ExternalLink className="size-3" />
            </a>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={handleFetchPmcMethods}
              disabled={fetchingPmc}
              title="为当前范围文献批量抓取 PMC 开源全文 Methods 章节并切块入库"
              className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-background px-2 text-[11px] font-medium text-muted-foreground transition hover:bg-accent hover:text-foreground disabled:opacity-50"
            >
              <BookOpen className={cn('size-3', fetchingPmc && 'animate-pulse text-primary')} />
              {fetchingPmc ? '抓取中…' : '抓 PMC 全文'}
            </button>
            <button
              type="button"
              onClick={handleBackfill}
              disabled={backfilling}
              title="将历史已完成的评估作业一键同步到知识库"
              className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-background px-2 text-[11px] font-medium text-muted-foreground transition hover:bg-accent hover:text-foreground disabled:opacity-50"
            >
              <RefreshCw className={cn('size-3', backfilling && 'animate-spin')} />
              {backfilling ? '同步中…' : '同步历史评估'}
            </button>
            <button
              type="button"
              onClick={handleReindex}
              disabled={reindexing}
              title="零外网请求：从本地 Raw Data Lake 离线重解析并重建 FTS5 索引"
              className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-background px-2 text-[11px] font-medium text-muted-foreground transition hover:bg-accent hover:text-foreground disabled:opacity-50"
            >
              <RotateCcw className={cn('size-3', reindexing && 'animate-spin')} />
              {reindexing ? '重解析中…' : '离线重解析'}
            </button>
            <button
              type="button"
              onClick={handleHotBackup}
              disabled={backingUp}
              title="执行 SQLite WAL 安全热备份（VACUUM INTO）并打包 Raw Data Lake"
              className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-background px-2 text-[11px] font-medium text-muted-foreground transition hover:bg-accent hover:text-foreground disabled:opacity-50"
            >
              <Download className={cn('size-3', backingUp && 'animate-bounce text-primary')} />
              {backingUp ? '备份中…' : '热备份'}
            </button>
          </div>
        </div>
      )}

      {/* 运维操作状态提示条 */}
      {backfillMsg && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-emerald-500/20 bg-emerald-500/[0.07] px-3.5 py-1.5 text-[11px] text-emerald-700 dark:text-emerald-300">
          <div className="flex flex-wrap items-center gap-2">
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
          <button
            type="button"
            onClick={() => {
              setBackfillMsg(null)
              setBackupLinks(null)
            }}
            aria-label="关闭提示"
            className="shrink-0 rounded p-0.5 opacity-70 hover:opacity-100"
          >
            <X className="size-3" />
          </button>
        </div>
      )}

      {/* 历史会话抽屉面板 */}
      {historyOpen && (
        <div className="shrink-0 border-b border-border bg-muted/20 px-3.5 py-2.5">
          <div className="mb-2 flex items-center justify-between gap-2 text-[11px]">
            <span className="font-medium text-foreground">
              历史对话{activeJob ? '（当前范围）' : ''} · 点击回看并继续追问
            </span>
            <button
              type="button"
              onClick={() => setHistoryOpen(false)}
              className="text-muted-foreground hover:text-foreground"
            >
              收起
            </button>
          </div>
          <div className="relative mb-2">
            <Search className="pointer-events-none absolute top-1/2 left-2 size-3 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              value={sessionQuery}
              onChange={e => setSessionQuery(e.target.value)}
              placeholder="搜索历史会话标题或对话内容…"
              className="h-7 w-full rounded-md border border-border bg-background pr-6 pl-7 text-[11.5px] text-foreground outline-none focus:border-primary"
            />
            {sessionQuery && (
              <button
                type="button"
                onClick={() => setSessionQuery('')}
                aria-label="清空搜索"
                className="absolute top-1/2 right-1.5 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                <X className="size-3" />
              </button>
            )}
          </div>
          {loadingSessions ? (
            <div className="flex items-center gap-1.5 py-3 text-xs text-muted-foreground">
              <LoaderCircle className="size-3.5 animate-spin" />
              正在读取历史会话…
            </div>
          ) : sessions.length === 0 ? (
            <p className="py-3 text-xs text-muted-foreground">
              {sessionQuery.trim() ? '未找到匹配的历史会话。' : '暂无保存的对话记录，发送消息后将自动持久化保存。'}
            </p>
          ) : (
            <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
              {sessions.map(s => {
                const isActive = s.id === activeSessionId
                const isLoading = s.id === loadingSessionId
                const isEditing = editingSessionId === s.id
                return (
                  <div
                    key={s.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      if (!isEditing) void loadSession(s.id)
                    }}
                    onKeyDown={e => {
                      if (!isEditing && (e.key === 'Enter' || e.key === ' ')) {
                        e.preventDefault()
                        void loadSession(s.id)
                      }
                    }}
                    className={cn(
                      'group flex cursor-pointer items-center justify-between gap-1.5 rounded-lg border px-2.5 py-2 text-xs transition',
                      isActive
                        ? 'border-primary/45 bg-primary/10 text-foreground'
                        : 'border-border/80 bg-background hover:border-primary/30 hover:bg-accent/40',
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      {isEditing ? (
                        <div
                          className="flex items-center gap-1"
                          onClick={e => e.stopPropagation()}
                        >
                          <input
                            type="text"
                            autoFocus
                            value={editingTitle}
                            onChange={e => setEditingTitle(e.target.value)}
                            onKeyDown={e => {
                              if (e.key === 'Enter') {
                                e.preventDefault()
                                void handleConfirmRename(s.id)
                              } else if (e.key === 'Escape') {
                                setEditingSessionId(null)
                                setEditingTitle('')
                              }
                            }}
                            className="h-6 min-w-0 flex-1 rounded border border-primary bg-background px-1.5 text-[11.5px] text-foreground outline-none"
                          />
                          <button
                            type="button"
                            disabled={renamingSession}
                            onClick={() => void handleConfirmRename(s.id)}
                            title="保存名称"
                            className="inline-flex size-6 shrink-0 items-center justify-center rounded bg-primary/15 text-primary hover:bg-primary/25 disabled:opacity-40"
                          >
                            <Check className="size-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingSessionId(null)
                              setEditingTitle('')
                            }}
                            title="取消"
                            className="inline-flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent"
                          >
                            <X className="size-3" />
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          <span className="shrink-0 rounded bg-muted px-1 py-0.5 text-[10px] font-medium text-muted-foreground">
                            {scopeBadgeLabel(s.scopeKind)}
                          </span>
                          <span className="truncate font-medium text-foreground" title={s.title}>
                            {s.title}
                          </span>
                          {isLoading && <LoaderCircle className="size-3 shrink-0 animate-spin text-primary" />}
                        </div>
                      )}
                      <div className="mt-0.5 flex items-center gap-2 text-[10.5px] text-muted-foreground">
                        <span>{s.messageCount} 条消息</span>
                        {s.scopeLabel && <span className="truncate max-w-[160px]">{s.scopeLabel}</span>}
                        <span className="ml-auto shrink-0 font-mono">{formatSessionTime(s.updatedAt)}</span>
                      </div>
                    </div>
                    {!isEditing && (
                      <div className="flex shrink-0 items-center gap-0.5">
                        <button
                          type="button"
                          onClick={e => handleStartRename(s, e)}
                          title="重命名该会话"
                          className="inline-flex size-6 items-center justify-center rounded text-muted-foreground opacity-65 transition hover:bg-accent hover:text-foreground group-hover:opacity-100"
                        >
                          <Pencil className="size-3" />
                        </button>
                        <button
                          type="button"
                          onClick={e => void handleDeleteSession(s.id, e)}
                          title="删除该历史会话"
                          className="inline-flex size-6 items-center justify-center rounded text-muted-foreground opacity-65 transition hover:bg-destructive/10 hover:text-destructive group-hover:opacity-100"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* 对话区 */}
      <div className={cn('flex-1 overflow-y-auto py-3.5', isFullscreen ? 'px-6' : 'px-3.5')}>
        <div className={cn('space-y-3.5', isFullscreen && 'mx-auto w-full max-w-5xl')}>
        {loadingSessionId ? (
          <div className="flex items-center justify-center gap-2 py-12 text-xs text-muted-foreground">
            <LoaderCircle className="size-4 animate-spin text-primary" />
            正在加载历史对话上下文…
          </div>
        ) : messages.length === 0 ? (
          <div className="space-y-3.5 py-2">
            <div className="rounded-xl border-0 bg-white p-3.5 text-xs leading-relaxed text-muted-foreground shadow-[0_1px_2px_rgba(16,24,40,0.04),0_2px_6px_-1px_rgba(16,24,40,0.03),0_0_0_1px_rgba(16,24,40,0.065)] dark:bg-[#151821] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.065),0_1px_3px_rgba(0,0,0,0.55),0_0_0_1px_rgba(255,255,255,0.075)]">
              <div className="mb-1 flex items-center gap-1.5 text-[12px] font-semibold text-foreground">
                <Sparkles className="size-3.5 text-[#3b5bdb] dark:text-[#748ffc]" />
                {activeJob ? '对照当前报告即时追问' : '全库原始元数据 + 混合检索问答'}
              </div>
              <p className="text-[11.5px] leading-relaxed">
                自动关联 UniProt 注释、RCSB 表达/结晶/电镜条件、PMC Methods 与实测复盘；每条结论均附可点击溯源锚点，对话自动保存并衔接上下文。
              </p>
            </div>
            <div className="space-y-1.5">
              <p className="px-0.5 text-[11px] font-medium text-muted-foreground">
                {activeJob
                  ? `针对本${activeJob.kind === 'batch' ? '合并报告' : activeJob.kind === 'project' ? '项目' : '评估报告'}的快速提问`
                  : '快速提问示例'}
              </p>
              <div className={cn('grid gap-1.5', isDocked && !isFullscreen ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2')}>
                {(activeJob
                  ? (activeJob.kind === 'batch' ? BATCH_STARTER_QUESTIONS : activeJob.kind === 'project' ? PROJECT_STARTER_QUESTIONS : JOB_STARTER_QUESTIONS)
                  : STARTER_QUESTIONS
                ).map(q => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => void handleSend(q)}
                    className="group flex items-start justify-between gap-2 rounded-lg border-0 bg-white px-3 py-2 text-left text-[12px] leading-snug text-foreground/90 shadow-[0_1px_2px_rgba(16,24,40,0.04),0_0_0_1px_rgba(16,24,40,0.065)] transition hover:shadow-[0_2px_6px_rgba(16,24,40,0.07),0_0_0_1px_rgba(59,91,219,0.28)] dark:bg-[#151821] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.055),0_1px_2px_rgba(0,0,0,0.45),0_0_0_1px_rgba(255,255,255,0.07)] dark:hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_2px_6px_rgba(0,0,0,0.55),0_0_0_1px_rgba(92,124,250,0.35)]"
                  >
                    <span>{q}</span>
                    <ArrowUpRight className="mt-0.5 size-3.5 shrink-0 text-muted-foreground/50 transition group-hover:text-[#3b5bdb] dark:group-hover:text-[#748ffc]" />
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
            messages.map((m, msgIdx) => (
              <div
                key={m.id}
                className={cn(
                  'flex flex-col gap-1.5',
                  m.role === 'user' ? 'items-end' : 'items-start',
                )}
              >
                <div
                  className={cn(
                    'rounded-xl px-3.5 py-2.5 text-xs leading-relaxed',
                    m.role === 'user'
                      ? 'max-w-[90%] bg-[#18181b] text-white shadow-[0_1px_2px_rgba(0,0,0,0.14),inset_0_1px_0_rgba(255,255,255,0.1)] dark:bg-[#4c6ef5] dark:shadow-[0_1px_2px_rgba(0,0,0,0.4),inset_0_1px_0_rgba(255,255,255,0.16)]'
                      : m.error
                        ? 'w-full max-w-[96%] border border-destructive/40 bg-destructive/10 text-destructive'
                        : 'w-full max-w-[96%] border-0 bg-white text-foreground shadow-[0_1px_2px_rgba(16,24,40,0.04),0_2px_6px_-1px_rgba(16,24,40,0.03),0_0_0_1px_rgba(16,24,40,0.065)] dark:bg-[#151821] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.065),0_1px_3px_rgba(0,0,0,0.55),0_0_0_1px_rgba(255,255,255,0.075)]',
                  )}
                >
                  {m.role === 'user' ? (
                    <p className="whitespace-pre-wrap">{m.content}</p>
                  ) : (
                    <div className="prose prose-xs dark:prose-invert max-w-none prose-p:my-1.5 prose-headings:my-2 prose-ul:my-1.5 prose-ol:my-1.5">
                      <ReactMarkdown
                        remarkPlugins={[remarkGfm]}
                        components={{
                          table: ({ children }) => (
                            <div className="not-prose my-2.5 w-full overflow-hidden rounded-lg border border-border/80 bg-background/60 shadow-2xs">
                              {!isFullscreen && (
                                <div className="flex items-center justify-between border-b border-border/60 bg-muted/40 px-2.5 py-1 text-[10px] text-muted-foreground">
                                  <span>宽表格可横向滚动查看</span>
                                  <button
                                    type="button"
                                    onClick={() => setIsFullscreen(true)}
                                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium text-primary transition hover:bg-primary/10"
                                  >
                                    <Maximize2 className="size-2.5" />
                                    全屏查看
                                  </button>
                                </div>
                              )}
                              <div className="w-full overflow-x-auto">
                                <table className="w-full min-w-[540px] border-collapse text-left text-[11px] leading-snug">
                                  {children}
                                </table>
                              </div>
                            </div>
                          ),
                          thead: ({ children }) => (
                            <thead className="border-b border-border bg-muted/70 text-[10.5px] font-semibold text-foreground/90">
                              {children}
                            </thead>
                          ),
                          tbody: ({ children }) => (
                            <tbody className="divide-y divide-border/60">{children}</tbody>
                          ),
                          tr: ({ children }) => (
                            <tr className="odd:bg-background even:bg-muted/20 transition-colors hover:bg-accent/35">
                              {children}
                            </tr>
                          ),
                          th: ({ children }) => (
                            <th className="whitespace-nowrap border-r border-border/40 px-2.5 py-1.5 text-left font-semibold last:border-r-0">
                              {children}
                            </th>
                          ),
                          td: ({ children }) => (
                            <td className="border-r border-border/35 px-2.5 py-1.5 align-top leading-relaxed text-foreground/90 last:border-r-0">
                              {children}
                            </td>
                          ),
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
                            if (isBioDatabaseUrl(href)) {
                              const siteLabel = href?.includes('rcsb.org') ? 'RCSB PDB' : href?.includes('pubmed.') ? 'PubMed' : 'PMC'
                              return (
                                <a
                                  href={href}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title={`在新标签页打开 ${siteLabel}`}
                                  className="mx-0.5 inline-flex items-center gap-0.5 rounded border border-primary/30 bg-primary/8 px-1.5 py-0 align-baseline font-mono text-[10.5px] font-medium text-primary no-underline transition hover:border-primary/60 hover:bg-primary/15"
                                >
                                  <span>{children}</span>
                                  <ExternalLink className="size-2.5 shrink-0 opacity-75" />
                                </a>
                              )
                            }
                            return (
                              <a href={href} target="_blank" rel="noopener noreferrer" className="text-primary underline-offset-2 hover:underline">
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
                          const directUrl = c.url || resolveExternalBioUrl(c.anchor)
                          return (
                            <span
                              key={key}
                              className={cn(
                                'inline-flex items-center overflow-hidden rounded-md border font-mono text-[10.5px] transition',
                                active
                                  ? 'border-primary bg-primary/10 text-primary'
                                  : 'border-border bg-muted/40 text-muted-foreground',
                              )}
                            >
                              <button
                                type="button"
                                onClick={() => setExpandedCite(active ? null : key)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 hover:text-foreground"
                                title="点击展开证据摘录"
                              >
                                <BookOpen className="size-2.5" />
                                {c.anchor}
                              </button>
                              {directUrl && (
                                <a
                                  href={directUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title={`直接跳转外站查看 ${c.anchor}`}
                                  className="inline-flex items-center border-l border-border/70 px-1.5 py-0.5 text-primary hover:bg-primary/10"
                                >
                                  <ExternalLink className="size-2.5" />
                                </a>
                              )}
                            </span>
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

                    <div className="flex flex-wrap items-center gap-2 text-[10.5px] text-muted-foreground">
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
                      <span className="ml-auto inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openSaveDraft(m, msgIdx)}
                          className={cn(
                            'inline-flex items-center gap-0.5 transition hover:text-foreground',
                            savedMsgIds[m.id] && 'text-emerald-600 dark:text-emerald-400',
                            saveDraft?.msgId === m.id && 'text-primary',
                          )}
                          title="将本条问答结论一键沉淀为内部实验记录"
                        >
                          {savedMsgIds[m.id] ? <Check className="size-3" /> : <BookmarkPlus className="size-3" />}
                          {savedMsgIds[m.id] ? '已入库' : '沉淀入库'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleCopyMessage(m)}
                          className="inline-flex items-center gap-0.5 hover:text-foreground"
                          title="复制 Markdown 回答"
                        >
                          {copiedMsgId === m.id ? <Check className="size-3 text-emerald-500" /> : <Copy className="size-3" />}
                          {copiedMsgId === m.id ? '已复制' : '复制'}
                        </button>
                        <button
                          type="button"
                          disabled={sending}
                          onClick={() => handleRetryAt(msgIdx)}
                          className="inline-flex items-center gap-0.5 hover:text-foreground disabled:opacity-40"
                          title="重新生成本条回答"
                        >
                          <RotateCcw className="size-3" />
                          重试
                        </button>
                      </span>
                    </div>

                    {saveDraft?.msgId === m.id && (
                      <div className="space-y-2 rounded-lg border border-primary/30 bg-card p-2.5 text-[11px] shadow-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-foreground">沉淀为内部实验记录</span>
                          <button
                            type="button"
                            onClick={() => {
                              setSaveDraft(null)
                              setSaveError(null)
                            }}
                            className="text-muted-foreground hover:text-foreground"
                            aria-label="关闭沉淀表单"
                          >
                            <X className="size-3.5" />
                          </button>
                        </div>
                        <input
                          type="text"
                          value={saveDraft.title}
                          onChange={e => setSaveDraft(prev => (prev ? { ...prev, title: e.target.value } : prev))}
                          placeholder="记录标题"
                          className="w-full rounded-md border border-border bg-background px-2 py-1 text-[11.5px] text-foreground outline-none focus:border-primary"
                        />
                        <div className="grid grid-cols-3 gap-1.5">
                          <input
                            type="text"
                            value={saveDraft.targetId}
                            onChange={e => setSaveDraft(prev => (prev ? { ...prev, targetId: e.target.value } : prev))}
                            placeholder="靶点 (可选)"
                            className="rounded-md border border-border bg-background px-2 py-1 font-mono text-[11px] text-foreground outline-none focus:border-primary"
                          />
                          <select
                            value={saveDraft.category}
                            onChange={e =>
                              setSaveDraft(prev =>
                                prev ? { ...prev, category: e.target.value as typeof prev.category } : prev,
                              )
                            }
                            className="rounded-md border border-border bg-background px-1.5 py-1 text-[11px] text-foreground outline-none focus:border-primary"
                          >
                            <option value="expression">表达纯化</option>
                            <option value="crystallization">结晶衍射</option>
                            <option value="cryoem">冷冻电镜</option>
                            <option value="negative_result">阴性/排坑</option>
                            <option value="literature_note">文献笔记</option>
                            <option value="general">通用记录</option>
                          </select>
                          <select
                            value={saveDraft.outcome}
                            onChange={e =>
                              setSaveDraft(prev =>
                                prev ? { ...prev, outcome: e.target.value as typeof prev.outcome } : prev,
                              )
                            }
                            className="rounded-md border border-border bg-background px-1.5 py-1 text-[11px] text-foreground outline-none focus:border-primary"
                          >
                            <option value="info">参考结论</option>
                            <option value="success">已验证成功</option>
                            <option value="in_progress">进行中</option>
                            <option value="failed">失败教训</option>
                          </select>
                        </div>
                        <textarea
                          rows={4}
                          value={saveDraft.content}
                          onChange={e => setSaveDraft(prev => (prev ? { ...prev, content: e.target.value } : prev))}
                          className="w-full resize-y rounded-md border border-border bg-background px-2 py-1.5 text-[11px] leading-relaxed text-foreground outline-none focus:border-primary"
                        />
                        {saveError && (
                          <p className="text-[10.5px] text-destructive">{saveError}</p>
                        )}
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setSaveDraft(null)
                              setSaveError(null)
                            }}
                            className="rounded-md border border-border px-2 py-1 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            disabled={savingNote}
                            onClick={() => void handleSaveToKb()}
                            className="inline-flex items-center gap-1 rounded-md bg-primary px-2.5 py-1 text-[11px] font-medium text-primary-foreground transition hover:bg-primary/90 disabled:opacity-50"
                          >
                            {savingNote && <LoaderCircle className="size-3 animate-spin" />}
                            {savingNote ? '入库中…' : '保存入库'}
                          </button>
                        </div>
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
                {m.role === 'assistant' && m.error && (
                  <div className="flex items-center gap-2 text-[10.5px] text-muted-foreground">
                    <button
                      type="button"
                      disabled={sending}
                      onClick={() => handleRetryAt(msgIdx)}
                      className="inline-flex items-center gap-1 rounded border border-border px-2 py-0.5 hover:bg-accent hover:text-foreground disabled:opacity-40"
                    >
                      <RotateCcw className="size-3" />
                      重新提问
                    </button>
                  </div>
                )}
              </div>
            ))
          )}

          {sending && (
            <div className="space-y-2">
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
              {streamingAnswer && (
                <div className="w-full max-w-[96%] rounded-xl border-0 bg-white px-3.5 py-2.5 text-xs leading-relaxed text-foreground shadow-[0_1px_2px_rgba(16,24,40,0.04),0_0_0_1px_rgba(59,91,219,0.22)] dark:bg-[#151821] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.065),0_1px_3px_rgba(0,0,0,0.55),0_0_0_1px_rgba(92,124,250,0.3)]">
                  <div className="prose prose-xs dark:prose-invert max-w-none prose-p:my-1.5 prose-headings:my-2">
                    <ReactMarkdown
                      remarkPlugins={[remarkGfm]}
                      components={{
                        table: ({ children }) => (
                          <div className="not-prose my-2.5 w-full overflow-hidden rounded-lg border border-border/80 bg-background/60 shadow-2xs">
                            {!isFullscreen && (
                              <div className="flex items-center justify-between border-b border-border/60 bg-muted/40 px-2.5 py-1 text-[10px] text-muted-foreground">
                                <span>宽表格可横向滚动查看</span>
                                <button
                                  type="button"
                                  onClick={() => setIsFullscreen(true)}
                                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium text-primary transition hover:bg-primary/10"
                                >
                                  <Maximize2 className="size-2.5" />
                                  全屏查看
                                </button>
                              </div>
                            )}
                            <div className="w-full overflow-x-auto">
                              <table className="w-full min-w-[540px] border-collapse text-left text-[11px] leading-snug">
                                {children}
                              </table>
                            </div>
                          </div>
                        ),
                        thead: ({ children }) => (
                          <thead className="border-b border-border bg-muted/70 text-[10.5px] font-semibold text-foreground/90">
                            {children}
                          </thead>
                        ),
                        tbody: ({ children }) => (
                          <tbody className="divide-y divide-border/60">{children}</tbody>
                        ),
                        tr: ({ children }) => (
                          <tr className="odd:bg-background even:bg-muted/20">
                            {children}
                          </tr>
                        ),
                        th: ({ children }) => (
                          <th className="whitespace-nowrap border-r border-border/40 px-2.5 py-1.5 text-left font-semibold last:border-r-0">
                            {children}
                          </th>
                        ),
                        td: ({ children }) => (
                          <td className="border-r border-border/35 px-2.5 py-1.5 align-top leading-relaxed text-foreground/90 last:border-r-0">
                            {children}
                          </td>
                        ),
                        a: ({ href, children }) => (
                          <a
                            href={href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={
                              isBioDatabaseUrl(href)
                                ? 'mx-0.5 inline-flex items-center gap-0.5 rounded border border-primary/30 bg-primary/8 px-1.5 py-0 align-baseline font-mono text-[10.5px] font-medium text-primary no-underline hover:bg-primary/15'
                                : 'text-primary underline-offset-2 hover:underline'
                            }
                          >
                            <span>{children}</span>
                            {isBioDatabaseUrl(href) && <ExternalLink className="size-2.5 shrink-0 opacity-75" />}
                          </a>
                        ),
                      }}
                    >
                      {linkifyCitationAnchors(streamingAnswer)}
                    </ReactMarkdown>
                  </div>
                  <span className="mt-1 inline-block h-3 w-1.5 animate-pulse rounded-xs bg-primary/70 align-middle" />
                </div>
              )}
            </div>
          )}
          <div ref={bottomRef} />
        </div>
      </div>

      {/* 输入区：内置提示词模板 + 统一卡片式输入框 */}
      <form
        onSubmit={e => {
          e.preventDefault()
          void handleSend()
        }}
        className={cn('shrink-0 border-t border-border/75 bg-white/95 py-3 dark:bg-[#11141c]', isFullscreen ? 'px-6' : 'px-3')}
      >
        <div className={cn(isFullscreen && 'mx-auto w-full max-w-5xl')}>
        {presetsOpen && (
          <div className="mb-2 rounded-xl border-0 bg-white p-2 shadow-[0_4px_16px_-2px_rgba(16,24,40,0.1),0_0_0_1px_rgba(16,24,40,0.08)] dark:bg-[#151821] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.065),0_8px_24px_rgba(0,0,0,0.55),0_0_0_1px_rgba(255,255,255,0.08)]">
            <div className="mb-1.5 flex items-center justify-between px-1 text-[11px]">
              <span className="font-medium text-foreground">内置结构化提示词模板（约束表格列与必含章节）</span>
              <button
                type="button"
                onClick={() => setPresetsOpen(false)}
                className="text-muted-foreground hover:text-foreground"
                aria-label="关闭模板面板"
              >
                <X className="size-3.5" />
              </button>
            </div>
            <div className="grid max-h-48 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
              {KB_PROMPT_PRESETS.map(preset => (
                <div
                  key={preset.id}
                  className="flex flex-col justify-between gap-1 rounded-lg border border-border/80 bg-background p-2 text-left transition hover:border-primary/40"
                >
                  <div>
                    <div className="text-[11.5px] font-medium text-foreground">{preset.label}</div>
                    <div className="mt-0.5 text-[10px] leading-snug text-muted-foreground">{preset.shortDesc}</div>
                  </div>
                  <div className="mt-1 flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setInput(preset.prompt)
                        setPresetsOpen(false)
                      }}
                      className="rounded border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-accent hover:text-foreground"
                    >
                      填入编辑
                    </button>
                    <button
                      type="button"
                      disabled={sending}
                      onClick={() => {
                        setPresetsOpen(false)
                        void handleSend(preset.prompt)
                      }}
                      className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary hover:bg-primary/20 disabled:opacity-45"
                    >
                      直接发送
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
        <div className="rounded-xl border-0 bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04),0_0_0_1px_rgba(16,24,40,0.09)] transition focus-within:shadow-[0_0_0_1px_rgba(59,91,219,0.45),0_0_0_3px_rgba(59,91,219,0.12)] dark:bg-[#151821] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_0_0_1px_rgba(255,255,255,0.09)] dark:focus-within:shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_0_0_1px_rgba(92,124,250,0.5),0_0_0_3px_rgba(92,124,250,0.15)]">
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
            placeholder={activeJob ? '针对左侧报告内容提问，支持多轮追问…' : '输入关于靶点结构、表达宿主、结晶/电镜条件、配体或文献的问题…'}
            className="w-full resize-none bg-transparent px-3 pt-2.5 pb-1 text-xs leading-relaxed outline-none placeholder:text-muted-foreground/70"
          />
          <div className="flex items-center justify-between gap-2 px-2.5 pb-2">
            <div className="flex min-w-0 items-center gap-2">
              <button
                type="button"
                onClick={() => setPresetsOpen(v => !v)}
                title="选择内置结构化提示词模板（规范表格格式与必含内容）"
                className={cn(
                  'inline-flex h-6 shrink-0 items-center gap-1 rounded-md border px-2 text-[10.5px] font-medium transition',
                  presetsOpen
                    ? 'border-primary/45 bg-primary/10 text-primary'
                    : 'border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground',
                )}
              >
                <BookOpen className="size-3" />
                <span>提示词模板</span>
              </button>
              <span className="truncate text-[10.5px] text-muted-foreground/75">
                {activeSessionId ? '对话已自动保存' : 'Enter 发送'}
              </span>
            </div>
            {sending ? (
              <button
                type="button"
                onClick={handleStop}
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg bg-destructive px-3 text-[11.5px] font-medium text-destructive-foreground transition hover:bg-destructive/90"
              >
                <Square className="size-2.5 fill-current" />
                停止
              </button>
            ) : (
              <button
                type="submit"
                disabled={!input.trim()}
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg bg-[#18181b] px-3 text-[11.5px] font-medium text-white shadow-[0_1px_2px_rgba(0,0,0,0.18),inset_0_1px_0_rgba(255,255,255,0.12)] transition hover:bg-[#27272a] disabled:opacity-45 dark:bg-[#4c6ef5] dark:hover:bg-[#5c7cfa] dark:shadow-[0_1px_2px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.18)]"
              >
                <Send className="size-3" />
                发送
              </button>
            )}
          </div>
        </div>
        </div>
      </form>
    </div>
  )

  if (isFullscreen) {
    return (
      <div className="fixed inset-0 z-50 flex flex-col bg-background">
        {panelContent}
      </div>
    )
  }

  if (isDocked) {
    return (
      <>
        {resizing && <div className="fixed inset-0 z-50 cursor-col-resize select-none" />}
        {/* 桌面端：右侧并列粘性分屏，对齐 h-12 顶栏并在 1280px 屏下自适应夹紧宽度 */}
        <aside
          style={{ width: dockWidth }}
          className="relative hidden shrink-0 border-l border-black/[0.06] bg-background lg:sticky lg:top-12 lg:flex lg:h-[calc(100dvh-3rem)] lg:flex-col dark:border-white/[0.07] print:hidden"
        >
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="调整知识库问答面板宽度"
            title="左右拖拽调整宽度，双击恢复默认宽度"
            onMouseDown={e => {
              e.preventDefault()
              setResizing(true)
            }}
            onDoubleClick={() => {
              const resetW = typeof window !== 'undefined'
                ? clampDockWidth(window.innerWidth <= 1366 ? Math.min(defaultWidth, 380) : defaultWidth, window.innerWidth)
                : defaultWidth
              setDockWidth(resetW)
              try {
                window.localStorage.removeItem(DOCK_WIDTH_STORAGE_KEY)
              } catch { /* ignore */ }
            }}
            className={cn(
              'group absolute inset-y-0 -left-1 z-20 w-2 cursor-col-resize transition-colors',
              resizing ? 'bg-[#3b5bdb]/35 dark:bg-[#748ffc]/35' : 'hover:bg-[#3b5bdb]/20 dark:hover:bg-[#748ffc]/25',
            )}
          />
          {panelContent}
        </aside>

        {/* 窄屏/平板：自动退化为侧滑抽屉，避免挤压报告 */}
        <div className="fixed inset-0 z-50 flex justify-end bg-black/40 backdrop-blur-[2px] lg:hidden print:hidden">
          <div className="h-full w-full max-w-xl border-l border-border shadow-2xl">
            {panelContent}
          </div>
        </div>
      </>
    )
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40 backdrop-blur-[2px]">
      <div className="h-full w-full max-w-2xl border-l border-border shadow-2xl">
        {panelContent}
      </div>
    </div>
  )
}
