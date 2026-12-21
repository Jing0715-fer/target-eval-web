/**
 * 靶点评估 — 共享类型定义
 * 与前端 src/components/eval/types.ts 契约保持一致。
 */

import type { LigandResolution } from './ligand'

export type JobStatus = 'pending' | 'running' | 'done' | 'error' | 'canceled'
export type InputMode = 'uniprot' | 'sequence' | 'docx'
export type AssetKind = 'gel' | 'sec' | 'other'

/** v2.5：PDB 结构详情上限的「无限」哨兵值（JSON 无法携带 Infinity，用大数表示）。
 *  实际由 RCSB 检索分页上限（1000 条/靶点）封顶，逐条详情拉取不设上限。 */
export const MAX_PDB_UNLIMITED = 10_000

export interface EvaluationOptions {
  skipBlast: boolean
  forceBlast: boolean
  /** 逐条拉取的 RCSB 结构详情数量上限；MAX_PDB_UNLIMITED = 不限 */
  maxPdb: number
  /** 报告生成模式：single = 各靶点独立报告（默认）；deferred = 跳过单靶点报告，数据并入合并报告（关联靶点批量评估用） */
  reportMode?: 'single' | 'deferred'
  /** v1.23：评估范围限定（UniProt 残基编号，1-based 闭区间）。
   *  设置后：PDB/BLAST 命中中链范围与该区间重叠者优先展示，无重叠的折叠保留
   *  （v2.29 口径）；报告题目显示范围。仅 UniProt 单靶点模式（无伴随序列时）有效。 */
  range?: [number, number]
  /** v2.29：结构域名提示（评估表不写区间而写域名时携带，如「胞外域」/「kinase
   *  domain」/「跨膜区」）— 管线取得 UniProt features 后由 domain-range.ts 与
   *  UniProt domain 划分匹配推导评估区间（层级：手动区间 > 构建比对 > 域名匹配）；
   *  匹配失败按无区间评估，不阻塞。 */
  rangeHint?: string
  /** v2.72：复合物评估中同行的抗体链（已被忽略不评估）— 抗原评分时计入复合物
   *  分子量（用户需求：小分子量抗原 + 抗体（Fab/scFv/nanobody）复合物可用
   *  Cryo-EM 解析，不能只按抗原自身分子量评分）。chains = 链数，lengthAa =
   *  抗体链合计长度。Cryo-EM 基础分按复合物尺寸计（小分子量单体惩罚不再
   *  适用）+ mw-augment 抗体装配路径（单体 + 抗体合计）。 */
  antibodyPartner?: { chains: number; lengthAa: number }
}

// ─── UniProt ──────────────────────────────────────────────────────────────────

export interface UniprotFeature {
  type: string        // Domain | Signal | Transmembrane | Region | Computed region ...
  description: string
  begin: number
  end: number
}

/** v2.46：UniProt DOMAIN 结构域区间（报告预测结构视图「按域着色」用 — AFDB 模型
 *  残基编号即 UniProt 坐标，区间可直接映射 resi；ESMFold 模型编号自 1 起不保证
 *  对齐，不启用域着色） */
export interface AfDomainRange {
  name: string
  start: number
  end: number
}

export interface UniprotInfo {
  uniprotId: string
  entryName: string
  proteinName: string
  geneNames: string[]
  organism: string
  sequenceLength: number
  sequence: string
  /** 功能注释（cc_function 第一段） */
  functionText?: string
  /** 亚细胞定位（行列表） */
  subcellularLocations?: string[]
  /** 亚基结构注释（SUBUNIT comment，v1.24 聚集形式分析证据源） */
  subunitText?: string
  /** binary 相互作用（INTERACTION comments，v1.24；selfInteraction = 自相互作用→同源寡聚证据） */
  interactions?: Array<{ accession: string; geneName?: string; selfInteraction: boolean }>
  /** v1.29：Complex Portal 复合物交叉引用（CPX-xxxx，complex viewer 数据源） */
  complexPortalIds?: string[]
  /** 关键特征：结构域/跨膜/信号肽/活性位点 */
  features: UniprotFeature[]
  keywords?: string[]
  /** PDB 交叉引用的 UniProt 残基编号范围（pdbId → Chains 原值，如 "A=695-1022"） */
  pdbChainRanges?: Record<string, string>
  /** v2.31：PTM/Processing 分子加工条目（UniProt「Molecule processing」— Chain/Peptide
   *  features；聚合蛋白的蛋白酶切割产物区段，如 P0DTD1 的 nsp1-16，不含覆盖全长的
   *  条目自身链）。评估区间据此标注 nsp 归属 — 报告题目区分同名截短靶点 */
  processingChains?: UniprotProcessingChain[]
  /** P1 完整元数据：未截断的 FUNCTION / SUBUNIT 注释 */
  functionFull?: string
  subunitFull?: string
  /** 疾病关联注释（DISEASE comments） */
  diseases?: Array<{ name: string; acronym?: string; description?: string; mimId?: string }>
  /** 催化活性与辅因子（CATALYTIC ACTIVITY / COFACTOR comments） */
  catalyticActivities?: string[]
  cofactors?: string[]
  /** 翻译后修饰说明（PTM comments） */
  ptmNotes?: string[]
  /** 组织表达特异性（TISSUE SPECIFICITY） */
  tissueSpecificity?: string
  /** 剪接异构体列表（ALTERNATIVE PRODUCTS） */
  isoforms?: Array<{ id: string; name: string; note?: string }>
  /** 药化/结构域/通路交叉引用（ChEMBL / DrugBank / BindingDB / Pfam / InterPro / Reactome / GO / EMDB） */
  crossRefs?: Record<string, string[]>
}

/** v2.31：PTM/Processing 分子加工条目（聚合蛋白蛋白酶切割产物区段） */
export interface UniprotProcessingChain {
  /** 加工产物名（如 "RNA-directed RNA polymerase nsp12" / "Non-structural protein 2"） */
  name: string
  /** 区段起点（UniProt 残基编号，1-based 闭区间） */
  begin: number
  /** 区段终点 */
  end: number
}

// ─── PDB（RCSB + PDBe 合并视角）───────────────────────────────────────────────

export interface PdbEntry {
  pdbId: string
  method: string
  resolution: number | null
  title: string
  releaseDate: string
  ligands: string[]
  journal: string
  doi: string
  pubmedId: string
  organisms: string[]
  isXray: boolean
  isCryoem: boolean
  isNmr: boolean
  /** 该结构覆盖的 UniProt 残基编号范围（来自 UniProt 交叉引用 Chains 属性，如 "A=695-1022"） */
  chainRanges?: string
  /** P1 完整实验元数据（RCSB 富字段 GraphQL） */
  hostOrganisms?: string[]
  mutations?: string[]
  crystallization?: { method?: string; pH?: number | null; temp?: number | null; details?: string }
  emInfo?: { emdbIds?: string[]; aggregationState?: string; reconstructionMethod?: string; numParticles?: number | null }
  quality?: { rWork?: number | null; rFree?: number | null }
  assemblies?: Array<{ stoichiometry?: string[]; symmetry?: string; oligomericDetails?: string }>
  ligandDetails?: Array<{ compId: string; name?: string; formula?: string; molecularWeight?: number | null; smiles?: string; inchiKey?: string; chains?: string[] }>
}

export interface PdbsResult {
  entries: PdbEntry[]
  /** 搜索总命中数（含未拉取详情的） */
  totalFound: number
  /** v2.6：分段预算到点的部分结果（排序/配体回填延至完成段统一做） */
  partial?: boolean
}

// ─── 共有结构（多靶点交集）──────────────────────────────────────────────────────

