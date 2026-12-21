'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowLeft,
  FileCheck2,
  FolderKanban,
  Globe2,
  History,
  LoaderCircle,
  PenLine,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react'
import { StudioShell } from '@/components/layout/studio-shell'
import { WorkspaceHero } from '@/components/eval/app-shell'
import { AppFooter } from '@/components/eval/app-footer'
import { Stepper } from '@/components/eval/stepper'
import { InputPanel } from '@/components/eval/input-panel'
import { ProgressPanel } from '@/components/eval/progress-panel'
import { ErrorPanel } from '@/components/eval/error-panel'
import { ResultView } from '@/components/eval/result-view'
import { MergedReportView } from '@/components/eval/merged-report-view'
import { BatchBar } from '@/components/eval/batch-bar'
import { HistoryDialog, RecentEvaluations } from '@/components/eval/history'
import { LlmConfigPanel } from '@/components/eval/llm-config-panel'
import { KbChatDrawer, type KbActiveJobScope } from '@/components/eval/kb-chat-drawer'
import type { BatchReportListItem, JobListItem } from '@/components/eval/types'
import { useEvaluationFlow } from '@/components/eval/use-evaluation-flow'
import { useHighThroughputFlow } from '@/components/eval/use-high-throughput-flow'
import { HighThroughputView } from '@/components/eval/high-throughput-progress'
import { fetchLlmConfig, getLlmEngineOverride } from '@/components/eval/api'
import { toast } from '@/hooks/use-toast'
import { cn } from '@/lib/utils'

const viewMotion = {
  initial: { opacity: 0, y: 12 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -8 },
  transition: { duration: 0.24, ease: 'easeOut' as const },
}

function isAnalysisStage(stage: string | null | undefined): boolean {
  return /score|rating|llm|report|generat|summary/i.test(stage ?? '')
}

function EvalStudioHero() {
  return (
    <WorkspaceHero
      eyebrow="Evaluation Studio"
      eyebrowRight="结构解析可行性 · 文献纯化 · 载体设计"
      titlePrefix="靶点结构解析"
      titleAccent="可行性评估"
      description={
        <>
          输入 UniProt ID、蛋白序列或 Word 评估表，自动汇集 PDB/BLAST 结构先例、PMC 文献 Methods 纯化方案与
          <span className="whitespace-nowrap font-medium text-foreground"> X-ray · Cryo-EM · NMR </span>
          三方法评分，一键生成自动载体设计总结并直连立项。
        </>
      }
      chips={['文献 Methods 纯化提取', '自动载体设计总结', 'Word 评估表导入', '高通量逐组', '一键转立项']}
    />
  )
}

