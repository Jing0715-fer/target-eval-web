/**
 * Phase 15A — 电镜中心「蛋白家族 × 表达宿主 × 去垢剂」实测胜率热力图统计引擎（纯逻辑，零 DB 依赖）
 *
 * 复用历史项目里程碑（ProjectMilestone）、实测回流（TargetOutcome / KbChunk）与构建体状态，
 * 在不改动数据库 Schema、不泄露客户敏感信息的前提下，输出三维交叉实测胜率矩阵与推荐/避坑规则。
 */

export const PROTEIN_FAMILY_DEFS = [
  { key: 'gpcr', label: 'GPCR 受体', isMembrane: true },
  { key: 'ion_channel', label: '离子通道', isMembrane: true },
  { key: 'transporter', label: '转运体 / 泵', isMembrane: true },
  { key: 'membrane_other', label: '其他膜蛋白', isMembrane: true },
  { key: 'kinase_enzyme', label: '激酶 / 酶类', isMembrane: false },
  { key: 'antibody_immune', label: '抗体 / 免疫复合物', isMembrane: false },
  { key: 'nucleic_complex', label: '核酸 / 转录复合物', isMembrane: false },
  { key: 'soluble_other', label: '可溶蛋白 / 其他', isMembrane: false },
] as const

export type ProteinFamilyKey = (typeof PROTEIN_FAMILY_DEFS)[number]['key']

export const HOST_BUCKET_DEFS = [
  { key: 'hek293', label: 'HEK293 / 哺乳动物' },
  { key: 'sf9', label: 'Sf9 / 昆虫细胞' },
  { key: 'ecoli', label: 'E. coli 原核' },
  { key: 'yeast_cellfree', label: '酵母 / 无细胞' },
  { key: 'other', label: '其他宿主' },
] as const

export type HostBucketKey = (typeof HOST_BUCKET_DEFS)[number]['key']

export const DETERGENT_BUCKET_DEFS = [
  { key: 'lmng_chs', label: 'LMNG / CHS' },
  { key: 'gdn', label: 'GDN' },
  { key: 'ddm_chs', label: 'DDM / CHS' },
  { key: 'digitonin', label: 'Digitonin' },
  { key: 'nanodisc', label: 'Nanodisc / MSP' },
  { key: 'amphipol', label: 'Amphipol / SMA' },
  { key: 'soluble_free', label: '无去垢剂（可溶）' },
  { key: 'other', label: '其他去垢剂' },
] as const

export type DetergentBucketKey = (typeof DETERGENT_BUCKET_DEFS)[number]['key']

export type MatrixViewMode = 'family_host' | 'family_detergent' | 'host_detergent'

export type SampleVerdict = 'success' | 'partial' | 'failed'

export interface PlaybookSampleInput {
  projectId: string
  projectCode: string
  projectName: string
  targetId?: string | null
  family: ProteinFamilyKey
  stage: string
  verdict: SampleVerdict
  host?: string | null
  detergent?: string | null
  yieldMgPerL?: number | null
  resolutionA?: number | null
  failureTags?: string[]
  source: 'milestone' | 'outcome' | 'construct'
  recordedAt?: string | null
}

export interface MatrixAxisItem {
  key: string
  label: string
  totalSamples: number
}

export interface MatrixSampleProjectRef {
  projectId: string
  projectCode: string
  stage: string
  verdict: SampleVerdict
  resolutionA: number | null
}

export interface MatrixCellStats {
  rowKey: string
  colKey: string
  sampleCount: number
  projectCount: number
  successCount: number
  partialCount: number
  failedCount: number
  winRatePct: number
  lowConfidence: boolean
  medianResolutionA: number | null
  bestResolutionA: number | null
  avgYieldMgPerL: number | null
  topFailures: Array<{ tag: string; count: number }>
  sampleProjects: MatrixSampleProjectRef[]
}

