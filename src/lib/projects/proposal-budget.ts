/**
 * Phase 22A — 商业立项报价与电镜机时预算估算引擎（纯逻辑，零 DB/Node 依赖）
 *
 * 复用中心自定义机时单价（MicroscopeRoiConfig）、同蛋白家族历史实测胜率与
 * 校准漂移偏差（CalibrationDrift meanBiasPct），为新评估靶点生成
 * 「乐观 / 基准 / 保守」三档周期、机时预算、风险缓冲与报价区间测算。
 *
 * 安全红线：
 * - 对外客户版（redactProposalForClient / proposalBudgetToMarkdown('client')）
 *   严禁包含内部日成本、单价、毛利率、内部成本拆分或任何历史客户信息。
 */
import { z } from 'zod'
import {
  PROTEIN_FAMILY_DEFS,
  type ProteinFamilyKey,
} from './center-playbook-matrix'
import {
  DEFAULT_MICROSCOPE_ROI_CONFIG,
  type MicroscopeRoiConfig,
} from './microscope-roi-advisor'

export type BudgetTierKey = 'optimistic' | 'baseline' | 'conservative'

export type ProposalMethodRoute = 'cryoem_spa' | 'cryoem_screening_only' | 'expression_purification'

export const PROPOSAL_METHOD_LABELS: Record<ProposalMethodRoute, string> = {
  cryoem_spa: 'Cryo-EM 单颗粒全流程交付',
  cryoem_screening_only: '制样与 200kV 筛网可行性验证',
  expression_purification: '蛋白表达与纯化交付',
}

export const ProposalBudgetInputSchema = z.object({
  targetLabel: z.string().trim().min(1).max(120).default('新评估靶点'),
  family: z.enum([
    'gpcr',
    'ion_channel',
    'transporter',
    'membrane_other',
    'kinase_enzyme',
    'antibody_immune',
    'nucleic_complex',
    'soluble_other',
  ]),
  methodRoute: z
    .enum(['cryoem_spa', 'cryoem_screening_only', 'expression_purification'])
    .default('cryoem_spa'),
  evalScore: z.number().finite().min(0).max(100).nullable().optional(),
  targetMarginPct: z.number().finite().min(5).max(80).default(35),
})

export interface ProposalBudgetInput {
  targetLabel: string
  family: ProteinFamilyKey
  methodRoute?: ProposalMethodRoute
  evalScore?: number | null
  familyHistoricalWinRatePct?: number | null
  familySampleCount?: number
  /** actual - predicted（负数表示历史评估偏乐观/高估，触发额外风险缓冲） */
  calibrationBiasPct?: number | null
  targetMarginPct?: number
  roiConfig?: Partial<MicroscopeRoiConfig>
}

export interface BudgetTierEstimate {
  tier: BudgetTierKey
  label: string
  wetlabAttempts: number
  wetlabDays: number
  screeningRounds: number
  screeningHours: number
  kriosRounds: number
  kriosHours: number
  deliveryWeeks: number
  bufferPct: number
  /** 对外客户版可展示的建议报价区间（千元） */
  suggestedQuoteK: number
  /** 仅限内部 admin/pm 可见的成本与毛利明细 */
  internal?: {
    wetlabCostK: number
    screeningCostK: number
    kriosCostK: number
    directCostK: number
    bufferCostK: number
    totalInternalCostK: number
    targetMarginPct: number
    grossProfitK: number
  }
}

export interface ProposalBudgetReport {
  generatedAt: string
  targetLabel: string
  family: ProteinFamilyKey
  familyLabel: string
  isMembrane: boolean
  methodRoute: ProposalMethodRoute
  methodLabel: string
  evalScore: number | null
  familyHistoricalWinRatePct: number | null
  familySampleCount: number
  lowConfidence: boolean
  estimatedSuccessProbPct: number
  calibrationBiasPct: number | null
  overconfidencePenaltyPct: number
  includeInternal: boolean
  quoteRangeK: { min: number; max: number }
  deliveryWeeksRange: { min: number; max: number }
  tiers: BudgetTierEstimate[]
  riskNotes: string[]
}

const FAMILY_PRIOR_BASELINE: Record<
  ProteinFamilyKey,
  { wetlab: number; screening: number; krios: number; baseSuccessPct: number; baseBufferPct: number }
