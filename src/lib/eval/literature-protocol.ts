/**
 * 文献 Methods 蛋白表达纯化方案提取与自动载体设计总结引擎。
 *
 * 能力：
 * 1. 从知识库（KbLiterature.methodsFull）或实时 PMC / Europe PMC JATS 全文 Methods 章节中，
 *    结构化抽取每篇文献的：表达宿主、表达载体、纯化标签、蛋白酶切位点、构建区间/突变、
 *    裂解与纯化缓冲液、去垢剂（膜蛋白）、亲和层析步骤、离子交换/分子筛抛光步骤、最终浓缩浓度。
 * 2. 综合多篇文献先例与靶点膜蛋白/可溶特征，自动生成「载体设计与纯化方案总结」，
 *    用于：
 *    - 靶点评估报告（C3 实验方案建议）的文献实证对照与自动载体设计推荐；
 *    - 评估转项目立项（Eval → ProjectConstruct）时的多方案人工勾选与参数微调。
 */
import { db } from '@/lib/db'
import { ensureKbSchema } from '@/lib/kb/schema-init'
import {
  extractMethodsFromJatsXml,
  fetchPmcFullTextXml,
  resolvePmcidsFromPmids,
} from '@/lib/kb/pmc'
import type { LiteratureItem } from './types'

export interface LiteraturePurificationProtocol {
  id: string
  pmid: string
  pmcid?: string | null
  title: string
  journal?: string | null
  year?: string | null
  linkedPdbs?: string[]
  // 载体与构建设计
  host?: string
  vector?: string
  tags?: string
  cleavageSite?: string
  constructRange?: string
  mutations?: string
  // 蛋白纯化方案
  lysisBuffer?: string
  detergent?: string
  affinityStep?: string
  polishingSteps?: string
  secColumn?: string
  finalConcentration?: string
  // 原始 Methods 关键摘录（供人工核对）
  methodExcerpt: string
  confidence: 'high' | 'medium' | 'low'
}

export interface AutoVectorDesignSummary {
  recommendedHost: string
  recommendedVector: string
  recommendedTag: string
  recommendedCleavage: string
  recommendedDetergent?: string
  recommendedAffinity: string
  recommendedPolishing: string
  consensusNotes: string[]
  protocolCount: number
}

// ─── 正则与结构生物学词表提取器 ─────────────────────────────────────────────

const HOST_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /\b(?:Expi293F?|FreeStyle\s*293-?F|HEK\s*293F|HEK293S\s*GnTI-?|HEK293T?)\b/i, label: 'HEK293F' },
  { re: /\b(?:Sf9|Sf21|Spodoptera\s+frugiperda)\b/i, label: 'Sf9' },
  { re: /\b(?:High\s*Five|Hi5|Trichoplusia\s+ni)\b/i, label: 'High Five (Insect)' },
  { re: /\b(?:BL21\s*\(DE3\)(?:\s*(?:pLysS|Star|RIPL|CodonPlus|Gold))?|Rosetta\s*\(?DE3\)?|C41|C43|Origami|SHuffle|E\.\s*coli|Escherichia\s+coli)\b/i, label: 'E. coli BL21(DE3)' },
  { re: /\b(?:CHO(?:-S|-K1|Expi)?|ExpiCHO)\b/i, label: 'CHO' },
  { re: /\b(?:Pichia\s+pastoris|Komagataella|Saccharomyces\s+cerevisiae)\b/i, label: 'Pichia pastoris' },
]

const VECTOR_PATTERNS: RegExp[] = [
  /\b(pEG\s*BacMam|pFastBac\s*(?:1|Dual|HT[a-c]?)?|pACEBac\d*|pVL139\d|pBiEx|pBacPAK\d*)\b/i,
  /\b(pcDNA\s*3\.[14](?:\/[A-Za-z0-9-]+)?|pCAG(?:GS)?|pCMV[A-Za-z0-9-]*|pHLsec|pSecTag\d?[A-C]?|pTT5|pLEXm|pFUSE)\b/i,
  /\b(pET-?(?:15b|21[a-d]|22b|24[a-d]|28[a-c]|29[a-c]|30[a-c]|32[a-c]|41|45b|52b|M-\d+|SUMO)\+?)\b/i,
  /\b(pGEX-?(?:4T-\d|6P-\d)|pMAL-?[cp]\d[A-Za-z]?|pQE-?\d+|pBAD[A-Za-z0-9-]*|pCold\s*[I-V]*|pPROEX|pNIC28-Bsa4|pOPIN[A-Z]?|pPICZ[αa]?)\b/i,
]

