/**
 * Phase 19 — Microscope ROI & Kill-Switch Advisor（电镜机时止损与资源投入顾问）纯逻辑引擎
 *
 * 结合项目当前阶段、里程碑失败轮次、湿实验/筛网实测回流（TargetOutcome / KbChunk）、
 * 立项前 AI 可行性评分与中心同家族历史胜率，量化评估在研项目的：
 * 1) 沉没电镜机时与综合成本（200kV 筛网 + 300kV Krios + 湿实验周期）
 * 2) 剩余交付成功概率（Bayesian 风格加权 + 失败惩罚 / 进展加分）
 * 3) 预期机时投入产出比（ROI Score 0–100）
 * 4) 明确的决策档位：建议止损 / 暂停上机先改生化 / 优先放行机时 / 常规观察
 *
 * 零 Node/DB 依赖，前后端均可安全复用类型与纯计算函数；严禁包含客户敏感字段。
 */
import {
  PROTEIN_FAMILY_DEFS,
  type ProteinFamilyKey,
} from './center-playbook-matrix'
import { STAGE_MAP, type ProjectBusinessType } from './constants'

export type KillSwitchVerdict =
  | 'kill_switch'
  | 'pivot_before_beamtime'
  | 'greenlight_beamtime'
  | 'monitor'

export interface MicroscopeRoiConfig {
  /** 单轮 200kV 筛网/制样里程碑估算机时（小时） */
  screeningHoursPerGridRound: number
  /** 单轮 300kV Krios 数据收集估算机时（小时） */
  kriosHoursPerCollectionRound: number
  /** 单轮上游湿实验（构建/表达/纯化）估算天数 */
  wetlabDaysPerAttempt: number
  /** 200kV 筛网机时单价（千元/小时） */
  screeningCostPerHourK: number
  /** 300kV Krios 机时单价（千元/小时） */
  kriosCostPerHourK: number
  /** 上游湿实验综合日成本（千元/天） */
  wetlabCostPerDayK: number
  /** 停滞判定天数阈值 */
  staleDaysThreshold: number
}

export const DEFAULT_MICROSCOPE_ROI_CONFIG: MicroscopeRoiConfig = {
  screeningHoursPerGridRound: 4,
  kriosHoursPerCollectionRound: 24,
  wetlabDaysPerAttempt: 7,
  screeningCostPerHourK: 0.35,
  kriosCostPerHourK: 1.2,
  wetlabCostPerDayK: 0.8,
  staleDaysThreshold: 21,
}

export interface RoiMilestoneInput {
  id: string
  stage: string
  title: string
  status: string // planned | in_progress | succeeded | failed | blocked
  resolutionA?: number | null
  failureTags?: string[]
  updatedAt?: string | null
}

export interface RoiOutcomeInput {
  stage: string
  verdict: 'succeeded' | 'partial' | 'failed'
  gridVerdict?: string | null
  bestResolutionA?: number | null
  failureTags?: string[]
}

export interface MicroscopeRoiProjectInput {
  projectId: string
  projectCode: string
  projectName: string
  stage: string
  priority?: string | null // high | normal | low
  businessType?: ProjectBusinessType
  methodGoal?: string | null
  family: ProteinFamilyKey
  evalScore?: number | null // 0..100
  familyHistoricalWinRatePct?: number | null // 0..100
  familySampleCount?: number
  constructCount?: number
  droppedConstructCount?: number
  activeConstructCount?: number
  dueDate?: string | null
  updatedAt?: string | null
  milestones: RoiMilestoneInput[]
  outcomes?: RoiOutcomeInput[]
}

export interface ProjectSunkEffort {
  screeningRounds: number
  kriosRounds: number
  upstreamRounds: number
  failedGridRounds: number
  failedCollectionRounds: number
  failedUpstreamRounds: number
  estimatedScreeningHours: number
  estimatedKriosHours: number
  estimatedWetlabDays: number
  estimatedTotalCostK: number
}

