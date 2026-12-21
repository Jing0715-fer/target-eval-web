import type { ScoreReviewInput } from '@/lib/eval/score-llm'
import type { AgentSkill } from '../types'

const MEMBRANE_SKILL: AgentSkill = {
  id: 'membrane-protein',
  name: '膜蛋白结构解析评估技能',
  description: '针对含跨膜螺旋/膜内区蛋白的表达宿主、去垢剂增溶与 Cryo-EM/LCP 决策规则',
  instructions: [
    '1. 膜蛋白优先检索内部 Genius 实测报告与复盘卡，核对同类膜蛋白在 HEK293F/Sf9 表达量及 DDM/CHS、LMNG、GDN 或 Nanodisc 中的均一性表现。',
    '2. 若跨膜区 ≥ 2 且无直接 LCP 晶体先例，X-ray 常规气相扩散成功率偏低，Cryo-EM 通常是主力路线；但若分子量 < 80 kDa 且无大胞外域/复合物伙伴，Cryo-EM 仍面临颗粒对齐困难。',
    '3. 若内部复盘记录过某去垢剂严重聚集或解聚，必须在复核意见中显式提示风险，不得盲目上调评分。',
  ].join('\n'),
}

const SMALL_MW_CRYOEM_SKILL: AgentSkill = {
  id: 'small-mw-cryoem',
  name: '小分子量 Cryo-EM 风险评估技能',
  description: '针对单体分子量偏小（<70 kDa）靶点的电镜对齐瓶颈与增重策略评估',
  instructions: [
    '1. 有效链长 < 650 aa（约 < 70 kDa）且缺乏高聚态或大复合物伙伴时，单颗粒 Cryo-EM 对齐信噪比受限，除非已有直接 Cryo-EM 高分辨先例或明确使用 Fab/Nanobody/Megabody 增重支架。',
    '2. 若同时存在多个高分辨 X-ray 先例（≤ 2.5 Å），应优先强调 X-ray 共晶/浸泡路线的性价比优势。',
  ].join('\n'),
}

const COMPLEX_COEXP_SKILL: AgentSkill = {
  id: 'complex-coexp',
  name: '多亚基与复合物共表达评估技能',
  description: '针对寡聚体、抗体-抗原复合物或明确互作伙伴靶点的稳定性与异质性评估',
  instructions: [
    '1. 存在明确复合物结构支持的互作伙伴或抗体伴侣时，应按复合物整体尺寸评估 Cryo-EM 可行性，不可仅按单体分子量误压低分。',
    '2. 同时关注多亚基化学计量比与构象异质性风险：若伙伴仅为低可信实验证据（无复合物/同源复合物 PDB 支持），不得据此虚增分数。',
  ].join('\n'),
}

const HIGH_PRECEDENT_XRAY_SKILL: AgentSkill = {
  id: 'high-precedent-xray',
  name: '成熟 X-ray 先例靶点复核技能',
  description: '针对已有多个高分辨晶体结构靶点的构象覆盖与配体态差异复核',
  instructions: [
    '1. 当直接高分辨 X-ray 结构（≤ 2.5 Å）充足时，优先检查未覆盖区间与配体结合态是否缺失，而非重复质疑蛋白可表达性。',
    '2. 若客户目标明确涉及新变构口袋或全长膜区，需在复核意见中区分「截短域已有先例」与「全长/新构象难度」。',
  ].join('\n'),
}

/**
 * 按靶点特征渐进式挑选适用的结构生物学评估 Skill（避免大而全 Prompt 稀释注意力）。
 */
export function selectEvalSkills(input: ScoreReviewInput): AgentSkill[] {
  const skills: AgentSkill[] = []

  const tmCount = input.features.filter(
    f => f.type === 'Transmembrane' || f.type === 'Intramembrane',
  ).length
  if (tmCount > 0) {
    skills.push(MEMBRANE_SKILL)
  }

  const effectiveLen = input.complexLengthAa ?? input.sequenceLength
  const isOligomerOrComplex =
    input.oligomer?.category === 'homo-oligomer' ||
    input.oligomer?.category === 'hetero-complex'
  const hasStrongPartner =
    input.complexLengthAa != null ||
    isOligomerOrComplex ||
    (input.interaction?.complexes.length ?? 0) > 0 ||
    Boolean(
      input.interaction?.binaryPartners.some(
        b => b.evidenceLevel === 'complex' || b.evidenceLevel === 'homolog',
      ),
    )

  if (effectiveLen > 0 && effectiveLen < 650 && !hasStrongPartner) {
    skills.push(SMALL_MW_CRYOEM_SKILL)
  }

  if (hasStrongPartner || (input.interaction?.binaryPartners.length ?? 0) > 0) {
    skills.push(COMPLEX_COEXP_SKILL)
  }

  const highResXray = input.directPdbs.filter(
    p => p.isXray && p.resolution != null && p.resolution <= 2.5,
  ).length
  if (highResXray >= 3) {
    skills.push(HIGH_PRECEDENT_XRAY_SKILL)
  }

  return skills
}