const TAG_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /\bTwin-?Strep(?:-?II)?\b/i, label: 'Twin-Strep' },
  { re: /\bStrep-?tag\s*II|StrepII\b/i, label: 'Strep-II' },
  { re: /\b(?:10x?\s*His|His10|decahistidine)\b/i, label: 'His10' },
  { re: /\b(?:8x?\s*His|His8|octahistidine)\b/i, label: 'His8' },
  { re: /\b(?:6x?\s*His|His6|hexahistidine|His-?tag)\b/i, label: 'His6' },
  { re: /\b(?:3x?\s*FLAG|FLAG(?:-?tag)?)\b/i, label: 'FLAG' },
  { re: /\b(?:e?GFP|mEGFP|sfGFP|YFP)\b/i, label: 'GFP' },
  { re: /\b(?:SUMO|SMT3)\b/i, label: 'SUMO' },
  { re: /\bMBP\b/, label: 'MBP' },
  { re: /\bGST\b/, label: 'GST' },
  { re: /\b(?:Fc-?tag|IgG1?\s*Fc)\b/i, label: 'Fc' },
  { re: /\b1D4\b/, label: '1D4' },
  { re: /\bAvi-?tag\b/i, label: 'AviTag' },
]

const CLEAVAGE_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /\b(?:HRV\s*3C|PreScission|3C\s+protease)\b/i, label: 'HRV 3C / PreScission' },
  { re: /\bTEV(?:\s+protease)?\b/i, label: 'TEV' },
  { re: /\b(?:ULP1|SENP\d?|SUMO\s+protease)\b/i, label: 'ULP1 (SUMO)' },
  { re: /\bThrombin\b/i, label: 'Thrombin' },
  { re: /\bEnterokinase\b/i, label: 'Enterokinase' },
]

const AFFINITY_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /\b(?:Strep-?Tactin(?:\s*XT)?|StrepTrap)\b/i, label: 'Strep-Tactin 亲和层析' },
  { re: /\b(?:Ni-?NTA|Ni-?Sepharose|HisTrap|TALON|Co2?\+?\s*resin|IMAC)\b/i, label: 'Ni-NTA / IMAC 金属螯合亲和' },
  { re: /\b(?:anti-?FLAG\s*M[12]|FLAG\s*(?:M2\s*)?(?:resin|agarose|affinity))\b/i, label: 'Anti-FLAG M2 亲和层析' },
  { re: /\b(?:GFP\s*nanobody|anti-?GFP|CNBr.*GFP)\b/i, label: 'GFP-Nanobody 亲和层析' },
  { re: /\b(?:Protein\s*[AG]\s*(?:Sepharose|resin|agarose|column)|MabSelect)\b/i, label: 'Protein A/G 亲和层析' },
  { re: /\b(?:Glutathione\s*Sepharose|GSTrap)\b/i, label: 'GST 亲和层析' },
  { re: /\b(?:Amylose\s*resin|MBPTrap)\b/i, label: 'Amylose (MBP) 亲和层析' },
]

const SEC_PATTERNS: RegExp[] = [
  /\b(Superose\s*6(?:\s*Increase)?(?:\s*10\/300(?:\s*GL)?)?)\b/i,
  /\b(Superdex\s*(?:200|75)(?:\s*Increase)?(?:\s*(?:10\/300|16\/600?)(?:\s*(?:GL|pg))?)?)\b/i,
  /\b(HiLoad\s*16\/600?\s*Superdex\s*(?:200|75)(?:\s*pg)?)\b/i,
  /\b(TSKgel\s*G\d+SWXL)\b/i,
]

