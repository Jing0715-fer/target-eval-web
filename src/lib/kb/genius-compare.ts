/**
 * 知识库跨项目 Genius 历史制样条件横向对比引擎（Phase 14）。
 *
 * 从 `KbChunk`（`sourceType = "genius_report"`）以及已绑定的项目实测记录中，
 * 结构化提取去垢剂、载网、Blot 参数（时间/力度/湿度/温度）、表达宿主、缓冲液与实测分辨率（Å），
 * 并按靶点与蛋白家族（GPCR / Kinase / Ion Channel / Transporter / Receptor / Enzyme / Antibody 等）聚合，
 * 支持在 `/kb` 页面进行横向对比与定向筛选。
 */
import { db } from '@/lib/db'
import { ensureKbSchema } from './schema-init'

export const DETERGENT_PATTERN =
  /\b(DDM|LMNG|GDN|CHS|CHAPS|digitonin|OG|NG|DM|C12E8|C12E9|Tween-?20|Triton|amphipol|A8-35|PMAL-C8|nanodisc|MSP1D1|MSP1E3D1|MSP2N2|saposin)\b/gi
export const HOST_PATTERN =
  /\b(HEK293[FT]?|Expi293F?|HEK293S\s*GnTI-?|Sf9|Sf21|High\s?Five|Hi5|E\.?\s?coli|BL21(?:\(DE3\))?|Pichia|CHO)\b/gi
export const GRID_PATTERN =
  /(超薄碳膜|Quantifoil(?:\s*Au|\s*Cu)?(?:\s*R?\d(?:\.\d)?\/\d(?:\.\d)?)?|UltrAuFoil(?:\s*R?\d(?:\.\d)?\/\d(?:\.\d)?)?|Lacey\s*Carbon|C-flat(?:\s*R?\d(?:\.\d)?\/\d(?:\.\d)?)?|Au\s*R?\d(?:\.\d)?\/\d(?:\.\d)?|R1\.2\/1\.3|R2\/1|R2\/2|300\s*mesh|200\s*mesh|Graphene(?:\s*Oxide)?|\bGO\b)/gi
export const RES_PATTERN = /(\d+(?:\.\d{1,2})?)\s*(?:Å|埃|angstrom)/gi
export const BUFFER_PATTERN =
  /(\d+\s*mM\s*(?:HEPES|Tris(?:-HCl)?|PBS|MES|MOPS|NaPi|Phosphate|Bis-Tris)[^;。\n|]{0,48})/gi

export interface ExtractedBlotParams {
  blotTime?: string
  blotForce?: string
  humidity?: string
  temperature?: string
  summary: string
}

export interface GeniusPrepComparisonRow {
  id: string
  projectId: string
  projectCode: string
  projectName: string
  geniusCode: string | null
  targetId: string | null
  proteinName: string | null
  proteinFamily: string
  section: string
  title: string
  citationAnchor: string
  hosts: string[]
  detergents: string[]
  buffers: string[]
  grids: string[]
  blotSummary: string
  resolutions: string[]
  bestResolutionA: number | null
  updatedAt: string
}

export interface GeniusCompareResponse {
  totalChunks: number
  items: GeniusPrepComparisonRow[]
  facets: {
    families: string[]
    hosts: string[]
    detergents: string[]
    targets: Array<{ id: string; label: string }>
  }
}

function safeJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function collectUnique(text: string, re: RegExp, limit = 6): string[] {
  const out = new Set<string>()
  const flags = re.flags.includes('g') ? re.flags : `${re.flags}g`
  const copy = new RegExp(re.source, flags)
  for (const m of text.matchAll(copy)) {
    const val = (m[1] || m[0] || '').trim()
    if (val) out.add(val)
    if (out.size >= limit) break
  }
  return [...out]
}

/** 从自由文本中提取 Cryo-EM Vitrobot Blot 参数（时间 / 力度 / 湿度 / 温度） */
export function extractBlotParamsFromText(text: string): ExtractedBlotParams {
  const timeMatch =
    text.match(/(?:blot\s*time|吸滤时间|印迹时间|blotting\s*time)\s*[:：=]?\s*(\d+(?:\.\d+)?\s*(?:s|sec|秒))/i)
    ?? text.match(/(\d+(?:\.\d+)?\s*(?:s|sec))\s*blot/i)
  const forceMatch =
    text.match(/(?:blot\s*force|吸滤力度|印迹力度|blotting\s*force)\s*[:：=]?\s*([+-]?\d+(?:\.\d+)?)/i)
  const humidMatch =
    text.match(/(?:humidity|湿度)\s*[:：=]?\s*(\d{2,3}\s*%)/i)
  const tempMatch =
    text.match(/(?:vitrobot|chamber|腔室|制样温度|temperature)\s*[:：=]?\s*(\d+(?:\.\d+)?\s*(?:°C|℃))/i)

  const blotTime = timeMatch?.[1]?.trim()
  const blotForce = forceMatch?.[1]?.trim()
  const humidity = humidMatch?.[1]?.trim()
  const temperature = tempMatch?.[1]?.trim()

  const parts = [
    blotTime ? `Time ${blotTime}` : '',
    blotForce ? `Force ${blotForce}` : '',
    humidity ? `RH ${humidity}` : '',
    temperature ? `T ${temperature}` : '',
  ].filter(Boolean)

  return {
    blotTime,
    blotForce,
    humidity,
    temperature,
    summary: parts.join(' / '),
  }
}