/** 共有结构对单个靶点的覆盖信息 */
export interface SharedStructureCoverage {
  uniprotId: string
  proteinName: string
  /** 该 PDB 覆盖此 UniProt 的链范围（如 "A=695-1022"；来自 UniProt 交叉引用 Chains） */
  chainRanges?: string
}

/**
 * 共有结构 — 同一 PDB 条目覆盖 ≥2 个输入 UniProt 的结构。
 * 数据来源：各靶点 directPdbs（RCSB 按 UniProt accession exact_match 检索）的交集，
 * 即该 PDB 的 polymer entity 同时引用了多个输入 UniProt（复合物/共结晶/融合构建等）。
 */
export interface SharedStructure {
  pdbId: string
  method: string
  resolution: number | null
  title: string
  releaseDate: string
  ligands: string[]
  journal: string
  pubmedId: string
  isXray: boolean
  isCryoem: boolean
  isNmr: boolean
  /** 该 PDB 覆盖的靶点列表（含 UniProt ID、蛋白名、链范围）— 按输入顺序 */
  coverage: SharedStructureCoverage[]
  /** 覆盖的靶点数 */
  targetCount: number
}

// ─── PDBe ─────────────────────────────────────────────────────────────────────

export interface PdbeMapping {
  pdbId: string
  chainId: string
  unpStart: number
  unpEnd: number
  resolution: number | null
  experimentalMethod: string | null
}

export interface PdbeCoverageResult {
  /** 0-100 */
  coveragePercent: number
  mappings: PdbeMapping[]
  /** 合并后的覆盖区间 */
  coveredRanges: Array<[number, number]>
  /** v2.28：每 PDB 全部链的 SIFTS 范围字符串（pdbId → "A=695-1024,B=25-646"；
   *  结构范围过滤回填 — UniProt 交叉引用 Chains 缺失的条目由此补齐后复滤） */
  chainRangesByPdb?: Record<string, string>
}

// ─── BLAST ────────────────────────────────────────────────────────────────────

export interface BlastHit {
  pdbId: string
  description: string
  identity: number
  evalue: number
  queryCoverage: number
  /** v1.23：BLAST 命中在查询序列（=输入序列）上的起止残基位置（1-based，闭区间）。
   *  UniProt 模式下即 UniProt 残基编号；查询序列为构建序列时为构建坐标。
   *  旧记录可能缺失。 */
  queryFrom?: number
  queryTo?: number
  method: string
  resolution: number | null
  /** 原始 evalue 字符串（科学计数法） */
  evalueRaw: string
  /** v1.31：主引文 PubMed ID（RCSB GraphQL 批量补齐；无引文时缺失） */
  pubmedId?: string
  /** v2.16：RCSB 序列检索命中的聚合物实体序号（标识 3QWQ_1 的尾段 — 复合物结构
   *  中准确归属 UniProt 需按命中实体而非条目主实体；NCBI pdbaa 命中缺失） */
  entityId?: number
}

/** v2.59：BLAST nr 全库检索命中（靶点身份识别级联 — PDB 库同源不足以归属
 *  UniProt 时提交序列改查 NCBI nr；命中主体多为 UniProt 序列条目）。
 *  原定义于 blast.ts（v2.16），v2.59 移入公共类型（JobSummary/报告上下文携带）；
 *  blast.ts re-export 保持旧导入兼容。 */
export interface BlastNrHit {
  /** UniProt accession（sp/tr 形态命中时）；其他来源为原始 accession（gb/ref 等） */
  accession: string
  /** UniProt 条目名（如 P53_HUMAN — sp|ACC|ENTRY 的第三段） */
  entryName?: string
  /** 蛋白描述（OS=/GN= 等字段前的主体描述文本） */
  description: string
  organism?: string
  geneName?: string
  /** 0-100 一致性（identity / align-len，与 parseBlastXml 同口径） */
  identity: number
  evalue: number
  evalueRaw: string
  queryCoverage: number
  /** 首个 HSP 的查询（提交序列）1-based 起止位（提交序列在命中主体上的覆盖范
   *  围证据 — 用于推导提交序列在 UniProt 条目内的残基区间，非全长按截短口径对待） */
  queryFrom?: number
  queryTo?: number
  /** 首个 HSP 的命中主体（nr 条目 = UniProt 序列）1-based 起止位 */
  hitFrom?: number
  hitTo?: number
  /** sp = SwissProt（已审校条目，UniProt 归属可信度高）；tr = TrEMBL；其他（gb/ref/pdb/无前缀） */
  db: 'sp' | 'tr' | 'other'
}

// ─── PubMed ───────────────────────────────────────────────────────────────────

export interface LiteratureItem {
  pmid: string
  title: string
  journal: string
  year: string
  doi: string
  /** 摘要前 ~400 字（给 LLM） */
  abstractExcerpt?: string
  /** 来源为 PDB 结构主引文（结构解析文献，与结构条目直接关联） */
  fromPdb?: boolean
  /** P1 完整文献元数据：未截断全文摘要、作者、MeSH 词、关键词、PMC ID */
  abstractFull?: string
  authors?: string[]
  meshTerms?: string[]
  keywords?: string[]
  pmcid?: string
}

// ─── 评分 ─────────────────────────────────────────────────────────────────────

export interface ScoreItem {
  score: number
  maxScore: number
  rating: string
}

export interface Scores {
  xray: ScoreItem
  cryoem: ScoreItem
  nmr: ScoreItem
  overall: ScoreItem
  /** v1.25：聚集形式（寡聚态）对三方法的调整明细（整数；无分析时缺省 — 历史作业） */
  oligomerAdjust?: OligomerAdjustInfo
  /** v1.26：分子量增重策略（小分子量靶点）调整明细（整数；无分析/不适用时缺省） */
  mwAugmentAdjust?: MwAugmentAdjustInfo
  /** v1.29：互作复合物证据调整明细（无直接结构时；无证据时缺省） */
  interactionAdjust?: InteractionAdjustInfo
  /** v2.18：LLM 智能复核调整明细（复核失败/跳过时缺省 — 系统规则分即终分） */
  llmAdjust?: LlmScoreAdjustInfo
}

export interface AgentTraceStepSummary {
  step: number
  kind: 'skill' | 'tool' | 'compaction' | 'critic' | 'revision'
  name: string
  hitCount?: number
  summary: string
  durationMs: number
}

export interface AgentScoreReviewMeta {
  skillsLoaded: string[]
  internalHitCount: number
  criticPassed: boolean
  criticIssues: string[]
  revised: boolean
  userHypothesis?: string
  reevalAt?: string
  toolTrace: AgentTraceStepSummary[]
}

/** v2.18：LLM 智能复核调整明细（score-llm.ts 产出并应用；评分卡/报告展示） */
export interface LlmScoreAdjustInfo {
  /** AI 复核是否实际调整了分数（false = 复核确认维持系统分） */
  applied: boolean
  /** 三方法有效调整量（钳制后实际变化值；0 = 维持） */
  xray: number
  cryoem: number
  nmr: number
  /** 总体有效调整量（总体分由三方法最大值推导） */
  overall: number
  /** 复核置信度 */
  confidence: 'high' | 'medium' | 'low'
  /** 逐方法复核意见（一句话依据 — delta 为 0 时为「维持理由」） */
  notes: { xray: string; cryoem: string; nmr: string; overall: string }
  /** 复核引擎（页脚元数据展示） */
  engine?: string
  /** 复核耗时 ms */
  durationMs: number
  /** P0：多阶段 Agent 评估轨迹与质检元数据 */
  agentMeta?: AgentScoreReviewMeta
}