export interface MicroscopeRoiItem {
  projectId: string
  projectCode: string
  projectName: string
  stage: string
  stageLabel: string
  priority: 'high' | 'normal' | 'low'
  businessType: ProjectBusinessType
  family: ProteinFamilyKey
  familyLabel: string
  evalScore: number | null
  familyHistoricalWinRatePct: number | null
  familySampleCount: number
  bestResolutionA: number | null
  latestGridVerdict: string | null
  failureTags: string[]
  stalledDays: number
  overdueDays: number
  sunk: ProjectSunkEffort
  remainingScreeningHours: number
  remainingKriosHours: number
  remainingCostK: number
  successProbabilityPct: number
  roiScore: number
  verdict: KillSwitchVerdict
  verdictLabel: string
  triggerReasons: string[]
  recommendedAction: string
}

export interface MicroscopeRoiReport {
  generatedAt: string
  config: MicroscopeRoiConfig
  excludedCompletedCount: number
  summary: {
    activeAnalyzedCount: number
    killSwitchCount: number
    pivotCount: number
    greenlightCount: number
    monitorCount: number
    totalSunkKriosHours: number
    totalSunkScreeningHours: number
    totalSunkCostK: number
    recoverableKriosHours: number
    recoverableCostK: number
  }
  items: MicroscopeRoiItem[]
  insights: string[]
}

const FAMILY_LABELS: Record<ProteinFamilyKey, string> = Object.fromEntries(
  PROTEIN_FAMILY_DEFS.map(d => [d.key, d.label]),
) as Record<ProteinFamilyKey, string>

export const VERDICT_LABELS: Record<KillSwitchVerdict, string> = {
  kill_switch: '建议止损 / 升级评审',
  pivot_before_beamtime: '暂停上机 · 先改生化',
  greenlight_beamtime: '优先放行机时',
  monitor: '常规推进观察',
}

const VERDICT_SORT_RANK: Record<KillSwitchVerdict, number> = {
  kill_switch: 0,
  pivot_before_beamtime: 1,
  greenlight_beamtime: 2,
  monitor: 3,
}

const STAGE_BASE_PROBABILITY: Record<string, number> = {
  lead: 42,
  evaluating: 45,
  contracted: 50,
  construct_design: 52,
  expression: 55,
  purification: 60,
  cryoem_grid: 64,
  data_collection: 72,
  structure_solved: 92,
}

const UPSTREAM_STAGES = new Set(['construct_design', 'expression', 'purification'])

function round1(v: number): number {
  return Math.round(v * 10) / 10
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}

function normalizePriority(priority: string | null | undefined): 'high' | 'normal' | 'low' {
  if (priority === 'high' || priority === 'low') return priority
  return 'normal'
}

function diffDaysFromNow(iso: string | null | undefined, nowMs: number): number {
  if (!iso) return 0
  const parsed = Date.parse(iso)
  if (!Number.isFinite(parsed)) return 0
  return Math.max(0, Math.floor((nowMs - parsed) / 86_400_000))
}

function computeOverdueDays(dueDate: string | null | undefined, nowMs: number): number {
  if (!dueDate) return 0
  const parsed = Date.parse(dueDate.includes('T') ? dueDate : `${dueDate}T23:59:59Z`)
  if (!Number.isFinite(parsed)) return 0
  const diff = Math.floor((nowMs - parsed) / 86_400_000)
  return diff > 0 ? diff : 0
}

