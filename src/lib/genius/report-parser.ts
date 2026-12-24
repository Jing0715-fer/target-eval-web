/**
 * Genius LIMS 交付报告深度结构化解析器（适配真实 content.data + metadata.samples + sections 协议）。
 * 自动从 Genius 报告详情中提取结构生物学实验参数（去垢剂、缓冲液、载网、分辨率、产率/浓度、表达宿主、电镜设备、样品名）
 * 并回填至 ProjectMilestone.paramsJson，供项目追踪与知识库精准检索。
 */
import type { MilestoneParams } from '@/lib/projects/constants'
import { normalizeGeniusBaseUrl, type GeniusConnConfig } from './client'

export interface ParsedGeniusReportDetails {
  params: MilestoneParams
  sampleNames: string[]
  highlights: string[]
}

function asRec(v: unknown): Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : ''
}

const DETERGENT_RE = /\b(DDM|LMNG|GDN|CHS|CHAPS|digitonin|OG|DM|C12E8|Tween-?20|Triton|amphipol|nanodisc|MSP\d\w*)\b/i
const HOST_RE = /\b(HEK293[FT]?|Expi293F?|Sf9|Sf21|High\s?Five|Hi5|E\.?\s?coli|BL21|Pichia|CHO)\b/i
const GRID_RE = /(超薄碳膜|Quantifoil|UltrAuFoil|Lacey|C-flat|Au\s*R?\d\.\d\/\d\.\d|R1\.2\/1\.3|R2\/1|R2\/2|300\s*mesh|200\s*mesh|Graphene|GO)/i
const RES_RE = /(\d+(?:\.\d{1,2})?)\s*(?:Å|A\b|埃)/i
const CONC_RE = /(\d+(?:\.\d{1,2})?\s*(?:mg\/mL|mg\/ml|mg\/L|μM|uM|mM))/i
const BUFFER_RE = /(\d+\s*mM\s*(?:HEPES|Tris|PBS|MES|MOPS|NaPi|Phosphate)[^;。\n]{0,60}|tris\/trishcl[^;。\n]{0,40})/i

