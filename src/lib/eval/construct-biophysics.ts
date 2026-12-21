/**
 * P5-1：构建体理化参数计算引擎与湿实验克隆交接包导出（纯确定性，无外部依赖）。
 *
 * 基于截短后的精确氨基酸子序列（1-based 闭区间 [startAa, endAa]）计算：
 * - 分子量 MW (kDa)
 * - 理论等电点 pI（ExPASy pKa 集 + 二分法）
 * - 280 nm 摩尔消光系数（还原态 / 氧化态二硫键）及 A280 0.1%（NanoDrop 测浓度直接可用）
 * - GRAVY 疏水性指数（Kyte-Doolittle）
 * - 半胱氨酸数与 N-糖基化位点（N-X-[S/T], X≠P）
 * - 边界切割与表达宿主兼容性风险预警（跨膜段/结构域切入、原核表达糖基化冲突等）
 */
import type { ConstructProposal, SequenceTrackFeature } from '@/lib/agent/construct-designer-agent'

export interface ConstructBiophysics {
  /** 截短后残基长度 */
  lengthAa: number
  /** 平均分子量 (kDa) */
  mwKda: number
  /** 理论等电点 pI */
  theoreticalPi: number
  /** 280 nm 消光系数（全部 Cys 为还原态，M⁻¹·cm⁻¹） */
  extCoeffReduced: number
  /** 280 nm 消光系数（假设成对 Cys 形成二硫键，M⁻¹·cm⁻¹） */
  extCoeffOxidized: number
  /** 1 mg/mL (0.1%) 溶液在 1 cm 光程下的 A280 吸光值（还原态） */
  abs01Percent: number
  /** Kyte-Doolittle 平均疏水性指数（>0 偏疏水，>0.3 强疏水/膜蛋白特征） */
  gravy: number
  /** 半胱氨酸残基数 */
  cysCount: number
  /** N-糖基化基序（N-X-S/T, X≠P）在全长序列中的 1-based 位点 */
  nGlycoSites: number[]
  /** 自动检测的截断边界或宿主兼容性风险提示 */
  boundaryWarnings: string[]
}

export interface ConstructStructure3dMeta {
  source: 'alphafold' | 'pdb'
  label: string
  url: string
  format: 'mmcif' | 'pdb'
  pdbId?: string
  afModelId?: string
}

/** 20 种标准氨基酸残基平均质量（Da，已扣除缩合脱水 18.01528 Da） */
const RESIDUE_MASS_DA: Record<string, number> = {
  A: 71.0788,
  R: 156.1875,
  N: 114.1038,
  D: 115.0886,
  C: 103.1388,
  E: 129.1155,
  Q: 128.1307,
  G: 57.0519,
  H: 137.1411,
  I: 113.1594,
  L: 113.1594,
  K: 128.1741,
  M: 131.1926,
  F: 147.1766,
  P: 97.1167,
  S: 87.0782,
  T: 101.1051,
  W: 186.2132,
  Y: 163.176,
  V: 99.1326,
}

const WATER_MASS_DA = 18.01528
const AVG_UNKNOWN_RESIDUE_DA = 110.0

/** Kyte-Doolittle 疏水性分值 */
const KD_HYDROPATHY: Record<string, number> = {
  I: 4.5,
  V: 4.2,
  L: 3.8,
  F: 2.8,
  C: 2.5,
  M: 1.9,
  A: 1.8,
  G: -0.4,
  T: -0.7,
  S: -0.8,
  W: -0.9,
  Y: -1.3,
  P: -1.6,
  H: -3.2,
  E: -3.5,
  Q: -3.5,
  D: -3.5,
  N: -3.5,
  K: -3.9,
  R: -4.5,
}

/** ExPASy ProtParam 标准 pKa 值 */
const PKA = {
  N_TERM: 8.6,
  C_TERM: 3.6,
  D: 3.9,
  E: 4.1,
  C: 8.5,
  Y: 10.1,
  H: 6.5,
  K: 10.8,
  R: 12.5,
} as const

function netChargeAtPh(counts: Record<string, number>, ph: number): number {
  const pos =
    1 / (1 + Math.pow(10, ph - PKA.N_TERM)) +
    (counts.K ?? 0) / (1 + Math.pow(10, ph - PKA.K)) +
    (counts.R ?? 0) / (1 + Math.pow(10, ph - PKA.R)) +
    (counts.H ?? 0) / (1 + Math.pow(10, ph - PKA.H))

  const neg =
    1 / (1 + Math.pow(10, PKA.C_TERM - ph)) +
    (counts.D ?? 0) / (1 + Math.pow(10, PKA.D - ph)) +
    (counts.E ?? 0) / (1 + Math.pow(10, PKA.E - ph)) +
    (counts.C ?? 0) / (1 + Math.pow(10, PKA.C - ph)) +
    (counts.Y ?? 0) / (1 + Math.pow(10, PKA.Y - ph))

  return pos - neg
}

