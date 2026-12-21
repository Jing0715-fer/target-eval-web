/**
 * P3-1：主动证据补采工具（Active Evidence Acquisition）。
 *
 * 为 Specialist Agent 提供受控、带本地磁盘缓存（14 天 TTL）与单轮预算护栏的外部实测证据补采能力：
 * 1. `fetch_pdb_experimental_meta`：通过 RCSB GraphQL 按需补采指定 PDB（≤5 个）的表达宿主、
 *    突变体、结晶条件（方法/pH/温度/配方）与 Cryo-EM 制样参数（EMDB/颗粒数/载网/玻璃化条件），
 *    从源头消除“宿主未收录”诱发的幻觉。
 * 2. `search_pmc_methods`：通过 Europe PMC Open Access 全文接口按需抽取结构论文的
 *    Materials & Methods 关键实验段落（宿主、去垢剂/Nanodisc、纯化缓冲液、载网/结晶条件）。
 */
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { AgentTool } from '../types'

const RCSB_GRAPHQL_URL = 'https://data.rcsb.org/graphql'
const EUROPE_PMC_SEARCH_URL = 'https://www.ebi.ac.uk/europepmc/webservices/rest/search'
const EUROPE_PMC_FULLTEXT_BASE = 'https://www.ebi.ac.uk/europepmc/webservices/rest'
const CACHE_TTL_MS = 14 * 24 * 60 * 60 * 1000
const DEFAULT_HTTP_TIMEOUT_MS = 8_000

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>

export interface ExternalEvidenceToolOptions {
  /** 单次 Agent 运行允许发起的外部网络补采上限（缓存命中不计入，默认 2 次） */
  maxCallsPerRun?: number
  /** 单次 HTTP 超时（毫秒，默认 8000） */
  timeoutMs?: number
  /** 自定义缓存目录（默认 db/cache/agent-external；单测可注入临时目录） */
  cacheDir?: string
  /** 可注入 fetch 实现（供离线单测使用） */
  fetchImpl?: FetchLike
}

interface PdbExperimentalMeta {
  pdbId: string
  method: string
  resolution: number | null
  title: string
  hostOrganisms: string[]
  mutations: string[]
  crystallization?: {
    method?: string
    pH?: number | null
    temp?: number | null
    details?: string
  }
  emInfo?: {
    emdbIds: string[]
    aggregationState?: string
    reconstructionMethod?: string
    numParticles?: number | null
    specimenPrep?: string
    vitrification?: string
  }
  assemblies: string[]
}

interface PmcMethodSnippet {
  pmcid: string
  pmid?: string
  title: string
  journal: string
  year: string
  methodsExcerpt: string
}

const PDB_EXP_META_QUERY = `query($ids:[String!]!){
  entries(entry_ids:$ids){
    rcsb_id
    rcsb_entry_container_identifiers { entry_id emdb_ids }
    exptl { method }
    rcsb_entry_info { resolution_combined experimental_method }
    struct { title }
    exptl_crystal_grow { method pH temp pdbx_details }
    em_experiment { aggregation_state reconstruction_method }
    em_3d_reconstruction { resolution num_particles }
    em_specimen { concentration_mg_ml embedding_applied vitrification_applied details }
    em_vitrification { cryogen_name instrument temp humidity details }
    polymer_entities {
      rcsb_polymer_entity { pdbx_mutation }
      rcsb_entity_host_organism { ncbi_scientific_name ncbi_common_name }
    }
    assemblies {
      pdbx_struct_assembly { oligomeric_details }
      rcsb_struct_symmetry { stoichiometry }
    }
  }
}`