/** 从 Genius 报告详情 JSON 中提取结构化实验参数与要点（兼容 content.data 与 content.sections） */
export function extractStructuredParamsFromGeniusReport(body: unknown): ParsedGeniusReportDetails {
  const root = asRec(body)
  const item = root.data !== undefined && !Array.isArray(root.data)
    ? asRec(root.data)
    : root.item !== undefined
      ? asRec(root.item)
      : root
  const content = asRec(item.content)
  const data = asRec(content.data)
  const metadata = asRec(item.metadata)

  const params: MilestoneParams = {}
  const sampleNames = new Set<string>()
  const highlights: string[] = []
  const textChunks: string[] = []

  const pushText = (label: string, val: string) => {
    if (!val) return
    textChunks.push(`${label}: ${val}`)
    const l = label.toLowerCase()
    if (!params.detergent && (/去垢剂|detergent/i.test(l) || DETERGENT_RE.test(val))) {
      params.detergent = /去垢剂|detergent/i.test(l) ? val.slice(0, 60) : (val.match(DETERGENT_RE)?.[0] ?? undefined)
    }
    if (!params.buffer && (/缓冲|buffer/i.test(l) || BUFFER_RE.test(val))) {
      params.buffer = /缓冲|buffer/i.test(l) ? val.slice(0, 80) : (val.match(BUFFER_RE)?.[1] ?? undefined)
    }
    if (!params.gridType && (/载网|grid|制样|mesh/i.test(l) || GRID_RE.test(val))) {
      params.gridType = /载网|grid|制样|mesh/i.test(l) ? val.slice(0, 60) : (val.match(GRID_RE)?.[0] ?? undefined)
    }
    if (!params.host && (/宿主|host|表达系统/i.test(l) || HOST_RE.test(val))) {
      params.host = /宿主|host|表达系统/i.test(l) ? val.slice(0, 40) : (val.match(HOST_RE)?.[0] ?? undefined)
    }
    if (!params.resolutionA && (/分辨率|resolution|fsc/i.test(l) || RES_RE.test(val))) {
      const m = val.match(/(\d+(?:\.\d{1,2})?)/)
      if (m && Number(m[1]) >= 0.8 && Number(m[1]) <= 25) params.resolutionA = m[1]
    }
    if (!params.yieldMgPerL && (/浓度|产率|yield|conc/i.test(l) || CONC_RE.test(val))) {
      params.yieldMgPerL = /浓度|产率|yield|conc/i.test(l) ? val.slice(0, 40) : (val.match(CONC_RE)?.[1] ?? undefined)
    }
    if (!params.purityPct && /纯度|purity/i.test(l)) {
      params.purityPct = val.slice(0, 30)
    }
  }

  // 1. 真实协议：metadata.samples[]
  const metaSamples = Array.isArray(metadata.samples) ? (metadata.samples as unknown[]).map(asRec) : []
  for (const ms of metaSamples) {
    const sname = str(ms.sample_name)
    if (sname && sampleNames.size < 10) sampleNames.add(sname)
    pushText('浓度', str(ms.concentration))
    pushText('样品类型', str(ms.sample_type))
  }

  // 2. 真实协议：content.data.samples.items[]
  const dataSamples = asRec(data.samples)
  const sampleItems = Array.isArray(dataSamples.items) ? (dataSamples.items as unknown[]).map(asRec) : []
  for (const si of sampleItems) {
    const sname = str(si.name)
    if (sname && sampleNames.size < 10) sampleNames.add(sname)
    pushText('缓冲液', str(si.buffer))
    pushText('浓度', str(si.concentration))
    pushText('样品类型', str(si.type))
    if (str(si.notes)) pushText('样品备注', str(si.notes))
  }

  // 3. 真实协议：content.data.cryo_sample_preparation
  const cryoPrep = asRec(data.cryo_sample_preparation)
  if (str(cryoPrep.grid_type)) {
    pushText('载网类型', str(cryoPrep.grid_type))
  }
  const prepSamples = Array.isArray(cryoPrep.samples) ? (cryoPrep.samples as unknown[]).map(asRec) : []
  if (prepSamples.length > 0) {
    const p0 = prepSamples[0]
    const blot = [
      str(p0.type) ? `载网 ${str(p0.type)}` : '',
      str(p0.single_sample_volume) ? `上样 ${str(p0.single_sample_volume)}μL` : '',
      str(p0.blot_time) ? `Blot ${str(p0.blot_time)}s` : '',
      str(p0.blot_force) ? `Force ${str(p0.blot_force)}` : '',
      str(p0.wait_time) ? `Wait ${str(p0.wait_time)}s` : '',
    ].filter(Boolean).join(' · ')
    if (blot) highlights.push(`冷冻制样条件：${blot}`)
    for (const ps of prepSamples) {
      if (str(ps.type)) pushText('载网类型', str(ps.type))
      if (str(ps.concentration)) pushText('制样浓度', str(ps.concentration))
    }
  }

  // 4. 真实协议：content.data.cryo_characterization / data_processing / conclusion
  const cryoChar = asRec(data.cryo_characterization)
  if (str(cryoChar.em_equipment) || str(cryoChar.magnification)) {
    const line = [
      str(cryoChar.em_equipment) ? `电镜 ${str(cryoChar.em_equipment)}` : '',
      str(cryoChar.magnification),
    ].filter(Boolean).join('：')
    if (line) highlights.push(line.slice(0, 160))
  }
  const dataProc = asRec(data.data_processing)
  for (const [k, v] of Object.entries(dataProc)) {
    if (typeof v === 'string' && v.trim()) pushText(k, v.trim())
  }
  const conclusion = data.conclusion
  if (typeof conclusion === 'string' && conclusion.trim()) {
    pushText('结论', conclusion.trim())
    highlights.push(`结论：${conclusion.trim().slice(0, 160)}`)
  } else if (conclusion && typeof conclusion === 'object') {
    const cRec = asRec(conclusion)
    const cText = str(cRec.text) || str(cRec.summary) || str(cRec.content)
    if (cText) {
      pushText('结论', cText)
      highlights.push(`结论：${cText.slice(0, 160)}`)
    }
  }

  // 5. 兼容旧版 content.sections[] 结构
  const sections = Array.isArray(content.sections) ? (content.sections as unknown[]).map(asRec) : []
  for (const sec of sections) {
    const secLabel = str(sec.label)
    const secText = str(sec.text)
    if (secText) {
      pushText(secLabel || '正文', secText)
      if (highlights.length < 5 && secText.length >= 6) {
        highlights.push(`${secLabel ? `${secLabel}：` : ''}${secText.slice(0, 140)}`)
      }
    }
    const fields = Array.isArray(sec.fields) ? (sec.fields as unknown[]).map(asRec) : []
    for (const f of fields) pushText(str(f.label), str(f.value))
    const samples = Array.isArray(sec.samples) ? (sec.samples as unknown[]) : []
    for (const row of samples) {
      if (!Array.isArray(row)) continue
      for (const cellRaw of row) {
        const cell = asRec(cellRaw)
        const lbl = str(cell.label)
        const val = str(cell.value)
        if (!val) continue
        if (/^(name|sample_name|样品名|样品名称)$/i.test(lbl) && val.length >= 2 && sampleNames.size < 10) {
          sampleNames.add(val)
        }
        pushText(lbl, val)
      }
    }
  }

  // 全局兜底正则扫描
  const fullText = [str(item.summary), str(item.related_name), ...textChunks].join('\n')
  if (!params.detergent) params.detergent = fullText.match(DETERGENT_RE)?.[0]
  if (!params.host) params.host = fullText.match(HOST_RE)?.[0]
  if (!params.gridType) params.gridType = fullText.match(GRID_RE)?.[0]
  if (!params.buffer) params.buffer = fullText.match(BUFFER_RE)?.[1]
  if (!params.resolutionA) {
    const rm = fullText.match(RES_RE)
    if (rm && Number(rm[1]) >= 0.8 && Number(rm[1]) <= 25) params.resolutionA = rm[1]
  }
  if (!params.yieldMgPerL) params.yieldMgPerL = fullText.match(CONC_RE)?.[1]
  if (sampleNames.size > 0 && !params.constructRange) {
    params.constructRange = [...sampleNames].slice(0, 4).join(', ')
  }

  return {
    params,
    sampleNames: [...sampleNames],
    highlights: highlights.slice(0, 6),
  }
}