/** v1.25：聚集形式调整明细（score.ts computeOligomerAdjust 产出；评分卡展示） */
export interface OligomerAdjustInfo {
  /** 判定标签（如 "同源四聚体（homotetramer）"） */
  label: string
  /** 化学计量（如 "4 × 相同亚基"；unknown 为空串） */
  stoichiometry: string
  confidence: 'high' | 'medium' | 'low'
  /** 三方法调整值（整数，直接叠加在舍入后的基础分上） */
  xray: number
  cryoem: number
  nmr: number
  /** 一句话调整依据（有效分子量/组装验证/方法适配） */
  note: string
}

// ─── 互作复合物证据（v1.29，无直接结构时）────────────────────────────

/** 互作复合物（Complex Portal curated）中的一个组分 */
export interface InteractionComponent {
  /** UniProt accession（靶点自身或伙伴） */
  accession: string
  /** 基因名（如 SKP1） */
  name: string
  /** 蛋白名（如 S-phase kinase-associated protein 1） */
  description: string
  /** 化学计量原始文本（如 "minValue: 1, maxValue: 1"） */
  stoichiometryText: string
  /** 化学计量上限（解析失败为 null — MW 估算按 1 计） */
  stochMax: number | null
  /** 是否靶点自身 */
  isTarget: boolean
  /** 残基长度（UniProt；查询失败为 null） */
  lengthAa?: number | null
  /** 组分分子量估计（kDa；长度未知为 null） */
  kda?: number | null
  /** 该组分在 RCSB 的结构总数 */
  pdbCount: number
  /** 代表结构（按分辨率取优，≤3 个；无结构为空） */
  representativePdbs: PdbEntry[]
  /** v1.30 该组分参与的共有结构 PDB IDs（同一 PDB 含 ≥2 个复合物组分） */
  sharedPdbIds?: string[]
  /** v1.30 该组分的单独结构数（PDB 仅含本组分、不含其他复合物组分） */
  soloPdbCount?: number
  /** v1.30 单独结构代表（按分辨率 ≤3 个；无结构为空） */
  soloRepresentativePdbs?: PdbEntry[]
  /** v1.31 单独结构全量列表（按分辨率升序，≤80 个 — 报告默认折叠展开可见；超出部分仅计数） */
  soloPdbs?: PdbEntry[]
  /** v1.31 soloPdbs 之外未拉取详情的单独结构数（soloPdbCount - soloPdbs.length） */
  soloPdbOmitted?: number
}

/** v1.30 共有结构（同一 PDB 含 ≥2 个复合物组分 — 复合物组装先例，最直接的结构证据） */
export interface InteractionSharedPdb {
  pdbId: string
  /** 该 PDB 覆盖的组分基因名列表（如 [SKP1, CUL1]） */
  componentNames: string[]
  /** 覆盖组分数 */
  componentCount: number
  method: string
  isXray: boolean
  isCryoem: boolean
  isNmr: boolean
  resolution: number | null
  title: string
  /** v1.31 释放日期（YYYY-MM-DD） */
  releaseDate?: string
  /** v1.31 主引文期刊缩写 */
  journal?: string
  /** v1.31 主引文 PubMed ID（空串表示无） */
  pubmedId?: string
  /** v1.31 除复合物组分外，该 PDB 还包含的其他蛋白组分基因名（如 [FBXO22, SKP2] — 展示更大装配语境） */
  extraComponents?: string[]
  /** v1.31 extraComponents 对应的 UniProt accession（与基因名同序，悬停提示用） */
  extraAccessions?: string[]
}

/** Complex Portal curated 复合物（complex viewer 数据源 — 可靠装配证据） */
export interface InteractionComplexInfo {
  /** CPX 编号（如 CPX-7930） */
  complexAc: string
  /** 复合物名（如 "SCF E3 ubiquitin ligase complex, FBXO21 variant"） */
  name: string
  /** 系统名（如 "CUL1:FBXO21:RBX1:SKP1"） */
  systematicName?: string
  /** 装配描述（如 "Heterotetramer"） */
  assembly: string | null
  /** 全部组分（含靶点，isTarget 标记） */
  components: InteractionComponent[]
  /** 除靶点外有结构的组分数 */
  componentsWithStructure: number
  /** 组分（除靶点）结构总数 */
  totalPdb: number
  /** 复合物总分子量估算（kDa；长度缺失组分按 0 计，null 表示无法估算） */
  assemblyKda: number | null
  /** v1.30 共有结构列表（按覆盖组分数降序、分辨率升序；≤120 个 — 超出部分仅计入总数） */
  sharedPdbs?: InteractionSharedPdb[]
  /** v1.30 共有结构总数（去重） */
  sharedPdbTotal?: number
  /** v1.31 sharedPdbs 之外未拉取详情的共有结构数（sharedPdbTotal - sharedPdbs.length） */
  sharedPdbOmitted?: number
  /** v1.30 各组分单独结构总数（去重） */
  soloPdbTotal?: number
}

/** v2.33 binary 互作证据分级：complex = 复合物结构（靶点+伙伴同 PDB）；homolog = 同源复合物结构（靶点同源链与伙伴/伙伴同源基因共 PDB）；experimental = 仅实验互作证据（IntAct），无结构支持 — 低可信 */
export type BinaryEvidenceLevel = 'complex' | 'homolog' | 'experimental'

/** binary 互作伙伴的结构证据（IntAct，非 curated 复合物路径） */
export interface InteractionBinaryInfo {
  accession: string
  geneName?: string
  pdbCount: number
  representativePdbs: PdbEntry[]
  /** v2.33 互作可信度分级（历史作业缺省按 experimental 处理） */
  evidenceLevel?: BinaryEvidenceLevel
  /** 复合物/同源复合物证据结构代表（≤3 个；experimental 为空；历史作业缺省） */
  evidencePdbs?: PdbEntry[]
  /** 证据结构总数（历史作业缺省 0） */
  evidencePdbCount?: number
  /** 证据说明（同源 identity / 同源基因 accession 等；历史作业缺省） */
  evidenceNote?: string
}

/** v1.29 互作复合物证据分析（interaction.ts 产出；无直接结构时作为评估依据） */
export interface InteractionAnalysis {
  /** 结构证据场景（directPdbs = 0）才运行 */
  applicable: boolean
  /** 有可用证据：curated 复合物存在 或 任何伙伴/组分有结构 */
  hasEvidence: boolean
  /** UniProt SUBUNIT 注释摘要（如 "Directly interacts with SKP1 and CUL1"） */
  subunitNote?: string
  /** curated 复合物列表（按组分结构数降序，≤3 个） */
  complexes: InteractionComplexInfo[]
  /** 未被复合物覆盖的 binary 伙伴中 有结构者（≤4 个） */
  binaryPartners: InteractionBinaryInfo[]
  /** 一句话汇总（评分卡/报告展示） */
  summary: string
  /** 对结构解析策略的影响要点（LLM digest 与报告展开） */
  notes: string[]
}

/** v1.29：互作复合物证据对三方法的调整明细（score.ts 产出；评分卡展示） */
export interface InteractionAdjustInfo {
  /** 最佳复合物（组分结构最多的） */
  complexAc: string
  complexName: string
  /** 有结构组分数 */
  componentsWithStructure: number
  /** 复合物总分子量（无长度数据为 null） */
  assemblyKda: number | null
  /** 证据强度：curated（复合物+组分结构）> binary（仅伙伴结构） */
  level: 'curated' | 'binary'
  xray: number
  cryoem: number
  nmr: number
  note: string
}

export interface MethodStats {
  xrayCount: number
  cryoemCount: number
  nmrCount: number
  bestResolution: number | null
}

// ─── 聚集形式（寡聚态）分析（v1.24）──────────────────────────────────

export type OligomerCategory = 'monomer' | 'homo-oligomer' | 'hetero-complex' | 'unknown'