interface RcsbMetaNode {
  rcsb_id?: string
  rcsb_entry_container_identifiers?: { entry_id?: string; emdb_ids?: string[] }
  exptl?: Array<{ method?: string }>
  rcsb_entry_info?: { resolution_combined?: number[]; experimental_method?: string[] }
  struct?: { title?: string }
  exptl_crystal_grow?: Array<{ method?: string; pH?: number | null; temp?: number | null; pdbx_details?: string }>
  em_experiment?: { aggregation_state?: string; reconstruction_method?: string }
  em_3d_reconstruction?: Array<{ resolution?: number | null; num_particles?: number | null }>
  em_specimen?: Array<{ concentration_mg_ml?: number | null; details?: string }>
  em_vitrification?: Array<{ cryogen_name?: string; instrument?: string; temp?: number | null; humidity?: number | null; details?: string }>
  polymer_entities?: Array<{
    rcsb_polymer_entity?: { pdbx_mutation?: string }
    rcsb_entity_host_organism?: Array<{ ncbi_scientific_name?: string; ncbi_common_name?: string }>
  }>
  assemblies?: Array<{
    pdbx_struct_assembly?: { oligomeric_details?: string }
    rcsb_struct_symmetry?: Array<{ stoichiometry?: string[] }>
  }>
}

function combineSignal(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs)
  return signal ? AbortSignal.any([signal, timeout]) : timeout
}

async function readDiskCache<T>(filePath: string): Promise<T | null> {
  try {
    const raw = await fs.readFile(filePath, 'utf-8')
    const parsed = JSON.parse(raw) as { cachedAt?: number; data?: T }
    if (typeof parsed.cachedAt === 'number' && Date.now() - parsed.cachedAt <= CACHE_TTL_MS && parsed.data !== undefined) {
      return parsed.data
    }
  } catch {
    // 缓存未命中或损坏
  }
  return null
}

async function writeDiskCache<T>(filePath: string, data: T): Promise<void> {
  try {
    await fs.mkdir(path.dirname(filePath), { recursive: true })
    await fs.writeFile(filePath, JSON.stringify({ cachedAt: Date.now(), data }), 'utf-8')
  } catch {
    // 缓存写入失败不阻塞主流程
  }
}

function parseRcsbMetaNode(e: RcsbMetaNode): PdbExperimentalMeta | null {
  const pdbId = String(e.rcsb_id ?? e.rcsb_entry_container_identifiers?.entry_id ?? '').trim().toUpperCase()
  if (!/^[1-9][A-Z0-9]{3}$/.test(pdbId)) return null

  const method = e.exptl?.[0]?.method ?? e.rcsb_entry_info?.experimental_method?.[0] ?? '未知'
  const resArr = e.rcsb_entry_info?.resolution_combined ?? []
  const resolution = typeof resArr[0] === 'number' ? resArr[0] : null
  const title = (e.struct?.title ?? '').trim()

  const hostOrganisms = [
    ...new Set(
      (e.polymer_entities ?? [])
        .flatMap(pe => pe.rcsb_entity_host_organism ?? [])
        .map(o => (o.ncbi_scientific_name || o.ncbi_common_name || '').trim())
        .filter(Boolean),
    ),
  ].slice(0, 6)

  const mutations = [
    ...new Set(
      (e.polymer_entities ?? [])
        .map(pe => (pe.rcsb_polymer_entity?.pdbx_mutation ?? '').trim())
        .filter(m => m && !/^(none|no|n\/a|-)$/i.test(m)),
    ),
  ].slice(0, 8)

  const grow = e.exptl_crystal_grow?.[0]
  const crystallization =
    grow && (grow.method || grow.pH != null || grow.temp != null || grow.pdbx_details)
      ? {
          method: grow.method?.trim() || undefined,
          pH: grow.pH ?? null,
          temp: grow.temp ?? null,
          details: grow.pdbx_details?.trim().slice(0, 260) || undefined,
        }
      : undefined

  const emdbIds = (e.rcsb_entry_container_identifiers?.emdb_ids ?? []).filter(Boolean).slice(0, 4)
  const recon = e.em_3d_reconstruction?.[0]
  const spec = e.em_specimen?.[0]
  const vit = e.em_vitrification?.[0]
  const hasEm =
    emdbIds.length > 0 ||
    Boolean(e.em_experiment?.aggregation_state) ||
    Boolean(recon?.num_particles) ||
    Boolean(spec?.details) ||
    Boolean(vit?.instrument)

  const emInfo = hasEm
    ? {
        emdbIds,
        aggregationState: e.em_experiment?.aggregation_state?.trim() || undefined,
        reconstructionMethod: e.em_experiment?.reconstruction_method?.trim() || undefined,
        numParticles: recon?.num_particles ?? null,
        specimenPrep: [
          spec?.concentration_mg_ml != null ? `${spec.concentration_mg_ml} mg/mL` : '',
          spec?.details?.trim() ?? '',
        ]
          .filter(Boolean)
          .join('; ')
          .slice(0, 220) || undefined,
        vitrification: [
          vit?.instrument?.trim() ?? '',
          vit?.cryogen_name?.trim() ?? '',
          vit?.humidity != null ? `湿度 ${vit.humidity}%` : '',
          vit?.details?.trim() ?? '',
        ]
          .filter(Boolean)
          .join(', ')
          .slice(0, 220) || undefined,
      }
    : undefined

  const assemblies = [
    ...new Set(
      (e.assemblies ?? [])
        .map(a => {
          const det = a.pdbx_struct_assembly?.oligomeric_details?.trim()
          const stoich = a.rcsb_struct_symmetry?.[0]?.stoichiometry?.join('/')
          return [det, stoich].filter(Boolean).join(' ')
        })
        .filter(Boolean),
    ),
  ].slice(0, 3)

  return {
    pdbId,
    method,
    resolution,
    title,
    hostOrganisms,
    mutations,
    crystallization,
    emInfo,
    assemblies,
  }
}