function estimatePi(counts: Record<string, number>): number {
  let lo = 0.0
  let hi = 14.0
  for (let i = 0; i < 32; i++) {
    const mid = (lo + hi) / 2
    const charge = netChargeAtPh(counts, mid)
    if (charge > 0) {
      lo = mid
    } else {
      hi = mid
    }
  }
  return Math.round(((lo + hi) / 2) * 100) / 100
}

/**
 * 计算单个构建体的理化性质与边界/宿主风险提示。
 * 当序列为空或区间越界时安全钳制到有效范围；若子序列为空返回 null。
 */
export function computeConstructBiophysics(
  fullSequence: string,
  startAa: number,
  endAa: number,
  features: SequenceTrackFeature[] = [],
  host?: string,
): ConstructBiophysics | null {
  const clean = (fullSequence || '').toUpperCase().replace(/[^A-Z]/g, '')
  if (!clean) return null

  const lo = Math.max(1, Math.min(clean.length, Math.round(startAa)))
  const hi = Math.max(lo, Math.min(clean.length, Math.round(endAa)))
  const sub = clean.slice(lo - 1, hi)
  if (!sub.length) return null

  const counts: Record<string, number> = {}
  let massDa = WATER_MASS_DA
  let kdSum = 0
  let kdCount = 0

  for (let i = 0; i < sub.length; i++) {
    const aa = sub[i]
    counts[aa] = (counts[aa] ?? 0) + 1
    massDa += RESIDUE_MASS_DA[aa] ?? AVG_UNKNOWN_RESIDUE_DA
    if (aa in KD_HYDROPATHY) {
      kdSum += KD_HYDROPATHY[aa]
      kdCount += 1
    }
  }

  const nW = counts.W ?? 0
  const nY = counts.Y ?? 0
  const nC = counts.C ?? 0
  const extCoeffReduced = nW * 5500 + nY * 1490
  const extCoeffOxidized = extCoeffReduced + Math.floor(nC / 2) * 125
  const mwKda = Math.round((massDa / 1000) * 100) / 100
  const abs01Percent = massDa > 0 ? Math.round((extCoeffReduced / massDa) * 1000) / 1000 : 0
  const gravy = kdCount > 0 ? Math.round((kdSum / kdCount) * 1000) / 1000 : 0
  const theoreticalPi = estimatePi(counts)

  // 扫描 N-糖基化基序 N-X-[S/T] (X != P)
  const nGlycoSites: number[] = []
  for (let i = 0; i <= sub.length - 3; i++) {
    if (sub[i] === 'N' && sub[i + 1] !== 'P' && (sub[i + 2] === 'S' || sub[i + 2] === 'T')) {
      nGlycoSites.push(lo + i)
    }
  }

  // 边界切割与宿主兼容性预警
  const boundaryWarnings: string[] = []
  for (const feat of features) {
    if (feat.type === 'tm') {
      const cutsStart = lo > feat.begin && lo < feat.end
      const cutsEnd = hi > feat.begin && hi < feat.end
      if (cutsStart || cutsEnd) {
        boundaryWarnings.push(`边界切入跨膜段 ${feat.begin}–${feat.end} aa（${feat.label}），建议外扩或整段切除`)
      }
    } else if (feat.type === 'domain') {
      const span = feat.end - feat.begin + 1
      if (span >= 30) {
        const cutsStart = lo > feat.begin + 3 && lo < feat.end - 3
        const cutsEnd = hi > feat.begin + 3 && hi < feat.end - 3
        if (cutsStart || cutsEnd) {
          boundaryWarnings.push(`边界切入结构域 ${feat.label} (${feat.begin}–${feat.end} aa)，可能破坏折叠`)
        }
      }
    }
  }

  const isEcoli = Boolean(host && /e\.?\s*coli|大肠杆菌|原核/i.test(host))
  if (isEcoli && nGlycoSites.length >= 2) {
    boundaryWarnings.push(`含 ${nGlycoSites.length} 个 N-糖基化基序但选用原核宿主，存在折叠/溶解度风险`)
  }
  if (isEcoli && nC >= 4) {
    boundaryWarnings.push(`含 ${nC} 个半胱氨酸，E. coli 表达建议使用 SHuffle/Origami 氧化性菌株或改真核宿主`)
  }
  if (gravy > 0.3) {
    boundaryWarnings.push(`GRAVY=${gravy.toFixed(2)}（强疏水），纯化需匹配去垢剂/纳米盘体系`)
  }

  return {
    lengthAa: sub.length,
    mwKda,
    theoreticalPi,
    extCoeffReduced,
    extCoeffOxidized,
    abs01Percent,
    gravy,
    cysCount: nC,
    nGlycoSites,
    boundaryWarnings: boundaryWarnings.slice(0, 4),
  }
}