const IEX_PATTERNS: RegExp[] = [
  /\b(Mono\s*[QS](?:\s*\d+\/\d+)?|Resource\s*[QS]|HiTrap\s*(?:Q|SP|Heparin)(?:\s*(?:HP|FF))?|Source\s*15[QS])\b/i,
]

function extractDetergent(text: string): string | undefined {
  const hits: string[] = []
  const re = /(\d+(?:\.\d+)?\s*%?\s*(?:\(w\/v\)\s*)?)?\b(LMNG|DDM|GDN|CHS|digitonin|OGNG|MNG-?3|DM|C12E8|CHAPS|Fos-?Choline-?\d+|LDAO|NP-?40|Triton\s*X-?100|amphipol\s*A8-?35|MSP1[DE]\d[A-Z]?\d?)\b(?:\s*(?:\/|and|\+)\s*(\d+(?:\.\d+)?\s*%?\s*)?(CHS|GDN|LMNG|DDM|POPC|soy\s*polar\s*lipids?))?/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    const snippet = m[0].replace(/\s+/g, ' ').trim()
    if (!hits.some(h => h.toLowerCase().includes(snippet.toLowerCase()))) {
      hits.push(snippet)
    }
    if (hits.length >= 3) break
  }
  return hits.length > 0 ? hits.join('; ') : undefined
}

function extractBufferSentence(text: string, kind: 'lysis' | 'sec'): string | undefined {
  const sentences = text.split(/(?<=[.;])\s+|\n+/)
  const kwRe = kind === 'lysis'
    ? /\b(?:lysed|lysis|resuspended|homogenized|solubilized|sonicated|disrupted|buffer\s+containing)\b/i
    : /\b(?:gel\s*filtration|size-?exclusion|SEC|Superose|Superdex|equilibrated\s+(?:in|with)|final\s+buffer)\b/i
  const chemRe = /\b(?:\d+\s*mM\s*(?:Tris(?:-?HCl)?|HEPES|PBS|MES|MOPS|NaPi|sodium\s*phosphate|NaCl|KCl)|pH\s*\d(?:\.\d)?)\b/i

  for (const s of sentences) {
    if (kwRe.test(s) && chemRe.test(s)) {
      const clean = s.replace(/\s+/g, ' ').trim()
      if (clean.length >= 20 && clean.length <= 260) return clean
      if (clean.length > 260) return `${clean.slice(0, 250)}…`
    }
  }
  // 退化匹配任意含缓冲液配方的句子
  if (kind === 'lysis') {
    for (const s of sentences) {
      if (/\d+\s*mM\s*(?:Tris|HEPES|MES|NaPi)/i.test(s) && /\d+\s*mM\s*(?:NaCl|KCl)/i.test(s)) {
        const clean = s.replace(/\s+/g, ' ').trim()
        return clean.length > 240 ? `${clean.slice(0, 235)}…` : clean
      }
    }
  }
  return undefined
}

function extractConstructRange(text: string): string | undefined {
  const m =
    text.match(/\b(?:residues?|aa|amino\s+acids?)\s*(\d{1,4}\s*[-–—~to]+\s*\d{1,4})\b/i) ||
    text.match(/\b(?:Δ|delta)\s*(\d{1,3}\s*[-–—]\s*\d{1,4})\b/i)
  return m?.[1]?.replace(/\s*(?:to|–|—|~)\s*/gi, '-').replace(/\s+/g, '')
}

function extractMutations(text: string): string | undefined {
  const hits = new Set<string>()
  const re = /\b([ACDEFGHIKLMNPQRSTVWY]\d{2,4}[ACDEFGHIKLMNPQRSTVWY])\b/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    // 排除常见型号/缓冲液误匹配（如 M2, S6, G4 等已由 \d{2,4} 过滤，再排除 C12/T20 等）
    if (/^[CTM]\d{2}[A-Z]$/.test(m[1])) continue
    hits.add(m[1])
    if (hits.size >= 5) break
  }
  return hits.size > 0 ? [...hits].join(', ') : undefined
}

