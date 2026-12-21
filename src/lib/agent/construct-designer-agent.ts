/**
 * P3-2：实验设计闭环 Agent（评估快照 → 构建体设计矩阵 + 表达纯化初筛方案）。
 *
 * 衔接 Target-Eval 评估结果与 `/projects` 湿实验构建体（ProjectConstruct）：
 * 1. 基于 `ReportContext`（UniProt 信号肽/跨膜/结构域/无序区、直接 PDB 链区间与宿主、同源模板）
 *    生成确定性生物学基线方案（同时作为 Agent 锚点与零失败降级兜底）；
 * 2. 通过 `AgentLoop` 联合调用内部 Genius 实测/复盘库、当前靶点 PDB/同源域钻取工具以及
 *    P3-1 外部补采工具（RCSB 实验详情 + Europe PMC Methods），产出经 Zod 与残基边界双校验的
 *    3–5 个可执行构建体（截短区间 / 融合标签 / 载体 / 宿主 / 纯化缓冲与去垢剂初筛矩阵）；
 * 3. 提供 `mapPlanToProjectConstructs` 直接映射为 `eval-to-constructs.ts` 兼容条目。
 */
import { z } from 'zod'
import type { ReportContext } from '@/lib/eval/report'
import type { ScoreReviewInput } from '@/lib/eval/score-llm'
import type { ProposedConstructItem } from '@/lib/projects/eval-to-constructs'
import { hostToPreset, normalizeHostLabel } from '@/lib/projects/eval-to-constructs'
import { AgentLoop, generateStructured } from './runtime'
import { createTargetEvidenceTools } from './tools/eval-tools'
import { createExternalEvidenceTools } from './tools/external-evidence-tools'
import { queryKbStructuresTool, searchInternalExperienceTool } from './tools/kb-tools'
import type { AgentEvent, AgentLlmFn, AgentTool, AgentTraceEntry } from './types'

export const ConstructProposalSchema = z.object({
  name: z.string().min(2).max(80),
  startAa: z.number().int().min(1),
  endAa: z.number().int().min(2),
  targetMethod: z.enum(['X-ray', 'Cryo-EM', 'NMR', 'General']),
  host: z.string().min(2).max(60),
  vector: z.string().min(2).max(60),
  tag: z.string().min(1).max(80),
  mutation: z.string().max(120).optional(),
  rationale: z.string().min(5).max(400),
  detergentOrBuffer: z.string().max(240).optional(),
  affinityStep: z.string().max(160).optional(),
  polishingStep: z.string().max(160).optional(),
  expectedKda: z.number().positive().max(2000).optional(),
})

export const ConstructDesignPlanSchema = z.object({
  strategySummary: z.string().min(10).max(600),
  preferredHost: z.string().min(2).max(60),
  backupHost: z.string().min(2).max(60),
  constructs: z.array(ConstructProposalSchema).min(1).max(6),
  screeningMatrix: z.object({
    expressionHosts: z.array(z.string()).min(1).max(4),
    detergentsOrBuffers: z.array(z.string()).min(1).max(6),
    qcCheckpoints: z.array(z.string()).min(1).max(5),
  }),
  keyRisks: z.array(z.string()).max(6).default([]),
  evidenceSourcesUsed: z.array(z.string()).max(10).default([]),
})

export type ConstructDesignPlan = z.infer<typeof ConstructDesignPlanSchema>
export type ConstructProposal = z.infer<typeof ConstructProposalSchema>

export interface ConstructDesignOptions {
  preferredMethod?: 'X-ray' | 'Cryo-EM' | 'NMR' | 'auto'
  constraints?: string
  enableExternalTools?: boolean
  signal?: AbortSignal
  llmFn?: AgentLlmFn
  tools?: AgentTool[]
  maxSteps?: number
  onEvent?: (ev: AgentEvent) => void
}

export interface ConstructDesignOutcome {
  ok: boolean
  plan: ConstructDesignPlan
  usedFallback: boolean
  error?: string
  durationMs: number
  internalHitCount: number
  toolTrace: AgentTraceEntry[]
}

