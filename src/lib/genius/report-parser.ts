/**
 * Genius LIMS 交付报告深度结构化解析器（Phase 7）。
 * 参考 genius-lims-panorama 的 DeliveryReportContent（sections[].fields / sections[].samples），
 * 自动从 Genius 报告详情中提取结构生物学实验参数（去垢剂、缓冲液、载网、分辨率、产率/浓度、表达宿主、样品名）
 * 并直接回填至 ProjectMilestone.paramsJson，供项目追踪与知识库精准检索。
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
const GRID_RE = /\b(Quantifoil|UltrAuFoil|Lacey|C-flat|Au\s*R?\d\.\d\/\d\.\d|R1\.2\/1\.3|R2\/1|R2\/2|300\s*mesh|200\s*mesh|Graphene|GO)\b/i
const RES_RE = /(\d+(?:\.\d{1,2})?)\s*(?:Å|A\b|埃)/i
const CONC_RE = /(\d+(?:\.\d{1,2})?\s*(?:mg\/mL|mg\/L|μM|uM))/i
const BUFFER_RE = /(\d+\s*mM\s*(?:HEPES|Tris|PBS|MES|MOPS|NaPi|Phosphate)[^;。\n]{0,60})/i

/** 从 Genius 报告详情 JSON 中提取结构化实验参数与要点 */
export function extractStructuredParamsFromGeniusReport(body: unknown): ParsedGeniusReportDetails {
  const root = asRec(body)
  const item = root.data !== undefined ? asRec(root.data) : root.item !== undefined ? asRec(root.item) : root
  const content = asRec(item.content)
  const sections = Array.isArray(content.sections) ? (content.sections as unknown[]).map(asRec) : []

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
      params.gridType = /载网|grid/i.test(l) ? val.slice(0, 60) : (val.match(GRID_RE)?.[0] ?? undefined)
    }
    if (!params.host && (/宿主|host|表达系统/i.test(l) || HOST_RE.test(val))) {
      params.host = /宿主|host/i.test(l) ? val.slice(0, 40) : (val.match(HOST_RE)?.[0] ?? undefined)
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

  for (const sec of sections) {
    const secLabel = str(sec.label)
    const secText = str(sec.text)
    if (secText) {
      pushText(secLabel || '正文', secText)
      if (highlights.length < 4 && secText.length >= 6) {
        highlights.push(`${secLabel ? `${secLabel}：` : ''}${secText.slice(0, 140)}`)
      }
    }
    const fields = Array.isArray(sec.fields) ? (sec.fields as unknown[]).map(asRec) : []
    for (const f of fields) {
      pushText(str(f.label), str(f.value))
    }
    const samples = Array.isArray(sec.samples) ? (sec.samples as unknown[]) : []
    for (const row of samples) {
      if (!Array.isArray(row)) continue
      for (const cellRaw of row) {
        const cell = asRec(cellRaw)
        const lbl = str(cell.label)
        const val = str(cell.value)
        if (!val) continue
        if (/^(name|sample_name|样品名|样品名称)$/i.test(lbl) && val.length >= 2 && sampleNames.size < 8) {
          sampleNames.add(val)
        }
        pushText(lbl, val)
      }
    }
  }

  // 全局兜底正则扫描
  const fullText = [str(item.summary), ...textChunks].join('\n')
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
    params.constructRange = [...sampleNames].slice(0, 3).join(', ')
  }

  return {
    params,
    sampleNames: [...sampleNames],
    highlights,
  }
}

/** 拉取并深度解析单份 Genius 交付报告详情 */
export async function fetchAndParseGeniusReport(
  config: GeniusConnConfig,
  reportId: string,
): Promise<ParsedGeniusReportDetails | null> {
  if (!reportId) return null
  try {
    const origin = normalizeGeniusBaseUrl(config.baseUrl)
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (config.token) headers.Authorization = `Bearer ${config.token}`
    if (config.cookie) headers.Cookie = config.cookie

    const res = await fetch(`${origin}/api/delivery-reports/${encodeURIComponent(reportId)}`, {
      method: 'GET',
      headers,
      cache: 'no-store',
      signal: AbortSignal.timeout(12_000),
    })
    if (!res.ok) return null
    const json = await res.json().catch(() => null)
    if (!json) return null
    return extractStructuredParamsFromGeniusReport(json)
  } catch {
    return null
  }
}
