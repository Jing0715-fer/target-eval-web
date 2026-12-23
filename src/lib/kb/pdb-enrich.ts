/**
 * RCSB PDB 完整实验元数据与配体批量补全模块。
 *
 * 解决 BLAST 同源结构在入库时仅写入 stub（pdbId/method/resolution/title/pubmedId）
 * 而缺失配体（KbLigand / KbStructureLigand）、表达宿主、突变、结晶/电镜参数及
 * pdb_conditions 检索分块的盲区：
 * 1) `fetchPdbRichMetadataBatch`：按 25 条/批调用 RCSB GraphQL 一次性拉取完整实验元数据与非多聚体配体
 *    （自动过滤常见缓冲液/溶剂/盐离子，保留 FBP、F6P、ATP、ADP、AMP、NAD、FAD 等功能配体与辅因子）；
 * 2) `upsertRichPdbStructure`：写入 KbStructure + KbLigand + KbStructureLigand；
 * 3) `enrichHomologPdbsForKb`：一键回填存量未补全的同源/直接 PDB 结构，并生成 pdb_conditions 分块同步 FTS5。
 */
import { db } from '@/lib/db'
import { ensureKbSchema } from './schema-init'
import { upsertSingleKbChunk, type UpsertChunkInput } from './chunk-utils'

const RCSB_GRAPHQL_URL = 'https://data.rcsb.org/graphql'

/** 过滤常见结晶溶剂/缓冲液/无机盐离子，保留所有真实底物/抑制剂/辅因子/金属配体 */
export const KB_LIGAND_JUNK = new Set([
  'HOH', 'DOD', 'SO4', 'GOL', 'EDO', 'ACT', 'ACY', 'CL', 'NA', 'K', 'CA',
  'TRS', 'MES', 'EPE', 'CIT', 'PO4', 'PEG', 'DTT', 'IMD', 'NO3', 'NHE',
  'FLC', 'IOD', 'BR', 'FMT', 'ETH', 'EOH', 'MPD', '2PE', '1PE', 'P4G',
  'PG4', 'PE4', 'TLA', 'MPO', 'UNL', 'UNX', 'DMS', 'BME', 'ACE', 'NH2',
])

export interface RichPdbLigand {
  compId: string
  name: string | null
  formula: string | null
  molecularWeight: number | null
  smiles: string | null
  inchiKey: string | null
  chains: string[]
}

export interface RichPdbMetadata {
  pdbId: string
  method: string | null
  resolution: number | null
  title: string | null
  releaseDate: string | null
  journal: string | null
  doi: string | null
  pubmedId: string | null
  rWork: number | null
  rFree: number | null
  sourceOrganisms: string[]
  hostOrganisms: string[]
  mutations: string[]
  crystallization: {
    method?: string | null
    pH?: number | null
    temp?: number | null
    details?: string | null
  } | null
  emInfo: {
    emdbIds?: string[]
    aggregationState?: string | null
    reconstructionMethod?: string | null
    numParticles?: number | null
  } | null
  ligands: RichPdbLigand[]
}

export interface HomologPdbEnrichSummary {
  attempted: number
  enriched: number
  ligandsLinked: number
  chunksUpserted: number
  skipped: number
  errors: number
}

const FULL_RICH_QUERY = `query($ids:[String!]!){
  entries(entry_ids:$ids){
    rcsb_id
    exptl { method }
    rcsb_entry_info { resolution_combined }
    struct { title }
    rcsb_accession_info { initial_release_date }
    citation { id rcsb_is_primary pdbx_database_id_PubMed pdbx_database_id_DOI rcsb_journal_abbrev }
    refine { ls_R_factor_R_work ls_R_factor_R_free }
    exptl_crystal_grow { method pH temp pdbx_details }
    em_experiment { aggregation_state reconstruction_method }
    em_3d_reconstruction { resolution num_particles }
    rcsb_entry_container_identifiers { emdb_ids }
    polymer_entities {
      rcsb_entity_source_organism { ncbi_scientific_name }
      rcsb_entity_host_organism { ncbi_scientific_name }
      entity_poly { rcsb_mutation_count }
      rcsb_polymer_entity_feature { type name }
    }
    nonpolymer_entities {
      nonpolymer_entity_instances {
        rcsb_nonpolymer_entity_instance_container_identifiers { auth_asym_id }
      }
      nonpolymer_comp {
        rcsb_id
        chem_comp { name formula formula_weight }
        rcsb_chem_comp_descriptor { SMILES_stereo InChIKey }
      }
    }
  }
}`

