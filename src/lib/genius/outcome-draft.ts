/**
 * Genius LIMS 交付报告 → TargetOutcome v1.0 自动草稿提取器（L1，零 Node/DB 依赖）。
 *
 * 将 Genius LIMS 同步解析沉淀的报告参数（`[Genius 报告解析]` 里程碑或 `ParsedGeniusReportDetails`）
 * 确定性地映射为带置信度与命中依据的 `TargetOutcome` 候选草稿，供项目负责人在工作台一键确认入库，
 * 避免人工重填并同步捕获失败/受阻负样本。
 */
import type { MilestoneParams } from '@/lib/projects/constants'
import {
  TARGET_OUTCOME_SCHEMA_VERSION,
  type FAILURE_TAXONOMY_VALUES,
  type GRID_SCREENING_VERDICTS,
  type OUTCOME_STAGES,
  type OUTCOME_VERDICTS,
} from '@/lib/projects/target-outcome-schema'

export type OutcomeStage = (typeof OUTCOME_STAGES)[number]
export type OutcomeVerdict = (typeof OUTCOME_VERDICTS)[number]
export type FailureTaxonomyKey = (typeof FAILURE_TAXONOMY_VALUES)[number]
export type GridScreeningVerdict = (typeof GRID_SCREENING_VERDICTS)[number]
export type LimsOutcomeDraftConfidence = 'high' | 'medium' | 'low'

export interface LimsOutcomeDraftPayload {
  schemaVersion: typeof TARGET_OUTCOME_SCHEMA_VERSION
  externalRunId: string
  targetId?: string
  constructName?: string
  stage: OutcomeStage
  verdict: OutcomeVerdict
  expressionHost?: string
  detergent?: string
  buffer?: string
  yieldMgPerL?: number
  purityPct?: number
  gridType?: string
  gridScreeningVerdict?: GridScreeningVerdict
  finalResolutionA?: number
  failureTaxonomy: FailureTaxonomyKey[]
  notes?: string
  recordedAt?: string
  operator?: string
}

export interface LimsOutcomeDraft {
  externalRunId: string
  sourceMilestoneId?: string
  sourceTitle: string
  recordedAt?: string
  confidence: LimsOutcomeDraftConfidence
  matchedSignals: string[]
  payload: LimsOutcomeDraftPayload
}

export interface LimsMilestoneLike {
  id: string
  stage: string
  title: string
  status?: string
  owner?: string | null
  params?: MilestoneParams | null
  notes?: string | null
  recordedAt?: string | null
}

export interface LimsProjectLike {
  stage: string
  owner?: string | null
  targetIds: string[]
  constructs?: Array<{ name: string; host?: string | null }>
  milestones: LimsMilestoneLike[]
}

const FAILURE_RULES: Array<{ key: FailureTaxonomyKey; label: string; re: RegExp }> = [
  { key: 'no_expression', label: '无表达/极低表达', re: /无表达|未见表达|表达极低|几乎无表达|no\s+expression|very\s+low\s+expression/i },
  { key: 'insoluble', label: '包涵体/不可溶', re: /包涵体|不可溶|全部沉淀|严重沉淀|insoluble|inclusion\s+bod/i },
  { key: 'proteolysis', label: '蛋白降解/断裂', re: /降解|断裂|截断|proteolysis|degrad/i },
  { key: 'aggregation', label: '颗粒聚集', re: /聚集|聚沉|聚体严重|aggregat/i },
  { key: 'preferred_orientation', label: '优势取向', re: /优势取向|取向偏|preferred\s+orientation/i },
  { key: 'ice_thickness', label: '冰层异常', re: /冰层过厚|冰层过薄|冰厚不均|冰晶|thick\s+ice|thin\s+ice|crystalline\s+ice|ice\s+thickness/i },
  { key: 'flexibility', label: '构象柔性', re: /构象柔性|高度柔性|构象不均一|flexib|conformational\s+heterogen/i },
  { key: 'ligand_dissociation', label: '配体解离', re: /配体解离|配体脱落|ligand\s+dissociat/i },
]