function buildRecommendedAction(
  verdict: KillSwitchVerdict,
  failureTags: string[],
  bestResolutionA: number | null,
  stage: string,
  businessType: ProjectBusinessType,
): string {
  const tagSet = new Set(failureTags)
  const commercialPrefix =
    businessType === 'commercial'
      ? '（商业项目）先通过「决策回放」导出对外脱敏版技术瓶颈与方案变更单与客户对齐，再冻结 300kV Krios 排机；'
      : '（内部自研）'

  if (verdict === 'kill_switch') {
    if (tagSet.has('preferred_orientation') || tagSet.has('flexibility')) {
      return `${commercialPrefix}建议立即召开 Go/No-Go 止损评审；若继续投入，必须先完成 Fab/纳米抗体结合或构建体截短改造。`
    }
    if (tagSet.has('no_expression') || tagSet.has('insoluble') || tagSet.has('aggregation')) {
      return `${commercialPrefix}上游蛋白质量尚未达标且连续失败，建议触发止损/暂停评审，切换同源物种或共表达伴侣体系后再评估是否重启。`
    }
    return `${commercialPrefix}建议暂停后续电镜机时分配并启动 Go/No-Go 结题或方案重构评审，避免继续扩大沉没机时成本。`
  }

  if (verdict === 'pivot_before_beamtime') {
    if (tagSet.has('preferred_orientation')) {
      return '暂停 Krios 上机，优先补做 0.05% CHAPSO / 氧化石墨烯支持膜或 30° 倾转小试，通过 200kV 筛网确认取向改善后再放行 300kV 机时。'
    }
    if (tagSet.has('aggregation') || tagSet.has('proteolysis') || tagSet.has('ligand_dissociation')) {
      return '暂停排机，回退至纯化/缓冲液优化（换用 GDN/LMNG 或补加高亲和配体/交联稳定），确保 SEC 单峰且负染均一后再制样。'
    }
    if (tagSet.has('ice_thickness') || tagSet.has('no_particles')) {
      return '暂停 300kV 收集，先在 200kV 优化载网亲水处理、蛋白浓度与 Vitrobot blot 参数，拿到稳定薄冰与清晰 2D 分类后再上 Krios。'
    }
    if (tagSet.has('flexibility')) {
      return '暂停常规收集，优先引入配体/抑制剂锁定构象或评估纳米抗体辅助刚性化，再重新安排高分辨数据收集。'
    }
    return '暂缓分配 300kV Krios 机时，先针对近期受阻环节完成生化或制样条件切换，并以 200kV 小试复验通过作为放行门槛。'
  }

  if (verdict === 'greenlight_beamtime') {
    if (bestResolutionA !== null && bestResolutionA <= 3.5) {
      return `已取得 ${bestResolutionA} Å 高分辨进展，建议直接锁定收尾机时或转入建模交付，优先兑现成果。`
    }
    if (stage === 'data_collection' || stage === 'cryoem_grid') {
      return '样品与评估胜率均处于高 ROI 区间，建议优先排入下一轮 300kV Krios 机时队列以加速交付。'
    }
    return '高优先级且预期胜率稳健，建议保障湿实验资源并提前预留 200kV 筛网窗口。'
  }

  return '按标准里程碑节奏推进，在进入 300kV 数据收集前完成 200kV 筛网质量门禁核验即可。'
}

function estimateRemainingNeeds(
  stage: string,
  bestResolutionA: number | null,
  cfg: MicroscopeRoiConfig,
): { screeningHours: number; kriosHours: number; wetlabDays: number } {
  if (stage === 'structure_solved') {
    return { screeningHours: 0, kriosHours: 0, wetlabDays: 2 }
  }
  if (stage === 'data_collection') {
    // 若已拿到 ≤3.5Å，通常最多补 0–12h；否则按 1 轮 Krios 计
    const kriosHours = bestResolutionA !== null && bestResolutionA <= 3.5
      ? Math.round(cfg.kriosHoursPerCollectionRound * 0.5)
      : cfg.kriosHoursPerCollectionRound
    return { screeningHours: 0, kriosHours, wetlabDays: 3 }
  }
  if (stage === 'cryoem_grid') {
    return {
      screeningHours: cfg.screeningHoursPerGridRound,
      kriosHours: cfg.kriosHoursPerCollectionRound,
      wetlabDays: 5,
    }
  }
  if (stage === 'purification') {
    return {
      screeningHours: cfg.screeningHoursPerGridRound * 2,
      kriosHours: cfg.kriosHoursPerCollectionRound,
      wetlabDays: cfg.wetlabDaysPerAttempt,
    }
  }
  // expression / construct_design / contracted / evaluating / lead
  return {
    screeningHours: cfg.screeningHoursPerGridRound * 2,
    kriosHours: cfg.kriosHoursPerCollectionRound,
    wetlabDays: cfg.wetlabDaysPerAttempt * 2,
  }
}

