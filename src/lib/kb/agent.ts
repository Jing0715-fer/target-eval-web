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
import { db } from '@/lib/db'
import { unifiedLlmChat, getEngineSummary } from '@/lib/eval/llm-provider'
import { stripReasoning } from '@/lib/eval/llm'
import { ensureKbSchema } from './schema-init'
import { aggregateKbMetrics, compareKbTargets, getKbTargetProfile, queryKbStructures, searchKbChunks } from './query'

export type KbSourceScope = 'all' | 'public_db' | 'internal_exp'

const PUBLIC_SOURCE_TYPES = ['uniprot_profile', 'uniprot_features', 'pdb_conditions', 'pubmed_abstract', 'pmc_methods', 'chembl_ligands', 'alphafold_domains']
const INTERNAL_SOURCE_TYPES = ['internal_note', 'eval_table', 'report_chapter']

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
  | { type: 'done'; result: KbChatResult }
  | { type: 'error'; message: string }

export interface KbChatResult {
  answer: string
  citations: KbCitation[]
  toolTrace: KbToolTrace[]
  engine: string
  durationMs: number
}

interface PlannedToolCall {
  tool:
    | 'get_target_profile'
    | 'query_structures'
    | 'search_knowledge_chunks'
    | 'get_ligand_structures'
    | 'list_kb_targets'
    | 'aggregate_kb_metrics'
    | 'compare_targets'
  args: Record<string, unknown>
}

const PLANNER_SYSTEM = `你是结构生物学知识库的检索规划器。根据用户问题和可选的当前靶点上下文，输出 1 到 3 个最精准的知识库查询工具调用（严格 JSON 数组，不要输出任何额外解释）。

可用工具：
1. get_target_profile: 查询某靶点的完整 UniProt 档案（功能、亚基/寡聚态、结构域、跨膜区、糖基化、突变、疾病、异构体、ChEMBL/DrugBank 交叉引用）。
   args: { "query": "UniProt ID 或基因名或蛋白名" }
2. query_structures: 按实验属性精确筛选 PDB 结构（表达宿主、方法、分辨率上限、配体、构建突变、结晶条件、电镜参数、R-free）。
   args: { "targetId"?: "UniProt ID", "method"?: "xray|cryoem|nmr", "maxResolution"?: number, "hostOrganism"?: "如 coli/Sf9/HEK/Spodoptera/Homo sapiens", "ligand"?: "CCD ID 或配体名", "hasMutation"?: boolean, "directOnly"?: boolean, "limit"?: number }
3. search_knowledge_chunks: 对文献完整摘要、PMC 开源全文 Methods 实验方案、UniProt 注释、PDB 实验条件、客户评估表、已有评估报告做关键词/语义混合检索。
   args: { "query": "检索关键词（中英文专业术语组合效果最佳）", "targetId"?: "UniProt ID", "sourceTypes"?: ["pmc_methods"|"chembl_ligands"|"alphafold_domains"|"pubmed_abstract"|"uniprot_profile"|"uniprot_features"|"pdb_conditions"|"internal_note"|"eval_table"|"report_chapter"], "limit"?: number }
   提示：涉及表达载体/纯化缓冲液/去垢剂/制样细节时优先加 "pmc_methods"；涉及工具化合物/IC50/Kd/Ki 亲和力时优先加 "chembl_ligands"；涉及 Construct 截短设计/无序区 IDR/pLDDT 域边界时优先加 "alphafold_domains"。
4. get_ligand_structures: 查询某配体的理化性质及所有含该配体的共晶结构。
   args: { "ligand": "CCD ID 或配体名称" }
5. list_kb_targets: 列出知识库中已收录的靶点清单（当用户问“知识库里有哪些靶点”或跨靶点盘点时使用）。
   args: { "query"?: "可选过滤词" }
6. aggregate_kb_metrics: 按标准表达宿主（E. coli / Insect / Mammalian / Yeast）、实验方法（X-ray / Cryo-EM / NMR）、分辨率档位与高频配体做精确分组聚合统计。
   args: { "targetId"?: "可选单靶点 UniProt ID，省略则聚合全库", "directOnly"?: boolean }
7. compare_targets: 对 2–10 个靶点做并排结构化对比（结构数、方法分布、最优分辨率、标准表达宿主、配体、文献与 PMC Methods 数、跨膜/糖基化特征）。
   args: { "targets": ["UniProt ID 或基因名或蛋白名", ...] }（空数组默认对比库内最近 8 个靶点）

只返回 JSON 数组，例如：
[{"tool":"query_structures","args":{"targetId":"P00533","maxResolution":2.5}},{"tool":"search_knowledge_chunks","args":{"query":"EGFR kinase expression host crystallization","targetId":"P00533"}}]`

const ANSWER_SYSTEM = `你是 TargetEval 知识库的资深结构生物学与药物研发专家助手。请严格基于【检索到的知识库证据】针对性回答用户问题：
1. 结论先行、结构清晰，使用简体中文（专业术语、基因名、配体名、宿主学名保留英文）。
2. 每条具体事实、数据、实验条件、突变位点或文献结论后，必须紧跟证据中给出的引用锚点（例如 [PDB:8KFX]、[PMC:PMC10123456]、[PMID:38123456]、[UniProt:P00533]、[内部记录:xxxxxx]、[评估表:xxxx]），并明确区分「公共数据库/文献报道」与「本实验室内部实测记录」，严禁编造不存在的 PDB ID、PMID、分辨率、宿主或突变。
3. 若问题涉及表达宿主、结晶条件、电镜参数、突变构建或配体对比，优先用紧凑的 Markdown 表格汇总关键先例。
4. 若知识库证据未覆盖用户问及的某项信息，必须如实说明「当前知识库中暂未收录该项数据」，不要凭记忆猜测填补。`