> = {
  gpcr: { wetlab: 3, screening: 3, krios: 2, baseSuccessPct: 52, baseBufferPct: 24 },
  ion_channel: { wetlab: 3, screening: 3, krios: 2, baseSuccessPct: 56, baseBufferPct: 22 },
  transporter: { wetlab: 2.5, screening: 2.5, krios: 1.8, baseSuccessPct: 60, baseBufferPct: 20 },
  membrane_other: { wetlab: 2.5, screening: 2.5, krios: 1.5, baseSuccessPct: 62, baseBufferPct: 18 },
  kinase_enzyme: { wetlab: 2, screening: 1.5, krios: 1, baseSuccessPct: 76, baseBufferPct: 12 },
  antibody_immune: { wetlab: 1.5, screening: 1.5, krios: 1, baseSuccessPct: 80, baseBufferPct: 10 },
  nucleic_complex: { wetlab: 2.5, screening: 2, krios: 1.5, baseSuccessPct: 65, baseBufferPct: 18 },
  soluble_other: { wetlab: 1.5, screening: 1.5, krios: 1, baseSuccessPct: 78, baseBufferPct: 12 },
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n))
}

function round1(n: number): number {
  return Math.round(n * 10) / 10
}

function roundHalfK(n: number): number {
  return Math.round(n * 2) / 2
}