export interface OligomerEvidence {
  source: 'pdb-title' | 'pdb-stoichiometry' | 'blast-title' | 'uniprot-subunit' | 'uniprot-interaction' | 'literature'
  /** 引用标识（PDB ID / PMID / "UniProt SUBUNIT"） */
  ref: string
  /** 证据原文（截断展示） */
  text: string
  /** 解析出的寡聚态：{ category, copies, term } */
  state: { category: OligomerCategory; copies: number | null; term: string }
}

/** 蛋白聚集形式分析结果（oligomer.ts 产出，评分/报告/前端消费） */
export interface OligomerAnalysis {
  /** v1.25：判定标签（如 "同源四聚体（homotetramer）"；历史作业缺省 — 由 summary 回退） */
  label?: string
  /** 判定汇总一句话（含判定依据） */
  summary: string
  category: OligomerCategory
  /** 化学计量描述（如 "2 × 相同亚基"；unknown 为空串） */
  stoichiometry: string
  confidence: 'high' | 'medium' | 'low'
  /** 证据链（≤8 条，按优先级排序） */
  evidence: OligomerEvidence[]
  /** 对结构解析策略的影响要点 */
  notes: string[]
}

// ─── 分子量增重策略分析（v1.26，小分子量靶点）──────────────────────────

/** 复合物/装配中的一个蛋白组分 */
export interface MwComponent {
  /** 组分名（蛋白名/PDB entity 描述/基因名） */
  name: string
  /** 组分 UniProt（靶点自身或互作伙伴） */
  uniprotId?: string
  /** 残基数（结构装配取链长估计，全长取 UniProt 长度） */
  lengthAa: number
  /** 组分分子量估计（kDa，≈ 残基数 × 0.11） */
  kda: number
  /** 是否靶点自身 */
  isTarget: boolean
}

/** 已有复合物结构（含组分明细与总分子量） */
export interface MwComplex {
  pdbId: string
  title: string
  method: string
  resolution: number | null
  /** 组分列表（含靶点自身，isTarget 标记） */
  components: MwComponent[]
  /** 装配总分子量（kDa） */
  totalKda: number
  /** 估计口径：assembly = RCSB 生物装配；entity = 去重实体（装配信息缺失时的近似） */
  basis: 'assembly' | 'entity'
  /** 口径说明（展示用） */
  note: string
}

/** 通用增重策略选项（技术手段，非生理组分） */
export interface MwAugmentOption {
  /** 策略名 */
  name: string
  /** 增重幅度（kDa，文本：可含 "×24" 等） */
  addKda: string
  /** 适用性说明（利弊） */
  note: string
}

/** 与用户目的的冲突分析条目 */
export interface MwConflictNote {
  /** aligned = 与目的契合；caution = 需注意；conflict = 存在冲突 */
  level: 'aligned' | 'caution' | 'conflict'
  text: string
}

/** v1.27：同源结构形成的大复合物（BLAST 扩展检索 — 直接路径装配不足 50 kDa 时触发） */
export interface MwHomologComplex {
  pdbId: string
  title: string
  method: string
  resolution: number | null
  /** BLAST 同源 identity（%） */
  identity: number
  /** 同源复合物自身装配总分子量（kDa，RCSB 口径） */
  totalKda: number
  /** 按靶点单体换算的估计装配分子量（kDa — 同源亚基尺寸替换为靶点单体尺寸） */
  estimatedKda: number
  /** 估计口径：assembly = RCSB 生物装配；entity = 去重实体（装配信息缺失时的近似） */
  basis: 'assembly' | 'entity'
  /** 组分摘要（如 "4 × 同源亚基（~27 kDa/链）" / "同源亚基 + 伙伴名（~65 kDa）"） */
  componentSummary: string
  /** 推断说明（同源保守性/验证建议） */
  note: string
}

/** 分子量增重策略分析结果（mw-augment.ts 产出，评分/报告/前端消费） */
export interface MwAugmentAnalysis {
  /** 是否为小分子量靶点场景（单体 < 50 kDa / < 450 aa） */
  applicable: boolean
  /** 单体分子量（kDa，≈ 残基 × 0.11） */
  monomerKda: number
  /** 单体分子量区间结论（展示用一句话） */
  zoneNote: string
  /** 生物装配有效分子量（kDa）：寡聚体/已有复合物/同源复合物，无路径时为 null */
  assemblyKda: number | null
  /** 装配分子量计算依据（展示用） */
  assemblyBasis: string
  /** 装配路径类型：oligomer = 自身寡聚；complex = 已有复合物结构；homolog-complex = 同源复合物推断（v1.27，BLAST 扩展检索）；partner = 互作伙伴推断（v2.33 起仅复合物/同源复合物结构证据支持的伙伴计入）；antibody = 抗原-抗体复合物（v2.72，评估表同行提供的抗体链 — 交付样品即复合物，非推断） */
  assemblyPath: 'oligomer' | 'complex' | 'homolog-complex' | 'partner' | 'antibody' | null
  /** v2.33：partner 装配路径的证据级别（assemblyPath='partner' 时非空；历史作业缺省 — 无证据的旧伙伴装配按 experimental 处理不加分） */
  assemblyEvidence?: BinaryEvidenceLevel | null
  /** v2.72：评估表同行的抗体链信息（antibody 路径的未源 — 展示用） */
  antibodyPartner?: { chains: number; lengthAa: number; kda: number }
  /** 已有复合物结构（组分明细 + 总分子量；按分辨率排序） */
  complexes: MwComplex[]
  /** v1.27：同源结构形成的大复合物（直接路径不足 50 kDa 时 BLAST 扩展检索；历史作业缺省） */
  homologComplexes?: MwHomologComplex[]
  /** v1.27：同源扩展检索说明（检索范围/未触发原因；未触发时为空串，历史作业缺省） */
  homologSearchNote?: string
  /** UniProt 互作伙伴（非自身；长度已知时含 lengthAa/kda；v2.33 附可信度分级） */
  partners: Array<{ accession: string; geneName?: string; proteinName?: string; lengthAa?: number; kda?: number; evidenceLevel?: BinaryEvidenceLevel; evidencePdbIds?: string[] }>
  /** 通用增重策略（小靶点场景的技术工具箱） */
  options: MwAugmentOption[]
  /** 与用户目的的冲突分析（无目的信息时给 caution 默认条目） */
  conflicts: MwConflictNote[]
  /** 综合要点（评分依据 + LLM 提示 + 报告展示） */
  notes: string[]
}

/** v1.26：分子量增重策略对评分的调整明细（score.ts 产出；评分卡展示） */
export interface MwAugmentAdjustInfo {
  /** 单体分子量（kDa） */
  monomerKda: number
  /** 装配有效分子量（kDa，可为 null） */
  assemblyKda: number | null
  /** v1.27：装配路径（评分卡/报告展示；历史作业缺省） */
  assemblyPath?: 'oligomer' | 'complex' | 'homolog-complex' | 'partner' | 'antibody' | null
  /** 三方法调整值（整数；当前仅 cryoem 有非零值 — 分子量维度主要影响 Cryo-EM） */
  xray: number
  cryoem: number
  nmr: number
  /** 一句话调整依据 */
  note: string
}

// ─── 作业汇总（前端 JobSummary）──────────────────────────────────────────────

/** BLAST 执行状态（结果页空态说明 / 报告注记的数据源） */
export type BlastStatusCode =
  | 'ok'            // 已执行且有命中
  | 'no-hits'       // 已执行但 0 命中
  | 'skipped-covered'    // 结构覆盖充分自动跳过
  | 'skipped-disabled'   // 用户关闭 BLAST
  | 'skipped-antibody'   // 检测到抗体序列，自动跳过
  | 'skipped-homolog'    // 同源家族（≥90% 一致性）委托家族代表检索，不重复执行（v1.11）
  | 'failed'             // 执行失败（网络/NCBI 侧）

