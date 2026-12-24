/**
 * TargetOutcome v1.0 版本化领域契约（Phase 14B）。
 *
 * 统一「前期靶点评估预测 → 湿实验表达纯化 → 冷冻制样筛选 → 最终分辨率/复盘」的数据回流格式：
 * - 供内部项目工作台湿实验/制样结果一键回填（POST /api/projects/[id]/outcomes）
 * - 供未来下游电镜工作台（StructAgent / MolVision 等）按标准 JSON/Webhook 推送实测摘要
 * - 直接复用 retrospective.ts 的有界经验权重合并引擎，自动校准 KbTarget.experienceWeightsJson
 */
import { z } from 'zod'
import type { MilestoneParams } from './constants'
import {
  mergeTargetExperienceWeights,
  normalizeRetroHost,
  type KbTargetExperienceWeights,
  type ProjectRetrospectiveCard,
  type RetrospectiveOutcome,
} from './retrospective'

export const TARGET_OUTCOME_SCHEMA_VERSION = '1.0' as const

export const OUTCOME_STAGES = [
  'expression',
  'purification',
  'neg_stain',
  'cryo_screen',
  'data_collect',
  'model_build',
] as const

export const OUTCOME_VERDICTS = ['success', 'partial', 'blocked', 'failed'] as const

export const OLIGOMER_STATES = [
  'monomer',
  'dimer',
  'trimer',
  'tetramer',
  'complex',
  'aggregate',
  'heterogeneous',
  'unknown',
] as const

export const GRID_SCREENING_VERDICTS = [
  'pass',
  'preferred_orientation',
  'aggregation',
  'low_density',
  'ice_issue',
  'denaturation',
  'not_tested',
] as const

export const FAILURE_TAXONOMY_VALUES = [
  'no_expression',
  'insoluble',
  'proteolysis',
  'aggregation',
  'preferred_orientation',
  'ice_thickness',
  'flexibility',
  'ligand_dissociation',
  'other',
] as const

export const FAILURE_TAXONOMY_LABELS: Record<(typeof FAILURE_TAXONOMY_VALUES)[number], string> = {
  no_expression: '无表达/极低表达',
  insoluble: '包涵体/不可溶',
  proteolysis: '蛋白降解/断裂',
  aggregation: '聚集/多聚体不均一',
  preferred_orientation: '冷冻载网优势取向',
  ice_thickness: '冰层过厚/过薄',
  flexibility: '构象高度柔性',
  ligand_dissociation: '配体/辅因子解离',
  other: '其他异常',
}

export const GRID_VERDICT_LABELS: Record<(typeof GRID_SCREENING_VERDICTS)[number], string> = {
  pass: '筛样通过（颗粒均一）',
  preferred_orientation: '优势取向',
  aggregation: '颗粒聚集',
  low_density: '颗粒密度偏低',
  ice_issue: '冰层异常',
  denaturation: '气液界面变性',
  not_tested: '尚未冷冻筛样',
}

const optionalTrimmedString = (maxLen: number) =>
  z
    .string()
    .trim()
    .max(maxLen)
    .optional()
    .transform(v => (v && v.length > 0 ? v : undefined))

export const TargetOutcomeSchema = z.object({
  schemaVersion: z.literal(TARGET_OUTCOME_SCHEMA_VERSION).default(TARGET_OUTCOME_SCHEMA_VERSION),
  externalRunId: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9._:-]{2,80}$/, 'externalRunId 仅支持字母、数字及 . _ : -（长度 2–80）')
    .optional(),
  targetId: optionalTrimmedString(40).transform(v => (v ? v.toUpperCase() : undefined)),
  constructName: optionalTrimmedString(120),
  stage: z.enum(OUTCOME_STAGES).default('cryo_screen'),
  verdict: z.enum(OUTCOME_VERDICTS),
  expressionHost: optionalTrimmedString(80),
  detergent: optionalTrimmedString(120),
  buffer: optionalTrimmedString(240),
  yieldMgPerL: z.number().finite().min(0).max(5000).optional(),
  purityPct: z.number().finite().min(0).max(100).optional(),
  oligomerState: z.enum(OLIGOMER_STATES).optional(),
  gridType: optionalTrimmedString(120),
  gridScreeningVerdict: z.enum(GRID_SCREENING_VERDICTS).optional(),
  finalResolutionA: z.number().finite().min(0.8).max(25).optional(),
  particleCount: z.number().int().min(0).max(500_000_000).optional(),
  failureTaxonomy: z.array(z.enum(FAILURE_TAXONOMY_VALUES)).max(6).optional().default([]),
  rescueActionTaken: optionalTrimmedString(600),
  notes: optionalTrimmedString(2000),
  recordedAt: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'recordedAt 须为 YYYY-MM-DD 格式')
    .optional(),
  operator: optionalTrimmedString(60),
})

