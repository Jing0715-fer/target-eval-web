/**
 * PMC 开源全文 Methods 章节定向抓取与知识库切块入库。
 *
 * 工作流：
 * 1. PMCID 补全：若文献仅有 PMID（缺少 PMCID），通过 NCBI PMC ID Converter API 批量反查 PMCID；
 * 2. 双源获取 JATS 全文 XML：优先 Europe PMC FullTextXML（速率宽松），失败回退 NCBI E-utilities PMC efetch；
 * 3. 结构化解析 Methods：基于标签栈准确提取嵌套 <sec> 中的 Materials & Methods / Experimental Procedures /
 *    Protein expression & purification / Crystallization / Cryo-EM 等子章节，保留缓冲液、去垢剂、温度、载体等细节；
 * 4. 原始归档 + 切块入库：归档至 Raw Data Lake（db/kb/raw/pmc_fulltext/{pmcid}.json.gz），回写 KbLiterature，
 *    并生成 sourceType="pmc_methods" 的语义切块同步写入 KbChunk + KbChunkFts（及可选 Embedding）。
 */
import { createHash } from 'node:crypto'
import { db } from '@/lib/db'
import { ensureKbSchema } from './schema-init'
import { saveRawSnapshot } from './raw-lake'
import { computeEmbeddingsIfConfigured } from './ingest'

export interface PmcMethodSection {
  heading: string
  text: string
}

export interface PmcFetchOutcome {
  pmid: string
  pmcid: string | null
  status: 'ok' | 'no_methods' | 'not_oa' | 'error'
  sectionsCount: number
  chunksUpserted: number
  source?: 'europepmc' | 'ncbi_pmc'
}

export interface PmcEnrichResult {
  attempted: number
  enriched: number
  notOa: number
  noMethods: number
  errors: number
  chunksUpserted: number
  details: PmcFetchOutcome[]
}

const USER_AGENT = 'target-eval-web/1.0 (structural-biology-kb)'

function sha32(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 32)
}

function decodeXmlEntities(str: string): string {
  if (!str) return ''
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16)
      return Number.isFinite(code) ? String.fromCodePoint(code) : ''
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : ''
    })
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&times;/g, '×')
    .replace(/&plusmn;/g, '±')
    .replace(/&deg;/g, '°')
    .replace(/&mu;/g, 'μ')
    .replace(/&micro;/g, 'μ')
    .replace(/&alpha;/g, 'α')
    .replace(/&beta;/g, 'β')
    .replace(/&gamma;/g, 'γ')
    .replace(/&Aring;/g, 'Å')
}

function normalizePmcid(raw: string | null | undefined): string | null {
  if (!raw) return null
  const m = raw.trim().toUpperCase().match(/PMC\d+/)
  return m ? m[0] : null
}

