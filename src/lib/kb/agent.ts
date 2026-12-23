/**
 * 知识库 LLM 问答引擎（P3 — Agentic Hybrid RAG）。
 *
 * 采用「结构化规划（Tool Selection）→ 并行查库（SQL + FTS5/向量）→ 强制溯源合成」三步管线：
 * 1. 全供应商兼容：通过统一 `unifiedLlmChat` 驱动，不依赖特定供应商的原生 function-calling
 *    方言，内置 Z.ai / OpenAI / Anthropic / Gemini / DeepSeek / 通义 / MiniMax / Ollama 全兼容。
 * 2. 确定性兜底：即便规划 JSON 失败，也会按当前 targetId 与问题自动执行混合检索 + 档案读取，
 *    确保每次问答都基于真实知识库证据。
 * 3. 严格防幻觉与引用溯源：返回结构化 `citations`（含原文摘录与外链）及 `toolTrace`（工具调用轨迹）。
 */
import { z } from 'zod'
import { db } from '@/lib/db'
import { unifiedLlmChat, unifiedLlmChatStream, getEngineSummary } from '@/lib/eval/llm-provider'
import { stripReasoning } from '@/lib/eval/llm'
import { generateStructured } from '@/lib/agent/runtime'
import { createExternalEvidenceTools } from '@/lib/agent/tools/external-evidence-tools'
import type { AgentTool } from '@/lib/agent/types'
import { ensureKbSchema } from './schema-init'
import { aggregateKbMetrics, compareKbTargets, getKbTargetProfile, queryKbStructures, searchKbChunks } from './query'
import {
  extractRelevantMarkdownSections,
  resolveBatchReportKbContext,
  resolveJobKbContext,
} from './job-context'
import { compressChatHistory } from './chat-history'
import { resolveProjectKbContext } from '@/lib/projects/service'
import { CONSTRUCT_STATUS_MAP, STAGE_MAP } from '@/lib/projects/constants'

export type KbSourceScope = 'all' | 'public_db' | 'internal_exp' | 'genius_report'

const PUBLIC_SOURCE_TYPES = ['uniprot_profile', 'uniprot_features', 'pdb_conditions', 'emdb_map', 'pdbe_kb_sites', 'pubmed_abstract', 'pmc_methods', 'europe_pmc_methods', 'chembl_ligands', 'alphafold_domains', 'string_ppi', 'open_targets']
const INTERNAL_SOURCE_TYPES = ['genius_report', 'project_retrospective', 'internal_note', 'eval_table', 'report_chapter', 'project_overview', 'project_constructs', 'project_execution', 'project_delivery']
const GENIUS_SOURCE_TYPES = ['genius_report', 'project_retrospective']

export interface KbChatTurn {
  role: 'user' | 'assistant'
  content: string
}

export interface KbCitation {
  anchor: string
  entityType: 'target' | 'structure' | 'literature' | 'ligand' | 'project_note' | 'report'
  entityId: string
  title: string
  snippet: string
  url?: string
}

export interface KbToolTrace {
  tool: string
  args: Record<string, unknown>
  hitCount: number
}

export type KbStreamEvent =
  | { type: 'status'; phase: 'planning' | 'retrieving' | 'synthesizing'; message: string }
  | { type: 'tool'; trace: KbToolTrace }
  | { type: 'delta'; text: string }
  | { type: 'done'; result: KbChatResult }
  | { type: 'error'; message: string }

export interface KbChatResult {
  answer: string
  citations: KbCitation[]
  toolTrace: KbToolTrace[]
  engine: string
  durationMs: number
}

export interface PlannedToolCall {
  tool:
    | 'get_target_profile'
    | 'query_structures'
    | 'search_knowledge_chunks'
    | 'get_ligand_structures'
    | 'list_kb_targets'
    | 'aggregate_kb_metrics'
    | 'compare_targets'
    | 'search_lab_retrospectives'
    | 'fetch_pdb_experimental_meta'
    | 'search_pmc_methods'
  args: Record<string, unknown>
}

const EXTERNAL_COPILOT_TOOLS = new Set<PlannedToolCall['tool']>([
  'fetch_pdb_experimental_meta',
  'search_pmc_methods',
])

const PLANNER_SYSTEM = `你是结构生物学知识库的检索规划器。根据用户问题和可选的当前靶点上下文，输出 1 到 3 个最精准的知识库查询工具调用（严格 JSON 数组，不要输出任何额外解释）。

可用工具：
1. get_target_profile: 查询某靶点的完整 UniProt 档案（功能、亚基/寡聚态、结构域、跨膜区、糖基化、突变、疾病、异构体、ChEMBL/DrugBank 交叉引用）。
   args: { "query": "UniProt ID 或基因名或蛋白名" }
2. query_structures: 按实验属性精确筛选 PDB 结构（表达宿主、方法、分辨率上限、配体、构建突变、结晶条件、电镜参数、R-free）。
   args: { "targetId"?: "UniProt ID", "method"?: "xray|cryoem|nmr", "maxResolution"?: number, "hostOrganism"?: "如 coli/Sf9/HEK/Spodoptera/Homo sapiens", "ligand"?: "CCD ID 或配体名", "hasMutation"?: boolean, "directOnly"?: boolean, "limit"?: number }
3. search_knowledge_chunks: 对文献完整摘要、PMC 开源全文 Methods 实验方案、UniProt 注释、PDB 实验条件、客户评估表、已有评估报告做关键词/语义混合检索。
   args: { "query": "检索关键词（中英文专业术语组合效果最佳）", "targetId"?: "UniProt ID", "sourceTypes"?: ["genius_report"|"project_retrospective"|"pmc_methods"|"europe_pmc_methods"|"emdb_map"|"pdbe_kb_sites"|"string_ppi"|"open_targets"|"chembl_ligands"|"alphafold_domains"|"pubmed_abstract"|"uniprot_profile"|"uniprot_features"|"pdb_conditions"|"internal_note"|"eval_table"|"report_chapter"], "limit"?: number }
   提示：涉及表达载体/纯化缓冲液/去垢剂/制样细节优先加 "pmc_methods"/"europe_pmc_methods"；涉及电镜显微镜/载网/颗粒数/EMPIAR 优先加 "emdb_map"；涉及配体结合口袋残基/结构质量验证优先加 "pdbe_kb_sites"；涉及共表达伴侣蛋白/互作网络优先加 "string_ppi"；涉及临床药物管线/成药性优先加 "open_targets"；涉及工具化合物亲和力优先加 "chembl_ligands"；涉及截短设计/IDR 优先加 "alphafold_domains"；涉及内部制样条件/去垢剂/载网/Blot 参数/冷冻电镜实测结果或历史复盘避坑时，优先加 "genius_report" 与 "project_retrospective"。
4. get_ligand_structures: 查询某配体的理化性质及所有含该配体的共晶结构。
   args: { "ligand": "CCD ID 或配体名称" }
5. list_kb_targets: 列出知识库中已收录的靶点清单（当用户问“知识库里有哪些靶点”或跨靶点盘点时使用）。
   args: { "query"?: "可选过滤词" }
6. aggregate_kb_metrics: 按标准表达宿主（E. coli / Insect / Mammalian / Yeast）、实验方法（X-ray / Cryo-EM / NMR）、分辨率档位与高频配体做精确分组聚合统计。
   args: { "targetId"?: "可选单靶点 UniProt ID，省略则聚合全库", "directOnly"?: boolean }
7. compare_targets: 对 2–10 个靶点做并排结构化对比（结构数、方法分布、最优分辨率、标准表达宿主、配体、文献与 PMC Methods 数、跨膜/糖基化特征）。
   args: { "targets": ["UniProt ID 或基因名或蛋白名", ...] }（空数组默认对比库内最近 8 个靶点）
8. search_lab_retrospectives: 直接检索本实验室项目里程碑中的实测参数（宿主/去垢剂/产量/分辨率）与失败避坑复盘记录（返回 [项目:CODE] 锚点）。
   args: { "query"?: "关键词（如 DDM/LMNG/HEK293F/靶点名）", "targetId"?: "UniProt ID", "onlyPitfalls"?: boolean }
9. fetch_pdb_experimental_meta: 【联网补采·RCSB GraphQL】实时拉取指定 PDB ID（≤5 个）的表达宿主、突变体、结晶条件与 Cryo-EM 载网/颗粒参数（本地库缺失实验细节或用户指定具体 PDB ID 时使用）。
   args: { "pdbIds": ["4UFR", "4KNG"] }
10. search_pmc_methods: 【联网补采·Europe PMC】实时检索开源结构论文的 Materials & Methods 实验段落（表达载体、去垢剂、纯化缓冲液与制样条件）。
   args: { "query": "英文检索词（如 LGR5 HEK293F LMNG cryo-EM）", "maxArticles"?: number }

只返回 JSON 数组，例如：
[{"tool":"query_structures","args":{"targetId":"P00533","maxResolution":2.5}},{"tool":"search_lab_retrospectives","args":{"targetId":"P00533"}}]`