export type TargetOutcomeV1 = z.infer<typeof TargetOutcomeSchema>

export type TargetOutcomeParseResult =
  | { ok: true; data: TargetOutcomeV1 }
  | { ok: false; error: string; issues: Array<{ path: string; message: string }> }

export function parseTargetOutcome(raw: unknown): TargetOutcomeParseResult {
  const parsed = TargetOutcomeSchema.safeParse(raw)
  if (!parsed.success) {
    const issues = parsed.error.issues.map(i => ({
      path: i.path.join('.') || '(root)',
      message: i.message,
    }))
    return {
      ok: false,
      error: issues.map(i => `${i.path}: ${i.message}`).join('；'),
      issues,
    }
  }
  return { ok: true, data: parsed.data }
}

/** 将结构化 TargetOutcome 转为 ProjectMilestone 写入载荷 */
export function outcomeToMilestonePayload(outcome: TargetOutcomeV1): {
  stage: string
  title: string
  status: 'succeeded' | 'in_progress' | 'blocked' | 'failed'
  owner?: string
  params: MilestoneParams
  notes?: string
  lessonsLearned?: string
  recordedAt: string
} {
  const statusMap: Record<TargetOutcomeV1['verdict'], 'succeeded' | 'in_progress' | 'blocked' | 'failed'> = {
    success: 'succeeded',
    partial: 'in_progress',
    blocked: 'blocked',
    failed: 'failed',
  }

  const normalizedHost = normalizeRetroHost(outcome.expressionHost) ?? outcome.expressionHost
  const params: MilestoneParams = {}
  if (outcome.constructName) params.constructRange = outcome.constructName
  if (normalizedHost) params.host = normalizedHost
  if (outcome.detergent) params.detergent = outcome.detergent
  if (outcome.buffer) params.buffer = outcome.buffer
  if (typeof outcome.yieldMgPerL === 'number') params.yieldMgPerL = `${outcome.yieldMgPerL} mg/L`
  if (typeof outcome.purityPct === 'number') params.purityPct = `${outcome.purityPct}%`
  if (outcome.gridType) params.gridType = outcome.gridType
  if (typeof outcome.finalResolutionA === 'number') params.resolutionA = String(outcome.finalResolutionA)

  const titleParts = [
    '[实测回流]',
    outcome.constructName || outcome.targetId || '靶点实验',
    typeof outcome.finalResolutionA === 'number'
      ? `${outcome.finalResolutionA} Å`
      : outcome.gridScreeningVerdict
        ? GRID_VERDICT_LABELS[outcome.gridScreeningVerdict]
        : outcome.verdict === 'success'
          ? '验证通过'
          : outcome.verdict === 'failed'
            ? '实验失败'
            : outcome.verdict === 'blocked'
              ? '阶段受阻'
              : '阶段部分达标',
  ]

  const noteLines: string[] = []
  if (outcome.oligomerState) noteLines.push(`寡聚状态：${outcome.oligomerState}`)
  if (outcome.gridScreeningVerdict) noteLines.push(`冷冻筛样结论：${GRID_VERDICT_LABELS[outcome.gridScreeningVerdict]}`)
  if (typeof outcome.particleCount === 'number') noteLines.push(`有效粒子数：${outcome.particleCount.toLocaleString('en-US')}`)
  if (outcome.notes) noteLines.push(outcome.notes)

  const lessonLines: string[] = []
  if (outcome.failureTaxonomy.length > 0) {
    lessonLines.push(`异常分类：${outcome.failureTaxonomy.map(k => FAILURE_TAXONOMY_LABELS[k]).join('、')}`)
  }
  if (outcome.rescueActionTaken) {
    lessonLines.push(`救援/优化措施：${outcome.rescueActionTaken}`)
  }

  return {
    stage: outcome.stage,
    title: titleParts.join(' · '),
    status: statusMap[outcome.verdict],
    owner: outcome.operator,
    params,
    notes: noteLines.length > 0 ? noteLines.join('\n') : undefined,
    lessonsLearned: lessonLines.length > 0 ? lessonLines.join('\n') : undefined,
    recordedAt: outcome.recordedAt || new Date().toISOString().slice(0, 10),
  }
}

export interface OutcomeProjectMeta {
  projectId: string
  projectCode: string
  projectName: string
  methodGoal: string | null
  targetIds: string[]
}

