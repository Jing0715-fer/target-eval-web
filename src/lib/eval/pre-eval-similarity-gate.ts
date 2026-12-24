/**
 * Phase 16 — Pre-Eval Similarity Gate（评估前相似靶点踩坑拦截条）纯逻辑引擎
 *
 * 在新建评估任务或构建体设计启动前，基于 UniProt ID、蛋白家族与关键词检索本中心历史 KbTarget 与项目实测记录：
 * - 命中精确靶点或同家族高频踩坑案例时，输出前置风险预警与 Top-3 历史案例
 * - 自动生成可一键带入评估目标/约束的「本中心优选宿主/去垢剂 + 避坑提示」文本
 */
import {
  PROTEIN_FAMILY_DEFS,
  classifyProteinFamily,
  type ProteinFamilyKey,
} from '@/lib/projects/center-playbook-matrix'
import type { TargetPriorSummary } from '@/lib/projects/target-outcome-contract'

export interface GateKbTargetRecord {
  targetId: string
  proteinName: string
  geneNames: string[]
  functionText?: string | null
  subcellular?: string[]
  prior: TargetPriorSummary
}

export interface GateProjectRefRecord {
  projectId: string
  projectCode: string
  projectName: string
  stage: string
  targetIds: string[]
  verdict: 'success' | 'partial' | 'failed' | 'in_progress'
  resolutionA: number | null
  failureTags: string[]
}

export type GateMatchType = 'exact_uniprot' | 'same_family' | 'keyword_overlap'
export type GateRiskLevel = 'high' | 'medium' | 'info'

export interface PreEvalGateCandidate {
  targetId: string
  proteinName: string
  geneNames: string[]
  family: ProteinFamilyKey
  familyLabel: string
  matchType: GateMatchType
  matchScore: number
  prior: TargetPriorSummary
  riskLevel: GateRiskLevel
  topFailures: string[]
  warningSummary: string
  relatedProjects: Array<{
    projectId: string
    projectCode: string
    stage: string
    verdict: 'success' | 'partial' | 'failed' | 'in_progress'
    resolutionA: number | null
  }>
}

export interface PreEvalGateResult {
  queriedTargetIds: string[]
  inferredFamily: ProteinFamilyKey | null
  inferredFamilyLabel: string | null
  hasWarnings: boolean
  highestRisk: GateRiskLevel | 'none'
  matches: PreEvalGateCandidate[]
  suggestedConstraintText: string | null
}

const FAMILY_LABELS: Record<ProteinFamilyKey, string> = Object.fromEntries(
  PROTEIN_FAMILY_DEFS.map(d => [d.key, d.label]),
) as Record<ProteinFamilyKey, string>

export const GATE_FAILURE_LABELS: Record<string, string> = {
  no_expression: '无表达/低表达',
  insoluble: '包涵体/不可溶',
  proteolysis: '蛋白降解',
  aggregation: '聚集不均一',
  preferred_orientation: '优势取向',
  ice_thickness: '冰层异常',
  flexibility: '构象柔性',
  ligand_dissociation: '配体解离',
  other: '其他异常',
}

function tokenizeQuery(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, ' ')
    .split(/\s+/)
    .filter(tok => tok.length >= 3 && !['the', 'and', 'for', 'with', 'protein', 'human', 'homo', 'sapiens'].includes(tok))
}

function buildWarningSummary(
  targetId: string,
  matchType: GateMatchType,
  prior: TargetPriorSummary,
  topFailures: string[],
  failedProjectCount: number,
): string {
  const prefix = matchType === 'exact_uniprot' ? `本中心已有 ${targetId} 历史记录` : `同家族相似靶点 ${targetId}`
  const parts: string[] = []
  if (topFailures.length > 0) {
    parts.push(`曾遇 ${topFailures.map(f => GATE_FAILURE_LABELS[f] ?? f).join('、')}`)
  } else if (failedProjectCount > 0) {
    parts.push(`有 ${failedProjectCount} 项关联项目曾受阻/失败`)
  }
  if (prior.avoidDetergents.length > 0) {
    parts.push(`慎用 ${prior.avoidDetergents.join('/')}`)
  }
  if (prior.recommendedHost || prior.preferredDetergents.length > 0) {
    const good = [
      prior.recommendedHost ? `优选宿主 ${prior.recommendedHost}` : null,
      prior.preferredDetergents.length > 0 ? `可用去垢剂 ${prior.preferredDetergents.join('/')}` : null,
    ].filter(Boolean)
    parts.push(good.join('，'))
  }
  if (prior.avgResolutionA !== null) {
    parts.push(`历史均分辨率 ${prior.avgResolutionA} Å`)
  }
  return parts.length > 0 ? `${prefix}：${parts.join('；')}` : `${prefix}，可参考历史立项经验`
}

function buildSuggestedConstraintText(matches: PreEvalGateCandidate[]): string | null {
  if (matches.length === 0) return null

  const hosts = new Set<string>()
  const preferredDets = new Set<string>()
  const avoidDets = new Set<string>()
  const failures = new Set<string>()

  for (const m of matches) {
    if (m.prior.recommendedHost) hosts.add(m.prior.recommendedHost)
    for (const d of m.prior.preferredDetergents) preferredDets.add(d)
    for (const d of m.prior.avoidDetergents) avoidDets.add(d)
    for (const f of m.topFailures) failures.add(GATE_FAILURE_LABELS[f] ?? f)
  }

  const segments: string[] = []
  if (hosts.size > 0) segments.push(`优先评估表达宿主 ${[...hosts].slice(0, 2).join('/')}`)
  if (preferredDets.size > 0) segments.push(`优先膜体系/去垢剂 ${[...preferredDets].slice(0, 2).join('/')}`)
  if (avoidDets.size > 0) segments.push(`规避 ${[...avoidDets].slice(0, 2).join('/')}`)
  if (failures.size > 0) segments.push(`重点排查历史高发风险（${[...failures].slice(0, 3).join('、')}）`)

  if (segments.length === 0) return null
  return `参考本中心实测先验：${segments.join('；')}。`
}

