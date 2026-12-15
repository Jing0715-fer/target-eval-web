/**
 * 全生命周期项目管理常量定义（前后端共用）。
 */

export const PROJECT_STAGES = [
  { key: 'evaluating', label: '评估中', short: '评估', group: '评估立项', color: 'slate' },
  { key: 'contracted', label: '已立项', short: '立项', group: '评估立项', color: 'indigo' },
  { key: 'construct_design', label: '构建设计', short: '构建', group: '实验执行', color: 'blue' },
  { key: 'expression', label: '蛋白表达', short: '表达', group: '实验执行', color: 'cyan' },
  { key: 'purification', label: '纯化优化', short: '纯化', group: '实验执行', color: 'teal' },
  { key: 'cryoem_grid', label: '制样/结晶筛选', short: '制样', group: '实验执行', color: 'violet' },
  { key: 'data_collection', label: '数据收集', short: '收数据', group: '结构解析', color: 'purple' },
  { key: 'structure_solved', label: '结构解析完成', short: '出结构', group: '结构解析', color: 'amber' },
  { key: 'delivered', label: '已交付结题', short: '已交付', group: '结果交付', color: 'emerald' },
  { key: 'paused', label: '暂停/终止', short: '暂停', group: '其他', color: 'rose' },
] as const

export type ProjectStageKey = (typeof PROJECT_STAGES)[number]['key']

export const STAGE_MAP: Record<string, (typeof PROJECT_STAGES)[number]> = Object.fromEntries(
  PROJECT_STAGES.map(s => [s.key, s]),
)

export const MILESTONE_STATUSES = [
  { key: 'planned', label: '计划中' },
  { key: 'in_progress', label: '进行中' },
  { key: 'succeeded', label: '成功' },
  { key: 'failed', label: '失败/踩坑' },
  { key: 'blocked', label: '受阻' },
] as const

export const DELIVERABLE_KINDS = [
  { key: 'eval_report', label: '可行性评估报告' },
  { key: 'construct_plan', label: '构建设计方案' },
  { key: 'protein_qc', label: '蛋白表达纯化质检报告' },
  { key: 'raw_em_data', label: '电镜/衍射原始数据' },
  { key: 'model_pdb_mrc', label: '原子模型与图谱 (PDB/MRC)' },
  { key: 'final_report', label: '结题交付报告' },
  { key: 'other', label: '其他附件' },
] as const

export const DELIVERABLE_STATUSES = [
  { key: 'draft', label: '草稿' },
  { key: 'ready', label: '待交付' },
  { key: 'delivered', label: '已交付' },
  { key: 'accepted', label: '客户已验收' },
] as const

export const PRIORITY_OPTIONS = [
  { key: 'high', label: '高优先' },
  { key: 'normal', label: '常规' },
  { key: 'low', label: '低优先' },
] as const

export interface MilestoneParams {
  constructRange?: string
  vector?: string
  host?: string
  buffer?: string
  detergent?: string
  yieldMgPerL?: string
  purityPct?: string
  gridType?: string
  resolutionA?: string
}