function stripTagsToText(xml: string): string {
  if (!xml) return ''
  const cleaned = xml
    // 移除参考文献编号、图表标签内部的无关样式，保留正文文本
    .replace(/<fig[\s\S]*?<\/fig>/gi, ' ')
    .replace(/<table-wrap[\s\S]*?<\/table-wrap>/gi, ' ')
    .replace(/<graphic[^>]*\/?>/gi, ' ')
    .replace(/<\/(?:p|title|li|tr|div)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
  return decodeXmlEntities(cleaned)
    .replace(/[ \t\r]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

interface SecNode {
  attrs: string
  title: string
  innerXml: string
  children: SecNode[]
}

/**
 * 基于标签栈解析 JATS XML 中的嵌套 <sec> 树，避免正则在嵌套子章节时提前截断。
 */
function parseSecTree(xml: string): SecNode[] {
  const roots: SecNode[] = []
  const stack: Array<{ attrs: string; contentStart: number; children: SecNode[] }> = []
  const tagRe = /<(\/?)sec\b([^>]*)>/gi
  let m: RegExpExecArray | null

  while ((m = tagRe.exec(xml))) {
    const isClose = m[1] === '/'
    if (!isClose) {
      stack.push({
        attrs: m[2] ?? '',
        contentStart: m.index + m[0].length,
        children: [],
      })
    } else if (stack.length > 0) {
      const top = stack.pop()!
      const innerXml = xml.slice(top.contentStart, m.index)
      // 提取直属 <title>（出现在第一个子 <sec> 之前）
      const beforeChild = innerXml.split(/<sec\b/i)[0] ?? ''
      const titleMatch = beforeChild.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
      const title = titleMatch ? stripTagsToText(titleMatch[1]).replace(/\s+/g, ' ').trim() : ''
      const node: SecNode = {
        attrs: top.attrs,
        title,
        innerXml,
        children: top.children,
      }
      if (stack.length > 0) {
        stack[stack.length - 1].children.push(node)
      } else {
        roots.push(node)
      }
    }
  }
  return roots
}

const METHODS_ATTR_RE = /sec-type\s*=\s*["'][^"']*(?:method|material|experiment|protocol|star)[^"']*["']/i
const METHODS_TITLE_RE = /^(?:\d+[\.\)]\s*)?(?:materials?\s*(?:and|&)\s*methods?|methods?|experimental\s+(?:procedures?|section|methods?|details?)|star[\s★*]*methods?|online\s+methods?|extended\s+methods?|protein\s+(?:expression|production|purification)|cloning|crystallization|cryo-?em|electron\s+microscopy|structure\s+determination|x-?ray\s+(?:crystallography|data\s+collection)|nmr\s+spectroscopy)/i
const SKIP_SUBSECTION_RE = /^(?:reporting\s+summary|data\s+availability|code\s+availability|acknowledg|author\s+contributions?|competing\s+interests?|funding|ethics|quantification\s+and\s+statistical\s+analysis)$/i

/** 提取某个 <sec> 中除去子 <sec> 和 <title> 后的直属段落文本 */
function extractOwnText(node: SecNode): string {
  // 去掉所有嵌套子 <sec>（按栈剥离），只保留当前层级段落
  let out = ''
  let depth = 0
  let cursor = 0
  const tagRe = /<(\/?)sec\b[^>]*>/gi
  let m: RegExpExecArray | null
  while ((m = tagRe.exec(node.innerXml))) {
    if (depth === 0) out += node.innerXml.slice(cursor, m.index)
    if (m[1] === '/') {
      depth = Math.max(0, depth - 1)
    } else {
      depth++
    }
    cursor = m.index + m[0].length
  }
  if (depth === 0) out += node.innerXml.slice(cursor)
  // 去掉开头的 <title>...</title>
  out = out.replace(/<title[^>]*>[\s\S]*?<\/title>/i, '')
  return stripTagsToText(out)
}

/** 从 JATS XML 中提取 Methods 及实验子章节 */
export function extractMethodsFromJatsXml(xml: string): {
  isRestricted: boolean
  sections: PmcMethodSection[]
} {
  if (!xml || xml.length < 200) {
    return { isRestricted: true, sections: [] }
  }
  if (/does not allow downloading of the full text in XML form|not available in open access/i.test(xml)) {
    return { isRestricted: true, sections: [] }
  }
  const bodyMatch = xml.match(/<body[^>]*>([\s\S]*?)<\/body>/i)
  const backMatch = xml.match(/<back[^>]*>([\s\S]*?)<\/back>/i)
  const searchArea = [bodyMatch?.[1] ?? '', backMatch?.[1] ?? ''].join('\n')
  if (!bodyMatch && !METHODS_ATTR_RE.test(searchArea)) {
    return { isRestricted: true, sections: [] }
  }

  const tree = parseSecTree(searchArea)
  const sections: PmcMethodSection[] = []

  const collectLeafSections = (node: SecNode, parentPath: string[]) => {
    const title = node.title || 'Methods'
    if (SKIP_SUBSECTION_RE.test(title)) return
    const currentPath = title && !parentPath.includes(title) ? [...parentPath, title] : parentPath
    const ownText = extractOwnText(node)
    if (ownText.length >= 60) {
      sections.push({
        heading: currentPath.join(' › ') || 'Methods',
        text: ownText,
      })
    }
    for (const child of node.children) {
      collectLeafSections(child, currentPath)
    }
  }

  const walkFindMethods = (nodes: SecNode[]) => {
    for (const n of nodes) {
      const isMethods = METHODS_ATTR_RE.test(n.attrs) || METHODS_TITLE_RE.test(n.title)
      if (isMethods) {
        collectLeafSections(n, [])
      } else if (n.children.length > 0) {
        walkFindMethods(n.children)
      }
    }
  }

  walkFindMethods(tree)
  return { isRestricted: false, sections }
}

/** 批量通过 NCBI PMC ID Converter API 将 PMID 反查为 PMCID */
export async function resolvePmcidsFromPmids(pmids: string[]): Promise<Map<string, string>> {
  const result = new Map<string, string>()
  const unique = [...new Set(pmids.map(p => p.trim()).filter(p => /^\d+$/.test(p)))]
  for (let i = 0; i < unique.length; i += 100) {
    const batch = unique.slice(i, i + 100)
    try {
      const url = new URL('https://www.ncbi.nlm.nih.gov/pmc/utils/idconv/v1.0/')
      url.searchParams.set('ids', batch.join(','))
      url.searchParams.set('format', 'json')
      url.searchParams.set('tool', 'target-eval-web')
      const res = await fetch(url.toString(), {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(15_000),
      })
      if (!res.ok) continue
      const data = await res.json() as {
        records?: Array<{ pmid?: string | number; pmcid?: string }>
      }
      for (const rec of data.records ?? []) {
        const pmid = rec.pmid != null ? String(rec.pmid).trim() : ''
        const pmcid = normalizePmcid(rec.pmcid)
        if (pmid && pmcid) result.set(pmid, pmcid)
      }
    } catch {
      /* 单批失败忽略 */
    }
    if (i + 100 < unique.length) await new Promise(r => setTimeout(r, 250))
  }
  return result
}

/** 双源抓取单篇 PMC 全文 JATS XML：优先 Europe PMC，失败回退 NCBI PMC */
export async function fetchPmcFullTextXml(pmcid: string): Promise<{
  xml: string | null
  source?: 'europepmc' | 'ncbi_pmc'
  notFound?: boolean
}> {
  const id = normalizePmcid(pmcid)
  if (!id) return { xml: null, notFound: true }

  // 1) Europe PMC FullTextXML
  try {
    const epmcUrl = `https://www.ebi.ac.uk/europepmc/webservices/rest/${encodeURIComponent(id)}/fullTextXML`
    const res = await fetch(epmcUrl, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/xml,text/xml' },
      signal: AbortSignal.timeout(18_000),
    })
    if (res.ok) {
      const xml = await res.text()
      if (xml.includes('<body') || xml.includes('<sec')) {
        return { xml, source: 'europepmc' }
      }
    }
  } catch {
    /* 回退到 NCBI PMC */
  }

  // 2) NCBI E-utilities PMC efetch
  try {
    const ncbiUrl = new URL('https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi')
    ncbiUrl.searchParams.set('db', 'pmc')
    ncbiUrl.searchParams.set('id', id)
    ncbiUrl.searchParams.set('retmode', 'xml')
    const res = await fetch(ncbiUrl.toString(), {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(18_000),
    })
    if (res.ok) {
      const xml = await res.text()
      return { xml, source: 'ncbi_pmc' }
    }
    if (res.status === 404) return { xml: null, notFound: true }
  } catch {
    /* 抓取失败 */
  }

  return { xml: null }
}

/** 将长 Methods 章节按段落边界拆分为检索友好切块（单块 ~2200 字符） */
function splitMethodSectionsIntoChunks(
  sections: PmcMethodSection[],
  maxChunkChars = 2200,
  maxTotalChunks = 12,
): Array<{ heading: string; text: string }> {
  const out: Array<{ heading: string; text: string }> = []
  for (const sec of sections) {
    if (out.length >= maxTotalChunks) break
    const text = sec.text.trim()
    if (text.length < 60) continue
    if (text.length <= maxChunkChars) {
      out.push({ heading: sec.heading, text })
      continue
    }
    const paras = text.split(/\n+/)
    let buf = ''
    let partIdx = 1
    for (const para of paras) {
      if (buf && buf.length + para.length + 1 > maxChunkChars) {
        out.push({ heading: `${sec.heading} (${partIdx})`, text: buf.trim() })
        partIdx++
        buf = para
        if (out.length >= maxTotalChunks) break
      } else {
        buf = buf ? `${buf}\n${para}` : para
      }
    }
    if (buf.trim().length >= 60 && out.length < maxTotalChunks) {
      out.push({
        heading: partIdx > 1 ? `${sec.heading} (${partIdx})` : sec.heading,
        text: buf.trim().slice(0, maxChunkChars + 400),
      })
    }
  }
  return out
}

interface MethodsChunkDraft {
  id: string
  targetId: string | null
  entityType: 'literature'
  entityId: string
  sourceType: 'pmc_methods'
  section: string
  citationAnchor: string
  title: string
  content: string
  metadata: Record<string, unknown>
}

async function upsertMethodsChunks(drafts: MethodsChunkDraft[], fts5: boolean): Promise<number> {
  if (drafts.length === 0) return 0
  const shas = drafts.map(d => sha32(`${d.title}\n${d.content}`))
  const existing = await db.kbChunk.findMany({
    where: { id: { in: drafts.map(d => d.id) } },
    select: { id: true, contentSha: true, embeddingJson: true },
  })
  const existingMap = new Map(existing.map(e => [e.id, e]))

  const needEmbedIdx: number[] = []
  for (let i = 0; i < drafts.length; i++) {
    const prev = existingMap.get(drafts[i].id)
    if (!prev || prev.contentSha !== shas[i] || !prev.embeddingJson) {
      needEmbedIdx.push(i)
    }
  }
  const embedRes = needEmbedIdx.length > 0
    ? await computeEmbeddingsIfConfigured(needEmbedIdx.map(i => `${drafts[i].title}\n${drafts[i].content}`))
    : null
  const embedByIdx = new Map<number, number[]>()
  if (embedRes) {
    needEmbedIdx.forEach((idx, k) => embedByIdx.set(idx, embedRes.vectors[k]))
  }

  let count = 0
  for (let i = 0; i < drafts.length; i++) {
    const d = drafts[i]
    const sha = shas[i]
    const vec = embedByIdx.get(i)
    await db.kbChunk.upsert({
      where: { id: d.id },
      create: {
        id: d.id,
        targetId: d.targetId,
        entityType: d.entityType,
        entityId: d.entityId,
        sourceType: d.sourceType,
        section: d.section,
        citationAnchor: d.citationAnchor,
        title: d.title,
        content: d.content,
        metadataJson: JSON.stringify(d.metadata),
        embeddingJson: vec ? JSON.stringify(vec) : null,
        embeddingModel: vec && embedRes ? embedRes.model : null,
        contentSha: sha,
      },
      update: {
        title: d.title,
        content: d.content,
        metadataJson: JSON.stringify(d.metadata),
        contentSha: sha,
        ...(vec && embedRes ? { embeddingJson: JSON.stringify(vec), embeddingModel: embedRes.model } : {}),
      },
    })
    if (fts5) {
      await db.$executeRawUnsafe(`DELETE FROM "KbChunkFts" WHERE "chunkId" = ?`, d.id).catch(() => undefined)
      await db.$executeRawUnsafe(
        `INSERT INTO "KbChunkFts" ("chunkId", "targetId", "sourceType", "citationAnchor", "title", "content") VALUES (?, ?, ?, ?, ?, ?)`,
        d.id,
        d.targetId,
        d.sourceType,
        d.citationAnchor,
        d.title,
        d.content,
      ).catch(() => undefined)
    }
    count++
  }
  return count
}

/**
 * 为知识库中的文献批量抓取 PMC 开源全文 Methods 并生成 `pmc_methods` 切块。
 * - 默认跳过已抓取过（`pmcFetchedAt != null`）的文献，除非 `force: true`；
 * - 支持按 `targetId` 或指定 `pmids` 精准补抓。
 */
export async function enrichPmcMethodsForKb(opts: {
  targetId?: string
  pmids?: string[]
  maxPapers?: number
  force?: boolean
} = {}): Promise<PmcEnrichResult> {
  const { fts5 } = await ensureKbSchema()
  const maxPapers = Math.min(40, Math.max(1, opts.maxPapers ?? 10))
  const targetIdNorm = opts.targetId?.trim().toUpperCase() || undefined

  let pmidFilter: string[] | undefined = opts.pmids?.map(p => p.trim()).filter(Boolean)
  if (!pmidFilter && targetIdNorm) {
    const links = await db.kbTargetLiterature.findMany({
      where: { targetId: targetIdNorm },
      select: { pmid: true },
      orderBy: { fromPdb: 'desc' },
    })
    pmidFilter = links.map(l => l.pmid)
    if (pmidFilter.length === 0) {
      return { attempted: 0, enriched: 0, notOa: 0, noMethods: 0, errors: 0, chunksUpserted: 0, details: [] }
    }
  }

  const candidates = await db.kbLiterature.findMany({
    where: {
      ...(pmidFilter ? { pmid: { in: pmidFilter } } : {}),
      ...(opts.force ? {} : { pmcFetchedAt: null }),
    },
    include: {
      targets: { select: { targetId: true, linkedPdbsJson: true } },
    },
    orderBy: [{ pmcid: 'desc' }, { updatedAt: 'desc' }],
    take: maxPapers,
  })

  if (candidates.length === 0) {
    return { attempted: 0, enriched: 0, notOa: 0, noMethods: 0, errors: 0, chunksUpserted: 0, details: [] }
  }

  // 1) 为缺少 PMCID 的文献批量反查 PMCID
  const missingPmcid = candidates.filter(c => !normalizePmcid(c.pmcid)).map(c => c.pmid)
  const resolvedMap = missingPmcid.length > 0
    ? await resolvePmcidsFromPmids(missingPmcid)
    : new Map<string, string>()

  const details: PmcFetchOutcome[] = []
  let enriched = 0
  let notOa = 0
  let noMethods = 0
  let errors = 0
  let totalChunks = 0

  for (const lit of candidates) {
    const pmcid = normalizePmcid(lit.pmcid) ?? resolvedMap.get(lit.pmid) ?? null
    if (!pmcid) {
      await db.kbLiterature.update({
        where: { pmid: lit.pmid },
        data: { pmcFetchedAt: new Date(), pmcStatus: 'not_oa' },
      }).catch(() => undefined)
      notOa++
      details.push({ pmid: lit.pmid, pmcid: null, status: 'not_oa', sectionsCount: 0, chunksUpserted: 0 })
      continue
    }

    // 先保存反查到的 PMCID
    if (pmcid !== lit.pmcid) {
      await db.kbLiterature.update({
        where: { pmid: lit.pmid },
        data: { pmcid },
      }).catch(() => undefined)
    }

    const fetched = await fetchPmcFullTextXml(pmcid)
    if (!fetched.xml) {
      const status = fetched.notFound ? 'not_oa' : 'error'
      await db.kbLiterature.update({
        where: { pmid: lit.pmid },
        data: { pmcFetchedAt: new Date(), pmcStatus: status },
      }).catch(() => undefined)
      if (status === 'not_oa') notOa++
      else errors++
      details.push({ pmid: lit.pmid, pmcid, status, sectionsCount: 0, chunksUpserted: 0 })
      await new Promise(r => setTimeout(r, 250))
      continue
    }

    const parsed = extractMethodsFromJatsXml(fetched.xml)
    if (parsed.isRestricted) {
      await db.kbLiterature.update({
        where: { pmid: lit.pmid },
        data: { pmcFetchedAt: new Date(), pmcStatus: 'not_oa' },
      }).catch(() => undefined)
      notOa++
      details.push({ pmid: lit.pmid, pmcid, status: 'not_oa', sectionsCount: 0, chunksUpserted: 0, source: fetched.source })
      await new Promise(r => setTimeout(r, 250))
      continue
    }

    if (parsed.sections.length === 0) {
      await db.kbLiterature.update({
        where: { pmid: lit.pmid },
        data: { pmcFetchedAt: new Date(), pmcStatus: 'no_methods' },
      }).catch(() => undefined)
      noMethods++
      details.push({ pmid: lit.pmid, pmcid, status: 'no_methods', sectionsCount: 0, chunksUpserted: 0, source: fetched.source })
      await new Promise(r => setTimeout(r, 250))
      continue
    }

    const methodsFull = parsed.sections
      .map(s => `### ${s.heading}\n${s.text}`)
      .join('\n\n')

    // 归档至 Raw Data Lake
    await saveRawSnapshot('pmc_fulltext', pmcid, {
      pmid: lit.pmid,
      pmcid,
      title: lit.title,
      source: fetched.source,
      sections: parsed.sections,
    })

    await db.kbLiterature.update({
      where: { pmid: lit.pmid },
      data: {
        pmcid,
        methodsFull: methodsFull.slice(0, 60_000),
        methodsSectionsJson: JSON.stringify(parsed.sections),
        pmcFetchedAt: new Date(),
        pmcStatus: 'ok',
      },
    })

    // 为关联的每个靶点生成 pmc_methods 切块（若暂无靶点关联则 targetId=null）
    const targetIds: Array<string | null> = lit.targets.length > 0
      ? lit.targets.map(t => t.targetId)
      : [targetIdNorm ?? null]
    const splitChunks = splitMethodSectionsIntoChunks(parsed.sections)
    const drafts: MethodsChunkDraft[] = []

    for (const tid of targetIds) {
      const prefix = tid || 'global'
      splitChunks.forEach((sc, idx) => {
        drafts.push({
          id: `${prefix}:pmc_methods:${lit.pmid}:m${idx}`,
          targetId: tid,
          entityType: 'literature',
          entityId: lit.pmid,
          sourceType: 'pmc_methods',
          section: sc.heading.slice(0, 80),
          citationAnchor: `[PMC:${pmcid}]`,
          title: `${lit.title.slice(0, 90)} — Methods: ${sc.heading.slice(0, 60)}`,
          content: [
            `文献：${lit.title}（${lit.journal || '—'}, ${lit.year || '—'}）`,
            `标识：PMID:${lit.pmid} · ${pmcid}${lit.doi ? ` · DOI:${lit.doi}` : ''}`,
            `实验方法章节：${sc.heading}`,
            sc.text,
          ].join('\n'),
          metadata: {
            pmid: lit.pmid,
            pmcid,
            year: lit.year,
            journal: lit.journal,
            heading: sc.heading,
            source: fetched.source,
          },
        })
      })
    }

    const upserted = await upsertMethodsChunks(drafts, fts5)
    totalChunks += upserted
    enriched++
    details.push({
      pmid: lit.pmid,
      pmcid,
      status: 'ok',
      sectionsCount: parsed.sections.length,
      chunksUpserted: upserted,
      source: fetched.source,
    })
    await new Promise(r => setTimeout(r, 250))
  }

  return {
    attempted: candidates.length,
    enriched,
    notOa,
    noMethods,
    errors,
    chunksUpserted: totalChunks,
    details,
  }
}

/** 统计知识库中文献的 PMC Methods 覆盖情况 */
export async function getPmcMethodsStats(targetId?: string) {
  await ensureKbSchema()
  const tid = targetId?.trim().toUpperCase() || undefined
  let pmidFilter: string[] | undefined
  if (tid) {
    const links = await db.kbTargetLiterature.findMany({
      where: { targetId: tid },
      select: { pmid: true },
    })
    pmidFilter = links.map(l => l.pmid)
  }
  const where = pmidFilter ? { pmid: { in: pmidFilter } } : {}
  const [total, withPmcid, methodsReady, pending, notOa] = await Promise.all([
    db.kbLiterature.count({ where }),
    db.kbLiterature.count({ where: { ...where, pmcid: { not: null } } }),
    db.kbLiterature.count({ where: { ...where, pmcStatus: 'ok' } }),
    db.kbLiterature.count({ where: { ...where, pmcFetchedAt: null } }),
    db.kbLiterature.count({ where: { ...where, pmcStatus: 'not_oa' } }),
  ])
  return { total, withPmcid, methodsReady, pending, notOa }
}