export function computeProposalBudget(input: ProposalBudgetInput): ProposalBudgetReport {
  const familyDef =
    PROTEIN_FAMILY_DEFS.find(f => f.key === input.family) ??
    PROTEIN_FAMILY_DEFS[PROTEIN_FAMILY_DEFS.length - 1]
  const prior = FAMILY_PRIOR_BASELINE[familyDef.key]
  const methodRoute: ProposalMethodRoute = input.methodRoute ?? 'cryoem_spa'
  const roiConfig: MicroscopeRoiConfig = {
    ...DEFAULT_MICROSCOPE_ROI_CONFIG,
    ...(input.roiConfig ?? {}),
  }

  const evalScore =
    typeof input.evalScore === 'number' && Number.isFinite(input.evalScore)
      ? clamp(input.evalScore, 0, 100)
      : null

  const sampleCount = Math.max(0, Math.floor(input.familySampleCount ?? 0))
  const lowConfidence = sampleCount < 3
  const histWinRate =
    !lowConfidence &&
    typeof input.familyHistoricalWinRatePct === 'number' &&
    Number.isFinite(input.familyHistoricalWinRatePct)
      ? clamp(input.familyHistoricalWinRatePct, 0, 100)
      : null

  const calibrationBiasPct =
    typeof input.calibrationBiasPct === 'number' && Number.isFinite(input.calibrationBiasPct)
      ? clamp(input.calibrationBiasPct, -60, 60)
      : null

  // 综合估算交付成功概率
  let successProb = prior.baseSuccessPct
  if (evalScore !== null && histWinRate !== null) {
    successProb = evalScore * 0.45 + histWinRate * 0.35 + prior.baseSuccessPct * 0.2
  } else if (evalScore !== null) {
    successProb = evalScore * 0.65 + prior.baseSuccessPct * 0.35
  } else if (histWinRate !== null) {
    successProb = histWinRate * 0.6 + prior.baseSuccessPct * 0.4
  }

  // 若历史校准显示偏乐观（biasPct < -5），主动下调成功概率并增加风险 Buffer
  const overconfidencePenaltyPct =
    calibrationBiasPct !== null && calibrationBiasPct < -5
      ? Math.min(18, Math.round(Math.abs(calibrationBiasPct) * 0.6))
      : 0

  const estimatedSuccessProbPct = Math.round(clamp(successProb - overconfidencePenaltyPct * 0.5, 15, 95))

  // 根据综合成功率修正轮次系数（成功率越低，预计返工轮次越多）
  const difficultyFactor = clamp(1.35 - estimatedSuccessProbPct / 130, 0.78, 1.48)
  const targetMarginPct = clamp(input.targetMarginPct ?? 35, 5, 80)

  const baseBufferPct = clamp(
    prior.baseBufferPct +
      overconfidencePenaltyPct +
      (lowConfidence ? 6 : 0) +
      (evalScore !== null && evalScore < 55 ? 8 : 0),
    10,
    48,
  )

  const tierSpecs: Array<{
    tier: BudgetTierKey
    label: string
    effortMult: number
    bufferMult: number
  }> = [
    { tier: 'optimistic', label: '乐观档', effortMult: 0.8, bufferMult: 0.6 },
    { tier: 'baseline', label: '基准档', effortMult: 1.0, bufferMult: 1.0 },
    { tier: 'conservative', label: '保守档', effortMult: 1.35, bufferMult: 1.35 },
  ]

  const tiers: BudgetTierEstimate[] = tierSpecs.map(spec => {
    const wetlabAttempts = Math.max(
      1,
      Math.ceil(prior.wetlab * difficultyFactor * spec.effortMult),
    )
    const screeningRounds =
      methodRoute === 'expression_purification'
        ? 0
        : Math.max(1, Math.ceil(prior.screening * difficultyFactor * spec.effortMult))
    const kriosRounds =
      methodRoute === 'cryoem_spa'
        ? Math.max(1, Math.ceil(prior.krios * difficultyFactor * spec.effortMult))
        : 0

    const wetlabDays = wetlabAttempts * roiConfig.wetlabDaysPerAttempt
    const screeningHours = round1(screeningRounds * roiConfig.screeningHoursPerGridRound)
    const kriosHours = round1(kriosRounds * roiConfig.kriosHoursPerCollectionRound)

    // 周期（周）= 上游湿实验 + 电镜排机/收集/数据处理缓冲
    const emLeadWeeks =
      methodRoute === 'cryoem_spa'
        ? Math.ceil(kriosRounds * 1.2 + screeningRounds * 0.5 + 1)
        : methodRoute === 'cryoem_screening_only'
          ? Math.ceil(screeningRounds * 0.6 + 0.5)
          : 0
    const deliveryWeeks = Math.max(2, Math.ceil(wetlabDays / 5) + emLeadWeeks)

    const wetlabCostK = round1(wetlabDays * roiConfig.wetlabCostPerDayK)
    const screeningCostK = round1(screeningHours * roiConfig.screeningCostPerHourK)
    const kriosCostK = round1(kriosHours * roiConfig.kriosCostPerHourK)
    const directCostK = round1(wetlabCostK + screeningCostK + kriosCostK)

    const bufferPct = Math.round(clamp(baseBufferPct * spec.bufferMult, 5, 60))
    const bufferCostK = round1((directCostK * bufferPct) / 100)
    const totalInternalCostK = round1(directCostK + bufferCostK)

    const suggestedQuoteK = roundHalfK(totalInternalCostK / (1 - targetMarginPct / 100))
    const grossProfitK = round1(suggestedQuoteK - totalInternalCostK)

    return {
      tier: spec.tier,
      label: spec.label,
      wetlabAttempts,
      wetlabDays,
      screeningRounds,
      screeningHours,
      kriosRounds,
      kriosHours,
      deliveryWeeks,
      bufferPct,
      suggestedQuoteK,
      internal: {
        wetlabCostK,
        screeningCostK,
        kriosCostK,
        directCostK,
        bufferCostK,
        totalInternalCostK,
        targetMarginPct,
        grossProfitK,
      },
    }
  })

  const riskNotes: string[] = []
  if (familyDef.isMembrane) {
    riskNotes.push(`${familyDef.label}属于膜蛋白体系，建议在合同中将去垢剂/Nanodisc 条件筛选设为阶段里程碑。`)
  }
  if (lowConfidence) {
    riskNotes.push(
      `中心历史同家族有效样本不足（n=${sampleCount} < 3），本次估算已自动按保守基线追加 +6% 风险缓冲。`,
    )
  }
  if (overconfidencePenaltyPct > 0 && calibrationBiasPct !== null) {
    riskNotes.push(
      `历史校准显示评估存在乐观偏差（${calibrationBiasPct}%），已自动追加 +${overconfidencePenaltyPct}% 缓冲系数。`,
    )
  }
  if (evalScore !== null && evalScore < 55) {
    riskNotes.push(`当前 AI 可行性评分偏低（${Math.round(evalScore)}），建议优先签约「200kV 筛网可行性验证」短周期合同。`)
  }
  if (riskNotes.length === 0) {
    riskNotes.push('该靶点风险可控，可按基准档排期并预留标准 300kV Krios 收集窗口。')
  }

  return {
    generatedAt: new Date().toISOString(),
    targetLabel: input.targetLabel.trim() || '新评估靶点',
    family: familyDef.key,
    familyLabel: familyDef.label,
    isMembrane: familyDef.isMembrane,
    methodRoute,
    methodLabel: PROPOSAL_METHOD_LABELS[methodRoute],
    evalScore,
    familyHistoricalWinRatePct: histWinRate,
    familySampleCount: sampleCount,
    lowConfidence,
    estimatedSuccessProbPct,
    calibrationBiasPct,
    overconfidencePenaltyPct,
    includeInternal: true,
    quoteRangeK: {
      min: tiers[0].suggestedQuoteK,
      max: tiers[2].suggestedQuoteK,
    },
    deliveryWeeksRange: {
      min: tiers[0].deliveryWeeks,
      max: tiers[2].deliveryWeeks,
    },
    tiers,
    riskNotes,
  }
}

