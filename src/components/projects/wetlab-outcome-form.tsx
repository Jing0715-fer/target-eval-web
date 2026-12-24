'use client'

import { useEffect, useState } from 'react'
import { LoaderCircle } from 'lucide-react'
import type { WetlabNoteDraftPayload } from '@/lib/projects/wetlab-note-parser'
import type { ProjectDetail } from './types'
import {
  FAILURE_TAXONOMY_LABELS,
  FAILURE_TAXONOMY_VALUES,
  GRID_SCREENING_VERDICTS,
  GRID_VERDICT_LABELS,
  OLIGOMER_STATES,
  OUTCOME_STAGES,
  OUTCOME_VERDICTS,
  TARGET_OUTCOME_SCHEMA_VERSION,
  type TargetPriorSummary,
} from '@/lib/projects/target-outcome-schema'

const STAGE_LABELS: Record<(typeof OUTCOME_STAGES)[number], string> = {
  expression: '表达测试',
  purification: '蛋白纯化',
  neg_stain: '负染质控',
  cryo_screen: '冷冻制样筛查',
  data_collect: '电镜数据收集',
  model_build: '三维重构 / 建模',
}

export const OUTCOME_VERDICT_LABELS: Record<(typeof OUTCOME_VERDICTS)[number], string> = {
  success: '成功达标',
  partial: '部分达标',
  blocked: '阶段受阻',
  failed: '实验失败',
}

const OLIGOMER_LABELS: Record<(typeof OLIGOMER_STATES)[number], string> = {
  monomer: '单体',
  dimer: '二聚体',
  trimer: '三聚体',
  tetramer: '四聚体',
  complex: '多亚基复合物',
  aggregate: '聚集体',
  heterogeneous: '多态不均一',
  unknown: '未知',
}

type FailureKey = (typeof FAILURE_TAXONOMY_VALUES)[number]

