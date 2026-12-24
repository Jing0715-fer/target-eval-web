/**
 * Phase 17 — Calibration Drift Dashboard（评估预测 vs 实测误差校准仪）纯逻辑统计引擎
 *
 * 比对立项前 AI 评估可行性打分（0–100）与项目最终湿实验/电镜实测结果，
 * 计算 ECE、Brier Score、系统性乐观/保守偏差、分蛋白家族盲区以及典型「高分踩坑 / 低分翻盘」案例。
 */
import {
  PROTEIN_FAMILY_DEFS,
  type ProteinFamilyKey,
} from './center-playbook-matrix'

export type CalibrationActualOutcome = 'succeeded' | 'partial' | 'failed'

export interface CalibrationPairInput {
  projectId: string
  projectCode: string
  projectName: string
  family: ProteinFamilyKey
  methodGoal?: string | null
  predictedScore: number // 0..100
  predictedSource: 'cryoem' | 'xray' | 'overall'
  actualOutcome: CalibrationActualOutcome
  bestResolutionA?: number | null
  failureTags?: string[]
  evaluatedAt?: string | null
}

export interface CalibrationBucketStats {
  key: 'high' | 'mid_high' | 'mid' | 'low'
  label: string
  minScore: number
  maxScore: number
  sampleCount: number
  avgPredictedPct: number
  actualWinRatePct: number
  driftPct: number // actual - predicted（负数=偏乐观/高估，正数=偏保守/低估）
  lowConfidence: boolean
}

export interface FamilyDriftStats {
  family: ProteinFamilyKey
  familyLabel: string
  sampleCount: number
  avgPredictedPct: number
  actualWinRatePct: number
  biasPct: number
  lowConfidence: boolean
}

export interface CalibrationOutlierItem {
  kind: 'overconfident_failure' | 'underconfident_win'
  projectId: string
  projectCode: string
  family: ProteinFamilyKey
  familyLabel: string
  predictedScore: number
  predictedSource: 'cryoem' | 'xray' | 'overall'
  actualOutcome: CalibrationActualOutcome
  absErrorPct: number
  bestResolutionA: number | null
  failureTags: string[]
}

export interface CalibrationDriftReport {
  generatedAt: string
  summary: {
    pairedCount: number
    ecePct: number | null
    brierScore: number | null
    meanBiasPct: number | null
    biasDirection: 'overconfident' | 'underconfident' | 'calibrated' | 'insufficient'
    overconfidentFailureCount: number
    underconfidentWinCount: number
  }
  buckets: CalibrationBucketStats[]
  byFamily: FamilyDriftStats[]
  outliers: CalibrationOutlierItem[]
  insights: string[]
  records: Array<{
    projectId: string
    projectCode: string
    familyLabel: string
    predictedScore: number
    actualOutcome: CalibrationActualOutcome
    actualScorePct: number
    errorPct: number
    bestResolutionA: number | null
  }>
}

const FAMILY_LABELS: Record<ProteinFamilyKey, string> = Object.fromEntries(
  PROTEIN_FAMILY_DEFS.map(d => [d.key, d.label]),
) as Record<ProteinFamilyKey, string>

const BUCKET_DEFS: Array<{
  key: CalibrationBucketStats['key']
  label: string
  minScore: number
  maxScore: number
}> = [
  { key: 'high', label: '80–100 分（高可行）', minScore: 80, maxScore: 100 },
  { key: 'mid_high', label: '60–79 分（中高可行）', minScore: 60, maxScore: 79.999 },
  { key: 'mid', label: '40–59 分（中等风险）', minScore: 40, maxScore: 59.999 },
  { key: 'low', label: '0–39 分（极高风险）', minScore: 0, maxScore: 39.999 },
]

function outcomeToNumeric(outcome: CalibrationActualOutcome): number {
  if (outcome === 'succeeded') return 1
  if (outcome === 'partial') return 0.5
  return 0
}

function clampScore(score: number): number {
  return Math.max(0, Math.min(100, Math.round(score * 10) / 10))
}

function round1(v: number): number {
  return Math.round(v * 10) / 10
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000
}

/**
 * 计算全中心评估预测 vs 实测误差校准报告。
 */