export interface PlaybookRecommendation {
  kind: 'best_practice' | 'caution'
  family: ProteinFamilyKey
  familyLabel: string
  host: HostBucketKey | null
  hostLabel: string | null
  detergent: DetergentBucketKey | null
  detergentLabel: string | null
  sampleCount: number
  winRatePct: number
  medianResolutionA: number | null
  summary: string
}

export interface CenterPlaybookMatrixResult {
  generatedAt: string
  mode: MatrixViewMode
  familyFilter: ProteinFamilyKey | 'all'
  minSamples: number
  coverage: {
    totalSamples: number
    totalProjects: number
    classifiedFamilies: number
    withResolutionCount: number
  }
  rows: MatrixAxisItem[]
  cols: MatrixAxisItem[]
  cells: MatrixCellStats[]
  recommendations: PlaybookRecommendation[]
}

const FAMILY_LABEL_MAP: Record<ProteinFamilyKey, string> = Object.fromEntries(
  PROTEIN_FAMILY_DEFS.map(d => [d.key, d.label]),
) as Record<ProteinFamilyKey, string>

const FAMILY_MEMBRANE_SET = new Set<ProteinFamilyKey>(
  PROTEIN_FAMILY_DEFS.filter(d => d.isMembrane).map(d => d.key),
)

const HOST_LABEL_MAP: Record<HostBucketKey, string> = Object.fromEntries(
  HOST_BUCKET_DEFS.map(d => [d.key, d.label]),
) as Record<HostBucketKey, string>

const DETERGENT_LABEL_MAP: Record<DetergentBucketKey, string> = Object.fromEntries(
  DETERGENT_BUCKET_DEFS.map(d => [d.key, d.label]),
) as Record<DetergentBucketKey, string>

/**
 * 基于 UniProt 注释或项目名进行确定性蛋白家族归类。
 */
export function classifyProteinFamily(input: {
  proteinName?: string | null
  functionText?: string | null
  subcellular?: string[] | null
  projectName?: string | null
}): ProteinFamilyKey {
  const titleText = `${input.proteinName ?? ''} ${input.projectName ?? ''}`.toLowerCase()
  const fullText = `${titleText} ${input.functionText ?? ''} ${(input.subcellular ?? []).join(' ')}`.toLowerCase()

  if (/\b(gpcr|g-protein coupled|g protein-coupled|7tm|rhodopsin|adrenergic|dopamine receptor|cannabinoid|chemokine receptor|muscarinic|opioid receptor|frizzled|adhesion g)\b|g蛋白偶联/.test(fullText)) {
    return 'gpcr'
  }
  if (/\b(ion channel|calcium channel|sodium channel|potassium channel|chloride channel|trp[vcmab]\d|nav\d|cav\d|kv\d|kir\d|piezo|tmc\d|nmda|ampa|gaba|nicotinic|p2x|connexin|pannexin|ryanodine|ip3r|orai|anoctamin)\b|离子通道/.test(fullText)) {
    return 'ion_channel'
  }
  if (/\b(transporter|symporter|antiporter|exchanger|abc[a-g]\d|slc\d|atpase|proton pump|efflux pump|permease|flippase|scramblase|solute carrier)\b|转运体|外排泵/.test(fullText)) {
    return 'transporter'
  }
  if (/\b(antibody|fab\b|scfv|nanobody|vhh|immunoglobulin|igg|t-cell receptor|tcr\b|mhc\b|pd-1|pd-l1|ctla-4|interleukin|cytokine receptor|fc receptor)\b|抗体|纳米抗体|免疫/.test(titleText)) {
    return 'antibody_immune'
  }
  if (/\b(rna polymerase|dna polymerase|ribosom|spliceosom|nucleosom|helicase|topoisomerase|crispr|cas\d|transcription factor|chromatin|histone|telomerase)\b|聚合酶|核糖体|剪接体|转录/.test(fullText)) {
    return 'nucleic_complex'
  }
  if (/\b(kinase|phosphatase|protease|peptidase|hydrolase|dehydrogenase|transferase|ligase|synthase|reductase|oxidase|ubiquitin|e3 ligase|deubiquitinase|methyltransferase|acetyltransferase|isomerase)\b|激酶|蛋白酶|磷酸酶/.test(titleText)) {
    return 'kinase_enzyme'
  }
  if (/\b(transmembrane|integral component of membrane|multi-pass membrane|single-pass membrane|plasma membrane|membrane protein|receptor tyrosine kinase)\b|跨膜|膜蛋白/.test(fullText)) {
    return 'membrane_other'
  }
  return 'soluble_other'
}

