/**
 * TargetOutcome v1.0 客户端安全常量与摘要类型（零 Node/Server 依赖，可安全在 Client Components 中直接导入）。
 */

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
