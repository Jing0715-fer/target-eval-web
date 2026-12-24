/**
 * L2：湿实验周报 / 微信实验记录 → TargetOutcome v1.0 一键结构化解析器。
 *
 * 采用「确定性正则基线 + LLM generateStructured 增强 + 自动降级」双通道设计：
 * - 无 API Key 或网络超时时自动无缝降级到本地规则解析，绝不阻塞实验员填表；
 * - 所有输出均严格满足 TargetOutcome v1.0 契约字段与数值范围。
 */
import { z } from 'zod'
import { generateStructured, type AgentLlmFn } from '@/lib/agent/runtime'
import {
  buildOutcomeDraftFromReportSignals,
  type FailureTaxonomyKey,
  type GridScreeningVerdict,
  type OutcomeStage,
  type OutcomeVerdict,
} from '@/lib/genius/outcome-draft'
import type { MilestoneParams } from '@/lib/projects/constants'
import {
  FAILURE_TAXONOMY_VALUES,
  GRID_SCREENING_VERDICTS,
  OLIGOMER_STATES,
  OUTCOME_STAGES,
  OUTCOME_VERDICTS,
  TARGET_OUTCOME_SCHEMA_VERSION,
} from '@/lib/projects/target-outcome-schema'

export type OligomerState = (typeof OLIGOMER_STATES)[number]

export interface WetlabNoteDraftPayload {
  schemaVersion: typeof TARGET_OUTCOME_SCHEMA_VERSION
  externalRunId?: string
  targetId?: string
  constructName?: string
  stage: OutcomeStage
  verdict: OutcomeVerdict
  expressionHost?: string
  detergent?: string
  buffer?: string
  yieldMgPerL?: number
  purityPct?: number
  oligomerState?: OligomerState
  gridType?: string
  gridScreeningVerdict?: GridScreeningVerdict
  finalResolutionA?: number
  particleCount?: number
  failureTaxonomy: FailureTaxonomyKey[]
  rescueActionTaken?: string
  notes?: string
  recordedAt?: string
  operator?: string
}

export interface WetlabNoteParseContext {
  projectStage?: string
  targetIds?: string[]
  constructs?: Array<{ name: string; host?: string | null }>
  owner?: string | null
}

export interface WetlabNoteParseResult {
  draft: WetlabNoteDraftPayload
  parserMode: 'llm' | 'deterministic'
  matchedSignals: string[]
}

const DETERGENT_RE = /\b(DDM|LMNG|GDN|CHS|CHAPS|digitonin|OG|DM|C12E8|Tween-?20|Triton|amphipol|nanodisc|MSP\d\w*)\b/i
const HOST_RE = /\b(HEK293[FT]?|Expi293F?|Sf9|Sf21|High\s?Five|Hi5|E\.?\s?coli|BL21(?:\(DE3\))?|Pichia|CHO)\b/i
const GRID_RE = /(超薄碳膜|Quantifoil(?:\s+Au)?(?:\s+R?\d\.\d\/\d\.\d)?|UltrAuFoil(?:\s+R?\d\.\d\/\d\.\d)?|Lacey|C-flat|Au\s*R?\d\.\d\/\d\.\d|R1\.2\/1\.3|R2\/1|R2\/2|Graphene|GO)/i
const RES_RE = /(\d+(?:\.\d{1,2})?)\s*(?:Å|A\b|埃)/i
const YIELD_RE = /(\d+(?:\.\d{1,2})?)\s*mg\/L\b/i
const PURITY_RE = /(?:纯度|purity)[^0-9]{0,8}(\d+(?:\.\d{1,2})?)\s*%|(\d+(?:\.\d{1,2})?)\s*%\s*(?:纯度|purity)/i
const BUFFER_RE = /(\d+\s*mM\s*(?:HEPES|Tris|PBS|MES|MOPS|NaPi|Phosphate)[^;。\n]{0,65})/i

function parseParticleCount(text: string): number | undefined {
  const wan = text.match(/(\d+(?:\.\d{1,2})?)\s*万\s*(?:个|枚)?(?:有效)?(?:颗粒|粒子|particles?)/i)
  if (wan) {
    const n = Math.round(Number(wan[1]) * 10_000)
    if (Number.isFinite(n) && n > 0 && n <= 500_000_000) return n
  }
  const kMatch = text.match(/(\d+(?:\.\d{1,2})?)\s*k\s*(?:effective\s*)?(?:particles?|颗粒|粒子)/i)
  if (kMatch) {
    const n = Math.round(Number(kMatch[1]) * 1_000)
    if (Number.isFinite(n) && n > 0 && n <= 500_000_000) return n
  }
  const exact = text.match(/(\d{1,3}(?:,\d{3})+|\d{4,9})\s*(?:个|枚)?(?:有效)?(?:颗粒|粒子|particles?)/i)
  if (exact) {
    const n = Number(exact[1].replace(/,/g, ''))
    if (Number.isFinite(n) && n > 0 && n <= 500_000_000) return n
  }
  return undefined
}