/**
 * 将自由填写的表达宿主字符串归一化到 5 个标准桶。
 */
export function normalizeHostBucket(raw: string | null | undefined): HostBucketKey | null {
  const s = (raw ?? '').trim().toLowerCase()
  if (!s) return null
  if (/hek|293|expi293|expicho|cho\b|mammalian|bacmam|cos-7|hela|哺乳/.test(s)) return 'hek293'
  if (/sf9|sf21|hi5|high\s*five|insect|baculovirus|t\.?\s*ni|昆虫|杆状病毒/.test(s)) return 'sf9'
  if (/e\.?\s*coli|bl21|rosetta|origami|arctic|tuner|c41|c43|shuffl|大肠|原核/.test(s)) return 'ecoli'
  if (/yeast|pichia|saccharomyces|komagataella|cell[- ]?free|cfps|酵母|无细胞/.test(s)) return 'yeast_cellfree'
  return 'other'
}

/**
 * 将自由填写的去垢剂/膜体系字符串归一化到 8 个标准桶。
 */
export function normalizeDetergentBucket(
  raw: string | null | undefined,
  opts?: { family?: ProteinFamilyKey },
): DetergentBucketKey | null {
  const s = (raw ?? '').trim().toLowerCase()
  if (!s) {
    if (opts?.family && !FAMILY_MEMBRANE_SET.has(opts.family)) {
      return 'soluble_free'
    }
    return null
  }
  if (/^(none|no detergent|detergent[- ]?free|soluble|buffer only|无|不含|可溶)$/.test(s)) {
    return 'soluble_free'
  }
  if (/nanodisc|msp\d|msp1|msp2|saposin|peptidisc|脂质纳米盘|纳米盘/.test(s)) return 'nanodisc'
  if (/amphipol|a8-35|pmal|sma\b|smalp|dibma|两亲聚合物/.test(s)) return 'amphipol'
  if (/lmng|mng-3|lauryl maltose neopentyl/.test(s)) return 'lmng_chs'
  if (/\bgdn\b|glyco-?diosgenin/.test(s)) return 'gdn'
  if (/digitonin|洋地黄皂苷/.test(s)) return 'digitonin'
  if (/\bddm\b|dodecyl[- ]?maltoside|dm\b/.test(s)) return 'ddm_chs'
  return 'other'
}

function computeMedian(values: number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  const med = sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
  return Math.round(med * 100) / 100
}

function computeAverage(values: number[]): number | null {
  if (values.length === 0) return null
  const sum = values.reduce((acc, v) => acc + v, 0)
  return Math.round((sum / values.length) * 100) / 100
}

interface CellAccumulator {
  rowKey: string
  colKey: string
  samples: PlaybookSampleInput[]
  projects: Set<string>
  successCount: number
  partialCount: number
  failedCount: number
  resolutions: number[]
  yields: number[]
  failureCounts: Map<string, number>
}