export interface BlastStatusInfo {
  status: BlastStatusCode
  /** 附注（失败原因 / 跳过依据） */
  note?: string
  /** 同源数据来源（v1.9+）：ncbi = BLASTp 常规路径；rcsb = NCBI 拥堵/失败时 RCSB 序列检索兜底 */
  provider?: 'ncbi' | 'rcsb'
}

/** BLAST 状态 → 中文描述（结果页与报告共用） */
export function describeBlastStatus(info: BlastStatusInfo | undefined | null): string {
  if (!info) return '本作业未记录 BLAST 执行状态（可能为历史版本作业）'
  const viaRcsb = info.provider === 'rcsb'
  switch (info.status) {
    case 'ok':
      if (viaRcsb) {
        if ((info.note ?? '').includes('共享自家族代表')) {
          return `同源结构共享自家族代表（≥90% 序列一致性，未单独检索；代表的检索经 RCSB 序列检索兜底完成）${info.note ? ` — ${info.note}` : ''}`
        }
        return `已完成同源检索（RCSB 序列检索兜底 — NCBI 队列拥堵${info.note ? `，${info.note}` : ''}）`
      }
      return `已完成同源检索${info.note ? `（${info.note}）` : ''}`
    case 'no-hits':
      return viaRcsb
        ? '已执行 RCSB 序列检索（NCBI 拥堵兜底），未检索到显著同源结构'
        : '已执行同源检索，未检索到显著同源结构（E ≤ 1e-5）'
    case 'skipped-covered':
      return '结构覆盖充分（直接结构 ≥5 个且覆盖率 ≥50%），无需同源检索'
    case 'skipped-disabled':
      return '已在高级选项中关闭 BLAST 同源检索'
    case 'skipped-antibody':
      return `检测到抗体序列，已跳过同源检索${info.note ? `（依据：${info.note}）` : ''} — 抗体结构库命中众多但参考价值低`
    case 'skipped-homolog':
      return `同源家族已委托代表检索，本靶点未单独执行${info.note ? `（${info.note}）` : ''} — ≥90% 序列一致性的家族成员共享同一次检索结果`
    case 'failed':
      return `同源检索失败${info.note ? `：${info.note}` : ''} — 可重新评估并勾选「强制 BLAST」重试`
  }
}

// ─── 序列靶点身份识别（v2.16）──────────────────────────────────────────

/**
 * 纯序列输入（无 UniProt ID）时的靶点身份识别结果。
 * 识别级联（按名称优先级；v2.94 起快通道先行）：
 *  1. 评估表蛋白名（LLM 提取 insights.proteinName / 序列标签头）
 *  2. EBI UniProtKB（Swiss-Prot）序列匹配最佳命中（v2.94 先行 — 秒级；
 *     含真实蛋白名/物种/基因名）与 BLAST nr 最佳命中（EBI 未决时的慢通道，
 *     TrEMBL 近似命中为独有价值）— 两者同优先级（覆盖全蛋白空间）
 *  3. PDB 同源最佳命中描述（Chain A, XXX kinase domain → 同源推断）
 * UniProt accession 定位（peptide 精确检索 / PDB BLAST ≥85% / EBI 匹配 ≥85%
 * / nr ≥85%）成功时走完整回填（uniprotInfo 置位），本结构仅保留识别来源注记。
 */
export interface TargetIdentityInfo {
  /** 展示名（评估表蛋白名 / nr 命中蛋白名 / PDB 同源描述清洗结果） */
  name: string
  /** 识别来源 */
  source: 'eval-table' | 'blast-nr' | 'blast-homolog' | 'uniprot-blast' | 'uniprot-exact'
  /** 来源中文标签（评估表 / BLAST nr 识别 / PDB 同源推断 / UniProt 序列匹配 / UniProt 精确匹配） */
  sourceLabel: string
  /** 命中一致性 %（blast-nr / blast-homolog / uniprot-blast 时存在；uniprot-exact 恒为 100） */
  identity?: number
  /** v2.96：最高同源回填标记（身份级联全部通道未达「85% 一致性 + 40% 覆盖」阈值时，
   *  按用户规则不再留空 — 取覆盖度加权最佳命中无条件回填 UniProt 元数据，
   *  本标记 = 远缘参考归属，报告/结果页显式标注需人工复核） */
  bestEffort?: boolean
  /** v2.96：命中查询覆盖率 %（回填时的证据口径 — 比对面板/徽标展示；历史作业缺省） */
  coverage?: number
  /** 定位到的 UniProt accession（nr 命中 sp|ACC| / tr|ACC| 形态；回填未达阈值时为近似条目） */
  uniprotId?: string
  /** UniProt 条目名（如 P53_HUMAN） */
  uniprotEntry?: string
  organism?: string
  geneName?: string
  /** 识别证据注记（报告/日志中呈现） */
  note?: string
}

/** 识别来源 → 中文标签 */
export function describeTargetIdentitySource(source: TargetIdentityInfo['source']): string {
  switch (source) {
    case 'eval-table': return '评估表'
    case 'blast-nr': return 'BLAST nr 识别'
    case 'blast-homolog': return 'PDB 同源推断'
    case 'uniprot-blast': return 'UniProt 序列匹配'
    case 'uniprot-exact': return 'UniProt 精确匹配' // v2.58：全库（含 TrEMBL）精确子串匹配回填
    default: return '序列来源' // v2.48.1：兜底 — 新增 source 值时不再隐式 undefined
  }
}

/** 报告题目中的身份后缀（如「 · 同源 45%」「 · nr 识别 98%」「 · UniProt 匹配 96%」；评估表/精确匹配为空 — 精确匹配已是完全归属，无需百分比标注）
 *  v2.96：bestEffort（最高同源回填）→ 「 · 最高同源 N%」— 远缘参考归属的显式口径 */
export function targetIdentityTitleSuffix(ti: TargetIdentityInfo): string {
  if (ti.source === 'eval-table' || ti.source === 'uniprot-exact') return ''
  const tag = ti.bestEffort ? '最高同源' : ti.source === 'blast-nr' ? 'nr 识别' : ti.source === 'uniprot-blast' ? 'UniProt 匹配' : '同源'
  return ti.identity != null ? ` · ${tag} ${Math.round(ti.identity)}%` : ` · ${tag}`
}

// ─── v2.96 身份识别序列比对（报告证据可视化）────────────────────────────

/** 提交序列 ↔ UniProt 条目序列的局部比对（Smith-Waterman-Gotoh / BLOSUM62 —
 *  与 BLAST HSP 同语义；非 100% 一致性的归属在报告 BLAST 章节展示比对面板，
 *  悬停显示双侧氨基酸残基号）。历史作业缺省 = 无比对面板。 */
export interface IdentityAlignment {
  /** 归属的 UniProt accession（面板标题/外链用） */
  acc: string
  /** UniProt 条目名（如 GPR88_HUMAN；缺省时不展示） */
  entryName?: string
  /** 库类型：'sp' Swiss-Prot / 'tr' TrEMBL（徽标用；缺省不展示） */
  db?: string
  /** BLAST 归属命中的一致性 %（与比对区一致率并列展示；缺省只展示比对统计） */
  blastIdentity?: number
  /** 比对区在提交序列上的起止（1-based 闭区间） */
  qFrom: number
  qTo: number
  /** 比对区在 UniProt 条目编号上的起止（1-based 闭区间） */
  hFrom: number
  hTo: number
  /** 对齐后的提交序列（'-' = 缺口） */
  qSeq: string
  /** 中线：'|' 全同 / '+' 正替代（BLOSUM62 得分>0）/ ' ' 其余 */
  mSeq: string
  /** 对齐后的条目序列（'-' = 缺口） */
  hSeq: string
  /** 比对区一致率 %（v2.98 非缺口列口径：全同列 / 非缺口对齐列 — 缺口列不稀释一致率） */
  identity: number
  /** 正替代率 %（v2.98 非缺口列口径；含全同 — BLAST Positives 改非缺口分母） */
  positives: number
  /** 缺口残基总数（两侧合计） */
  gaps: number
  /** 对齐列数 */
  alignLen: number
  /** 提交序列全长 */
  qLen: number
  /** 条目序列全长 */
  hLen: number
  /** 比对方法：'exact-substring' 精确子串直铺 / 'local-sw-blosum62' 局部比对 */
  method: 'exact-substring' | 'local-sw-blosum62'
}

