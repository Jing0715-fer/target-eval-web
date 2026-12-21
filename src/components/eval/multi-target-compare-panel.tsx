'use client'

import { useEffect, useState } from 'react'
import { AlertTriangle, Check, ExternalLink, FolderPlus, Layers, LoaderCircle, Sparkles } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { toast } from '@/hooks/use-toast'
import { cn } from '@/lib/utils'
import type { MultiTargetComparison } from '@/lib/agent/multi-target-agent'
import { getLlmEngineOverride } from './api'

export interface MultiTargetCompareDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  jobIds: string[]
  jobLabels: Record<string, string>
}

interface CompareApiResponse {
  ok: boolean
  comparison?: MultiTargetComparison
  usedFallback?: boolean
  warning?: string
  agentMeta?: {
    durationMs: number
    internalHitCount: number
  }
  error?: string
}

const TIER_CLS: Record<'P0' | 'P1' | 'P2', string> = {
  P0: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  P1: 'border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300',
  P2: 'border-border bg-muted text-muted-foreground',
}

const SEVERITY_CLS: Record<'high' | 'medium' | 'low', string> = {
  high: 'bg-red-500/15 text-red-700 dark:text-red-300',
  medium: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  low: 'bg-muted text-muted-foreground',
}

/**
 * P4-1：多靶点横向对比弹窗（对接 POST /api/evaluate/compare）。
 */