function extractConcentration(text: string): string | undefined {
  const m = text.match(/concentrated\s+(?:to\s+)?(?:~|approximately\s+|about\s+)?(\d+(?:\.\d+)?(?:\s*[-–]\s*\d+(?:\.\d+)?)?\s*mg\s*\/?\s*m[lL])/i)
  return m?.[1]?.replace(/\s+/g, ' ')
}

/** 从单篇文献的 Methods 纯文本中结构化提取表达载体与蛋白纯化方案 */
export function parseProtocolFromMethodsText(meta: {
  pmid: string
  pmcid?: string | null
  title: string
  journal?: string | null
  year?: string | null
  linkedPdbs?: string[]
  methodsText: string
}): LiteraturePurificationProtocol | null {
  const text = (meta.methodsText || '').trim()
  if (text.length < 80) return null

  // 优先聚焦表达与纯化相关段落，减少结晶/电镜数据分析段落的干扰
  const paragraphs = text.split(/\n{2,}/)
  const relevantParas = paragraphs.filter(p =>
    /\b(?:express|purif|clon|vector|plasmid|buffer|lysi|solubiliz|detergent|Ni-?NTA|Strep|FLAG|Superose|Superdex|SEC|gel\s*filtration|HEK293|Sf9|BL21|E\.\s*coli|His-?tag|TEV|3C|concentrat)/i.test(p),
  )
  const focusText = (relevantParas.length > 0 ? relevantParas.join('\n\n') : text).slice(0, 12_000)

  const host = HOST_PATTERNS.find(h => h.re.test(focusText))?.label

  let vector: string | undefined
  for (const vp of VECTOR_PATTERNS) {
    const m = focusText.match(vp)
    if (m?.[1]) {
      vector = m[1].replace(/\s+/g, ' ').trim()
      break
    }
  }

  const tagHits = TAG_PATTERNS.filter(t => t.re.test(focusText)).map(t => t.label)
  const tags = tagHits.length > 0 ? [...new Set(tagHits)].slice(0, 3).join(' + ') : undefined

  const cleavageSite = CLEAVAGE_PATTERNS.find(c => c.re.test(focusText))?.label
  const constructRange = extractConstructRange(focusText)
  const mutations = extractMutations(focusText)
  const lysisBuffer = extractBufferSentence(focusText, 'lysis')
  const detergent = extractDetergent(focusText)

  const affinityHits = AFFINITY_PATTERNS.filter(a => a.re.test(focusText)).map(a => a.label)
  const affinityStep = affinityHits.length > 0 ? [...new Set(affinityHits)].slice(0, 2).join(' → ') : undefined

  let secColumn: string | undefined
  for (const sp of SEC_PATTERNS) {
    const m = focusText.match(sp)
    if (m?.[1]) {
      secColumn = m[1].replace(/\s+/g, ' ').trim()
      break
    }
  }
  const iexHits: string[] = []
  for (const ip of IEX_PATTERNS) {
    const m = focusText.match(ip)
    if (m?.[1]) iexHits.push(m[1].replace(/\s+/g, ' ').trim())
  }
  const secBuffer = extractBufferSentence(focusText, 'sec')
  const polishParts = [
    ...iexHits,
    secColumn ? `SEC (${secColumn})` : undefined,
    secBuffer && secBuffer !== lysisBuffer ? secBuffer : undefined,
  ].filter(Boolean)
  const polishingSteps = polishParts.length > 0 ? polishParts.join('；') : undefined
  const finalConcentration = extractConcentration(focusText)

  // 计算信息完整度置信度
  const hitCount = [host, vector, tags, lysisBuffer, detergent, affinityStep, secColumn].filter(Boolean).length
  if (hitCount < 2) return null

  const confidence: 'high' | 'medium' | 'low' = hitCount >= 5 ? 'high' : hitCount >= 3 ? 'medium' : 'low'
  const methodExcerpt = focusText.replace(/\s+/g, ' ').slice(0, 420)

  return {
    id: `lit_${meta.pmid}`,
    pmid: meta.pmid,
    pmcid: meta.pmcid ?? null,
    title: meta.title,
    journal: meta.journal ?? null,
    year: meta.year ?? null,
    linkedPdbs: meta.linkedPdbs,
    host,
    vector,
    tags,
    cleavageSite,
    constructRange,
    mutations,
    lysisBuffer,
    detergent,
    affinityStep,
    polishingSteps,
    secColumn,
    finalConcentration,
    methodExcerpt,
    confidence,
  }
}