function summarizeCell(acc: CellAccumulator): MatrixCellStats {
  const total = acc.samples.length
  // partial 计 0.5 权重，避免把部分达标等同于完全失败或完全成功
  const weightedSuccess = acc.successCount + acc.partialCount * 0.5
  const winRatePct = total > 0 ? Math.round((weightedSuccess / total) * 100) : 0

  const topFailures = [...acc.failureCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 2)
    .map(([tag, count]) => ({ tag, count }))

  const seenProject = new Set<string>()
  const sampleProjects: MatrixSampleProjectRef[] = []
  for (const s of acc.samples) {
    if (seenProject.has(s.projectId)) continue
    seenProject.add(s.projectId)
    sampleProjects.push({
      projectId: s.projectId,
      projectCode: s.projectCode,
      stage: s.stage,
      verdict: s.verdict,
      resolutionA: typeof s.resolutionA === 'number' && Number.isFinite(s.resolutionA) ? s.resolutionA : null,
    })
    if (sampleProjects.length >= 6) break
  }

  return {
    rowKey: acc.rowKey,
    colKey: acc.colKey,
    sampleCount: total,
    projectCount: acc.projects.size,
    successCount: acc.successCount,
    partialCount: acc.partialCount,
    failedCount: acc.failedCount,
    winRatePct,
    lowConfidence: total < 3,
    medianResolutionA: computeMedian(acc.resolutions),
    bestResolutionA: acc.resolutions.length > 0 ? Math.round(Math.min(...acc.resolutions) * 100) / 100 : null,
    avgYieldMgPerL: computeAverage(acc.yields),
    topFailures,
    sampleProjects,
  }
}

/**
 * 构建电镜中心「蛋白家族 × 表达宿主 × 去垢剂」实测胜率热力图与自动推荐规则。
 */
export function buildCenterPlaybookMatrix(
  rawSamples: PlaybookSampleInput[],
  opts?: {
    mode?: MatrixViewMode
    familyFilter?: ProteinFamilyKey | 'all'
    minSamples?: number
    generatedAt?: string
  },
): CenterPlaybookMatrixResult {
  const mode: MatrixViewMode = opts?.mode ?? 'family_host'
  const familyFilter: ProteinFamilyKey | 'all' = opts?.familyFilter ?? 'all'
  const minSamples = Math.max(1, Math.min(20, Math.floor(opts?.minSamples ?? 1)))
  const generatedAt = opts?.generatedAt ?? new Date().toISOString()

  const filtered =
    familyFilter === 'all'
      ? rawSamples
      : rawSamples.filter(s => s.family === familyFilter)

  const cellMap = new Map<string, CellAccumulator>()
  const rowCounts = new Map<string, number>()
  const colCounts = new Map<string, number>()
  const allProjects = new Set<string>()
  const activeFamilies = new Set<ProteinFamilyKey>()
  let withResolutionCount = 0

  // 同时构建 (family, host, detergent) 三维组合池，用于自动生成中心推荐与避坑规则
  const comboMap = new Map<
    string,
    {
      family: ProteinFamilyKey
      host: HostBucketKey | null
      detergent: DetergentBucketKey | null
      acc: CellAccumulator
    }
  >()

  for (const sample of filtered) {
    const hostBucket = normalizeHostBucket(sample.host)
    const detergentBucket = normalizeDetergentBucket(sample.detergent, { family: sample.family })

    let rowKey: string | null = null
    let colKey: string | null = null

    if (mode === 'family_host') {
      rowKey = sample.family
      colKey = hostBucket
    } else if (mode === 'family_detergent') {
      rowKey = sample.family
      colKey = detergentBucket
    } else {
      rowKey = hostBucket
      colKey = detergentBucket
    }

    if (rowKey && colKey) {
      allProjects.add(sample.projectId)
      activeFamilies.add(sample.family)
      if (typeof sample.resolutionA === 'number' && Number.isFinite(sample.resolutionA)) {
        withResolutionCount++
      }

      rowCounts.set(rowKey, (rowCounts.get(rowKey) ?? 0) + 1)
      colCounts.set(colKey, (colCounts.get(colKey) ?? 0) + 1)

      const cellKey = `${rowKey}::${colKey}`
      let acc = cellMap.get(cellKey)
      if (!acc) {
        acc = {
          rowKey,
          colKey,
          samples: [],
          projects: new Set(),
          successCount: 0,
          partialCount: 0,
          failedCount: 0,
          resolutions: [],
          yields: [],
          failureCounts: new Map(),
        }
        cellMap.set(cellKey, acc)
      }
      pushSampleIntoAcc(acc, sample)
    }

    if (hostBucket || detergentBucket) {
      const comboKey = `${sample.family}::${hostBucket ?? '_'}::${detergentBucket ?? '_'}`
      let combo = comboMap.get(comboKey)
      if (!combo) {
        combo = {
          family: sample.family,
          host: hostBucket,
          detergent: detergentBucket,
          acc: {
            rowKey: sample.family,
            colKey: `${hostBucket ?? ''}/${detergentBucket ?? ''}`,
            samples: [],
            projects: new Set(),
            successCount: 0,
            partialCount: 0,
            failedCount: 0,
            resolutions: [],
            yields: [],
            failureCounts: new Map(),
          },
        }
        comboMap.set(comboKey, combo)
      }
      pushSampleIntoAcc(combo.acc, sample)
    }
  }

  const cells = [...cellMap.values()]
    .map(summarizeCell)
    .filter(c => c.sampleCount >= minSamples)
    .sort((a, b) => b.sampleCount - a.sampleCount || b.winRatePct - a.winRatePct)

  const activeRowSet = new Set(cells.map(c => c.rowKey))
  const activeColSet = new Set(cells.map(c => c.colKey))

  const rowOrder =
    mode === 'host_detergent'
      ? HOST_BUCKET_DEFS.map(d => ({ key: d.key as string, label: d.label }))
      : PROTEIN_FAMILY_DEFS.map(d => ({ key: d.key as string, label: d.label }))

  const colOrder =
    mode === 'family_host'
      ? HOST_BUCKET_DEFS.map(d => ({ key: d.key as string, label: d.label }))
      : DETERGENT_BUCKET_DEFS.map(d => ({ key: d.key as string, label: d.label }))

  const rows: MatrixAxisItem[] = rowOrder
    .filter(item => activeRowSet.has(item.key))
    .map(item => ({ ...item, totalSamples: rowCounts.get(item.key) ?? 0 }))

  const cols: MatrixAxisItem[] = colOrder
    .filter(item => activeColSet.has(item.key))
    .map(item => ({ ...item, totalSamples: colCounts.get(item.key) ?? 0 }))

  const recommendations = buildRecommendations(comboMap)

  return {
    generatedAt,
    mode,
    familyFilter,
    minSamples,
    coverage: {
      totalSamples: cells.reduce((sum, c) => sum + c.sampleCount, 0),
      totalProjects: allProjects.size,
      classifiedFamilies: activeFamilies.size,
      withResolutionCount,
    },
    rows,
    cols,
    cells,
    recommendations,
  }
}

