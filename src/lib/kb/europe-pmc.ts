/**
 * Europe PMC 开源全文 Methods 补全 + 预印本（bioRxiv）检索模块（Phase 4A）。
 *
 * 与现有 NCBI PMC OA（pmc.ts）互补：
 * 1. 对库内 NCBI PMC 返回 not_oa/error 但带有 pmcid 的文献，尝试从 Europe PMC
 *    `/{pmcid}/fullTextXML` 补抓开源全文 Methods；
 * 2. 对目标靶点检索 Europe PMC 最新开放获取论文与 bioRxiv 预印本（聚焦结构解析/表达纯化/冷冻电镜），
 *    原始响应归档至 db/kb/raw/europe_pmc/{id}.json.gz，切片写入 KbChunk（sourceType = 'europe_pmc_methods'）。
 */
import { db } from '@/lib/db'
import { ensureKbSchema } from './schema-init'
import { saveRawSnapshot } from './raw-lake'
import { extractMethodsFromJatsXml } from './pmc'
import { fetchJsonSafe, fetchTextSafe, safeJson, upsertSingleKbChunk } from './chunk-utils'

export interface EuropePmcEnrichSummary {
  attempted: number
  recoveredMethods: number
  preprintsAdded: number
  chunksUpserted: number
  errors: number
}

interface EpmcSearchResult {
  resultList?: {
    result?: Array<{
      id?: string
      source?: string
      pmid?: string
      pmcid?: string
      doi?: string
      title?: string
      journalTitle?: string
      pubYear?: string
      abstractText?: string
      isOpenAccess?: string
    }>
  }
}

export async function enrichEuropePmcForKb(opts: {
  targetId?: string
  maxItems?: number
} = {}): Promise<EuropePmcEnrichSummary> {
  await ensureKbSchema()
  const maxItems = Math.min(16, Math.max(1, opts.maxItems ?? 8))
  const tid = opts.targetId?.trim().toUpperCase() || undefined

  let attempted = 0
  let recoveredMethods = 0
  let preprintsAdded = 0
  let chunksUpserted = 0
  let errors = 0

  // 1) 补抓 NCBI PMC 未能获取到 Methods 的文献（优先有 pmcid 且 pmcStatus !== 'ok'）
  const litLinks = await db.kbTargetLiterature.findMany({
    where: {
      ...(tid ? { targetId: tid } : {}),
      literature: {
        pmcid: { not: null },
        OR: [{ pmcStatus: null }, { pmcStatus: { not: 'ok' } }],
      },
    },
    include: { literature: true },
    take: Math.ceil(maxItems / 2),
  })

  for (const link of litLinks) {
    const lit = link.literature
    const pmcid = lit.pmcid?.trim().toUpperCase()
    if (!pmcid || !pmcid.startsWith('PMC')) continue
    const chunkId = `${link.targetId}:europe_pmc_methods:${pmcid}:methods`
    const existing = await db.kbChunk.findUnique({ where: { id: chunkId }, select: { id: true } })
    if (existing) continue

    attempted++
    const xml = await fetchTextSafe(
      `https://www.ebi.ac.uk/europepmc/webservices/rest/${encodeURIComponent(pmcid)}/fullTextXML`,
      { timeoutMs: 14_000 },
    )
    if (!xml) {
      errors++
      continue
    }
    const parsed = extractMethodsFromJatsXml(xml)
    if (parsed.isRestricted || parsed.sections.length === 0) continue
    const sections = parsed.sections

    const methodsFull = sections.map(s => `## ${s.heading}\n${s.text}`).join('\n\n')
    await saveRawSnapshot('europe_pmc', pmcid, { pmcid, pmid: lit.pmid, title: lit.title, sections })
    await db.kbLiterature.update({
      where: { pmid: lit.pmid },
      data: {
        methodsFull: methodsFull.slice(0, 60_000),
        methodsSectionsJson: JSON.stringify(sections),
        pmcFetchedAt: new Date(),
        pmcStatus: 'ok',
      },
    }).catch(() => undefined)

    const upserted = await upsertSingleKbChunk({
      id: chunkId,
      targetId: link.targetId,
      entityType: 'literature',
      entityId: pmcid,
      sourceType: 'europe_pmc_methods',
      section: 'methods',
      citationAnchor: `[EuropePMC:${pmcid}]`,
      title: `${lit.title.slice(0, 80)} — Europe PMC 全文 Methods`,
      content: methodsFull.slice(0, 6000),
      metadata: { pmcid, pmid: lit.pmid, year: lit.year, journal: lit.journal },
    })
    if (upserted) {
      chunksUpserted++
      recoveredMethods++
    }
  }

  // 2) 检索目标靶点近年的 Europe PMC OA 结构生物学文献与 bioRxiv 预印本
  const targets = await db.kbTarget.findMany({
    where: {
      ...(tid ? { id: tid } : {}),
    },
    select: { id: true, uniprotId: true, proteinName: true, geneNamesJson: true },
    orderBy: { updatedAt: 'desc' },
    take: Math.max(2, Math.floor(maxItems / 2)),
  })

  for (const t of targets) {
    const chunkId = `${t.id}:europe_pmc_methods:${t.id}:preprints`
    const existing = await db.kbChunk.findUnique({ where: { id: chunkId }, select: { id: true } })
    if (existing) continue

    const genes = safeJson<string[]>(t.geneNamesJson, [])
    const term = genes[0] || t.proteinName.split(/[\s(]/)[0]
    if (!term || term.length < 2) continue

    attempted++
    const q = `("${term}") AND ("cryo-EM" OR "crystal structure" OR "purification" OR "expression") AND (SRC:PPR OR OPEN_ACCESS:Y)`
    const url = `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${encodeURIComponent(q)}&format=json&resultType=core&pageSize=8&sort=P_PDATE_D%20desc`
    const data = await fetchJsonSafe<EpmcSearchResult>(url, { timeoutMs: 12_000 })
    const results = data?.resultList?.result ?? []
    if (results.length === 0) continue

    await saveRawSnapshot('europe_pmc', `${t.id}_search`, results)

    const lines: string[] = [
      `靶点 ${t.proteinName} (${t.uniprotId || t.id}) Europe PMC 最新开放获取论文与 bioRxiv 预印本（按发表时间倒序）：`,
    ]
    for (const r of results.slice(0, 6)) {
      const tag = r.source === 'PPR' ? '预印本' : (r.pmcid || r.pmid || r.id || 'OA')
      const abs = (r.abstractText ?? '').replace(/<[^>]+>/g, '').trim().slice(0, 320)
      lines.push(`- [${tag}] ${r.title || 'Untitled'}（${r.journalTitle || r.source || ''} ${r.pubYear || ''}）${abs ? `\n  摘要要点：${abs}` : ''}`)
    }

    const upserted = await upsertSingleKbChunk({
      id: chunkId,
      targetId: t.id,
      entityType: 'literature',
      entityId: t.uniprotId || t.id,
      sourceType: 'europe_pmc_methods',
      section: 'preprints',
      citationAnchor: `[EuropePMC:${t.uniprotId || t.id}]`,
      title: `${t.proteinName} Europe PMC 开放获取与最新预印本动态`,
      content: lines.join('\n'),
      metadata: {
        targetId: t.id,
        resultCount: results.length,
        preprintCount: results.filter(r => r.source === 'PPR').length,
      },
    })
    if (upserted) {
      chunksUpserted++
      preprintsAdded++
    }
  }

  return { attempted, recoveredMethods, preprintsAdded, chunksUpserted, errors }
}