/** 统计多篇文献纯化方案，自动归纳最优载体与纯化设计总结 */
export function summarizeAutoVectorDesign(
  protocols: LiteraturePurificationProtocol[],
  opts?: { isMembrane?: boolean; fallbackHost?: string },
): AutoVectorDesignSummary {
  const topFreq = (vals: Array<string | undefined>): string | undefined => {
    const counts = new Map<string, number>()
    for (const v of vals) {
      if (!v?.trim()) continue
      const k = v.trim()
      counts.set(k, (counts.get(k) ?? 0) + 1)
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
  }

  const isMembrane = Boolean(opts?.isMembrane) || protocols.some(p => Boolean(p.detergent))
  const recommendedHost =
    topFreq(protocols.map(p => p.host)) ||
    opts?.fallbackHost ||
    (isMembrane ? 'HEK293F' : 'E. coli BL21(DE3)')

  const defaultVectorByHost =
    recommendedHost.includes('HEK') ? (isMembrane ? 'pEG BacMam' : 'pcDNA3.4')
      : recommendedHost.includes('Sf9') || recommendedHost.includes('Insect') ? 'pFastBac1'
        : recommendedHost.includes('Pichia') ? 'pPICZα'
          : 'pET-28a'

  const recommendedVector = topFreq(protocols.map(p => p.vector)) || defaultVectorByHost
  const recommendedTag =
    topFreq(protocols.map(p => p.tags)) ||
    (isMembrane ? 'Twin-Strep + GFP' : recommendedHost.includes('E. coli') ? 'His6 + SUMO' : 'His8 + FLAG')
  const recommendedCleavage =
    topFreq(protocols.map(p => p.cleavageSite)) ||
    (recommendedTag.includes('SUMO') ? 'ULP1 (SUMO)' : isMembrane ? 'HRV 3C / PreScission' : 'TEV')
  const recommendedDetergent = topFreq(protocols.map(p => p.detergent)) || (isMembrane ? '1% LMNG / 0.1% CHS（抽提）→ 0.005% GDN 或 0.002% LMNG（维持）' : undefined)
  const recommendedAffinity =
    topFreq(protocols.map(p => p.affinityStep)) ||
    (recommendedTag.includes('Strep') ? 'Strep-Tactin 亲和层析' : recommendedTag.includes('FLAG') ? 'Anti-FLAG M2 亲和层析' : 'Ni-NTA / IMAC 金属螯合亲和')
  const recommendedPolishing =
    topFreq(protocols.map(p => p.secColumn))
      ? `分子筛抛光（${topFreq(protocols.map(p => p.secColumn))}）`
      : isMembrane ? 'Superose 6 Increase 10/300 GL 分子筛抛光' : 'Superdex 200 Increase 10/300 GL 分子筛抛光'

  const consensusNotes: string[] = []
  if (protocols.length > 0) {
    consensusNotes.push(`综合 ${protocols.length} 篇文献 Methods 实测方案，首选表达体系为「${recommendedHost} + ${recommendedVector}」，推荐标签「${recommendedTag}」配合「${recommendedCleavage}」酶切。`)
    if (recommendedDetergent) {
      consensusNotes.push(`膜蛋白/去垢剂先例：优先采用 ${recommendedDetergent}。`)
    }
    const ranges = protocols.map(p => p.constructRange).filter(Boolean)
    if (ranges.length > 0) {
      consensusNotes.push(`文献已验证截短边界参考：${[...new Set(ranges)].slice(0, 4).join('、')}。`)
    }
  } else {
    consensusNotes.push(`当前文献暂未获取到开放全文 Methods，已依据靶点序列与膜蛋白特征自动生成「${recommendedHost} + ${recommendedVector} (${recommendedTag})」基础载体与纯化方案，转立项后可人工微调。`)
  }

  return {
    recommendedHost,
    recommendedVector,
    recommendedTag,
    recommendedCleavage,
    recommendedDetergent,
    recommendedAffinity,
    recommendedPolishing,
    consensusNotes,
    protocolCount: protocols.length,
  }
}

/**
 * 为评估管线或评估转立项流程批量获取文献 Methods 纯化与载体方案：
 * 1) 优先从本地 KbLiterature.methodsFull 读取（0ms 命中）；
 * 2) 对缺失 methodsFull 的高优先 PMID（最多 maxLiveFetch 篇），在线抓取 PMC / Europe PMC JATS 全文并解析；
 * 3) 自动限时保护（timeoutMs），绝不阻塞主评估流程。
 */
export async function extractLiteratureProtocols(opts: {
  targetId?: string | null
  literature?: LiteratureItem[]
  maxProtocols?: number
  maxLiveFetch?: number
  timeoutMs?: number
}): Promise<LiteraturePurificationProtocol[]> {
  const maxProtocols = opts.maxProtocols ?? 6
  const maxLiveFetch = opts.maxLiveFetch ?? 4
  const deadline = Date.now() + (opts.timeoutMs ?? 12_000)

  await ensureKbSchema().catch(() => undefined)

  // 收集候选文献（评估列表 + 知识库中该靶点已关联文献）
  const candidateMap = new Map<string, {
    pmid: string
    pmcid?: string | null
    title: string
    journal?: string | null
    year?: string | null
    linkedPdbs?: string[]
    methodsFull?: string | null
  }>()

  for (const item of opts.literature ?? []) {
    if (!item.pmid) continue
    candidateMap.set(item.pmid, {
      pmid: item.pmid,
      title: item.title,
      journal: item.journal,
      year: item.year,
    })
  }

  // 查询本地 KbLiterature 缓存
  const pmids = [...candidateMap.keys()]
  if (opts.targetId?.trim()) {
    const kbLinks = await db.kbTargetLiterature.findMany({
      where: { targetId: opts.targetId.trim().toUpperCase() },
      include: { literature: true },
      take: 25,
    }).catch(() => [])
    for (const lk of kbLinks) {
      const lit = lk.literature
      if (!lit?.pmid) continue
      const existing = candidateMap.get(lit.pmid)
      candidateMap.set(lit.pmid, {
        pmid: lit.pmid,
        pmcid: lit.pmcid ?? existing?.pmcid,
        title: existing?.title || lit.title,
        journal: existing?.journal || lit.journal,
        year: existing?.year || lit.year,
        linkedPdbs: existing?.linkedPdbs,
        methodsFull: lit.methodsFull ?? existing?.methodsFull,
      })
    }
  } else if (pmids.length > 0) {
    const cachedLits = await db.kbLiterature.findMany({
      where: { pmid: { in: pmids.slice(0, 20) } },
      select: { pmid: true, pmcid: true, methodsFull: true },
    }).catch(() => [])
    for (const cl of cachedLits) {
      const existing = candidateMap.get(cl.pmid)
      if (existing) {
        existing.pmcid = cl.pmcid ?? existing.pmcid
        existing.methodsFull = cl.methodsFull ?? existing.methodsFull
      }
    }
  }

  const results: LiteraturePurificationProtocol[] = []
  const needLiveFetch: Array<{ pmid: string; pmcid?: string | null; title: string; journal?: string | null; year?: string | null; linkedPdbs?: string[] }> = []

  // 先解析所有已缓存的 methodsFull（优先 PDB 关联文献）
  const ordered = [...candidateMap.values()].sort((a, b) => {
    const aHas = a.methodsFull ? 2 : 0
    const bHas = b.methodsFull ? 2 : 0
    const aPdb = (a.linkedPdbs?.length ?? 0) > 0 ? 1 : 0
    const bPdb = (b.linkedPdbs?.length ?? 0) > 0 ? 1 : 0
    return (bHas + bPdb) - (aHas + aPdb)
  })

  for (const c of ordered) {
    if (c.methodsFull) {
      const parsed = parseProtocolFromMethodsText({
        pmid: c.pmid,
        pmcid: c.pmcid,
        title: c.title,
        journal: c.journal,
        year: c.year,
        linkedPdbs: c.linkedPdbs,
        methodsText: c.methodsFull,
      })
      if (parsed) results.push(parsed)
    } else if (needLiveFetch.length < maxLiveFetch) {
      needLiveFetch.push(c)
    }
    if (results.length >= maxProtocols) break
  }

  // 若本地缓存不足且时间预算充裕，在线抓取 OA 文献 Methods
  if (results.length < maxProtocols && needLiveFetch.length > 0 && Date.now() < deadline - 2_000) {
    const missingPmcidPmids = needLiveFetch.filter(c => !c.pmcid).map(c => c.pmid)
    const resolvedMap = missingPmcidPmids.length > 0
      ? await resolvePmcidsFromPmids(missingPmcidPmids).catch(() => new Map<string, string>())
      : new Map<string, string>()

    for (const c of needLiveFetch) {
      if (results.length >= maxProtocols || Date.now() >= deadline) break
      const pmcid = c.pmcid || resolvedMap.get(c.pmid)
      if (!pmcid) continue
      const fetched = await fetchPmcFullTextXml(pmcid).catch(() => null)
      if (!fetched?.xml) continue
      const { sections } = extractMethodsFromJatsXml(fetched.xml)
      const methodsFull = sections.map(s => `${s.heading}\n${s.text}`).join('\n\n').trim()
      if (!methodsFull) continue

      const parsed = parseProtocolFromMethodsText({
        pmid: c.pmid,
        pmcid,
        title: c.title,
        journal: c.journal,
        year: c.year,
        linkedPdbs: c.linkedPdbs,
        methodsText: methodsFull,
      })
      if (parsed) results.push(parsed)
    }
  }

  // 按置信度排序（high > medium > low）
  const rank = { high: 3, medium: 2, low: 1 }
  return results
    .sort((a, b) => rank[b.confidence] - rank[a.confidence])
    .slice(0, maxProtocols)
}

/** 将文献纯化方案与自动载体设计总结格式化为供 LLM 评估报告消费的紧凑上下文 */
export function formatProtocolsForReportContext(
  protocols: LiteraturePurificationProtocol[],
  summary: AutoVectorDesignSummary,
): string {
  const lines: string[] = []
  lines.push('### 自动载体与纯化方案推荐总结')
  lines.push(`- 推荐表达宿主：${summary.recommendedHost}｜推荐载体：${summary.recommendedVector}｜推荐标签：${summary.recommendedTag}｜酶切位点：${summary.recommendedCleavage}`)
  if (summary.recommendedDetergent) lines.push(`- 推荐去垢剂策略：${summary.recommendedDetergent}`)
  lines.push(`- 推荐纯化路线：${summary.recommendedAffinity} → ${summary.recommendedPolishing}`)
  for (const n of summary.consensusNotes) lines.push(`- ${n}`)

  if (protocols.length > 0) {
    lines.push('')
    lines.push('### 文献 Methods 实测蛋白纯化方案明细')
    for (const p of protocols) {
      const parts = [
        `PMID ${p.pmid}${p.pmcid ? ` (${p.pmcid})` : ''}${p.year ? ` · ${p.year}` : ''}`,
        p.host ? `宿主=${p.host}` : null,
        p.vector ? `载体=${p.vector}` : null,
        p.tags ? `标签=${p.tags}` : null,
        p.cleavageSite ? `酶切=${p.cleavageSite}` : null,
        p.constructRange ? `区间=${p.constructRange}` : null,
        p.detergent ? `去垢剂=${p.detergent}` : null,
        p.affinityStep ? `亲和=${p.affinityStep}` : null,
        p.secColumn ? `分子筛=${p.secColumn}` : null,
        p.finalConcentration ? `终浓度=${p.finalConcentration}` : null,
      ].filter(Boolean)
      lines.push(`- ${parts.join(' | ')}`)
      if (p.lysisBuffer) lines.push(`  - 裂解/缓冲液：${p.lysisBuffer}`)
    }
  }
  return lines.join('\n')
}