/** 将结构化 TargetOutcome 投影为 ProjectRetrospectiveCard，直接复用有界经验权重合并器 */
export function outcomeToRetrospectiveCard(
  meta: OutcomeProjectMeta,
  outcome: TargetOutcomeV1,
  generatedAt = new Date().toISOString(),
): ProjectRetrospectiveCard {
  const normalizedHost = normalizeRetroHost(outcome.expressionHost)
  const isPositive = outcome.verdict === 'success' || outcome.verdict === 'partial'
  const isNegative = outcome.verdict === 'failed' || outcome.verdict === 'blocked'

  const actualHosts = normalizedHost ? [normalizedHost] : []
  const succeededHosts = normalizedHost && isPositive ? [normalizedHost] : []
  const failedHosts = normalizedHost && isNegative ? [normalizedHost] : []
  const actualDetergents = outcome.detergent ? [outcome.detergent] : []
  const failedDetergents = outcome.detergent && isNegative ? [outcome.detergent] : []
  const bestResolutionA = typeof outcome.finalResolutionA === 'number' ? outcome.finalResolutionA : null

  const pitfalls: string[] = []
  if (outcome.failureTaxonomy.length > 0) {
    pitfalls.push(`实测异常：${outcome.failureTaxonomy.map(k => FAILURE_TAXONOMY_LABELS[k]).join('、')}`)
  }
  if (outcome.rescueActionTaken) {
    pitfalls.push(`有效救援：${outcome.rescueActionTaken}`)
  }

  const calParts: string[] = []
  if (normalizedHost) {
    calParts.push(isPositive ? `实测验证宿主 ${normalizedHost}` : `宿主 ${normalizedHost} 实测受阻`)
  }
  if (outcome.detergent) {
    calParts.push(isPositive ? `去垢剂 ${outcome.detergent} 可用` : `去垢剂 ${outcome.detergent} 表现不佳`)
  }
  if (bestResolutionA !== null) {
    calParts.push(`实测分辨率 ${bestResolutionA} Å`)
  }
  if (outcome.gridScreeningVerdict && outcome.gridScreeningVerdict !== 'not_tested') {
    calParts.push(`制样筛查：${GRID_VERDICT_LABELS[outcome.gridScreeningVerdict]}`)
  }
  const recommendedCalibration = calParts.join('；') || `已记录 ${outcome.stage} 阶段实测结果（${outcome.verdict}）`

  const effectiveTargetIds = outcome.targetId
    ? [...new Set([outcome.targetId, ...meta.targetIds])]
    : meta.targetIds

  // 使用 externalRunId 区分同项目多次独立回流，使经验权重既幂等又支持多轮实验
  const cardProjectId = outcome.externalRunId
    ? `${meta.projectId}:outcome:${outcome.externalRunId}`
    : `${meta.projectId}:outcome:${outcome.stage}:${outcome.constructName || 'default'}`

  return {
    projectId: cardProjectId,
    projectCode: meta.projectCode,
    projectName: meta.projectName,
    stage: outcome.stage,
    trigger: isNegative ? 'blocked_or_failed_milestone' : 'manual',
    outcome: outcome.verdict as RetrospectiveOutcome,
    targetIds: effectiveTargetIds,
    predictedOverallScore: null,
    predictedCryoemScore: null,
    predictedXrayScore: null,
    methodGoal: meta.methodGoal,
    actualHosts,
    succeededHosts,
    failedHosts,
    actualDetergents,
    failedDetergents,
    bestResolutionA,
    pitfalls,
    deviations: [],
    recommendedCalibration,
    markdown: formatOutcomeKbMarkdown(meta, outcome),
    generatedAt,
  }
}

/** 便捷合并函数：将单条 TargetOutcome 增量合并进 KbTarget.experienceWeightsJson */
export function mergeOutcomeIntoExperienceWeights(
  prev: KbTargetExperienceWeights | null | undefined,
  meta: OutcomeProjectMeta,
  outcome: TargetOutcomeV1,
  generatedAt = new Date().toISOString(),
): KbTargetExperienceWeights {
  const card = outcomeToRetrospectiveCard(meta, outcome, generatedAt)
  return mergeTargetExperienceWeights(prev, card)
}

