'use client'

import { useEffect, useState } from 'react'
import {
  AlertTriangle,
  Check,
  LoaderCircle,
  Plus,
  Sparkles,
  Wrench,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { getLlmEngineOverride } from '@/components/eval/api'
import {
  SYMPTOM_LABELS,
  TROUBLESHOOT_SYMPTOMS,
  type RescueConstruct,
  type TroubleshootPlan,
  type TroubleshootSymptom,
} from '@/lib/agent/troubleshoot-shared'
import type { ProjectDetail } from './types'

interface TroubleshootResponse {
  ok: boolean
  plan?: TroubleshootPlan
  usedFallback?: boolean
  warning?: string
  hasEvalSnapshot?: boolean
  agentMeta?: { durationMs: number }
  error?: string
}

const CONFIDENCE_STYLE: Record<'high' | 'medium' | 'low', string> = {
  high: 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300',
  medium: 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  low: 'border-border bg-muted text-muted-foreground',
}

/**
 * P5-2：项目湿实验故障诊断与二轮构建体救场面板（对接 POST /api/projects/[id]/troubleshoot）。
 * 嵌入项目详情「构建体」标签页，支持根据失败/聚集/低表达现象生成二轮救场方案并一键追加进台账。
 */
export function TroubleshootPanel({
  detail,
  onDetailUpdated,
  onClose,
}: {
  detail: ProjectDetail
  onDetailUpdated: (proj: ProjectDetail, msg?: string) => void
  onClose: () => void
}) {
  const [symptom, setSymptom] = useState<TroubleshootSymptom>('low_expression')
  const [description, setDescription] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<TroubleshootResponse | null>(null)
  const [addingKey, setAddingKey] = useState<string | null>(null)
  const [addedNames, setAddedNames] = useState<Record<string, boolean>>({})

  useEffect(() => {
    setResult(null)
    setError(null)
    setAddedNames({})
  }, [detail.id])

  async function handleRun() {
    if (loading) return
    setLoading(true)
    setError(null)
    setAddedNames({})
    try {
      const llm = getLlmEngineOverride()
      const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}/troubleshoot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symptom,
          symptomDescription: description.trim() || undefined,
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
      const data = (await res.json().catch(() => ({}))) as TroubleshootResponse
      if (!res.ok || !data.ok || !data.plan) {
        setError(data.error || '故障诊断执行失败')
        return
      }
      setResult(data)
    } catch {
      setError('网络异常，故障诊断请求失败')
    } finally {
      setLoading(false)
    }
  }

  async function handleAppendConstruct(c: RescueConstruct) {
    if (addingKey) return
    setAddingKey(c.name)
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}/constructs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: c.name,
          targetId: c.targetId || detail.targetIds[0] || '',
          range: c.range,
          mutation: c.mutation || '',
          vector: c.vector,
          tag: c.tag,
          host: c.host,
          status: 'designing',
          notes: `[二轮救场 · ${SYMPTOM_LABELS[symptom]}] ${c.changeFromPrior}；依据：${c.rationale}`,
        }),
      })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; project?: ProjectDetail }
      if (data.ok && data.project) {
        setAddedNames(prev => ({ ...prev, [c.name]: true }))
        onDetailUpdated(data.project, `已将二轮救场构建体「${c.name}」写入项目台账`)
      }
    } finally {
      setAddingKey(null)
    }
  }

  async function handleAppendAll() {
    if (!result?.plan || addingKey) return
    setAddingKey('__ALL__')
    let latestProject: ProjectDetail | null = null
    let added = 0
    try {
      for (const c of result.plan.rescueConstructs) {
        if (addedNames[c.name]) continue
        const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}/constructs`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: c.name,
            targetId: c.targetId || detail.targetIds[0] || '',
            range: c.range,
            mutation: c.mutation || '',
            vector: c.vector,
            tag: c.tag,
            host: c.host,
            status: 'designing',
            notes: `[二轮救场 · ${SYMPTOM_LABELS[symptom]}] ${c.changeFromPrior}；依据：${c.rationale}`,
          }),
        })
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; project?: ProjectDetail }
        if (data.ok && data.project) {
          latestProject = data.project
          added += 1
          setAddedNames(prev => ({ ...prev, [c.name]: true }))
        }
      }
      if (latestProject && added > 0) {
        onDetailUpdated(latestProject, `已批量追加 ${added} 个二轮救场构建体至项目台账`)
      }
    } finally {
      setAddingKey(null)
    }
  }

  const plan = result?.plan

  return (
    <div className="space-y-3 rounded-xl border border-amber-500/35 bg-amber-500/[0.04] p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-800 dark:text-amber-300">
            <Wrench className="size-3" />
            AI 故障诊断与二轮救场
          </span>
          <span className="text-[11px] text-muted-foreground">
            结合本项目 {detail.constructs.length} 个构建体记录与实验室复盘经验生成二轮改进方案
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded px-2 py-0.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          收起
        </button>
      </div>

      {/* 故障现象选择 + 描述输入 */}
      <div className="flex flex-wrap gap-1.5">
        {TROUBLESHOOT_SYMPTOMS.map(key => (
          <button
            key={key}
            type="button"
            onClick={() => setSymptom(key)}
            className={cn(
              'rounded-md border px-2 py-1 text-[11px] font-medium transition',
              symptom === key
                ? 'border-amber-500/60 bg-amber-500/15 text-amber-800 dark:text-amber-200'
                : 'border-border bg-background text-muted-foreground hover:text-foreground',
            )}
          >
            {SYMPTOM_LABELS[key]}
          </button>
        ))}
      </div>

      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          type="text"
          value={description}
          onChange={e => setDescription(e.target.value)}
          maxLength={600}
          placeholder="补充实验现象（如：HEK293F 表达后 SEC 主峰在空体积，DDM 提纯 4℃ 过夜出现沉淀…）"
          className="h-8 min-w-0 flex-1 rounded-md border border-border bg-background px-2.5 text-xs outline-none focus:ring-2 focus:ring-amber-500/25"
        />
        <button
          type="button"
          disabled={loading}
          onClick={() => void handleRun()}
          className="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-md bg-amber-600 px-3 text-xs font-medium text-white hover:bg-amber-700 disabled:opacity-60"
        >
          {loading ? <LoaderCircle className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
          {loading ? '诊断推理中…' : plan ? '重新诊断' : '开始故障诊断'}
        </button>
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-md border border-red-500/30 bg-red-500/[0.06] px-3 py-2 text-xs text-red-700 dark:text-red-300">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {plan && (
        <div className="space-y-3">
          {/* 诊断总览 */}
          <div className="rounded-md border border-border/80 bg-background/90 p-3 text-xs leading-relaxed">
            <div className="mb-1.5 flex flex-wrap items-center gap-2">
              <span className="font-semibold text-foreground">根因诊断摘要</span>
              {result?.hasEvalSnapshot && (
                <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] text-emerald-700 dark:text-emerald-300">
                  已锚定评估序列快照
                </span>
              )}
              {result?.usedFallback && (
                <span className="rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-700 dark:text-amber-300">
                  确定性基线兜底
                </span>
              )}
              {result?.agentMeta && (
                <span className="ml-auto font-mono text-[10px] text-muted-foreground">
                  {(result.agentMeta.durationMs / 1000).toFixed(1)}s
                </span>
              )}
            </div>
            <p className="text-foreground/85">{plan.diagnosisSummary}</p>
            {result?.warning && (
              <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-300">提示：{result.warning}</p>
            )}
          </div>

          {/* 根因列表 + 即时工艺调整 */}
          <div className="grid gap-2.5 md:grid-cols-2">
            <div className="space-y-1.5 rounded-md border border-border/80 bg-background/85 p-2.5 text-[11px]">
              <div className="font-semibold text-foreground">疑似根因排序</div>
              {plan.likelyRootCauses.map((rc, i) => (
                <div key={i} className="rounded border border-border/60 bg-muted/20 p-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-foreground">{rc.cause}</span>
                    <span className={cn('shrink-0 rounded border px-1.5 py-0.5 font-mono text-[9.5px]', CONFIDENCE_STYLE[rc.confidence])}>
                      {rc.confidence.toUpperCase()}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[10.5px] text-muted-foreground">{rc.evidence}</p>
                </div>
              ))}
            </div>

            <div className="space-y-1.5 rounded-md border border-border/80 bg-background/85 p-2.5 text-[11px]">
              <div className="font-semibold text-foreground">免重新克隆 · 即时工艺补救</div>
              <ul className="list-disc space-y-1 pl-4 text-foreground/85">
                {plan.immediateProtocolFixes.map((fix, i) => (
                  <li key={i}>{fix}</li>
                ))}
              </ul>
            </div>
          </div>

          {/* 二轮救场构建体表 */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-foreground">
                二轮救场构建体方案（{plan.rescueConstructs.length} 个）
              </span>
              <button
                type="button"
                disabled={Boolean(addingKey)}
                onClick={() => void handleAppendAll()}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 text-[11px] font-medium text-emerald-700 hover:bg-emerald-500/20 disabled:opacity-60 dark:text-emerald-300"
              >
                {addingKey === '__ALL__' ? <LoaderCircle className="size-3 animate-spin" /> : <Plus className="size-3" />}
                一键全部追加进台账
              </button>
            </div>

            <div className="overflow-x-auto rounded-md border border-border bg-background/90">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border bg-muted/40 text-[11px] text-muted-foreground">
                  <tr>
                    <th className="px-2.5 py-2 font-medium">二轮构建体</th>
                    <th className="px-2.5 py-2 font-medium">区间 / 宿主</th>
                    <th className="px-2.5 py-2 font-medium">载体 / 标签</th>
                    <th className="px-2.5 py-2 font-medium">相对首轮改动与依据</th>
                    <th className="px-2.5 py-2 text-right font-medium">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {plan.rescueConstructs.map((c, idx) => {
                    const isAdded = Boolean(addedNames[c.name])
                    return (
                      <tr key={`${c.name}-${idx}`} className="align-top">
                        <td className="px-2.5 py-2 font-mono font-medium text-foreground">
                          <div>{c.name}</div>
                          {c.mutation && (
                            <div className="text-[10px] font-normal text-amber-700 dark:text-amber-300">
                              {c.mutation}
                            </div>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-2 font-mono text-[11px]">
                          <div>{c.range}</div>
                          <div className="text-[10px] text-muted-foreground">{c.host}</div>
                        </td>
                        <td className="px-2.5 py-2 font-mono text-[11px] text-foreground/80">
                          <div>{c.vector}</div>
                          <div className="text-[10px] text-muted-foreground">{c.tag}</div>
                        </td>
                        <td className="px-2.5 py-2 text-[11px] leading-relaxed">
                          <div className="font-medium text-amber-800 dark:text-amber-300">{c.changeFromPrior}</div>
                          <div className="mt-0.5 text-muted-foreground">{c.rationale}</div>
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-2 text-right">
                          <button
                            type="button"
                            disabled={isAdded || Boolean(addingKey)}
                            onClick={() => void handleAppendConstruct(c)}
                            className={cn(
                              'inline-flex h-6 items-center gap-1 rounded border px-2 text-[10.5px] font-medium transition',
                              isAdded
                                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                                : 'border-border bg-background text-foreground hover:border-emerald-500/40 hover:text-emerald-700',
                            )}
                          >
                            {addingKey === c.name ? (
                              <LoaderCircle className="size-3 animate-spin" />
                            ) : isAdded ? (
                              <Check className="size-3" />
                            ) : (
                              <Plus className="size-3" />
                            )}
                            {isAdded ? '已追加' : '追加'}
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