/** 根据蛋白名称与注释推断蛋白家族分类（用于跨项目横向对比分组） */
export function inferProteinFamily(proteinName: string | null | undefined, extraText = ''): string {
  const hay = `${proteinName ?? ''} ${extraText}`.toLowerCase()
  if (!hay.trim()) return '未分类'
  if (/(g-protein coupled|gpcr|7tm|chemokine receptor|adrenergic|dopamine receptor|cannabinoid|opioid receptor|frizzled)/.test(hay)) {
    return 'GPCR'
  }
  if (/(ion channel|potassium channel|sodium channel|calcium channel|chloride channel|trp[avmc]|nmda|gaba|nicotinic|piezo|p2x|tmc\d)/.test(hay)) {
    return '离子通道 (Ion Channel)'
  }
  if (/(transporter|slc\d+|abc[a-g]\d+|symporter|antiporter|permease|efflux|atpase|pump)/.test(hay)) {
    return '转运体 (Transporter)'
  }
  if (/(kinase|phosphotransferase|egfr|erbb|jak\d|btk|cdk\d|mapk|erk\d|pi3k|mtor|alk|met|ret|fgfr|vegfr)/.test(hay)) {
    return '激酶 (Kinase)'
  }
  if (/(antibody|fab\b|nanobody|vhh|immunoglobulin|scfv|igg)/.test(hay)) {
    return '抗体/纳米抗体复合物'
  }
  if (/(receptor|integrin|notch|toll-like|tlr\d|cytokine|tnfr|pd-1|pd-l1|ctla-4)/.test(hay)) {
    return '膜受体 (Receptor)'
  }
  if (/(protease|hydrolase|dehydrogenase|reductase|synthase|transferase|polymerase|helicase|ligase|isomerase|phosphatase|deubiquitinase|ase\b)/.test(hay)) {
    return '酶类 (Enzyme)'
  }
  if (/(transcription factor|nuclear receptor|helicase|ribosom|spliceosom|polymerase|chromatin)/.test(hay)) {
    return '核酸/转录复合物'
  }
  return '其他蛋白'
}

/** 从文本中解析最优（最小）分辨率数值（Å） */
export function extractBestResolutionA(text: string): { resolutions: string[]; bestResolutionA: number | null } {
  const resSet = new Set<string>()
  let best: number | null = null
  const re = new RegExp(RES_PATTERN.source, 'gi')
  for (const m of text.matchAll(re)) {
    const num = Number(m[1])
    if (Number.isFinite(num) && num >= 0.8 && num <= 25) {
      resSet.add(`${num} Å`)
      if (best === null || num < best) best = num
    }
  }
  return { resolutions: [...resSet].slice(0, 4), bestResolutionA: best }
}

