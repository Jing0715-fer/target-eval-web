/**
 * P2-A：多靶点 / 竞品横向对比 Agent。
 *
 * 在关联靶点批量评估或独立多靶点立项对比场景下：
 * 1. 基于确定性指标（评分 / PDB 数量 / 最佳分辨率 / 覆盖率 / 寡聚态 / 跨膜特征）构造横向对比矩阵；
 * 2. 通过 AgentLoop 结合本地知识库（Genius 实测经验、历史复盘与 PDB 结构库）与零延迟批量指标工具，
 *    产出经 Zod 严格校验的优先级排序（P0/P1/P2）、跨靶点风险矩阵与 CRO 立项资源分配建议；
 * 3. 提供纯确定性兜底函数 `buildDeterministicComparison`，确保任何超时或取消场景都有稳定结构化输出。
 */
import { z } from 'zod'
import { AgentLoop, generateStructured } from './runtime'
import { queryKbStructuresTool, searchInternalExperienceTool } from './tools/kb-tools'
import type { AgentEvent, AgentLlmFn, AgentTool, AgentTraceEntry } from './types'

export interface MultiTargetCandidate {
  jobId: string
  label: string
  uniprotId?: string
  proteinName: string
  organism?: string
  sequenceLength: number
  overallScore: number
  xrayScore: number
  cryoemScore: number
  nmrScore: number
  directPdbCount: number
  bestResolution: number | null
  coveragePercent: number
  blastHitCount: number
  bestIdentity: number | null
  oligomerSummary?: string
  riskHints?: string[]
}

export const MultiTargetComparisonSchema = z.object({
  priorityRanking: z
    .array(
      z.object({
        jobId: z.string().min(1),
        label: z.string().min(1),
        rank: z.number().int().min(1),
        tier: z.enum(['P0', 'P1', 'P2']),
        recommendedMethod: z.enum(['X-ray', 'Cryo-EM', 'NMR', 'Hybrid']),
        rationale: z.string().min(1),
      }),
    )
    .min(1),
  riskMatrix: z
    .array(
      z.object({
        dimension: z.string().min(1),
        affectedTargets: z.array(z.string()).min(1),
        severity: z.enum(['high', 'medium', 'low']),
        mitigation: z.string().min(1),
      }),
    )
    .default([]),
  executiveRecommendation: z.string().min(1),
  internalExperienceApplied: z.boolean().default(false),
})

export type MultiTargetComparison = z.infer<typeof MultiTargetComparisonSchema>

export interface MultiTargetAgentOptions {
  goal?: string
  relationSummary?: string
  signal?: AbortSignal
  llmFn?: AgentLlmFn
  tools?: AgentTool[]
  maxSteps?: number
  onEvent?: (ev: AgentEvent) => void
}

export interface MultiTargetAgentOutcome {
  ok: boolean
  comparison: MultiTargetComparison
  usedFallback: boolean
  error?: string
  durationMs: number
  internalHitCount: number
  toolTrace: AgentTraceEntry[]
}

function pickRecommendedMethod(t: MultiTargetCandidate): 'X-ray' | 'Cryo-EM' | 'NMR' | 'Hybrid' {
  const max = Math.max(t.xrayScore, t.cryoemScore, t.nmrScore)
  const winners = [
    t.xrayScore === max ? 'X-ray' : null,
    t.cryoemScore === max ? 'Cryo-EM' : null,
    t.nmrScore === max ? 'NMR' : null,
  ].filter(Boolean) as Array<'X-ray' | 'Cryo-EM' | 'NMR'>
  if (winners.length > 1) return 'Hybrid'
  return winners[0] ?? 'X-ray'
}