function formatPdbMetaLine(m: PdbExperimentalMeta): string {
  const parts: string[] = [
    `### ${m.pdbId}（${m.method}${m.resolution != null ? ` ${m.resolution.toFixed(2)}Å` : ''}）`,
    `- 表达宿主：${m.hostOrganisms.length > 0 ? m.hostOrganisms.join(', ') : 'RCSB 未收录（勿臆测表达体系）'}`,
  ]
  if (m.assemblies.length > 0) parts.push(`- 组装体：${m.assemblies.join('；')}`)
  if (m.mutations.length > 0) parts.push(`- 构建突变：${m.mutations.join('; ')}`)
  if (m.crystallization) {
    const c = m.crystallization
    const cBits = [
      c.method ? `方法 ${c.method}` : '',
      c.pH != null ? `pH ${c.pH}` : '',
      c.temp != null ? `${c.temp}K` : '',
      c.details ? `条件：${c.details}` : '',
    ].filter(Boolean)
    if (cBits.length > 0) parts.push(`- 结晶条件：${cBits.join(' | ')}`)
  }
  if (m.emInfo) {
    const em = m.emInfo
    const eBits = [
      em.emdbIds.length > 0 ? `EMDB ${em.emdbIds.join('/')}` : '',
      em.aggregationState ? `聚集态 ${em.aggregationState}` : '',
      em.numParticles != null ? `颗粒数 ${em.numParticles.toLocaleString()}` : '',
      em.specimenPrep ? `制样：${em.specimenPrep}` : '',
      em.vitrification ? `冷冻：${em.vitrification}` : '',
    ].filter(Boolean)
    if (eBits.length > 0) parts.push(`- Cryo-EM 参数：${eBits.join(' | ')}`)
  }
  return parts.join('\n')
}

