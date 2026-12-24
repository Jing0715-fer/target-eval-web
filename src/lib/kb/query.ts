/**
 * 知识库混合检索与结构化查询层（P2 — 同步服务 REST API 与 P3 LLM Tool-Calling Agent）。
 *
 * 为什么必须「结构化过滤 + 文本/向量混合检索」双轨并行：
 * - 诸如「查 EGFR 分辨率 <2.0Å、Sf9/HEK293 表达、带抑制剂配体的 PDB」属于精确属性过滤，
 *   由 queryKbStructures 直接走 SQL + 关联表回答（100% 精确、零幻觉）；
 * - 诸如「该靶点文献里提到哪些构象变化或稳定化突变策略」属于语义/关键词检索，
 *   由 searchKbChunks 走 FTS5 BM25 + 可选向量余弦相似度融合排序，并附带严格引用锚点。
 */
import { db } from '@/lib/db'
import { ensureKbSchema } from './schema-init'
import { getRawLakeStats } from './raw-lake'
import { normalizeHostOrganisms, normalizeMethod, medianOf } from './normalize'
import { buildExpandedFtsQuery, extractSearchTokens, scoreChunkByTokens } from './search-tokenize'

const globalForKbQuery = globalThis as unknown as {
  __kbGlobalAggCache?: { value: Awaited<ReturnType<typeof computeAggregateKbMetrics>>; expiresAt: number } | null
}

function safeJson<T>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback
  try { return JSON.parse(s) as T } catch { return fallback }
}

function cosineSim(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0
  let dot = 0, na = 0, nb = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]
    na += a[i] * a[i]
    nb += b[i] * b[i]
  }
  return na > 0 && nb > 0 ? dot / (Math.sqrt(na) * Math.sqrt(nb)) : 0
}

/** 构造安全的 FTS5 MATCH 查询（中英混合分词 + 结构生物学领域同义词扩展） */
function buildFtsQuery(raw: string): string {
  return buildExpandedFtsQuery(raw)
}

/** 常见生化小分子配体别名簇（RCSB CCD 名称常使用 diphosphate/triphosphate 或异构体前缀） */
const LIGAND_ALIAS_GROUPS: ReadonlyArray<ReadonlyArray<string>> = [
  ['fbp', 'f16bp', 'f1,6bp', 'fructose-1,6-bisphosphate', 'fructose-1,6-diphosphate', 'fructose 1,6-bisphosphate', 'fructose 1,6-diphosphate', 'beta-fructose-1,6-diphosphate', '1,6-二磷酸果糖'],
  ['f6p', 'fructose-6-phosphate', 'fructose 6-phosphate', 'beta-fructose-6-phosphate', '6-磷酸果糖'],
  ['g6p', 'bg6', 'glucose-6-phosphate', 'glucose 6-phosphate', '6-磷酸葡萄糖'],
  ['atp', "adenosine-5'-triphosphate", 'adenosine triphosphate'],
  ['adp', "adenosine-5'-diphosphate", 'adenosine diphosphate'],
  ['amp', 'adenosine monophosphate', "adenosine-5'-monophosphate"],
  ['anp', 'amp-pnp', 'amppnp', 'phosphoaminophosphonic acid-adenylate ester'],
  ['ags', 'atp-gamma-s', 'atpgs', 'phosphothiophosphoric acid-adenylate ester'],
  ['gtp', "guanosine-5'-triphosphate", 'guanosine triphosphate'],
  ['gdp', "guanosine-5'-diphosphate", 'guanosine diphosphate'],
  ['gnp', 'gmp-pnp', 'gmppnp', 'phosphoaminophosphonic acid-guanylate ester'],
  ['nad', 'nicotinamide-adenine-dinucleotide'],
  ['nai', 'nadh', '1,4-dihydronicotinamide adenine dinucleotide'],
  ['nap', 'nadp', 'nadp nicotinamide-adenine-dinucleotide phosphate'],
  ['ndp', 'nadph', 'dihydro-nicotinamide-adenine-dinucleotide phosphate'],
  ['fad', 'flavin-adenine dinucleotide'],
  ['sam', 's-adenosylmethionine'],
  ['sah', 's-adenosyl-l-homocysteine'],
  ['pep', 'phosphoenolpyruvate'],
  ['coa', 'coenzyme a'],
  ['aco', 'acetyl coenzyme a', 'acetyl-coa'],
]

