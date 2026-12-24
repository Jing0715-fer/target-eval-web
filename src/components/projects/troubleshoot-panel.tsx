'use client'

import { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  BellRing,
  Check,
  CheckCircle2,
  Copy,
  LoaderCircle,
  Mail,
  MessageSquare,
  Plus,
  Rocket,
  ShieldCheck,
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
import {
  inferRescueContextFromDetail,
  renderClientRescueNotice,
} from '@/lib/projects/rescue-playbook'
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

interface ApplyRescueResponse {
  ok?: boolean
  error?: string
  applied?: {
    milestoneCreated: boolean
    constructsAdded: number
    alertsAcknowledged: number
  }
  project?: ProjectDetail
}

const CONFIDENCE_STYLE: Record<'high' | 'medium' | 'low', string> = {
  high: 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300',
  medium: 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  low: 'border-border bg-muted text-muted-foreground',
}

/**
 * P5-2 + Phase 12C：项目湿实验故障诊断与 LIMS 风险救场闭环面板
 * - 自动识别项目未确认 Genius LIMS 风险与失败节点，一键带入诊断上下文
 * - 支持一键原子落地「救场实验里程碑 + 二轮构建体 + LIMS 风险消警」
 * - 内置「对外脱敏客户沟通草稿（正式邮件 / 微信简讯）」一键复制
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
  const rescueCtx = useMemo(() => inferRescueContextFromDetail(detail), [detail])

  const [symptom, setSymptom] = useState<TroubleshootSymptom>(rescueCtx.recommendedSymptom)
  const [description, setDescription] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<TroubleshootResponse | null>(null)
  const [addingKey, setAddingKey] = useState<string | null>(null)
  const [addedNames, setAddedNames] = useState<Record<string, boolean>>({})

  // Phase 12C：一键落地闭环选项
  const [applyMilestone, setApplyMilestone] = useState(true)
  const [applyConstructs, setApplyConstructs] = useState(true)
  const [applyAckAlerts, setApplyAckAlerts] = useState(true)
  const [applyingLoop, setApplyingLoop] = useState(false)
  const [appliedBanner, setAppliedBanner] = useState<string | null>(null)

  // Phase 12C：客户脱敏沟通草稿状态
  const [noticeChannel, setNoticeChannel] = useState<'email' | 'wechat'>('email')
  const [maskClientOrg, setMaskClientOrg] = useState(false)
  const [etaText, setEtaText] = useState('')
  const [copiedNotice, setCopiedNotice] = useState(false)

  useEffect(() => {
    setResult(null)
    setError(null)
    setAddedNames({})
    setAppliedBanner(null)
    setSymptom(rescueCtx.recommendedSymptom)
    setDescription(rescueCtx.suggestedDescription)
    setApplyAckAlerts(rescueCtx.alertKeys.length > 0)
  }, [detail.id]) // eslint-disable-line react-hooks/exhaustive-deps

  function handlePrefillFromLims() {
    setSymptom(rescueCtx.recommendedSymptom)
    setDescription(rescueCtx.suggestedDescription)
  }

  async function handleRun() {
    if (loading) return
    setLoading(true)
    setError(null)
    setAddedNames({})
    setAppliedBanner(null)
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

  async function handleApplyRescueLoop() {
    if (!result?.plan || applyingLoop) return
    if (!applyMilestone && !applyConstructs && !(applyAckAlerts && rescueCtx.alertKeys.length > 0)) {
      setError('请至少勾选一项救场落地动作')
      return
    }
    setApplyingLoop(true)
    setError(null)
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}/troubleshoot/apply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symptom,
          plan: result.plan,
          createMilestone: applyMilestone,
          constructNames: applyConstructs ? result.plan.rescueConstructs.map(c => c.name) : [],
          ackAlerts: applyAckAlerts && rescueCtx.alertKeys.length > 0,
          alertKeys: rescueCtx.alertKeys,
        }),
      })
      const data = (await res.json().catch(() => ({}))) as ApplyRescueResponse
      if (!res.ok || !data.ok || !data.project) {
        setError(data.error || '一键落地救场方案失败')
        return
      }
      if (applyConstructs) {
        const nextAdded: Record<string, boolean> = { ...addedNames }
        for (const c of result.plan.rescueConstructs) nextAdded[c.name] = true
        setAddedNames(nextAdded)
      }
      const parts: string[] = []
      if (data.applied?.milestoneCreated) parts.push('写入 1 条救场实验里程碑')
      if (data.applied?.constructsAdded) parts.push(`追加 ${data.applied.constructsAdded} 个二轮构建体`)
      if (data.applied?.alertsAcknowledged) parts.push(`消警 ${data.applied.alertsAcknowledged} 条 LIMS 风险`)
      const msg = parts.length > 0 ? `救场闭环已落地：${parts.join('，')}` : '救场方案已完成同步'
      setAppliedBanner(msg)
      onDetailUpdated(data.project, msg)
    } catch {
      setError('网络请求异常，未能完成救场方案落地')
    } finally {
      setApplyingLoop(false)
    }
  }

  const plan = result?.plan

  const clientNotice = useMemo(() => {
    if (!plan) return null
    return renderClientRescueNotice(
      {
        code: detail.geniusCode || detail.code,
        name: detail.name,
        clientOrg: detail.clientOrg,
      },
      plan,
      symptom,
      {
        channel: noticeChannel,
        maskClientOrg,
        estimatedEtaText: etaText.trim() || undefined,
      },
    )
  }, [plan, detail.geniusCode, detail.code, detail.name, detail.clientOrg, symptom, noticeChannel, maskClientOrg, etaText])

  async function handleCopyNotice() {
    if (!clientNotice) return
    const payload =
      clientNotice.channel === 'email'
        ? `主题：${clientNotice.subject}\n\n${clientNotice.body}`
        : clientNotice.body
    await navigator.clipboard.writeText(payload).catch(() => undefined)
    setCopiedNotice(true)
    setTimeout(() => setCopiedNotice(false), 1800)
  }

  return (
    <div className="space-y-3.5 rounded-xl border border-amber-200/80 bg-amber-50/45 p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.02)] dark:border-amber-500/25 dark:bg-amber-500/[0.04]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/70 bg-amber-500/15 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-amber-800 dark:border-amber-400/35 dark:text-amber-200">
            <Wrench className="size-3" />
            AI 故障诊断与 LIMS 救场闭环
          </span>
          <span className="text-[11px] text-muted-foreground">
            结合本项目 {detail.constructs.length} 个构建体与 LIMS 预警生成救场方案并一键落地
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg border border-transparent px-2 py-0.5 text-[11px] text-muted-foreground transition hover:border-amber-200/80 hover:bg-white hover:text-foreground dark:hover:bg-white/10"
        >
          收起
        </button>
      </div>

      {/* Phase 12C：LIMS 未确认风险与失败节点自动带入条 */}
      {(rescueCtx.unackedAlerts.length > 0 || rescueCtx.failedMilestoneCount > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/25 bg-white/90 px-3 py-2 text-[11px] dark:border-rose-500/30 dark:bg-white/[0.03]">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <BellRing className="size-3.5 shrink-0 text-rose-600 dark:text-rose-400" />
            <span className="font-semibold text-rose-700 dark:text-rose-300">
              检测到 {rescueCtx.unackedAlerts.length} 条未消警 LIMS 风险
              {rescueCtx.failedMilestoneCount > 0 ? ` · ${rescueCtx.failedMilestoneCount} 个受阻节点` : ''}
            </span>
            {rescueCtx.unackedAlerts.slice(0, 2).map(a => (
              <span
                key={a.alertKey}
                title={a.detail}
                className="max-w-[220px] truncate rounded-full border border-rose-500/20 bg-rose-500/[0.07] px-2 py-0.5 text-[10px] text-rose-700 dark:text-rose-300"
              >
                {a.title}
              </span>
            ))}
          </div>
          <button
            type="button"
            onClick={handlePrefillFromLims}
            className="shrink-0 rounded-lg border border-rose-500/30 bg-rose-500/[0.08] px-2.5 py-1 text-[10.5px] font-medium text-rose-700 transition hover:bg-rose-500/15 dark:text-rose-300"
          >
            回填推荐现象（{rescueCtx.symptomLabel}）
          </button>
        </div>
      )}

      {/* 故障现象选择 + 描述输入 */}
      <div className="flex flex-wrap gap-1.5">
        {TROUBLESHOOT_SYMPTOMS.map(key => (
          <button
            key={key}
            type="button"
            onClick={() => setSymptom(key)}
            className={cn(
              'rounded-full border px-2.5 py-1 text-[11px] font-medium transition',
              symptom === key
                ? 'border-amber-400/70 bg-amber-500/15 font-semibold text-amber-800 shadow-2xs dark:border-amber-400/40 dark:text-amber-200'
                : 'border-slate-200/80 bg-white text-slate-600 hover:border-amber-300/70 hover:text-amber-800 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-300',
            )}
          >
            {SYMPTOM_LABELS[key]}
          </button>
        ))}
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
        <textarea
          rows={2}
          value={description}
          onChange={e => setDescription(e.target.value)}
          maxLength={800}
          placeholder="补充实验现象或 LIMS 异常上下文（如：HEK293F 表达后 SEC 主峰在空体积，DDM 提纯 4℃ 过夜出现沉淀…）"
          className="min-h-[58px] min-w-0 flex-1 rounded-lg border border-slate-200/85 bg-white px-3 py-2 text-xs leading-relaxed outline-none transition focus:border-amber-400/70 focus:ring-2 focus:ring-amber-500/20 dark:border-white/10 dark:bg-slate-900/60"
        />
        <button
          type="button"
          disabled={loading}
          onClick={() => void handleRun()}
          className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-amber-600 to-orange-500 px-3.5 text-xs font-medium text-white shadow-2xs transition hover:opacity-95 disabled:opacity-60"
        >
          {loading ? <LoaderCircle className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
          {loading ? '诊断推理中…' : plan ? '重新诊断' : '开始故障诊断'}
        </button>
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-rose-200/80 bg-rose-50/70 px-3 py-2 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {appliedBanner && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="size-4 shrink-0" />
          <span>{appliedBanner}</span>
        </div>
      )}

      {plan && (
        <div className="space-y-3">
          {/* 诊断总览 */}
          <div className="rounded-xl border border-slate-200/80 bg-white p-3.5 text-xs leading-relaxed shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-white/[0.08] dark:bg-white/[0.02]">
            <div className="mb-1.5 flex flex-wrap items-center gap-2">
              <span className="font-semibold text-foreground">根因诊断摘要</span>
              {result?.hasEvalSnapshot && (
                <span className="rounded-full border border-emerald-200/80 bg-emerald-50 px-2 py-0.5 font-mono text-[10px] font-medium text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
                  已锚定评估序列快照
                </span>
              )}
              {result?.usedFallback && (
                <span className="rounded-full border border-amber-300/70 bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:border-amber-500/35 dark:bg-amber-500/10 dark:text-amber-300">
                  确定性基线兜底
                </span>
              )}
              {result?.agentMeta && (
                <span className="ml-auto font-mono text-[10px] tabular-nums text-muted-foreground">
                  {(result.agentMeta.durationMs / 1000).toFixed(1)}s
                </span>
              )}
            </div>
            <p className="text-foreground/85">{plan.diagnosisSummary}</p>
            {result?.warning && (
              <p className="mt-1.5 text-[11px] text-amber-700 dark:text-amber-300">提示：{result.warning}</p>
            )}
          </div>

          {/* 根因列表 + 即时工艺调整 */}
          <div className="grid gap-2.5 md:grid-cols-2">
            <div className="space-y-1.5 rounded-xl border border-slate-200/80 bg-white p-3 text-[11px] shadow-[0_1px_2px_rgba(15,23,42,0.02)] dark:border-white/[0.08] dark:bg-white/[0.02]">
              <div className="font-semibold text-foreground">疑似根因排序</div>
              {plan.likelyRootCauses.map((rc, i) => (
                <div key={i} className="rounded-lg border border-slate-200/70 bg-slate-50/60 p-2.5 dark:border-white/[0.06] dark:bg-white/[0.03]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-foreground">{rc.cause}</span>
                    <span className={cn('shrink-0 rounded-full border px-2 py-0.5 font-mono text-[9.5px] font-semibold', CONFIDENCE_STYLE[rc.confidence])}>
                      {rc.confidence.toUpperCase()}
                    </span>
                  </div>
                  <p className="mt-1 text-[10.5px] leading-relaxed text-muted-foreground">{rc.evidence}</p>
                </div>
              ))}
            </div>

            <div className="space-y-1.5 rounded-xl border border-slate-200/80 bg-white p-3 text-[11px] shadow-[0_1px_2px_rgba(15,23,42,0.02)] dark:border-white/[0.08] dark:bg-white/[0.02]">
              <div className="font-semibold text-foreground">免重新克隆 · 即时工艺补救</div>
              <ul className="list-disc space-y-1.5 pl-4 leading-relaxed text-foreground/85">
                {plan.immediateProtocolFixes.map((fix, i) => (
                  <li key={i}>{fix}</li>
                ))}
              </ul>
            </div>
          </div>

          {/* 二轮救场构建体表 */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-foreground">
                二轮救场构建体方案（{plan.rescueConstructs.length} 个）
              </span>
            </div>

            <div className="overflow-x-auto rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.02)] dark:border-white/[0.08] dark:bg-white/[0.02]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200/80 bg-slate-50/90 text-[11px] text-slate-600 dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-slate-300">
                  <tr>
                    <th className="px-3 py-2 font-semibold">二轮构建体</th>
                    <th className="px-3 py-2 font-semibold">区间 / 宿主</th>
                    <th className="px-3 py-2 font-semibold">载体 / 标签</th>
                    <th className="px-3 py-2 font-semibold">相对首轮改动与依据</th>
                    <th className="px-3 py-2 text-right font-semibold">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/60 dark:divide-white/[0.06]">
                  {plan.rescueConstructs.map((c, idx) => {
                    const isAdded = Boolean(addedNames[c.name])
                    return (
                      <tr key={`${c.name}-${idx}`} className="align-top transition hover:bg-indigo-500/[0.025]">
                        <td className="px-3 py-2.5 font-mono font-semibold text-foreground">
                          <div>{c.name}</div>
                          {c.mutation && (
                            <div className="mt-0.5 text-[10px] font-normal text-amber-700 dark:text-amber-300">
                              {c.mutation}
                            </div>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[11px]">
                          <div>{c.range}</div>
                          <div className="text-[10px] text-muted-foreground">{c.host}</div>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-foreground/80">
                          <div>{c.vector}</div>
                          <div className="text-[10px] text-muted-foreground">{c.tag}</div>
                        </td>
                        <td className="px-3 py-2.5 text-[11px] leading-relaxed">
                          <div className="font-medium text-amber-800 dark:text-amber-300">{c.changeFromPrior}</div>
                          <div className="mt-0.5 text-muted-foreground">{c.rationale}</div>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right">
                          <button
                            type="button"
                            disabled={isAdded || Boolean(addingKey) || applyingLoop}
                            onClick={() => void handleAppendConstruct(c)}
                            className={cn(
                              'inline-flex h-6.5 items-center gap-1 rounded-lg border px-2.5 text-[10.5px] font-medium transition',
                              isAdded
                                ? 'border-emerald-300/70 bg-emerald-50 text-emerald-700 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300'
                                : 'border-slate-200/80 bg-white text-slate-700 hover:border-indigo-300/70 hover:text-indigo-700 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200',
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

          {/* Phase 12C：一键落地救场闭环条 */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[#3b5bdb]/25 bg-white px-3.5 py-2.5 dark:border-[#5c7cfa]/30 dark:bg-white/[0.03]">
            <div className="flex flex-wrap items-center gap-3 text-[11.5px]">
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-foreground">
                <input
                  type="checkbox"
                  checked={applyMilestone}
                  onChange={e => setApplyMilestone(e.target.checked)}
                  className="size-3.5 accent-[#3b5bdb]"
                />
                写入「救场实验里程碑」
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-foreground">
                <input
                  type="checkbox"
                  checked={applyConstructs}
                  onChange={e => setApplyConstructs(e.target.checked)}
                  className="size-3.5 accent-[#3b5bdb]"
                />
                追加全部 {plan.rescueConstructs.length} 个构建体
              </label>
              {rescueCtx.alertKeys.length > 0 && (
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-rose-700 dark:text-rose-300">
                  <input
                    type="checkbox"
                    checked={applyAckAlerts}
                    onChange={e => setApplyAckAlerts(e.target.checked)}
                    className="size-3.5 accent-rose-600"
                  />
                  同步消警 {rescueCtx.alertKeys.length} 条 LIMS 风险
                </label>
              )}
            </div>
            <button
              type="button"
              disabled={applyingLoop}
              onClick={() => void handleApplyRescueLoop()}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-[#18181b] px-3.5 text-xs font-medium text-white shadow-[0_1px_2px_rgba(0,0,0,0.18),inset_0_1px_0_rgba(255,255,255,0.12)] transition hover:bg-[#27272a] disabled:opacity-55 dark:bg-[#4c6ef5] dark:hover:bg-[#5c7cfa] dark:shadow-[0_1px_2px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.18)]"
            >
              {applyingLoop ? <LoaderCircle className="size-3.5 animate-spin" /> : <Rocket className="size-3.5" />}
              {applyingLoop ? '正在落地闭环…' : '一键落地救场闭环'}
            </button>
          </div>

          {/* Phase 12C：客户脱敏沟通草稿卡片 */}
          {clientNotice && (
            <div className="space-y-2 rounded-xl border border-slate-200/80 bg-white p-3.5 dark:border-white/[0.08] dark:bg-white/[0.02]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-foreground">
                    <ShieldCheck className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                    对外脱敏客户沟通草稿
                  </span>
                  <div className="inline-flex rounded-lg border border-slate-200/80 bg-slate-100/75 p-0.5 text-[11px] dark:border-white/10 dark:bg-white/[0.04]">
                    <button
                      type="button"
                      onClick={() => setNoticeChannel('email')}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-md px-2 py-0.5 transition',
                        noticeChannel === 'email'
                          ? 'bg-white font-semibold text-foreground shadow-2xs dark:bg-white/15'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      <Mail className="size-3" />
                      正式邮件版
                    </button>
                    <button
                      type="button"
                      onClick={() => setNoticeChannel('wechat')}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-md px-2 py-0.5 transition',
                        noticeChannel === 'wechat'
                          ? 'bg-white font-semibold text-foreground shadow-2xs dark:bg-white/15'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      <MessageSquare className="size-3" />
                      微信简讯版
                    </button>
                  </div>
                  <label className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-muted-foreground">
                    <input
                      type="checkbox"
                      checked={maskClientOrg}
                      onChange={e => setMaskClientOrg(e.target.checked)}
                      className="size-3 accent-emerald-600"
                    />
                    隐藏客户单位名
                  </label>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    value={etaText}
                    onChange={e => setEtaText(e.target.value)}
                    placeholder="自定义预计反馈节点（选填）"
                    className="h-7 w-48 rounded-lg border border-slate-200/85 bg-slate-50/70 px-2 text-[11px] outline-none focus:border-[#3b5bdb] dark:border-white/10 dark:bg-white/[0.04]"
                  />
                  <button
                    type="button"
                    onClick={() => void handleCopyNotice()}
                    className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200/85 bg-white px-2.5 text-[11px] font-medium text-foreground transition hover:bg-slate-50 dark:border-white/10 dark:bg-white/[0.04]"
                  >
                    {copiedNotice ? <Check className="size-3 text-emerald-600" /> : <Copy className="size-3" />}
                    {copiedNotice ? '已复制草稿' : '复制沟通草稿'}
                  </button>
                </div>
              </div>

              {clientNotice.channel === 'email' && (
                <div className="text-[11px] font-medium text-muted-foreground">
                  邮件主题：<span className="text-foreground">{clientNotice.subject}</span>
                </div>
              )}
              <pre className="max-h-48 overflow-auto rounded-lg border border-slate-200/75 bg-slate-50/60 p-3 font-sans text-[11.5px] leading-relaxed whitespace-pre-wrap text-slate-800 dark:border-white/[0.07] dark:bg-white/[0.025] dark:text-slate-200">
                {clientNotice.body}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