export interface SequenceTrackFeature {
  type: 'signal' | 'tm' | 'domain' | 'disordered' | 'glyco'
  label: string
  begin: number
  end: number
}

export interface SequenceTrackPdbSpan {
  pdbId: string
  method: string
  resolution: number | null
  start: number
  end: number
}

export interface SequenceTrackBundle {
  seqLen: number
  afModelId?: string
  afGlobalPlddt?: number | null
  afFracVeryHigh?: number | null
  features: SequenceTrackFeature[]
  pdbSpans: SequenceTrackPdbSpan[]
}

export interface OrderedCoreAnalysis {
  seqLen: number
  afModelId?: string
  afGlobalPlddt: number | null
  afFracVeryHigh: number | null
  disorderedRegions: Array<{ begin: number; end: number; label: string }>
  recommendedCoreRange: [number, number] | null
  trimmedAa: number
  tracks: SequenceTrackBundle
}

const DISORDER_RE = /disorder|idr|flexible|unstructured|low\s*complexity|polar\s*residues|proline-rich/i

function estimateKda(startAa: number, endAa: number): number {
  return Number((((endAa - startAa + 1) * 0.11)).toFixed(1))
}

function parseFirstChainRange(raw?: string): [number, number] | null {
  if (!raw) return null
  const m = raw.match(/(\d+)\s*-\s*(\d+)/)
  if (!m) return null
  const s = Number(m[1])
  const e = Number(m[2])
  if (!Number.isFinite(s) || !Number.isFinite(e) || s < 1 || e <= s) return null
  return [s, e]
}

/**
 * P4-3：综合 AlphaFold/ESMFold pLDDT 置信度与 UniProt 无序区（IDR）/跨膜/结构域注释，
 * 推导去无序末端的有序核心区（Ordered Core）并生成 1D 序列轨道图元数据。
 */
export function analyzeOrderedCoreAndDisorder(ctx: ReportContext): OrderedCoreAnalysis {
  const seqLen = Math.max(20, ctx.uniprot?.sequenceLength ?? ctx.sequence.length ?? 200)
  const rawFeatures = ctx.uniprot?.features ?? []

  const af = ctx.alphafold?.available ? ctx.alphafold : ctx.esmfold?.available ? ctx.esmfold : null
  const afGlobalPlddt = af?.globalPlddt ?? null
  const afFracVeryHigh = af?.fracVeryHigh ?? null
  const afModelId = af?.modelId

  const trackFeatures: SequenceTrackFeature[] = []
  const disorderedRegions: Array<{ begin: number; end: number; label: string }> = []
  let spEnd = 0

  for (const f of rawFeatures) {
    const begin = Math.max(1, Math.min(seqLen, Math.round(f.begin)))
    const end = Math.max(begin, Math.min(seqLen, Math.round(f.end)))
    if (f.type === 'Signal') {
      if (end < seqLen - 20) spEnd = Math.max(spEnd, end)
      trackFeatures.push({ type: 'signal', label: f.description || 'Signal', begin, end })
    } else if (f.type === 'Transmembrane' || f.type === 'Intramembrane') {
      trackFeatures.push({ type: 'tm', label: f.description || 'TM', begin, end })
    } else if (f.type === 'Domain' || f.type === 'Repeat') {
      trackFeatures.push({ type: 'domain', label: f.description || f.type, begin, end })
    } else if (f.type === 'Glycosylation') {
      trackFeatures.push({ type: 'glyco', label: f.description || 'Glyco', begin, end })
    } else if (
      (f.type === 'Region' || f.type === 'Compositional bias') &&
      DISORDER_RE.test(f.description || '')
    ) {
      const label = f.description || 'Disordered'
      disorderedRegions.push({ begin, end, label })
      trackFeatures.push({ type: 'disordered', label, begin, end })
    }
  }

  // 计算去信号肽 + 去 N/C 端无序尾巴后的有序核心区间
  let coreStart = spEnd > 0 ? spEnd + 1 : 1
  let coreEnd = seqLen
  for (const d of disorderedRegions) {
    if (d.begin <= coreStart + 15 && d.end < seqLen * 0.45 && d.end + 1 > coreStart) {
      coreStart = d.end + 1
    }
    if (d.end >= seqLen - 15 && d.begin > seqLen * 0.55 && d.begin - 1 < coreEnd) {
      coreEnd = d.begin - 1
    }
  }

  const baseStart = spEnd > 0 ? spEnd + 1 : 1
  const trimmedAa = Math.max(0, coreStart - baseStart) + Math.max(0, seqLen - coreEnd)
  const recommendedCoreRange: [number, number] | null =
    trimmedAa >= 15 && coreEnd - coreStart >= 60 ? [coreStart, coreEnd] : null

  const pdbSpans: SequenceTrackPdbSpan[] = [...ctx.directPdbs]
    .map(p => {
      const rng = parseFirstChainRange(p.chainRanges)
      if (!rng) return null
      return {
        pdbId: p.pdbId,
        method: p.isCryoem ? 'Cryo-EM' : p.isXray ? 'X-ray' : p.isNmr ? 'NMR' : p.method,
        resolution: p.resolution ?? null,
        start: Math.max(1, Math.min(seqLen, rng[0])),
        end: Math.max(1, Math.min(seqLen, rng[1])),
      }
    })
    .filter((x): x is SequenceTrackPdbSpan => x !== null)
    .sort((a, b) => (a.resolution ?? 99) - (b.resolution ?? 99))
    .slice(0, 6)

  return {
    seqLen,
    afModelId,
    afGlobalPlddt,
    afFracVeryHigh,
    disorderedRegions,
    recommendedCoreRange,
    trimmedAa,
    tracks: {
      seqLen,
      afModelId,
      afGlobalPlddt,
      afFracVeryHigh,
      features: trackFeatures.slice(0, 48),
      pdbSpans,
    },
  }
}