/** 确定性多靶点横向排序与风险矩阵（零 LLM 依赖，同时作为基线与降级兜底） */
export function buildDeterministicComparison(targets: MultiTargetCandidate[]): MultiTargetComparison {
  const sorted = [...targets].sort((a, b) => {
    if (b.overallScore !== a.overallScore) return b.overallScore - a.overallScore
    if (b.directPdbCount !== a.directPdbCount) return b.directPdbCount - a.directPdbCount
    const ra = a.bestResolution ?? 99
    const rb = b.bestResolution ?? 99
    if (ra !== rb) return ra - rb
    return b.coveragePercent - a.coveragePercent
  })

  const priorityRanking = sorted.map((t, idx) => {
    const tier: 'P0' | 'P1' | 'P2' =
      t.overallScore >= 8 ? 'P0' : t.overallScore >= 6 ? 'P1' : 'P2'
    const resText = t.bestResolution != null ? `最佳分辨率 ${t.bestResolution.toFixed(2)}Å` : '暂无直接实验分辨率'
    return {
      jobId: t.jobId,
      label: t.label,
      rank: idx + 1,
      tier,
      recommendedMethod: pickRecommendedMethod(t),
      rationale: `综合评分 ${t.overallScore}/10（X-ray ${t.xrayScore} / Cryo-EM ${t.cryoemScore} / NMR ${t.nmrScore}），直接 PDB ${t.directPdbCount} 个，${resText}，覆盖率 ${t.coveragePercent.toFixed(0)}%。`,
    }
  })

  const riskMatrix: MultiTargetComparison['riskMatrix'] = []
  const noPdb = targets.filter(t => t.directPdbCount === 0)
  if (noPdb.length > 0) {
    riskMatrix.push({
      dimension: '缺乏直接实验结构先例',
      affectedTargets: noPdb.map(t => t.label),
      severity: 'high',
      mitigation: '优先基于高一致同源模板或 AlphaFold 置信区设计截短构建，并预留多宿主平行筛选预算。',
    })
  }
  const lowCov = targets.filter(t => t.coveragePercent < 40)
  if (lowCov.length > 0) {
    riskMatrix.push({
      dimension: '全长结构覆盖度偏低（<40%）',
      affectedTargets: lowCov.map(t => t.label),
      severity: 'medium',
      mitigation: '聚焦已验证折叠域或功能关键区设计截短体，避开柔性/无序末端。',
    })
  }
  const lowScore = targets.filter(t => t.overallScore <= 5)
  if (lowScore.length > 0) {
    riskMatrix.push({
      dimension: '综合可行性偏低（≤5/10）',
      affectedTargets: lowScore.map(t => t.label),
      severity: 'high',
      mitigation: '建议作为次优梯队或引入抗体/伴侣蛋白增重与稳定化策略后再立项。',
    })
  }

  const top = priorityRanking[0]
  const executiveRecommendation = top
    ? `建议优先立项推进 ${top.label}（${top.tier}，推荐 ${top.recommendedMethod} 路线，综合评分 ${sorted[0].overallScore}/10）；其余靶点按梯度并行准备构建与预实验，重点管控缺失先例与低覆盖区风险。`
    : '暂无可供对比的靶点数据。'

  return {
    priorityRanking,
    riskMatrix,
    executiveRecommendation,
    internalExperienceApplied: false,
  }
}

const CompareMetricsSchema = z.object({
  sortBy: z.enum(['overallScore', 'bestResolution', 'coveragePercent', 'directPdbCount']).optional(),
})