/** 将配体查询词扩展为同义词与 CCD 代码集合（全小写） */
export function expandLigandAliases(query: string): string[] {
  const norm = query.trim().toLowerCase()
  if (!norm) return []
  const out = new Set<string>([norm])
  for (const group of LIGAND_ALIAS_GROUPS) {
    if (group.some(alias => alias === norm || (norm.length >= 4 && (alias.includes(norm) || norm.includes(alias))))) {
      for (const alias of group) out.add(alias)
    }
  }
  return [...out]
}

/** 判断结构的单个配体（compId + name）是否命中扩展后的配体检索词 */
export function matchesLigandTerms(compId: string, name: string | null | undefined, terms: string[]): boolean {
  const cid = compId.trim().toLowerCase()
  const lname = (name ?? '').trim().toLowerCase()
  for (const t of terms) {
    if (!t) continue
    if (cid === t) return true
    if (t.length >= 4 && (cid.includes(t) || lname.includes(t))) return true
    if (t.length === 3 && lname.includes(t)) return true
  }
  return false
}

export interface KbStructureFilter {
  targetId?: string
  pdbIds?: string[]        // 限定只检索指定 PDB 集合（单任务/合并报告级范围隔离）
  method?: string          // xray | cryoem | nmr | 任意子串
  maxResolution?: number
  hostOrganism?: string    // 如 coli / Sf9 / HEK / Spodoptera / Homo sapiens
  ligand?: string          // CCD ID 或名称子串
  hasMutation?: boolean
  directOnly?: boolean
  limit?: number
}

/** 结构化精确筛选 PDB 结构（带表达宿主、突变、结晶/电镜条件、配体与主引文） */
export async function queryKbStructures(filter: KbStructureFilter) {
  await ensureKbSchema()
  const limit = Math.min(100, Math.max(1, filter.limit ?? 30))

  const scopedPdbIds = filter.pdbIds?.map(x => x.trim().toUpperCase()).filter(Boolean)
  const methodNorm = filter.method?.trim().toLowerCase()
  const hostNorm = filter.hostOrganism?.trim().toLowerCase()
  const ligNorm = filter.ligand?.trim().toLowerCase()
  const ligTerms = ligNorm ? expandLigandAliases(ligNorm) : []

  // 将分辨率与常见实验方法过滤下推至 SQLite，避免先加载 500 条大 JSON 后再在 JS 丢弃
  const structureWhere: Record<string, unknown> = {}
  if (filter.maxResolution != null) {
    structureWhere.resolution = { lte: filter.maxResolution }
  }
  if (methodNorm === 'xray') {
    structureWhere.method = { contains: 'X-RAY' }
  } else if (methodNorm === 'nmr') {
    structureWhere.method = { contains: 'NMR' }
  }

  const links = await db.kbTargetStructure.findMany({
    where: {
      ...(filter.targetId ? { targetId: filter.targetId.toUpperCase() } : {}),
      ...(scopedPdbIds && scopedPdbIds.length > 0 ? { pdbId: { in: scopedPdbIds } } : {}),
      ...(filter.directOnly ? { isDirect: true } : {}),
      ...(Object.keys(structureWhere).length > 0 ? { structure: structureWhere } : {}),
    },
    include: {
      structure: {
        include: {
          ligands: { include: { ligand: true } },
        },
      },
    },
    take: 500,
  })

  const matched = links
    .map(l => {
      const s = l.structure
      const hosts = safeJson<string[]>(s.hostOrganismsJson, [])
      const mutations = safeJson<string[]>(s.mutationsJson, [])
      const ligands = s.ligands.map(sl => ({
        compId: sl.ligand.compId,
        name: sl.ligand.name,
        formula: sl.ligand.formula,
        smiles: sl.ligand.smiles,
        chains: safeJson<string[]>(sl.chainsJson, []),
      }))
      return {
        targetId: l.targetId,
        pdbId: s.pdbId,
        isDirect: l.isDirect,
        chainRanges: l.chainRanges,
        identity: l.identity,
        method: s.method,
        normalizedMethod: normalizeMethod(s.method),
        resolution: s.resolution,
        title: s.title,
        releaseDate: s.releaseDate,
        journal: s.journal,
        pubmedId: s.pubmedId,
        rWork: s.rWork,
        rFree: s.rFree,
        hostOrganisms: hosts,
        normalizedHosts: normalizeHostOrganisms(hosts),
        mutations,
        crystallization: safeJson<Record<string, unknown> | null>(s.crystallizationJson, null),
        emInfo: safeJson<Record<string, unknown> | null>(s.emInfoJson, null),
        assemblies: safeJson<Array<Record<string, unknown>>>(s.assembliesJson, []),
        ligands,
        citationAnchor: `[PDB:${s.pdbId}]`,
      }
    })
    .filter(item => {
      if (filter.maxResolution != null && (item.resolution == null || item.resolution > filter.maxResolution)) {
        return false
      }
      if (methodNorm) {
        const m = (item.method ?? '').toLowerCase()
        if (methodNorm === 'xray' && !m.includes('x-ray')) return false
        if (methodNorm === 'cryoem' && !(m.includes('electron') || m.includes('cryo'))) return false
        if (methodNorm === 'nmr' && !m.includes('nmr')) return false
        if (!['xray', 'cryoem', 'nmr'].includes(methodNorm) && !m.includes(methodNorm)) return false
      }
      if (hostNorm && !item.hostOrganisms.some(h => h.toLowerCase().includes(hostNorm)) && !item.normalizedHosts.some(h => h.toLowerCase().includes(hostNorm))) {
        return false
      }
      if (ligTerms.length > 0 && !item.ligands.some(l => matchesLigandTerms(l.compId, l.name, ligTerms))) {
        return false
      }
      if (filter.hasMutation === true && item.mutations.length === 0) return false
      if (filter.hasMutation === false && item.mutations.length > 0) return false
      return true
    })
    .sort((a, b) => {
      if (a.resolution == null && b.resolution == null) return a.pdbId.localeCompare(b.pdbId)
      if (a.resolution == null) return 1
      if (b.resolution == null) return -1
      return a.resolution - b.resolution
    })
    .slice(0, limit)

  return { totalMatched: matched.length, items: matched }
}

