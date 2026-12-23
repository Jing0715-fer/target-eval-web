'use client'

import { CircleAlert, LoaderCircle, RotateCcw, Undo2 } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { EvalLogConsole } from './log-console'
import type { JobDetail } from './types'

export interface ErrorPanelProps {
  job: JobDetail | null
  submitting: boolean
  onRetry: () => void
  onReset: () => void
  /** v2.6：提交/流中断层的真实错误（job.error 为空时展示 — 同步流中断曾显示为“未知错误”） */
  submitError?: string | null
}

/** 失败视图：错误信息 + 重试 / 返回按钮，保留日志便于排查 */
export function ErrorPanel({ job, submitting, onRetry, onReset, submitError }: ErrorPanelProps) {
  const logs = job?.logs ?? []
  const errorText = job?.error?.trim() || submitError?.trim() || ''
  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-col gap-1.5">
        <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-rose-600 dark:text-rose-400">
          Evaluation Failed
        </p>
        <h1 className="text-[22px] leading-snug font-semibold tracking-[-0.02em] text-[#111318] dark:text-[#f8f9fb]">
          评估失败
        </h1>
      </header>

      <Alert
        variant="destructive"
        className="rounded-xl border-0 bg-white text-rose-700 shadow-[0_1px_2px_rgba(16,24,40,0.04),0_2px_6px_-1px_rgba(16,24,40,0.03),0_0_0_1px_rgba(225,29,72,0.2)] has-[>svg]:grid-cols-[calc(var(--spacing)*8)_1fr] [&>svg]:size-8 [&>svg]:translate-y-0 [&>svg]:rounded-lg [&>svg]:bg-rose-500/[0.09] [&>svg]:p-2 dark:bg-[#151821] dark:text-rose-400 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_1px_3px_rgba(0,0,0,0.55),0_0_0_1px_rgba(244,63,94,0.25)] dark:[&>svg]:bg-rose-500/15"
      >
        <CircleAlert />
        <AlertTitle className="text-[13px] font-semibold">执行出错</AlertTitle>
        <AlertDescription className="text-rose-700/90 dark:text-rose-300/90">
          <p className="leading-relaxed">{errorText || '作业执行过程中发生未知错误'}</p>
          {job?.uniprotId && (
            <p className="mt-1 font-mono text-xs opacity-75">目标蛋白：{job.uniprotId}</p>
          )}
        </AlertDescription>
      </Alert>

      <div className="flex flex-wrap gap-2">
        <Button
          onClick={onRetry}
          disabled={submitting}
          className="h-9 gap-2 rounded-lg bg-[#18181b] px-4 text-[12.5px] font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_1px_2px_rgba(16,24,40,0.18)] transition hover:bg-[#27272a] dark:bg-[#4c6ef5] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_1px_3px_rgba(0,0,0,0.5)] dark:hover:bg-[#3b5bdb]"
        >
          {submitting ? (
            <LoaderCircle className="size-3.5 animate-spin" />
          ) : (
            <RotateCcw className="size-3.5" />
          )}
          {submitting ? '正在重新提交…' : '重试评估'}
        </Button>
        <Button
          variant="outline"
          onClick={onReset}
          className="h-9 gap-2 rounded-lg border-0 bg-white px-4 text-[12.5px] font-medium text-[#374151] ring-1 ring-black/[0.08] transition hover:bg-[#f6f7fa] hover:text-[#111318] dark:bg-white/[0.04] dark:text-[#d5dae3] dark:ring-white/[0.09] dark:hover:bg-white/[0.08]"
        >
          <Undo2 className="size-3.5" />
          返回修改输入
        </Button>
      </div>

      {logs.length > 0 && <EvalLogConsole logs={logs} title="失败前的执行日志" live={false} />}
    </div>
  )
}