/**
 * 确定性构建体与表达纯化初筛基线（零 LLM 依赖，同时作为残基边界锚点与降级兜底）。
 */
export function buildDeterministicConstructPlan(
  ctx: ReportContext,
  preferredMethod: 'X-ray' | 'Cryo-EM' | 'NMR' | 'auto' = 'auto',
): ConstructDesignPlan {
  const seqLen = Math.max(20, ctx.uniprot?.sequenceLength ?? ctx.sequence.length ?? 200)
  const features = ctx.uniprot?.features ?? []
  const signalFeat = features.find(f => f.type === 'Signal')
  const tmFeats = features.filter(f => f.type === 'Transmembrane' || f.type === 'Intramembrane')
  const domainFeats = features.filter(f => f.type === 'Domain' || f.type === 'Repeat')
  const isMembrane = tmFeats.length > 0

  // 推断首选/备选宿主（优先统计直接 PDB 中出现频率最高的真实宿主）
  const hostCounts = new Map<string, number>()
  for (const p of ctx.directPdbs) {
    for (const h of p.hostOrganisms ?? []) {
      const norm = normalizeHostLabel(h)
      if (norm) hostCounts.set(norm, (hostCounts.get(norm) ?? 0) + 1)
    }
  }
  const rankedHosts = [...hostCounts.entries()].sort((a, b) => b[1] - a[1]).map(([h]) => h)
  const preferredHost = rankedHosts[0] ?? (isMembrane ? 'HEK293F' : seqLen > 450 ? 'Sf9' : 'E. coli BL21(DE3)')
  const backupHost =
    rankedHosts[1] ?? (preferredHost === 'HEK293F' ? 'Sf9' : preferredHost === 'E. coli BL21(DE3)' ? 'Sf9' : 'HEK293F')

  const mainPreset = hostToPreset(preferredHost, isMembrane)
  const backupPreset = hostToPreset(backupHost, isMembrane)

  const targetMethod: 'X-ray' | 'Cryo-EM' | 'NMR' =
    preferredMethod !== 'auto'
      ? preferredMethod
      : ctx.scores.cryoem.score > ctx.scores.xray.score
        ? 'Cryo-EM'
        : 'X-ray'

  const constructs: ConstructProposal[] = []
  const seenRange = new Set<string>()
  const pushConstruct = (c: ConstructProposal) => {
    const startAa = Math.max(1, Math.min(seqLen - 1, Math.round(c.startAa)))
    const endAa = Math.max(startAa + 1, Math.min(seqLen, Math.round(c.endAa)))
    const key = `${startAa}-${endAa}:${c.host}`
    if (seenRange.has(key)) return
    seenRange.add(key)
    constructs.push({
      ...c,
      startAa,
      endAa,
      expectedKda: estimateKda(startAa, endAa),
    })
  }

  // 1. 去信号肽全长（ΔSP）或全长构建
  const spEnd = signalFeat && signalFeat.end < seqLen - 20 ? signalFeat.end : 0
  pushConstruct({
    name: spEnd > 0 ? `FL-ΔSP (${spEnd + 1}-${seqLen})` : `FL (1-${seqLen})`,
    startAa: spEnd > 0 ? spEnd + 1 : 1,
    endAa: seqLen,
    targetMethod,
    host: mainPreset.host,
    vector: mainPreset.vector,
    tag: mainPreset.tag,
    rationale:
      spEnd > 0
        ? `切除 N 端信号肽（1-${spEnd} aa）保留完整功能区，作为首选全长对照构建。`
        : '保留全长序列用于评估天然折叠与寡聚态完整性。',
    detergentOrBuffer: isMembrane
      ? '1% LMNG / 0.1% CHS 增溶，0.005% LMNG / 0.0005% CHS 维持（20 mM HEPES pH 7.5, 150 mM NaCl）'
      : '20 mM HEPES pH 7.5, 150 mM NaCl, 5% Glycerol, 1 mM TCEP',
    affinityStep: mainPreset.tag.includes('Strep') ? 'Strep-Tactin XT 亲和捕获' : 'Ni-NTA / HisTrap 亲和捕获',
    polishingStep: isMembrane ? 'Superose 6 Increase 10/300 GL SEC' : 'Superdex 200 Increase 10/300 GL SEC',
  })

  // 2. 高分辨 PDB 已验证区间构建
  const bestPdbWithRange = [...ctx.directPdbs]
    .filter(p => Boolean(parseFirstChainRange(p.chainRanges)))
    .sort((a, b) => (a.resolution ?? 99) - (b.resolution ?? 99))[0]
  if (bestPdbWithRange) {
    const rng = parseFirstChainRange(bestPdbWithRange.chainRanges)!
    if (rng[1] <= seqLen) {
      pushConstruct({
        name: `PDB-Validated ${bestPdbWithRange.pdbId} (${rng[0]}-${rng[1]})`,
        startAa: rng[0],
        endAa: rng[1],
        targetMethod: bestPdbWithRange.isCryoem ? 'Cryo-EM' : 'X-ray',
        host: mainPreset.host,
        vector: mainPreset.vector,
        tag: mainPreset.tag,
        rationale: `复刻已解析高分辨先例 ${bestPdbWithRange.pdbId}（${bestPdbWithRange.resolution != null ? `${bestPdbWithRange.resolution}Å` : bestPdbWithRange.method}）的验证表达区间，结晶/制样风险最低。`,
        detergentOrBuffer: isMembrane
          ? '0.01% GDN 或 0.005% LMNG/CHS（参考先例条件）'
          : '20 mM Tris pH 8.0, 150 mM NaCl, 1 mM DTT',
        affinityStep: '亲和捕获 + TEV 酶切去标签',
        polishingStep: 'SEC 分子筛精纯',
      })
    }
  }

  // 3. 膜蛋白：胞外域 ECD 或 跨膜核心区截短；可溶蛋白：核心结构域截短
  if (isMembrane) {
    const firstTmStart = Math.min(...tmFeats.map(f => f.begin))
    const lastTmEnd = Math.max(...tmFeats.map(f => f.end))
    if (firstTmStart - spEnd >= 80) {
      pushConstruct({
        name: `ECD-Soluble (${spEnd + 1}-${firstTmStart - 1})`,
        startAa: spEnd + 1,
        endAa: firstTmStart - 1,
        targetMethod: 'X-ray',
        host: 'HEK293F',
        vector: 'pcDNA3.4',
        tag: 'His8-TEV',
        rationale: `仅表达 N 端胞外域（避开第 1 段跨膜螺旋起于 ${firstTmStart} aa），可脱离去垢剂体系直接推进 X-ray 共晶或 SPR。`,
        detergentOrBuffer: '无去垢剂 PBS / 20 mM HEPES pH 7.4, 150 mM NaCl',
        affinityStep: '分泌表达上清 Ni-Excel 捕获',
        polishingStep: 'Superdex 200 Increase SEC',
      })
    }
    if (lastTmEnd < seqLen - 25) {
      pushConstruct({
        name: `TM-Core-ΔC (${Math.max(1, spEnd + 1)}-${Math.min(seqLen, lastTmEnd + 15)})`,
        startAa: Math.max(1, spEnd + 1),
        endAa: Math.min(seqLen, lastTmEnd + 15),
        targetMethod: 'Cryo-EM',
        host: backupPreset.host,
        vector: backupPreset.vector,
        tag: backupPreset.tag,
        rationale: `截去 C 端柔性胞内尾（保留至末段跨膜 ${lastTmEnd} aa 后 15 aa），降低构象异质性以利于 Cryo-EM 颗粒对齐。`,
        detergentOrBuffer: '1% DDM / 0.2% CHS 增溶，SEC 换液至 0.01% GDN',
        affinityStep: '双标签串联亲和捕获',
        polishingStep: 'Superose 6 Increase SEC（FSEC 预筛）',
      })
    }
  } else if (domainFeats.length > 0) {
    const mainDomain = [...domainFeats].sort((a, b) => (b.end - b.begin) - (a.end - a.begin))[0]
    if (mainDomain.end - mainDomain.begin >= 50 && mainDomain.end <= seqLen) {
      pushConstruct({
        name: `Domain-${mainDomain.description.slice(0, 18) || 'Core'} (${mainDomain.begin}-${mainDomain.end})`,
        startAa: mainDomain.begin,
        endAa: mainDomain.end,
        targetMethod: 'X-ray',
        host: backupPreset.host,
        vector: backupPreset.vector,
        tag: backupPreset.tag,
        rationale: `聚焦 UniProt 注释核心结构域「${mainDomain.description}」（${mainDomain.begin}-${mainDomain.end} aa），去除无序末端以提升晶体堆积均一性。`,
        detergentOrBuffer: '20 mM HEPES pH 7.5, 200 mM NaCl, 1 mM TCEP',
        affinityStep: 'HisTrap 亲和 + 标签酶切',
        polishingStep: 'Superdex 75 / 200 SEC',
      })
    }
  }

  // 4. P4-3：基于 AlphaFold pLDDT 与 UniProt 无序区（IDR）自动切出有序核心构建体
  const coreAnalysis = analyzeOrderedCoreAndDisorder(ctx)
  if (coreAnalysis.recommendedCoreRange) {
    const [cStart, cEnd] = coreAnalysis.recommendedCoreRange
    const plddtText =
      coreAnalysis.afGlobalPlddt != null
        ? `（${coreAnalysis.afModelId ?? 'AlphaFold'} 全局 pLDDT=${coreAnalysis.afGlobalPlddt.toFixed(1)}）`
        : ''
    pushConstruct({
      name: `Ordered-Core-ΔIDR (${cStart}-${cEnd})`,
      startAa: cStart,
      endAa: cEnd,
      targetMethod,
      host: mainPreset.host,
      vector: mainPreset.vector,
      tag: mainPreset.tag,
      rationale: `自动切除 N/C 端柔性无序区共 ${coreAnalysis.trimmedAa} aa${plddtText}，保留折叠有序核心以提升结晶或单颗粒对齐均一性。`,
      detergentOrBuffer: isMembrane
        ? '0.005% LMNG / 0.0005% CHS 或 0.01% GDN'
        : '20 mM HEPES pH 7.5, 150 mM NaCl, 1 mM TCEP',
      affinityStep: mainPreset.tag.includes('Strep') ? 'Strep-Tactin XT 亲和捕获' : 'HisTrap 亲和 + TEV 酶切',
      polishingStep: isMembrane ? 'Superose 6 Increase SEC' : 'Superdex 200 Increase SEC',
    })
  }

  const keyRisks = isMembrane
    ? ['去垢剂选择不当易导致聚集或复合物解离', 'C/N 端柔性无序区可能降低 Cryo-EM 对齐信噪比']
    : ['末端柔性区域可能抑制晶体生长，需多边界平行筛选', '若表达量偏低建议切换真核宿主或增加 SUMO/MBP 促溶标签']
  if (coreAnalysis.afGlobalPlddt != null && coreAnalysis.afGlobalPlddt < 70) {
    keyRisks.push(
      `${coreAnalysis.afModelId ?? 'AlphaFold'} 全局平均 pLDDT 仅 ${coreAnalysis.afGlobalPlddt.toFixed(1)}（<70），提示存在大段柔性/低置信无序区，强烈建议优先测试 ΔIDR 截短体。`,
    )
  } else if (coreAnalysis.disorderedRegions.length > 0) {
    keyRisks.push(
      `UniProt 标注 ${coreAnalysis.disorderedRegions.length} 段无序区（IDR），建议并行验证 Ordered-Core-ΔIDR 截短边界。`,
    )
  }

  const evidenceSourcesUsed = ['UniProt 序列特征', '直接 PDB 先例区间']
  if (coreAnalysis.afGlobalPlddt != null) {
    evidenceSourcesUsed.push(`${coreAnalysis.afModelId ?? 'AlphaFold'} pLDDT (${coreAnalysis.afGlobalPlddt.toFixed(1)})`)
  }

  return {
    strategySummary: `针对 ${ctx.uniprot?.proteinName ?? ctx.targetIdentity?.name ?? '当前靶点'}（${seqLen} aa${isMembrane ? `，含 ${tmFeats.length} 段跨膜螺旋` : '，可溶蛋白'}），推荐以 ${preferredHost} 为主力表达宿主、${backupHost} 为并行备选，优先推进 ${targetMethod} 路线，并同步验证全长与关键截短构建体。`,
    preferredHost,
    backupHost,
    constructs,
    screeningMatrix: {
      expressionHosts: [preferredHost, backupHost],
      detergentsOrBuffers: isMembrane
        ? ['LMNG/CHS (1%/0.1% → 0.005%)', 'DDM/CHS (1%/0.2% → 0.02%)', 'GDN (0.01% 换液稳定)', 'MSP1D1/MSP1E3D1 Nanodisc 重组']
        : ['20 mM HEPES pH 7.5 + 150 mM NaCl + 1 mM TCEP', '20 mM Tris pH 8.0 + 300 mM NaCl + 5% Glycerol', 'PBS pH 7.4 + 0.5 mM TCEP'],
      qcCheckpoints: isMembrane
        ? ['GFP-FSEC 均一性与去垢剂初筛', 'SEC-MALS 寡聚态与空胶束核查', 'Negative-Stain EM 颗粒分散度验证', 'nanoDSF 热稳定性（Tm）测定']
        : ['SDS-PAGE 纯度（>95%）与表达量定量', 'SEC-MALS 分子量与单分散性确认', 'nanoDSF 热稳定性与配体结合验证'],
    },
    keyRisks,
    evidenceSourcesUsed,
  }
}