/** 按 UniProt ID / 基因名 / 蛋白名检索靶点完整档案 */
export async function getKbTargetProfile(query: string) {
  await ensureKbSchema()
  const q = query.trim()
  if (!q) return null
  const upper = q.toUpperCase()
  const target = await db.kbTarget.findFirst({
    where: {
      OR: [
        { id: upper },
        { uniprotId: upper },
        { entryName: { contains: q } },
        { proteinName: { contains: q } },
        { geneNamesJson: { contains: q } },
      ],
    },
    include: {
      _count: { select: { structures: true, literatures: true, notes: true, chunks: true } },
    },
  })
  if (!target) return null
  return {
    id: target.id,
    uniprotId: target.uniprotId,
    entryName: target.entryName,
    proteinName: target.proteinName,
    geneNames: safeJson<string[]>(target.geneNamesJson, []),
    organism: target.organism,
    sequenceLength: target.sequenceLength,
    functionText: target.functionText,
    subunitText: target.subunitText,
    tissueSpecificity: target.tissueSpecificity,
    subcellularLocations: safeJson<string[]>(target.subcellularJson, []),
    features: safeJson<Array<Record<string, unknown>>>(target.featuresJson, []),
    diseases: safeJson<Array<Record<string, unknown>>>(target.diseasesJson, []),
    catalytic: safeJson<Record<string, unknown> | null>(target.catalyticJson, null),
    ptmNotes: safeJson<string[]>(target.ptmNotesJson, []),
    isoforms: safeJson<Array<Record<string, unknown>>>(target.isoformsJson, []),
    crossRefs: safeJson<Record<string, string[]>>(target.crossRefsJson, {}),
    oligomer: safeJson<Record<string, unknown> | null>(target.oligomerJson, null),
    mwAugment: safeJson<Record<string, unknown> | null>(target.mwAugmentJson, null),
    counts: target._count,
    updatedAt: target.updatedAt.toISOString(),
  }
}

export interface KbSearchParams {
  query: string
  targetId?: string
  targetIds?: string[]
  /** 仅召回指定实体集合（用于单评估任务/合并报告级隔离） */
  entityIds?: string[]
  /** 限定 eval_table / report_chapter 来源必须属于这些 jobId */
  jobIds?: string[]
  sourceTypes?: string[]
  limit?: number
}