function createBatchCompareTool(targets: MultiTargetCandidate[]): AgentTool<typeof CompareMetricsSchema> {
  return {
    name: 'compare_target_metrics',
    label: '横向对比批次靶点核心指标',
    description: '按综合评分、最佳分辨率、覆盖率或 PDB 数量对当前批次内所有靶点进行精确排序对比。',
    parameters: CompareMetricsSchema,
    parameterHint: '{"sortBy":"overallScore|bestResolution|coveragePercent|directPdbCount"}',
    async execute(args) {
      const sortBy = args.sortBy ?? 'overallScore'
      const sorted = [...targets].sort((a, b) => {
        if (sortBy === 'bestResolution') {
          return (a.bestResolution ?? 99) - (b.bestResolution ?? 99)
        }
        return b[sortBy] - a[sortBy]
      })
      const lines = sorted.map(
        (t, i) =>
          `${i + 1}. ${t.label} (jobId=${t.jobId}${t.uniprotId ? `, ${t.uniprotId}` : ''}) | 综合 ${t.overallScore}/10 (X=${t.xrayScore}/EM=${t.cryoemScore}/NMR=${t.nmrScore}) | PDB=${t.directPdbCount} | 最佳=${t.bestResolution != null ? `${t.bestResolution.toFixed(2)}Å` : '无'} | 覆盖=${t.coveragePercent.toFixed(0)}% | 同源=${t.blastHitCount}(最高${t.bestIdentity != null ? `${t.bestIdentity.toFixed(1)}%` : '—'})`,
      )
      return {
        text: `按 ${sortBy} 排序结果：\n${lines.join('\n')}`,
        hitCount: sorted.length,
      }
    },
  }
}

const COMPARE_SYSTEM = `你是一位资深 CRO 结构生物学立项总监，负责对多个候选蛋白靶点执行横向对比、优先级排序（P0/P1/P2）与风险矩阵分析。
必须严格遵守：
1. 只基于给定的靶点量化指标与工具检索到的内部经验做判断，严禁编造任何未出现的 PDB ID、分辨率、宿主或实验数据。
2. 如需核查本实验室历史 Genius 实测/复盘经验，先调用 search_internal_experience 或 query_kb_structures；证据充分后直接输出最终 JSON。
3. 最终回复必须是且仅是一个合法 JSON 对象，匹配结构：
{
  "priorityRanking": [{"jobId":"...","label":"...","rank":1,"tier":"P0|P1|P2","recommendedMethod":"X-ray|Cryo-EM|NMR|Hybrid","rationale":"..."}],
  "riskMatrix": [{"dimension":"...","affectedTargets":["..."],"severity":"high|medium|low","mitigation":"..."}],
  "executiveRecommendation": "200字以内的 CRO 立项优先级与资源分配建议",
  "internalExperienceApplied": true/false
}
4. priorityRanking 必须覆盖所有输入靶点，jobId 与 label 必须与输入完全一致。`

/**
 * 执行多靶点横向对比 Agent（含内部知识库检索 + Zod 结构化校验 + 确定性兜底）。
 */