const ANSWER_SYSTEM = `你是 TargetEval 知识库的资深结构生物学与药物研发专家助手。请严格基于【检索到的知识库证据】针对性回答用户问题，并遵守以下输出规范以确保结果完整、稳定、可直接用于实验决策：

1. **结论先行与完整性底线**：
   - 先用 2–3 句给出核心结论，再使用规范的 Markdown 表格或编号分节展开详情（简体中文，专业术语、基因名、配体名、宿主学名保留英文）。
   - **严禁省略敷衍**：不得使用“略”“同上”“其余参见上文”“等等”跳过关键条目；证据中命中 ≤15 条结构/文献时尽量逐条完整列出，超过时注明“共检索到 N 条，下表列出代表性前 M 条”。
   - **缺失值统一占位**：证据中未披露的字段统一填 \`未披露\` 或 \`—\`，不得缺列、错列，更严禁凭记忆编造不存在的 PDB ID、PMID、分辨率、宿主或突变。

2. **标准 Markdown 表格规范**（所有表格单元格禁止内嵌换行，多项用 \`；\` 分隔，列数必须严格对齐）：
   - 涉及**结构与实验条件汇总**时，优先采用固定 7 列：
     \`| PDB ID | 方法 | 分辨率(Å) | 表达宿主 | 构体/截断与突变 | 配体/去垢剂/缓冲液 | 文献来源 |\`
   - 涉及**多靶点/多方案对比**时，优先采用固定 4 列：
     \`| 对比维度 | 方案/靶点 A | 方案/靶点 B | 差异与推荐建议 |\`
   - 涉及**文献 Methods 梳理**时，优先采用固定 5 列：
     \`| 文献来源 | 关联 PDB | 表达宿主与载体 | 关键纯化/去垢剂/缓冲液条件 | 核心结论 |\`
   - 涉及**表达纯化/制样 SOP** 时，按固定 5 节输出：\`1. 构体与标签设计\` → \`2. 表达系统与培养\` → \`3. 裂解/增溶与缓冲液配方\` → \`4. 纯化/结晶/Cryo-EM 制样参数\` → \`5. 风险点与排坑建议\`。

3. **强制可点击引用锚点**：
   - 每条具体事实、数据、实验条件、突变位点或文献结论后，必须紧跟证据中的标准锚点（如 \`[PDB:8KFX]\`、\`[PMID:38123456]\`、\`[PMC:PMC10123456]\`、\`[UniProt:P00533]\`、\`[Genius:...]\`、\`[复盘:...]\`、\`[内部记录:...]\`、\`[评估任务:...]\`），系统会自动将 PDB / PMID / PMC 渲染为可直达 RCSB / PubMed / PMC 的外链。
   - 必须明确区分「公共数据库/文献报道」与「本实验室内部实测记录/评估任务」。

4. **内部实测优先与外部文献对照**：
   - 若检索证据同时包含本实验室 Genius 实测报告（\`[Genius:...]\` / \`[Genius报告:...]\`）或项目复盘卡（\`[复盘:...]\`）与外部公共库先例（\`[PDB:...]\` / \`[PMC:...]\`），优先给出内部实测结论（去垢剂、载网、Blot 参数、表达宿主与实测分辨率），再与外部先例做并排 Markdown 表格对照，明确指出差异与避坑建议。
   - 若知识库证据未覆盖用户问及的某项信息，必须如实说明「当前知识库中暂未收录该项数据」。`

export function parsePlannerCalls(raw: string): PlannedToolCall[] {
  const cleaned = stripReasoning(raw)
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
  const match = cleaned.match(/\[[\s\S]*\]/)
  if (!match) return []
  try {
    const arr = JSON.parse(match[0]) as unknown
    if (!Array.isArray(arr)) return []
    const validTools = new Set([
      'get_target_profile',
      'query_structures',
      'search_knowledge_chunks',
      'get_ligand_structures',
      'list_kb_targets',
      'aggregate_kb_metrics',
      'compare_targets',
      'search_lab_retrospectives',
      'fetch_pdb_experimental_meta',
      'search_pmc_methods',
    ])
    const out: PlannedToolCall[] = []
    for (const item of arr) {
      if (item && typeof item === 'object' && 'tool' in item) {
        const t = String((item as { tool: unknown }).tool)
        const args = (item as { args?: unknown }).args
        if (validTools.has(t)) {
          out.push({
            tool: t as PlannedToolCall['tool'],
            args: args && typeof args === 'object' && !Array.isArray(args) ? (args as Record<string, unknown>) : {},
          })
        }
      }
      if (out.length >= 3) break
    }
    return out
  } catch {
    return []
  }
}

/** P4-2：从外部补采工具文本中抽取可点击的 PDB / PMC / PMID 引用锚点 */
export function extractExternalCitationsFromText(text: string): KbCitation[] {
  const out: KbCitation[] = []
  const seen = new Set<string>()

  for (const m of text.matchAll(/\b(?:PDB[:\s]*)?([0-9][A-Z0-9]{3})\b/gi)) {
    const full = m[0]
    const id = m[1].toUpperCase()
    if (/^(19|20)\d{2}$/.test(id)) continue
    if (!full.toUpperCase().startsWith('PDB')) continue
    const anchor = `[PDB:${id}]`
    if (seen.has(anchor)) continue
    seen.add(anchor)
    out.push({
      anchor,
      entityType: 'structure',
      entityId: id,
      title: `RCSB 实验元数据 · ${id}`,
      snippet: `实时补采自 RCSB PDB GraphQL（${id}）`,
      url: `https://www.rcsb.org/structure/${id}`,
    })
  }

  for (const m of text.matchAll(/\b(PMC\d{5,10})\b/gi)) {
    const id = m[1].toUpperCase()
    const anchor = `[PMC:${id}]`
    if (seen.has(anchor)) continue
    seen.add(anchor)
    out.push({
      anchor,
      entityType: 'literature',
      entityId: id,
      title: `Europe PMC Open Access · ${id}`,
      snippet: `实时补采自 Europe PMC Materials & Methods（${id}）`,
      url: `https://pmc.ncbi.nlm.nih.gov/articles/${id}/`,
    })
  }

  for (const m of text.matchAll(/PMID[:\s]*(\d{6,9})/gi)) {
    const id = m[1]
    const anchor = `[PMID:${id}]`
    if (seen.has(anchor)) continue
    seen.add(anchor)
    out.push({
      anchor,
      entityType: 'literature',
      entityId: id,
      title: `PubMed 文献 · PMID:${id}`,
      snippet: `关联文献 PMID:${id}`,
      url: `https://pubmed.ncbi.nlm.nih.gov/${id}/`,
    })
  }

  return out
}