/** 混合检索（FTS5 BM25 + 可选向量余弦融合），返回带精确引用锚点的知识分块 */
export async function searchKbChunks(params: KbSearchParams) {
  const { fts5 } = await ensureKbSchema()
  const limit = Math.min(30, Math.max(1, params.limit ?? 8))
  const q = params.query.trim()
  if (!q) return { mode: 'empty', items: [] }

  const candidateScores = new Map<string, { ftsScore: number; vecScore: number }>()
  let mode = 'like'

  // 1) FTS5 BM25 召回
  if (fts5) {
    const ftsQuery = buildFtsQuery(q)
    if (ftsQuery) {
      try {
        const whereParts = [`"KbChunkFts" MATCH ?`]
        const sqlParams: unknown[] = [ftsQuery]
        const normalizedTargets = params.targetIds?.length
          ? params.targetIds.map(x => x.trim().toUpperCase()).filter(Boolean)
          : (params.targetId ? [params.targetId.trim().toUpperCase()] : [])
        if (normalizedTargets.length === 1) {
          whereParts.push(`"targetId" = ?`)
          sqlParams.push(normalizedTargets[0])
        } else if (normalizedTargets.length > 1) {
          whereParts.push(`"targetId" IN (${normalizedTargets.map(() => '?').join(',')})`)
          sqlParams.push(...normalizedTargets)
        }
        if (params.sourceTypes?.length) {
          whereParts.push(`"sourceType" IN (${params.sourceTypes.map(() => '?').join(',')})`)
          sqlParams.push(...params.sourceTypes)
        }
        const fetchLimit = (params.entityIds?.length || params.jobIds?.length) ? limit * 10 : limit * 4
        sqlParams.push(fetchLimit)
        const rows = await db.$queryRawUnsafe<Array<{ chunkId: string; rank: number }>>(
          `SELECT "chunkId", bm25("KbChunkFts") AS rank FROM "KbChunkFts" WHERE ${whereParts.join(' AND ')} ORDER BY rank LIMIT ?`,
          ...sqlParams,
        )
        mode = 'fts5'
        rows.forEach((r, idx) => {
          // RRF 归一化（rank 越小越相关）
          candidateScores.set(r.chunkId, { ftsScore: 1 / (10 + idx), vecScore: 0 })
        })
      } catch {
        /* FTS 语法异常时回落 LIKE */
      }
    }
  }

  const targetFilterWhere = params.targetIds?.length
    ? { targetId: { in: params.targetIds.map(x => x.trim().toUpperCase()).filter(Boolean) } }
    : (params.targetId ? { targetId: params.targetId.trim().toUpperCase() } : {})

  // 2) 若 FTS5 无命中或命中过少，回落多词元 Prisma LIKE 检索并按命中权重重排
  if (candidateScores.size < Math.min(3, limit)) {
    const { rawTokens, expandedTerms, allTokens } = extractSearchTokens(q)
    const likeTerms = allTokens.length > 0 ? allTokens.slice(0, 10) : [q]
    const fallbackRows = await db.kbChunk.findMany({
      where: {
        ...targetFilterWhere,
        ...(params.sourceTypes?.length ? { sourceType: { in: params.sourceTypes } } : {}),
        ...(params.entityIds?.length ? { entityId: { in: params.entityIds } } : {}),
        OR: likeTerms.flatMap(term => [{ title: { contains: term } }, { content: { contains: term } }]),
      },
      select: { id: true, title: true, content: true },
      take: (params.entityIds?.length || params.jobIds?.length) ? limit * 10 : limit * 6,
    })
    const rankedFallback = fallbackRows
      .map(r => ({
        id: r.id,
        hitScore: scoreChunkByTokens(r.title, r.content, rawTokens.length > 0 ? rawTokens : [q], expandedTerms),
      }))
      .sort((a, b) => b.hitScore - a.hitScore)
    rankedFallback.forEach((r, idx) => {
      const prev = candidateScores.get(r.id)
      const likeScore = 1 / (18 + idx) + Math.min(r.hitScore, 12) * 0.004
      if (!prev) {
        candidateScores.set(r.id, { ftsScore: likeScore, vecScore: 0 })
      } else if (likeScore > prev.ftsScore) {
        prev.ftsScore = likeScore
      }
    })
  }

  // 3) 可选向量召回融合（仅配置 Embedding 时按需懒加载 ingest 模块）
  let qEmbed: { model: string; vectors: number[][] } | null = null
  if (process.env.KB_EMBEDDING_BASE_URL?.trim() && process.env.KB_EMBEDDING_MODEL?.trim()) {
    const { computeEmbeddingsIfConfigured } = await import('./ingest')
    qEmbed = await computeEmbeddingsIfConfigured([q])
  }
  if (qEmbed?.vectors[0]) {
    const qVec = qEmbed.vectors[0]
    const embeddedRows = await db.kbChunk.findMany({
      where: {
        embeddingJson: { not: null },
        ...targetFilterWhere,
        ...(params.sourceTypes?.length ? { sourceType: { in: params.sourceTypes } } : {}),
        ...(params.entityIds?.length ? { entityId: { in: params.entityIds } } : {}),
      },
      select: { id: true, embeddingJson: true },
      orderBy: { updatedAt: 'desc' },
      take: 1200,
    })
    const scored = embeddedRows
      .map(r => ({ id: r.id, sim: cosineSim(qVec, safeJson<number[]>(r.embeddingJson, [])) }))
      .filter(x => x.sim > 0.2)
      .sort((a, b) => b.sim - a.sim)
      .slice(0, limit * 3)
    if (scored.length > 0) {
      mode = mode === 'fts5' ? 'hybrid-fts5-vector' : 'vector'
      scored.forEach((s, idx) => {
        const prev = candidateScores.get(s.id) ?? { ftsScore: 0, vecScore: 0 }
        prev.vecScore = 1 / (10 + idx) + s.sim * 0.1
        candidateScores.set(s.id, prev)
      })
    }
  }

  const needPostFilter = Boolean(params.entityIds?.length || params.jobIds?.length)
  const sortedIds = [...candidateScores.entries()]
    .sort((a, b) => (b[1].ftsScore + b[1].vecScore) - (a[1].ftsScore + a[1].vecScore))
    .slice(0, needPostFilter ? limit * 8 : limit)
    .map(([id]) => id)

  if (sortedIds.length === 0) return { mode, items: [] }

  const chunks = await db.kbChunk.findMany({
    where: { id: { in: sortedIds } },
  })
  const entitySet = params.entityIds?.length ? new Set(params.entityIds) : null
  const jobSet = params.jobIds?.length ? new Set(params.jobIds) : null
  const byId = new Map(
    chunks
      .filter(c => {
        if (jobSet && (c.sourceType === 'eval_table' || c.sourceType === 'report_chapter')) {
          return jobSet.has(c.entityId)
        }
        if (entitySet) {
          return entitySet.has(c.entityId) || (c.targetId != null && entitySet.has(c.targetId))
        }
        return true
      })
      .map(c => [c.id, c]),
  )
  const topIds = sortedIds.filter(id => byId.has(id)).slice(0, limit)
  const items = topIds
    .map(id => {
      const c = byId.get(id)
      if (!c) return null
      const sc = candidateScores.get(id)!
      return {
        id: c.id,
        targetId: c.targetId,
        entityType: c.entityType,
        entityId: c.entityId,
        sourceType: c.sourceType,
        section: c.section,
        citationAnchor: c.citationAnchor,
        title: c.title,
        content: c.content,
        metadata: safeJson<Record<string, unknown>>(c.metadataJson, {}),
        score: Math.round((sc.ftsScore + sc.vecScore) * 10000) / 10000,
      }
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)

  return { mode, items }
}

/** 获取知识库总览统计（单条 SQL 聚合 8 项计数 + Raw Data Lake 缓存统计） */
export async function getKbStats() {
  const { fts5 } = await ensureKbSchema()
  const [countRows, rawLake] = await Promise.all([
    db.$queryRawUnsafe<Array<{
      targets: number | bigint
      structures: number | bigint
      ligands: number | bigint
      literature: number | bigint
      methodsLiterature: number | bigint
      notes: number | bigint
      chunks: number | bigint
      embeddedChunks: number | bigint
    }>>(
      `SELECT
        (SELECT COUNT(*) FROM "KbTarget") AS targets,
        (SELECT COUNT(*) FROM "KbStructure") AS structures,
        (SELECT COUNT(*) FROM "KbLigand") AS ligands,
        (SELECT COUNT(*) FROM "KbLiterature") AS literature,
        (SELECT COUNT(*) FROM "KbLiterature" WHERE "pmcStatus" = 'ok') AS methodsLiterature,
        (SELECT COUNT(*) FROM "KbProjectNote") AS notes,
        (SELECT COUNT(*) FROM "KbChunk") AS chunks,
        (SELECT COUNT(*) FROM "KbChunk" WHERE "embeddingModel" IS NOT NULL) AS embeddedChunks`,
    ),
    getRawLakeStats(),
  ])
  const c = countRows[0]
  return {
    fts5Enabled: fts5,
    embeddingConfigured: Boolean(process.env.KB_EMBEDDING_BASE_URL && process.env.KB_EMBEDDING_MODEL),
    counts: {
      targets: Number(c?.targets ?? 0),
      structures: Number(c?.structures ?? 0),
      ligands: Number(c?.ligands ?? 0),
      literature: Number(c?.literature ?? 0),
      methodsLiterature: Number(c?.methodsLiterature ?? 0),
      notes: Number(c?.notes ?? 0),
      chunks: Number(c?.chunks ?? 0),
      embeddedChunks: Number(c?.embeddedChunks ?? 0),
    },
    rawLake,
  }
}

async function computeAggregateKbMetrics(opts: { targetId?: string; pdbIds?: string[]; directOnly?: boolean } = {}) {
  await ensureKbSchema()
  const tid = opts.targetId?.trim().toUpperCase() || undefined
  const scopedPdbIds = opts.pdbIds?.map(x => x.trim().toUpperCase()).filter(Boolean)

  // 仅查询聚合所需的 6 个窄列（跳过 crystallizationJson / emInfoJson / assembliesJson / title 等大字段）
  const whereClauses: string[] = []
  const sqlParams: unknown[] = []
  if (tid) {
    whereClauses.push(`ts."targetId" = ?`)
    sqlParams.push(tid)
  }
  if (scopedPdbIds && scopedPdbIds.length > 0) {
    whereClauses.push(`ts."pdbId" IN (${scopedPdbIds.map(() => '?').join(',')})`)
    sqlParams.push(...scopedPdbIds)
  }
  if (opts.directOnly) {
    whereClauses.push(`ts."isDirect" = 1`)
  }
  const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : ''

  const [structRows, ligandRows] = await Promise.all([
    db.$queryRawUnsafe<Array<{
      targetId: string
      pdbId: string
      method: string | null
      resolution: number | null
      hostOrganismsJson: string | null
      mutationsJson: string | null
    }>>(
      `SELECT ts."targetId", s."pdbId", s."method", s."resolution", s."hostOrganismsJson", s."mutationsJson"
       FROM "KbTargetStructure" ts
       INNER JOIN "KbStructure" s ON s."pdbId" = ts."pdbId"
       ${whereSql}`,
      ...sqlParams,
    ),
    db.$queryRawUnsafe<Array<{ pdbId: string; compId: string; name: string | null }>>(
      `SELECT sl."pdbId", l."compId", l."name"
       FROM "KbStructureLigand" sl
       INNER JOIN "KbLigand" l ON l."compId" = sl."compId"`,
    ),
  ])

  const ligandsByPdb = new Map<string, Array<{ compId: string; name: string | null }>>()
  for (const lr of ligandRows) {
    const arr = ligandsByPdb.get(lr.pdbId)
    if (arr) arr.push({ compId: lr.compId, name: lr.name })
    else ligandsByPdb.set(lr.pdbId, [{ compId: lr.compId, name: lr.name }])
  }

  // 按 pdbId 去重（同一 PDB 可能关联多个靶点）
  const targetSet = new Set<string>()
  const pdbMap = new Map<string, (typeof structRows)[number]>()
  for (const r of structRows) {
    targetSet.add(r.targetId)
    if (!pdbMap.has(r.pdbId)) pdbMap.set(r.pdbId, r)
  }

  const byMethodMap = new Map<string, {
    count: number
    resolutions: number[]
    withLigand: number
    withMutation: number
  }>()
  const byHostMap = new Map<string, {
    count: number
    methods: Record<string, number>
    resolutions: number[]
    samplePdbs: string[]
  }>()
  const resBuckets: Record<string, number> = {
    '≤1.5Å': 0,
    '1.5-2.0Å': 0,
    '2.0-2.5Å': 0,
    '2.5-3.0Å': 0,
    '3.0-4.0Å': 0,
    '>4.0Å': 0,
    'N/A': 0,
  }
  const ligandCounts = new Map<string, { compId: string; name: string | null; count: number }>()

  for (const s of pdbMap.values()) {
    const m = normalizeMethod(s.method)
    const hosts = normalizeHostOrganisms(safeJson<string[]>(s.hostOrganismsJson, []))
    const mutations = safeJson<string[]>(s.mutationsJson, [])
    const sLigands = ligandsByPdb.get(s.pdbId) ?? []
    const hasLig = sLigands.length > 0
    const hasMut = mutations.length > 0

    const mEntry = byMethodMap.get(m) ?? { count: 0, resolutions: [], withLigand: 0, withMutation: 0 }
    mEntry.count++
    if (s.resolution != null) mEntry.resolutions.push(s.resolution)
    if (hasLig) mEntry.withLigand++
    if (hasMut) mEntry.withMutation++
    byMethodMap.set(m, mEntry)

    const hostList = hosts.length > 0 ? hosts : ['Unspecified']
    for (const h of hostList) {
      const hEntry = byHostMap.get(h) ?? { count: 0, methods: {}, resolutions: [], samplePdbs: [] }
      hEntry.count++
      hEntry.methods[m] = (hEntry.methods[m] ?? 0) + 1
      if (s.resolution != null) hEntry.resolutions.push(s.resolution)
      if (hEntry.samplePdbs.length < 5) hEntry.samplePdbs.push(s.pdbId)
      byHostMap.set(h, hEntry)
    }

    if (s.resolution == null) resBuckets['N/A']++
    else if (s.resolution <= 1.5) resBuckets['≤1.5Å']++
    else if (s.resolution <= 2.0) resBuckets['1.5-2.0Å']++
    else if (s.resolution <= 2.5) resBuckets['2.0-2.5Å']++
    else if (s.resolution <= 3.0) resBuckets['2.5-3.0Å']++
    else if (s.resolution <= 4.0) resBuckets['3.0-4.0Å']++
    else resBuckets['>4.0Å']++

    for (const sl of sLigands) {
      const prev = ligandCounts.get(sl.compId) ?? { compId: sl.compId, name: sl.name, count: 0 }
      prev.count++
      ligandCounts.set(sl.compId, prev)
    }
  }

  return {
    scope: tid ?? 'ALL',
    directOnly: Boolean(opts.directOnly),
    totalTargets: targetSet.size,
    totalStructures: pdbMap.size,
    byMethod: [...byMethodMap.entries()]
      .map(([method, v]) => ({
        method,
        count: v.count,
        minResolution: v.resolutions.length ? Math.min(...v.resolutions) : null,
        medianResolution: medianOf(v.resolutions),
        withLigandCount: v.withLigand,
        withMutationCount: v.withMutation,
      }))
      .sort((a, b) => b.count - a.count),
    byHost: [...byHostMap.entries()]
      .map(([host, v]) => ({
        host,
        count: v.count,
        methods: v.methods,
        minResolution: v.resolutions.length ? Math.min(...v.resolutions) : null,
        medianResolution: medianOf(v.resolutions),
        samplePdbs: v.samplePdbs,
      }))
      .sort((a, b) => b.count - a.count),
    resolutionBuckets: resBuckets,
    topLigands: [...ligandCounts.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, 15),
  }
}

/** 跨靶点或单靶点结构化聚合统计（全库无参视图带 20s 内存缓存，避免筛选高频重复聚合） */
export async function aggregateKbMetrics(opts: { targetId?: string; pdbIds?: string[]; directOnly?: boolean; forceFresh?: boolean } = {}) {
  const isGlobal = !opts.targetId && (!opts.pdbIds || opts.pdbIds.length === 0) && !opts.directOnly
  if (isGlobal && !opts.forceFresh) {
    const cached = globalForKbQuery.__kbGlobalAggCache
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value
    }
  }
  const result = await computeAggregateKbMetrics(opts)
  if (isGlobal) {
    globalForKbQuery.__kbGlobalAggCache = { value: result, expiresAt: Date.now() + 20_000 }
  }
  return result
}

