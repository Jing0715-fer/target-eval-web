/**
 * GET /api/genius/report?id=<reportId>
 * 实时拉取单份 Genius 交付报告详情，归一化为结构化富内容视图模型（样品表、制样条件表、电镜表征图片组、数据处理、结论）。
 */
import { NextResponse } from 'next/server'
import { normalizeGeniusBaseUrl } from '@/lib/genius/client'
import { readGeniusCreds } from '@/lib/genius/creds'
import { sanitizeGeniusImagePath } from '../file/route'

export const dynamic = 'force-dynamic'

function asRec(v: unknown): Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : ''
}

export interface NormalizedGeniusReport {
  id: string
  title: string
  version: string
  author: string
  reportType: string
  status: string
  relatedName: string
  deliveredAt: string
  updatedAt: string
  samples: Array<{
    name: string
    type: string
    concentration: string
    volume: string
    buffer: string
    storageCondition: string
    shippingCondition: string
    notes: string
  }>
  cryoPrep: {
    gridType: string
    introduction: string
    samples: Array<{
      name: string
      type: string
      number: string
      concentration: string
      singleSampleVolume: string
      blotTime: string
      waitTime: string
      blotForce: string
    }>
  } | null
  cryoChar: {
    emEquipment: string
    magnification: string
    imageGroups: Array<{
      title: string
      images: Array<{
        caption: string
        fileName: string
        proxyUrl: string
      }>
    }>
  } | null
  dataProcessing: Array<{ label: string; value: string }>
  conclusion: string
}