export function WetlabOutcomeForm({
  detail,
  initialDraft,
  onCancel,
  onError,
  onSaved,
}: {
  detail: ProjectDetail
  initialDraft?: WetlabNoteDraftPayload | null
  onCancel: () => void
  onError: (msg: string | null) => void
  onSaved: (res: {
    priors?: Record<string, TargetPriorSummary>
    updatedTargets?: string[]
    project?: ProjectDetail
  }) => void
}) {
  const [submitting, setSubmitting] = useState(false)
  const [stage, setStage] = useState<(typeof OUTCOME_STAGES)[number]>('cryo_screen')
  const [verdict, setVerdict] = useState<(typeof OUTCOME_VERDICTS)[number]>('success')
  const [targetId, setTargetId] = useState(detail.targetIds[0] ?? '')
  const [constructName, setConstructName] = useState(detail.constructs[0]?.name ?? '')
  const [expressionHost, setExpressionHost] = useState(detail.constructs[0]?.host ?? '')
  const [detergent, setDetergent] = useState('')
  const [buffer, setBuffer] = useState('')
  const [yieldMgPerL, setYieldMgPerL] = useState('')
  const [purityPct, setPurityPct] = useState('')
  const [oligomerState, setOligomerState] = useState<'' | (typeof OLIGOMER_STATES)[number]>('')
  const [gridType, setGridType] = useState('')
  const [gridScreeningVerdict, setGridScreeningVerdict] = useState<'' | (typeof GRID_SCREENING_VERDICTS)[number]>('')
  const [finalResolutionA, setFinalResolutionA] = useState('')
  const [particleCount, setParticleCount] = useState('')
  const [failureTaxonomy, setFailureTaxonomy] = useState<FailureKey[]>([])
  const [rescueActionTaken, setRescueActionTaken] = useState('')
  const [notes, setNotes] = useState('')

  useEffect(() => {
    if (initialDraft) {
      setStage(initialDraft.stage)
      setVerdict(initialDraft.verdict)
      setTargetId(initialDraft.targetId ?? detail.targetIds[0] ?? '')
      setConstructName(initialDraft.constructName ?? detail.constructs[0]?.name ?? '')
      setExpressionHost(initialDraft.expressionHost ?? detail.constructs[0]?.host ?? '')
      setDetergent(initialDraft.detergent ?? '')
      setBuffer(initialDraft.buffer ?? '')
      setYieldMgPerL(typeof initialDraft.yieldMgPerL === 'number' ? String(initialDraft.yieldMgPerL) : '')
      setPurityPct(typeof initialDraft.purityPct === 'number' ? String(initialDraft.purityPct) : '')
      setOligomerState(initialDraft.oligomerState ?? '')
      setGridType(initialDraft.gridType ?? '')
      setGridScreeningVerdict(initialDraft.gridScreeningVerdict ?? '')
      setFinalResolutionA(typeof initialDraft.finalResolutionA === 'number' ? String(initialDraft.finalResolutionA) : '')
      setParticleCount(typeof initialDraft.particleCount === 'number' ? String(initialDraft.particleCount) : '')
      setFailureTaxonomy(initialDraft.failureTaxonomy ?? [])
      setRescueActionTaken(initialDraft.rescueActionTaken ?? '')
      setNotes(initialDraft.notes ?? '')
      return
    }
    setTargetId(detail.targetIds[0] ?? '')
    setConstructName(detail.constructs[0]?.name ?? '')
    setExpressionHost(detail.constructs[0]?.host ?? '')
  }, [detail.id, detail.targetIds, detail.constructs, initialDraft])

  function toggleFailure(key: FailureKey) {
    setFailureTaxonomy(prev => (prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key].slice(0, 6)))
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (submitting) return
    setSubmitting(true)
    onError(null)

    const payload: Record<string, unknown> = {
      schemaVersion: TARGET_OUTCOME_SCHEMA_VERSION,
      ...(initialDraft?.externalRunId ? { externalRunId: initialDraft.externalRunId } : {}),
      stage,
      verdict,
      ...(targetId.trim() ? { targetId: targetId.trim() } : {}),
      ...(constructName.trim() ? { constructName: constructName.trim() } : {}),
      ...(expressionHost.trim() ? { expressionHost: expressionHost.trim() } : {}),
      ...(detergent.trim() ? { detergent: detergent.trim() } : {}),
      ...(buffer.trim() ? { buffer: buffer.trim() } : {}),
      ...(yieldMgPerL.trim() ? { yieldMgPerL: Number(yieldMgPerL) } : {}),
      ...(purityPct.trim() ? { purityPct: Number(purityPct) } : {}),
      ...(oligomerState ? { oligomerState } : {}),
      ...(gridType.trim() ? { gridType: gridType.trim() } : {}),
      ...(gridScreeningVerdict ? { gridScreeningVerdict } : {}),
      ...(finalResolutionA.trim() ? { finalResolutionA: Number(finalResolutionA) } : {}),
      ...(particleCount.trim() ? { particleCount: Math.round(Number(particleCount)) } : {}),
      ...(failureTaxonomy.length > 0 ? { failureTaxonomy } : {}),
      ...(rescueActionTaken.trim() ? { rescueActionTaken: rescueActionTaken.trim() } : {}),
      ...(notes.trim() ? { notes: notes.trim() } : {}),
      recordedAt: new Date().toISOString().slice(0, 10),
    }

    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}/outcomes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }).then(r => r.json())

      if (!res?.ok) {
        onError(res?.error || '回流湿实验结果失败')
        return
      }

      setDetergent('')
      setBuffer('')
      setYieldMgPerL('')
      setPurityPct('')
      setFinalResolutionA('')
      setParticleCount('')
      setFailureTaxonomy([])
      setRescueActionTaken('')
      setNotes('')
      onSaved(res)
    } catch {
      onError('网络请求异常，请稍后重试')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form
      onSubmit={e => void handleSubmit(e)}
      className="mt-3.5 space-y-3 rounded-lg border border-border/70 bg-[#fafafb] p-3.5 dark:bg-[#0d0f15]"
    >
      <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
        <label className="space-y-1 text-[11px] text-muted-foreground">
          <span>实验阶段 *</span>
          <select
            value={stage}
            onChange={e => setStage(e.target.value as (typeof OUTCOME_STAGES)[number])}
            className="h-8 w-full rounded-md border border-border bg-white px-2 text-xs text-foreground dark:bg-[#151821]"
          >
            {OUTCOME_STAGES.map(s => (
              <option key={s} value={s}>{STAGE_LABELS[s]}</option>
            ))}
          </select>
        </label>

        <label className="space-y-1 text-[11px] text-muted-foreground">
          <span>实测结论 *</span>
          <select
            value={verdict}
            onChange={e => setVerdict(e.target.value as (typeof OUTCOME_VERDICTS)[number])}
            className="h-8 w-full rounded-md border border-border bg-white px-2 text-xs text-foreground dark:bg-[#151821]"
          >
            {OUTCOME_VERDICTS.map(v => (
              <option key={v} value={v}>{OUTCOME_VERDICT_LABELS[v]}</option>
            ))}
          </select>
        </label>

        <label className="space-y-1 text-[11px] text-muted-foreground">
          <span>靶点 ID（UniProt）</span>
          <input
            value={targetId}
            onChange={e => setTargetId(e.target.value)}
            placeholder="如 P12345"
            className="h-8 w-full rounded-md border border-border bg-white px-2 font-mono text-xs text-foreground dark:bg-[#151821]"
          />
        </label>

        <label className="space-y-1 text-[11px] text-muted-foreground">
          <span>构建体名称</span>
          <input
            value={constructName}
            onChange={e => setConstructName(e.target.value)}
            placeholder="如 GPCR-dN20"
            className="h-8 w-full rounded-md border border-border bg-white px-2 text-xs text-foreground dark:bg-[#151821]"
          />
        </label>

        <label className="space-y-1 text-[11px] text-muted-foreground">
          <span>表达宿主</span>
          <input
            value={expressionHost}
            onChange={e => setExpressionHost(e.target.value)}
            placeholder="HEK293F / Sf9 / E. coli"
            className="h-8 w-full rounded-md border border-border bg-white px-2 text-xs text-foreground dark:bg-[#151821]"
          />
        </label>

        <label className="space-y-1 text-[11px] text-muted-foreground">
          <span>去垢剂 / 膜体系</span>
          <input
            value={detergent}
            onChange={e => setDetergent(e.target.value)}
            placeholder="如 LMNG/CHS、GDN"
            className="h-8 w-full rounded-md border border-border bg-white px-2 text-xs text-foreground dark:bg-[#151821]"
          />
        </label>

        <label className="space-y-1 text-[11px] text-muted-foreground">
          <span>产率（mg/L）</span>
          <input
            type="number"
            step="0.01"
            min="0"
            value={yieldMgPerL}
            onChange={e => setYieldMgPerL(e.target.value)}
            placeholder="如 2.5"
            className="h-8 w-full rounded-md border border-border bg-white px-2 font-mono text-xs text-foreground dark:bg-[#151821]"
          />
        </label>

        <label className="space-y-1 text-[11px] text-muted-foreground">
          <span>纯度（%）</span>
          <input
            type="number"
            step="0.5"
            min="0"
            max="100"
            value={purityPct}
            onChange={e => setPurityPct(e.target.value)}
            placeholder="如 95"
            className="h-8 w-full rounded-md border border-border bg-white px-2 font-mono text-xs text-foreground dark:bg-[#151821]"
          />
        </label>

        <label className="space-y-1 text-[11px] text-muted-foreground">
          <span>寡聚态</span>
          <select
            value={oligomerState}
            onChange={e => setOligomerState(e.target.value as '' | (typeof OLIGOMER_STATES)[number])}
            className="h-8 w-full rounded-md border border-border bg-white px-2 text-xs text-foreground dark:bg-[#151821]"
          >
            <option value="">— 未记录 —</option>
            {OLIGOMER_STATES.map(o => (
              <option key={o} value={o}>{OLIGOMER_LABELS[o]}</option>
            ))}
          </select>
        </label>

        <label className="space-y-1 text-[11px] text-muted-foreground">
          <span>冷冻筛样结论</span>
          <select
            value={gridScreeningVerdict}
            onChange={e => setGridScreeningVerdict(e.target.value as '' | (typeof GRID_SCREENING_VERDICTS)[number])}
            className="h-8 w-full rounded-md border border-border bg-white px-2 text-xs text-foreground dark:bg-[#151821]"
          >
            <option value="">— 未记录 —</option>
            {GRID_SCREENING_VERDICTS.map(g => (
              <option key={g} value={g}>{GRID_VERDICT_LABELS[g]}</option>
            ))}
          </select>
        </label>

        <label className="space-y-1 text-[11px] text-muted-foreground">
          <span>载网型号</span>
          <input
            value={gridType}
            onChange={e => setGridType(e.target.value)}
            placeholder="Quantifoil R1.2/1.3 Au"
            className="h-8 w-full rounded-md border border-border bg-white px-2 text-xs text-foreground dark:bg-[#151821]"
          />
        </label>

        <label className="space-y-1 text-[11px] text-muted-foreground">
          <span>实测分辨率（Å）</span>
          <input
            type="number"
            step="0.05"
            min="0.8"
            max="25"
            value={finalResolutionA}
            onChange={e => setFinalResolutionA(e.target.value)}
            placeholder="如 2.8"
            className="h-8 w-full rounded-md border border-border bg-white px-2 font-mono text-xs text-foreground dark:bg-[#151821]"
          />
        </label>
      </div>

      <div className="grid gap-2.5 sm:grid-cols-2">
        <label className="space-y-1 text-[11px] text-muted-foreground">
          <span>缓冲液配方</span>
          <input
            value={buffer}
            onChange={e => setBuffer(e.target.value)}
            placeholder="如 20 mM HEPES pH 7.5, 150 mM NaCl"
            className="h-8 w-full rounded-md border border-border bg-white px-2 text-xs text-foreground dark:bg-[#151821]"
          />
        </label>
        <label className="space-y-1 text-[11px] text-muted-foreground">
          <span>有效粒子数（可选）</span>
          <input
            type="number"
            min="0"
            value={particleCount}
            onChange={e => setParticleCount(e.target.value)}
            placeholder="如 350000"
            className="h-8 w-full rounded-md border border-border bg-white px-2 font-mono text-xs text-foreground dark:bg-[#151821]"
          />
        </label>
      </div>

      <div className="space-y-1.5">
        <div className="text-[11px] text-muted-foreground">异常分类（若遇受阻/失败可多选，最多 6 项）</div>
        <div className="flex flex-wrap gap-1.5">
          {FAILURE_TAXONOMY_VALUES.map(key => {
            const active = failureTaxonomy.includes(key)
            return (
              <button
                key={key}
                type="button"
                onClick={() => toggleFailure(key)}
                className={`rounded-md px-2 py-1 text-[11px] transition ${
                  active
                    ? 'bg-rose-500/15 font-medium text-rose-700 ring-1 ring-rose-500/35 dark:text-rose-300'
                    : 'bg-white text-muted-foreground ring-1 ring-black/[0.06] hover:text-foreground dark:bg-[#151821] dark:ring-white/[0.08]'
                }`}
              >
                {FAILURE_TAXONOMY_LABELS[key]}
              </button>
            )
          })}
        </div>
      </div>

      <div className="grid gap-2.5 sm:grid-cols-2">
        <label className="space-y-1 text-[11px] text-muted-foreground">
          <span>救援 / 优化措施</span>
          <textarea
            rows={2}
            value={rescueActionTaken}
            onChange={e => setRescueActionTaken(e.target.value)}
            placeholder="如：更换 GDN + 0.05% FFC 消除优势取向"
            className="w-full rounded-md border border-border bg-white p-2 text-xs text-foreground dark:bg-[#151821]"
          />
        </label>
        <label className="space-y-1 text-[11px] text-muted-foreground">
          <span>补充实验备注</span>
          <textarea
            rows={2}
            value={notes}
            onChange={e => setNotes(e.target.value)}
            placeholder="SEC 峰形、负染均一性或制样冰层观察"
            className="w-full rounded-md border border-border bg-white p-2 text-xs text-foreground dark:bg-[#151821]"
          />
        </label>
      </div>

      <div className="flex items-center justify-end gap-2 pt-1">
        <button
          type="button"
          onClick={onCancel}
          className="h-8 rounded-md px-3 text-xs text-muted-foreground transition hover:bg-muted/50"
        >
          取消
        </button>
        <button
          type="submit"
          disabled={submitting}
          className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#3b5bdb] px-3.5 text-xs font-medium text-white transition hover:bg-[#364fc7] disabled:opacity-50"
        >
          {submitting && <LoaderCircle className="size-3.5 animate-spin" />}
          保存回流并校准知识库
        </button>
      </div>
    </form>
  )
}