/**
 * 评估前相似靶点检索与踩坑风险拦截计算。
 */
export function evaluatePreEvalSimilarityGate(
  query: { targetIds?: string[]; queryText?: string },
  kbTargets: GateKbTargetRecord[],
  projectRefs: GateProjectRefRecord[],
): PreEvalGateResult {
  const queriedTargetIds = [
    ...new Set((query.targetIds ?? []).map(id => id.trim().toUpperCase()).filter(Boolean)),
  ].slice(0, 10)
  const queryIdSet = new Set(queriedTargetIds)
  const queryText = (query.queryText ?? '').trim()
  const queryTokens = tokenizeQuery(queryText)

  // 建立 targetId -> 关联项目列表索引
  const projectsByTarget = new Map<string, GateProjectRefRecord[]>()
  for (const p of projectRefs) {
    for (const tid of p.targetIds) {
      const key = tid.trim().toUpperCase()
      if (!key) continue
      const list = projectsByTarget.get(key) ?? []
      list.push(p)
      projectsByTarget.set(key, list)
    }
  }

  // 先为所有 KB 靶点计算家族，并推导本次查询的家族
  const enrichedTargets = kbTargets.map(t => ({
    ...t,
    targetId: t.targetId.trim().toUpperCase(),
    family: classifyProteinFamily({
      proteinName: t.proteinName,
      functionText: t.functionText,
      subcellular: t.subcellular,
    }),
  }))

  let inferredFamily: ProteinFamilyKey | null = null
  for (const t of enrichedTargets) {
    if (queryIdSet.has(t.targetId)) {
      inferredFamily = t.family
      break
    }
  }
  if (!inferredFamily && queryText.length >= 3) {
    const f = classifyProteinFamily({ proteinName: queryText, projectName: queryText })
    if (f !== 'soluble_other') inferredFamily = f
  }

  const candidates: PreEvalGateCandidate[] = []

  for (const t of enrichedTargets) {
    const related = projectsByTarget.get(t.targetId) ?? []
    const failureCounts = new Map<string, number>()
    let failedProjectCount = 0
    for (const p of related) {
      if (p.verdict === 'failed') failedProjectCount++
      for (const tag of p.failureTags) {
        failureCounts.set(tag, (failureCounts.get(tag) ?? 0) + 1)
      }
    }
    const topFailures = [...failureCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([tag]) => tag)

    const hasSignal = t.prior.hasPrior || related.length > 0 || topFailures.length > 0
    const isExact = queryIdSet.has(t.targetId)

    let matchType: GateMatchType | null = null
    let matchScore = 0

    if (isExact && hasSignal) {
      matchType = 'exact_uniprot'
      matchScore = 100
    } else if (!isExact && inferredFamily && t.family === inferredFamily && hasSignal) {
      matchType = 'same_family'
      matchScore = 70 + (topFailures.length > 0 ? 10 : 0) + (t.prior.hasPrior ? 8 : 0)
    } else if (!isExact && queryTokens.length > 0 && hasSignal) {
      const hay = `${t.proteinName} ${t.geneNames.join(' ')}`.toLowerCase()
      const hitCount = queryTokens.filter(tok => hay.includes(tok)).length
      if (hitCount > 0) {
        matchType = 'keyword_overlap'
        matchScore = 50 + Math.min(30, hitCount * 15)
      }
    }

    if (!matchType) continue

    const riskLevel: GateRiskLevel =
      t.prior.avoidDetergents.length > 0 || topFailures.length > 0 || failedProjectCount > 0
        ? 'high'
        : t.prior.hasPrior
          ? 'medium'
          : 'info'

    candidates.push({
      targetId: t.targetId,
      proteinName: t.proteinName,
      geneNames: t.geneNames.slice(0, 4),
      family: t.family,
      familyLabel: FAMILY_LABELS[t.family],
      matchType,
      matchScore,
      prior: t.prior,
      riskLevel,
      topFailures,
      warningSummary: buildWarningSummary(t.targetId, matchType, t.prior, topFailures, failedProjectCount),
      relatedProjects: related.slice(0, 3).map(p => ({
        projectId: p.projectId,
        projectCode: p.projectCode,
        stage: p.stage,
        verdict: p.verdict,
        resolutionA: p.resolutionA,
      })),
    })
  }

  const riskOrder: Record<GateRiskLevel, number> = { high: 3, medium: 2, info: 1 }
  candidates.sort(
    (a, b) =>
      b.matchScore - a.matchScore ||
      riskOrder[b.riskLevel] - riskOrder[a.riskLevel] ||
      b.relatedProjects.length - a.relatedProjects.length,
  )

  const matches = candidates.slice(0, 3)
  const highestRisk: GateRiskLevel | 'none' =
    matches.some(m => m.riskLevel === 'high')
      ? 'high'
      : matches.some(m => m.riskLevel === 'medium')
        ? 'medium'
        : matches.length > 0
          ? 'info'
          : 'none'

  return {
    queriedTargetIds,
    inferredFamily,
    inferredFamilyLabel: inferredFamily ? FAMILY_LABELS[inferredFamily] : null,
    hasWarnings: highestRisk === 'high',
    highestRisk,
    matches,
    suggestedConstraintText: buildSuggestedConstraintText(matches),
  }
}