export function toScoreReviewInput(ctx: ReportContext): ScoreReviewInput {
  return {
    sequenceLength: ctx.uniprot?.sequenceLength ?? ctx.sequence.length,
    features: ctx.uniprot?.features ?? [],
    directPdbs: ctx.directPdbs,
    blastHits: ctx.blastHits,
    coveragePercent: ctx.coverage?.coveragePercent ?? 0,
    oligomer: ctx.oligomer ?? null,
    mwAugment: ctx.mwAugment ?? null,
    interaction: ctx.interaction ?? null,
    targetName: ctx.uniprot?.proteinName ?? ctx.targetIdentity?.name,
    uniprotId: ctx.uniprot?.uniprotId,
    goal: ctx.goal,
    gapText: ctx.gapText,
    literatureCount: ctx.literature.length,
  }
}

const DESIGNER_SYSTEM = `你是一位资深 CRO 结构生物学蛋白表达纯化与构建体设计总监（Construct Design Director）。
任务：基于给定靶点的评估证据与确定性基线草案，结合工具检索到的内部 Genius 实测经验、PDB 实验宿主/结晶/电镜参数以及开放获取论文 Methods，设计 3–5 个可直接进入湿实验克隆表达的构建体方案与首轮纯化初筛矩阵。
必须严格遵守：
1. 所有构建体的 startAa、endAa 必须是 1 到序列全长之间的合法整数，且 startAa < endAa，严禁越界编造残基号。
2. 优先检索本实验室内部 Genius 经验（search_internal_experience）与同源/结构域边界（inspect_homolog_and_domains）；若关键 PDB 缺少宿主或纯化条件，可按需调用 fetch_pdb_experimental_meta 或 search_pmc_methods 补采。
3. 严禁编造未出现的 PDB ID、突变体或宿主；若某项信息未收录，如实注明为常规推荐方案而非“文献已验证”。
4. 证据充分后，最终只输出一个严格符合 ConstructDesignPlan 结构的 JSON 对象。`