function pushSampleIntoAcc(acc: CellAccumulator, sample: PlaybookSampleInput): void {
  acc.samples.push(sample)
  acc.projects.add(sample.projectId)
  if (sample.verdict === 'success') acc.successCount++
  else if (sample.verdict === 'partial') acc.partialCount++
  else acc.failedCount++

  if (typeof sample.resolutionA === 'number' && Number.isFinite(sample.resolutionA) && sample.resolutionA >= 0.8 && sample.resolutionA <= 25) {
    acc.resolutions.push(sample.resolutionA)
  }
  if (typeof sample.yieldMgPerL === 'number' && Number.isFinite(sample.yieldMgPerL) && sample.yieldMgPerL >= 0) {
    acc.yields.push(sample.yieldMgPerL)
  }
  for (const tag of sample.failureTags ?? []) {
    const clean = tag.trim()
    if (clean) acc.failureCounts.set(clean, (acc.failureCounts.get(clean) ?? 0) + 1)
  }
}

function buildRecommendations(
  comboMap: Map<
    string,
    {
      family: ProteinFamilyKey
      host: HostBucketKey | null
      detergent: DetergentBucketKey | null
      acc: CellAccumulator
    }
  >,
): PlaybookRecommendation[] {
  const candidates = [...comboMap.values()]
    .map(entry => ({
      ...entry,
      stats: summarizeCell(entry.acc),
    }))
    .filter(c => c.stats.sampleCount >= 3)

  const bestPractices = candidates
    .filter(c => c.stats.winRatePct >= 70)
    .sort((a, b) => b.stats.winRatePct - a.stats.winRatePct || b.stats.sampleCount - a.stats.sampleCount)
    .slice(0, 4)
    .map(c => formatRecommendation('best_practice', c))

  const cautions = candidates
    .filter(c => c.stats.winRatePct <= 45)
    .sort((a, b) => a.stats.winRatePct - b.stats.winRatePct || b.stats.sampleCount - a.stats.sampleCount)
    .slice(0, 3)
    .map(c => formatRecommendation('caution', c))

  return [...bestPractices, ...cautions]
}