export function formatOutcomeKbMarkdown(meta: OutcomeProjectMeta, outcome: TargetOutcomeV1): string {
  const normalizedHost = normalizeRetroHost(outcome.expressionHost) ?? outcome.expressionHost
  const lines = [
    `# 湿实验与电镜实测回流 · ${meta.projectCode}（${meta.projectName}）`,
    `- **契约版本**：TargetOutcome v${outcome.schemaVersion}${outcome.externalRunId ? ` · Run ID: \`${outcome.externalRunId}\`` : ''}`,
    `- **阶段与结论**：${outcome.stage} / **${outcome.verdict}**${outcome.recordedAt ? `（${outcome.recordedAt}）` : ''}`,
    outcome.targetId ? `- **靶点**：${outcome.targetId}` : '',
    outcome.constructName ? `- **构建体**：${outcome.constructName}` : '',
    normalizedHost ? `- **表达宿主**：${normalizedHost}` : '',
    typeof outcome.yieldMgPerL === 'number' || typeof outcome.purityPct === 'number'
      ? `- **表达纯化**：${[typeof outcome.yieldMgPerL === 'number' ? `产率 ${outcome.yieldMgPerL} mg/L` : '', typeof outcome.purityPct === 'number' ? `纯度 ${outcome.purityPct}%` : '', outcome.oligomerState ? `寡聚态 ${outcome.oligomerState}` : ''].filter(Boolean).join(' | ')}`
      : '',
    outcome.detergent || outcome.buffer
      ? `- **去垢剂 / 缓冲液**：${[outcome.detergent, outcome.buffer].filter(Boolean).join(' · ')}`
      : '',
    outcome.gridType || outcome.gridScreeningVerdict
      ? `- **冷冻制样**：${[outcome.gridType, outcome.gridScreeningVerdict ? GRID_VERDICT_LABELS[outcome.gridScreeningVerdict] : ''].filter(Boolean).join(' · ')}`
      : '',
    typeof outcome.finalResolutionA === 'number'
      ? `- **实测分辨率**：${outcome.finalResolutionA} Å${typeof outcome.particleCount === 'number' ? `（${outcome.particleCount.toLocaleString('en-US')} 颗粒）` : ''}`
      : '',
    outcome.failureTaxonomy.length > 0
      ? `- **异常分类**：${outcome.failureTaxonomy.map(k => FAILURE_TAXONOMY_LABELS[k]).join('、')}`
      : '',
    outcome.rescueActionTaken ? `- **救援/优化措施**：${outcome.rescueActionTaken}` : '',
    outcome.notes ? `\n${outcome.notes}` : '',
  ].filter(Boolean)
  return lines.join('\n')
}

export interface TargetPriorSummary {
  hasPrior: boolean
  retrospectiveCount: number
  recommendedHost: string | null
  preferredDetergents: string[]
  avoidDetergents: string[]
  avgResolutionA: number | null
  bestResolutionA: number | null
  recentCalibrationNotes: string[]
  badgeLabel: string
}

/** 将 KbTarget.experienceWeightsJson 转为前端评估页与构建体预填可直接展示的「本中心实测先验」摘要 */
export function buildTargetPriorSummary(
  weights: KbTargetExperienceWeights | null | undefined,
): TargetPriorSummary {
  if (!weights || weights.retrospectiveCount <= 0) {
    return {
      hasPrior: false,
      retrospectiveCount: 0,
      recommendedHost: null,
      preferredDetergents: [],
      avoidDetergents: [],
      avgResolutionA: null,
      bestResolutionA: null,
      recentCalibrationNotes: [],
      badgeLabel: '暂无本中心实测先验',
    }
  }

  const preferredDetergents = Object.entries(weights.detergentSuccess ?? {})
    .filter(([det, cnt]) => cnt > (weights.detergentFailures?.[det] ?? 0))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([det]) => det)

  const avoidDetergents = Object.entries(weights.detergentFailures ?? {})
    .filter(([det, cnt]) => cnt >= (weights.detergentSuccess?.[det] ?? 0) && cnt > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([det]) => det)

  const samples = (weights.resolutionSamplesA ?? []).filter(n => typeof n === 'number' && Number.isFinite(n))
  const bestResolutionA = samples.length > 0 ? Math.min(...samples) : null

  const badgeParts = [`本中心 ${weights.retrospectiveCount} 次实测`]
  if (weights.recommendedHostOverride) badgeParts.push(`优选 ${weights.recommendedHostOverride}`)
  if (bestResolutionA !== null) badgeParts.push(`最优 ${bestResolutionA} Å`)

  return {
    hasPrior: true,
    retrospectiveCount: weights.retrospectiveCount,
    recommendedHost: weights.recommendedHostOverride ?? null,
    preferredDetergents,
    avoidDetergents,
    avgResolutionA: weights.avgResolutionA ?? null,
    bestResolutionA,
    recentCalibrationNotes: (weights.calibrationNotes ?? []).slice(0, 4),
    badgeLabel: badgeParts.join(' · '),
  }
}