const FALLBACK_RICH_QUERY = `query($ids:[String!]!){
  entries(entry_ids:$ids){
    rcsb_id
    exptl { method }
    rcsb_entry_info { resolution_combined }
    struct { title }
    rcsb_accession_info { initial_release_date }
    citation { id rcsb_is_primary pdbx_database_id_PubMed pdbx_database_id_DOI rcsb_journal_abbrev }
    polymer_entities {
      rcsb_entity_source_organism { ncbi_scientific_name }
      rcsb_entity_host_organism { ncbi_scientific_name }
    }
    nonpolymer_entities {
      nonpolymer_entity_instances {
        rcsb_nonpolymer_entity_instance_container_identifiers { auth_asym_id }
      }
      nonpolymer_comp {
        rcsb_id
        chem_comp { name formula formula_weight }
      }
    }
  }
}`

function strOrNull(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null
}

function numOrNull(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string' && v.trim()) {
    const n = Number(v)
    return Number.isFinite(n) ? n : null
  }
  return null
}

function asArray<T = Record<string, unknown>>(v: unknown): T[] {
  return Array.isArray(v) ? (v as T[]) : []
}

/** 将 RCSB GraphQL entries[] 单条节点解析为标准化的 RichPdbMetadata */
export function parseRcsbGraphqlEntry(raw: unknown): RichPdbMetadata | null {
  if (!raw || typeof raw !== 'object') return null
  const e = raw as Record<string, unknown>
  const pdbId = String(e.rcsb_id ?? '').trim().toUpperCase()
  if (!/^[0-9A-Z]{4}$/.test(pdbId)) return null

  const exptl = asArray<{ method?: unknown }>(e.exptl)
  const method = strOrNull(exptl[0]?.method)

  const entryInfo = (e.rcsb_entry_info ?? {}) as { resolution_combined?: unknown }
  const resArr = asArray<unknown>(entryInfo.resolution_combined)
  const resolution = numOrNull(resArr[0])

  const structObj = (e.struct ?? {}) as { title?: unknown }
  const title = strOrNull(structObj.title)

  const accInfo = (e.rcsb_accession_info ?? {}) as { initial_release_date?: unknown }
  const releaseDateRaw = strOrNull(accInfo.initial_release_date)
  const releaseDate = releaseDateRaw ? releaseDateRaw.slice(0, 10) : null

  const citations = asArray<{
    id?: unknown
    rcsb_is_primary?: unknown
    pdbx_database_id_PubMed?: unknown
    pdbx_database_id_DOI?: unknown
    rcsb_journal_abbrev?: unknown
  }>(e.citation)
  const primary = citations.find(c => c.rcsb_is_primary === 'Y' || c.id === 'primary') ?? citations[0]
  const journal = strOrNull(primary?.rcsb_journal_abbrev)
  const doi = strOrNull(primary?.pdbx_database_id_DOI)
  const pmidVal = primary?.pdbx_database_id_PubMed
  const pubmedId = pmidVal != null && String(pmidVal).trim() ? String(pmidVal).trim() : null

  const refine = asArray<{ ls_R_factor_R_work?: unknown; ls_R_factor_R_free?: unknown }>(e.refine)[0]
  const rWork = numOrNull(refine?.ls_R_factor_R_work)
  const rFree = numOrNull(refine?.ls_R_factor_R_free)

  const cryst = asArray<{ method?: unknown; pH?: unknown; temp?: unknown; pdbx_details?: unknown }>(
    e.exptl_crystal_grow,
  )[0]
  const crystObj = cryst
    ? {
        method: strOrNull(cryst.method),
        pH: numOrNull(cryst.pH),
        temp: numOrNull(cryst.temp),
        details: strOrNull(cryst.pdbx_details),
      }
    : null
  const crystallization = crystObj && (crystObj.method || crystObj.pH != null || crystObj.temp != null || crystObj.details)
    ? crystObj
    : null

  const emExp = asArray<{ aggregation_state?: unknown; reconstruction_method?: unknown }>(e.em_experiment)[0]
  const emRecon = asArray<{ resolution?: unknown; num_particles?: unknown }>(e.em_3d_reconstruction)[0]
  const containerIds = (e.rcsb_entry_container_identifiers ?? {}) as { emdb_ids?: unknown }
  const emdbIds = asArray<unknown>(containerIds.emdb_ids)
    .map(strOrNull)
    .filter((x): x is string => Boolean(x))
  const emCandidate = {
    emdbIds: emdbIds.length ? emdbIds : undefined,
    aggregationState: strOrNull(emExp?.aggregation_state),
    reconstructionMethod: strOrNull(emExp?.reconstruction_method),
    numParticles: numOrNull(emRecon?.num_particles),
  }
  const emInfo = (emCandidate.emdbIds?.length || emCandidate.aggregationState || emCandidate.reconstructionMethod || emCandidate.numParticles != null)
    ? emCandidate
    : null

  const sourceSet = new Set<string>()
  const hostSet = new Set<string>()
  const mutationSet = new Set<string>()
  for (const pe of asArray<Record<string, unknown>>(e.polymer_entities)) {
    for (const s of asArray<{ ncbi_scientific_name?: unknown }>(pe.rcsb_entity_source_organism)) {
      const name = strOrNull(s.ncbi_scientific_name)
      if (name) sourceSet.add(name)
    }
    for (const h of asArray<{ ncbi_scientific_name?: unknown }>(pe.rcsb_entity_host_organism)) {
      const name = strOrNull(h.ncbi_scientific_name)
      if (name) hostSet.add(name)
    }
    for (const feat of asArray<{ type?: unknown; name?: unknown }>(pe.rcsb_polymer_entity_feature)) {
      const fType = strOrNull(feat.type)
      const fName = strOrNull(feat.name)
      if (fType === 'MUTATION' && fName) {
        mutationSet.add(fName)
      }
    }
    const ep = (pe.entity_poly ?? {}) as { rcsb_mutation_count?: unknown }
    const mutCount = numOrNull(ep.rcsb_mutation_count)
    if (mutCount != null && mutCount > 0 && mutationSet.size === 0) {
      mutationSet.add(`${mutCount} mutation(s)`)
    }
  }

  const ligandMap = new Map<string, RichPdbLigand>()
  for (const npe of asArray<Record<string, unknown>>(e.nonpolymer_entities)) {
    const nc = (npe.nonpolymer_comp ?? {}) as Record<string, unknown>
    const compId = strOrNull(nc.rcsb_id)?.toUpperCase()
    if (!compId || KB_LIGAND_JUNK.has(compId)) continue
    const cc = (nc.chem_comp ?? {}) as Record<string, unknown>
    const desc = (nc.rcsb_chem_comp_descriptor ?? {}) as Record<string, unknown>
    const chains = new Set<string>()
    for (const inst of asArray<Record<string, unknown>>(npe.nonpolymer_entity_instances)) {
      const cid = (inst.rcsb_nonpolymer_entity_instance_container_identifiers ?? {}) as { auth_asym_id?: unknown }
      const ch = strOrNull(cid.auth_asym_id)
      if (ch) chains.add(ch)
    }
    const prev = ligandMap.get(compId)
    if (prev) {
      for (const ch of chains) {
        if (!prev.chains.includes(ch)) prev.chains.push(ch)
      }
    } else {
      ligandMap.set(compId, {
        compId,
        name: strOrNull(cc.name),
        formula: strOrNull(cc.formula),
        molecularWeight: numOrNull(cc.formula_weight),
        smiles: strOrNull(desc.SMILES_stereo),
        inchiKey: strOrNull(desc.InChIKey),
        chains: [...chains],
      })
    }
  }

  return {
    pdbId,
    method,
    resolution,
    title,
    releaseDate,
    journal,
    doi,
    pubmedId,
    rWork,
    rFree,
    sourceOrganisms: [...sourceSet],
    hostOrganisms: [...hostSet],
    mutations: [...mutationSet],
    crystallization,
    emInfo,
    ligands: [...ligandMap.values()],
  }
}

