'use client'

import { useCallback, useEffect, useState } from 'react'
import dynamic from 'next/dynamic'
import Link from 'next/link'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowLeft,
  FileCheck2,
  FolderKanban,
  Globe2,
  History,
  LoaderCircle,
  MessageSquare,
  PenLine,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react'
import { StudioShell } from '@/components/layout/studio-shell'
import { AppFooter } from '@/components/eval/app-footer'
import { Stepper } from '@/components/eval/stepper'
import { InputPanel } from '@/components/eval/input-panel'
import { RecentEvaluations } from '@/components/eval/history'
import type { KbActiveJobScope } from '@/components/eval/kb-chat-drawer'
import type { EvalToProjectTarget } from '@/components/eval/eval-to-project-modal'
import type { BatchReportListItem, JobListItem } from '@/components/eval/types'
import { useEvaluationFlow } from '@/components/eval/use-evaluation-flow'
import { useHighThroughputFlow } from '@/components/eval/use-high-throughput-flow'
import { fetchLlmConfig, getLlmEngineOverride } from '@/components/eval/api'
import { toast } from '@/hooks/use-toast'
import { cn } from '@/lib/utils'

// 按需代码分割：将结果报告（118KB）、高通量进度（75KB）、合并报告（64KB）、知识库问答抽屉（95KB）及弹窗延迟至实际需要时加载
const ProgressPanel = dynamic(() => import('@/components/eval/progress-panel').then(m => m.ProgressPanel), { ssr: false })
const ErrorPanel = dynamic(() => import('@/components/eval/error-panel').then(m => m.ErrorPanel), { ssr: false })
const ResultView = dynamic(() => import('@/components/eval/result-view').then(m => m.ResultView), { ssr: false })
const MergedReportView = dynamic(() => import('@/components/eval/merged-report-view').then(m => m.MergedReportView), { ssr: false })
const BatchBar = dynamic(() => import('@/components/eval/batch-bar').then(m => m.BatchBar), { ssr: false })
const HistoryDialog = dynamic(() => import('@/components/eval/history').then(m => m.HistoryDialog), { ssr: false })
const LlmConfigPanel = dynamic(() => import('@/components/eval/llm-config-panel').then(m => m.LlmConfigPanel), { ssr: false })
const KbChatDrawer = dynamic(() => import('@/components/eval/kb-chat-drawer').then(m => m.KbChatDrawer), { ssr: false })
const EvalToProjectModal = dynamic(() => import('@/components/eval/eval-to-project-modal').then(m => m.EvalToProjectModal), { ssr: false })
const HighThroughputView = dynamic(() => import('@/components/eval/high-throughput-progress').then(m => m.HighThroughputView), { ssr: false })

const viewMotion = {
  initial: { opacity: 0, y: 12 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -8 },
  transition: { duration: 0.24, ease: 'easeOut' as const },
}

function isAnalysisStage(stage: string | null | undefined): boolean {
  return /score|rating|llm|report|generat|summary/i.test(stage ?? '')
}