export function MultiTargetCompareDialog({
  open,
  onOpenChange,
  jobIds,
  jobLabels,
}: MultiTargetCompareDialogProps) {
  const [goal, setGoal] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [data, setData] = useState<CompareApiResponse | null>(null)
  // P5-3：一键批量立项选择与结果跟踪
  const [selectedJobIds, setSelectedJobIds] = useState<Record<string, boolean>>({})
  const [creatingProjects, setCreatingProjects] = useState(false)
  const [createdProjects, setCreatedProjects] = useState<Record<string, { id: string; code: string }>>({})

  const idsKey = jobIds.join(',')

  useEffect(() => {
    if (!open || jobIds.length < 2) return
    setData(null)
    setError(null)
    setSelectedJobIds({})
    setCreatedProjects({})
    void runCompare()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, idsKey])

  async function runCompare() {
    if (jobIds.length < 2 || loading) return
    setLoading(true)
    setError(null)
    try {
      const llm = getLlmEngineOverride()
      const res = await fetch('/api/evaluate/compare', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jobIds,
          goal: goal.trim() || undefined,
          llm: llm
            ? {
                providerKey: llm.providerKey,
                baseUrl: llm.baseUrl,
                apiKey: llm.apiKey,
                model: llm.model,
              }
            : undefined,
        }),
      })
      const json = (await res.json().catch(() => ({}))) as CompareApiResponse
      if (!res.ok || !json.ok || !json.comparison) {
        setError(json.error || '多靶点横向对比失败')
        return
      }
      setData(json)
      // 默认预选全部 P0 靶点（若无 P0 则预选第 1 名）
      const initialSel: Record<string, boolean> = {}
      const p0s = json.comparison.priorityRanking.filter(r => r.tier === 'P0')
      const defaults = p0s.length > 0 ? p0s : json.comparison.priorityRanking.slice(0, 1)
      for (const item of defaults) initialSel[item.jobId] = true
      setSelectedJobIds(initialSel)
    } catch {
      setError('网络异常，多靶点横向对比请求失败')
    } finally {
      setLoading(false)
    }
  }

  async function handleBatchCreateProjects() {
    if (!data?.comparison || creatingProjects) return
    const targets = data.comparison.priorityRanking.filter(
      item => selectedJobIds[item.jobId] && !createdProjects[item.jobId],
    )
    if (targets.length === 0) return
    setCreatingProjects(true)
    let okCount = 0
    try {
      for (const item of targets) {
        const priority = item.tier === 'P0' ? 'high' : item.tier === 'P1' ? 'medium' : 'low'
        const res = await fetch('/api/projects', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fromJobId: item.jobId,
            priority,
            methodGoal: item.recommendedMethod,
            summary: `[多靶点组合立项 · ${item.tier} #${item.rank}] ${item.rationale}`,
          }),
        })
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean
          project?: { id: string; code: string }
        }
        if (res.ok && json.ok && json.project) {
          okCount += 1
          setCreatedProjects(prev => ({
            ...prev,
            [item.jobId]: { id: json.project!.id, code: json.project!.code },
          }))
        }
      }
      if (okCount > 0) {
        toast({
          title: `已一键立项 ${okCount} 个项目`,
          description: '已自动带入评估快照与默认构建体，可前往「项目管理」继续跟进。',
        })
      } else {
        toast({ title: '立项未成功', description: '请检查所选评估作业是否仍在服务端保留期内', variant: 'destructive' })
      }
    } finally {
      setCreatingProjects(false)
    }
  }

  const cmp = data?.comparison

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85vh] w-full flex-col gap-3 overflow-hidden rounded-xl sm:max-w-3xl">
        <DialogHeader className="text-left">
          <p className="lin-eyebrow text-primary">Multi-Target Comparison · 多靶点横向对比 Agent</p>
          <DialogTitle className="mt-1 flex items-center gap-2 text-lg font-semibold">
            <Layers className="size-4 text-primary" />
            立项优先级排序与风险矩阵（{jobIds.length} 个靶点）
          </DialogTitle>
          <DialogDescription>
            基于评分基线、PDB 分辨率、结构覆盖率与内部经验库，输出 P0/P1/P2 立项优先级与跨靶点风险矩阵
          </DialogDescription>
        </DialogHeader>

        {/* 目标约束 + 重跑 */}
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={goal}
            onChange={e => setGoal(e.target.value)}
            placeholder="可选立项约束（如：优先 3 个月内拿到 ≤2.5Å 共晶结构、优先可溶域…）"
            maxLength={500}
            className="h-8 min-w-0 flex-1 rounded-lg border border-border bg-background px-2.5 text-xs outline-none focus:ring-2 focus:ring-primary/25"
          />
          <Button
            type="button"
            size="sm"
            disabled={loading || jobIds.length < 2}
            onClick={() => void runCompare()}
            className="h-8 gap-1.5 text-xs"
          >
            {loading ? <LoaderCircle className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
            {loading ? '对比分析中…' : '重新对比'}
          </Button>
        </div>

        <div className="eval-scroll min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
          {loading && !cmp && (
            <div className="flex flex-col items-center justify-center gap-2 py-12 text-xs text-muted-foreground">
              <LoaderCircle className="size-5 animate-spin text-primary" />
              <span>正在横向比对 {jobIds.map(id => jobLabels[id] ?? id).join('、')}…</span>
            </div>
          )}

          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/[0.06] px-3 py-2.5 text-xs text-red-700 dark:text-red-300">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {cmp && (
            <>
              {/* 执行决策建议 */}
              <div className="rounded-lg border border-primary/25 bg-primary/[0.04] p-3 text-xs leading-relaxed">
                <div className="mb-1 flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-foreground">CRO 立项资源分配建议</span>
                  {cmp.internalExperienceApplied && (
                    <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                      已结合内部经验
                    </span>
                  )}
                  {data?.usedFallback && (
                    <span className="rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-700 dark:text-amber-300">
                      确定性排序兜底
                    </span>
                  )}
                  {data?.agentMeta && (
                    <span className="ml-auto font-mono text-[10px] text-muted-foreground">
                      {(data.agentMeta.durationMs / 1000).toFixed(1)}s
                    </span>
                  )}
                </div>
                <p className="text-foreground/90">{cmp.executiveRecommendation}</p>
              </div>

              {/* 优先级排序表 + P5-3 一键批量立项 */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="lin-eyebrow text-muted-foreground">立项优先级排序 · Priority Ranking</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={
                      creatingProjects ||
                      cmp.priorityRanking.every(r => !selectedJobIds[r.jobId] || Boolean(createdProjects[r.jobId]))
                    }
                    onClick={() => void handleBatchCreateProjects()}
                    className="h-7 gap-1.5 border-emerald-500/40 bg-emerald-500/[0.06] px-2.5 text-[11px] font-medium text-emerald-700 hover:bg-emerald-500/15 dark:text-emerald-300"
                  >
                    {creatingProjects ? (
                      <LoaderCircle className="size-3 animate-spin" />
                    ) : (
                      <FolderPlus className="size-3" />
                    )}
                    一键批量立项（已选{' '}
                    {cmp.priorityRanking.filter(r => selectedJobIds[r.jobId] && !createdProjects[r.jobId]).length} 个）
                  </Button>
                </div>
                <div className="overflow-x-auto rounded-lg border border-border">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border bg-muted/40 text-[11px] text-muted-foreground">
                      <tr>
                        <th className="w-8 px-2 py-2 text-center font-medium">选</th>
                        <th className="px-3 py-2 font-medium">顺位 / 分级</th>
                        <th className="px-3 py-2 font-medium">靶点</th>
                        <th className="px-3 py-2 font-medium">主力路线</th>
                        <th className="px-3 py-2 font-medium">排序依据</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70">
                      {cmp.priorityRanking.map(item => {
                        const created = createdProjects[item.jobId]
                        return (
                          <tr key={item.jobId} className="align-top">
                            <td className="px-2 py-2 text-center">
                              {created ? (
                                <Check className="mx-auto size-3.5 text-emerald-600 dark:text-emerald-400" />
                              ) : (
                                <input
                                  type="checkbox"
                                  checked={Boolean(selectedJobIds[item.jobId])}
                                  onChange={e =>
                                    setSelectedJobIds(prev => ({ ...prev, [item.jobId]: e.target.checked }))
                                  }
                                  className="size-3.5 rounded border-border accent-emerald-600"
                                />
                              )}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2">
                              <span className="mr-1.5 font-mono font-semibold text-foreground">#{item.rank}</span>
                              <span
                                className={cn(
                                  'inline-flex rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold',
                                  TIER_CLS[item.tier],
                                )}
                              >
                                {item.tier}
                              </span>
                            </td>
                            <td className="px-3 py-2 font-medium text-foreground">
                              <div>{item.label || jobLabels[item.jobId] || item.jobId}</div>
                              {created && (
                                <a
                                  href={`/projects?id=${encodeURIComponent(created.id)}`}
                                  className="mt-0.5 inline-flex items-center gap-1 font-mono text-[10px] text-emerald-700 hover:underline dark:text-emerald-400"
                                >
                                  已立项 {created.code}
                                  <ExternalLink className="size-2.5" />
                                </a>
                              )}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-primary">
                              {item.recommendedMethod}
                            </td>
                            <td className="px-3 py-2 text-[11px] leading-relaxed text-foreground/85">
                              {item.rationale}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* 跨靶点风险矩阵 */}
              {cmp.riskMatrix.length > 0 && (
                <div className="space-y-1.5">
                  <div className="lin-eyebrow text-muted-foreground">跨靶点风险矩阵 · Risk Matrix</div>
                  <div className="overflow-x-auto rounded-lg border border-border">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-border bg-muted/40 text-[11px] text-muted-foreground">
                        <tr>
                          <th className="px-3 py-2 font-medium">风险维度</th>
                          <th className="px-3 py-2 font-medium">严重度</th>
                          <th className="px-3 py-2 font-medium">涉及靶点</th>
                          <th className="px-3 py-2 font-medium">缓解策略</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/70">
                        {cmp.riskMatrix.map((row, i) => (
                          <tr key={`${row.dimension}-${i}`} className="align-top">
                            <td className="px-3 py-2 font-medium text-foreground">{row.dimension}</td>
                            <td className="whitespace-nowrap px-3 py-2">
                              <span
                                className={cn(
                                  'rounded px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase',
                                  SEVERITY_CLS[row.severity],
                                )}
                              >
                                {row.severity}
                              </span>
                            </td>
                            <td className="px-3 py-2 text-[11px] text-muted-foreground">
                              {row.affectedTargets.join('、')}
                            </td>
                            <td className="px-3 py-2 text-[11px] leading-relaxed text-foreground/85">
                              {row.mitigation}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