export function evaluateProjectMicroscopeRoi(
  input: MicroscopeRoiProjectInput,
  config: MicroscopeRoiConfig = DEFAULT_MICROSCOPE_ROI_CONFIG,
  nowMs: number = Date.now(),
): MicroscopeRoiItem {
  const outcomes = input.outcomes ?? []
  const priority = normalizePriority(input.priority)

  // 1) 汇总沉没轮次与失败轮次
  const gridMilestones = input.milestones.filter(m => m.stage === 'cryoem_grid')
  const collectionMilestones = input.milestones.filter(m => m.stage === 'data_collection')
  const upstreamMilestones = input.milestones.filter(m => UPSTREAM_STAGES.has(m.stage))

  const gridOutcomeCount = outcomes.filter(o => o.stage === 'grid_screening').length
  const collectionOutcomeCount = outcomes.filter(o => o.stage === 'data_collection').length

  const screeningRounds = Math.max(gridMilestones.length, gridOutcomeCount)
  const kriosRounds = Math.max(collectionMilestones.length, collectionOutcomeCount)
  const upstreamRounds = upstreamMilestones.length

  const failedGridMilestones = gridMilestones.filter(m => m.status === 'failed' || m.status === 'blocked').length
  const failedGridOutcomes = outcomes.filter(
    o => o.stage === 'grid_screening' && o.verdict === 'failed',
  ).length
  const failedGridRounds = Math.max(failedGridMilestones, failedGridOutcomes)

  const failedCollectionMilestones = collectionMilestones.filter(
    m => m.status === 'failed' || m.status === 'blocked',
  ).length
  const failedCollectionOutcomes = outcomes.filter(
    o => o.stage === 'data_collection' && o.verdict === 'failed',
  ).length
  const failedCollectionRounds = Math.max(failedCollectionMilestones, failedCollectionOutcomes)

  const failedUpstreamRounds = upstreamMilestones.filter(
    m => m.status === 'failed' || m.status === 'blocked',
  ).length

  const estimatedScreeningHours = round1(screeningRounds * config.screeningHoursPerGridRound)
  const estimatedKriosHours = round1(kriosRounds * config.kriosHoursPerCollectionRound)
  const estimatedWetlabDays = upstreamRounds * config.wetlabDaysPerAttempt
  const estimatedTotalCostK = round1(
    estimatedScreeningHours * config.screeningCostPerHourK +
    estimatedKriosHours * config.kriosCostPerHourK +
    estimatedWetlabDays * config.wetlabCostPerDayK,
  )

  const sunk: ProjectSunkEffort = {
    screeningRounds,
    kriosRounds,
    upstreamRounds,
    failedGridRounds,
    failedCollectionRounds,
    failedUpstreamRounds,
    estimatedScreeningHours,
    estimatedKriosHours,
    estimatedWetlabDays,
    estimatedTotalCostK,
  }

  // 2) 提取最高分辨率、最新筛网结论、失败标签、停滞/逾期天数
  const resValues: number[] = []
  for (const m of input.milestones) {
    if (typeof m.resolutionA === 'number' && Number.isFinite(m.resolutionA) && m.resolutionA > 0) {
      resValues.push(m.resolutionA)
    }
  }
  for (const o of outcomes) {
    if (typeof o.bestResolutionA === 'number' && Number.isFinite(o.bestResolutionA) && o.bestResolutionA > 0) {
      resValues.push(o.bestResolutionA)
    }
  }
  const bestResolutionA = resValues.length > 0 ? round1(Math.min(...resValues)) : null

  const latestGridVerdict =
    [...outcomes].reverse().find(o => o.gridVerdict)?.gridVerdict ?? null

  const tagSet = new Set<string>()
  for (const m of input.milestones) {
    for (const t of m.failureTags ?? []) tagSet.add(t)
  }
  for (const o of outcomes) {
    for (const t of o.failureTags ?? []) tagSet.add(t)
  }
  const failureTags = [...tagSet]

  // 停滞天数：取项目自身与最新里程碑中更近的更新时间
  let latestUpdateIso = input.updatedAt ?? null
  let latestUpdateMs = latestUpdateIso ? Date.parse(latestUpdateIso) : NaN
  for (const m of input.milestones) {
    if (m.updatedAt) {
      const ts = Date.parse(m.updatedAt)
      if (Number.isFinite(ts) && (!Number.isFinite(latestUpdateMs) || ts > latestUpdateMs)) {
        latestUpdateMs = ts
        latestUpdateIso = m.updatedAt
      }
    }
  }
  const stalledDays = diffDaysFromNow(latestUpdateIso, nowMs)
  const overdueDays = computeOverdueDays(input.dueDate, nowMs)

  // 3) 计算剩余交付成功概率（Bayesian 先验融合 + 实测信号修正）
  const familySampleCount = input.familySampleCount ?? 0
  const hasEval = typeof input.evalScore === 'number' && Number.isFinite(input.evalScore)
  const hasReliableFamilyPrior =
    typeof input.familyHistoricalWinRatePct === 'number' &&
    Number.isFinite(input.familyHistoricalWinRatePct) &&
    familySampleCount >= 3

  const stageBase = STAGE_BASE_PROBABILITY[input.stage] ?? 50
  let weightedSum = 0
  let totalWeight = 0
  if (hasEval) {
    weightedSum += clamp(input.evalScore as number, 0, 100) * 0.45
    totalWeight += 0.45
  }
  if (hasReliableFamilyPrior) {
    weightedSum += clamp(input.familyHistoricalWinRatePct as number, 0, 100) * 0.35
    totalWeight += 0.35
  }
  weightedSum += stageBase * 0.2
  totalWeight += 0.2

  let prob = totalWeight > 0 ? weightedSum / totalWeight : stageBase

  // 失败与停滞惩罚
  prob -= failedGridRounds * 12
  prob -= failedCollectionRounds * 18
  prob -= failedUpstreamRounds * 6

  const severeGridIssues = new Set(['severe_orientation', 'no_particles', 'ice_issue', 'aggregated'])
  if (latestGridVerdict && severeGridIssues.has(latestGridVerdict)) {
    prob -= 10
  }
  if (stalledDays >= config.staleDaysThreshold) {
    prob -= stalledDays >= 45 ? 12 : 8
  }
  const constructCount = input.constructCount ?? 0
  const droppedConstructCount = input.droppedConstructCount ?? 0
  const activeConstructCount = input.activeConstructCount ?? Math.max(0, constructCount - droppedConstructCount)
  if (constructCount >= 3 && droppedConstructCount / constructCount >= 0.6 && activeConstructCount === 0) {
    prob -= 10
  }

  // 正向实测突破加分
  if (bestResolutionA !== null) {
    if (bestResolutionA <= 3.5) prob += 22
    else if (bestResolutionA <= 4.5) prob += 12
  }
  if (latestGridVerdict === 'ready_for_krios') {
    prob += 15
  }
  // 若有失败后又出现成功里程碑（救火奏效），给予适度回弹
  const hasFailed = failedGridRounds + failedCollectionRounds + failedUpstreamRounds > 0
  const latestMilestone = input.milestones[input.milestones.length - 1]
  if (hasFailed && latestMilestone?.status === 'succeeded') {
    prob += 8
  }

  const successProbabilityPct = Math.round(clamp(prob, 5, 96))

  // 4) 计算剩余机时需求与 ROI Score（0..100）
  const remaining = estimateRemainingNeeds(input.stage, bestResolutionA, config)
  const remainingScreeningHours = round1(remaining.screeningHours)
  const remainingKriosHours = round1(remaining.kriosHours)
  const remainingCostK = round1(
    remainingScreeningHours * config.screeningCostPerHourK +
    remainingKriosHours * config.kriosCostPerHourK +
    remaining.wetlabDays * config.wetlabCostPerDayK,
  )

  const priorityMultiplier = priority === 'high' ? 1.2 : priority === 'low' ? 0.85 : 1.0
  // 等效 Krios 小时（4h 筛网 ≈ 1h Krios 成本占比）+ 基础平滑项，避免除零
  const remainingKriosEq = remainingKriosHours + remainingScreeningHours * 0.25 + 6
  const rawEvPerHour = (successProbabilityPct * priorityMultiplier) / remainingKriosEq
  // 基准：75% 概率、normal、剩余 24h Krios -> 75 / 30 = 2.5 -> 映射到 ~75 分
  const roiScore = Math.round(clamp(rawEvPerHour * 30, 1, 99))

  // 5) 判定 Kill-Switch 档位与触发依据
  const triggerReasons: string[] = []
  if (failedCollectionRounds > 0) {
    triggerReasons.push(`300kV 数据收集已失败/受阻 ${failedCollectionRounds} 轮`)
  }
  if (failedGridRounds > 0) {
    triggerReasons.push(`制样/筛网已失败/受阻 ${failedGridRounds} 轮`)
  }
  if (failedUpstreamRounds >= 2) {
    triggerReasons.push(`上游表达/纯化已连续受阻 ${failedUpstreamRounds} 轮`)
  }
  if (sunk.estimatedKriosHours > 0 || sunk.estimatedScreeningHours > 0) {
    triggerReasons.push(
      `累计沉没机时约 Krios ${sunk.estimatedKriosHours}h + 筛网 ${sunk.estimatedScreeningHours}h（总成本约 ${sunk.estimatedTotalCostK} 千元）`,
    )
  }
  if (latestGridVerdict && severeGridIssues.has(latestGridVerdict)) {
    triggerReasons.push(`最新筛网质控警示：${latestGridVerdict}`)
  }
  if (stalledDays >= config.staleDaysThreshold) {
    triggerReasons.push(`已停滞 ${stalledDays} 天未推进`)
  }
  if (overdueDays > 0) {
    triggerReasons.push(`已逾期 ${overdueDays} 天`)
  }
  if (hasReliableFamilyPrior) {
    triggerReasons.push(
      `中心同家族（${FAMILY_LABELS[input.family]}）历史实测胜率 ${Math.round(input.familyHistoricalWinRatePct as number)}%（n=${familySampleCount}）`,
    )
  }
  if (bestResolutionA !== null && bestResolutionA <= 4.5) {
    triggerReasons.push(`已拿到 ${bestResolutionA} Å 实测分辨率突破`)
  }
  if (latestGridVerdict === 'ready_for_krios') {
    triggerReasons.push('200kV 筛网已达 Krios 上机标准 (ready_for_krios)')
  }

  let verdict: KillSwitchVerdict = 'monitor'
  const hasHighResProgress = bestResolutionA !== null && bestResolutionA <= 4.5

  if (
    (!hasHighResProgress && failedCollectionRounds >= 2) ||
    (!hasHighResProgress &&
      successProbabilityPct <= 25 &&
      (failedGridRounds + failedCollectionRounds >= 2 ||
        failedUpstreamRounds >= 3 ||
        sunk.estimatedKriosHours >= 48)) ||
    (!hasHighResProgress && successProbabilityPct <= 20 && stalledDays >= 30)
  ) {
    verdict = 'kill_switch'
  } else if (
    !hasHighResProgress &&
    (failedGridRounds >= 2 ||
      (latestGridVerdict !== null && severeGridIssues.has(latestGridVerdict)) ||
      ((input.stage === 'cryoem_grid' || input.stage === 'data_collection') &&
        (failedGridRounds + failedCollectionRounds >= 1 || successProbabilityPct < 45)))
  ) {
    verdict = 'pivot_before_beamtime'
  } else if (
    (successProbabilityPct >= 62 &&
      (input.stage === 'cryoem_grid' ||
        input.stage === 'data_collection' ||
        input.stage === 'structure_solved' ||
        latestGridVerdict === 'ready_for_krios' ||
        hasHighResProgress)) ||
    roiScore >= 70
  ) {
    verdict = 'greenlight_beamtime'
  }

  if (triggerReasons.length === 0) {
    triggerReasons.push(`当前处于「${STAGE_MAP[input.stage]?.label ?? input.stage}」阶段，暂无异常风险信号`)
  }

  const businessType: ProjectBusinessType = input.businessType ?? 'commercial'
  const recommendedAction = buildRecommendedAction(
    verdict,
    failureTags,
    bestResolutionA,
    input.stage,
    businessType,
  )

  return {
    projectId: input.projectId,
    projectCode: input.projectCode,
    projectName: input.projectName,
    stage: input.stage,
    stageLabel: STAGE_MAP[input.stage]?.label ?? input.stage,
    priority,
    businessType,
    family: input.family,
    familyLabel: FAMILY_LABELS[input.family] ?? input.family,
    evalScore: hasEval ? round1(input.evalScore as number) : null,
    familyHistoricalWinRatePct: hasReliableFamilyPrior
      ? round1(input.familyHistoricalWinRatePct as number)
      : null,
    familySampleCount,
    bestResolutionA,
    latestGridVerdict,
    failureTags,
    stalledDays,
    overdueDays,
    sunk,
    remainingScreeningHours,
    remainingKriosHours,
    remainingCostK,
    successProbabilityPct,
    roiScore,
    verdict,
    verdictLabel: VERDICT_LABELS[verdict],
    triggerReasons,
    recommendedAction,
  }
}