export interface JobSummary {
  uniprot: {
    uniprotId: string
    entryName: string
    proteinName: string
    geneNames: string[]
    organism: string
    sequenceLength: number
    /** v2.31：PTM/Processing 分子加工条目（聚合蛋白切割产物区段 — nsp 归属计算用；历史作业缺省） */
    processingChains?: UniprotProcessingChain[]
    /** v2.31：评估区间归属的 nsp 标注（如 "nsp5" / "nsp12-nsp16"；题目/列表区分同名截短靶点；历史作业缺省） */
    nspLabel?: string
  }
  directPdbCount: number
  blastHitCount: number
  coverage: number
  scores: Scores
  methodStats: MethodStats
  ligandCount: number
  literatureCount: number
  imageCount: number
  durationMs: number
  /** v2.27：实际生效的评估范围（UniProt 残基编号 — 手动指定或构建比对/表格区间推导；历史作业缺省） */
  range?: [number, number]
  /** v2.29：生效区间的来源标签（手动指定 / 构建比对推导 / 结构域匹配（UniProt 注释））
   *  — 结果页与折叠区文案用；历史作业缺省 */
  rangeSource?: string
  /** v2.29：与评估区间无链范围重叠的 PDB 结构（折叠保留展示 — 灰色行；上限 200）
   *  上表仅展示范围重叠优先结构。历史作业缺省。 */
  rangeOutsidePdbs?: PdbEntry[]
  /** v2.29：与评估区间无重叠的 BLAST 同源命中（折叠保留展示；上限 100）；历史作业缺省 */
  rangeOutsideBlastHits?: BlastHit[]
  /** v2.59：BLAST nr 全库检索命中（靶点身份识别级联实际执行 nr 检索时存档，≤20 条；
   *  报告/结果页展示「前 5 条直出 + 其余折叠」；nr 未执行/无命中/历史作业缺省） */
  blastNrHits?: BlastNrHit[]
  /** v2.95：nr 命中实际检索通道：'ebi' = EBI UniProtKB 全库兜底（NCBI nr 失败后
   *  的替补 — 结果页/报告面板如实标注）；历史作业缺省 = NCBI BLAST nr */
  blastNrProvider?: 'ncbi' | 'ebi'
  /** v2.82：EBI UniProt 库（Swiss-Prot）序列匹配命中（身份级联 v2.44 通道实际执行
   *  且有命中时存档，≤20 条；报告/结果页展示；历史作业缺省） */
  uniprotBlastHits?: BlastNrHit[]
  /** 合并评估（UniProt+序列同靶点）时的构建信息 */
  construct?: ConstructInfo
  /** BLAST 执行状态（v1.7+ 作业存在；历史作业缺省） */
  blast?: BlastStatusInfo
  /** 覆盖区间描述（v1.11 起入库，供合并报告 digest 引用；历史作业缺省） */
  coverageText?: string
  /** 未覆盖区间描述（同上） */
  gapText?: string
  /** v2.13：覆盖区间（合并报告各靶点单独评估页的覆盖率区段图 SVG 用；历史作业缺省） */
  coveredRanges?: Array<[number, number]>
  /** 聚集形式（寡聚态）分析（v1.24+ 作业存在；历史作业缺省） */
  oligomer?: OligomerAnalysis
  /** v1.29：互作复合物证据分析（无直接结构时；有证据时报告/评分消费） */
  interaction?: InteractionAnalysis
  /** 分子量增重策略分析（v1.26+ 作业存在；历史作业缺省；applicable=false 时也存档） */
  mwAugment?: MwAugmentAnalysis
  /** LLM 报告生成是否至少部分成功（v1.7+） */
  /** v2.0：配体归一与研究数据（用户输入/上传文件/评估表识别 → RCSB 三位 ID + 含该配体结构列表） */
  ligands?: LigandResolution[]
  /** v2.0：AlphaFold 预测结构信息（报告头图来源；无预测/渲染失败时 available=false） */
  alphafold?: AlphafoldSummaryInfo
  /** v2.15：ESMFold 公共 API 预测结构信息（AFDB 无收录时的兜底；失败/超限 available=false） */
  esmfold?: EsmfoldSummaryInfo
  reportLlmOk?: boolean
  /** v2.41：LLM 报告未完整生成的章节数（失败/放弃重试的章节；缺省或 0 = 完整）—
   * 高通量运行据此标记「报告不完整」靶点，可一键重跑补齐 */
  reportLlmMissing?: number
  /** v2.13：deferred 批次同样按单靶点流程生成完整独立报告（展示并入合并报告的
   * 靶点单独评估页）；reportDeferred 仅表示 HTML 不单独落盘 */
  reportDeferred?: boolean
  /** 批次关系说明（v1.8+ 非关联批量时 LLM 在报告中说明独立/复合物定位） */
  batchNote?: string
  /** v2.16：序列靶点身份识别（无 UniProt 归属时的命名证据链；历史作业缺省） */
  targetIdentity?: TargetIdentityInfo
  /** v2.96：身份识别序列比对（非 100% 一致性归属的证据可视化 — 报告 BLAST 章节
   *  「序列比对」面板数据源；bestEffort 最高同源回填 / BLAST 归属 <100% 时存档；
   *  历史作业缺省 = 无比对面板） */
  identityAlignment?: IdentityAlignment
  /** v2.45：序列靶点原始标签头（报告导入标签精确匹配用；历史作业缺省） */
  sequenceHeader?: string
  /** v2.45：提交序列 SHA-256 前 16 hex（报告导入 SHA 精确匹配用；历史作业缺省） */
  seqSha?: string
  /** v2.46：UniProt DOMAIN 结构域区间（合并报告重渲染时预测结构视图「按域着色」用；
   *  仅 AFDB 引擎（残基编号 = UniProt 坐标）时落库；无 DOMAIN 注释/历史作业缺省） */
  afDomains?: AfDomainRange[]
}

// ─── AlphaFold 预测结构（v2.0 报告头图）────────────────────────────

/** 作业摘要中的 AlphaFold 信息（图片本体以 base64 嵌入 HTML 报告，摘要只存元数据） */
export interface AlphafoldSummaryInfo {
  available: boolean
  /** 模型标识（如 AF-P00533-F1） */
  modelId?: string
  /** 平均 pLDDT（0-100） */
  globalPlddt?: number | null
  /** 模型版本 */
  version?: number
  /** pLDDT ≥90 区段占比（0-1） */
  fracVeryHigh?: number | null
  /** 渲染失败/无预测原因（available=false 时） */
  note?: string
}

// ─── ESMFold 公共预测结构（v2.15 AFDB 兜底）──────────────────────

/** 作业摘要中的 ESMFold 信息（ESM Atlas 公共 API — 无 UniProt 归属 / AFDB 无
 *  收录的靶点兜底；模型文本存 db/cache/esmfold/{cacheKey}.pdb，摘要只存元数据） */
export interface EsmfoldSummaryInfo {
  available: boolean
  /** 模型标识（固定 'ESMFold v1'） */
  modelId?: string
  /** 平均 pLDDT（0-100，已从 0-1 标度归一） */
  globalPlddt?: number | null
  /** pLDDT ≥90 区段占比（0-1） */
  fracVeryHigh?: number | null
  /** 预测序列长度（清洗后标准字符数） */
  sequenceLength?: number
  /** 磁盘缓存键（序列 sha1 前 20 位）— 合并报告据此直读模型文本 */
  cacheKey?: string
  /** 不可用原因（available=false 时：超限/超时/服务退化） */
  note?: string
}