function formatRecommendation(
  kind: 'best_practice' | 'caution',
  entry: {
    family: ProteinFamilyKey
    host: HostBucketKey | null
    detergent: DetergentBucketKey | null
    stats: MatrixCellStats
  },
): PlaybookRecommendation {
  const familyLabel = FAMILY_LABEL_MAP[entry.family]
  const hostLabel = entry.host ? HOST_LABEL_MAP[entry.host] : null
  const detergentLabel = entry.detergent ? DETERGENT_LABEL_MAP[entry.detergent] : null
  const comboLabel = [hostLabel, detergentLabel].filter(Boolean).join(' + ')
  const resText = entry.stats.medianResolutionA !== null ? `，中位分辨率 ${entry.stats.medianResolutionA} Å` : ''
  const summary =
    kind === 'best_practice'
      ? `${familyLabel} 采用 ${comboLabel} 胜率达 ${entry.stats.winRatePct}%（n=${entry.stats.sampleCount}${resText}）`
      : `${familyLabel} 采用 ${comboLabel} 历史胜率偏低（${entry.stats.winRatePct}%，n=${entry.stats.sampleCount}），建议提前备选替代方案`

  return {
    kind,
    family: entry.family,
    familyLabel,
    host: entry.host,
    hostLabel,
    detergent: entry.detergent,
    detergentLabel,
    sampleCount: entry.stats.sampleCount,
    winRatePct: entry.stats.winRatePct,
    medianResolutionA: entry.stats.medianResolutionA,
    summary,
  }
}

function csvCell(v: string | number | null | undefined): string {
  const str = v === null || v === undefined ? '' : String(v)
  if (/[",\r\n]/.test(str)) return `"${str.replace(/"/g, '""')}"`
  return str
}

/**
 * 将当前视角的热力图矩阵导出为 UTF-8 CSV（不含任何客户敏感字段）。
 */
export function playbookMatrixToCsv(result: CenterPlaybookMatrixResult): string {
  const rowLabels = new Map(result.rows.map(r => [r.key, r.label]))
  const colLabels = new Map(result.cols.map(c => [c.key, c.label]))

  const header = [
    'Row',
    'Column',
    'Samples',
    'Projects',
    'WinRatePct',
    'LowConfidence',
    'MedianResolutionA',
    'BestResolutionA',
    'AvgYieldMgPerL',
    'TopFailures',
  ]

  const lines = [header.join(',')]
  for (const cell of result.cells) {
    lines.push(
      [
        csvCell(rowLabels.get(cell.rowKey) ?? cell.rowKey),
        csvCell(colLabels.get(cell.colKey) ?? cell.colKey),
        csvCell(cell.sampleCount),
        csvCell(cell.projectCount),
        csvCell(cell.winRatePct),
        csvCell(cell.lowConfidence ? 'yes' : 'no'),
        csvCell(cell.medianResolutionA),
        csvCell(cell.bestResolutionA),
        csvCell(cell.avgYieldMgPerL),
        csvCell(cell.topFailures.map(f => `${f.tag}(${f.count})`).join('; ')),
      ].join(','),
    )
  }
  return lines.join('\n')
}