/** 剥离所有内部成本、日单价、风险 Buffer 金额与毛利明细，供客户版导出或低权限角色查看 */
export function redactProposalForClient(report: ProposalBudgetReport): ProposalBudgetReport {
  return {
    ...report,
    includeInternal: false,
    tiers: report.tiers.map(({ internal: _internal, ...publicTier }) => publicTier),
  }
}

export function proposalBudgetToMarkdown(
  report: ProposalBudgetReport,
  mode: 'client' | 'internal',
): string {
  const safe = mode === 'client' ? redactProposalForClient(report) : report
  const lines: string[] = [
    `# ${safe.targetLabel} — ${mode === 'client' ? '项目周期与预算建议书（客户版）' : '立项机时成本与毛利核算表（内部版）'}`,
    '',
    `- 蛋白家族：${safe.familyLabel}`,
    `- 交付路线：${safe.methodLabel}`,
    `- 建议周期：${safe.deliveryWeeksRange.min}–${safe.deliveryWeeksRange.max} 周`,
    `- 建议预算区间：¥${safe.quoteRangeK.min.toFixed(1)}k – ¥${safe.quoteRangeK.max.toFixed(1)}k`,
  ]

  if (mode === 'internal' && safe.includeInternal) {
    lines.push(
      `- 估算交付成功率：${safe.estimatedSuccessProbPct}%（历史样本 n=${safe.familySampleCount}${safe.lowConfidence ? '，低置信度保守回退' : ''}）`,
    )
  }

  lines.push('', '## 三档测算明细', '')
  if (mode === 'client' || !safe.includeInternal) {
    lines.push('| 档位 | 湿实验轮次 | 200kV 筛网 (h) | 300kV Krios (h) | 预计周期 (周) | 建议预算 (千元) |')
    lines.push('| :--- | ---: | ---: | ---: | ---: | ---: |')
    for (const t of safe.tiers) {
      lines.push(
        `| ${t.label} | ${t.wetlabAttempts} | ${t.screeningHours} | ${t.kriosHours} | ${t.deliveryWeeks} | ${t.suggestedQuoteK.toFixed(1)} |`,
      )
    }
  } else {
    lines.push('| 档位 | 预计周期 (周) | 直接成本 (k) | 缓冲 (k) | 总成本 (k) | 建议报价 (k) | 目标毛利 (k) |')
    lines.push('| :--- | ---: | ---: | ---: | ---: | ---: | ---: |')
    for (const t of safe.tiers) {
      const i = t.internal!
      lines.push(
        `| ${t.label} | ${t.deliveryWeeks} | ${i.directCostK.toFixed(1)} | ${i.bufferCostK.toFixed(1)} (${t.bufferPct}%) | ${i.totalInternalCostK.toFixed(1)} | ${t.suggestedQuoteK.toFixed(1)} | ${i.grossProfitK.toFixed(1)} |`,
      )
    }
  }

  lines.push('', '## 风险提示与建议', '')
  for (const note of safe.riskNotes) {
    lines.push(`- ${note}`)
  }
  return lines.join('\n')
}
