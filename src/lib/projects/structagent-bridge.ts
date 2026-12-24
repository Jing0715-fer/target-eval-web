/**
 * Phase 23B — StructAgent / SMART-L4 先验任务包转换器（纯逻辑，零 DB/Node 依赖）
 *
 * 将项目脱敏先验契约（ProjectOutcomeContractExport）与蛋白家族分类转换为
 * StructAgent 自动化 Cryo-EM SPA 工作流可直接消费的 `structagent-prior-pack.v1` JSON。
 *
 * 安全红线：
 * - 严格白名单字段，绝不包含 clientOrg、clientContact、sharePasscode 或本地绝对路径。
 */
import {
  PROTEIN_FAMILY_DEFS,
  classifyProteinFamily,
  type ProteinFamilyKey,
} from './center-playbook-matrix'
import type {
  ExportedConstructContract,
  ProjectOutcomeContractExport,
} from './outcome-integration'

export const STRUCTAGENT_PRIOR_PACK_VERSION = 'structagent-prior-pack.v1' as const

export interface StructAgentSpaPriors {
  /** 是否属于膜蛋白体系（提示 StructAgent 开启胶束/纳米盘掩膜对齐保护） */
  membraneMicelleGuard: boolean
  /** 建议的 Box Size 策略描述 */
  recommendedBoxPolicy: 'membrane_extended' | 'compact_soluble' | 'complex_wide'
  /** 目标交付分辨率参考（Å） */
  suggestedResolutionTargetA: number
  /** 建议关注的 200kV 筛网轮次预算 */
  expectedScreeningRounds: number
  /** 历史观测到的优选表达宿主 */
  preferredHosts: string[]
  /** 历史观测到的优选去垢剂/膜体系 */
  preferredDetergents: string[]
  /** 需在自动化 QC / 分类中重点警惕的历史失败标签 */
  avoidFailureTags: string[]
  /** 中心历史同靶点实测样本数 */
  historicalOutcomeCount: number
}

export interface StructAgentPriorPackV1 {
  schemaVersion: typeof STRUCTAGENT_PRIOR_PACK_VERSION
  exportedAt: string
  project: {
    id: string
    code: string
    geniusCode: string | null
    name: string
    stage: string
    methodGoal: string | null
    targetIds: string[]
    family: ProteinFamilyKey
    familyLabel: string
    isMembrane: boolean
  }
  spaPriors: StructAgentSpaPriors
  activeConstructs: ExportedConstructContract[]
  callback: {
    ingestEndpoint: '/api/integrations/outcomes/ingest'
    sourceSystem: 'struct_agent'
    requiresBearerEnv: 'INTEGRATION_API_TOKEN'
  }
}

export interface BuildStructAgentPackOptions {
  /** 历史非撤销实测回流中提取的失败标签 */
  observedFailureTags?: string[]
  /** 历史非撤销实测回流中提取的偏好宿主 */
  observedHosts?: string[]
  /** 历史非撤销实测回流中提取的偏好去垢剂 */
  observedDetergents?: string[]
  /** 历史非撤销实测样本数 */
  historicalOutcomeCount?: number
  /** 可选覆盖的家族判定 */
  familyOverride?: ProteinFamilyKey
}

function dedupeTrim(items: string[] | undefined, limit = 8): string[] {
  if (!items || items.length === 0) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of items) {
    const val = raw.trim()
    if (!val) continue
    const key = val.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(val.slice(0, 64))
    if (out.length >= limit) break
  }
  return out
}

export function buildStructAgentPriorPack(
  contract: ProjectOutcomeContractExport,
  opts?: BuildStructAgentPackOptions,
): StructAgentPriorPackV1 {
  const family: ProteinFamilyKey =
    opts?.familyOverride ??
    classifyProteinFamily({
      proteinName: contract.project.name,
      projectName: contract.project.name,
      subcellular: [],
    })

  const familyDef =
    PROTEIN_FAMILY_DEFS.find(f => f.key === family) ??
    PROTEIN_FAMILY_DEFS[PROTEIN_FAMILY_DEFS.length - 1]

  const isMembrane = familyDef.isMembrane
  const recommendedBoxPolicy: StructAgentSpaPriors['recommendedBoxPolicy'] = isMembrane
    ? 'membrane_extended'
    : family === 'nucleic_complex' || family === 'antibody_immune'
      ? 'complex_wide'
      : 'compact_soluble'

  const suggestedResolutionTargetA = isMembrane ? 3.2 : 2.8
  const expectedScreeningRounds = isMembrane ? 3 : 2

  const activeConstructs = contract.constructs.filter(
    c => (c.status ?? '').toLowerCase() !== 'dropped',
  )

  const constructHosts = activeConstructs
    .map(c => c.host ?? '')
    .filter(Boolean)

  const preferredHosts = dedupeTrim([...(opts?.observedHosts ?? []), ...constructHosts], 6)
  const preferredDetergents = dedupeTrim(opts?.observedDetergents, 6)
  const avoidFailureTags = dedupeTrim(opts?.observedFailureTags, 8)

  return {
    schemaVersion: STRUCTAGENT_PRIOR_PACK_VERSION,
    exportedAt: new Date().toISOString(),
    project: {
      id: contract.project.id,
      code: contract.project.code,
      geniusCode: contract.project.geniusCode,
      name: contract.project.name,
      stage: contract.project.stage,
      methodGoal: contract.project.methodGoal,
      targetIds: [...contract.project.targetIds],
      family: familyDef.key,
      familyLabel: familyDef.label,
      isMembrane,
    },
    spaPriors: {
      membraneMicelleGuard: isMembrane,
      recommendedBoxPolicy,
      suggestedResolutionTargetA,
      expectedScreeningRounds,
      preferredHosts,
      preferredDetergents,
      avoidFailureTags,
      historicalOutcomeCount: Math.max(0, Math.floor(opts?.historicalOutcomeCount ?? 0)),
    },
    activeConstructs,
    callback: {
      ingestEndpoint: '/api/integrations/outcomes/ingest',
      sourceSystem: 'struct_agent',
      requiresBearerEnv: 'INTEGRATION_API_TOKEN',
    },
  }
}