async function postRcsbGraphql(
  query: string,
  ids: string[],
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<unknown[] | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const onAbort = () => controller.abort()
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    const res = await fetch(RCSB_GRAPHQL_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables: { ids } }),
      signal: controller.signal,
    })
    if (!res.ok) return null
    const data = (await res.json()) as { data?: { entries?: unknown[] } }
    return Array.isArray(data.data?.entries) ? data.data.entries : null
  } catch {
    return null
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

/**
 * 批量从 RCSB GraphQL 拉取 PDB 完整实验元数据与非多聚体配体（默认 25 条/批）。
 * 若完整字段查询因外部 schema 变更失败，自动降级至核心配体+宿主查询。
 */
export async function fetchPdbRichMetadataBatch(
  pdbIds: string[],
  opts?: { signal?: AbortSignal; chunkSize?: number; timeoutMs?: number },
): Promise<Map<string, RichPdbMetadata>> {
  const out = new Map<string, RichPdbMetadata>()
  const uniqueIds = [
    ...new Set(
      pdbIds
        .map(id => String(id || '').trim().toUpperCase())
        .filter(id => /^[0-9A-Z]{4}$/.test(id)),
    ),
  ]
  if (uniqueIds.length === 0) return out

  const chunkSize = Math.min(40, Math.max(5, opts?.chunkSize ?? 25))
  const timeoutMs = opts?.timeoutMs ?? 20_000

  for (let i = 0; i < uniqueIds.length; i += chunkSize) {
    if (opts?.signal?.aborted) break
    const chunk = uniqueIds.slice(i, i + chunkSize)
    let entries = await postRcsbGraphql(FULL_RICH_QUERY, chunk, timeoutMs, opts?.signal)
    if (!entries) {
      entries = await postRcsbGraphql(FALLBACK_RICH_QUERY, chunk, timeoutMs, opts?.signal)
    }
    if (!entries) continue
    for (const node of entries) {
      const parsed = parseRcsbGraphqlEntry(node)
      if (parsed) out.set(parsed.pdbId, parsed)
    }
  }
  return out
}

/** 将 RichPdbMetadata 写入 KbStructure + KbLigand + KbStructureLigand */
export async function upsertRichPdbStructure(meta: RichPdbMetadata): Promise<{ ligandsUpserted: number }> {
  const pdbId = meta.pdbId.toUpperCase()
  const sourceOrganismsJson = JSON.stringify(meta.sourceOrganisms)
  const hostOrganismsJson = JSON.stringify(meta.hostOrganisms)
  const mutationsJson = meta.mutations.length ? JSON.stringify(meta.mutations) : null
  const crystallizationJson = meta.crystallization ? JSON.stringify(meta.crystallization) : null
  const emInfoJson = meta.emInfo ? JSON.stringify(meta.emInfo) : null

  await db.kbStructure.upsert({
    where: { pdbId },
    create: {
      pdbId,
      method: meta.method,
      resolution: meta.resolution,
      title: meta.title,
      releaseDate: meta.releaseDate,
      journal: meta.journal,
      doi: meta.doi,
      pubmedId: meta.pubmedId,
      rWork: meta.rWork,
      rFree: meta.rFree,
      sourceOrganismsJson,
      hostOrganismsJson,
      mutationsJson,
      crystallizationJson,
      emInfoJson,
    },
    update: {
      method: meta.method ?? undefined,
      resolution: meta.resolution ?? undefined,
      title: meta.title ?? undefined,
      releaseDate: meta.releaseDate ?? undefined,
      journal: meta.journal ?? undefined,
      doi: meta.doi ?? undefined,
      pubmedId: meta.pubmedId ?? undefined,
      rWork: meta.rWork ?? undefined,
      rFree: meta.rFree ?? undefined,
      sourceOrganismsJson,
      hostOrganismsJson,
      mutationsJson: mutationsJson ?? undefined,
      crystallizationJson: crystallizationJson ?? undefined,
      emInfoJson: emInfoJson ?? undefined,
    },
  })

  let ligandsUpserted = 0
  for (const lig of meta.ligands) {
    const compId = lig.compId.toUpperCase()
    await db.kbLigand.upsert({
      where: { compId },
      create: {
        compId,
        name: lig.name,
        formula: lig.formula,
        molecularWeight: lig.molecularWeight,
        smiles: lig.smiles,
        inchiKey: lig.inchiKey,
      },
      update: {
        name: lig.name ?? undefined,
        formula: lig.formula ?? undefined,
        molecularWeight: lig.molecularWeight ?? undefined,
        smiles: lig.smiles ?? undefined,
        inchiKey: lig.inchiKey ?? undefined,
      },
    })
    await db.kbStructureLigand.upsert({
      where: { pdbId_compId: { pdbId, compId } },
      create: {
        pdbId,
        compId,
        chainsJson: lig.chains.length ? JSON.stringify(lig.chains) : null,
      },
      update: {
        chainsJson: lig.chains.length ? JSON.stringify(lig.chains) : undefined,
      },
    })
    ligandsUpserted++
  }

  return { ligandsUpserted }
}

export interface HomologPdbChunkParams {
  targetId: string
  targetName: string
  meta: RichPdbMetadata
  link?: {
    isDirect?: boolean
    identity?: number | null
    queryCoverage?: number | null
    queryFrom?: number | null
    queryTo?: number | null
    chainRanges?: string | null
  }
}

/** 构造同源/直接 PDB 的 pdb_conditions 检索分块（供 FTS5、向量与引用锚点检索） */
export function buildPdbConditionChunkInput(params: HomologPdbChunkParams): UpsertChunkInput {
  const { targetId, targetName, meta, link } = params
  const isDirect = link?.isDirect ?? false
  const relationLabel = isDirect ? '直接结构' : 'BLAST 同源结构'
  const lines: string[] = [
    `PDB ${meta.pdbId}（${relationLabel}，${meta.method || '未知方法'}${meta.resolution != null ? `，${meta.resolution} Å` : ''}，发布 ${meta.releaseDate || '—'}）：${meta.title || '—'}`,
  ]
  if (!isDirect && (link?.identity != null || link?.queryCoverage != null)) {
    const idStr = link.identity != null ? `序列一致性 ${link.identity.toFixed(1)}%` : ''
    const covStr = link.queryCoverage != null ? `覆盖度 ${link.queryCoverage}%` : ''
    const rangeStr = link.queryFrom != null && link.queryTo != null ? `区间 ${link.queryFrom}-${link.queryTo}` : ''
    const parts = [idStr, covStr, rangeStr].filter(Boolean)
    if (parts.length) lines.push(`同源比对：${parts.join('，')}`)
  }
  if (link?.chainRanges) lines.push(`覆盖 UniProt 区间：${link.chainRanges}`)
  if (meta.sourceOrganisms.length) lines.push(`来源物种：${meta.sourceOrganisms.join('、')}`)
  if (meta.hostOrganisms.length) lines.push(`表达宿主：${meta.hostOrganisms.join('、')}`)
  if (meta.mutations.length) lines.push(`构建突变：${meta.mutations.join('；')}`)
  if (meta.ligands.length) {
    const ligTexts = meta.ligands.map(l => {
      const extras = [l.name, l.formula, l.chains.length ? `链 ${l.chains.join('/')}` : ''].filter(Boolean)
      return extras.length ? `${l.compId} (${extras.join(', ')})` : l.compId
    })
    lines.push(`共晶配体：${ligTexts.join('；')}`)
  } else {
    lines.push('共晶配体：无非缓冲液小分子配体（apo 状态）')
  }
  if (meta.crystallization) {
    const c = meta.crystallization
    const cParts = [
      c.method ? `方法 ${c.method}` : '',
      c.pH != null ? `pH ${c.pH}` : '',
      c.temp != null ? `温度 ${c.temp} K` : '',
      c.details ? `条件 ${c.details}` : '',
    ].filter(Boolean)
    if (cParts.length) lines.push(`结晶条件：${cParts.join('，')}`)
  }
  if (meta.emInfo) {
    const em = meta.emInfo
    const eParts = [
      em.emdbIds?.length ? `EMDB ${em.emdbIds.join('/')}` : '',
      em.aggregationState ? `状态 ${em.aggregationState}` : '',
      em.reconstructionMethod ? `重建 ${em.reconstructionMethod}` : '',
      em.numParticles != null ? `颗粒数 ${em.numParticles}` : '',
    ].filter(Boolean)
    if (eParts.length) lines.push(`电镜参数：${eParts.join('，')}`)
  }
  if (meta.rWork != null || meta.rFree != null) {
    lines.push(`精修质量：R-work ${meta.rWork ?? '—'} / R-free ${meta.rFree ?? '—'}`)
  }
  if (meta.pubmedId) lines.push(`关联文献：PMID:${meta.pubmedId}${meta.journal ? `（${meta.journal}）` : ''}`)

  return {
    id: `${targetId}:pdb_conditions:${meta.pdbId}:main`,
    targetId,
    entityType: 'structure',
    entityId: meta.pdbId,
    sourceType: 'pdb_conditions',
    section: isDirect ? 'structure' : 'homolog_structure',
    citationAnchor: `[PDB:${meta.pdbId}]`,
    title: `${targetName} · PDB ${meta.pdbId}（${relationLabel}）实验条件与配体元数据`,
    content: lines.join('\n'),
    metadata: {
      pdbId: meta.pdbId,
      isDirect,
      identity: link?.identity ?? null,
      queryCoverage: link?.queryCoverage ?? null,
      method: meta.method,
      resolution: meta.resolution,
      sourceOrganisms: meta.sourceOrganisms,
      hostOrganisms: meta.hostOrganisms,
      ligands: meta.ligands.map(l => (l.name ? `${l.compId} (${l.name})` : l.compId)),
      releaseDate: meta.releaseDate,
      pubmedId: meta.pubmedId,
    },
  }
}

/**
 * 一键回填知识库中缺失完整元数据/配体的存量 PDB 结构（含 BLAST 同源命中），
 * 并同步写入 KbLigand / KbStructureLigand 与 pdb_conditions 检索分块（含 FTS5）。
 */
export async function enrichHomologPdbsForKb(opts?: {
  targetId?: string
  maxStructures?: number
  force?: boolean
}): Promise<HomologPdbEnrichSummary> {
  await ensureKbSchema()
  const maxStructures = Math.min(300, Math.max(1, opts?.maxStructures ?? 120))
  const targetIdNorm = opts?.targetId?.trim().toUpperCase() || undefined

  // 查找缺少完整元数据的 KbTargetStructure（hostOrganismsJson IS NULL 表示尚未经过完整 RCSB 拉取）
  const links = await db.kbTargetStructure.findMany({
    where: {
      ...(targetIdNorm ? { targetId: targetIdNorm } : {}),
      ...(opts?.force ? {} : { structure: { hostOrganismsJson: null } }),
    },
    include: {
      target: { select: { id: true, proteinName: true, uniprotId: true } },
    },
    orderBy: [{ isDirect: 'asc' }, { identity: 'desc' }],
    take: maxStructures * 2,
  })

  if (links.length === 0) {
    return { attempted: 0, enriched: 0, ligandsLinked: 0, chunksUpserted: 0, skipped: 0, errors: 0 }
  }

  // 按唯一 pdbId 去重并截断到 maxStructures
  const uniquePdbIds: string[] = []
  const seen = new Set<string>()
  for (const l of links) {
    if (seen.has(l.pdbId)) continue
    seen.add(l.pdbId)
    uniquePdbIds.push(l.pdbId)
    if (uniquePdbIds.length >= maxStructures) break
  }

  const fetched = await fetchPdbRichMetadataBatch(uniquePdbIds)

  let enriched = 0
  let ligandsLinked = 0
  let errors = 0
  for (const pdbId of uniquePdbIds) {
    const meta = fetched.get(pdbId)
    if (!meta) {
      errors++
      continue
    }
    try {
      const { ligandsUpserted } = await upsertRichPdbStructure(meta)
      enriched++
      ligandsLinked += ligandsUpserted
    } catch {
      errors++
    }
  }

  // 为所有关联到已补全 PDB 的靶点生成/更新 pdb_conditions 检索分块
  let chunksUpserted = 0
  for (const l of links) {
    const meta = fetched.get(l.pdbId)
    if (!meta) continue
    const targetName = l.target.proteinName || l.target.uniprotId || l.target.id
    const chunkInput = buildPdbConditionChunkInput({
      targetId: l.targetId,
      targetName,
      meta,
      link: {
        isDirect: l.isDirect,
        identity: l.identity,
        queryCoverage: l.queryCoverage,
        queryFrom: l.queryFrom,
        queryTo: l.queryTo,
        chainRanges: l.chainRanges,
      },
    })
    const changed = await upsertSingleKbChunk(chunkInput).catch(() => false)
    if (changed) chunksUpserted++
  }

  return {
    attempted: uniquePdbIds.length,
    enriched,
    ligandsLinked,
    chunksUpserted,
    skipped: 0,
    errors,
  }
}