export function computeCalibrationDrift(
  rawPairs: CalibrationPairInput[],
  opts?: { generatedAt?: string },
): CalibrationDriftReport {
  const generatedAt = opts?.generatedAt ?? new Date().toISOString()
  const pairs = rawPairs
    .filter(p => Number.isFinite(p.predictedScore))
    .map(p => ({ ...p, predictedScore: clampScore(p.predictedScore) }))

  const n = pairs.length
  if (n === 0) {
    return {
      generatedAt,
      summary: {
        pairedCount: 0,
        ecePct: null,
        brierScore: null,
        meanBiasPct: null,
        biasDirection: 'insufficient',
        overconfidentFailureCount: 0,
        underconfidentWinCount: 0,
      },
      buckets: BUCKET_DEFS.map(b => ({
        key: b.key,
        label: b.label,
        minScore: b.minScore,
        maxScore: Math.floor(b.maxScore),
        sampleCount: 0,
        avgPredictedPct: 0,
        actualWinRatePct: 0,
        driftPct: 0,
        lowConfidence: true,
      })),
      byFamily: [],
      outliers: [],
      insights: [],
      records: [],
    }
  }

  let brierSum = 0
  let biasSum = 0
  let overconfidentFailureCount = 0
  let underconfidentWinCount = 0

  const outliers: CalibrationOutlierItem[] = []
  const familyGroups = new Map<ProteinFamilyKey, CalibrationPairInput[]>()
  const records: CalibrationDriftReport['records'] = []

  for (const p of pairs) {
    const y = outcomeToNumeric(p.actualOutcome)
    const prob = p.predictedScore / 100
    brierSum += (prob - y) ** 2
    const errorPct = round1(y * 100 - p.predictedScore)
    biasSum += errorPct

    const list = familyGroups.get(p.family) ?? []
    list.push(p)
    familyGroups.set(p.family, list)

    records.push({
      projectId: p.projectId,
      projectCode: p.projectCode,
      familyLabel: FAMILY_LABELS[p.family],
      predictedScore: p.predictedScore,
      actualOutcome: p.actualOutcome,
      actualScorePct: Math.round(y * 100),
      errorPct,
      bestResolutionA:
        typeof p.bestResolutionA === 'number' && Number.isFinite(p.bestResolutionA)
          ? p.bestResolutionA
          : null,
    })

    if (p.predictedScore >= 70 && p.actualOutcome === 'failed') {
      overconfidentFailureCount++
      outliers.push({
        kind: 'overconfident_failure',
        projectId: p.projectId,
        projectCode: p.projectCode,
        family: p.family,
        familyLabel: FAMILY_LABELS[p.family],
        predictedScore: p.predictedScore,
        predictedSource: p.predictedSource,
        actualOutcome: p.actualOutcome,
        absErrorPct: round1(p.predictedScore),
        bestResolutionA:
          typeof p.bestResolutionA === 'number' && Number.isFinite(p.bestResolutionA)
            ? p.bestResolutionA
            : null,
        failureTags: (p.failureTags ?? []).slice(0, 3),
      })
    } else if (p.predictedScore < 50 && p.actualOutcome === 'succeeded') {
      underconfidentWinCount++
      outliers.push({
        kind: 'underconfident_win',
        projectId: p.projectId,
        projectCode: p.projectCode,
        family: p.family,
        familyLabel: FAMILY_LABELS[p.family],
        predictedScore: p.predictedScore,
        predictedSource: p.predictedSource,
        actualOutcome: p.actualOutcome,
        absErrorPct: round1(100 - p.predictedScore),
        bestResolutionA:
          typeof p.bestResolutionA === 'number' && Number.isFinite(p.bestResolutionA)
            ? p.bestResolutionA
            : null,
        failureTags: [],
      })
    }
  }

  let eceWeightedSum = 0
  const buckets: CalibrationBucketStats[] = BUCKET_DEFS.map(def => {
    const items = pairs.filter(p => p.predictedScore >= def.minScore && p.predictedScore <= def.maxScore)
    if (items.length === 0) {
      return {
        key: def.key,
        label: def.label,
        minScore: def.minScore,
        maxScore: Math.floor(def.maxScore),
        sampleCount: 0,
        avgPredictedPct: 0,
        actualWinRatePct: 0,
        driftPct: 0,
        lowConfidence: true,
      }
    }
    const avgPred = items.reduce((s, x) => s + x.predictedScore, 0) / items.length
    const avgActual = (items.reduce((s, x) => s + outcomeToNumeric(x.actualOutcome), 0) / items.length) * 100
    const drift = avgActual - avgPred
    eceWeightedSum += (items.length / n) * Math.abs(drift)

    return {
      key: def.key,
      label: def.label,
      minScore: def.minScore,
      maxScore: Math.floor(def.maxScore),
      sampleCount: items.length,
      avgPredictedPct: round1(avgPred),
      actualWinRatePct: round1(avgActual),
      driftPct: round1(drift),
      lowConfidence: items.length < 3,
    }
  })

  const byFamily: FamilyDriftStats[] = [...familyGroups.entries()]
    .map(([family, items]) => {
      const avgPred = items.reduce((s, x) => s + x.predictedScore, 0) / items.length
      const avgActual = (items.reduce((s, x) => s + outcomeToNumeric(x.actualOutcome), 0) / items.length) * 100
      return {
        family,
        familyLabel: FAMILY_LABELS[family],
        sampleCount: items.length,
        avgPredictedPct: round1(avgPred),
        actualWinRatePct: round1(avgActual),
        biasPct: round1(avgActual - avgPred),
        lowConfidence: items.length < 3,
      }
    })
    .sort((a, b) => b.sampleCount - a.sampleCount || Math.abs(b.biasPct) - Math.abs(a.biasPct))

  outliers.sort((a, b) => b.absErrorPct - a.absErrorPct)

  const meanBiasPct = round1(biasSum / n)
  const ecePct = round1(eceWeightedSum)
  const brierScore = round3(brierSum / n)
  const biasDirection: CalibrationDriftReport['summary']['biasDirection'] =
    n < 3
      ? 'insufficient'
      : meanBiasPct <= -8
        ? 'overconfident'
        : meanBiasPct >= 8
          ? 'underconfident'
          : 'calibrated'

  const insights: string[] = []
  if (biasDirection === 'overconfident') {
    insights.push(`整体评估模型偏乐观（平均高估 ${Math.abs(meanBiasPct)} 个百分点），建议收紧膜蛋白表达与制样风险扣分权重。`)
  } else if (biasDirection === 'underconfident') {
    insights.push(`整体评估模型偏保守（实测胜率高于预测 ${meanBiasPct} 个百分点），本中心实操能力已超出通用先验。`)
  } else if (biasDirection === 'calibrated') {
    insights.push(`整体评估校准良好（平均偏差 ${meanBiasPct >= 0 ? '+' : ''}${meanBiasPct}%，ECE ${ecePct}%）。`)
  }

  for (const f of byFamily) {
    if (!f.lowConfidence && f.biasPct <= -15) {
      insights.push(`盲区提示：${f.familyLabel} 平均高估 ${Math.abs(f.biasPct)}%（n=${f.sampleCount}），立项前建议强制叠加本中心实测先验复核。`)
    } else if (!f.lowConfidence && f.biasPct >= 15) {
      insights.push(`优势家族：${f.familyLabel} 实测胜率超出预测 +${f.biasPct}%（n=${f.sampleCount}），可适当提高接单优先级。`)
    }
  }

  if (overconfidentFailureCount > 0) {
    insights.push(`共发现 ${overconfidentFailureCount} 项「高分踩坑」项目（预测 ≥70 分但实测失败），建议优先复盘下方异常清单。`)
  }

  return {
    generatedAt,
    summary: {
      pairedCount: n,
      ecePct,
      brierScore,
      meanBiasPct,
      biasDirection,
      overconfidentFailureCount,
      underconfidentWinCount,
    },
    buckets,
    byFamily,
    outliers: outliers.slice(0, 8),
    insights: insights.slice(0, 4),
    records,
  }
}

function csvCell(v: string | number | null | undefined): string {
  const str = v === null || v === undefined ? '' : String(v)
  if (/[",\r\n]/.test(str)) return `"${str.replace(/"/g, '""')}"`
  return str
}

export function calibrationDriftToCsv(report: CalibrationDriftReport): string {
  const header = [
    'ProjectCode',
    'Family',
    'PredictedScore',
    'ActualOutcome',
    'ActualScorePct',
    'ErrorPct',
    'BestResolutionA',
  ]
  const lines = [header.join(',')]
  for (const r of report.records) {
    lines.push(
      [
        csvCell(r.projectCode),
        csvCell(r.familyLabel),
        csvCell(r.predictedScore),
        csvCell(r.actualOutcome),
        csvCell(r.actualScorePct),
        csvCell(r.errorPct),
        csvCell(r.bestResolutionA),
      ].join(','),
    )
  }
  return lines.join('\n')
}