const globalForReportCache = globalThis as unknown as {
  __geniusReportRawCache?: Map<string, { value: unknown; expiresAt: number }>
  __geniusReportRawInflight?: Map<string, Promise<unknown>>
}

const REPORT_CACHE_TTL_MS = 5 * 60_000

/** 拉取单份 Genius 交付报告原始 JSON（带 5 分钟内存缓存 + 并发去重） */
export async function fetchGeniusReportRaw(
  config: GeniusConnConfig,
  reportId: string,
  forceFresh = false,
): Promise<unknown | null> {
  if (!reportId) return null
  const origin = normalizeGeniusBaseUrl(config.baseUrl)
  const key = `${origin}|${config.token?.slice(-8) ?? ''}|${reportId}`
  globalForReportCache.__geniusReportRawCache ??= new Map()
  globalForReportCache.__geniusReportRawInflight ??= new Map()
  const cache = globalForReportCache.__geniusReportRawCache
  const inflight = globalForReportCache.__geniusReportRawInflight

  if (!forceFresh) {
    const hit = cache.get(key)
    if (hit && hit.expiresAt > Date.now()) return hit.value
    const pending = inflight.get(key)
    if (pending) return pending
  }

  const p = (async () => {
    try {
      const headers: Record<string, string> = { Accept: 'application/json' }
      if (config.token) headers.Authorization = `Bearer ${config.token}`
      if (config.cookie) headers.Cookie = config.cookie

      const res = await fetch(`${origin}/api/delivery-reports/${encodeURIComponent(reportId)}`, {
        method: 'GET',
        headers,
        cache: 'no-store',
        signal: AbortSignal.timeout(15_000),
      })
      if (!res.ok) return null
      const json = await res.json().catch(() => null)
      if (!json) return null
      if (cache.size > 150) {
        const oldest = cache.keys().next().value
        if (oldest) cache.delete(oldest)
      }
      cache.set(key, { value: json, expiresAt: Date.now() + REPORT_CACHE_TTL_MS })
      return json
    } catch {
      return null
    } finally {
      inflight.delete(key)
    }
  })()

  inflight.set(key, p)
  return p
}

/** 拉取并深度解析单份 Genius 交付报告详情 */
export async function fetchAndParseGeniusReport(
  config: GeniusConnConfig,
  reportId: string,
): Promise<ParsedGeniusReportDetails | null> {
  const json = await fetchGeniusReportRaw(config, reportId)
  if (!json) return null
  return extractStructuredParamsFromGeniusReport(json)
}