/**
 * 执行实验设计闭环 Agent（带残基越界守卫与确定性降级兜底）。
 */
export async function runConstructDesignAgent(
  ctx: ReportContext,
  opts: ConstructDesignOptions = {},
): Promise<ConstructDesignOutcome> {
  const t0 = Date.now()
  const seqLen = Math.max(20, ctx.uniprot?.sequenceLength ?? ctx.sequence.length ?? 200)
  const fallback = buildDeterministicConstructPlan(ctx, opts.preferredMethod ?? 'auto')

  const reviewInput = toScoreReviewInput(ctx)
  const tools = opts.tools ?? [
    searchInternalExperienceTool,
    queryKbStructuresTool,
    ...createTargetEvidenceTools(reviewInput),
    ...(opts.enableExternalTools !== false ? createExternalEvidenceTools({ maxCallsPerRun: 2 }) : []),
  ]

  const coreAnalysis = analyzeOrderedCoreAndDisorder(ctx)
  const disorderPromptLine =
    coreAnalysis.afGlobalPlddt != null || coreAnalysis.disorderedRegions.length > 0
      ? `【AlphaFold/无序区约束】${coreAnalysis.afGlobalPlddt != null ? `${coreAnalysis.afModelId ?? 'AlphaFold'} 全局 pLDDT=${coreAnalysis.afGlobalPlddt.toFixed(1)}${coreAnalysis.afFracVeryHigh != null ? `（极高置信占比 ${Math.round(coreAnalysis.afFracVeryHigh * 100)}%）` : ''}` : '无 AF pLDDT'}；无序区（IDR）：${coreAnalysis.disorderedRegions.length > 0 ? coreAnalysis.disorderedRegions.map(d => `${d.begin}-${d.end}aa(${d.label})`).join('、') : '未标注'}${coreAnalysis.recommendedCoreRange ? `；建议去无序核心区：${coreAnalysis.recommendedCoreRange[0]}-${coreAnalysis.recommendedCoreRange[1]} aa` : ''}`
      : ''

  const userPrompt = [
    `【靶点信息】${ctx.uniprot?.proteinName ?? ctx.targetIdentity?.name ?? '未命名靶点'}${ctx.uniprot?.uniprotId ? `（UniProt ${ctx.uniprot.uniprotId}）` : ''}，全长 ${seqLen} aa`,
    disorderPromptLine,
    `【评估评分】X-ray ${ctx.scores.xray.score}/10 · Cryo-EM ${ctx.scores.cryoem.score}/10 · NMR ${ctx.scores.nmr.score}/10 · 总体 ${ctx.scores.overall.score}/10`,
    `【覆盖与先例】直接 PDB ${ctx.directPdbs.length} 个，覆盖率 ${ctx.coverage?.coveragePercent?.toFixed(1) ?? '0'}%，BLAST 同源 ${ctx.blastHits.length} 条`,
    ctx.goal ? `【客户目标】${ctx.goal.slice(0, 300)}` : '',
    opts.preferredMethod && opts.preferredMethod !== 'auto' ? `【指定技术路线】${opts.preferredMethod}` : '',
    opts.constraints ? `【科学家额外约束】${opts.constraints}` : '',
    `【确定性基线草案（可优化、补充突变体/去垢剂/边界，但严禁超出 1-${seqLen} aa）】\n${JSON.stringify(fallback, null, 2)}`,
  ]
    .filter(Boolean)
    .join('\n\n')

  try {
    const loop = new AgentLoop({
      name: 'construct_designer',
      systemPrompt: DESIGNER_SYSTEM,
      tools,
      maxSteps: opts.maxSteps ?? 3,
      temperature: 0.15,
      maxTokens: 4096,
      llmFn: opts.llmFn,
      onEvent: opts.onEvent,
    })

    const run = await loop.run(userPrompt, opts.signal)
    if (!run.ok) {
      throw new Error(run.error || '构建体设计 Agent 执行失败')
    }

    const internalHitCount = run.trace
      .filter(t => t.kind === 'tool' && t.name === 'search_internal_experience')
      .reduce((sum, t) => sum + (t.hitCount ?? 0), 0)

    const structured = await generateStructured({
      schema: ConstructDesignPlanSchema,
      system: `请将输入的构建体设计方案严格整理为合法 JSON，所有 startAa/endAa 必须在 1 到 ${seqLen} 之间且 startAa < endAa。`,
      user: run.text.slice(0, 6000),
      llmFn: opts.llmFn,
      signal: opts.signal,
      maxTokens: 3072,
      maxRepairs: 1,
    })

    if (!structured.ok || !structured.data) {
      throw new Error(structured.error || '构建体设计输出未通过结构化校验')
    }

    // 生物学残基边界硬护栏：任何构建体超出 [1, seqLen] 或 startAa >= endAa 直接拒绝并降级
    const invalidRange = structured.data.constructs.find(
      c => c.startAa < 1 || c.endAa > seqLen || c.startAa >= c.endAa,
    )
    if (invalidRange) {
      throw new Error(
        `构建体「${invalidRange.name}」残基区间 ${invalidRange.startAa}-${invalidRange.endAa} 超出序列全长 1-${seqLen} aa`,
      )
    }

    const enriched: ConstructDesignPlan = {
      ...structured.data,
      constructs: structured.data.constructs.map(c => ({
        ...c,
        expectedKda: c.expectedKda ?? estimateKda(c.startAa, c.endAa),
      })),
    }

    return {
      ok: true,
      plan: enriched,
      usedFallback: false,
      durationMs: Date.now() - t0,
      internalHitCount,
      toolTrace: run.trace,
    }
  } catch (err) {
    return {
      ok: false,
      plan: fallback,
      usedFallback: true,
      error: err instanceof Error ? err.message : '构建体设计降级为确定性基线方案',
      durationMs: Date.now() - t0,
      internalHitCount: 0,
      toolTrace: [],
    }
  }
}