function sanitizeExternalRunId(raw: string): string {
  const cleaned = raw.replace(/[^A-Za-z0-9._:-]+/g, '-').replace(/^-+|-+$/g, '')
  if (cleaned.length >= 2) return cleaned.slice(0, 80)
  return 'lims-draft'
}

function normalizeDateYmd(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined
  const m = raw.trim().match(/^(\d{4}-\d{2}-\d{2})/)
  return m ? m[1] : undefined
}

function parseResolutionA(raw: string | undefined): number | undefined {
  if (!raw) return undefined
  const m = raw.match(/(\d+(?:\.\d{1,2})?)/)
  if (!m) return undefined
  const n = Number(m[1])
  return Number.isFinite(n) && n >= 0.8 && n <= 25 ? n : undefined
}

/** 仅当明确为 mg/L 产率口径时解析为 yieldMgPerL，避免误将 mg/mL 样品浓度混作产率 */
function parseYieldMgPerL(raw: string | undefined): number | undefined {
  if (!raw) return undefined
  if (/mg\/ml|μm|um|mm/i.test(raw) && !/mg\/l\b/i.test(raw)) return undefined
  const m = raw.match(/(\d+(?:\.\d{1,2})?)\s*(?:mg\/l\b)?/i)
  if (!m) return undefined
  const n = Number(m[1])
  return Number.isFinite(n) && n >= 0 && n <= 5000 ? n : undefined
}

function parsePurityPct(raw: string | undefined): number | undefined {
  if (!raw) return undefined
  const m = raw.match(/(\d+(?:\.\d{1,2})?)/)
  if (!m) return undefined
  const n = Number(m[1])
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : undefined
}

function inferOutcomeStage(
  text: string,
  params: MilestoneParams,
  fallbackProjectStage?: string,
  finalResolutionA?: number,
): OutcomeStage {
  if (/原子模型|模型搭建|结构精修|model\s*build|refinement|pdb\s*沉积/i.test(text)) {
    return 'model_build'
  }
  if (finalResolutionA !== undefined || /数据收集|300\s*kv|krios|三维重构|3d\s*recon|data\s*collect/i.test(text)) {
    return 'data_collect'
  }
  if (params.gridType || /冷冻制样|冷冻筛|筛网|cryo|vitrif|blot/i.test(text)) {
    return 'cryo_screen'
  }
  if (/负染|neg[\s-]*stain|ns-em/i.test(text)) {
    return 'neg_stain'
  }
  if (params.detergent || params.purityPct || params.buffer || /纯化|sec|分子筛|亲和|purif/i.test(text)) {
    return 'purification'
  }
  if (params.host || /表达|转染|诱导|expression/i.test(text)) {
    return 'expression'
  }

  switch (fallbackProjectStage) {
    case 'expression':
      return 'expression'
    case 'purification':
      return 'purification'
    case 'em_screening':
      return 'cryo_screen'
    case 'data_collection':
      return 'data_collect'
    case 'model_building':
    case 'delivered':
      return 'model_build'
    default:
      return 'cryo_screen'
  }
}

function inferGridScreeningVerdict(
  stage: OutcomeStage,
  text: string,
  failures: FailureTaxonomyKey[],
): GridScreeningVerdict | undefined {
  if (stage !== 'cryo_screen' && stage !== 'neg_stain') return undefined
  if (failures.includes('preferred_orientation')) return 'preferred_orientation'
  if (failures.includes('aggregation')) return 'aggregation'
  if (failures.includes('ice_thickness')) return 'ice_issue'
  if (/密度偏低|密度低|颗粒稀疏|low\s+density/i.test(text)) return 'low_density'
  if (/气液界面|变性|解离解体|denatur/i.test(text)) return 'denaturation'
  if (/颗粒均一|分散良好|颗粒清晰|筛样通过|适合收集|pass/i.test(text)) return 'pass'
  return undefined
}