export function normalizeGeniusDeliveryReport(body: unknown): NormalizedGeniusReport {
  const root = asRec(body)
  const item = root.data !== undefined && !Array.isArray(root.data) ? asRec(root.data) : root
  const content = asRec(item.content)
  const data = asRec(content.data)
  const meta = asRec(item.metadata)

  const toProxyUrl = (rawUrlOrKey: string): string => {
    const clean = sanitizeGeniusImagePath(rawUrlOrKey)
    return clean ? `/api/genius/file?path=${encodeURIComponent(clean)}` : ''
  }

  // 1. 样品信息表（优先 content.data.samples.items，回退 metadata.samples）
  const dataSamples = asRec(data.samples)
  const sampleItems = Array.isArray(dataSamples.items)
    ? (dataSamples.items as unknown[]).map(asRec)
    : Array.isArray(meta.samples)
      ? (meta.samples as unknown[]).map(asRec)
      : []

  const samples = sampleItems.map(s => ({
    name: str(s.name) || str(s.sample_name),
    type: str(s.type) || str(s.sample_type),
    concentration: str(s.concentration),
    volume: str(s.volume),
    buffer: str(s.buffer),
    storageCondition: str(s.storage_condition),
    shippingCondition: str(s.shipping_condition),
    notes: str(s.notes),
  })).filter(s => s.name)

  // 2. 冷冻制样条件
  const cp = asRec(data.cryo_sample_preparation)
  const cpSamples = Array.isArray(cp.samples)
    ? (cp.samples as unknown[]).map(asRec).map(s => ({
        name: str(s.name),
        type: str(s.type),
        number: str(s.number),
        concentration: str(s.concentration),
        singleSampleVolume: str(s.single_sample_volume),
        blotTime: str(s.blot_time),
        waitTime: str(s.wait_time),
        blotForce: str(s.blot_force),
      })).filter(s => s.name || s.type)
    : []
  const cryoPrep = (str(cp.grid_type) || str(cp.introduction) || cpSamples.length > 0)
    ? {
        gridType: str(cp.grid_type),
        introduction: str(cp.introduction),
        samples: cpSamples,
      }
    : null

  // 3. 电镜表征与图片组（兼容 particle_size_analysis_groups 与顶层 images）
  const cc = asRec(data.cryo_characterization)
  const imageGroups: Array<{ title: string; images: Array<{ caption: string; fileName: string; proxyUrl: string }> }> = []

  const extractImgs = (arr: unknown): Array<{ caption: string; fileName: string; proxyUrl: string }> => {
    if (!Array.isArray(arr)) return []
    return arr.map(asRec).map(img => {
      const rawPath = str(img.oss_key) || str(img.previewUrl) || str(img.url)
      return {
        caption: str(img.caption),
        fileName: str(img.originalFileName) || str(img.fileName),
        proxyUrl: toProxyUrl(rawPath),
      }
    }).filter(i => i.proxyUrl)
  }

  const groupsRaw = Array.isArray(cc.particle_size_analysis_groups) ? (cc.particle_size_analysis_groups as unknown[]).map(asRec) : []
  for (const g of groupsRaw) {
    const imgs = extractImgs(g.images)
    if (imgs.length > 0) {
      imageGroups.push({ title: str(g.title) || '电镜表征图', images: imgs })
    }
  }
  const prepImgs = extractImgs(cp.images)
  if (prepImgs.length > 0) {
    imageGroups.push({ title: '冷冻制样图', images: prepImgs })
  }
  const negStain = asRec(data.negative_staining)
  const negImgs = extractImgs(negStain.images)
  if (negImgs.length > 0) {
    imageGroups.push({ title: '负染电镜图', images: negImgs })
  }

  const cryoChar = (str(cc.em_equipment) || str(cc.magnification) || imageGroups.length > 0)
    ? {
        emEquipment: str(cc.em_equipment),
        magnification: str(cc.magnification),
        imageGroups,
      }
    : null

  // 4. 数据处理指标
  const dp = asRec(data.data_processing)
  const dataProcessing: Array<{ label: string; value: string }> = []
  for (const [k, v] of Object.entries(dp)) {
    if (typeof v === 'string' && v.trim()) {
      dataProcessing.push({ label: k, value: v.trim() })
    } else if (typeof v === 'number' && Number.isFinite(v)) {
      dataProcessing.push({ label: k, value: String(v) })
    }
  }

  // 5. 结论
  let conclusion = ''
  if (typeof data.conclusion === 'string') {
    conclusion = data.conclusion.trim()
  } else if (data.conclusion && typeof data.conclusion === 'object') {
    const cRec = asRec(data.conclusion)
    conclusion = str(cRec.text) || str(cRec.summary) || str(cRec.content)
  }

  return {
    id: str(item.id),
    title: str(item.title) || 'Genius 交付报告',
    version: str(item.version) || 'v1.0',
    author: str(item.author),
    reportType: str(item.report_type),
    status: str(item.status) || 'draft',
    relatedName: str(item.related_name),
    deliveredAt: str(item.delivered_at || item.completed_at).slice(0, 10),
    updatedAt: str(item.updated_at || item.created_at).slice(0, 10),
    samples,
    cryoPrep,
    cryoChar,
    dataProcessing,
    conclusion,
  }
}

export async function GET(req: Request) {
  try {
    const creds = await readGeniusCreds()
    if (!creds) {
      return NextResponse.json({ ok: false, needConfig: true, error: '尚未配置 Genius 凭据' }, { status: 400 })
    }
    const { searchParams } = new URL(req.url)
    const id = searchParams.get('id')?.trim() || ''
    if (!id) {
      return NextResponse.json({ ok: false, error: '缺少报告 id' }, { status: 400 })
    }

    const origin = normalizeGeniusBaseUrl(creds.baseUrl)
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (creds.token) headers.Authorization = `Bearer ${creds.token}`
    if (creds.cookie) headers.Cookie = creds.cookie

    const res = await fetch(`${origin}/api/delivery-reports/${encodeURIComponent(id)}`, {
      method: 'GET',
      headers,
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
    })
    if (!res.ok) {
      return NextResponse.json({ ok: false, error: `拉取交付报告失败 (HTTP ${res.status})` }, { status: res.status })
    }
    const json = await res.json().catch(() => null)
    if (!json) {
      return NextResponse.json({ ok: false, error: '交付报告返回格式异常' }, { status: 502 })
    }
    const report = normalizeGeniusDeliveryReport(json)
    return NextResponse.json({ ok: true, report })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '拉取交付报告异常' },
      { status: 500 },
    )
  }
}