/**
 * 将 Agent 产出的构建体方案直接转换为 `/projects` 构建矩阵兼容条目（ProposedConstructItem）。
 */
export function mapPlanToProjectConstructs(
  plan: ConstructDesignPlan,
  targetId: string,
): Array<Omit<ProposedConstructItem, 'alreadyExists'>> {
  return plan.constructs.map((c, idx) => ({
    key: `agent-${idx + 1}-${c.startAa}-${c.endAa}`,
    name: c.name,
    targetId,
    range: `${c.startAa}-${c.endAa}`,
    mutation: c.mutation || undefined,
    vector: c.vector,
    tag: c.tag,
    host: c.host,
    rationale: `[AI 构建设计 · ${c.targetMethod}] ${c.rationale}`,
    category: c.name.toLowerCase().includes('pdb')
      ? 'pdb_validated'
      : c.name.toLowerCase().includes('tm') || c.name.toLowerCase().includes('ecd')
        ? 'tm_boundary'
        : c.name.toLowerCase().includes('fl')
          ? 'full_length'
          : 'domain',
    purification:
      c.detergentOrBuffer || c.affinityStep || c.polishingStep
        ? {
            detergent: c.detergentOrBuffer,
            affinityStep: c.affinityStep,
            polishingSteps: c.polishingStep,
          }
        : undefined,
  }))
}