function csvCell(v: string | number | null | undefined): string {
  const s = v == null ? '' : String(v)
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`
  }
  return s
}

/**
 * 导出湿实验克隆交接 CSV（带 UTF-8 BOM，Excel 双击直开不乱码）。
 */
export function formatConstructHandoverCsv(
  targetLabel: string,
  constructs: ConstructProposal[],
  biophysicsList: Array<ConstructBiophysics | null>,
): string {
  const headers = [
    'Target',
    'Construct Name',
    'Residue Range',
    'Length (aa)',
    'MW (kDa)',
    'Theoretical pI',
    'Ext Coeff 280nm Reduced (M-1 cm-1)',
    'A280 0.1% (1 mg/mL)',
    'GRAVY',
    'Cys Count',
    'N-Glyco Sites',
    'Method',
    'Host',
    'Vector',
    'Tag',
    'Mutation',
    'Detergent / Buffer',
    'Boundary Warnings',
    'Rationale',
  ]

  const rows = constructs.map((c, idx) => {
    const bio = biophysicsList[idx] ?? null
    return [
      targetLabel,
      c.name,
      `${c.startAa}-${c.endAa}`,
      bio?.lengthAa ?? c.endAa - c.startAa + 1,
      bio?.mwKda ?? c.expectedKda ?? '',
      bio?.theoreticalPi ?? '',
      bio?.extCoeffReduced ?? '',
      bio?.abs01Percent ?? '',
      bio?.gravy ?? '',
      bio?.cysCount ?? '',
      bio?.nGlycoSites.length ? bio.nGlycoSites.map(s => `N${s}`).join('; ') : 'None',
      c.targetMethod,
      c.host,
      c.vector,
      c.tag,
      c.mutation ?? '',
      c.detergentOrBuffer ?? '',
      bio?.boundaryWarnings.join(' | ') ?? '',
      c.rationale,
    ]
      .map(csvCell)
      .join(',')
  })

  return `\uFEFF${[headers.map(csvCell).join(','), ...rows].join('\r\n')}\r\n`
}

/**
 * 导出湿实验克隆交接 Markdown 清单（可直接贴入 ELN / 飞书 / 钉钉）。
 */
export function formatConstructHandoverMarkdown(
  targetLabel: string,
  strategySummary: string,
  constructs: ConstructProposal[],
  biophysicsList: Array<ConstructBiophysics | null>,
): string {
  const lines: string[] = [
    `# 湿实验构建体克隆交接单 — ${targetLabel}`,
    '',
    `> **总体策略**：${strategySummary}`,
    '',
    '| 构建体 | 残基区间 | 长度 | MW (kDa) | pI | A280 (0.1%) | GRAVY | Cys / N-Glyco | 宿主 / 载体 / 标签 | 风险提示 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ]

  constructs.forEach((c, idx) => {
    const bio = biophysicsList[idx] ?? null
    const len = bio?.lengthAa ?? c.endAa - c.startAa + 1
    const mw = bio ? bio.mwKda.toFixed(2) : c.expectedKda != null ? c.expectedKda.toFixed(1) : '—'
    const pi = bio ? bio.theoreticalPi.toFixed(2) : '—'
    const a280 = bio ? bio.abs01Percent.toFixed(3) : '—'
    const gravy = bio ? bio.gravy.toFixed(2) : '—'
    const cysGlyco = bio ? `${bio.cysCount} Cys / ${bio.nGlycoSites.length} Glyco` : '—'
    const expr = `${c.host} / ${c.vector} / ${c.tag}`
    const warn = bio?.boundaryWarnings.length ? bio.boundaryWarnings.join('；') : '无'
    lines.push(
      `| ${c.name} | ${c.startAa}–${c.endAa} aa | ${len} aa | ${mw} | ${pi} | ${a280} | ${gravy} | ${cysGlyco} | ${expr} | ${warn} |`,
    )
  })

  lines.push('', '## 构建体设计依据与纯化体系', '')
  constructs.forEach((c, idx) => {
    const bio = biophysicsList[idx] ?? null
    lines.push(`### ${idx + 1}. ${c.name} (${c.startAa}–${c.endAa} aa, ${c.targetMethod})`)
    lines.push(`- **表达配置**：宿主 \`${c.host}\` · 载体 \`${c.vector}\` · 标签 \`${c.tag}\`${c.mutation ? ` · 突变 \`${c.mutation}\`` : ''}`)
    if (bio) {
      lines.push(
        `- **理化参数**：MW ${bio.mwKda.toFixed(2)} kDa · pI ${bio.theoreticalPi.toFixed(2)} · ε280(还原/氧化) ${bio.extCoeffReduced}/${bio.extCoeffOxidized} M⁻¹cm⁻¹ · A280(0.1%) ${bio.abs01Percent.toFixed(3)} · GRAVY ${bio.gravy.toFixed(2)}`,
      )
    }
    if (c.detergentOrBuffer) lines.push(`- **缓冲/去垢剂建议**：${c.detergentOrBuffer}`)
    lines.push(`- **设计依据**：${c.rationale}`)
    if (bio?.boundaryWarnings.length) {
      lines.push(`- **边界/宿主预警**：${bio.boundaryWarnings.join('；')}`)
    }
    lines.push('')
  })

  return lines.join('\n')
}