/** 查询跨项目 Genius 历史制样与冷冻电镜对比表 */
export async function queryGeniusPrepComparison(filters?: {
  q?: string
  family?: string
  host?: string
  detergent?: string
  targetId?: string
  limit?: number
}): Promise<GeniusCompareResponse> {
  await ensureKbSchema()
  const limit = Math.min(200, Math.max(1, filters?.limit ?? 100))

  const chunks = await db.kbChunk.findMany({
    where: { sourceType: 'genius_report' },
    orderBy: { updatedAt: 'desc' },
    take: 400,
  })

  const targetIds = [...new Set(chunks.map(c => c.targetId).filter(Boolean) as string[])]
  const targets = targetIds.length > 0
    ? await db.kbTarget.findMany({
        where: { id: { in: targetIds } },
        select: { id: true, uniprotId: true, proteinName: true, functionText: true },
      })
    : []
  const targetMap = new Map(targets.map(t => [t.id, t]))

  const projectIds = [...new Set(chunks.map(c => c.entityId).filter(Boolean))]
  const projects = projectIds.length > 0
    ? await db.project.findMany({
        where: { id: { in: projectIds } },
        select: { id: true, code: true, name: true, targetIdsJson: true, geniusCode: true },
      })
    : []
  const projectMap = new Map(projects.map(p => [p.id, p]))

  const rows: GeniusPrepComparisonRow[] = []

  for (const ch of chunks) {
    const meta = safeJson<Record<string, unknown>>(ch.metadataJson, {})
    const prj = projectMap.get(ch.entityId)
    const projectCode = String(meta.projectCode || prj?.code || ch.entityId.slice(0, 8))
    const projectName = prj?.name || ch.title
    const geniusCode = typeof meta.geniusCode === 'string' ? meta.geniusCode : prj?.geniusCode ?? null

    const metaTargets = Array.isArray(meta.targetIds) ? (meta.targetIds as string[]) : []
    const prjTargets = safeJson<string[]>(prj?.targetIdsJson, [])
    const targetId = ch.targetId || metaTargets[0] || prjTargets[0] || null
    const tgt = targetId ? targetMap.get(targetId.toUpperCase()) ?? targetMap.get(targetId) : undefined

    const text = `${ch.title}\n${ch.content}`
    const metaHosts = Array.isArray(meta.hosts) ? (meta.hosts as string[]) : []
    const metaDetergents = Array.isArray(meta.detergents) ? (meta.detergents as string[]) : []
    const metaGrids = Array.isArray(meta.grids) ? (meta.grids as string[]) : []

    const hosts = [...new Set([...metaHosts, ...collectUnique(text, HOST_PATTERN, 4)])].slice(0, 4)
    const detergents = [...new Set([...metaDetergents, ...collectUnique(text, DETERGENT_PATTERN, 5)])].slice(0, 5)
    const grids = [...new Set([...metaGrids, ...collectUnique(text, GRID_PATTERN, 4)])].slice(0, 4)
    const buffers = collectUnique(text, BUFFER_PATTERN, 3)
    const blot = extractBlotParamsFromText(text)
    const { resolutions, bestResolutionA } = extractBestResolutionA(text)

    const proteinName = tgt?.proteinName ?? null
    const proteinFamily = inferProteinFamily(proteinName, `${projectName} ${tgt?.functionText?.slice(0, 200) ?? ''}`)

    rows.push({
      id: ch.id,
      projectId: ch.entityId,
      projectCode,
      projectName,
      geniusCode,
      targetId,
      proteinName,
      proteinFamily,
      section: ch.section || 'genius_report',
      title: ch.title,
      citationAnchor: ch.citationAnchor,
      hosts,
      detergents,
      buffers,
      grids,
      blotSummary: blot.summary,
      resolutions,
      bestResolutionA,
      updatedAt: ch.updatedAt.toISOString(),
    })
  }

  // Facets computed over all rows before filtering
  const familySet = new Set<string>()
  const hostSet = new Set<string>()
  const detSet = new Set<string>()
  const targetFacetMap = new Map<string, string>()

  for (const r of rows) {
    familySet.add(r.proteinFamily)
    r.hosts.forEach(h => hostSet.add(h))
    r.detergents.forEach(d => detSet.add(d))
    if (r.targetId) {
      targetFacetMap.set(r.targetId, r.proteinName ? `${r.targetId} · ${r.proteinName}` : r.targetId)
    }
  }

  const qLower = filters?.q?.trim().toLowerCase() || ''
  const famFilter = filters?.family?.trim() || ''
  const hostFilter = filters?.host?.trim().toLowerCase() || ''
  const detFilter = filters?.detergent?.trim().toLowerCase() || ''
  const tgtFilter = filters?.targetId?.trim().toUpperCase() || ''

  const filtered = rows
    .filter(r => {
      if (famFilter && r.proteinFamily !== famFilter) return false
      if (tgtFilter && (r.targetId || '').toUpperCase() !== tgtFilter) return false
      if (hostFilter && !r.hosts.some(h => h.toLowerCase().includes(hostFilter))) return false
      if (detFilter && !r.detergents.some(d => d.toLowerCase().includes(detFilter))) return false
      if (qLower) {
        const hay = [
          r.projectCode,
          r.projectName,
          r.geniusCode ?? '',
          r.targetId ?? '',
          r.proteinName ?? '',
          r.proteinFamily,
          r.title,
          ...r.hosts,
          ...r.detergents,
          ...r.grids,
          ...r.buffers,
          r.blotSummary,
        ]
          .join(' ')
          .toLowerCase()
        if (!hay.includes(qLower)) return false
      }
      return true
    })
    .sort((a, b) => {
      // 有实测分辨率的优先，其次按最优分辨率升序，再按更新时间降序
      if (a.bestResolutionA != null && b.bestResolutionA != null && a.bestResolutionA !== b.bestResolutionA) {
        return a.bestResolutionA - b.bestResolutionA
      }
      if (a.bestResolutionA != null && b.bestResolutionA == null) return -1
      if (a.bestResolutionA == null && b.bestResolutionA != null) return 1
      return b.updatedAt.localeCompare(a.updatedAt)
    })
    .slice(0, limit)

  return {
    totalChunks: chunks.length,
    items: filtered,
    facets: {
      families: [...familySet].sort(),
      hosts: [...hostSet].sort(),
      detergents: [...detSet].sort(),
      targets: [...targetFacetMap.entries()].map(([id, label]) => ({ id, label })).sort((a, b) => a.id.localeCompare(b.id)),
    },
  }
}