const VERIFIED_ANCHOR_RE = /\[(PDB|PMID|PMC|UniProt|EMDB|ChEMBL|Ligand|AlphaFold|PDBe-KB|STRING|OpenTargets|项目|Genius|Genius报告|复盘):([^\]]+)\]/gi

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * 引用防幻觉核验：
 * 只要锚点存在于 citationMap，或对应 ID 确切出现在本次检索送入模型的 evidenceText 原文中
 * （例如评估报告正文、BLAST 同源结构表、PMC 文献段落中提及的 PDB/PMID），即视为已核实；
 * 仅对完全未在证据中出现过的凭空编造 ID 标注「未在本次检索证据中核实」。
 */
export function verifyAnswerCitations(
  answer: string,
  citationMap: Map<string, KbCitation>,
  evidenceText?: string,
): string {
  const knownAnchorsLower = new Set([...citationMap.keys()].map(k => k.toLowerCase()))
  const knownEntityIdsUpper = new Set([...citationMap.values()].map(c => c.entityId.trim().toUpperCase()))
  const evidenceCache = new Map<string, boolean>()

  const appearsInEvidence = (id: string): boolean => {
    if (!evidenceText || id.length < 3) return false
    const key = id.toUpperCase()
    const cached = evidenceCache.get(key)
    if (cached !== undefined) return cached
    const re = new RegExp(`(?<![A-Za-z0-9_-])${escapeRegExp(id)}(?![A-Za-z0-9_-])`, 'i')
    const hit = re.test(evidenceText)
    evidenceCache.set(key, hit)
    return hit
  }

  return answer.replace(VERIFIED_ANCHOR_RE, (full, _kind, rawId: string) => {
    const cleanId = rawId.trim()
    if (
      knownAnchorsLower.has(full.toLowerCase()) ||
      knownEntityIdsUpper.has(cleanId.toUpperCase()) ||
      appearsInEvidence(cleanId)
    ) {
      return full
    }
    return `${cleanId}（未在本次检索证据中核实）`
  })
}

function externalUrlFor(entityType: KbCitation['entityType'], entityId: string, anchor?: string): string | undefined {
  const pmcMatch = anchor?.match(/\[PMC:(PMC\d+)\]/i)
  if (pmcMatch) return `https://pmc.ncbi.nlm.nih.gov/articles/${pmcMatch[1].toUpperCase()}/`
  const chemblMatch = anchor?.match(/\[ChEMBL:(CHEMBL\d+)\]/i)
  if (chemblMatch) return `https://www.ebi.ac.uk/chembl/target_report_card/${chemblMatch[1].toUpperCase()}/`
  const afMatch = anchor?.match(/\[AlphaFold:([A-Z0-9]+)\]/i)
  if (afMatch) return `https://alphafold.ebi.ac.uk/entry/${afMatch[1].toUpperCase()}`
  const emdbMatch = anchor?.match(/\[EMDB:(EMD-\d+)\]/i)
  if (emdbMatch) return `https://www.ebi.ac.uk/emdb/${emdbMatch[1].toUpperCase()}`
  const pdbeKbMatch = anchor?.match(/\[PDBe-KB:([A-Z0-9]+)\]/i)
  if (pdbeKbMatch) return `https://www.ebi.ac.uk/pdbe/pdbe-kb/proteins/${pdbeKbMatch[1].toUpperCase()}`
  const stringMatch = anchor?.match(/\[STRING:([A-Z0-9]+)\]/i)
  if (stringMatch) return `https://string-db.org/network/${stringMatch[1].toUpperCase()}`
  const epmcMatch = anchor?.match(/\[EuropePMC:(PMC\d+)\]/i)
  if (epmcMatch) return `https://europepmc.org/article/PMC/${epmcMatch[1].toUpperCase()}`
  const otMatch = anchor?.match(/\[OpenTargets:([A-Z0-9]+)\]/i)
  if (otMatch) return `https://platform.opentargets.org/search?q=${otMatch[1].toUpperCase()}`
  if (entityType === 'structure' && /^[0-9A-Z]{4}$/i.test(entityId)) {
    return `https://www.rcsb.org/structure/${entityId.toUpperCase()}`
  }
  if (entityType === 'literature' && /^\d+$/.test(entityId)) {
    return `https://pubmed.ncbi.nlm.nih.gov/${entityId}/`
  }
  if (entityType === 'target' && /^[A-Z0-9]{6,10}$/i.test(entityId)) {
    return `https://www.uniprot.org/uniprotkb/${entityId.toUpperCase()}`
  }
  if (entityType === 'ligand' && /^[A-Z0-9]{1,5}$/i.test(entityId)) {
    return `https://www.rcsb.org/ligand/${entityId.toUpperCase()}`
  }
  return undefined
}

interface ActiveScopeConstraint {
  targetId?: string
  targetIds?: string[]
  pdbIds?: string[]
  entityIds?: string[]
  jobIds?: string[]
}