export function buildMicroscopeRoiReport(
  inputs: MicroscopeRoiProjectInput[],
  opts?: {
    config?: Partial<MicroscopeRoiConfig>
    excludedCompletedCount?: number
    nowMs?: number
  },
): MicroscopeRoiReport {
  const config: MicroscopeRoiConfig = {
    ...DEFAULT_MICROSCOPE_ROI_CONFIG,
    ...(opts?.config ?? {}),
  }
  const nowMs = opts?.nowMs ?? Date.now()

  const items = inputs
    .map(input => evaluateProjectMicroscopeRoi(input, config, nowMs))
    .sort((a, b) => {
      const rankDiff = VERDICT_SORT_RANK[a.verdict] - VERDICT_SORT_RANK[b.verdict]
      if (rankDiff !== 0) return rankDiff
      if (a.verdict === 'greenlight_beamtime') {
        return b.roiScore - a.roiScore
      }
      // 止损/改生化按沉没成本降序，优先处理最耗资源的项目
      return b.sunk.estimatedTotalCostK - a.sunk.estimatedTotalCostK || a.successProbabilityPct - b.successProbabilityPct
    })

  let killSwitchCount = 0
  let pivotCount = 0
  let greenlightCount = 0
  let monitorCount = 0
  let totalSunkKriosHours = 0
  let totalSunkScreeningHours = 0
  let totalSunkCostK = 0
  let recoverableKriosHours = 0
  let recoverableCostK = 0

  for (const item of items) {
    if (item.verdict === 'kill_switch') killSwitchCount++
    else if (item.verdict === 'pivot_before_beamtime') pivotCount++
    else if (item.verdict === 'greenlight_beamtime') greenlightCount++
    else monitorCount++

    totalSunkKriosHours += item.sunk.estimatedKriosHours
    totalSunkScreeningHours += item.sunk.estimatedScreeningHours
    totalSunkCostK += item.sunk.estimatedTotalCostK

    if (item.verdict === 'kill_switch' || item.verdict === 'pivot_before_beamtime') {
      recoverableKriosHours += item.remainingKriosHours
      recoverableCostK += item.remainingKriosHours * config.kriosCostPerHourK
    }
  }

  totalSunkKriosHours = round1(totalSunkKriosHours)
  totalSunkScreeningHours = round1(totalSunkScreeningHours)
  totalSunkCostK = round1(totalSunkCostK)
  recoverableKriosHours = round1(recoverableKriosHours)
  recoverableCostK = round1(recoverableCostK)

  const insights: string[] = []
  if (items.length === 0) {
    insights.push('当前暂无在研活跃项目需要评估电镜机时分配。')
  } else {
    if (killSwitchCount > 0) {
      const topKill = items.filter(i => i.verdict === 'kill_switch').slice(0, 2).map(i => i.projectCode).join('、')
      insights.push(
        `有 ${killSwitchCount} 个项目触发止损红线（${topKill}），建议立即召开 Go/No-Go 评审，冻结后续 300kV Krios 排机。`,
      )
    }
    if (pivotCount > 0) {
      insights.push(
        `有 ${pivotCount} 个项目处于「暂停上机·先改生化」区间，拦截低效上机预计可挽回约 ${recoverableKriosHours}h Krios 机时（折合约 ${recoverableCostK} 千元）。`,
      )
    }
    if (greenlightCount > 0) {
      const topGreen = items
        .filter(i => i.verdict === 'greenlight_beamtime')
        .sort((a, b) => b.roiScore - a.roiScore)
        .slice(0, 2)
        .map(i => `${i.projectCode}（ROI ${i.roiScore}）`)
        .join('、')
      insights.push(`建议将释放出的 300kV 机时优先倾斜给高 ROI 队列：${topGreen}。`)
    }
    if (killSwitchCount === 0 && pivotCount === 0) {
      insights.push('当前在研队列未检测到高危沉没机时陷阱，整体电镜资源利用处于健康状态。')
    }
  }

  return {
    generatedAt: new Date(nowMs).toISOString(),
    config,
    excludedCompletedCount: opts?.excludedCompletedCount ?? 0,
    summary: {
      activeAnalyzedCount: items.length,
      killSwitchCount,
      pivotCount,
      greenlightCount,
      monitorCount,
      totalSunkKriosHours,
      totalSunkScreeningHours,
      totalSunkCostK,
      recoverableKriosHours,
      recoverableCostK,
    },
    items,
    insights,
  }
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const s = value == null ? '' : String(value)
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`
  }
  return s
}

/** 导出 UTF-8 BOM CSV（严禁包含客户机构、联系人或口令等敏感字段） */
export function microscopeRoiToCsv(report: MicroscopeRoiReport): string {
  const headers = [
    '项目编号',
    '业务类型',
    '蛋白家族',
    '当前阶段',
    '优先级',
    '决策建议',
    '预期成功率(%)',
    '机时ROI评分',
    '沉没筛网(h)',
    '沉没Krios(h)',
    '沉没总成本(千元)',
    '预计剩余Krios(h)',
    '最佳分辨率(A)',
    '停滞天数',
    '核心依据',
    '执行建议',
  ]
  const rows = report.items.map(item =>
    [
      item.projectCode,
      item.businessType === 'self_developed' ? '内部自研' : '商业合作',
      item.familyLabel,
      item.stageLabel,
      item.priority,
      item.verdictLabel,
      item.successProbabilityPct,
      item.roiScore,
      item.sunk.estimatedScreeningHours,
      item.sunk.estimatedKriosHours,
      item.sunk.estimatedTotalCostK,
      item.remainingKriosHours,
      item.bestResolutionA ?? '',
      item.stalledDays,
      item.triggerReasons.join('；'),
      item.recommendedAction,
    ]
      .map(escapeCsvCell)
      .join(','),
  )
  return `\uFEFF${headers.map(escapeCsvCell).join(',')}\r\n${rows.join('\r\n')}\r\n`
}