function stripXmlTags(xml: string): string {
  return xml
    .replace(/<xref[^>]*>[\s\S]*?<\/xref>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

const PROTOCOL_KEYWORD_RE =
  /HEK293|Expi293|CHO|Sf9|Hi5|High Five|E\.\s*coli|BL21|DDM|CHS|LMNG|GDN|digitonin|nanodisc|MSP\d|amphipol|Superose|Superdex|Ni-NTA|Strep|HEPES|Tris|Quantifoil|UltrAuFoil|Vitrobot|blot|cryo-?EM|hanging drop|sitting drop|LCP|vapor diffusion|PEG\s*\d/i

/** 从 JATS XML 中抽取 Materials & Methods 关键实验段落（保留表达/去垢剂/纯化/制样核心句子） */
export function extractMethodsFromJatsXml(xml: string, maxChars = 1100): string {
  if (!xml) return ''
  const secMatches: string[] = []
  const secRe = /<sec\b([^>]*)>([\s\S]*?)<\/sec>/gi
  let m: RegExpExecArray | null
  while ((m = secRe.exec(xml))) {
    const attrs = m[1] ?? ''
    const body = m[2] ?? ''
    const titleMatch = body.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
    const titleText = titleMatch ? stripXmlTags(titleMatch[1]) : ''
    const isMethodsSec =
      /sec-type=["'][^"']*(?:method|material|experimental)/i.test(attrs) ||
      /method|material|expression|purification|cryo-?em|crystallization|sample preparation|grid/i.test(titleText)
    if (isMethodsSec) {
      secMatches.push(stripXmlTags(body))
    }
  }

  const rawPool = secMatches.length > 0 ? secMatches.join(' ') : stripXmlTags(xml)
  const sentences = rawPool
    .split(/(?<=[.!?])\s+/)
    .map(s => s.trim())
    .filter(s => s.length >= 25 && s.length <= 500)

  const prioritized = sentences.filter(s => PROTOCOL_KEYWORD_RE.test(s))
  const chosen = prioritized.length > 0 ? prioritized : sentences
  let out = ''
  for (const s of chosen) {
    if (out.length + s.length + 1 > maxChars) break
    out = out ? `${out} ${s}` : s
  }
  return out.trim()
}

const FetchPdbExpMetaSchema = z.object({
  pdbIds: z.array(z.string().min(4).max(8)).min(1).max(5),
})

const SearchPmcMethodsSchema = z.object({
  query: z.string().min(2).max(160),
  pmids: z.array(z.string()).max(4).optional(),
  limit: z.number().int().min(1).max(2).optional(),
})

/**
 * 创建 P3-1 主动证据补采工具集（共享单轮外部调用预算计数器 + 本地磁盘缓存）。
 */
export function createExternalEvidenceTools(opts: ExternalEvidenceToolOptions = {}): AgentTool[] {
  const maxCallsPerRun = Math.max(1, opts.maxCallsPerRun ?? 2)
  const timeoutMs = opts.timeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS
  const cacheRoot = opts.cacheDir ?? path.join(process.cwd(), 'db', 'cache', 'agent-external')
  const fetchFn: FetchLike = opts.fetchImpl ?? ((url, init) => fetch(url, init))
  let externalNetworkCalls = 0

  const fetchPdbExperimentalMetaTool: AgentTool<typeof FetchPdbExpMetaSchema> = {
    name: 'fetch_pdb_experimental_meta',
    label: '按需补采 RCSB PDB 实验详情',
    description:
      '当当前靶点关键 PDB 缺少表达宿主、结晶条件、构建突变或 Cryo-EM 制样参数时，通过 RCSB GraphQL 实时补采（单次最多 5 个 PDB ID，自动走本地 14 天缓存）。',
    parameters: FetchPdbExpMetaSchema,
    parameterHint: '{"pdbIds":["9PRU","7SEG"]}',
    async execute(args, signal) {
      const cleanIds = [
        ...new Set(
          args.pdbIds
            .map(id => id.trim().toUpperCase().split(/[:_]/)[0])
            .filter(id => /^[1-9][A-Z0-9]{3}$/.test(id)),
        ),
      ].slice(0, 5)

      if (cleanIds.length === 0) {
        return { text: '未提供合法的 4 位 PDB ID。', hitCount: 0 }
      }

      const resolved = new Map<string, PdbExperimentalMeta>()
      const missingIds: string[] = []
      let cacheHits = 0

      for (const id of cleanIds) {
        const cached = await readDiskCache<PdbExperimentalMeta>(path.join(cacheRoot, 'pdb', `${id}.json`))
        if (cached) {
          resolved.set(id, cached)
          cacheHits += 1
        } else {
          missingIds.push(id)
        }
      }

      let budgetNote = ''
      if (missingIds.length > 0) {
        if (externalNetworkCalls >= maxCallsPerRun) {
          budgetNote = `\n（已达本轮外部网络补采上限 ${maxCallsPerRun} 次，未对 ${missingIds.join(', ')} 发起额外网络请求）`
        } else {
          externalNetworkCalls += 1
          try {
            const resp = await fetchFn(RCSB_GRAPHQL_URL, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'User-Agent': 'target-eval-web/1.0',
              },
              body: JSON.stringify({ query: PDB_EXP_META_QUERY, variables: { ids: missingIds } }),
              signal: combineSignal(signal, timeoutMs),
            })
            if (resp.ok) {
              const json = (await resp.json()) as { data?: { entries?: RcsbMetaNode[] } }
              for (const node of json.data?.entries ?? []) {
                const parsed = parseRcsbMetaNode(node)
                if (parsed) {
                  resolved.set(parsed.pdbId, parsed)
                  await writeDiskCache(path.join(cacheRoot, 'pdb', `${parsed.pdbId}.json`), parsed)
                }
              }
            } else {
              budgetNote = `\n（RCSB GraphQL 返回 HTTP ${resp.status}，已跳过未命中条目）`
            }
          } catch (err) {
            budgetNote = `\n（RCSB 补采超时或网络异常：${err instanceof Error ? err.message : 'unknown'}）`
          }
        }
      }

      const items = cleanIds.map(id => resolved.get(id)).filter((x): x is PdbExperimentalMeta => Boolean(x))
      if (items.length === 0) {
        return {
          text: `未能补采到 ${cleanIds.join(', ')} 的 RCSB 实验详情。${budgetNote}`,
          hitCount: 0,
          meta: { cacheHits, networkCalls: externalNetworkCalls },
        }
      }

      return {
        text: `已补采 ${items.length}/${cleanIds.length} 个 PDB 实验详情（缓存命中 ${cacheHits}）：\n\n${items.map(formatPdbMetaLine).join('\n\n')}${budgetNote}`,
        hitCount: items.length,
        meta: { cacheHits, networkCalls: externalNetworkCalls },
      }
    },
  }

  const searchPmcMethodsTool: AgentTool<typeof SearchPmcMethodsSchema> = {
    name: 'search_pmc_methods',
    label: '检索开放获取论文 Methods 方案',
    description:
      '当内部知识库缺少该靶点或家族的湿实验纯化/去垢剂/载网/结晶方案时，检索 Europe PMC Open Access 论文并抽取 Materials & Methods 核心段落（单次最多 2 篇，自动走本地缓存）。',
    parameters: SearchPmcMethodsSchema,
    parameterHint: '{"query":"靶点名或家族 cryo-EM detergent purification","pmids":["可选PMID"],"limit":2}',
    async execute(args, signal) {
      const limit = Math.min(2, Math.max(1, args.limit ?? 2))
      const cleanPmids = (args.pmids ?? [])
        .map(p => p.trim().replace(/^PMID[:\s]*/i, ''))
        .filter(p => /^\d{5,9}$/.test(p))
        .slice(0, 4)

      const cacheKey = createHash('sha256')
        .update(JSON.stringify({ q: args.query.trim().toLowerCase(), pmids: cleanPmids, limit }))
        .digest('hex')
        .slice(0, 20)
      const cachePath = path.join(cacheRoot, 'pmc', `${cacheKey}.json`)

      const cached = await readDiskCache<PmcMethodSnippet[]>(cachePath)
      if (cached) {
        if (cached.length === 0) {
          return { text: '缓存命中：未在 Europe PMC 开放获取库中找到匹配的 Methods 段落。', hitCount: 0, meta: { cacheHit: true } }
        }
        return {
          text:
            `命中 ${cached.length} 篇开放获取论文 Methods 方案（缓存命中）：\n\n` +
            cached
              .map(
                (s, i) =>
                  `${i + 1}. [${s.pmcid}${s.pmid ? ` / PMID:${s.pmid}` : ''}] ${s.title}（${s.journal} ${s.year}）\nMethods 摘要：${s.methodsExcerpt}`,
              )
              .join('\n\n'),
          hitCount: cached.length,
          meta: { cacheHit: true },
        }
      }

      if (externalNetworkCalls >= maxCallsPerRun) {
        return {
          text: `已达本轮外部网络补采上限（${maxCallsPerRun} 次），跳过 Europe PMC 检索，请基于已有证据收敛结论。`,
          hitCount: 0,
          meta: { budgetExhausted: true },
        }
      }
      externalNetworkCalls += 1

      try {
        const searchTerm =
          cleanPmids.length > 0
            ? `(${cleanPmids.map(p => `EXT_ID:${p}`).join(' OR ')}) AND OPEN_ACCESS:y`
            : `(${args.query.trim()}) AND OPEN_ACCESS:y`
        const searchUrl = new URL(EUROPE_PMC_SEARCH_URL)
        searchUrl.searchParams.set('query', searchTerm)
        searchUrl.searchParams.set('format', 'json')
        searchUrl.searchParams.set('pageSize', String(limit + 2))
        searchUrl.searchParams.set('resultType', 'lite')

        const sResp = await fetchFn(searchUrl.toString(), {
          headers: { 'User-Agent': 'target-eval-web/1.0' },
          signal: combineSignal(signal, timeoutMs),
        })
        if (!sResp.ok) {
          return { text: `Europe PMC 检索返回 HTTP ${sResp.status}，暂无法补采文献 Methods。`, hitCount: 0 }
        }

        const sJson = (await sResp.json()) as {
          resultList?: {
            result?: Array<{
              pmcid?: string
              pmid?: string
              title?: string
              journalTitle?: string
              pubYear?: string
            }>
          }
        }
        const candidates = (sJson.resultList?.result ?? [])
          .filter(r => r.pmcid && /^PMC\d+$/i.test(r.pmcid))
          .slice(0, limit)

        if (candidates.length === 0) {
          await writeDiskCache(cachePath, [])
          return { text: '未在 Europe PMC 开放获取库中找到带全文的匹配论文。', hitCount: 0 }
        }

        const snippets: PmcMethodSnippet[] = []
        for (const c of candidates) {
          const pmcid = c.pmcid!.toUpperCase()
          try {
            const xmlResp = await fetchFn(`${EUROPE_PMC_FULLTEXT_BASE}/${pmcid}/fullTextXML`, {
              headers: { 'User-Agent': 'target-eval-web/1.0' },
              signal: combineSignal(signal, timeoutMs),
            })
            if (!xmlResp.ok) continue
            const xml = await xmlResp.text()
            const excerpt = extractMethodsFromJatsXml(xml, 1000)
            if (excerpt) {
              snippets.push({
                pmcid,
                pmid: c.pmid,
                title: (c.title ?? '').trim(),
                journal: (c.journalTitle ?? '').trim(),
                year: (c.pubYear ?? '').trim(),
                methodsExcerpt: excerpt,
              })
            }
          } catch {
            // 单篇全文拉取失败忽略，继续下一篇
          }
        }

        await writeDiskCache(cachePath, snippets)
        if (snippets.length === 0) {
          return { text: '已找到开放获取论文，但未能从中抽取出明确的实验 Methods 段落。', hitCount: 0 }
        }

        return {
          text:
            `已从 Europe PMC 补采 ${snippets.length} 篇论文 Methods 方案：\n\n` +
            snippets
              .map(
                (s, i) =>
                  `${i + 1}. [${s.pmcid}${s.pmid ? ` / PMID:${s.pmid}` : ''}] ${s.title}（${s.journal} ${s.year}）\nMethods 摘要：${s.methodsExcerpt}`,
              )
              .join('\n\n'),
          hitCount: snippets.length,
          meta: { cacheHit: false, networkCalls: externalNetworkCalls },
        }
      } catch (err) {
        return {
          text: `Europe PMC 补采超时或异常：${err instanceof Error ? err.message : 'unknown'}`,
          hitCount: 0,
        }
      }
    },
  }

  return [fetchPdbExperimentalMetaTool, searchPmcMethodsTool]
}