// ─── 靶点关系判断（v1.8 批量评估；v1.10 增 homologous）────────────

export type TargetRelationType =
  | 'complex'          // 复合物亚基：共表达/共纯化解析复合物结构
  | 'antibody-antigen' // 抗体-抗原对：Fab/scFv 与靶抗原复合物
  | 'fusion'           // 融合构建：同一构建中串联多个结构域
  | 'homologous'       // 同源蛋白家族（v1.10）：直系/旁系同源或同一蛋白变体 — 家族级合并评估
  | 'pathway'          // 同通路/同疾病关联：生物学功能相关但非物理复合
  | 'independent'      // 相互独立的项目
  | 'other'            // 其他关联（LLM 文本说明）

export interface RelationJudgment {
  /** 是否建议合并为一份报告 */
  related: boolean
  relationType: TargetRelationType
  /** 判断置信度 */
  confidence: 'high' | 'medium' | 'low'
  /** 判断依据（≤300 字，给用户看） */
  rationale: string
  /** 对结构解析策略的建议（复合物共表达/复合物组装等，≤200 字） */
  strategy: string
  /** 判断失败时前端降级为「未判断」 */
  error?: string
  /** 家族序列一致性证据（v1.10 系统比对，供合并报告矩阵/展示；LLM 判断不依赖但引用） */
  homologPairs?: HomologPair[]
  /** ≥90% 高一致组（v1.11）：组内仅家族代表执行一次 BLAST，其余成员委托共享结果 */
  blastGroups?: BlastGroup[]
}

/** ≥90% 高一致同源组（v1.11 BLAST 委托）：按 ≥ 阈值的靶点对做连通分量，组内共享一次同源检索 */
export interface BlastGroup {
  /** 组标识（同批次内唯一，随请求流转） */
  groupKey: string
  /** 组内成员 UniProt ID */
  members: string[]
  /** 组内成员两两一致性的最小值（连通判据为相邻对 ≥90%） */
  minIdentity: number
}

export interface HomologPair {
  a: string
  b: string
  /** 一致性估计（0-100；不同源对为 0） */
  identity: number
  method: string
}

/** 评估表序列 → 靶点归属（v1.10 同源归并：序列不再静默丢弃，全部显性呈现） */
export interface SequenceAttribution {
  /** parsed.sequences 中的下标（稳定标识） */
  index: number
  header: string
  length: number
  /** 归属判定 */
  kind: 'construct' | 'homolog' | 'antibody' | 'unmatched'
  /** 最佳匹配靶点（kind ≠ antibody/unmatched 时存在） */
  uniprotId?: string
  /** 与最佳匹配靶点的一致性（0-100） */
  identity?: number
  /** 对应全长区间（构建序列且锚定成功时存在，1-based） */
  start?: number | null
  end?: number | null
  /** 展示用说明 */
  note: string
}

/** 关系类型 → 中文描述（前后端共用） */
/** v2.48.1：参数放宽为 string + default 兜底 — 运行时 relation.relationType 可能来自
 *  未枚举校验的历史/外部输入（describeRelationType 无匹配时隐式 undefined 曾致
 *  esc(undefined) 渲染崩溃）；非空未知字符串原样返回（调用方均经 esc() 转义，展示安全） */
export function describeRelationType(t: string): string {
  switch (t as TargetRelationType) {
    case 'complex': return '复合物亚基（物理相互作用）'
    case 'antibody-antigen': return '抗体-抗原配对'
    case 'fusion': return '融合构建（多结构域串联）'
    case 'homologous': return '同源蛋白家族（直系/旁系同源）'
    case 'pathway': return '同通路/功能相关'
    case 'independent': return '相互独立'
    case 'other': return '其他关联'
    default: return (t || '').trim() || '其他关联'
  }
}

// ─── docx 解析 ────────────────────────────────────────────────────────────────────

export interface ParsedSequence {
  header: string
  seq: string
  length: number
  /** 序列角色（v1.7+）：antibody = 检测为抗体序列（自动跳过 BLAST）；antigen = 靶点/构建序列 */
  role?: 'antibody' | 'antigen'
}

export interface ParsedImage {
  id: string
  kind: AssetKind
  caption: string
  mime: string
  sizeKB: number
  /** 类型由 VLM 视觉识别判定（false/缺省 = 关键词分类） */
  vlmKind?: boolean
  /** v2.3 直传（无状态）模式：图片以 data URI 内联随响应返回（有状态部署走 /api/assets/{id}） */
  dataUri?: string
}

export interface DocxParsed {
  uniprotIds: string[]
  sequences: ParsedSequence[]
  genes: string[]
  docTextSummary: string
  images: ParsedImage[]
  /** 无法提取的图片数（格式不支持/损坏/超限），仅在有跳过时存在 */
  skippedImages?: number
  /** 提取出的客户目标/项目要求类文本（给 LLM） */
  goalHints: string[]
  /** 文档标题（首个非空行猜测，≤80 字，仅入 parsed.json 不返回前端） */
  docTitle?: string
  /** 全文文本（截断 ≤14000 字，仅入 parsed.json 供 LLM 解析，不返回前端） */
  fullText?: string
}

// ─── 评估表 LLM 智能解析（FormInsights）───────────────────────────────────

/** v2.24 非标准评估表兼容：蛋白名称 → UniProt accession 解析结果（UniProt REST 权威命中） */
export interface ResolvedUniprot {
  /** 输入名称（如 TL1A / PD-L1 / 中文蛋白名译出的英文名） */
  name: string
  accession: string
  entryName?: string
  proteinName?: string
  geneNames?: string[]
  organism?: string
  /** Swiss-Prot reviewed 条目 */
  reviewed: boolean
  /** 命中字段：gene = 基因符号/别名精确命中；protein = 蛋白名命中；text = 全文检索兜底 */
  matchedOn: 'gene' | 'protein' | 'text'
  seqLength?: number
  /** 备选命中（最多 2 条：近缘物种 / 未评审异构体） */
  alternates?: Array<{ accession: string; proteinName?: string; organism?: string; reviewed: boolean }>
}

/** LLM 从评估表内容中提取的结构化要点 */
export interface FormInsights {
  /** 靶点蛋白名（如“表皮生长因子受体”） */
  proteinName?: string
  geneNames?: string[]
  organism?: string
  /** 客户目标（项目目的/交付诉求） */
  goals: string[]
  /** 待解决的科学问题 */
  scientificQuestions: string[]
  /** 实验数据/样品状态要点（无图时的文本证据，如表达量、纯度描述） */
  experimentalSummary?: string
  /** 构建/序列说明（截短边界、突变、标签等） */
  sequenceNotes?: string
  /** 同源蛋白/参考蛋白信息 */
  homologs?: string
  /** 风险与关注点 */
  keyConcerns?: string[]
  /** 解析来源：llm = 大模型提取；regex = 规则兜底 */
  /** v2.0：文档中提及的配体/化合物（中英文名均可，最多 8 条 — 供配体归一管线消费） */
  ligands?: string[]
  /** v2.24：提取出的靶点名称（基因符号/别名，用于 UniProt 检索，≤12 条） */
  targetNames?: string[]
  /** v2.24：名称→accession 解析命中（评估表无 UniProt/序列时由 UniProt REST 解析） */
  resolvedUniprots?: ResolvedUniprot[]
  /** v2.24：未能解析出 UniProt 的名称（≤8 条，前端提示用户手动补填） */
  unresolvedNames?: string[]
  source: 'llm' | 'regex'
}