export async function runMultiTargetComparisonAgent(
  targets: MultiTargetCandidate[],
  opts: MultiTargetAgentOptions = {},
): Promise<MultiTargetAgentOutcome> {
  const t0 = Date.now()
  const fallback = buildDeterministicComparison(targets)
  if (targets.length === 0) {
    return {
      ok: false,
      comparison: fallback,
      usedFallback: true,
      error: '缺少可供对比的靶点',
      durationMs: Date.now() - t0,
      internalHitCount: 0,
      toolTrace: [],
    }
  }

  const tools = opts.tools ?? [
    createBatchCompareTool(targets),
    searchInternalExperienceTool,
    queryKbStructuresTool,
  ]

  const digest = targets
    .map(
      (t, idx) =>
        `${idx + 1}. ${t.label}（jobId: ${t.jobId}${t.uniprotId ? `, UniProt: ${t.uniprotId}` : ''}，蛋白：${t.proteinName}，长度 ${t.sequenceLength} aa）\n` +
        `   评分：总体 ${t.overallScore}/10（X-ray ${t.xrayScore} / Cryo-EM ${t.cryoemScore} / NMR ${t.nmrScore}）\n` +
        `   证据：直接 PDB ${t.directPdbCount} 个，最佳分辨率 ${t.bestResolution != null ? `${t.bestResolution.toFixed(2)}Å` : '无'}，覆盖率 ${t.coveragePercent.toFixed(0)}%，BLAST 同源 ${t.blastHitCount} 条${t.bestIdentity != null ? `（最高 ${t.bestIdentity.toFixed(1)}%）` : ''}` +
        `${t.oligomerSummary ? `\n   寡聚态：${t.oligomerSummary}` : ''}` +
        `${t.riskHints?.length ? `\n   风险线索：${t.riskHints.join('；')}` : ''}`,
    )
    .join('\n\n')

  const userPrompt = [
    '请对以下多个候选靶点进行横向对比、优先级排序与风险矩阵分析：',
    opts.goal ? `【立项总体目标】${opts.goal}` : '',
    opts.relationSummary ? `【靶点关联背景】${opts.relationSummary}` : '',
    `【候选靶点量化清单（共 ${targets.length} 个）】\n${digest}`,
  ]
    .filter(Boolean)
    .join('\n\n')

  try {
    const loop = new AgentLoop({
      name: 'multi_target_comparator',
      systemPrompt: COMPARE_SYSTEM,
      tools,
      maxSteps: opts.maxSteps ?? 3,
      temperature: 0.15,
      maxTokens: 4096,
      llmFn: opts.llmFn,
      onEvent: opts.onEvent,
    })

    const run = await loop.run(userPrompt, opts.signal)
    if (!run.ok) {
      throw new Error(run.error || '多靶点对比 Agent 执行失败')
    }

    const internalHitCount = run.trace
      .filter(t => t.kind === 'tool' && t.name === 'search_internal_experience')
      .reduce((sum, t) => sum + (t.hitCount ?? 0), 0)

    const structured = await generateStructured({
      schema: MultiTargetComparisonSchema,
      system: '请将输入的多靶点对比结果严格整理为合法 JSON，保持所有 jobId、label 与数字与原文一致。',
      user: run.text.slice(0, 5000),
      llmFn: opts.llmFn,
      signal: opts.signal,
      maxTokens: 3072,
      maxRepairs: 1,
    })

    if (!structured.ok || !structured.data) {
      throw new Error(structured.error || '多靶点对比输出未通过结构化校验')
    }

    // 校验所有输入 jobId 均在排序中（防遗漏或捏造 jobId）
    const validIds = new Set(targets.map(t => t.jobId))
    const returnedIds = new Set(structured.data.priorityRanking.map(r => r.jobId))
    const allValid =
      structured.data.priorityRanking.every(r => validIds.has(r.jobId)) &&
      targets.every(t => returnedIds.has(t.jobId))
    if (!allValid) {
      throw new Error('多靶点对比排序遗漏或篡改了输入 jobId')
    }

    return {
      ok: true,
      comparison: {
        ...structured.data,
        internalExperienceApplied: structured.data.internalExperienceApplied || internalHitCount > 0,
      },
      usedFallback: false,
      durationMs: Date.now() - t0,
      internalHitCount,
      toolTrace: run.trace,
    }
  } catch (err) {
    return {
      ok: false,
      comparison: fallback,
      usedFallback: true,
      error: err instanceof Error ? err.message : '多靶点对比降级为确定性排序',
      durationMs: Date.now() - t0,
      internalHitCount: 0,
      toolTrace: [],
    }
  }
}

/** 将多靶点对比结论格式化为紧凑 Markdown，便于直接嵌入合并报告上下文 */
export function formatComparisonBriefForMergedReport(comp: MultiTargetComparison): string {
  const rankRows = comp.priorityRanking
    .map(r => `| #${r.rank} | ${r.label} | ${r.tier} | ${r.recommendedMethod} | ${r.rationale} |`)
    .join('\n')
  const riskLines = comp.riskMatrix
    .map(r => `- [${r.severity.toUpperCase()}] ${r.dimension}（涉及：${r.affectedTargets.join('、')}）→ 缓解：${r.mitigation}`)
    .join('\n')
  return [
    '【多靶点对比 Agent 优先级与风险矩阵参考】',
    `立项建议：${comp.executiveRecommendation}`,
    '| 顺位 | 靶点 | 梯队 | 推荐路线 | 核心依据 |',
    '|---|---|---|---|---|',
    rankRows,
    riskLines ? `关键跨靶点风险：\n${riskLines}` : '',
  ]
    .filter(Boolean)
    .join('\n')
}