function inferOligomerState(text: string): OligomerState | undefined {
  if (/多态不均一|heterogeneous/i.test(text)) return 'heterogeneous'
  if (/严重聚集|聚集体|aggregate/i.test(text)) return 'aggregate'
  if (/四聚体|tetramer/i.test(text)) return 'tetramer'
  if (/三聚体|trimer/i.test(text)) return 'trimer'
  if (/二聚体|dimer/i.test(text)) return 'dimer'
  if (/单体|monomer/i.test(text)) return 'monomer'
  if (/多亚基复合物|复合物|complex/i.test(text)) return 'complex'
  return undefined
}

function extractRescueAction(text: string): string | undefined {
  const m = text.match(/(?:建议|下一步|优化措施|救援措施|后续计划|拟改为|已改为)[：:\s]*([^\n。；;]{4,180})/)
  return m?.[1]?.trim() || undefined
}

function matchMentionedItem(text: string, candidates: string[] | undefined): string | undefined {
  if (!candidates || candidates.length === 0) return undefined
  const lower = text.toLowerCase()
  for (const c of candidates) {
    const trimmed = c.trim()
    if (trimmed.length >= 2 && lower.includes(trimmed.toLowerCase())) {
      return trimmed
    }
  }
  return undefined
}

/** 纯确定性本地规则解析（毫秒级、零 LLM 依赖） */
export function parseWetlabNoteDeterministic(
  rawText: string,
  context: WetlabNoteParseContext = {},
): WetlabNoteParseResult {
  const text = rawText.trim()
  const params: MilestoneParams = {}

  const det = text.match(DETERGENT_RE)?.[0]
  if (det) params.detergent = det
  const host = text.match(HOST_RE)?.[0]
  if (host) params.host = host
  const grid = text.match(GRID_RE)?.[0]
  if (grid) params.gridType = grid
  const buf = text.match(BUFFER_RE)?.[1]
  if (buf) params.buffer = buf.trim()

  const resMatch = text.match(RES_RE)
  if (resMatch && Number(resMatch[1]) >= 0.8 && Number(resMatch[1]) <= 25) {
    params.resolutionA = resMatch[1]
  }
  const yieldMatch = text.match(YIELD_RE)
  if (yieldMatch) params.yieldMgPerL = `${yieldMatch[1]} mg/L`

  const purityMatch = text.match(PURITY_RE)
  if (purityMatch) {
    const pVal = purityMatch[1] || purityMatch[2]
    if (pVal) params.purityPct = `${pVal}%`
  }

  const matchedTarget = matchMentionedItem(text, context.targetIds) ?? context.targetIds?.[0]
  const constructNames = (context.constructs ?? []).map(c => c.name)
  const matchedConstruct = matchMentionedItem(text, constructNames) ?? context.constructs?.[0]?.name
  const defaultHost = context.constructs?.find(c => c.name === matchedConstruct)?.host ?? context.constructs?.[0]?.host ?? undefined

  const base = buildOutcomeDraftFromReportSignals({
    externalRunId: 'note-draft',
    sourceTitle: '湿实验记录',
    projectStage: context.projectStage,
    params,
    notes: text,
    targetId: matchedTarget,
    defaultConstructName: matchedConstruct,
    defaultHost,
    operator: context.owner,
    recordedAt: new Date().toISOString().slice(0, 10),
  })

  const particleCount = parseParticleCount(text)
  const oligomerState = inferOligomerState(text)
  const rescueActionTaken = extractRescueAction(text)

  const matchedSignals = [...(base?.matchedSignals ?? [])]
  if (particleCount !== undefined) matchedSignals.push(`有效粒子 ${particleCount.toLocaleString('en-US')}`)
  if (oligomerState) matchedSignals.push(`寡聚态 ${oligomerState}`)
  if (rescueActionTaken) matchedSignals.push('提取优化/救援措施')

  const draft: WetlabNoteDraftPayload = {
    schemaVersion: TARGET_OUTCOME_SCHEMA_VERSION,
    ...(matchedTarget ? { targetId: matchedTarget.trim().toUpperCase() } : {}),
    ...(matchedConstruct ? { constructName: matchedConstruct } : {}),
    stage: base?.payload.stage ?? 'cryo_screen',
    verdict: base?.payload.verdict ?? 'partial',
    ...(base?.payload.expressionHost ? { expressionHost: base.payload.expressionHost } : {}),
    ...(base?.payload.detergent ? { detergent: base.payload.detergent } : {}),
    ...(base?.payload.buffer ? { buffer: base.payload.buffer } : {}),
    ...(base?.payload.yieldMgPerL !== undefined ? { yieldMgPerL: base.payload.yieldMgPerL } : {}),
    ...(base?.payload.purityPct !== undefined ? { purityPct: base.payload.purityPct } : {}),
    ...(oligomerState ? { oligomerState } : {}),
    ...(base?.payload.gridType ? { gridType: base.payload.gridType } : {}),
    ...(base?.payload.gridScreeningVerdict ? { gridScreeningVerdict: base.payload.gridScreeningVerdict } : {}),
    ...(base?.payload.finalResolutionA !== undefined ? { finalResolutionA: base.payload.finalResolutionA } : {}),
    ...(particleCount !== undefined ? { particleCount } : {}),
    failureTaxonomy: base?.payload.failureTaxonomy ?? [],
    ...(rescueActionTaken ? { rescueActionTaken } : {}),
    notes: text.slice(0, 1800),
    recordedAt: new Date().toISOString().slice(0, 10),
    ...(context.owner ? { operator: context.owner } : {}),
  }

  return {
    draft,
    parserMode: 'deterministic',
    matchedSignals: matchedSignals.slice(0, 8),
  }
}

