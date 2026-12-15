/**
 * Genius LIMS 只读数据拉取客户端（参考 genius-lims-panorama）。
 * 支持：
 * - 连接测试（/api/experiment-record-administrators/me + /api/services）
 * - 服务/实验项目搜索（/api/services）
 * - CRM 线索与可行性评估搜索（/api/crm/leads）
 * - 单服务详情链拉取（workflow-summary / preparation / feeds / delivery-reports）
 */
import type { ProjectStageKey } from '@/lib/projects/constants'

export interface GeniusConnConfig {
  baseUrl: string
  token?: string
  cookie?: string
}

export interface GeniusServiceSummary {
  serviceId: string
  orderId: string
  code: string
  name: string
  status: string
  customer: string
  owner: string
  sampleCount: number
  updatedAt: string
  suggestedStage: ProjectStageKey
}

export interface GeniusLeadSummary {
  leadId: string
  organization: string
  contactName: string
  statusName: string
  isWon: boolean
  services: string[]
  owners: string[]
  uniprots: string[]
  feasibilityCount: number
  feasibilityExcerpt: string
  updatedAt: string
}

export interface GeniusServiceBundle {
  serviceId: string
  orderId: string
  code: string
  name: string
  status: string
  customer: string
  owner: string
  suggestedStage: ProjectStageKey
  workflowStageLabel: string
  progressPct: number | null
  preparationSummary: string
  feeds: Array<{
    id: string
    message: string
    actor: string
    createdAt: string
  }>
  reports: Array<{
    id: string
    title: string
    reportType: string
    status: string
    version: string
    deliveredAt: string
    summary: string
    fileUrl: string
  }>
}

function asRecord(v: unknown): Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : ''
}

function pick(obj: unknown, keys: string[]): unknown {
  const rec = asRecord(obj)
  for (const k of keys) {
    const v = rec[k]
    if (v !== null && v !== undefined && v !== '') return v
  }
  return undefined
}

function extractList(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload
  const rec = asRecord(payload)
  for (const k of ['services', 'items', 'orders', 'reports', 'data', 'list', 'rows', 'records', 'results']) {
    if (Array.isArray(rec[k])) return rec[k] as unknown[]
  }
  const inner = asRecord(rec.data)
  for (const k of ['items', 'services', 'list', 'rows', 'records']) {
    if (Array.isArray(inner[k])) return inner[k] as unknown[]
  }
  return []
}

function unwrapDetail(body: unknown): Record<string, unknown> {
  const rec = asRecord(body)
  if (rec.data !== undefined) return asRecord(rec.data)
  if (rec.item !== undefined) return asRecord(rec.item)
  return rec
}