function WorkflowGuide() {
  const steps = [
    { no: '01', title: '靶点输入', desc: 'UniProt · 序列 · 评估表', icon: PenLine, color: '#4f46e5', tint: 'var(--accent-light)' },
    { no: '02', title: '结构与文献收集', desc: 'PDB · BLAST · PMC Methods 纯化', icon: Globe2, color: '#0d9488', tint: 'var(--cryoem-bg)' },
    { no: '03', title: '可行性与载体设计', desc: '三方法评分 · 自动载体总结', icon: Sparkles, color: '#7c3aed', tint: 'var(--xray-bg)' },
    { no: '04', title: '报告与转立项', desc: '关联线索 · 方案选型微调', icon: FileCheck2, color: '#d97706', tint: 'var(--nmr-bg)' },
  ]
  const sources = ['UniProt', 'RCSB PDB', 'PDBe', 'PubMed / PMC', 'NCBI BLAST', 'AlphaFold DB']
  return (
    <motion.section
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, delay: 0.06, ease: 'easeOut' }}
      aria-label="评估工作流"
      className="relative shrink-0 overflow-hidden rounded-xl border border-border bg-card shadow-2xs"
    >
      <span
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/35 to-transparent"
      />
      <header className="flex items-center gap-2 px-4 pt-3.5 pb-2">
        <span className="lin-eyebrow text-primary">Workflow</span>
        <h2 className="text-[13px] font-semibold tracking-[-0.01em] text-foreground">四步自动化管线</h2>
        <span className="ml-auto font-mono text-[10px] text-muted-foreground/70">提交后自动执行</span>
      </header>
      <ol className="flex flex-col px-4 pb-3">
        {steps.map((s, i) => (
          <li key={s.no} className="group flex gap-3">
            <div className="flex flex-col items-center" aria-hidden>
              <span
                className="flex size-7 items-center justify-center rounded-lg transition-transform duration-200 group-hover:scale-105"
                style={{ backgroundColor: s.tint }}
              >
                <s.icon className="size-3.5" style={{ color: s.color }} />
              </span>
              {i < steps.length - 1 && (
                <span className="my-1 w-px flex-1 bg-gradient-to-b from-border to-border/40" />
              )}
            </div>
            <div className={cn('flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2', i < steps.length - 1 && 'pb-3')}>
              <span className="text-[12.5px] font-medium text-foreground">{s.title}</span>
              <span className="truncate text-[10.5px] text-muted-foreground">{s.desc}</span>
            </div>
          </li>
        ))}
      </ol>
      <div className="border-t border-border/70 px-4 pt-2.5 pb-3.5">
        <div className="lin-eyebrow mb-1.5 text-muted-foreground/70">数据源</div>
        <div className="flex flex-wrap gap-1">
          {sources.map((s) => (
            <span
              key={s}
              className="rounded-md border border-border bg-muted/60 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
            >
              {s}
            </span>
          ))}
        </div>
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
  const [linkedProjectInfo, setLinkedProjectInfo] = useState<{ id: string; code: string; name: string } | null>(null)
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

  const openKbForJobItem = (job: JobListItem) => {
    setHistoryOpen(false)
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
    setKbJobScope({
      id: report.id,
      label: report.title || `合并报告 ${report.id.slice(0, 8)}`,
      targetId: null,
      kind: 'batch',
    })
    setKbOpen(true)
  }

  const createProjectFromEval = async (opts: { fromJobId?: string; fromBatchReportId?: string }) => {
    try {
      // 若是从某个线索/项目跳转而来，直接关联到该项目并推进至 evaluating
      if (linkedProjectInfo && opts.fromJobId) {
        const res = await fetch(`/api/projects/${encodeURIComponent(linkedProjectInfo.id)}/jobs`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jobId: opts.fromJobId }),
        }).then(r => r.json()).catch(() => null)
        if (res?.ok) {
          toast({
            title: `已关联至 ${linkedProjectInfo.code}`,
            description: '评估报告已挂载到项目档案，正在返回项目工作台…',
          })
          if (typeof window !== 'undefined') {
            window.location.href = `/?projectId=${encodeURIComponent(linkedProjectInfo.id)}`
          }
          return
        }
      }

      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(opts),
      }).then(r => r.json())
      if (res?.ok && res.project) {
        toast({
          title: `已转立项 ${res.project.code}`,
          description: `项目「${res.project.name}」已创建并同步知识库，正在跳转项目工作台…`,
        })
        if (typeof window !== 'undefined') {
          window.location.href = `/?projectId=${encodeURIComponent(res.project.id)}`
        }
      } else {
        toast({ title: '转立项失败', description: res?.error || '请稍后重试', variant: 'destructive' })
      }
    } catch {
      toast({ title: '转立项失败', description: '网络请求异常', variant: 'destructive' })
    }
  }

  const openKbFromHeader = () => {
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
            className="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/8 px-2.5 py-0.5 text-[11px] font-medium text-primary hover:bg-primary/15"
          >
            <FolderKanban className="size-3" />
            关联项目 {linkedProjectInfo.code}
          </Link>
        ) : (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
            <span className="size-1.5 rounded-full bg-[#0d9488]" />
            LLM 引擎就绪
          </span>
        )
      }
      onOpenKbAssistant={openKbFromHeader}
      headerActions={
        <>
          {flow.phase !== 'idle' && !flow.loadingHistoryJob && (
            <button
              type="button"
              onClick={handleNewEvaluation}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-border px-2.5 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <ArrowLeft className="size-3.5" />
              新评估
            </button>
          )}
          <button
            type="button"
            onClick={() => setLlmConfigOpen(true)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <SlidersHorizontal className="size-3.5" />
            <span className="hidden sm:inline">LLM 引擎</span>
            {!engine.isBuiltin && <span className="size-1.5 rounded-full bg-emerald-500" />}
          </button>
          <button
            type="button"
            onClick={() => setHistoryOpen(true)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <History className="size-3.5" />
            <span className="hidden sm:inline">历史评估</span>
          </button>
        </>
      }
    >
      <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col overflow-x-clip px-4 py-5 sm:px-6 lg:px-8">
        {flow.phase !== 'idle' && !flow.loadingHistoryJob && !htActive && (
          <Stepper step={step} className="mb-5" />
        )}

        {flow.loadingHistoryJob ? (
          <div className="flex flex-1 items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
            <LoaderCircle className="size-5 animate-spin text-primary" />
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
              <motion.div key="idle" {...viewMotion} className="flex flex-1 flex-col">
                <EvalStudioHero />

                <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
                  <div className="lg:col-span-8 xl:col-span-7">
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
                    className="flex min-w-0 flex-col gap-4 lg:col-span-4 xl:col-span-5"
                    aria-label="评估管线与最近评估"
                  >
                    <WorkflowGuide />
                    <div className="flex max-h-[460px] flex-col overflow-hidden rounded-xl border border-border bg-card shadow-2xs">
                      <RecentEvaluations
                        refreshKey={historyKey}
                        onOpenJob={openHistoryJob}
                        onOpenBatchReport={openBatchReport}
                        onOpenHistory={() => setHistoryOpen(true)}
                        onAskKbJob={openKbForJobItem}
                        onAskKbBatch={openKbForBatchItem}
                        onCreateProjectFromJob={(job) => void createProjectFromEval({ fromJobId: job.id })}
                      />
                    </div>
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
                        void createProjectFromEval({ fromBatchReportId: flow.batch.mergedReport.id })
                      }
                    }}
                    onAskKb={() => {
                      if (!flow.batch?.mergedReport) return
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
                      if (flow.job) void createProjectFromEval({ fromJobId: flow.job.id })
                    }}
                    onAskKb={() => {
                      if (!flow.job) return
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

      <AppFooter engineSummary={engine.summary} />

      <HistoryDialog
        open={historyOpen}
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
        onCreateProjectFromJob={(job) => void createProjectFromEval({ fromJobId: job.id })}
      />

      <LlmConfigPanel
        open={llmConfigOpen}
        onOpenChange={setLlmConfigOpen}
        onEngineChange={handleEngineChange}
      />

      <KbChatDrawer
        open={kbOpen}
        onOpenChange={setKbOpen}
        activeTargetId={activeTargetId}
        activeJob={kbJobScope}
        onClearActiveJob={() => setKbJobScope(null)}
      />
    </StudioShell>
  )
}