const LlmWetlabExtractionSchema = z.object({
  stage: z.enum(OUTCOME_STAGES),
  verdict: z.enum(OUTCOME_VERDICTS),
  targetId: z.string().max(40).optional().nullable(),
  constructName: z.string().max(120).optional().nullable(),
  expressionHost: z.string().max(80).optional().nullable(),
  detergent: z.string().max(120).optional().nullable(),
  buffer: z.string().max(240).optional().nullable(),
  yieldMgPerL: z.number().min(0).max(5000).optional().nullable(),
  purityPct: z.number().min(0).max(100).optional().nullable(),
  oligomerState: z.enum(OLIGOMER_STATES).optional().nullable(),
  gridType: z.string().max(120).optional().nullable(),
  gridScreeningVerdict: z.enum(GRID_SCREENING_VERDICTS).optional().nullable(),
  finalResolutionA: z.number().min(0.8).max(25).optional().nullable(),
  particleCount: z.number().int().min(0).max(500_000_000).optional().nullable(),
  failureTaxonomy: z.array(z.enum(FAILURE_TAXONOMY_VALUES)).max(6).optional().default([]),
  rescueActionTaken: z.string().max(600).optional().nullable(),
  notes: z.string().max(1800).optional().nullable(),
})

function cleanStr(v: string | null | undefined, max: number): string | undefined {
  if (!v) return undefined
  const t = v.trim()
  return t ? t.slice(0, max) : undefined
}