export function normalizeGeniusBaseUrl(raw: string): string {
  const trimmed = raw.trim()
  const u = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`)
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error('仅支持 http:// 或 https:// 协议的 Genius 地址')
  }
  return u.origin
}

async function geniusGet(config: GeniusConnConfig, apiPath: string, timeoutMs = 15_000): Promise<{ ok: boolean; status: number; body: unknown; error?: string }> {
  const origin = normalizeGeniusBaseUrl(config.baseUrl)
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (config.token) headers.Authorization = `Bearer ${config.token}`
  if (config.cookie) headers.Cookie = config.cookie

  try {
    const res = await fetch(`${origin}${apiPath}`, {
      method: 'GET',
      headers,
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    })
    const text = await res.text()
    let json: unknown = null
    try {
      json = text ? JSON.parse(text) : null
    } catch {
      /* non-json */
    }
    if (json === null && text.includes('<!DOCTYPE')) {
      return { ok: false, status: res.status, body: null, error: '返回了 HTML 登录页，请检查 Base URL 或更新 Token/Cookie' }
    }
    return {
      ok: res.ok && json !== null,
      status: res.status,
      body: json,
      error: res.ok ? undefined : `HTTP ${res.status}: ${text.slice(0, 160)}`,
    }
  } catch (e) {
    return {
      ok: false,
      status: 0,
      body: null,
      error: e instanceof Error ? e.message : '网络请求失败',
    }
  }
}

/** 将 Genius 服务名与状态映射为本地 ProjectStageKey */
export function mapGeniusToProjectStage(name: string, statusRaw: string): ProjectStageKey {
  const st = statusRaw.toLowerCase()
  if (['delivered', 'delivered_confirmed', 'archived'].includes(st)) return 'delivered'
  if (['paused', 'suspended', 'on_hold', 'cancelled', 'canceled'].includes(st)) return 'paused'
  if (['completed', 'done', 'finished', 'approved'].includes(st)) return 'structure_solved'
  if (/数据采集|数据收集|data_collection|krios/i.test(name)) return 'data_collection'
  if (/制样|冷冻|负染|cryo|negative|grid|survey|结晶/i.test(name)) return 'cryoem_grid'
  if (/纯化|sec|亲和/i.test(name)) return 'purification'
  if (/表达|克隆|构建|express/i.test(name)) return 'expression'
  if (['pending', 'draft', 'created', 'waiting'].includes(st)) return 'contracted'
  return 'expression'
}

const UNIPROT_RE = /\b([OPQ][0-9][A-Z0-9]{3}[0-9]|[A-NR-Z][0-9](?:[A-Z][A-Z0-9]{2}[0-9]){1,2})\b/g

function extractUniprotsFromText(text: string): string[] {
  const found = new Set<string>()
  for (const m of text.matchAll(UNIPROT_RE)) {
    found.add(m[1].toUpperCase())
    if (found.size >= 8) break
  }
  return [...found]
}

/** 测试 Genius LIMS 连接与凭据有效性 */
export async function testGeniusConnection(config: GeniusConnConfig): Promise<{
  ok: boolean
  profileName?: string
  organization?: string
  serviceCount?: number
  error?: string
}> {
  const [meRes, svcRes] = await Promise.all([
    geniusGet(config, '/api/experiment-record-administrators/me', 12_000),
    geniusGet(config, '/api/services?size=1&page=1', 12_000),
  ])
  if (!meRes.ok && !svcRes.ok) {
    return { ok: false, error: meRes.error || svcRes.error || '无法连接 Genius LIMS，请检查地址与凭据' }
  }
  const me = meRes.ok ? unwrapDetail(meRes.body) : {}
  const svcMeta = asRecord(svcRes.body)
  const total = typeof svcMeta.total === 'number' ? svcMeta.total : extractList(svcRes.body).length
  return {
    ok: true,
    profileName: str(pick(me, ['name', 'username', 'display_name', 'full_name'])) || 'Genius 用户',
    organization: str(pick(me, ['organization', 'org_name', 'department'])) || '',
    serviceCount: total,
  }
}

/** 搜索 Genius LIMS 服务/实验项目（最多拉取前 3 页 = 300 条并按关键词过滤） */
export async function searchGeniusServices(config: GeniusConnConfig, q = ''): Promise<GeniusServiceSummary[]> {
  const rows: unknown[] = []
  for (let page = 1; page <= 3; page++) {
    const res = await geniusGet(config, `/api/services?size=100&page=${page}`, 18_000)
    if (!res.ok) {
      if (page === 1) throw new Error(res.error || '拉取 Genius 服务列表失败')
      break
    }
    const items = extractList(res.body)
    rows.push(...items)
    const total = typeof asRecord(res.body).total === 'number' ? Number(asRecord(res.body).total) : rows.length
    if (items.length === 0 || rows.length >= total) break
  }

  const normalized: GeniusServiceSummary[] = []
  for (const item of rows) {
    const rec = asRecord(item)
    const svc = rec.service !== undefined ? asRecord(rec.service) : rec
    const orders = Array.isArray(rec.orders) ? (rec.orders as unknown[]).map(asRecord) : []
    const firstOrder = orders[0] ?? {}
    const serviceId = str(pick(svc, ['id', 'uid', 'service_id']))
    if (!serviceId) continue
    const orderId = str(pick(firstOrder, ['id', 'order_id']))
    const code = str(pick(svc, ['code', 'service_code', 'project_code'])) || str(pick(firstOrder, ['order_no', 'order_code'])) || serviceId.slice(0, 8)
    const name = str(pick(svc, ['name', 'title', 'service_name', 'template_name'])) || `Genius 服务 ${code}`
    const status = str(pick(svc, ['status', 'state'])) || 'working'
    const customer = str(pick(svc, ['customer', 'customer_name', 'client_name', 'organization'])) || str(pick(firstOrder, ['customer', 'customer_name']))
    const owner = str(pick(svc, ['owner', 'owner_name', 'leader_name', 'operator']))
    const sampleCount = Number(pick(svc, ['sample_count', 'samples_count'])) || 0
    const updatedAt = str(pick(svc, ['updated_at', 'updatedAt', 'created_at']))

    normalized.push({
      serviceId,
      orderId,
      code,
      name,
      status,
      customer,
      owner,
      sampleCount,
      updatedAt,
      suggestedStage: mapGeniusToProjectStage(name, status),
    })
  }

  const needle = q.trim().toLowerCase()
  const filtered = needle
    ? normalized.filter(s =>
        `${s.code} ${s.name} ${s.customer} ${s.owner} ${s.status}`.toLowerCase().includes(needle),
      )
    : normalized
  return filtered.slice(0, 80)
}

/** 搜索 Genius CRM 客户线索（含上游可行性评估与 UniProt 提取） */
export async function searchGeniusLeads(config: GeniusConnConfig, q = ''): Promise<GeniusLeadSummary[]> {
  const res = await geniusGet(config, '/api/crm/leads?size=100&page=1', 18_000)
  if (!res.ok) {
    throw new Error(res.error || '拉取 Genius CRM 线索失败（可能无 CRM 权限）')
  }
  const items = extractList(res.body).map(asRecord)
  const out: GeniusLeadSummary[] = []
  for (const lead of items) {
    const leadId = str(lead.id)
    if (!leadId) continue
    const org = str(asRecord(lead.organization).name)
    const contactName = str(lead.contact_name) || str(asRecord(lead.contact).name)
    const statusRec = asRecord(lead.status)
    const statusName = str(statusRec.name) || str(statusRec.code) || '跟进中'
    const isWon = statusRec.is_won === true
    const services = (Array.isArray(lead.services) ? lead.services : [])
      .map(s => str(asRecord(s).name))
      .filter(Boolean)
    const owners = (Array.isArray(lead.users) ? lead.users : [])
      .map(u => str(asRecord(asRecord(u).user).full_name))
      .filter(Boolean)
    const feas = (Array.isArray(lead.feasibility_studies) ? lead.feasibility_studies : []).map(asRecord)
    const allFeasText = feas.map(f => str(f.content)).filter(Boolean).join('\n')
    const uniprots = extractUniprotsFromText(`${allFeasText} ${str(lead.remark)}`)
    out.push({
      leadId,
      organization: org,
      contactName,
      statusName,
      isWon,
      services: services.slice(0, 5),
      owners: owners.slice(0, 3),
      uniprots,
      feasibilityCount: feas.length,
      feasibilityExcerpt: allFeasText.slice(0, 500),
      updatedAt: str(lead.updated_at) || str(lead.created_at),
    })
  }

  const needle = q.trim().toLowerCase()
  return (needle
    ? out.filter(l =>
        `${l.organization} ${l.contactName} ${l.services.join(' ')} ${l.uniprots.join(' ')} ${l.feasibilityExcerpt}`
          .toLowerCase()
          .includes(needle),
      )
    : out
  ).slice(0, 60)
}

/** 拉取单个 Genius 服务的完整详情链（工作流 + 制样准备 + 实验动态 feeds + 交付报告） */
export async function fetchGeniusServiceBundle(
  config: GeniusConnConfig,
  serviceId: string,
  orderId = '',
  fallbackMeta?: Partial<GeniusServiceSummary>,
): Promise<GeniusServiceBundle> {
  const sid = encodeURIComponent(serviceId)
  const oid = orderId ? encodeURIComponent(orderId) : ''

  const [wfRes, prepRes, feedsRes, reportsRes] = await Promise.all([
    geniusGet(config, `/api/sample-experiments/services/${sid}/workflow-summary`, 15_000),
    geniusGet(config, `/api/sample-experiments/services/${sid}/preparation`, 15_000),
    geniusGet(
      config,
      oid ? `/api/orders/${oid}/services/${sid}/feeds` : `/api/services/${sid}/feeds`,
      15_000,
    ),
    geniusGet(config, `/api/delivery-reports/?related_id=${sid}`, 15_000),
  ])

  const wf = wfRes.ok ? unwrapDetail(wfRes.body) : {}
  const prep = prepRes.ok ? unwrapDetail(prepRes.body) : {}
  const feedRows = feedsRes.ok ? extractList(feedsRes.body).map(asRecord) : []
  const reportRows = reportsRes.ok ? extractList(reportsRes.body).map(asRecord) : []

  const wfStage = str(pick(wf, ['current_stage', 'currentStage', 'mode']))
  const wfPctRaw = pick(wf, ['progress_pct', 'progressPct', 'progress'])
  const progressPct = typeof wfPctRaw === 'number' && Number.isFinite(wfPctRaw) ? wfPctRaw : null
  const wfOwner = str(pick(wf, ['owner_name', 'ownerName']))

  const prepLines: string[] = []
  const prepMethod = str(pick(prep, ['method', 'preparation_method']))
  const prepSamples = pick(prep, ['sample_count', 'sampleCount'])
  if (prepMethod) prepLines.push(`制样/实验方法：${prepMethod}`)
  if (prepSamples !== undefined) prepLines.push(`样品数量：${prepSamples}`)
  const prepFields = Array.isArray(prep.fields) ? (prep.fields as unknown[]).map(asRecord) : []
  for (const f of prepFields.slice(0, 10)) {
    const lbl = str(f.label)
    const val = str(f.value)
    if (lbl && val) prepLines.push(`${lbl}：${val}`)
  }

  const feeds = feedRows.slice(0, 20).map(f => ({
    id: str(pick(f, ['id', 'uid'])) || Math.random().toString(36).slice(2, 8),
    message: str(pick(f, ['message', 'content', 'description', 'title', 'remark'])),
    actor: str(pick(f, ['actor', 'creator_name', 'operator', 'user_name'])) || str(asRecord(f.user).full_name),
    createdAt: str(pick(f, ['created_at', 'createdAt'])).slice(0, 10),
  })).filter(f => f.message)

  const origin = normalizeGeniusBaseUrl(config.baseUrl)
  const reports = reportRows.slice(0, 20).map(r => {
    const rid = str(pick(r, ['id', 'uid']))
    const files = Array.isArray(r.files) ? (r.files as unknown[]).map(asRecord) : []
    const firstFileUrl = str(pick(files[0], ['url', 'download_url']))
    return {
      id: rid,
      title: str(pick(r, ['title', 'name', 'report_no'])) || `Genius 交付报告 ${rid.slice(0, 8)}`,
      reportType: str(pick(r, ['report_type', 'reportType'])),
      status: str(pick(r, ['status', 'state'])) || 'delivered',
      version: `v${str(pick(r, ['version'])) || '1.0'}`,
      deliveredAt: str(pick(r, ['delivered_at', 'deliveredAt', 'created_at'])).slice(0, 10),
      summary: str(pick(r, ['summary', 'notes', 'remark'])),
      fileUrl: firstFileUrl || (rid ? `${origin}/api/delivery-reports/${encodeURIComponent(rid)}` : ''),
    }
  })

  const name = fallbackMeta?.name || str(pick(prep, ['experiment_title', 'order_title'])) || `Genius 项目 ${serviceId.slice(0, 8)}`
  const status = fallbackMeta?.status || 'working'

  return {
    serviceId,
    orderId,
    code: fallbackMeta?.code || serviceId.slice(0, 8),
    name,
    status,
    customer: fallbackMeta?.customer || '',
    owner: fallbackMeta?.owner || wfOwner || '',
    suggestedStage: mapGeniusToProjectStage(`${name} ${wfStage}`, status),
    workflowStageLabel: wfStage,
    progressPct,
    preparationSummary: prepLines.join('；'),
    feeds,
    reports,
  }
}