// ─── 同靶点 UniProt+序列合并评估（构建信息）─────────────────────────────────

/** 提供序列 vs UniProt 全长序列的比对结果 */
export interface SequenceComparison {
  /** 0-100 近似一致性 */
  identity: number
  /** 是否判定为同一靶点（identity ≥ 85 或完全子串） */
  sameTarget: boolean
  providedLength: number
  fullLength: number
  /** 估计对应全长 1-based 起始位（锚定失败为 null） */
  start: number | null
  /** 估计对应全长 1-based 结束位 */
  end: number | null
  method: 'exact-substring' | 'anchored' | 'seed-chain' | 'kmer'
  /** v2.30：种子链比对的提供序列覆盖区段（1-based 闭区间；标签头等未覆盖段不计入 —
   *  BLAST 查询坐标换算用。锚定法隐含 provStart=1/provEnd=providedLength，缺省） */
  provStart?: number
  provEnd?: number
}

/** 作业汇总中的构建信息（合并评估时存在） */
export interface ConstructInfo {
  providedLength: number
  fullLength: number
  identity: number
  sameTarget: boolean
  start: number | null
  end: number | null
}

// ─── 进度 ─────────────────────────────────────────────────────────────────────

export interface StageInfo {
  key: string
  label: string
  state: 'done' | 'active' | 'pending'
  percent: number
}

export interface JobProgress {
  stage: string
  percent: number
  message: string
  stages: StageInfo[]
}

export const STAGE_DEFS: Array<{ key: string; label: string }> = [
  { key: 'input', label: '输入解析' },
  { key: 'uniprot', label: 'UniProt 元数据' },
  { key: 'rcsb', label: 'PDB 结构检索' },
  { key: 'pdbe', label: 'PDBe 覆盖率' },
  { key: 'pubmed', label: '文献检索' },
  { key: 'blast', label: 'BLAST 同源检索' },
  { key: 'score', label: '评分计算' },
  { key: 'report', label: 'LLM 报告生成' },
]

/** 各阶段的进度区间（起点/终点百分比）— 与 pipeline 实际执行顺序一致（v1.8 起 BLAST 收集晚于文献检索） */
export const STAGE_RANGES: Record<string, [number, number]> = {
  input: [0, 5],
  uniprot: [5, 15],
  rcsb: [15, 40],
  pdbe: [40, 50],
  pubmed: [50, 60],
  blast: [60, 75],
  score: [75, 80],
  report: [80, 100],
}

/**
 * UniProt accession 正则：
 *  - 6 位规范：[OPQ][0-9][A-Z0-9]{3}[0-9] / [A-NR-Z][0-9][A-Z][A-Z0-9]{2}[0-9]
 *  - 10 位（TrEMBL/isoform 派生，如 A0A8G0KJC2）：6 位核心 + [A-Z0-9]{3}[0-9]
 *  - isoform 后缀 -N
 * 前后 guard（lookaround）防止匹配更长字母数字 token 的片段（如 "A0A8G0KJC2X" 整体不匹配）
 */
export const UNIPROT_RE =
  /(?<![A-Z0-9])(?:[OPQ][0-9][A-Z0-9]{3}[0-9]|[A-NR-Z][0-9][A-Z][A-Z0-9]{2}[0-9])(?:[A-Z0-9]{3}[0-9])?(?:-[0-9]+)?(?![A-Z0-9])/g

export function isValidUniprotId(s: string): boolean {
  return /^(?:[OPQ][0-9][A-Z0-9]{3}[0-9]|[A-NR-Z][0-9][A-Z][A-Z0-9]{2}[0-9])(?:[A-Z0-9]{3}[0-9])?(?:-[0-9]+)?$/i.test(s.trim())
}

/** 氨基酸序列清洗：仅保留标准 20 种 + 少数常见修饰字符 */
export function cleanSequence(input: string): { seq: string; header: string } {
  const lines = input.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
  const headerLines = lines.filter(l => l.startsWith('>'))
  let body = lines.filter(l => !l.startsWith('>')).join('')
  body = body.replace(/\s+/g, '').replace(/[^ACDEFGHIKLMNPQRSTVWYBXZJUO*-]/gi, '')
  return { seq: body.toUpperCase(), header: headerLines[0]?.slice(1) ?? '' }
}

export function looksLikeProteinSequence(s: string): boolean {
  const seq = cleanSequence(s).seq
  if (seq.length < 30) return false
  // 必须主要由标准氨基酸构成（排除 DNA：T 出现率过高且无 U 偏好）
  const valid = seq.replace(/[^ACDEFGHIKLMNPQRSTVWY]/g, '').length
  return valid / seq.length >= 0.9
}

/* ---------------- 评估表文本结构辅助（客户端 / 服务端共用） ---------------- */

/** 评估表末尾的「填写范例 / 填写说明」模板段标记（非客户填写内容） */
const FORM_TEMPLATE_TAIL_RE = /填写范例|范例说明|填写说明|示例说明|以下为(?:填写)?范例/

/**
 * 截去评估表末尾的填写范例 / 说明模板段（模板中的「一、项目目的：例如……」等
 * 是表单自带说明而非客户目标，提取客户信息前应先剔除）。找不到标记时原样返回。
 */
export function cutFormTemplateTail(text: string): string {
  const idx = text.search(FORM_TEMPLATE_TAIL_RE)
  return idx > 0 ? text.slice(0, idx) : text
}

/** 目标类字段标签（评估表常见行式：编号可有可无、冒号可有可无） */
export const GOAL_LABEL_RE =
  /^(?:\d+\s*[.、]\s*)?(?:[一二三四五六七八九十]{1,3}\s*[、.．]\s*)?(?:预期目标[一二三四五六七八九十\d]{0,3}|项目目的|项目目标|客户目标|研究目的|研究目标|项目需求|预期成果|交付目标|拟解决的关键问题|拟解决问题)\s*[：:]?\s*(.*)$/

/** 目标标签独占一行时，取后续行作值需要排除的「表单区段标题 / 无关字段」样式 */
export const FORM_SECTION_HEADER_RE =
  /^(?:[一二三四五六七八九十]{1,3}\s*[、.．]\s*)?(?:基本信息|服务需求|样品信息|项目情况简述|项目预算|项目期望完成时间|其他项目|联系信息|审批|意见|签名|日期|预算|期望完成时间)\b|^[一二三四五六七八九十]{1,3}\s*[、.．]/

/**
 * v2.69：从导入的既有报告解析出的单靶点统计快照（客户端解析，随运行记录
 * localStorage 持久化；汇总报告生成时随载荷发服务端 — 消毒后构建完整统计行，
 * 与本次评估同权参与评分分布/均值，行内标「载入」徽标）。
 * 字段与 HtDashboardRow 的统计列同构（评分/计数/覆盖/展示信息）。
 */
export interface ImportedReportStats {
  /** 综合可行性总分（0-10） */
  overall: number
  xray: number
  cryoem: number
  nmr: number
  /** 直接结构数（报告刊头「结构证据」行） */
  pdbCount: number
  /** BLAST 同源命中数 */
  blastHitCount: number
  literatureCount: number
  methodXrayCount: number
  methodCryoemCount: number
  methodNmrCount: number
  /** 最佳分辨率（Å；无结构证据时 null） */
  bestResolution: number | null
  /** 结构覆盖率（0-100） */
  coverage: number
  /** 蛋白名称（报告刊头） */
  proteinName?: string
  /** 物种（报告刊头） */
  organism?: string
  /** UniProt accession（仅真 UniProt 靶点的报告携带 — 序列靶点的同源命中不冒充） */
  uniprotId?: string
  /** 评估区间（报告题目「残基 X-Y」） */
  range?: [number, number]
  /** 序列长度 aa（报告刊头） */
  seqLength?: number
}
