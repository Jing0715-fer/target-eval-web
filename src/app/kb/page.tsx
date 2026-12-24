'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import Link from 'next/link'
import {
  ArrowLeft,
  BarChart3,
  BookOpen,
  ChevronDown,
  Database,
  Download,
  ExternalLink,
  FileText,
  FlaskConical,
  HardDrive,
  LoaderCircle,
  MessageSquare,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Square,
  Trash2,
  Upload,
  Wrench,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { StudioShell } from '@/components/layout/studio-shell'
import { AppFooter } from '@/components/eval/app-footer'
import { useBgSync } from '@/components/providers/bg-sync-provider'

const KbChatDrawer = dynamic(() => import('@/components/eval/kb-chat-drawer').then(m => m.KbChatDrawer), { ssr: false })
const GeniusCompareTab = dynamic(() => import('@/components/kb/genius-compare-tab').then(m => m.GeniusCompareTab), { ssr: false })

interface KbStatsResp {
  ok: boolean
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
  rawLake?: {
    totalFiles: number
    totalBytes: number
    bySource: Record<string, { files: number; bytes: number }>
  }
}

interface KbTargetRow {
  id: string
  uniprotId: string | null
  proteinName: string
  geneNames: string[]
  organism: string | null
  sequenceLength: number | null
  updatedAt: string
  counts: { structures: number; literatures: number; notes: number; chunks: number }
}

interface KbStructureRow {
  targetId: string
  pdbId: string
  isDirect: boolean
  method: string | null
  normalizedMethod?: string
  resolution: number | null
  title: string | null
  releaseDate: string | null
  hostOrganisms: string[]
  normalizedHosts?: string[]
  mutations: string[]
  ligands: Array<{ compId: string; name?: string | null }>
}

interface AggregateData {
  totalTargets: number
  totalStructures: number
  byMethod: Array<{ method: string; count: number; minResolution: number | null; medianResolution: number | null; withLigandCount: number; withMutationCount: number }>
  byHost: Array<{ host: string; count: number; minResolution: number | null; medianResolution: number | null; samplePdbs: string[] }>
  resolutionBuckets: Record<string, number>
  topLigands: Array<{ compId: string; name: string | null; count: number }>
}

interface InternalNoteRow {
  id: string
  jobId: string
  targetId: string
  title: string
  category: string
  outcome: string
  fileName: string | null
  preview: string
  charCount: number
  isManual: boolean
  updatedAt: string
}

interface CompletenessCatalogItem {
  key: string
  label: string
  shortLabel: string
  enrichMode?: string
}

interface TargetCompletenessItem {
  targetId: string
  completenessPct: number
  coveredCount: number
  totalSources: number
  sources: Record<string, boolean>
  missingEnrichModes: string[]
}

interface CompletenessResp {
  ok: boolean
  avgCompletenessPct: number
  catalog: CompletenessCatalogItem[]
  items: TargetCompletenessItem[]
}

interface BackupRow {
  name: string
  createdAt: string
  dbBytes: number
  rawArchiveFile: string | null
  rawArchiveBytes: number
  kbCounts: Record<string, number>
}

type TabKey = 'targets' | 'genius_reports' | 'structures' | 'notes' | 'backups'

const CATEGORY_LABELS: Record<string, string> = {
  expression: '表达纯化',
  crystallization: '结晶筛选',
  cryoem: '冷冻电镜',
  negative_result: '负结果/避坑',
  literature_note: '文献笔记',
  general: '通用记录',
}

const OUTCOME_BADGE: Record<string, { label: string; cls: string }> = {
  success: { label: '成功', cls: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' },
  failed: { label: '失败/负结果', cls: 'border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400' },
  in_progress: { label: '进行中', cls: 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400' },
  info: { label: '参考', cls: 'border-border bg-muted/50 text-muted-foreground' },
}

function fmtBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export default function KnowledgeBasePage() {
  const [tab, setTab] = useState<TabKey>('targets')
  const [chatOpen, setChatOpen] = useState(false)
  const [chatTarget, setChatTarget] = useState<string | null>(null)
  const [maintMenuOpen, setMaintMenuOpen] = useState(false)
  const maintMenuRef = useRef<HTMLDivElement>(null)
  const targetSearchRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!maintMenuOpen) return
    const onDown = (e: MouseEvent) => {
      if (maintMenuRef.current && !maintMenuRef.current.contains(e.target as Node)) {
        setMaintMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [maintMenuOpen])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (tab !== 'targets' || e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target as HTMLElement | null)?.isContentEditable) return
      e.preventDefault()
      targetSearchRef.current?.focus()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [tab])

  const [stats, setStats] = useState<KbStatsResp | null>(null)
  const [targets, setTargets] = useState<KbTargetRow[]>([])
  const [targetsLoading, setTargetsLoading] = useState(true)
  const [completeness, setCompleteness] = useState<CompletenessResp | null>(null)
  const [targetQuery, setTargetQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')

  const [agg, setAgg] = useState<AggregateData | null>(null)
  const [structures, setStructures] = useState<KbStructureRow[]>([])
  const [structuresLoading, setStructuresLoading] = useState(false)
  const [structMethod, setStructMethod] = useState('')
  const [structHost, setStructHost] = useState('')
  const [structMaxRes, setStructMaxRes] = useState('')
  const [structLigand, setStructLigand] = useState('')

  const [notes, setNotes] = useState<InternalNoteRow[]>([])
  const [noteTitle, setNoteTitle] = useState('')
  const [noteTarget, setNoteTarget] = useState('')
  const [noteCategory, setNoteCategory] = useState('expression')
  const [noteOutcome, setNoteOutcome] = useState('success')
  const [noteContent, setNoteContent] = useState('')
  const [noteFile, setNoteFile] = useState<File | null>(null)
  const [submittingNote, setSubmittingNote] = useState(false)

  const [backups, setBackups] = useState<BackupRow[]>([])
  const [notice, setNotice] = useState<string | null>(null)
  const [selectedTargetIds, setSelectedTargetIds] = useState<Set<string>>(new Set())
  const {
    kbRevision,
    isTaskRunning,
    getTask,
    startSingleOp,
    startKbBatchEnrich,
    stopTask,
  } = useBgSync()
  const batchTask = getTask('kb_batch_enrich')
  const batchRunning = batchTask?.status === 'running'

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(targetQuery.trim()), 200)
    return () => clearTimeout(t)
  }, [targetQuery])

  const loadTargets = useCallback(async (q: string, signal?: AbortSignal) => {
    setTargetsLoading(true)
    try {
      const tRes = await fetch(`/api/kb/targets?limit=120${q ? `&q=${encodeURIComponent(q)}` : ''}`, { signal })
        .then(r => r.json())
        .catch(() => null)
      if (signal?.aborted) return
      if (tRes?.ok) setTargets(tRes.items ?? [])
    } finally {
      if (!signal?.aborted) setTargetsLoading(false)
    }
  }, [])

  const loadStats = useCallback(async () => {
    const sRes = await fetch('/api/kb/stats').then(r => r.json()).catch(() => null)
    if (sRes?.ok) setStats(sRes)
  }, [])

  const loadCompleteness = useCallback(async () => {
    const cRes = await fetch('/api/kb/completeness?limit=120').then(r => r.json()).catch(() => null)
    if (cRes?.ok) setCompleteness(cRes)
  }, [])

  const loadCore = useCallback(async () => {
    void loadTargets(debouncedQuery)
    void loadStats()
    void loadCompleteness()
  }, [debouncedQuery, loadTargets, loadStats, loadCompleteness])

  const loadAggregate = useCallback(async (signal?: AbortSignal) => {
    const aRes = await fetch('/api/kb/aggregate', { signal }).then(r => r.json()).catch(() => null)
    if (!signal?.aborted && aRes?.ok) setAgg(aRes)
  }, [])

  const loadStructures = useCallback(async (signal?: AbortSignal) => {
    setStructuresLoading(true)
    try {
      const params = new URLSearchParams({ limit: '60' })
      if (structMethod) params.set('method', structMethod)
      if (structHost) params.set('host', structHost)
      if (structMaxRes) params.set('maxResolution', structMaxRes)
      if (structLigand) params.set('ligand', structLigand)
      const stRes = await fetch(`/api/kb/structures?${params.toString()}`, { signal })
        .then(r => r.json())
        .catch(() => null)
      if (!signal?.aborted && stRes?.ok) setStructures(stRes.items ?? [])
    } finally {
      if (!signal?.aborted) setStructuresLoading(false)
    }
  }, [structMethod, structHost, structMaxRes, structLigand])

  const loadNotes = useCallback(async () => {
    const res = await fetch('/api/kb/notes?limit=80').then(r => r.json()).catch(() => null)
    if (res?.ok) setNotes(res.items ?? [])
  }, [])

  const loadBackups = useCallback(async () => {
    const res = await fetch('/api/kb/backup').then(r => r.json()).catch(() => null)
    if (res?.ok) setBackups(res.items ?? [])
  }, [])

  useEffect(() => {
    void loadStats()
    void loadCompleteness()
  }, [loadStats, loadCompleteness])
  useEffect(() => {
    const ac = new AbortController()
    void loadTargets(debouncedQuery, ac.signal)
    return () => ac.abort()
  }, [debouncedQuery, loadTargets])
  useEffect(() => {
    if (tab !== 'structures') return
    if (agg) return
    const ac = new AbortController()
    void loadAggregate(ac.signal)
    return () => ac.abort()
  }, [tab, agg, loadAggregate])
  useEffect(() => {
    if (tab !== 'structures') return
    const ac = new AbortController()
    const timer = setTimeout(() => {
      void loadStructures(ac.signal)
    }, 180)
    return () => {
      clearTimeout(timer)
      ac.abort()
    }
  }, [tab, loadStructures])
  useEffect(() => { if (tab === 'notes') void loadNotes() }, [tab, loadNotes])
  useEffect(() => { if (tab === 'backups') void loadBackups() }, [tab, loadBackups])
  useEffect(() => {
    if (kbRevision === 0) return
    void loadCore()
    if (tab === 'backups') void loadBackups()
    if (tab === 'structures') {
      void loadAggregate()
      void loadStructures()
    }
  }, [kbRevision, tab, loadCore, loadBackups, loadAggregate, loadStructures])

  function runOp(
    key: string,
    label: string,
    endpoint: string,
    body: Record<string, unknown>,
    onOk: (d: Record<string, unknown>) => string,
  ) {
    void startSingleOp({
      id: `kb_${key}`,
      label,
      domain: 'kb',
      endpoint,
      body,
      formatSummary: onOk,
    })
  }

  function toggleSelectTarget(id: string) {
    setSelectedTargetIds(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function toggleSelectAllVisible() {
    const visibleIds = targets.map(t => t.id)
    const allSelected = visibleIds.length > 0 && visibleIds.every(id => selectedTargetIds.has(id))
    if (allSelected) {
      setSelectedTargetIds(new Set())
    } else {
      setSelectedTargetIds(new Set(visibleIds))
    }
  }

  function runBatchEnrich(targetList: KbTargetRow[], mode: 'all' | 'homolog_pdb') {
    if (targetList.length === 0) return
    setSelectedTargetIds(new Set())
    void startKbBatchEnrich({
      targets: targetList.map(t => ({ id: t.id, uniprotId: t.uniprotId, proteinName: t.proteinName })),
      mode,
    })
  }

  async function handleCreateNote(e: React.FormEvent) {
    e.preventDefault()
    if (submittingNote) return
    setSubmittingNote(true)
    setNotice(null)
    try {
      let res: Response
      if (noteFile) {
        const fd = new FormData()
        fd.append('file', noteFile)
        if (noteTitle.trim()) fd.append('title', noteTitle.trim())
        if (noteTarget) fd.append('targetId', noteTarget)
        fd.append('category', noteCategory)
        fd.append('outcome', noteOutcome)
        if (noteContent.trim()) fd.append('content', noteContent.trim())
        res = await fetch('/api/kb/notes', { method: 'POST', body: fd })
      } else {
        res = await fetch('/api/kb/notes', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: noteTitle,
            targetId: noteTarget || undefined,
            category: noteCategory,
            outcome: noteOutcome,
            content: noteContent,
          }),
        })
      }
      const data = await res.json()
      if (data?.ok) {
        setNotice(`已入库内部记录「${data.title}」（${data.citationAnchor}，生成 ${data.chunksCreated} 个检索块）`)
        setNoteTitle('')
        setNoteContent('')
        setNoteFile(null)
        await Promise.all([loadNotes(), loadCore()])
      } else {
        setNotice(data?.error || '保存失败')
      }
    } catch {
      setNotice('导入请求失败')
    } finally {
      setSubmittingNote(false)
    }
  }

  async function handleDeleteNote(id: string) {
    const res = await fetch(`/api/kb/notes?id=${encodeURIComponent(id)}`, { method: 'DELETE' }).then(r => r.json()).catch(() => null)
    if (res?.ok) {
      setNotice('已删除该条内部记录及其检索切块')
      await Promise.all([loadNotes(), loadCore()])
    }
  }

  return (
    <StudioShell
      activeNav="kb"
      pageTitle="结构生物学靶点知识库"
      pageMeta={
        stats ? (
          <span className="font-mono text-[11px] tabular-nums text-muted-foreground/85">
            {stats.counts.targets} 靶点 · {stats.counts.structures} PDB · {stats.counts.chunks} 切块
          </span>
        ) : undefined
      }
      forceCompact={chatOpen}
      onOpenKbAssistant={() => { setChatTarget(null); setChatOpen(true) }}
      headerActions={
        <>
          <div ref={maintMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setMaintMenuOpen(v => !v)}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition',
                maintMenuOpen
                  ? 'bg-[#3b5bdb]/10 text-[#3b5bdb] dark:bg-[#5c7cfa]/15 dark:text-[#91a7ff]'
                  : 'text-muted-foreground hover:bg-black/[0.045] hover:text-foreground dark:hover:bg-white/[0.06]',
              )}
            >
              {isTaskRunning('kb_backfill') || isTaskRunning('kb_pmc') || isTaskRunning('kb_reindex') || isTaskRunning('kb_backup') ? (
                <LoaderCircle className="size-3.5 animate-spin text-[#3b5bdb] dark:text-[#748ffc]" />
              ) : (
                <Wrench className="size-3.5" />
              )}
              <span className="hidden sm:inline">数据维护</span>
              <ChevronDown className={cn('size-3 opacity-70 transition-transform', maintMenuOpen && 'rotate-180')} />
            </button>
            {maintMenuOpen && (
              <div className="absolute top-full right-0 z-40 mt-1.5 w-52 rounded-xl border-0 bg-white p-1.5 shadow-[0_8px_24px_-4px_rgba(16,24,40,0.12),0_0_0_1px_rgba(16,24,40,0.08)] dark:bg-[#151821] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.07),0_12px_32px_rgba(0,0,0,0.6),0_0_0_1px_rgba(255,255,255,0.09)]">
                <button
                  type="button"
                  disabled={isTaskRunning('kb_backfill')}
                  onClick={() => {
                    setMaintMenuOpen(false)
                    runOp('backfill', '同步历史评估作业', '/api/kb/backfill', { limit: 100 }, d => `已同步 ${d.processed} 个历史评估作业到知识库`)
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-foreground transition hover:bg-accent disabled:opacity-50"
                >
                  <RefreshCw className={cn('size-3.5 text-muted-foreground', isTaskRunning('kb_backfill') && 'animate-spin text-primary')} />
                  <span>{isTaskRunning('kb_backfill') ? '同步历史中…' : '同步历史评估'}</span>
                </button>
                <button
                  type="button"
                  disabled={isTaskRunning('kb_pmc')}
                  onClick={() => {
                    setMaintMenuOpen(false)
                    runOp('pmc', '抓取 PMC Methods', '/api/kb/pmc', { limit: 15 }, d => `PMC Methods 抓取完成：新增 ${d.enriched} 篇（+${d.chunksUpserted} 检索块）`)
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-foreground transition hover:bg-accent disabled:opacity-50"
                >
                  <BookOpen className={cn('size-3.5 text-muted-foreground', isTaskRunning('kb_pmc') && 'animate-pulse text-primary')} />
                  <span>{isTaskRunning('kb_pmc') ? '抓取 PMC 中…' : '抓 PMC Methods'}</span>
                </button>
                <div className="my-1 border-t border-border/70" />
                <button
                  type="button"
                  disabled={isTaskRunning('kb_reindex')}
                  onClick={() => {
                    setMaintMenuOpen(false)
                    runOp('reindex', '离线重解析与 FTS5 重建', '/api/kb/reindex', { rebuildFts: true }, d => `离线重解析完成：FTS5 重建 ${d.ftsRebuilt} 检索块`)
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-foreground transition hover:bg-accent disabled:opacity-50"
                >
                  <RotateCcw className={cn('size-3.5 text-muted-foreground', isTaskRunning('kb_reindex') && 'animate-spin text-primary')} />
                  <span>{isTaskRunning('kb_reindex') ? '重解析中…' : '离线重解析 & FTS5'}</span>
                </button>
                <button
                  type="button"
                  disabled={isTaskRunning('kb_backup')}
                  onClick={() => {
                    setMaintMenuOpen(false)
                    runOp('backup', '创建 SQLite 热备份', '/api/kb/backup', { includeRawLake: true }, d => `热备份已生成：${(d.backup as BackupRow)?.name}`)
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-foreground transition hover:bg-accent disabled:opacity-50"
                >
                  <Download className="size-3.5 text-muted-foreground" />
                  <span>{isTaskRunning('kb_backup') ? '热备份中…' : '创建 SQLite 热备份'}</span>
                </button>
              </div>
            )}
          </div>
          <button
            type="button"
            disabled={isTaskRunning('kb_enrich')}
            onClick={() => runOp('enrich', '知识库全源补全', '/api/kb/enrich', { mode: 'all', limit: 8 }, d => {
              const hp = d.homologPdb as { enriched?: number; ligandsLinked?: number } | null
              const ch = d.chembl as { enriched?: number } | null
              const af = d.alphafold as { enriched?: number } | null
              const em = d.emdb as { enriched?: number } | null
              const pk = d.pdbeKb as { enriched?: number } | null
              const sp = d.stringPpi as { enriched?: number } | null
              const ep = d.europePmc as { recoveredMethods?: number; preprintsAdded?: number } | null
              const ot = d.openTargets as { enriched?: number } | null
              return `同源PDB +${hp?.enriched ?? 0}（配体 +${hp?.ligandsLinked ?? 0}） · EMDB +${em?.enriched ?? 0} · PDBe-KB +${pk?.enriched ?? 0} · STRING +${sp?.enriched ?? 0} · EuropePMC +${(ep?.recoveredMethods ?? 0) + (ep?.preprintsAdded ?? 0)} · OpenTargets +${ot?.enriched ?? 0} · ChEMBL +${ch?.enriched ?? 0} · AF域 +${af?.enriched ?? 0}`
            })}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-[#3b5bdb] transition hover:bg-[#3b5bdb]/[0.07] dark:text-[#748ffc] dark:hover:bg-[#5c7cfa]/12 disabled:opacity-50"
          >
            <BarChart3 className={cn('size-3.5', isTaskRunning('kb_enrich') && 'animate-pulse')} />
            <span className="hidden sm:inline">{isTaskRunning('kb_enrich') ? '补全中…' : '全源补全'}</span>
          </button>
          <button
            type="button"
            onClick={() => setChatOpen(v => !v)}
            className={cn(
              'inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition',
              chatOpen
                ? 'bg-[#3b5bdb]/10 text-[#3b5bdb] ring-1 ring-[#3b5bdb]/25 hover:bg-[#3b5bdb]/15 dark:bg-[#5c7cfa]/15 dark:text-[#91a7ff] dark:ring-[#5c7cfa]/30'
                : 'bg-[#18181b] text-white shadow-[0_1px_2px_rgba(0,0,0,0.18),inset_0_1px_0_rgba(255,255,255,0.12)] hover:bg-[#27272a] dark:bg-[#4c6ef5] dark:hover:bg-[#5c7cfa] dark:shadow-[0_1px_2px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.18)]',
            )}
          >
            <MessageSquare className="size-3.5" />
            {chatOpen ? '收起问答' : '分屏问答'}
          </button>
        </>
      }
    >
      <div className="flex min-w-0 flex-1 items-start print:block">
        <div className="flex min-h-[calc(100dvh-3rem)] min-w-0 flex-1 flex-col @container print:block print:min-h-0">
          <main
            className={cn(
              'mx-auto w-full flex-1 space-y-4 px-4 py-4 sm:px-5 print:max-w-none print:p-0',
              chatOpen ? 'max-w-none lg:px-4 xl:px-5' : 'max-w-[1720px] lg:px-6 xl:px-7',
            )}
          >
        {notice && (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2 text-xs text-emerald-700 dark:text-emerald-300">
            {notice}
          </div>
        )}

        {/* 统计总览卡片 */}
        <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {[
            { label: '已收录靶点', val: stats?.counts.targets ?? '—' },
            { label: '去重 PDB 结构', val: stats?.counts.structures ?? '—' },
            { label: '共晶配体', val: stats?.counts.ligands ?? '—' },
            { label: '文献（含 Methods）', val: stats ? `${stats.counts.literature} (${stats.counts.methodsLiterature ?? 0})` : '—' },
            { label: '内部实验记录', val: stats?.counts.notes ?? '—' },
            { label: '检索切块 / Raw Lake', val: stats ? `${stats.counts.chunks} / ${fmtBytes(stats.rawLake?.totalBytes ?? 0)}` : '—' },
          ].map(card => (
            <div
              key={card.label}
              className="rounded-xl border-0 bg-white px-4 py-3.5 shadow-[0_1px_2px_rgba(16,24,40,0.04),0_2px_6px_-1px_rgba(16,24,40,0.03),0_0_0_1px_rgba(16,24,40,0.065)] transition-shadow duration-150 hover:shadow-[0_2px_8px_rgba(16,24,40,0.07),0_0_0_1px_rgba(59,91,219,0.22)] dark:bg-[#151821] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.065),0_1px_3px_rgba(0,0,0,0.55),0_0_0_1px_rgba(255,255,255,0.075)] dark:hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_2px_8px_rgba(0,0,0,0.6),0_0_0_1px_rgba(92,124,250,0.3)]"
            >
              <div className="text-[11px] font-medium text-muted-foreground">{card.label}</div>
              <div className="mt-1.5 font-mono text-lg font-semibold leading-none tracking-tight tabular-nums text-foreground">
                {card.val}
              </div>
            </div>
          ))}
        </section>

        {/* 标签导航 */}
        <div className="inline-flex flex-wrap gap-1 rounded-lg bg-[#f2f3f6] p-1 ring-1 ring-black/[0.05] dark:bg-[#0d0f15] dark:ring-white/[0.06]">
          {([
            ['targets', '靶点档案', Database],
            ['genius_reports', 'Genius 制样对比与检索', FlaskConical],
            ['structures', '结构与宿主分析', BarChart3],
            ['notes', '内部实验记录 & 文档导入', FileText],
            ['backups', 'Raw Lake 与热备份', HardDrive],
          ] as const).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-all',
                tab === key
                  ? 'bg-white font-semibold text-foreground shadow-[0_1px_2px_rgba(16,24,40,0.08),0_0_0_1px_rgba(16,24,40,0.06)] dark:bg-[#1a1e29] dark:text-[#f4f5f7] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_1px_2px_rgba(0,0,0,0.4)]'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <Icon className={cn('size-3.5', tab === key && 'text-[#3b5bdb] dark:text-[#748ffc]')} />
              {label}
            </button>
          ))}
        </div>

        {/* Tab 1: 靶点档案 */}
        {tab === 'targets' && (() => {
          const selectedTargets = targets.filter(t => selectedTargetIds.has(t.id))
          const incompleteTargets = targets.filter(t => {
            const comp = completeness?.items.find(c => c.targetId === t.id)
            return !comp || comp.completenessPct < 100
          })
          const allVisibleSelected = targets.length > 0 && targets.every(t => selectedTargetIds.has(t.id))
          return (
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <div className="relative max-w-sm flex-1">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                  <input
                    ref={targetSearchRef}
                    value={targetQuery}
                    onChange={e => setTargetQuery(e.target.value)}
                    placeholder="按 UniProt ID / 基因名 / 蛋白名筛选…"
                    className="h-8 w-full rounded-lg border border-border bg-background pr-8 pl-8 text-xs outline-none focus:ring-2 focus:ring-ring/30"
                  />
                  {!targetQuery && (
                    <kbd className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 rounded border border-border/80 bg-muted/60 px-1 font-mono text-[10px] text-muted-foreground/75">/</kbd>
                  )}
                </div>
                <span className="shrink-0 text-xs text-muted-foreground">共 {targets.length} 个靶点</span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {selectedTargets.length > 0 ? (
                  <>
                    <span className="rounded-md bg-primary/10 px-2 py-1 text-[11px] font-medium text-primary">
                      已选 {selectedTargets.length} 项
                    </span>
                    <button
                      type="button"
                      disabled={batchRunning}
                      onClick={() => runBatchEnrich(selectedTargets, 'all')}
                      className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#0d9488] px-2.5 text-xs font-medium text-white hover:bg-[#0d9488]/90 disabled:opacity-50"
                    >
                      <RefreshCw className={cn('size-3.5', batchRunning && 'animate-spin')} />
                      批量全源补全 ({selectedTargets.length})
                    </button>
                    <button
                      type="button"
                      disabled={batchRunning}
                      onClick={() => runBatchEnrich(selectedTargets, 'homolog_pdb')}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#0d9488]/40 bg-[#0d9488]/10 px-2.5 text-xs font-medium text-[#0d9488] hover:bg-[#0d9488]/15 disabled:opacity-50"
                    >
                      <Database className="size-3.5" />
                      仅补全同源 PDB ({selectedTargets.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedTargetIds(new Set())}
                      className="inline-flex h-8 items-center rounded-lg border border-border bg-card px-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
                    >
                      清空
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={batchRunning || incompleteTargets.length === 0}
                      onClick={() => runBatchEnrich(incompleteTargets, 'all')}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#0d9488]/40 bg-[#0d9488]/10 px-2.5 text-xs font-medium text-[#0d9488] hover:bg-[#0d9488]/15 disabled:opacity-50"
                      title="后台逐个补全列表中完整度未达 100% 的全部靶点（切换页面或继续操作均不中断）"
                    >
                      <RefreshCw className={cn('size-3.5', batchRunning && 'animate-spin')} />
                      批量补全未完整 ({incompleteTargets.length})
                    </button>
                    <button
                      type="button"
                      disabled={batchRunning || targets.length === 0}
                      onClick={() => runBatchEnrich(targets, 'homolog_pdb')}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-card px-2.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
                      title="后台为当前列表所有靶点快速回填缺失的 BLAST 同源 PDB 元数据与配体（切换页面不中断）"
                    >
                      <Database className="size-3.5" />
                      全部回填同源 PDB ({targets.length})
                    </button>
                  </>
                )}
              </div>
            </div>

            {batchTask?.status === 'running' && batchTask.progress && (
              <div className="rounded-xl border border-[#0d9488]/30 bg-[#0d9488]/5 px-3.5 py-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 font-medium text-foreground">
                    <LoaderCircle className="size-3.5 animate-spin text-[#0d9488]" />
                    <span>
                      后台{batchTask.label}：
                      <span className="font-mono"> {batchTask.progress.done}/{batchTask.progress.total}</span>
                    </span>
                    {batchTask.progress.currentLabel && (
                      <span className="text-muted-foreground">· 当前：{batchTask.progress.currentLabel}</span>
                    )}
                    <span className="text-muted-foreground">
                      · 同源 PDB +{batchTask.progress.homologEnriched ?? 0}（配体 +{batchTask.progress.ligandsLinked ?? 0}）
                    </span>
                    {batchTask.progress.failed > 0 && (
                      <span className="text-amber-600 dark:text-amber-400">· 失败 {batchTask.progress.failed}</span>
                    )}
                    <span className="text-[11px] text-muted-foreground/80">· 可自由切换页面或提问，同步不会中断</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => stopTask('kb_batch_enrich')}
                    className="inline-flex h-7 items-center gap-1 rounded-md border border-rose-500/40 bg-rose-500/10 px-2.5 text-[11px] font-medium text-rose-600 hover:bg-rose-500/15 dark:text-rose-400"
                  >
                    <Square className="size-3 fill-current" />
                    停止
                  </button>
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-[#0d9488] transition-all duration-300"
                    style={{ width: `${Math.round((batchTask.progress.done / Math.max(1, batchTask.progress.total)) * 100)}%` }}
                  />
                </div>
              </div>
            )}

            <div className="overflow-x-auto rounded-xl border-0 bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04),0_2px_6px_-1px_rgba(16,24,40,0.03),0_0_0_1px_rgba(16,24,40,0.065)] dark:bg-[#151821] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.065),0_1px_3px_rgba(0,0,0,0.55),0_0_0_1px_rgba(255,255,255,0.075)]">
              <table className="w-full min-w-[990px] text-left text-xs">
                <thead className="border-b border-border/70 bg-[#f8f9fb] text-[11px] text-muted-foreground dark:bg-[#0d0f15]">
                  <tr>
                    <th className="w-9 px-3 py-2">
                      <input
                        type="checkbox"
                        aria-label="全选当前列表靶点"
                        checked={allVisibleSelected}
                        onChange={toggleSelectAllVisible}
                        disabled={targets.length === 0}
                        className="size-3.5 rounded border-border accent-[#0d9488]"
                      />
                    </th>
                    <th className="whitespace-nowrap px-3 py-2">靶点 ID</th>
                    <th className="whitespace-nowrap px-3 py-2">蛋白名称 / 基因</th>
                    <th className="whitespace-nowrap px-3 py-2">种属</th>
                    <th className="whitespace-nowrap px-3 py-2">长度</th>
                    <th className="whitespace-nowrap px-3 py-2">PDB</th>
                    <th className="whitespace-nowrap px-3 py-2">文献</th>
                    <th className="whitespace-nowrap px-3 py-2">10 源完整度矩阵</th>
                    <th className="whitespace-nowrap px-3 py-2 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {targets.map(t => (
                    <tr key={t.id} className={cn('hover:bg-muted/20', selectedTargetIds.has(t.id) && 'bg-[#0d9488]/5')}>
                      <td className="w-9 px-3 py-2">
                        <input
                          type="checkbox"
                          aria-label={`选择 ${t.uniprotId || t.id}`}
                          checked={selectedTargetIds.has(t.id)}
                          onChange={() => toggleSelectTarget(t.id)}
                          className="size-3.5 rounded border-border accent-[#0d9488]"
                        />
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 font-mono font-medium">
                        {t.uniprotId ? (
                          <a
                            href={`https://www.uniprot.org/uniprotkb/${t.uniprotId}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 whitespace-nowrap text-primary hover:underline"
                          >
                            {t.uniprotId}
                            <ExternalLink className="size-3 shrink-0" />
                          </a>
                        ) : t.id}
                      </td>
                      <td className="max-w-[240px] truncate px-3 py-2">
                        <div className="truncate font-medium" title={t.proteinName}>{t.proteinName}</div>
                        {t.geneNames.length > 0 && (
                          <div className="truncate text-[10.5px] text-muted-foreground">{t.geneNames.slice(0, 4).join(', ')}</div>
                        )}
                      </td>
                      <td className="max-w-[150px] truncate whitespace-nowrap px-3 py-2 text-muted-foreground" title={t.organism || ''}>{t.organism || '—'}</td>
                      <td className="whitespace-nowrap px-3 py-2 font-mono">{t.sequenceLength ? `${t.sequenceLength} aa` : '—'}</td>
                      <td className="whitespace-nowrap px-3 py-2 font-mono">{t.counts.structures}</td>
                      <td className="whitespace-nowrap px-3 py-2 font-mono">{t.counts.literatures}</td>
                      <td className="min-w-[200px] max-w-[240px] px-3 py-2">
                        {(() => {
                          const comp = completeness?.items.find(c => c.targetId === t.id)
                          if (!comp) return <span className="font-mono text-muted-foreground">{t.counts.chunks} 块</span>
                          return (
                            <div className="flex flex-col gap-1">
                              <div className="flex items-center gap-1.5">
                                <div className="h-1.5 w-16 overflow-hidden rounded-full bg-muted">
                                  <div
                                    className={cn(
                                      'h-full rounded-full transition-all',
                                      comp.completenessPct >= 70 ? 'bg-emerald-500' : comp.completenessPct >= 40 ? 'bg-amber-500' : 'bg-slate-400',
                                    )}
                                    style={{ width: `${comp.completenessPct}%` }}
                                  />
                                </div>
                                <span className="font-mono text-[10.5px] font-medium">
                                  {comp.coveredCount}/{comp.totalSources} ({comp.completenessPct}%)
                                </span>
                              </div>
                              <div className="flex flex-wrap gap-1">
                                {(completeness?.catalog ?? []).map(srcMeta => {
                                  const ok = Boolean(comp.sources[srcMeta.key])
                                  return (
                                    <span
                                      key={srcMeta.key}
                                      title={`${srcMeta.label}：${ok ? '已收录' : '未收录'}`}
                                      className={cn(
                                        'rounded px-1 py-px font-mono text-[9px]',
                                        ok
                                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                          : 'bg-muted text-muted-foreground/60',
                                      )}
                                    >
                                      {srcMeta.shortLabel}
                                    </span>
                                  )
                                })}
                              </div>
                            </div>
                          )
                        })()}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right">
                        <div className="inline-flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            disabled={isTaskRunning(`kb_enrich_${t.id}`)}
                            onClick={() => runOp(`enrich_${t.id}`, `补全 ${t.uniprotId || t.id}`, '/api/kb/enrich', { mode: 'all', targetId: t.id, limit: 1 }, d => {
                              const hp = d.homologPdb as { enriched?: number; ligandsLinked?: number } | null
                              const suffix = hp && (hp.enriched ?? 0) > 0 ? `（回填同源 PDB ${hp.enriched} 条，关联配体 ${hp.ligandsLinked ?? 0} 条）` : ''
                              return `已完成 ${t.uniprotId || t.id} 的全源扩展与同源 PDB 补全${suffix}`
                            })}
                            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded border border-border px-2 py-1 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
                            title="后台为该靶点一键补全同源 PDB 元数据与配体 + 7 源扩展数据（不阻塞其他操作）"
                          >
                            <RefreshCw className={cn('size-3 shrink-0', isTaskRunning(`kb_enrich_${t.id}`) && 'animate-spin')} />
                            {isTaskRunning(`kb_enrich_${t.id}`) ? '补全中' : '补全'}
                          </button>
                          <button
                            type="button"
                            onClick={() => { setChatTarget(t.id); setChatOpen(true) }}
                            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded border border-border px-2 py-1 text-[11px] hover:bg-accent"
                          >
                            <MessageSquare className="size-3 shrink-0" />
                            针对提问
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {targets.length === 0 && (
                    <tr>
                      <td colSpan={9} className="px-4 py-8 text-center text-muted-foreground">
                        {targetsLoading ? (
                          <span className="inline-flex items-center gap-2">
                            <LoaderCircle className="size-4 animate-spin text-primary" />
                            正在加载靶点档案…
                          </span>
                        ) : (
                          '知识库暂无靶点记录，请完成靶点评估或点击右上角「数据维护 → 同步历史评估」。'
                        )}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
          )
        })()}

        {/* Tab 1.5: Genius 跨项目制样条件对比与专属检索 */}
        {tab === 'genius_reports' && (
          <GeniusCompareTab
            onAskCompare={tid => {
              setChatTarget(tid)
              setChatOpen(true)
            }}
          />
        )}

        {/* Tab 2: 结构与宿主分析 */}
        {tab === 'structures' && (
          <section className="space-y-4">
            {agg && (
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                <div className="te-card p-4">
                  <h3 className="mb-2.5 text-xs font-semibold">标准表达宿主分布（去重 PDB 共 {agg.totalStructures} 个）</h3>
                  <div className="space-y-2">
                    {agg.byHost.map(h => {
                      const pct = agg.totalStructures ? Math.round((h.count / agg.totalStructures) * 100) : 0
                      return (
                        <div key={h.host} className="space-y-1 text-xs">
                          <div className="flex justify-between">
                            <span className="font-medium">{h.host}</span>
                            <span className="font-mono text-muted-foreground">
                              {h.count} ({pct}%) · 最优 {h.minResolution ?? '—'}Å
                            </span>
                          </div>
                          <div className="h-1.5 overflow-hidden rounded-full bg-[#e6e8ec] dark:bg-white/[0.08]">
                            <div className="h-full rounded-full bg-gradient-to-r from-[#3b5bdb] to-[#4c6ef5] dark:from-[#5c7cfa] dark:to-[#748ffc]" style={{ width: `${Math.max(4, pct)}%` }} />
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
                <div className="te-card p-4">
                  <h3 className="mb-2.5 text-xs font-semibold">实验方法与分辨率中位数</h3>
                  <div className="space-y-2 text-xs">
                    {agg.byMethod.map(m => (
                      <div key={m.method} className="flex items-center justify-between rounded-lg bg-[#f8f9fb] px-3 py-2 ring-1 ring-black/[0.045] dark:bg-[#0d0f15] dark:ring-white/[0.06]">
                        <span className="font-medium">{m.method}</span>
                        <span className="font-mono text-muted-foreground">
                          {m.count} 个 · 最优 {m.minResolution ?? '—'}Å · 中位 {m.medianResolution ?? '—'}Å · 含配体 {m.withLigandCount}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* 筛选栏 */}
            <div className="flex flex-wrap items-center gap-2">
              <select value={structMethod} onChange={e => setStructMethod(e.target.value)} className="h-8 rounded-lg border border-border bg-background px-2 text-xs">
                <option value="">全部方法</option>
                <option value="xray">X-ray</option>
                <option value="cryoem">Cryo-EM</option>
                <option value="nmr">NMR</option>
              </select>
              <input value={structHost} onChange={e => setStructHost(e.target.value)} placeholder="表达宿主（如 E. coli / Insect / HEK）" className="h-8 w-52 rounded-lg border border-border bg-background px-2.5 text-xs" />
              <input value={structMaxRes} onChange={e => setStructMaxRes(e.target.value)} placeholder="分辨率上限 (Å)" className="h-8 w-32 rounded-lg border border-border bg-background px-2.5 text-xs" />
              <input value={structLigand} onChange={e => setStructLigand(e.target.value)} placeholder="配体 CCD/名称" className="h-8 w-36 rounded-lg border border-border bg-background px-2.5 text-xs" />
              <button type="button" onClick={() => void loadStructures()} className="te-btn-primary h-8 rounded-lg px-3 text-xs font-medium">
                筛选
              </button>
            </div>

            <div className="te-card overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="te-tray border-b text-[11px] text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2">PDB</th>
                    <th className="px-3 py-2">靶点</th>
                    <th className="px-3 py-2">方法 / 分辨率</th>
                    <th className="px-3 py-2">标准宿主</th>
                    <th className="px-3 py-2">共晶配体</th>
                    <th className="px-3 py-2">突变</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {structuresLoading && structures.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                        <span className="inline-flex items-center gap-1.5">
                          <LoaderCircle className="size-3.5 animate-spin text-primary" />
                          正在加载结构与宿主统计数据…
                        </span>
                      </td>
                    </tr>
                  )}
                  {structures.map(s => (
                    <tr key={`${s.targetId}:${s.pdbId}`} className="hover:bg-muted/20">
                      <td className="px-3 py-2 font-mono font-medium">
                        <a href={`https://www.rcsb.org/structure/${s.pdbId}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                          {s.pdbId}
                          <ExternalLink className="size-3" />
                        </a>
                      </td>
                      <td className="px-3 py-2 font-mono">{s.targetId}</td>
                      <td className="px-3 py-2">{s.normalizedMethod || s.method || '—'} · {s.resolution != null ? `${s.resolution}Å` : '—'}</td>
                      <td className="px-3 py-2">{(s.normalizedHosts?.length ? s.normalizedHosts : s.hostOrganisms).join(', ') || '—'}</td>
                      <td className="max-w-[180px] truncate px-3 py-2 font-mono text-[11px]">{s.ligands.map(l => l.compId).join(', ') || '—'}</td>
                      <td className="max-w-[200px] truncate px-3 py-2 text-muted-foreground">{s.mutations.join('; ') || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* Tab 3: 内部实验记录与文档导入 */}
        {tab === 'notes' && (
          <section className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <form onSubmit={handleCreateNote} className="te-card space-y-3 p-4 lg:col-span-5">
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                <Plus className="size-3.5 text-[#3b5bdb] dark:text-[#748ffc]" />
                录入内部实验记录 / 导入文档
              </div>
              <input
                value={noteTitle}
                onChange={e => setNoteTitle(e.target.value)}
                placeholder="记录标题（如：P00533 Sf9 表达去垢剂筛选负结果）"
                className="h-8 w-full rounded-lg border border-border bg-background px-2.5 text-xs"
              />
              <div className="grid grid-cols-3 gap-2">
                <select value={noteTarget} onChange={e => setNoteTarget(e.target.value)} className="h-8 rounded-lg border border-border bg-background px-2 text-xs">
                  <option value="">通用经验库</option>
                  {targets.map(t => (
                    <option key={t.id} value={t.id}>{t.uniprotId || t.id}</option>
                  ))}
                </select>
                <select value={noteCategory} onChange={e => setNoteCategory(e.target.value)} className="h-8 rounded-lg border border-border bg-background px-2 text-xs">
                  {Object.entries(CATEGORY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
                <select value={noteOutcome} onChange={e => setNoteOutcome(e.target.value)} className="h-8 rounded-lg border border-border bg-background px-2 text-xs">
                  <option value="success">成功经验</option>
                  <option value="failed">失败/负结果</option>
                  <option value="in_progress">进行中</option>
                  <option value="info">参考资料</option>
                </select>
              </div>
              <textarea
                value={noteContent}
                onChange={e => setNoteContent(e.target.value)}
                rows={6}
                placeholder="填写表达载体、缓冲液、纯化收率、结晶条件或失败原因（也可在下方直接上传文档自动提取文本）…"
                className="w-full rounded-lg border border-border bg-background p-2.5 text-xs outline-none focus:ring-2 focus:ring-ring/30"
              />
              <label className="flex cursor-pointer items-center justify-between rounded-lg border border-dashed border-border bg-[#f8f9fb] px-3 py-2 text-xs text-muted-foreground transition hover:border-[#3b5bdb]/45 dark:bg-[#0d0f15] dark:hover:border-[#5c7cfa]/45">
                <span className="inline-flex items-center gap-1.5 truncate">
                  <Upload className="size-3.5 shrink-0" />
                  {noteFile ? noteFile.name : '可选上传文档（.docx / .xlsx / .csv / .md / .txt / .pdf）'}
                </span>
                <input
                  type="file"
                  accept=".docx,.xlsx,.xls,.csv,.md,.txt,.json,.pdf"
                  className="hidden"
                  onChange={e => setNoteFile(e.target.files?.[0] ?? null)}
                />
              </label>
              <button
                type="submit"
                disabled={submittingNote}
                className="te-btn-primary inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg text-xs font-medium disabled:opacity-50"
              >
                {submittingNote && <LoaderCircle className="size-3.5 animate-spin" />}
                保存到知识库并建立检索索引
              </button>
            </form>

            <div className="space-y-2.5 lg:col-span-7">
              {notes.map(n => {
                const badge = OUTCOME_BADGE[n.outcome] ?? OUTCOME_BADGE.info
                return (
                  <div key={n.id} className="te-card p-3.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-medium text-foreground">{n.title}</div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10.5px] text-muted-foreground">
                          <span className="font-mono">{n.targetId}</span>
                          <span>· {CATEGORY_LABELS[n.category] ?? n.category}</span>
                          <span className={cn('rounded border px-1.5 py-0', badge.cls)}>{badge.label}</span>
                          {n.fileName && <span>· 文件：{n.fileName}</span>}
                          <span>· {n.charCount} 字</span>
                        </div>
                      </div>
                      {n.isManual && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteNote(n.id)}
                          title="删除该条记录"
                          className="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      )}
                    </div>
                    <p className="mt-2 line-clamp-3 whitespace-pre-wrap text-[11.5px] text-muted-foreground">{n.preview}</p>
                  </div>
                )
              })}
              {notes.length === 0 && (
                <div className="rounded-xl border border-border bg-card p-8 text-center text-xs text-muted-foreground">
                  暂无内部实验记录，可在左侧录入或上传实验文档。
                </div>
              )}
            </div>
          </section>
        )}

        {/* Tab 4: Raw Data Lake 与热备份 */}
        {tab === 'backups' && (
          <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="te-card p-4">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-xs font-semibold">Raw Data Lake 磁盘归档（.json.gz）</h3>
                <button
                  type="button"
                  disabled={isTaskRunning('kb_reindex')}
                  onClick={() => runOp('reindex', '离线重解析与 FTS5 重建', '/api/kb/reindex', { rebuildFts: true }, d => `离线重解析完成：FTS5 重建 ${d.ftsRebuilt} 块`)}
                  className="te-btn-secondary inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] disabled:opacity-50"
                >
                  <RotateCcw className={cn('size-3', isTaskRunning('kb_reindex') && 'animate-spin')} />
                  离线重解析
                </button>
              </div>
              <div className="space-y-2 text-xs">
                {Object.entries(stats?.rawLake?.bySource ?? {}).map(([src, info]) => (
                  <div key={src} className="flex items-center justify-between rounded-lg bg-[#f8f9fb] px-3 py-2 ring-1 ring-black/[0.045] dark:bg-[#0d0f15] dark:ring-white/[0.06]">
                    <span className="font-mono">{src}</span>
                    <span className="font-mono text-muted-foreground">{info.files} 份 · {fmtBytes(info.bytes)}</span>
                  </div>
                ))}
                {!stats?.rawLake?.totalFiles && (
                  <p className="text-muted-foreground">尚无 Raw Data Lake 归档文件。</p>
                )}
              </div>
            </div>

            <div className="te-card p-4">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-xs font-semibold">SQLite WAL 热备份快照（VACUUM INTO）</h3>
                <button
                  type="button"
                  disabled={isTaskRunning('kb_backup')}
                  onClick={() => runOp('backup', '创建 SQLite 热备份', '/api/kb/backup', { includeRawLake: true }, d => `热备份已生成：${(d.backup as BackupRow)?.name}`)}
                  className="te-btn-primary inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-[11px] font-medium disabled:opacity-50"
                >
                  <Download className="size-3" />
                  立即创建热备份
                </button>
              </div>
              <div className="space-y-2 text-xs">
                {backups.map(b => (
                  <div key={b.name} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#f8f9fb] px-3 py-2 ring-1 ring-black/[0.045] dark:bg-[#0d0f15] dark:ring-white/[0.06]">
                    <div>
                      <div className="font-mono font-medium">{b.name}</div>
                      <div className="text-[10.5px] text-muted-foreground">
                        DB {fmtBytes(b.dbBytes)}{b.rawArchiveBytes ? ` · Raw Lake ${fmtBytes(b.rawArchiveBytes)}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 text-[11px]">
                      <a href={`/api/kb/backup?download=${encodeURIComponent(b.name)}&file=db`} className="text-primary hover:underline">
                        下载 DB
                      </a>
                      {b.rawArchiveFile && (
                        <a href={`/api/kb/backup?download=${encodeURIComponent(b.name)}&file=raw`} className="text-primary hover:underline">
                          下载 Raw Lake
                        </a>
                      )}
                    </div>
                  </div>
                ))}
                {backups.length === 0 && (
                  <p className="text-muted-foreground">尚未创建热备份，点击右上角按钮即可生成。</p>
                )}
              </div>
            </div>
          </section>
        )}
          </main>

          <div className="mt-auto">
            <AppFooter />
          </div>
        </div>

        {chatOpen && (
          <KbChatDrawer
            open
            onOpenChange={setChatOpen}
            layout="docked"
            activeTargetId={chatTarget}
          />
        )}
      </div>
    </StudioShell>
  )
}