async function executeToolCall(
  call: PlannedToolCall,
  defaultTargetId: string | undefined,
  sourceScope: KbSourceScope,
  scope: ActiveScopeConstraint,
  citationMap: Map<string, KbCitation>,
  externalToolMap?: Map<string, AgentTool>,
  signal?: AbortSignal,
): Promise<{ trace: KbToolTrace; text: string }> {
  const args = { ...call.args }
  if (
    defaultTargetId &&
    !args.targetId &&
    (call.tool === 'query_structures' ||
      call.tool === 'search_knowledge_chunks' ||
      call.tool === 'aggregate_kb_metrics' ||
      call.tool === 'search_lab_retrospectives')
  ) {
    args.targetId = defaultTargetId
  }

  if (call.tool === 'get_target_profile') {
    const q = String(args.query || defaultTargetId || '').trim()
    const profile = q ? await getKbTargetProfile(q) : null
    if (!profile) {
      return { trace: { tool: call.tool, args, hitCount: 0 }, text: `[get_target_profile(${q})]: 未在知识库中找到匹配靶点。` }
    }
    const anchor = profile.uniprotId ? `[UniProt:${profile.uniprotId}]` : `[Target:${profile.id}]`
    citationMap.set(anchor, {
      anchor,
      entityType: 'target',
      entityId: profile.uniprotId || profile.id,
      title: `${profile.proteinName} (${profile.uniprotId || profile.id})`,
      snippet: (profile.functionText || '').slice(0, 260) || `序列长度 ${profile.sequenceLength ?? '?'} aa · ${profile.organism || ''}`,
      url: profile.uniprotId ? externalUrlFor('target', profile.uniprotId) : undefined,
    })
    const featCounts: Record<string, number> = {}
    const keyFeats: string[] = []
    for (const f of profile.features) {
      const t = String(f.type || '')
      featCounts[t] = (featCounts[t] ?? 0) + 1
      if (['Domain', 'Transmembrane', 'Signal', 'Glycosylation', 'Mutagenesis', 'Active site', 'Binding site', 'Natural variant'].includes(t) && keyFeats.length < 45) {
        keyFeats.push(`${t} ${f.begin}-${f.end}${f.description ? ` (${String(f.description).slice(0, 60)})` : ''}`)
      }
    }
    const summaryObj = {
      anchor,
      id: profile.id,
      uniprotId: profile.uniprotId,
      proteinName: profile.proteinName,
      geneNames: profile.geneNames,
      organism: profile.organism,
      sequenceLength: profile.sequenceLength,
      subcellularLocations: profile.subcellularLocations,
      functionText: (profile.functionText || '').slice(0, 1800),
      subunitText: (profile.subunitText || '').slice(0, 1000),
      tissueSpecificity: profile.tissueSpecificity,
      diseases: profile.diseases.slice(0, 8),
      ptmNotes: profile.ptmNotes.slice(0, 6),
      isoforms: profile.isoforms.slice(0, 8),
      crossRefs: profile.crossRefs,
      oligomer: profile.oligomer,
      featureTypeCounts: featCounts,
      keyFeatures: keyFeats,
      counts: profile.counts,
    }
    return {
      trace: { tool: call.tool, args, hitCount: 1 },
      text: `### 工具结果 get_target_profile ${anchor}\n${JSON.stringify(summaryObj, null, 2)}`,
    }
  }

  if (call.tool === 'query_structures') {
    const res = await queryKbStructures({
      targetId: typeof args.targetId === 'string' ? args.targetId : undefined,
      pdbIds: scope.pdbIds?.length ? scope.pdbIds : undefined,
      method: typeof args.method === 'string' ? args.method : undefined,
      maxResolution: typeof args.maxResolution === 'number' ? args.maxResolution : undefined,
      hostOrganism: typeof args.hostOrganism === 'string' ? args.hostOrganism : undefined,
      ligand: typeof args.ligand === 'string' ? args.ligand : undefined,
      hasMutation: typeof args.hasMutation === 'boolean' ? args.hasMutation : undefined,
      directOnly: typeof args.directOnly === 'boolean' ? args.directOnly : undefined,
      limit: typeof args.limit === 'number' ? Math.min(25, args.limit) : 18,
    })
    for (const item of res.items) {
      citationMap.set(item.citationAnchor, {
        anchor: item.citationAnchor,
        entityType: 'structure',
        entityId: item.pdbId,
        title: `${item.pdbId} · ${item.method || '—'}${item.resolution != null ? ` ${item.resolution}Å` : ''}`,
        snippet: [
          item.title,
          item.hostOrganisms.length ? `宿主: ${item.hostOrganisms.join(', ')}` : '',
          item.mutations.length ? `突变: ${item.mutations.join('; ')}` : '',
          item.ligands.length ? `配体: ${item.ligands.map(l => l.compId).join(', ')}` : '',
        ].filter(Boolean).join(' | ').slice(0, 260),
        url: externalUrlFor('structure', item.pdbId),
      })
    }
    return {
      trace: { tool: call.tool, args, hitCount: res.items.length },
      text: `### 工具结果 query_structures（命中 ${res.items.length} 条）\n${JSON.stringify(res.items, null, 2).slice(0, 12000)}`,
    }
  }

  if (call.tool === 'search_knowledge_chunks') {
    const q = String(args.query || '').trim()
    const allowedByScope = sourceScope === 'public_db'
      ? PUBLIC_SOURCE_TYPES
      : sourceScope === 'genius_report'
        ? GENIUS_SOURCE_TYPES
        : sourceScope === 'internal_exp'
          ? INTERNAL_SOURCE_TYPES
          : null
    let sourceTypes = Array.isArray(args.sourceTypes) ? args.sourceTypes.map(String) : undefined
    if (allowedByScope) {
      const filtered = sourceTypes ? sourceTypes.filter(t => allowedByScope.includes(t)) : []
      sourceTypes = filtered.length > 0 ? filtered : allowedByScope
    }
    const res = await searchKbChunks({
      query: q,
      targetId: typeof args.targetId === 'string' ? args.targetId : undefined,
      targetIds: !args.targetId && scope.targetIds?.length ? scope.targetIds : undefined,
      entityIds: scope.entityIds?.length ? scope.entityIds : undefined,
      jobIds: scope.jobIds?.length ? scope.jobIds : undefined,
      sourceTypes,
      limit: typeof args.limit === 'number' ? Math.min(12, args.limit) : 8,
    })
    for (const item of res.items) {
      if (!citationMap.has(item.citationAnchor)) {
        const et = (['target', 'structure', 'literature', 'project_note', 'report'].includes(item.entityType)
          ? item.entityType : 'report') as KbCitation['entityType']
        citationMap.set(item.citationAnchor, {
          anchor: item.citationAnchor,
          entityType: et,
          entityId: item.entityId,
          title: item.title,
          snippet: item.content.slice(0, 260),
          url: externalUrlFor(et, item.entityId, item.citationAnchor),
        })
      }
    }
    const formatted = res.items
      .map(i => `#### ${i.citationAnchor} ${i.title}（${i.sourceType}）\n${i.content.slice(0, 1400)}`)
      .join('\n\n')
    return {
      trace: { tool: call.tool, args, hitCount: res.items.length },
      text: `### 工具结果 search_knowledge_chunks（模式 ${res.mode}，命中 ${res.items.length} 条）\n${formatted || '无匹配分块'}`,
    }
  }

  if (call.tool === 'get_ligand_structures') {
    const lig = String(args.ligand || '').trim()
    await ensureKbSchema()
    const ligands = await db.kbLigand.findMany({
      where: {
        OR: [
          { compId: lig.toUpperCase() },
          { name: { contains: lig } },
        ],
      },
      include: {
        structures: {
          include: { structure: { select: { pdbId: true, method: true, resolution: true, title: true, hostOrganismsJson: true, pubmedId: true } } },
          take: 15,
        },
      },
      take: 5,
    })
    for (const l of ligands) {
      const anchor = `[Ligand:${l.compId}]`
      citationMap.set(anchor, {
        anchor,
        entityType: 'ligand',
        entityId: l.compId,
        title: `${l.compId}${l.name ? ` (${l.name})` : ''}`,
        snippet: `分子式: ${l.formula || '—'} · MW: ${l.molecularWeight ?? '—'} · 关联结构: ${l.structures.length} 个`,
        url: externalUrlFor('ligand', l.compId),
      })
    }
    return {
      trace: { tool: call.tool, args, hitCount: ligands.length },
      text: `### 工具结果 get_ligand_structures（命中 ${ligands.length} 个配体）\n${JSON.stringify(ligands, null, 2).slice(0, 8000)}`,
    }
  }

  if (call.tool === 'aggregate_kb_metrics') {
    const agg = await aggregateKbMetrics({
      targetId: typeof args.targetId === 'string' ? args.targetId : undefined,
      pdbIds: scope.pdbIds?.length ? scope.pdbIds : undefined,
      directOnly: typeof args.directOnly === 'boolean' ? args.directOnly : undefined,
    })
    for (const h of agg.byHost) {
      for (const pdbId of h.samplePdbs.slice(0, 2)) {
        const anchor = `[PDB:${pdbId}]`
        if (!citationMap.has(anchor)) {
          citationMap.set(anchor, {
            anchor,
            entityType: 'structure',
            entityId: pdbId,
            title: `${pdbId} · 代表结构（${h.host}）`,
            snippet: `表达宿主分组：${h.host}（共 ${h.count} 个结构，最优分辨率 ${h.minResolution ?? '—'}Å）`,
            url: externalUrlFor('structure', pdbId),
          })
        }
      }
    }
    return {
      trace: { tool: call.tool, args, hitCount: agg.totalStructures },
      text: `### 工具结果 aggregate_kb_metrics（范围 ${agg.scope}，覆盖 ${agg.totalTargets} 靶点 / ${agg.totalStructures} 个去重 PDB）\n${JSON.stringify(agg, null, 2)}`,
    }
  }

  if (call.tool === 'compare_targets') {
    const list = Array.isArray(args.targets) ? args.targets.map(String) : []
    const cmp = await compareKbTargets(list)
    for (const t of cmp.targets) {
      citationMap.set(t.citationAnchor, {
        anchor: t.citationAnchor,
        entityType: 'target',
        entityId: t.uniprotId || t.targetId,
        title: `${t.proteinName} (${t.uniprotId || t.targetId})`,
        snippet: `直接 PDB: ${t.directPdbCount} · 最优分辨率: ${t.bestResolution ?? '—'}Å · 文献: ${t.literatureCount}（Methods: ${t.pmcMethodsCount}）`,
        url: t.uniprotId ? externalUrlFor('target', t.uniprotId) : undefined,
      })
    }
    return {
      trace: { tool: call.tool, args, hitCount: cmp.targets.length },
      text: `### 工具结果 compare_targets（对比 ${cmp.targets.length} 个靶点）\n${JSON.stringify(cmp.targets, null, 2).slice(0, 14000)}`,
    }
  }

  if (call.tool === 'search_lab_retrospectives') {
    const q = typeof args.query === 'string' ? args.query.trim().toLowerCase() : ''
    const tid = typeof args.targetId === 'string' ? args.targetId.trim().toUpperCase() : ''
    const onlyPitfalls = Boolean(args.onlyPitfalls)
    try {
      const milestones = await db.projectMilestone.findMany({
        where: onlyPitfalls
          ? { status: { in: ['failed', 'blocked'] } }
          : { OR: [{ lessonsLearned: { not: null } }, { status: { in: ['failed', 'blocked', 'succeeded'] } }] },
        orderBy: { updatedAt: 'desc' },
        take: 60,
        select: {
          stage: true,
          status: true,
          title: true,
          paramsJson: true,
          notes: true,
          lessonsLearned: true,
          project: { select: { id: true, code: true, name: true, targetIdsJson: true } },
        },
      })
      const matched = milestones
        .filter(m => {
          const hay = `${m.project.code} ${m.project.name} ${m.project.targetIdsJson ?? ''} ${m.title} ${m.lessonsLearned ?? ''} ${m.notes ?? ''} ${m.paramsJson ?? ''}`.toLowerCase()
          if (tid && !hay.includes(tid.toLowerCase())) {
            if (!q || !hay.includes(q)) return false
          } else if (q && !hay.includes(q)) {
            return false
          }
          return Boolean(m.lessonsLearned?.trim() || m.paramsJson)
        })
        .slice(0, 10)

      const lines = matched.map(m => {
        const anchor = `[项目:${m.project.code}]`
        if (!citationMap.has(anchor)) {
          citationMap.set(anchor, {
            anchor,
            entityType: 'project_note',
            entityId: m.project.id,
            title: `${m.project.code} · ${m.project.name}`,
            snippet: (m.lessonsLearned || m.notes || m.title).slice(0, 220),
          })
        }
        return `- ${anchor} [${m.stage}/${m.status}] ${m.title}${m.lessonsLearned ? ` | 复盘：${m.lessonsLearned}` : ''}${m.paramsJson ? ` | 参数：${m.paramsJson.slice(0, 200)}` : ''}`
      })
      return {
        trace: { tool: call.tool, args, hitCount: matched.length },
        text: lines.length
          ? `### 本实验室历史项目复盘记录（命中 ${matched.length} 条）\n${lines.join('\n')}`
          : '### 本实验室历史项目复盘记录\n未命中相关历史复盘记录。',
      }
    } catch {
      return {
        trace: { tool: call.tool, args, hitCount: 0 },
        text: '### 本实验室历史项目复盘记录\n当前环境暂无项目复盘表数据。',
      }
    }
  }

  if (call.tool === 'fetch_pdb_experimental_meta' || call.tool === 'search_pmc_methods') {
    const extTool = externalToolMap?.get(call.tool)
    if (!extTool) {
      return {
        trace: { tool: call.tool, args, hitCount: 0 },
        text: `### 外部工具 ${call.tool}\n当前来源范围已关闭联网补采，跳过外部检索。`,
      }
    }
    try {
      const parsed = extTool.parameters.safeParse(args)
      const validArgs = parsed.success ? parsed.data : args
      const res = await extTool.execute(validArgs, signal)
      if (call.tool === 'fetch_pdb_experimental_meta' && Array.isArray(args.pdbIds)) {
        for (const rawId of args.pdbIds) {
          const id = String(rawId).trim().toUpperCase()
          if (/^[0-9][A-Z0-9]{3}$/.test(id)) {
            const anchor = `[PDB:${id}]`
            if (!citationMap.has(anchor)) {
              citationMap.set(anchor, {
                anchor,
                entityType: 'structure',
                entityId: id,
                title: `RCSB 实验元数据 · ${id}`,
                snippet: `实时补采自 RCSB PDB GraphQL（${id}）`,
                url: `https://www.rcsb.org/structure/${id}`,
              })
            }
          }
        }
      }
      for (const c of extractExternalCitationsFromText(res.text)) {
        if (!citationMap.has(c.anchor)) citationMap.set(c.anchor, c)
      }
      return {
        trace: { tool: call.tool, args, hitCount: res.hitCount ?? 0 },
        text: `### 外部联网补采 ${call.tool}（命中 ${res.hitCount ?? 0} 条）\n${res.text}`,
      }
    } catch (e) {
      return {
        trace: { tool: call.tool, args, hitCount: 0 },
        text: `### 外部联网补采 ${call.tool}\n补采失败：${e instanceof Error ? e.message : '未知错误'}`,
      }
    }
  }

  // list_kb_targets
  await ensureKbSchema()
  const q = typeof args.query === 'string' ? args.query.trim() : ''
  const rows = await db.kbTarget.findMany({
    where: q ? { OR: [{ id: { contains: q.toUpperCase() } }, { proteinName: { contains: q } }, { geneNamesJson: { contains: q } }] } : undefined,
    orderBy: { updatedAt: 'desc' },
    take: 30,
    select: {
      id: true,
      uniprotId: true,
      proteinName: true,
      geneNamesJson: true,
      organism: true,
      sequenceLength: true,
      _count: { select: { structures: true, literatures: true, chunks: true } },
    },
  })
  return {
    trace: { tool: call.tool, args, hitCount: rows.length },
    text: `### 工具结果 list_kb_targets（共 ${rows.length} 个靶点）\n${JSON.stringify(rows, null, 2)}`,
  }
}