function parsePlannerCalls(raw: string): PlannedToolCall[] {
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

function externalUrlFor(entityType: KbCitation['entityType'], entityId: string, anchor?: string): string | undefined {
  const pmcMatch = anchor?.match(/\[PMC:(PMC\d+)\]/i)
  if (pmcMatch) return `https://pmc.ncbi.nlm.nih.gov/articles/${pmcMatch[1].toUpperCase()}/`
  const chemblMatch = anchor?.match(/\[ChEMBL:(CHEMBL\d+)\]/i)
  if (chemblMatch) return `https://www.ebi.ac.uk/chembl/target_report_card/${chemblMatch[1].toUpperCase()}/`
  const afMatch = anchor?.match(/\[AlphaFold:([A-Z0-9]+)\]/i)
  if (afMatch) return `https://alphafold.ebi.ac.uk/entry/${afMatch[1].toUpperCase()}`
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

async function executeToolCall(
  call: PlannedToolCall,
  defaultTargetId: string | undefined,
  sourceScope: KbSourceScope,
  citationMap: Map<string, KbCitation>,
): Promise<{ trace: KbToolTrace; text: string }> {
  const args = { ...call.args }
  if (defaultTargetId && !args.targetId && (call.tool === 'query_structures' || call.tool === 'search_knowledge_chunks' || call.tool === 'aggregate_kb_metrics')) {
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

/** 知识库多轮问答主入口 */
export async function askKnowledgeBase(params: {
  question: string
  history?: KbChatTurn[]
  targetId?: string
  sourceScope?: KbSourceScope
  signal?: AbortSignal
  onEvent?: (ev: KbStreamEvent) => void
}): Promise<KbChatResult> {
  const t0 = Date.now()
  await ensureKbSchema()

  const question = params.question.trim()
  const targetId = params.targetId?.trim() ? params.targetId.trim().toUpperCase() : undefined
  const sourceScope: KbSourceScope = params.sourceScope ?? 'all'
  const history = (params.history ?? []).slice(-6)

  // Step 1：LLM 规划工具调用（短上下文、低温、快速）
  params.onEvent?.({ type: 'status', phase: 'planning', message: '正在分析问题并规划知识库检索工具…' })
  const plannerPrompt = [
    targetId ? `当前限定靶点 ID：${targetId}` : '当前范围：全局知识库（不限单靶点）',
    sourceScope === 'internal_exp'
      ? '知识来源限定：仅检索内部实验记录、评估表与已有报告（优先使用 search_knowledge_chunks）'
      : sourceScope === 'public_db'
        ? '知识来源限定：仅检索公共数据库与公开文献（UniProt / PDB / PubMed / PMC Methods）'
        : '知识来源：公共数据库与内部实验记录融合检索',
    history.length ? `近期对话：\n${history.map(h => `${h.role === 'user' ? '用户' : '助手'}: ${h.content.slice(0, 200)}`).join('\n')}` : '',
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

  // 若限定仅检索内部记录，过滤掉纯公共库工具并保证至少调用 search_knowledge_chunks
  if (sourceScope === 'internal_exp') {
    plannedCalls = plannedCalls.filter(c => c.tool === 'search_knowledge_chunks' || c.tool === 'list_kb_targets')
    if (plannedCalls.length === 0) {
      plannedCalls = [{ tool: 'search_knowledge_chunks', args: { query: question, targetId, sourceTypes: INTERNAL_SOURCE_TYPES, limit: 10 } }]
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

  // Step 2：并行执行所有计划工具，汇总证据与引用
  params.onEvent?.({
    type: 'status',
    phase: 'retrieving',
    message: `正在并行检索知识库（${plannedCalls.map(c => c.tool).join(' · ')}）…`,
  })
  const citationMap = new Map<string, KbCitation>()
  const execResults = await Promise.all(
    plannedCalls.map(async c => {
      const r = await executeToolCall(c, targetId, sourceScope, citationMap)
      params.onEvent?.({ type: 'tool', trace: r.trace })
      return r
    }),
  )
  const toolTrace = execResults.map(r => r.trace)
  const evidenceBundle = execResults.map(r => r.text).join('\n\n').slice(0, 24_000)

  // Step 3：基于检索证据生成带强制引用锚点的回答
  params.onEvent?.({ type: 'status', phase: 'synthesizing', message: `已召回 ${citationMap.size} 条证据，正在生成带引用的专业回答…` })
  const historyText = history.length
    ? `【近期对话上下文】\n${history.map(h => `${h.role === 'user' ? '用户' : '助手'}：${h.content.slice(0, 500)}`).join('\n')}\n\n`
    : ''
  const synthesisUserPrompt = `${historyText}【检索到的知识库证据】\n${evidenceBundle}\n\n【用户问题】\n${question}\n\n请严格依据上述证据作答，并在具体事实后标注对应引用锚点。`

  const synthResp = await unifiedLlmChat(
    { system: ANSWER_SYSTEM, user: synthesisUserPrompt, temperature: 0.2, maxTokens: 4096 },
    params.signal,
  )
  const engine = await getEngineSummary()
  if (!synthResp.ok) {
    throw new Error(synthResp.error || 'LLM 问答生成失败')
  }

  const answer = stripReasoning(synthResp.text)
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