/** 多靶点并排结构化对比矩阵（传入 2–10 个 UniProt ID/基因名/蛋白名；为空时默认对比库内结构数最多的前 8 个靶点） */
export async function compareKbTargets(queries: string[] = []) {
  await ensureKbSchema()
  const cleaned = queries.map(q => q.trim()).filter(Boolean).slice(0, 10)
  const targetIds: string[] = []

  if (cleaned.length > 0) {
    for (const q of cleaned) {
      const upper = q.toUpperCase()
      const hit = await db.kbTarget.findFirst({
        where: {
          OR: [
            { id: upper },
            { uniprotId: upper },
            { geneNamesJson: { contains: q } },
            { proteinName: { contains: q } },
          ],
        },
        select: { id: true },
      })
      if (hit && !targetIds.includes(hit.id)) targetIds.push(hit.id)
    }
  } else {
    const topTargets = await db.kbTarget.findMany({
      orderBy: { updatedAt: 'desc' },
      take: 8,
      select: { id: true },
    })
    targetIds.push(...topTargets.map(t => t.id))
  }

  if (targetIds.length === 0) return { targets: [] }

  const rows = await db.kbTarget.findMany({
    where: { id: { in: targetIds } },
    include: {
      structures: {
        include: {
          structure: {
            include: {
              ligands: { include: { ligand: { select: { compId: true, name: true } } } },
            },
          },
        },
      },
      literatures: {
        include: {
          literature: { select: { pmid: true, pmcStatus: true } },
        },
      },
    },
  })

  const byId = new Map(rows.map(r => [r.id, r]))
  const targets = targetIds
    .map(id => byId.get(id))
    .filter((r): r is NonNullable<typeof r> => Boolean(r))
    .map(t => {
      const direct = t.structures.filter(s => s.isDirect)
      const homolog = t.structures.filter(s => !s.isDirect)
      const methods: Record<string, number> = {}
      const hosts: Record<string, number> = {}
      const resolutions: number[] = []
      let mutatedCount = 0
      let ligandedCount = 0
      const ligMap = new Map<string, number>()

      for (const link of direct) {
        const s = link.structure
        const m = normalizeMethod(s.method)
        methods[m] = (methods[m] ?? 0) + 1
        if (s.resolution != null) resolutions.push(s.resolution)
        for (const h of normalizeHostOrganisms(safeJson<string[]>(s.hostOrganismsJson, []))) {
          hosts[h] = (hosts[h] ?? 0) + 1
        }
        if (safeJson<string[]>(s.mutationsJson, []).length > 0) mutatedCount++
        if (s.ligands.length > 0) {
          ligandedCount++
          for (const sl of s.ligands) {
            ligMap.set(sl.ligand.compId, (ligMap.get(sl.ligand.compId) ?? 0) + 1)
          }
        }
      }

      const features = safeJson<Array<{ type?: string }>>(t.featuresJson, [])
      const featureCounts: Record<string, number> = {}
      for (const f of features) {
        if (f.type && ['Transmembrane', 'Glycosylation', 'Domain', 'Mutagenesis', 'Disulfide bond'].includes(f.type)) {
          featureCounts[f.type] = (featureCounts[f.type] ?? 0) + 1
        }
      }

      return {
        targetId: t.id,
        uniprotId: t.uniprotId,
        citationAnchor: t.uniprotId ? `[UniProt:${t.uniprotId}]` : `[Target:${t.id}]`,
        proteinName: t.proteinName,
        geneNames: safeJson<string[]>(t.geneNamesJson, []),
        organism: t.organism,
        sequenceLength: t.sequenceLength,
        directPdbCount: direct.length,
        homologPdbCount: homolog.length,
        methodsBreakdown: methods,
        bestResolution: resolutions.length ? Math.min(...resolutions) : null,
        medianResolution: medianOf(resolutions),
        normalizedHosts: hosts,
        mutatedStructureCount: mutatedCount,
        ligandedStructureCount: ligandedCount,
        topLigands: [...ligMap.entries()]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 6)
          .map(([compId, count]) => ({ compId, count })),
        literatureCount: t.literatures.length,
        pmcMethodsCount: t.literatures.filter(l => l.literature.pmcStatus === 'ok').length,
        keyFeatureCounts: featureCounts,
      }
    })

  return { targets }
}
