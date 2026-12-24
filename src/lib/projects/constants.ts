/**
 * 全生命周期项目管理常量定义与模板（前后端共用）。
 */

export const PROJECT_STAGES = [
  { key: 'lead', label: '意向线索', short: '线索', group: '商机评估', progress: 5 },
  { key: 'evaluating', label: '评估中', short: '评估', group: '商机评估', progress: 14 },
  { key: 'contracted', label: '已立项', short: '立项', group: '评估立项', progress: 22 },
  { key: 'construct_design', label: '构建设计', short: '构建', group: '实验执行', progress: 32 },
  { key: 'expression', label: '蛋白表达', short: '表达', group: '实验执行', progress: 46 },
  { key: 'purification', label: '纯化优化', short: '纯化', group: '实验执行', progress: 60 },
  { key: 'cryoem_grid', label: '制样/结晶筛选', short: '制样', group: '实验执行', progress: 74 },
  { key: 'data_collection', label: '数据收集', short: '收数据', group: '结构解析', progress: 86 },
  { key: 'structure_solved', label: '结构解析完成', short: '出结构', group: '结构解析', progress: 94 },
  { key: 'delivered', label: '已交付结题', short: '已交付', group: '结果交付', progress: 100 },
  { key: 'paused', label: '暂停/终止', short: '暂停', group: '其他', progress: 0 },
] as const

export type ProjectStageKey = (typeof PROJECT_STAGES)[number]['key']

export const STAGE_MAP: Record<string, (typeof PROJECT_STAGES)[number]> = Object.fromEntries(
  PROJECT_STAGES.map(s => [s.key, s]),
)

export const CONSTRUCT_STATUSES = [
  { key: 'designing', label: '设计中' },
  { key: 'cloning', label: '克隆构建' },
  { key: 'expressing', label: '表达测试' },
  { key: 'purifying', label: '纯化验证' },
  { key: 'screening', label: '制样/结晶中' },
  { key: 'selected', label: '优选主线' },
  { key: 'dropped', label: '已淘汰' },
] as const

export const CONSTRUCT_STATUS_MAP: Record<string, string> = Object.fromEntries(
  CONSTRUCT_STATUSES.map(s => [s.key, s.label]),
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

export interface ProjectLeadMeta {
  bdOwner?: string | null
  leadSource?: string | null
  estimatedBudget?: string | null
  winProbability?: number | null
  nextFollowUpAt?: string | null
  leadNotes?: string | null
}

export const LEAD_SOURCES = [
  '客户主动咨询',
  '老客户复购',
  'BD 商务拓展',
  '学术会议 / 论坛',
  '合作伙伴推荐',
  'Genius 商机同步',
  '其他',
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

/** 结构生物学实验节点快捷模板（一键填充常用参数框架） */
export const MILESTONE_TEMPLATES: Array<{
  label: string
  stage: ProjectStageKey
  title: string
  status: string
  params: MilestoneParams
  notes: string
}> = [
  {
    label: '表达测试',
    stage: 'expression',
    title: '小试表达与可溶性/增溶筛选',
    status: 'in_progress',
    params: { host: 'HEK293F / Sf9', buffer: '20 mM HEPES pH 7.5, 150 mM NaCl', detergent: '1% DDM + 0.1% CHS' },
    notes: '转染/感染 48–72h 收菌，FSEC/WB 评估表达量与单分散性：',
  },
  {
    label: '亲和+SEC纯化',
    stage: 'purification',
    title: '亲和纯化 + Superose 6 / Superdex 200 SEC',
    status: 'in_progress',
    params: { buffer: '20 mM HEPES pH 7.5, 150 mM NaCl, 1 mM TCEP', detergent: '0.01% GDN', yieldMgPerL: ' mg/L', purityPct: '>90%' },
    notes: 'SEC 出峰体积、SDS-PAGE 纯度与蛋白浓缩稳定性记录：',
  },
  {
    label: '冷冻制样筛选',
    stage: 'cryoem_grid',
    title: '负染 / Cryo-EM 载网制样与冰层筛选',
    status: 'in_progress',
    params: { gridType: 'Quantifoil Au R1.2/1.3 300 mesh', buffer: '样本浓度  mg/mL' },
    notes: 'Vitrobot 4°C 100% 湿度，blot time 3–4s，颗粒分布与优势取向观察：',
  },
  {
    label: '电镜数据收集',
    stage: 'data_collection',
    title: 'Titan Krios 300kV 高分辨数据收集与 2D/3D 分类',
    status: 'in_progress',
    params: { gridType: 'Krios + K3/Falcon4i', resolutionA: '' },
    notes: '总照片数、总电子剂量、像素尺寸、初版 2D class 与 3D 重构 FSC 分辨率：',
  },
  {
    label: '晶体筛选优化',
    stage: 'cryoem_grid',
    title: '初筛结晶条件命中与衍射优化',
    status: 'in_progress',
    params: { buffer: '蛋白浓度 8–12 mg/mL', resolutionA: '' },
    notes: '结晶试剂盒命中条件、晶体形貌、冷冻保护剂与同步辐射衍射分辨率：',
  },
]

/** 计算项目截止日期健康状态（逾期/临期预警；已完成交付的项目不再提示逾期） */
export function computeDueAlert(
  dueDate: string | null | undefined,
  stage: string,
  opts?: { allDelivered?: boolean; progressPct?: number | null },
): {
  level: 'overdue' | 'soon' | 'ok' | 'none'
  label: string
} {
  if (
    !dueDate ||
    stage === 'delivered' ||
    stage === 'paused' ||
    opts?.allDelivered ||
    (opts?.progressPct != null && opts.progressPct >= 100)
  ) {
    return { level: 'none', label: '' }
  }
  const dueTs = Date.parse(`${dueDate}T23:59:59`)
  if (!Number.isFinite(dueTs)) return { level: 'none', label: '' }
  const diffDays = Math.ceil((dueTs - Date.now()) / 86_400_000)
  if (diffDays < 0) {
    return { level: 'overdue', label: `已逾期 ${Math.abs(diffDays)} 天` }
  }
  if (diffDays <= 3) {
    return { level: 'soon', label: diffDays === 0 ? '今日截止' : `剩 ${diffDays} 天` }
  }
  return { level: 'ok', label: `剩 ${diffDays} 天` }
}

export type ProjectBusinessType = 'commercial' | 'self_developed'
export type ProjectBusinessScope = 'all' | ProjectBusinessType

export function parseBusinessScope(raw: string | null | undefined): ProjectBusinessScope {
  if (raw === 'commercial' || raw === 'self_developed') return raw
  return 'all'
}

/** 判定项目属于商业合作（commercial）还是内部自研（self_developed），仅供服务端过滤或前端视图分组 */
export function classifyProjectBusinessType(input: {
  geniusMeta?: { businessType?: string | null } | null
  geniusMetaJson?: string | null
  clientOrg?: string | null
}): ProjectBusinessType {
  if (input.geniusMeta?.businessType === 'self_developed') return 'self_developed'
  if (input.geniusMetaJson) {
    try {
      const parsed = JSON.parse(input.geniusMetaJson) as { businessType?: string | null } | null
      if (parsed?.businessType === 'self_developed') return 'self_developed'
    } catch {
      // ignore malformed json
    }
  }
  if ((input.clientOrg ?? '').trim() === '内部自研') return 'self_developed'
  return 'commercial'
}