function inferVerdict(
  text: string,
  failures: FailureTaxonomyKey[],
  finalResolutionA: number | undefined,
  gridVerdict: GridScreeningVerdict | undefined,
  milestoneStatus?: string,
): OutcomeVerdict {
  if (milestoneStatus === 'failed' || /实验失败|未见颗粒|终止|不达标|无法纯化|failed/i.test(text)) {
    return 'failed'
  }
  if (
    milestoneStatus === 'blocked' ||
    /受阻|阻塞|暂停|需重新优化|建议重筛|blocked/i.test(text) ||
    (failures.length >= 2 && finalResolutionA === undefined)
  ) {
    return 'blocked'
  }
  if (failures.length === 1 || /部分达标|待优化|进一步优化|仍需改善|partial/i.test(text)) {
    return 'partial'
  }
  if (
    (finalResolutionA !== undefined && finalResolutionA <= 6) ||
    gridVerdict === 'pass' ||
    /通过|达标|成功|均一|良好|获得.*结构|success/i.test(text)
  ) {
    return 'success'
  }
  return 'partial'
}

export function buildOutcomeDraftFromReportSignals(input: {
  externalRunId: string
  sourceMilestoneId?: string
  sourceTitle: string
  projectStage?: string
  milestoneStatus?: string
  params: MilestoneParams
  notes?: string | null
  sampleNames?: string[]
  targetId?: string
  defaultConstructName?: string
  defaultHost?: string
  operator?: string | null
  recordedAt?: string | null
}): LimsOutcomeDraft | null {
  const params = input.params ?? {}
  const cleanTitle = input.sourceTitle.replace(/^\[Genius\s*报告解析\]\s*/i, '').trim()
  const rawNotes = (input.notes ?? '').trim()
  const combinedText = [cleanTitle, rawNotes].filter(Boolean).join('\n')

  const finalResolutionA = parseResolutionA(params.resolutionA)
  const yieldMgPerL = parseYieldMgPerL(params.yieldMgPerL)
  const purityPct = parsePurityPct(params.purityPct)
  const expressionHost = params.host?.trim() || input.defaultHost?.trim() || undefined
  const detergent = params.detergent?.trim() || undefined
  const buffer = params.buffer?.trim() || undefined
  const gridType = params.gridType?.trim() || undefined
  const constructName =
    params.constructRange?.trim() ||
    input.sampleNames?.[0]?.trim() ||
    input.defaultConstructName?.trim() ||
    undefined

  const matchedFailures: FailureTaxonomyKey[] = []
  const matchedSignals: string[] = []

  if (finalResolutionA !== undefined) matchedSignals.push(`分辨率 ${finalResolutionA} Å`)
  if (expressionHost && params.host) matchedSignals.push(`宿主 ${expressionHost}`)
  if (detergent) matchedSignals.push(`去垢剂 ${detergent}`)
  if (buffer) matchedSignals.push(`缓冲液 ${buffer.slice(0, 28)}`)
  if (gridType) matchedSignals.push(`载网 ${gridType}`)
  if (yieldMgPerL !== undefined) matchedSignals.push(`产率 ${yieldMgPerL} mg/L`)
  if (purityPct !== undefined) matchedSignals.push(`纯度 ${purityPct}%`)

  for (const rule of FAILURE_RULES) {
    if (rule.re.test(combinedText)) {
      matchedFailures.push(rule.key)
      matchedSignals.push(`负样本信号：${rule.label}`)
    }
  }

  // 无任何有效结构化参数与负样本信号时，不生成噪音草稿
  if (matchedSignals.length === 0) return null

  const stage = inferOutcomeStage(combinedText, params, input.projectStage, finalResolutionA)
  const gridScreeningVerdict = inferGridScreeningVerdict(stage, combinedText, matchedFailures)
  if (gridScreeningVerdict === 'pass') {
    matchedSignals.push('筛样通过')
  }
  const verdict = inferVerdict(
    combinedText,
    matchedFailures,
    finalResolutionA,
    gridScreeningVerdict,
    input.milestoneStatus,
  )

  const confidence: LimsOutcomeDraftConfidence =
    matchedSignals.length >= 3 || finalResolutionA !== undefined
      ? 'high'
      : matchedSignals.length >= 2
        ? 'medium'
        : 'low'

  const externalRunId = sanitizeExternalRunId(input.externalRunId)
  const recordedAt = normalizeDateYmd(input.recordedAt)
  const summaryNote = [
    `[Genius LIMS 自动提取草稿] 来源报告：${cleanTitle}`,
    rawNotes ? rawNotes.slice(0, 1400) : '',
  ]
    .filter(Boolean)
    .join('\n')
    .slice(0, 1950)

  const payload: LimsOutcomeDraftPayload = {
    schemaVersion: TARGET_OUTCOME_SCHEMA_VERSION,
    externalRunId,
    ...(input.targetId ? { targetId: input.targetId.trim().toUpperCase() } : {}),
    ...(constructName ? { constructName: constructName.slice(0, 120) } : {}),
    stage,
    verdict,
    ...(expressionHost ? { expressionHost: expressionHost.slice(0, 80) } : {}),
    ...(detergent ? { detergent: detergent.slice(0, 120) } : {}),
    ...(buffer ? { buffer: buffer.slice(0, 240) } : {}),
    ...(yieldMgPerL !== undefined ? { yieldMgPerL } : {}),
    ...(purityPct !== undefined ? { purityPct } : {}),
    ...(gridType ? { gridType: gridType.slice(0, 120) } : {}),
    ...(gridScreeningVerdict ? { gridScreeningVerdict } : {}),
    ...(finalResolutionA !== undefined ? { finalResolutionA } : {}),
    failureTaxonomy: matchedFailures.slice(0, 6),
    notes: summaryNote,
    ...(recordedAt ? { recordedAt } : {}),
    ...(input.operator?.trim() ? { operator: input.operator.trim().slice(0, 60) } : {}),
  }

  return {
    externalRunId,
    sourceMilestoneId: input.sourceMilestoneId,
    sourceTitle: cleanTitle,
    recordedAt,
    confidence,
    matchedSignals: matchedSignals.slice(0, 6),
    payload,
  }
}