/** 知识库多轮问答主入口（P4-2：支持本地 KB + 项目复盘 + RCSB/PMC 外部联网补采 Copilot） */
export async function askKnowledgeBase(params: {
  question: string
  history?: KbChatTurn[]
  targetId?: string
  jobId?: string
  batchReportId?: string
  projectId?: string
  sourceScope?: KbSourceScope
  enableExternalTools?: boolean
  signal?: AbortSignal
  onEvent?: (ev: KbStreamEvent) => void
}): Promise<KbChatResult> {
  const t0 = Date.now()
  await ensureKbSchema()

  const question = params.question.trim()
  let targetId = params.targetId?.trim() ? params.targetId.trim().toUpperCase() : undefined
  const sourceScope: KbSourceScope = params.sourceScope ?? 'all'
  const allowExternal =
    params.enableExternalTools !== false &&
    sourceScope !== 'internal_exp' &&
    sourceScope !== 'genius_report'
  const externalToolMap = allowExternal
    ? new Map(createExternalEvidenceTools({ maxCallsPerRun: 2 }).map(t => [t.name, t]))
    : undefined
  const compressedHistory = compressChatHistory((params.history ?? []).slice(-24), { keepRecent: 6, maxChars: 5500 })
  const history = compressedHistory.recent

  const citationMap = new Map<string, KbCitation>()
  const scopeConstraint: ActiveScopeConstraint = {}
  const preloadedEvidence: string[] = []
  let scopeHeaderForPlanner = targetId ? `当前限定靶点 ID：${targetId}` : '当前范围：全局知识库（不限单靶点）'

  // Phase 4B：单评估任务 / 合并报告级精确上下文绑定
  if (params.jobId?.trim()) {
    params.onEvent?.({ type: 'status', phase: 'planning', message: `正在加载评估任务 ${params.jobId.trim().slice(0, 8)} 的专属数据…` })
    const jobCtx = await resolveJobKbContext(params.jobId.trim())
    if (jobCtx) {
      if (jobCtx.targetId) targetId = jobCtx.targetId
      scopeConstraint.targetId = jobCtx.targetId ?? undefined
      scopeConstraint.pdbIds = jobCtx.pdbIds
      scopeConstraint.jobIds = [jobCtx.jobId]
      scopeConstraint.entityIds = [
        jobCtx.jobId,
        ...(jobCtx.targetId ? [jobCtx.targetId] : []),
        ...jobCtx.pdbIds,
        ...jobCtx.pmids,
      ]
      scopeHeaderForPlanner = `当前严格限定为单个评估任务：${jobCtx.label}（jobId=${jobCtx.jobId}，targetId=${jobCtx.targetId ?? '无 UniProt'}，命中 PDB=${jobCtx.pdbIds.length} 个，文献=${jobCtx.pmids.length} 篇）。请优先检索该任务命中的 PDB、文献 Methods、UniProt 与评估表证据。`

      const taskAnchor = `[评估任务:${jobCtx.shortId}]`
      citationMap.set(taskAnchor, {
        anchor: taskAnchor,
        entityType: 'project_note',
        entityId: jobCtx.jobId,
        title: `评估任务 · ${jobCtx.label}`,
        snippet: [jobCtx.optionsSummary, jobCtx.scoresSummary].filter(Boolean).join(' | ').slice(0, 260),
      })
      preloadedEvidence.push(
        `### 当前限定评估任务档案 ${taskAnchor}
名称: ${jobCtx.label}
创建时间: ${jobCtx.createdAt}

【输入与参数】
${jobCtx.optionsSummary}

【本任务评分与命中概览】
${jobCtx.scoresSummary}${jobCtx.projectNoteText ? `

【评估表与实验背景】
${jobCtx.projectNoteText}` : ''}`,
      )

      if (jobCtx.reportMarkdown && sourceScope !== 'public_db') {
        const repAnchor = `[报告:${jobCtx.shortId}]`
        const relevantMd = extractRelevantMarkdownSections(jobCtx.reportMarkdown, question, 5500)
        if (relevantMd) {
          citationMap.set(repAnchor, {
            anchor: repAnchor,
            entityType: 'report',
            entityId: jobCtx.jobId,
            title: `评估报告正文 · ${jobCtx.label}`,
            snippet: relevantMd.slice(0, 260),
          })
          preloadedEvidence.push(`### 本任务评估报告相关章节 ${repAnchor}
${relevantMd}`)
        }
      }
    }
  } else if (params.batchReportId?.trim()) {
    params.onEvent?.({ type: 'status', phase: 'planning', message: `正在加载合并报告 ${params.batchReportId.trim().slice(0, 8)} 的多靶点数据…` })
    const batchCtx = await resolveBatchReportKbContext(params.batchReportId.trim())
    if (batchCtx) {
      scopeConstraint.targetIds = batchCtx.memberTargetIds
      scopeConstraint.pdbIds = batchCtx.allPdbIds
      scopeConstraint.jobIds = batchCtx.memberJobIds
      scopeConstraint.entityIds = [
        ...batchCtx.memberJobIds,
        ...batchCtx.memberTargetIds,
        ...batchCtx.allPdbIds,
        ...batchCtx.allPmids,
      ]
      scopeHeaderForPlanner = `当前严格限定为合并评估报告：${batchCtx.title}（包含 ${batchCtx.memberJobIds.length} 个靶点任务，UniProt=${batchCtx.memberTargetIds.join(', ') || '纯序列'}，总计 PDB=${batchCtx.allPdbIds.length} 个，文献=${batchCtx.allPmids.length} 篇）。`

      const batchAnchor = `[合并报告:${batchCtx.shortId}]`
      citationMap.set(batchAnchor, {
        anchor: batchAnchor,
        entityType: 'report',
        entityId: batchCtx.batchReportId,
        title: `合并评估报告 · ${batchCtx.title}`,
        snippet: `${batchCtx.memberSummaries.map(m => m.label).join('、')} · ${batchCtx.sharedStructuresSummary}`.slice(0, 260),
      })
      const memberText = batchCtx.memberSummaries
        .map((m, i) => `${i + 1}. ${m.label}（jobId=${m.jobId.slice(0, 8)}）：${m.scoresSummary}`)
        .join('\n')
      const relevantMd = sourceScope !== 'public_db'
        ? extractRelevantMarkdownSections(batchCtx.reportMarkdown, question, 5000)
        : ''
      preloadedEvidence.push(
        `### 当前限定合并报告档案 ${batchAnchor}
标题: ${batchCtx.title}
${batchCtx.sharedStructuresSummary}
${batchCtx.relationSummary ? `关系判定: ${batchCtx.relationSummary}
` : ''}
【参与靶点】
${memberText}${relevantMd ? `

【合并报告相关章节】
${relevantMd}` : ''}`,
      )
    }
  } else if (params.projectId?.trim()) {
    params.onEvent?.({ type: 'status', phase: 'planning', message: '正在加载项目全生命周期档案与关联评估证据…' })
    const pCtx = await resolveProjectKbContext(params.projectId.trim())
    if (pCtx) {
      const prj = pCtx.project
      if (pCtx.targetIds.length === 1) targetId = pCtx.targetIds[0]
      scopeConstraint.targetIds = pCtx.targetIds
      scopeConstraint.pdbIds = pCtx.pdbIds
      scopeConstraint.jobIds = prj.jobIds
      scopeConstraint.entityIds = [
        prj.id,
        ...prj.jobIds,
        ...pCtx.targetIds,
        ...pCtx.pdbIds,
        ...pCtx.pmids,
      ]
      const stageLabel = STAGE_MAP[prj.stage]?.label ?? prj.stage
      scopeHeaderForPlanner = `当前严格限定为项目 ${prj.code}（${prj.name}，当前阶段：${stageLabel}，关联靶点：${pCtx.targetIds.join(', ') || '未绑定'}，关联评估任务：${prj.jobIds.length} 个，实验进展节点：${prj.milestones.length} 条，交付物：${prj.deliverables.length} 项）。`

      const prjAnchor = `[项目:${prj.code}]`
      citationMap.set(prjAnchor, {
        anchor: prjAnchor,
        entityType: 'project_note',
        entityId: prj.id,
        title: `${prj.code} · ${prj.name}`,
        snippet: `阶段: ${stageLabel} · 客户: ${prj.clientOrg || '—'} · 负责人: ${prj.owner || '—'} · 实验节点 ${prj.milestones.length} 条 · 交付物 ${prj.deliverables.length} 项`,
      })

      const constructLines = (prj.constructs ?? []).slice(0, 20).map(c =>
        `- [${CONSTRUCT_STATUS_MAP[c.status] ?? c.status}] ${c.name}${c.targetId ? ` (${c.targetId})` : ''}`
        + [c.range ? `区间:${c.range}` : '', c.mutation ? `突变:${c.mutation}` : '', c.vector ? `载体:${c.vector}` : '', c.tag ? `标签:${c.tag}` : '', c.host ? `宿主:${c.host}` : '', c.expressionLevel ? `表达:${c.expressionLevel}` : '', c.solubility ? `可溶性:${c.solubility}` : ''].filter(Boolean).map(s => ` | ${s}`).join('')
        + (c.notes ? ` | 备注: ${c.notes}` : ''),
      ).join('\n')

      const milestoneLines = prj.milestones.slice(0, 12).map(m =>
        `- [${STAGE_MAP[m.stage]?.label ?? m.stage} · ${m.status}] ${m.title}（${m.recordedAt || ''}）`
        + (m.paramsJson ? ` 参数: ${m.paramsJson}` : '')
        + (m.notes ? ` | 记录: ${m.notes}` : '')
        + (m.lessonsLearned ? ` | 复盘/避坑: ${m.lessonsLearned}` : ''),
      ).join('\n')

      const delivLines = prj.deliverables.slice(0, 12).map(d =>
        `- [${d.kind} · ${d.status}] ${d.title} (${d.version || 'v1.0'})${d.deliveredAt ? ` 交付于 ${d.deliveredAt}` : ''}${d.fileRef ? ` · ${d.fileRef}` : ''}`,
      ).join('\n')

      const jobLines = pCtx.linkedJobs.map(j => `- ${j.label} (${j.shortId}): ${j.scoresSummary.split('\n').slice(0, 3).join(' | ')}`).join('\n')

      preloadedEvidence.push(
        `### 当前限定项目全生命周期档案 ${prjAnchor}\n编号: ${prj.code} | 名称: ${prj.name} | 阶段: ${stageLabel} | 优先级: ${prj.priority}\n客户: ${prj.clientOrg || '—'} ${prj.clientContact || ''} | 负责人: ${prj.owner || '—'} | 目标路线: ${prj.methodGoal || '—'}\n背景摘要: ${prj.summary || '—'}`
        + (constructLines ? `\n\n【构建体设计与筛选矩阵 [项目构建体:${prj.code}]】\n${constructLines}` : '')
        + (milestoneLines ? `\n\n【实验进展与避坑复盘 [项目实验:${prj.code}]】\n${milestoneLines}` : '')
        + (delivLines ? `\n\n【项目交付物清单 [项目交付:${prj.code}]】\n${delivLines}` : '')
        + (jobLines ? `\n\n【关联前期评估任务】\n${jobLines}` : ''),
      )
      if (constructLines) {
        citationMap.set(`[项目构建体:${prj.code}]`, {
          anchor: `[项目构建体:${prj.code}]`,
          entityType: 'project_note',
          entityId: prj.id,
          title: `${prj.code} 构建体设计与筛选矩阵`,
          snippet: constructLines.slice(0, 260),
        })
      }
      if (milestoneLines) {
        citationMap.set(`[项目实验:${prj.code}]`, {
          anchor: `[项目实验:${prj.code}]`,
          entityType: 'project_note',
          entityId: prj.id,
          title: `${prj.code} 实验进展与避坑复盘`,
          snippet: milestoneLines.slice(0, 260),
        })
      }
      if (delivLines) {
        citationMap.set(`[项目交付:${prj.code}]`, {
          anchor: `[项目交付:${prj.code}]`,
          entityType: 'project_note',
          entityId: prj.id,
          title: `${prj.code} 交付物清单`,
          snippet: delivLines.slice(0, 260),
        })
      }
    }
  }

  // Step 1：LLM 规划工具调用（短上下文、低温、快速）
  params.onEvent?.({ type: 'status', phase: 'planning', message: '正在分析问题并规划知识库检索工具…' })
  const plannerPrompt = [
    scopeHeaderForPlanner,
    sourceScope === 'genius_report'
      ? '知识来源限定：仅检索内部 Genius 实测制样/电镜报告与项目复盘偏差卡（仅使用 search_knowledge_chunks）'
      : sourceScope === 'internal_exp'
        ? '知识来源限定：仅检索内部实验记录、Genius 实测报告、评估表与已有报告（优先使用 search_knowledge_chunks）'
        : sourceScope === 'public_db'
          ? '知识来源限定：仅检索公共数据库与公开文献（UniProt / PDB / PubMed / PMC Methods）'
          : '知识来源：内部 Genius 实测与项目复盘优先，结合公共数据库（UniProt / PDB / PMC Methods）做并排对照检索',
    compressedHistory.summary ? `早期对话摘要（已压缩 ${compressedHistory.compressedCount} 条）：\n${compressedHistory.summary.slice(0, 900)}` : '',
    history.length ? `近期对话：\n${history.map(h => `${h.role === 'user' ? '用户' : '助手'}: ${h.content.slice(0, 400)}`).join('\n')}` : '',
    `当前用户问题：${question}`,
  ].filter(Boolean).join('\n\n')

  let plannedCalls: PlannedToolCall[] = []
  try {
    const planResp = await unifiedLlmChat(
      { system: PLANNER_SYSTEM, user: plannerPrompt, temperature: 0.1, maxTokens: 600 },
      params.signal,
    )
    if (planResp.ok) plannedCalls = parsePlannerCalls(planResp.text)
  } catch { /* 规划失败走下方确定性兜底 */ }

  if (!allowExternal) {
    plannedCalls = plannedCalls.filter(c => !EXTERNAL_COPILOT_TOOLS.has(c.tool))
  }

  // 若限定仅检索 Genius 实测报告，强制仅召回 genius_report / project_retrospective + 实验室复盘
  if (sourceScope === 'genius_report') {
    plannedCalls = [
      { tool: 'search_knowledge_chunks', args: { query: question, targetId, sourceTypes: GENIUS_SOURCE_TYPES, limit: 12 } },
      { tool: 'search_lab_retrospectives', args: { query: question, targetId } },
    ]
  } else if (sourceScope === 'internal_exp') {
    plannedCalls = plannedCalls.filter(
      c => c.tool === 'search_knowledge_chunks' || c.tool === 'list_kb_targets' || c.tool === 'search_lab_retrospectives',
    )
    if (plannedCalls.length === 0) {
      plannedCalls = [
        { tool: 'search_knowledge_chunks', args: { query: question, targetId, sourceTypes: INTERNAL_SOURCE_TYPES, limit: 10 } },
        { tool: 'search_lab_retrospectives', args: { query: question, targetId } },
      ]
    }
  } else if (sourceScope === 'all') {
    // 融合检索模式下，确保至少并轨检索一次内部 Genius 实测与项目复盘，便于与外部 PDB/文献对照
    const hasGeniusSearch = plannedCalls.some(
      c => c.tool === 'search_knowledge_chunks' && Array.isArray(c.args.sourceTypes) && (c.args.sourceTypes as string[]).includes('genius_report'),
    )
    if (!hasGeniusSearch && plannedCalls.length > 0 && plannedCalls.length < 4) {
      plannedCalls.push({
        tool: 'search_knowledge_chunks',
        args: { query: question, targetId, sourceTypes: GENIUS_SOURCE_TYPES, limit: 5 },
      })
    }
  }

  // 确定性兜底：确保至少执行知识库检索
  if (plannedCalls.length === 0) {
    if (targetId) {
      plannedCalls = [
        { tool: 'get_target_profile', args: { query: targetId } },
        { tool: 'query_structures', args: { targetId, limit: 15 } },
        { tool: 'search_knowledge_chunks', args: { query: question, targetId, limit: 8 } },
      ]
    } else {
      plannedCalls = [
        { tool: 'search_knowledge_chunks', args: { query: question, limit: 10 } },
        { tool: 'list_kb_targets', args: {} },
      ]
    }
  }

  // Step 2：第 1 轮并行执行所有计划工具，汇总证据与引用
  params.onEvent?.({
    type: 'status',
    phase: 'retrieving',
    message: `正在并行检索知识库（${plannedCalls.map(c => c.tool).join(' · ')}）…`,
  })
  const execResults = await Promise.all(
    plannedCalls.map(async c => {
      const r = await executeToolCall(c, targetId, sourceScope, scopeConstraint, citationMap, externalToolMap, params.signal)
      params.onEvent?.({ type: 'tool', trace: r.trace })
      return r
    }),
  )
  const toolTrace = execResults.map(r => r.trace)
  const allEvidenceParts = [...preloadedEvidence, ...execResults.map(r => r.text)]

  // Step 2.5：多跳反思补检（当首轮命中偏少或需跨实体验证时，动态规划第 2 轮精准补查）
  const totalRound1Hits = toolTrace.reduce((s, t) => s + t.hitCount, 0)
  if (!params.signal?.aborted && (totalRound1Hits < 3 || citationMap.size < 3)) {
    const FollowUpSchema = z.object({
      sufficient: z.boolean(),
      followUpCalls: z
        .array(
          z.object({
            tool: z.enum([
              'get_target_profile',
              'query_structures',
              'search_knowledge_chunks',
              'get_ligand_structures',
              'list_kb_targets',
              'aggregate_kb_metrics',
              'compare_targets',
              'search_lab_retrospectives',
              'fetch_pdb_experimental_meta',
              'search_pmc_methods',
            ]),
            args: z.record(z.string(), z.unknown()).default({}),
          }),
        )
        .max(2)
        .default([]),
    })

    const executedSigs = new Set(plannedCalls.map(c => `${c.tool}:${JSON.stringify(c.args)}`))
    const followUp = await generateStructured({
      schema: FollowUpSchema,
      system:
        '你是知识库多跳检索规划器。判断首轮检索结果是否足以回答用户问题；若命中偏少，可补充 1-2 个不同关键词/工具调用（严禁重复首轮已执行的相同调用）。只输出 JSON：{"sufficient":true,"followUpCalls":[]}',
      user: [
        scopeHeaderForPlanner,
        `用户问题：${question}`,
        `首轮已执行工具与命中数：${toolTrace.map(t => `${t.tool}(${JSON.stringify(t.args)}) -> ${t.hitCount}条`).join('；')}`,
        `首轮证据预览：\n${allEvidenceParts.join('\n').slice(0, 3500)}`,
      ].join('\n\n'),
      temperature: 0.1,
      maxTokens: 500,
      signal: params.signal,
      maxRepairs: 0,
    })

    if (followUp.ok && followUp.data && !followUp.data.sufficient && followUp.data.followUpCalls.length > 0) {
      const nextCalls = followUp.data.followUpCalls.filter(
        c =>
          !executedSigs.has(`${c.tool}:${JSON.stringify(c.args)}`) &&
          (allowExternal || !EXTERNAL_COPILOT_TOOLS.has(c.tool)),
      )
      if (nextCalls.length > 0) {
        params.onEvent?.({
          type: 'status',
          phase: 'retrieving',
          message: `首轮证据较稀疏，正在执行第 2 轮补充检索（${nextCalls.map(c => c.tool).join(' · ')}）…`,
        })
        const round2Results = await Promise.all(
          nextCalls.map(async c => {
            const r = await executeToolCall(c, targetId, sourceScope, scopeConstraint, citationMap, externalToolMap, params.signal)
            params.onEvent?.({ type: 'tool', trace: r.trace })
            return r
          }),
        )
        toolTrace.push(...round2Results.map(r => r.trace))
        allEvidenceParts.push(...round2Results.map(r => r.text))
      }
    }
  }

  const evidenceBundle = allEvidenceParts.join('\n\n').slice(0, 28_000)

  // Step 3：基于检索证据生成带强制引用锚点的回答
  params.onEvent?.({ type: 'status', phase: 'synthesizing', message: `已召回 ${citationMap.size} 条证据，正在生成带引用的专业回答…` })
  const summaryBlock = compressedHistory.summary
    ? `【早期对话摘要（已自动压缩 ${compressedHistory.compressedCount} 条历史消息）】\n${compressedHistory.summary}\n\n`
    : ''
  const recentBlock = history.length
    ? `【近期对话上下文（请结合上下文指代连续作答）】\n${history.map(h => `${h.role === 'user' ? '用户' : '助手'}：${h.content.slice(0, 1200)}`).join('\n')}\n\n`
    : ''
  const historyText = `${summaryBlock}${recentBlock}`
  const synthesisUserPrompt = `${historyText}【检索到的知识库证据】\n${evidenceBundle}\n\n【用户问题】\n${question}\n\n请严格依据上述证据并结合近期对话上下文连续作答，在具体事实后标注对应引用锚点。`

  const synthResp = params.onEvent
    ? await unifiedLlmChatStream(
        { system: ANSWER_SYSTEM, user: synthesisUserPrompt, temperature: 0.2, maxTokens: 4096 },
        chunk => params.onEvent?.({ type: 'delta', text: chunk }),
        params.signal,
      )
    : await unifiedLlmChat(
        { system: ANSWER_SYSTEM, user: synthesisUserPrompt, temperature: 0.2, maxTokens: 4096 },
        params.signal,
      )
  const engine = await getEngineSummary()
  if (!synthResp.ok) {
    throw new Error(synthResp.error || 'LLM 问答生成失败')
  }

  let answer = stripReasoning(synthResp.text)
  // 引用防幻觉核验：同时校验 citationMap 与本次送入模型的 evidenceBundle 原文，避免报告/文献内提及的真实 PDB/PMID 误报
  answer = verifyAnswerCitations(answer, citationMap, evidenceBundle)

  // 优先返回正文实际引用到的 citations，若正文未显式命中则附带召回的 top 6 证据供溯源
  const allCitations = [...citationMap.values()]
  const cited = allCitations.filter(c => answer.includes(c.anchor) || answer.includes(c.entityId))
  const finalCitations = cited.length > 0 ? cited : allCitations.slice(0, 6)

  const result: KbChatResult = {
    answer,
    citations: finalCitations,
    toolTrace,
    engine,
    durationMs: Date.now() - t0,
  }
  params.onEvent?.({ type: 'done', result })
  return result
}