/** 混合解析：优先调用 LLM generateStructured 精确抽取，失败或超时自动降级到本地规则 */
export async function parseWetlabNoteToOutcomeDraft(
  rawText: string,
  context: WetlabNoteParseContext = {},
  opts?: { llmFn?: AgentLlmFn; signal?: AbortSignal },
): Promise<WetlabNoteParseResult> {
  const baseline = parseWetlabNoteDeterministic(rawText, context)

  const systemPrompt = [
    '你是结构生物学与冷冻电镜（Cryo-EM）实验记录结构化抽取器。',
    '请从用户粘贴的实验周报、微信记录或纯化/制样日志中提取 TargetOutcome v1.0 字段，并仅输出符合 Schema 的 JSON。',
    '规则：',
    '1. 严格忠实原文，未提及的字段置为 null 或省略，禁止杜撰数值；',
    '2. 注意区分产率 yieldMgPerL（单位 mg/L）与样品浓度（mg/mL），切勿把 mg/mL 填入 yieldMgPerL；',
    '3. 若存在失败/受阻/聚集/优势取向/冰层过厚/降解等问题，务必在 failureTaxonomy 中标注并给出准确的 verdict（blocked/failed/partial）；',
    '4. notes 用 1-3 句简明总结关键实测结果，rescueActionTaken 提炼原文提到的下一步优化或救援措施。',
  ].join('\n')

  const userPrompt = [
    context.targetIds?.length ? `项目关联靶点：${context.targetIds.join(', ')}` : '',
    context.constructs?.length ? `项目已知构建体：${context.constructs.map(c => c.name).slice(0, 8).join(', ')}` : '',
    context.projectStage ? `当前项目阶段：${context.projectStage}` : '',
    '待解析实验记录原文：',
    rawText.trim().slice(0, 6000),
  ]
    .filter(Boolean)
    .join('\n')

  try {
    const res = await generateStructured({
      schema: LlmWetlabExtractionSchema,
      system: systemPrompt,
      user: userPrompt,
      temperature: 0.1,
      maxTokens: 900,
      maxRepairs: 1,
      llmFn: opts?.llmFn,
      signal: opts?.signal ?? AbortSignal.timeout(15_000),
    })

    if (!res.ok || !res.data) {
      return baseline
    }

    const d = res.data
    const mergedFailures = [...new Set([...(d.failureTaxonomy ?? []), ...baseline.draft.failureTaxonomy])].slice(0, 6)
    const draft: WetlabNoteDraftPayload = {
      schemaVersion: TARGET_OUTCOME_SCHEMA_VERSION,
      stage: d.stage,
      verdict: d.verdict,
      ...(cleanStr(d.targetId, 40) || baseline.draft.targetId
        ? { targetId: (cleanStr(d.targetId, 40) || baseline.draft.targetId)!.toUpperCase() }
        : {}),
      ...(cleanStr(d.constructName, 120) || baseline.draft.constructName
        ? { constructName: cleanStr(d.constructName, 120) || baseline.draft.constructName }
        : {}),
      ...(cleanStr(d.expressionHost, 80) || baseline.draft.expressionHost
        ? { expressionHost: cleanStr(d.expressionHost, 80) || baseline.draft.expressionHost }
        : {}),
      ...(cleanStr(d.detergent, 120) || baseline.draft.detergent
        ? { detergent: cleanStr(d.detergent, 120) || baseline.draft.detergent }
        : {}),
      ...(cleanStr(d.buffer, 240) || baseline.draft.buffer
        ? { buffer: cleanStr(d.buffer, 240) || baseline.draft.buffer }
        : {}),
      ...(typeof d.yieldMgPerL === 'number'
        ? { yieldMgPerL: d.yieldMgPerL }
        : baseline.draft.yieldMgPerL !== undefined
          ? { yieldMgPerL: baseline.draft.yieldMgPerL }
          : {}),
      ...(typeof d.purityPct === 'number'
        ? { purityPct: d.purityPct }
        : baseline.draft.purityPct !== undefined
          ? { purityPct: baseline.draft.purityPct }
          : {}),
      ...(d.oligomerState || baseline.draft.oligomerState
        ? { oligomerState: d.oligomerState ?? baseline.draft.oligomerState }
        : {}),
      ...(cleanStr(d.gridType, 120) || baseline.draft.gridType
        ? { gridType: cleanStr(d.gridType, 120) || baseline.draft.gridType }
        : {}),
      ...(d.gridScreeningVerdict || baseline.draft.gridScreeningVerdict
        ? { gridScreeningVerdict: d.gridScreeningVerdict ?? baseline.draft.gridScreeningVerdict }
        : {}),
      ...(typeof d.finalResolutionA === 'number'
        ? { finalResolutionA: d.finalResolutionA }
        : baseline.draft.finalResolutionA !== undefined
          ? { finalResolutionA: baseline.draft.finalResolutionA }
          : {}),
      ...(typeof d.particleCount === 'number'
        ? { particleCount: d.particleCount }
        : baseline.draft.particleCount !== undefined
          ? { particleCount: baseline.draft.particleCount }
          : {}),
      failureTaxonomy: mergedFailures,
      ...(cleanStr(d.rescueActionTaken, 600) || baseline.draft.rescueActionTaken
        ? { rescueActionTaken: cleanStr(d.rescueActionTaken, 600) || baseline.draft.rescueActionTaken }
        : {}),
      notes: cleanStr(d.notes, 1800) || baseline.draft.notes,
      recordedAt: baseline.draft.recordedAt,
      ...(baseline.draft.operator ? { operator: baseline.draft.operator } : {}),
    }

    const signals: string[] = []
    if (draft.finalResolutionA !== undefined) signals.push(`分辨率 ${draft.finalResolutionA} Å`)
    if (draft.expressionHost) signals.push(`宿主 ${draft.expressionHost}`)
    if (draft.detergent) signals.push(`去垢剂 ${draft.detergent}`)
    if (draft.gridType) signals.push(`载网 ${draft.gridType}`)
    if (draft.purityPct !== undefined) signals.push(`纯度 ${draft.purityPct}%`)
    if (draft.yieldMgPerL !== undefined) signals.push(`产率 ${draft.yieldMgPerL} mg/L`)
    if (draft.particleCount !== undefined) signals.push(`有效粒子 ${draft.particleCount.toLocaleString('en-US')}`)
    if (draft.failureTaxonomy.length > 0) signals.push(`${draft.failureTaxonomy.length} 项异常分类`)
    if (draft.rescueActionTaken) signals.push('含救援/优化措施')

    return {
      draft,
      parserMode: 'llm',
      matchedSignals: signals.slice(0, 8),
    }
  } catch {
    return baseline
  }
}