/**
 * 从已同步的 Genius 报告解析里程碑中提取「尚未确认入库」的 TargetOutcome 草稿列表。
 * 通过 `existingRunIds` 自动跳过已确认或已撤销的草稿，保证幂等无重复。
 */
export function extractLimsOutcomeDraftsFromMilestones(
  project: LimsProjectLike,
  existingRunIds: ReadonlySet<string>,
  maxDrafts = 8,
): LimsOutcomeDraft[] {
  const drafts: LimsOutcomeDraft[] = []
  const defaultTargetId = project.targetIds[0]
  const defaultConstruct = project.constructs?.[0]

  for (const ms of project.milestones) {
    if (drafts.length >= maxDrafts) break
    const isParsedReport = /^\[Genius\s*报告解析\]/i.test(ms.title)
    const isGeniusWithParams =
      /^\[Genius\]/i.test(ms.title) &&
      ms.params != null &&
      Object.values(ms.params).some(Boolean)

    if (!isParsedReport && !isGeniusWithParams) continue

    const runId = sanitizeExternalRunId(`lims-ms-${ms.id}`)
    if (existingRunIds.has(runId)) continue

    const draft = buildOutcomeDraftFromReportSignals({
      externalRunId: runId,
      sourceMilestoneId: ms.id,
      sourceTitle: ms.title,
      projectStage: ms.stage || project.stage,
      milestoneStatus: ms.status,
      params: ms.params ?? {},
      notes: ms.notes,
      targetId: defaultTargetId,
      defaultConstructName: defaultConstruct?.name,
      defaultHost: defaultConstruct?.host ?? undefined,
      operator: ms.owner || project.owner || 'Genius LIMS',
      recordedAt: ms.recordedAt,
    })

    if (draft) drafts.push(draft)
  }

  return drafts
}