function WorkflowGuide() {
  const steps = [
    { no: '01', title: '靶点输入', desc: 'UniProt · 序列 · 评估表', icon: PenLine },
    { no: '02', title: '结构与文献收集', desc: 'PDB · BLAST · PMC 纯化', icon: Globe2 },
    { no: '03', title: '可行性与载体', desc: '三方法评分 · 载体总结', icon: Sparkles },
    { no: '04', title: '报告与转立项', desc: '关联线索 · 方案微调', icon: FileCheck2 },
  ]
  const sources = ['UniProt', 'RCSB PDB', 'PDBe', 'PubMed/PMC', 'BLAST', 'AlphaFold']
  return (
    <motion.section
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, delay: 0.06, ease: 'easeOut' }}
      aria-label="评估工作流"
      className="shrink-0 overflow-hidden rounded-xl bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04),0_2px_6px_-1px_rgba(16,24,40,0.03),0_0_0_1px_rgba(16,24,40,0.065)] dark:bg-[#151821] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.065),0_1px_3px_rgba(0,0,0,0.55),0_0_0_1px_rgba(255,255,255,0.075)]"
    >
      <header className="flex items-center gap-2 px-4 pt-3.5 pb-2.5">
        <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-[#3b5bdb] dark:text-[#748ffc]">
          Pipeline
        </span>
        <h2 className="text-[12.5px] font-semibold tracking-[-0.01em] text-[#111318] dark:text-[#f3f4f6]">
          四步自动化管线
        </h2>
        <span className="ml-auto font-mono text-[10px] text-[#8b92a2] dark:text-[#767f8f]">
          提交后自动执行
        </span>
      </header>
      <ol className="grid grid-cols-1 gap-2 px-4 pb-3.5 sm:grid-cols-2">
        {steps.map((s) => (
          <li
            key={s.no}
            className="group flex items-start gap-2.5 rounded-lg bg-[#f8f9fb] px-2.5 py-2 ring-1 ring-black/[0.045] transition-colors hover:bg-[#f2f4f8] dark:bg-[#0d0f15] dark:ring-white/[0.055] dark:hover:bg-[#12151f]"
          >
            <span
              className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md bg-white text-[#3b5bdb] ring-1 ring-black/[0.06] dark:bg-[#1a1e29] dark:text-[#748ffc] dark:ring-white/[0.07]"
              aria-hidden
            >
              <s.icon className="size-3.5" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-[9.5px] font-semibold text-[#8b92a2] dark:text-[#6f7785]">{s.no}</span>
                <span className="truncate text-[12px] font-medium text-[#111318] dark:text-[#f3f4f6]">{s.title}</span>
              </div>
              <div className="mt-0.5 truncate text-[10.5px] text-[#646b7a] dark:text-[#868e9c]">{s.desc}</div>
            </div>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center gap-1.5 border-t border-black/[0.055] bg-[#f8f9fb]/70 px-4 py-2 dark:border-white/[0.06] dark:bg-[#11131a]">
        <span className="font-mono text-[9.5px] font-semibold uppercase tracking-wider text-[#8b92a2] dark:text-[#6f7785]">
          数据源
        </span>
        {sources.map((s) => (
          <span
            key={s}
            className="rounded bg-white px-1.5 py-0.5 font-mono text-[9.5px] text-[#4b5563] ring-1 ring-black/[0.06] dark:bg-white/[0.05] dark:text-[#b4bcc9] dark:ring-white/[0.07]"
          >
            {s}
          </span>
        ))}
      </div>
    </motion.section>
  )
}

export default function EvalStudioPage() {
  const flow = useEvaluationFlow()
  const ht = useHighThroughputFlow()
  const htActive = ht.phase !== 'idle'
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyKey, setHistoryKey] = useState(0)
  const [llmConfigOpen, setLlmConfigOpen] = useState(false)
  const [kbOpen, setKbOpen] = useState(false)
  const [kbJobScope, setKbJobScope] = useState<KbActiveJobScope | null>(null)
  const [kbManualGlobal, setKbManualGlobal] = useState(false)
  const [linkedProjectInfo, setLinkedProjectInfo] = useState<{ id: string; code: string; name: string } | null>(null)
  const [projectTransferTarget, setProjectTransferTarget] = useState<EvalToProjectTarget | null>(null)
  const [engine, setEngine] = useState<{ summary: string; isBuiltin: boolean }>({
    summary: 'Z.ai GLM-4.6（内置）',
    isBuiltin: true,
  })

  useEffect(() => {
    const llm = getLlmEngineOverride()
    setEngine({
      summary: llm ? `${llm.label || llm.providerKey} · ${llm.model}` : 'Z.ai GLM-4.6（内置）',
      isBuiltin: !llm,
    })
    void fetchLlmConfig().catch(() => undefined)
  }, [])

  // 支持从项目/线索卡片通过 /eval?jobId=... | /eval?batchReportId=... | /eval?projectId=... 直达
  useEffect(() => {
    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    const jid = params.get('jobId')?.trim()
    const bid = params.get('batchReportId')?.trim()
    const pid = params.get('projectId')?.trim()
    if (jid) {
      void flow.loadJob(jid)
    } else if (bid) {
      void flow.loadBatchReport(bid)
    }
    if (pid) {
      fetch(`/api/projects/${encodeURIComponent(pid)}`)
        .then(r => r.json())
        .then(res => {
          if (res?.ok && res.project) {
            setLinkedProjectInfo({ id: res.project.id, code: res.project.code, name: res.project.name })
          }
        })
        .catch(() => undefined)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleEngineChange = useCallback((summary: string, isBuiltin: boolean) => {
    setEngine({ summary, isBuiltin })
  }, [])

  useEffect(() => {
    if (flow.phase === 'done' || flow.phase === 'error') {
      setHistoryKey((k) => k + 1)
    }
  }, [flow.phase])

  useEffect(() => {
    if (ht.phase === 'done') {
      setHistoryKey((k) => k + 1)
    }
  }, [ht.phase])

  const step =
    flow.phase === 'idle'
      ? 0
      : flow.phase === 'done'
        ? 4
        : flow.phase === 'error'
          ? 2
          : isAnalysisStage(flow.job?.progress?.stage)
            ? 2
            : 1

  const activeTargetId =
    flow.phase === 'done'
      ? (flow.job?.summary?.uniprot?.uniprotId || flow.job?.uniprotId || null)
      : null

  const handleNewEvaluation = () => {
    ht.exitToIdle()
    flow.reset()
    setHistoryKey((k) => k + 1)
    if (typeof window !== 'undefined') window.scrollTo({ top: 0 })
  }

  const openHistoryJob = (id: string) => {
    if (ht.phase === 'running') {
      toast({
        title: '高通量评估进行中',
        description: '请先等待完成或停止高通量运行，再查看历史评估。',
        variant: 'destructive',
      })
      return
    }
    ht.exitToIdle()
    void flow.loadJob(id)
  }

  const openBatchReport = (id: string) => {
    if (ht.phase === 'running') {
      toast({
        title: '高通量评估进行中',
        description: '请先等待完成或停止高通量运行，再查看合并报告。',
        variant: 'destructive',
      })
      return
    }
    ht.exitToIdle()
    void flow.loadBatchReport(id)
  }

  // P6-2：并列分屏展开时，左侧切换评估任务或合并报告自动同步右侧知识库问答范围（用户主动点「切回全库」则尊重全库）
  useEffect(() => {
    if (!kbOpen || kbManualGlobal || htActive) return
    if (flow.phase !== 'done') return
    if (flow.batch?.mergedReport && flow.batch.view === 'merged') {
      const nextId = flow.batch.mergedReport.id
      setKbJobScope(prev =>
        prev?.kind === 'batch' && prev.id === nextId
          ? prev
          : {
              id: nextId,
              label: flow.batch?.mergedReport?.title || `合并报告 ${nextId.slice(0, 8)}`,
              targetId: null,
              kind: 'batch',
            },
      )
    } else if (flow.job) {
      const nextId = flow.job.id
      setKbJobScope(prev =>
        prev?.kind === 'job' && prev.id === nextId
          ? prev
          : {
              id: nextId,
              label: flow.job?.summary?.uniprot?.proteinName || flow.job?.uniprotId || flow.job?.goal || `任务 ${nextId.slice(0, 8)}`,
              targetId: activeTargetId,
              kind: 'job',
            },
      )
    }
  }, [kbOpen, kbManualGlobal, htActive, flow.phase, flow.job, flow.batch?.mergedReport, flow.batch?.view, activeTargetId])

  const openKbForJobItem = (job: JobListItem) => {
    setHistoryOpen(false)
    setKbManualGlobal(false)
    setKbJobScope({
      id: job.id,
      label: job.proteinName || job.title || job.uniprotId || `任务 ${job.id.slice(0, 8)}`,
      targetId: job.uniprotId || null,
      kind: 'job',
    })
    setKbOpen(true)
  }

  const openKbForBatchItem = (report: BatchReportListItem) => {
    setHistoryOpen(false)
    setKbManualGlobal(false)
    setKbJobScope({
      id: report.id,
      label: report.title || `合并报告 ${report.id.slice(0, 8)}`,
      targetId: null,
      kind: 'batch',
    })
    setKbOpen(true)
  }

  const openProjectTransferModal = (opts: EvalToProjectTarget) => {
    setHistoryOpen(false)
    setProjectTransferTarget(opts)
  }

  const toggleKbPanel = () => {
    if (kbOpen) {
      setKbOpen(false)
      return
    }
    setKbManualGlobal(false)
    if (flow.phase === 'done' && !htActive) {
      if (flow.batch?.mergedReport && flow.batch.view === 'merged') {
        setKbJobScope({
          id: flow.batch.mergedReport.id,
          label: flow.batch.mergedReport.title || `合并报告 ${flow.batch.mergedReport.id.slice(0, 8)}`,
          targetId: null,
          kind: 'batch',
        })
      } else if (flow.job) {
        setKbJobScope({
          id: flow.job.id,
          label: flow.job.summary?.uniprot?.proteinName || flow.job.uniprotId || flow.job.goal || `任务 ${flow.job.id.slice(0, 8)}`,
          targetId: activeTargetId,
          kind: 'job',
        })
      }
    } else {
      setKbJobScope(null)
    }
    setKbOpen(true)
  }

  return (
    <StudioShell
      activeNav="eval"
      pageTitle="靶点结构解析可行性评估"
      pageMeta={
        linkedProjectInfo ? (
          <Link
            href={`/?projectId=${encodeURIComponent(linkedProjectInfo.id)}`}
            className="inline-flex items-center gap-1 rounded-md bg-[#3b5bdb]/[0.09] px-2 py-0.5 text-[11px] font-medium text-[#3b5bdb] transition hover:bg-[#3b5bdb]/[0.15] dark:bg-[#5c7cfa]/15 dark:text-[#91a7ff]"
          >
            <FolderKanban className="size-3" />
            关联项目 {linkedProjectInfo.code}
          </Link>
        ) : (
          <span className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500/[0.09] px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
            <span className="size-1.5 rounded-full bg-emerald-500" />
            LLM 引擎就绪
          </span>
        )
      }
      forceCompact={kbOpen}
      onOpenKbAssistant={toggleKbPanel}
      headerActions={
        <>
          {flow.phase !== 'idle' && !flow.loadingHistoryJob && (
            <button
              type="button"
              onClick={handleNewEvaluation}
              className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-[12px] font-medium text-[#4b5563] transition hover:bg-black/[0.045] hover:text-[#111318] dark:text-[#98a0b0] dark:hover:bg-white/[0.06] dark:hover:text-white"
            >
              <ArrowLeft className="size-3.5" />
              新评估
            </button>
          )}
          <button
            type="button"
            onClick={toggleKbPanel}
            className={cn(
              'inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium transition',
              kbOpen
                ? 'bg-[#3b5bdb]/[0.1] text-[#3b5bdb] dark:bg-[#5c7cfa]/18 dark:text-[#91a7ff]'
                : 'text-[#4b5563] hover:bg-black/[0.045] hover:text-[#111318] dark:text-[#98a0b0] dark:hover:bg-white/[0.06] dark:hover:text-white',
            )}
            title={kbOpen ? '收起右侧知识库问答分屏' : '展开右侧知识库问答，边看报告边提问'}
          >
            <MessageSquare className="size-3.5" />
            <span className="hidden sm:inline">{kbOpen ? '收起问答' : '知识库问答'}</span>
          </button>
          <button
            type="button"
            onClick={() => setLlmConfigOpen(true)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium text-[#4b5563] transition hover:bg-black/[0.045] hover:text-[#111318] dark:text-[#98a0b0] dark:hover:bg-white/[0.06] dark:hover:text-white"
          >
            <SlidersHorizontal className="size-3.5" />
            <span className="hidden sm:inline">LLM 引擎</span>
            {!engine.isBuiltin && <span className="size-1.5 rounded-full bg-emerald-500" />}
          </button>
          <button
            type="button"
            onClick={() => setHistoryOpen(true)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium text-[#4b5563] transition hover:bg-black/[0.045] hover:text-[#111318] dark:text-[#98a0b0] dark:hover:bg-white/[0.06] dark:hover:text-white"
          >
            <History className="size-3.5" />
            <span className="hidden sm:inline">历史评估</span>
          </button>
        </>
      }
    >
      <div className="flex min-h-[calc(100dvh-3rem)] min-w-0 flex-1 items-stretch print:block print:min-h-0">
        <div className="flex min-h-[calc(100dvh-3rem)] min-w-0 flex-1 flex-col @container print:block print:min-h-0">
          <main
            className={cn(
              'mx-auto flex w-full flex-1 flex-col overflow-x-clip px-4 py-4 sm:px-5 print:max-w-none print:p-0',
              kbOpen ? 'max-w-none lg:px-4 xl:px-5' : 'max-w-[1720px] lg:px-6 xl:px-7',
            )}
          >
        {flow.phase !== 'idle' && flow.phase !== 'done' && !flow.loadingHistoryJob && !htActive && (
          <Stepper step={step} className="mb-5" />
        )}

        {flow.loadingHistoryJob ? (
          <div className="flex flex-1 items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
            <LoaderCircle className="size-5 animate-spin text-[#3b5bdb] dark:text-[#748ffc]" />
            正在加载评估作业…
          </div>
        ) : (
          <AnimatePresence mode="wait">
            {htActive && (
              <motion.div key="ht" {...viewMotion}>
                <HighThroughputView
                  flow={ht}
                  onOpenJob={(id) => {
                    ht.exitToIdle()
                    void flow.loadJob(id)
                  }}
                  onOpenBatchReport={(id) => {
                    ht.exitToIdle()
                    void flow.loadBatchReport(id)
                  }}
                  onNewEvaluation={handleNewEvaluation}
                />
              </motion.div>
            )}

            {flow.phase === 'idle' && !htActive && (
              <motion.div key="idle" {...viewMotion} className="flex flex-1 flex-col gap-4">
                {/* 精密摘要条（Linear × Benchling） */}
                <section className="rounded-xl bg-white px-5 py-3.5 shadow-[0_1px_2px_rgba(16,24,40,0.04),0_2px_6px_-1px_rgba(16,24,40,0.03),0_0_0_1px_rgba(16,24,40,0.065)] dark:bg-[#151821] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.065),0_1px_3px_rgba(0,0,0,0.55),0_0_0_1px_rgba(255,255,255,0.075)]">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1 rounded-md bg-[#3b5bdb]/[0.09] px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-[#3b5bdb] dark:bg-[#5c7cfa]/15 dark:text-[#748ffc]">
                          Evaluation Studio
                        </span>
                        <span className="text-[11px] text-[#7b8394] dark:text-[#868e9c]">
                          结构解析可行性 · 文献纯化 · 载体设计
                        </span>
                      </div>
                      <h2 className="text-[15.5px] font-semibold tracking-[-0.015em] text-[#111318] sm:text-[16.5px] dark:text-[#f8f9fb]">
                        从 UniProt ID、序列或评估表出发，一站式生成{' '}
                        <span className="font-mono text-[#3b5bdb] dark:text-[#748ffc]">
                          X-ray · Cryo-EM · NMR
                        </span>{' '}
                        可行性结论
                      </h2>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      {['PDB / BLAST 先例', 'PMC Methods 纯化', '自动载体总结', '高通量批量'].map(tag => (
                        <span
                          key={tag}
                          className="rounded-md bg-[#f6f7fa] px-2 py-1 text-[11px] font-medium text-[#4b5563] ring-1 ring-black/[0.055] dark:bg-white/[0.045] dark:text-[#c9cfd9] dark:ring-white/[0.07]"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  </div>
                </section>

                <div className="grid flex-1 grid-cols-1 gap-4 lg:grid-cols-12 lg:items-stretch">
                  <div className="flex min-w-0 flex-col lg:col-span-7">
                    <InputPanel
                      submitting={flow.submitting || ht.starting}
                      submitError={flow.submitError}
                      onStart={flow.startEvaluation}
                      onClearSubmitError={flow.clearSubmitError}
                      onStartHighThroughput={ht.startRun}
                      recentHTRuns={ht.recentRuns}
                      onResumeHTRun={ht.openRunById}
                      onDeleteHTRun={ht.removeRun}
                      onArchiveHTRun={(id) => void ht.archiveRun(id)}
                      htArchiving={ht.archiving}
                    />
                  </div>
                  <aside
                    className="flex min-h-0 min-w-0 flex-col gap-4 lg:col-span-5"
                    aria-label="最近评估与评估管线"
                  >
                    <div className="flex min-h-[380px] flex-1 flex-col overflow-hidden rounded-xl bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04),0_2px_6px_-1px_rgba(16,24,40,0.03),0_0_0_1px_rgba(16,24,40,0.065)] dark:bg-[#151821] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.065),0_1px_3px_rgba(0,0,0,0.55),0_0_0_1px_rgba(255,255,255,0.075)]">
                      <RecentEvaluations
                        refreshKey={historyKey}
                        onOpenJob={openHistoryJob}
                        onOpenBatchReport={openBatchReport}
                        onOpenHistory={() => setHistoryOpen(true)}
                        onAskKbJob={openKbForJobItem}
                        onAskKbBatch={openKbForBatchItem}
                        onCreateProjectFromJob={(job) => openProjectTransferModal({ fromJobId: job.id, sourceLabel: job.title || job.uniprotId || undefined })}
                        onCreateProjectFromBatch={(report) => openProjectTransferModal({ fromBatchReportId: report.id, sourceLabel: report.title })}
                      />
                    </div>
                    <WorkflowGuide />
                  </aside>
                </div>
              </motion.div>
            )}

            {flow.phase === 'running' && !htActive && (
              <motion.div key="running" {...viewMotion}>
                <ProgressPanel
                  job={flow.job}
                  elapsedSec={flow.elapsedSec}
                  networkIssue={flow.networkIssue}
                  canceling={flow.canceling}
                  batch={flow.batch && !flow.batch.done ? flow.batch : null}
                  onCancel={() => void flow.cancelJob()}
                />
              </motion.div>
            )}

            {flow.phase === 'error' && !htActive && (
              <motion.div key="error" {...viewMotion}>
                <ErrorPanel
                  job={flow.job}
                  submitting={flow.submitting}
                  submitError={flow.submitError}
                  onRetry={flow.retry}
                  onReset={flow.reset}
                />
              </motion.div>
            )}

            {flow.phase === 'done' && flow.job && !htActive && (
              <motion.div key={`done-${flow.job.id}`} {...viewMotion}>
                {flow.batch && flow.batch.items.length > 1 && (
                  <div className="mb-4">
                    <BatchBar
                      batch={flow.batch}
                      currentJobId={flow.job.id}
                      onSelect={(id) => void flow.loadJobById(id, { switchView: true })}
                      onShowMerged={flow.showMergedReport}
                      currentJobLabel={
                        flow.job.summary?.uniprot
                          ? `${flow.job.summary.uniprot.uniprotId} · ${flow.job.summary.uniprot.proteinName || flow.job.summary.uniprot.entryName}`
                          : flow.job.uniprotId ?? null
                      }
                    />
                  </div>
                )}
                {flow.batch?.mergedReport && flow.batch.view === 'merged' ? (
                  <MergedReportView
                    report={flow.batch.mergedReport}
                    targetLabels={flow.batch.items.map(x => x.label)}
                    onNewEvaluation={handleNewEvaluation}
                    onRegenerated={flow.updateMergedReport}
                    onCreateProject={() => {
                      if (flow.batch?.mergedReport) {
                        openProjectTransferModal({
                          fromBatchReportId: flow.batch.mergedReport.id,
                          sourceLabel: flow.batch.mergedReport.title || undefined,
                        })
                      }
                    }}
                    onAskKb={() => {
                      if (!flow.batch?.mergedReport) return
                      setKbManualGlobal(false)
                      setKbJobScope({
                        id: flow.batch.mergedReport.id,
                        label: flow.batch.mergedReport.title || `合并报告 ${flow.batch.mergedReport.id.slice(0, 8)}`,
                        targetId: null,
                        kind: 'batch',
                      })
                      setKbOpen(true)
                    }}
                  />
                ) : (
                  <ResultView
                    job={flow.job}
                    onNewEvaluation={handleNewEvaluation}
                    onCreateProject={() => {
                      if (flow.job) {
                        openProjectTransferModal({
                          fromJobId: flow.job.id,
                          sourceLabel: flow.job.summary?.uniprot?.proteinName || flow.job.title || flow.job.uniprotId || undefined,
                        })
                      }
                    }}
                    onAskKb={() => {
                      if (!flow.job) return
                      setKbManualGlobal(false)
                      setKbJobScope({
                        id: flow.job.id,
                        label: flow.job.summary?.uniprot?.proteinName || flow.job.uniprotId || flow.job.goal || `任务 ${flow.job.id.slice(0, 8)}`,
                        targetId: activeTargetId,
                        kind: 'job',
                      })
                      setKbOpen(true)
                    }}
                  />
                )}
              </motion.div>
            )}
          </AnimatePresence>
        )}
          </main>

          <div className="mt-auto print:hidden">
            <AppFooter engineSummary={engine.summary} />
          </div>
        </div>

        {kbOpen && (
          <KbChatDrawer
            open
            onOpenChange={setKbOpen}
            layout="docked"
            activeTargetId={activeTargetId}
            activeJob={kbJobScope}
            onClearActiveJob={() => {
              setKbManualGlobal(true)
              setKbJobScope(null)
            }}
          />
        )}
      </div>

      {historyOpen && (
        <HistoryDialog
          open
          onOpenChange={setHistoryOpen}
          refreshKey={historyKey}
          onOpenJob={(id) => {
            setHistoryOpen(false)
            openHistoryJob(id)
          }}
          onOpenBatchReport={(id) => {
            setHistoryOpen(false)
            openBatchReport(id)
          }}
          onAskKbJob={openKbForJobItem}
          onAskKbBatch={openKbForBatchItem}
          onCreateProjectFromJob={(job) => openProjectTransferModal({ fromJobId: job.id, sourceLabel: job.title || job.uniprotId || undefined })}
          onCreateProjectFromBatch={(report) => openProjectTransferModal({ fromBatchReportId: report.id, sourceLabel: report.title })}
          onLinkJobsToProject={(pickedJobs) =>
            openProjectTransferModal({
              fromJobIds: pickedJobs.map(j => j.id),
              sourceLabel:
                pickedJobs.length === 1
                  ? (pickedJobs[0].proteinName || pickedJobs[0].title || pickedJobs[0].uniprotId || undefined)
                  : `${pickedJobs.length} 个评估任务`,
            })
          }
        />
      )}

      {projectTransferTarget && (
        <EvalToProjectModal
          target={projectTransferTarget}
          defaultLinkedProjectId={linkedProjectInfo?.id ?? null}
          onClose={() => setProjectTransferTarget(null)}
          onSuccess={({ mode, project, count, skippedCount }) => {
            setProjectTransferTarget(null)
            setHistoryKey(k => k + 1)
            const batchSummary =
              typeof count === 'number'
                ? `本次新关联 ${count} 个任务${skippedCount ? `（跳过已关联 ${skippedCount} 个）` : ''}`
                : null
            toast({
              title: mode === 'link' ? `已关联至 ${project.code}` : `已转立项 ${project.code}`,
              description: mode === 'link'
                ? `${batchSummary ? `${batchSummary}，` : ''}评估报告已挂载到项目「${project.name}」，可点击列表中的项目徽标直接跳转。`
                : `项目「${project.name}」已创建并同步知识库，可点击列表中的项目徽标直接跳转。`,
              action: (
                <a
                  href={`/?projectId=${encodeURIComponent(project.id)}`}
                  className="inline-flex h-7 shrink-0 items-center rounded-md bg-[#18181b] px-2.5 text-[11px] font-medium text-white shadow-[0_1px_2px_rgba(0,0,0,0.18),inset_0_1px_0_rgba(255,255,255,0.12)] transition hover:bg-[#27272a] dark:bg-[#4c6ef5] dark:hover:bg-[#5c7cfa]"
                >
                  打开项目
                </a>
              ),
            })
          }}
        />
      )}

      {llmConfigOpen && (
        <LlmConfigPanel
          open
          onOpenChange={setLlmConfigOpen}
          onEngineChange={handleEngineChange}
        />
      )}
    </StudioShell>
  )
}
