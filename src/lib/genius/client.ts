/**
 * Genius LIMS 只读数据拉取客户端（基于真实 Genius API 协议优化）。
 *
 * 核心数据层级：
 * 1. /api/users/me — 当前登录用户信息（姓名、邮箱、群组角色）
 * 2. /api/experiment-projects — 研发/实验项目（含 code RP...、targets[]/UniProt/表达载体/宿主/序列、客户、进度、关联实验）
 * 3. /api/services — 实验服务单（支持服务端 ?keyword=...&status=... 搜索，含 orders[0] 合同/客户/联系人、nodes[] 节点与交付物）
 * 4. /api/orders — 合同订单（支持服务端 ?search=...&status=... 搜索，聚合多个实验服务）
 * 5. /api/crm/leads — CRM 客户线索（支持服务端 ?keyword=... 搜索，含可行性评估与 UniProt 提取）
 * 6. 单服务详情链：/api/orders/{oid} + /api/sample-experiments/services/{sid}/workflow-summary
 *    + /api/sample-experiments/services/{sid}/preparation + /api/orders/{oid}/services/{sid}/feeds
 *    + /api/delivery-reports/?related_id={sid}
 */
import type { ProjectStageKey } from '@/lib/projects/constants'

export interface GeniusConnConfig {
  baseUrl: string
  token?: string
  cookie?: string
}

export interface GeniusTargetDetail {
  id: string
  name: string
  uniprotId: string
  proteinType: string
  expressionSystem: string
  expressionVector: string
  expressionSequence: string
  isPrimary: boolean
}

export interface GeniusExperimentProjectSummary {
  id: string
  code: string
  name: string
  projectType: string // protein | electron_microscopy | ...
  businessType: string // self_developed | commercial | ...
  status: string
  customerOrg: string
  customerName: string
  creatorName: string
  scientistNames: string[]
  startDate: string
  endDate: string
  progressPercent: number
  experimentCount: number
  targetCount: number
  targetResolutionA: number | null
  emMethods: string[]
  emResearchObject: string
  primaryTarget: GeniusTargetDetail | null
  updatedAt: string
  suggestedStage: ProjectStageKey
}

export interface GeniusExperimentProjectBundle extends GeniusExperimentProjectSummary {
  notes: string
  targets: GeniusTargetDetail[]
  linkedServices: Array<{
    serviceId: string
    orderId: string
    serviceCode: string
    serviceName: string
    status: string
    contractNo: string
    customerOrg: string
    customerName: string
  }>
  serviceBundles: GeniusServiceBundle[]
}

export interface GeniusServiceSummary {
  serviceId: string
  orderId: string
  code: string
  contractNo: string
  name: string
  category: string
  status: string
  customer: string
  contactName: string
  owner: string
  orderUsers: string[]
  sampleCount: number
  samples: Array<{
    sampleCode: string
    sampleName: string
    sampleType: string
    concentration: string
    molecularWeight: string
    bufferComposition: string
  }>
  nodeCount: number
  experimentProjectId: string
  experimentProjectCode: string
  experimentProjectName: string
  updatedAt: string
  suggestedStage: ProjectStageKey
}

export interface GeniusLeadAttachment {
  id: string
  fileName: string
  filePath: string
  fileSize: number
  fileExtension: string
  source: 'lead' | 'feasibility'
  isEvalForm: boolean
  uploadedAt: string
}

export interface GeniusLeadSummary {
  leadId: string
  organization: string
  contactName: string
  statusCode: string
  statusName: string
  isWon: boolean
  services: string[]
  owners: string[]
  uniprots: string[]
  feasibilityCount: number
  feasibilityExcerpt: string
  remark: string
  attachments: GeniusLeadAttachment[]
  hasEvalForm: boolean
  updatedAt: string
}

export interface GeniusSampleInfo {
  sampleCode: string
  sampleName: string
  sampleType: string
  concentration: string
  volume: string
  molecularWeight: string
  bufferComposition: string
  preFreezeStorage: string
  longTermStorage: string
  technicalGoal: string
}

export interface GeniusDeliverableAttachment {
  id: string
  fileName: string
  filePath: string
  fileSize: number
  fileType: string
  fileExtension: string
  uploadedAt: string
}

export interface GeniusContractSummary {
  id: string
  contractNo: string
  companyName: string
  unitName: string
  customerName: string
  salesName: string
  operatorNames: string[]
  totalAmount: string
  currency: string
  signDateStart: string
  signDateEnd: string
  status: string
  serviceTypes: string
  notes: string
}

export interface GeniusMolecularSieveRecord {
  id: string
  title: string
  columnType: string
  buffer: string
  flowRate: string
  peakSummary: string
  recordedAt: string
  attachments: GeniusDeliverableAttachment[]
}

export interface GeniusServiceNode {
  id: string
  name: string
  status: string
  cycleDescription: string
  cycleDays: number | null
  cycleIsWorkdays: boolean
  startedAt: string
  endedAt: string
  deadline: string
  plannedStartDate: string
  plannedDueDate: string
  actualStartDate: string
  actualDeliveredDate: string
  varianceDays: number | null // <0 提前，0 按期，>0 延期
  deliverables: Array<{
    id: string
    name: string
    status: string
    category: string
    description: string
    submittedAt: string
    attachmentCount: number
    attachments: GeniusDeliverableAttachment[]
    updatedAt: string
  }>
}

export interface GeniusServiceBundle {
  serviceId: string
  orderId: string
  code: string
  contractNo: string
  name: string
  category: string
  status: string
  customer: string
  contactName: string
  owner: string
  experimentProjectId: string
  experimentProjectCode: string
  suggestedStage: ProjectStageKey
  workflowStageLabel: string
  progressPct: number | null
  preparationSummary: string
  samples: GeniusSampleInfo[]
  nodes: GeniusServiceNode[]
  contract: GeniusContractSummary | null
  molecularSieveRecords: GeniusMolecularSieveRecord[]
  cryoReports: Array<{
    id: string
    prepDate: string
    experimenter: string
    boxCount: number
    sampleCount: number
  }>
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
  if (rec.data !== undefined && typeof rec.data === 'object' && rec.data !== null && !Array.isArray(rec.data)) {
    return asRecord(rec.data)
  }
  if (rec.item !== undefined && typeof rec.item === 'object' && rec.item !== null && !Array.isArray(rec.item)) {
    return asRecord(rec.item)
  }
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

/* ---------------- 进程级短期 TTL 缓存 + 并发去重 + 有界并发池 ---------------- */

interface GeniusCacheEntry {
  value: unknown
  expiresAt: number
}

const globalForGeniusCache = globalThis as unknown as {
  __geniusApiCache?: Map<string, GeniusCacheEntry>
  __geniusApiInflight?: Map<string, Promise<unknown>>
}

function getGeniusApiCache() {
  globalForGeniusCache.__geniusApiCache ??= new Map()
  return globalForGeniusCache.__geniusApiCache
}

function getGeniusApiInflight() {
  globalForGeniusCache.__geniusApiInflight ??= new Map()
  return globalForGeniusCache.__geniusApiInflight
}

/** 清除 Genius 只读响应缓存（凭据更新/清除或强制刷新时调用） */
export function clearGeniusApiCache(): void {
  globalForGeniusCache.__geniusApiCache?.clear()
  globalForGeniusCache.__geniusApiInflight?.clear()
}

function geniusCacheKey(config: GeniusConnConfig, scope: string): string {
  const authSig = `${config.token?.slice(-8) ?? ''}:${config.cookie?.slice(-8) ?? ''}`
  return `${normalizeGeniusBaseUrl(config.baseUrl)}|${authSig}|${scope}`
}

async function withGeniusCache<T>(
  key: string,
  ttlMs: number,
  loader: () => Promise<T>,
  forceFresh = false,
): Promise<T> {
  const cache = getGeniusApiCache()
  const now = Date.now()
  if (!forceFresh) {
    const hit = cache.get(key)
    if (hit && hit.expiresAt > now) {
      return hit.value as T
    }
    const inflight = getGeniusApiInflight().get(key)
    if (inflight) {
      return inflight as Promise<T>
    }
  }

  const p = loader()
    .then(value => {
      if (cache.size > 400) {
        for (const [k, v] of cache) {
          if (v.expiresAt <= Date.now()) cache.delete(k)
        }
        if (cache.size > 400) {
          const oldest = cache.keys().next().value
          if (oldest) cache.delete(oldest)
        }
      }
      cache.set(key, { value, expiresAt: Date.now() + ttlMs })
      return value
    })
    .finally(() => {
      getGeniusApiInflight().delete(key)
    })

  getGeniusApiInflight().set(key, p)
  return p
}

/** 有界并发映射：避免串行 await 循环拖慢批量拉取/同步，同时保护上游 Genius 与本地 SQLite */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return []
  const limit = Math.max(1, Math.min(concurrency, items.length))
  const results = new Array<R>(items.length)
  let nextIdx = 0

  async function runWorker() {
    while (true) {
      const idx = nextIdx++
      if (idx >= items.length) break
      results[idx] = await worker(items[idx], idx)
    }
  }

  await Promise.all(Array.from({ length: limit }, () => runWorker()))
  return results
}

async function geniusGet(
  config: GeniusConnConfig,
  apiPath: string,
  timeoutMs = 15_000,
): Promise<{ ok: boolean; status: number; body: unknown; error?: string }> {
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

/** 将 Genius 服务名、类型与状态映射为本地 ProjectStageKey */
export function mapGeniusToProjectStage(name: string, statusRaw: string): ProjectStageKey {
  const st = statusRaw.toLowerCase()
  if (['delivered', 'delivered_confirmed', 'archived'].includes(st)) return 'delivered'
  if (['paused', 'suspended', 'on_hold', 'cancelled', 'canceled'].includes(st)) return 'paused'
  if (['completed', 'done', 'finished', 'approved'].includes(st)) return 'structure_solved'
  if (/数据采集|数据收集|data_collection|krios|解析|重构/i.test(name)) return 'data_collection'
  if (/制样|冷冻|负染|cryo|negative|grid|survey|结晶|电镜|表征|direct_cryo/i.test(name)) return 'cryoem_grid'
  if (/纯化|sec|亲和|分子筛/i.test(name)) return 'purification'
  if (/表达|克隆|构建|express|protein|蛋白/i.test(name)) return 'expression'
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

function parseTargetDetail(raw: unknown): GeniusTargetDetail | null {
  const rec = asRecord(raw)
  const name = str(rec.name)
  const uniprotId = str(rec.uniprot_id).toUpperCase()
  if (!name && !uniprotId) return null
  return {
    id: str(rec.id),
    name: name || uniprotId,
    uniprotId,
    proteinType: str(rec.protein_type),
    expressionSystem: str(rec.expression_system),
    expressionVector: str(rec.expression_vector),
    expressionSequence: str(rec.expression_sequence),
    isPrimary: rec.is_primary === true,
  }
}

function extractOwnerFromUsers(serviceUsers: unknown, orderUsers: unknown): string {
  const sList = Array.isArray(serviceUsers) ? serviceUsers.map(asRecord) : []
  for (const u of sList) {
    const name = str(u.full_name) || str(asRecord(u.user).full_name) || str(u.name)
    if (name) return name
  }
  const oList = Array.isArray(orderUsers) ? orderUsers.map(asRecord) : []
  // 优先选择内部运营/科学家/销售，而非客户本人
  for (const prefRole of ['operations', 'scientist', 'operator', 'pm', 'sales']) {
    const hit = oList.find(u => str(u.role).toLowerCase() === prefRole && str(u.full_name))
    if (hit) return str(hit.full_name)
  }
  const emp = oList.find(u => str(u.user_type) === 'employee' && str(u.full_name))
  return emp ? str(emp.full_name) : ''
}

function normalizeServiceItem(item: unknown): GeniusServiceSummary | null {
  const rec = asRecord(item)
  const svc = rec.service !== undefined ? asRecord(rec.service) : rec
  const orders = Array.isArray(rec.orders) ? (rec.orders as unknown[]).map(asRecord) : []
  const firstOrder = orders[0] ?? {}
  const expProj = asRecord(svc.experiment_project)
  const internalProj = asRecord(svc.internal_project ?? rec.internal_project)

  const serviceId = str(pick(svc, ['id', 'uid', 'service_id']))
  if (!serviceId) return null

  const orderId = str(pick(firstOrder, ['order_id', 'id']))
  const contractNo = str(pick(firstOrder, ['contract_no', 'order_no', 'order_code']))
  const code = str(pick(svc, ['service_code', 'code', 'project_code'])) || contractNo || serviceId.slice(0, 8)
  const rawName = str(pick(svc, ['name', 'title', 'service_name', 'template_name']))
  const epName = str(expProj.name)
  const name = rawName || epName || `Genius 服务 ${code}`
  const category = str(svc.category)
  const status = str(pick(svc, ['status', 'state'])) || 'working'

  const contactOrg = str(pick(firstOrder, ['contact_org', 'organization', 'customer_org', 'customer_name']))
  const contactName = str(pick(firstOrder, ['contact_name', 'customer']))
  const internalTitle = str(internalProj.title)
  const customer = contactOrg || contactName || internalTitle || str(pick(svc, ['customer', 'customer_name', 'client_name']))

  const owner =
    extractOwnerFromUsers(svc.service_users, firstOrder.users)
    || str(pick(svc, ['owner', 'owner_name', 'leader_name', 'operator']))

  const orderUserSet = new Set<string>()
  for (const u of (Array.isArray(svc.service_users) ? svc.service_users : []).map(asRecord)) {
    const n = str(u.full_name) || str(asRecord(u.user).full_name) || str(u.name)
    if (n) orderUserSet.add(n)
  }
  for (const u of (Array.isArray(firstOrder.users) ? firstOrder.users : []).map(asRecord)) {
    if (str(u.user_type) === 'customer' || str(u.role) === 'customer') continue
    const n = str(u.full_name)
    if (n) orderUserSet.add(n)
  }
  if (owner) orderUserSet.add(owner)

  const sampleDetails = Array.isArray(svc.sample_details) ? svc.sample_details.map(asRecord) : []
  const sampleSubs = Array.isArray(svc.sample_submissions) ? svc.sample_submissions.map(asRecord) : []
  const subSamples = sampleSubs.flatMap(sub =>
    Array.isArray(sub.samples) ? (sub.samples as unknown[]).map(asRecord) : [],
  )
  const rawSampleRows = sampleDetails.length > 0 ? sampleDetails : subSamples
  const seenSampleKeys = new Set<string>()
  const samples: GeniusServiceSummary['samples'] = []
  for (const sm of rawSampleRows) {
    const sampleCode = str(sm.sample_code)
    const sampleName = str(sm.sample_name)
    const key = sampleCode || sampleName
    if (!key || seenSampleKeys.has(key)) continue
    seenSampleKeys.add(key)
    samples.push({
      sampleCode,
      sampleName: sampleName || sampleCode,
      sampleType: str(sm.sample_type),
      concentration: str(sm.concentration),
      molecularWeight: str(sm.molecular_weight),
      bufferComposition: str(sm.buffer_composition),
    })
    if (samples.length >= 12) break
  }
  const sampleCount =
    samples.length
    || sampleDetails.length
    || Number(pick(svc, ['sample_count', 'samples_count']))
    || sampleSubs.length
    || 0

  const nodes = Array.isArray(svc.nodes) ? svc.nodes : []
  const updatedAt = str(pick(svc, ['updated_at', 'updatedAt', 'created_at']))

  return {
    serviceId,
    orderId,
    code,
    contractNo,
    name,
    category,
    status,
    customer,
    contactName,
    owner,
    orderUsers: [...orderUserSet],
    sampleCount,
    samples,
    nodeCount: nodes.length,
    experimentProjectId: str(expProj.id),
    experimentProjectCode: str(expProj.code),
    experimentProjectName: epName,
    updatedAt,
    suggestedStage: mapGeniusToProjectStage(`${name} ${category}`, status),
  }
}

function normalizeExperimentProject(raw: unknown): GeniusExperimentProjectSummary | null {
  const rec = asRecord(raw)
  const id = str(rec.id)
  if (!id) return null
  const code = str(rec.code) || id.slice(0, 8)
  const name = str(rec.name) || `Genius 研发项目 ${code}`
  const projectType = str(rec.project_type) || 'protein'
  const businessType = str(rec.business_type) || 'commercial'
  const status = str(rec.status) || 'active'
  const primaryTarget = parseTargetDetail(rec.primary_target)
  const progressPercent = typeof rec.progress_percent === 'number' && Number.isFinite(rec.progress_percent)
    ? rec.progress_percent
    : 0
  const experimentCount = Number(rec.experiment_count) || 0
  const targetCount = Number(rec.target_count) || (primaryTarget ? 1 : 0)
  const resRaw = rec.target_resolution_angstrom
  const targetResolutionA = typeof resRaw === 'number' && Number.isFinite(resRaw) ? resRaw : null
  const emMethods = Array.isArray(rec.em_methods) ? rec.em_methods.map(str).filter(Boolean) : []
  const scientistNames = Array.isArray(rec.scientist_names) ? rec.scientist_names.map(str).filter(Boolean) : []

  let suggestedStage: ProjectStageKey = 'expression'
  if (status === 'completed' || status === 'delivered' || progressPercent >= 100) {
    suggestedStage = 'delivered'
  } else if (status === 'paused' || status === 'cancelled') {
    suggestedStage = 'paused'
  } else if (projectType === 'electron_microscopy' || emMethods.length > 0) {
    suggestedStage = experimentCount > 0 ? 'cryoem_grid' : 'contracted'
  } else {
    suggestedStage = mapGeniusToProjectStage(`${name} ${projectType}`, status)
  }

  return {
    id,
    code,
    name,
    projectType,
    businessType,
    status,
    customerOrg: str(rec.customer_org),
    customerName: str(rec.customer_name),
    creatorName: str(rec.creator_name),
    scientistNames,
    startDate: str(rec.start_date),
    endDate: str(rec.end_date),
    progressPercent,
    experimentCount,
    targetCount,
    targetResolutionA,
    emMethods,
    emResearchObject: str(rec.em_research_object),
    primaryTarget,
    updatedAt: str(rec.updated_at) || str(rec.created_at),
    suggestedStage,
  }
}

/** 测试 Genius LIMS 连接与凭据有效性（拉取真实用户信息与四大模块数据总量） */
export async function testGeniusConnection(
  config: GeniusConnConfig,
  opts: { forceFresh?: boolean } = {},
): Promise<{
  ok: boolean
  profileName?: string
  email?: string
  organization?: string
  roleLabel?: string
  experimentProjectCount?: number
  serviceCount?: number
  orderCount?: number
  leadCount?: number
  error?: string
}> {
  const key = geniusCacheKey(config, 'test-connection')
  return withGeniusCache(
    key,
    60_000,
    async () => {
      const [meRes, epRes, svcRes, ordRes, leadRes] = await Promise.all([
        geniusGet(config, '/api/users/me', 12_000),
        geniusGet(config, '/api/experiment-projects?size=1&page=1', 12_000),
        geniusGet(config, '/api/services?size=1&page=1', 12_000),
        geniusGet(config, '/api/orders?size=1&page=1', 12_000),
        geniusGet(config, '/api/crm/leads?size=1&page=1', 12_000),
      ])

      if (!meRes.ok && !svcRes.ok && !epRes.ok) {
        return { ok: false, error: meRes.error || svcRes.error || epRes.error || '无法连接 Genius LIMS，请检查地址与凭据' }
      }

      const me = meRes.ok ? unwrapDetail(meRes.body) : {}
      const groups = Array.isArray(me.groups) ? (me.groups as unknown[]).map(asRecord) : []
      const roleLabel = groups.map(g => str(g.name)).filter(Boolean).join(' / ')

      const countOf = (r: { ok: boolean; body: unknown }): number => {
        if (!r.ok) return 0
        const rec = asRecord(r.body)
        return typeof rec.total === 'number' ? rec.total : extractList(r.body).length
      }

      return {
        ok: true,
        profileName: str(pick(me, ['full_name', 'name', 'username', 'display_name'])) || 'Genius 用户',
        email: str(me.email),
        organization: str(pick(me, ['organization', 'org_name', 'department'])) || roleLabel || '',
        roleLabel,
        experimentProjectCount: countOf(epRes),
        serviceCount: countOf(svcRes),
        orderCount: countOf(ordRes),
        leadCount: countOf(leadRes),
      }
    },
    Boolean(opts.forceFresh),
  )
}

/** 搜索 Genius 研发/实验项目（/api/experiment-projects，支持服务端 keyword + project_type + status + 分页） */
export async function searchGeniusExperimentProjects(
  config: GeniusConnConfig,
  opts: { q?: string; projectType?: string; status?: string; page?: number; size?: number; forceFresh?: boolean } = {},
): Promise<{ items: GeniusExperimentProjectSummary[]; total: number; page: number; pages: number }> {
  const qs = new URLSearchParams()
  const page = Math.max(1, opts.page ?? 1)
  const size = Math.min(100, Math.max(1, opts.size ?? 50))
  qs.set('page', String(page))
  qs.set('size', String(size))
  if (opts.q?.trim()) qs.set('keyword', opts.q.trim())
  if (opts.projectType?.trim() && opts.projectType !== 'all') qs.set('project_type', opts.projectType.trim())
  if (opts.status?.trim() && opts.status !== 'all') qs.set('status', opts.status.trim())

  const pathWithQs = `/api/experiment-projects?${qs.toString()}`
  return withGeniusCache(
    geniusCacheKey(config, pathWithQs),
    30_000,
    async () => {
      const res = await geniusGet(config, pathWithQs, 18_000)
      if (!res.ok) throw new Error(res.error || '拉取 Genius 研发项目失败')

      const rec = asRecord(res.body)
      const items = extractList(res.body)
        .map(normalizeExperimentProject)
        .filter((x): x is GeniusExperimentProjectSummary => x !== null)
      const total = typeof rec.total === 'number' ? rec.total : items.length
      const pages = typeof rec.pages === 'number' ? rec.pages : Math.max(1, Math.ceil(total / size))
      return { items, total, page, pages }
    },
    Boolean(opts.forceFresh),
  )
}

/** 搜索 Genius LIMS 服务/实验单（支持服务端 ?keyword=...&status=... 与分页，不再截断遗漏） */
export async function searchGeniusServices(
  config: GeniusConnConfig,
  q = '',
  opts: { status?: string; page?: number; size?: number; maxPages?: number; forceFresh?: boolean } = {},
): Promise<GeniusServiceSummary[]> {
  const res = await searchGeniusServicesPaged(config, {
    q,
    status: opts.status,
    page: opts.page ?? 1,
    size: opts.size ?? 100,
    maxPages: opts.maxPages ?? (q.trim() ? 2 : 3),
    forceFresh: opts.forceFresh,
  })
  return res.items
}

export async function searchGeniusServicesPaged(
  config: GeniusConnConfig,
  opts: { q?: string; status?: string; page?: number; size?: number; maxPages?: number; forceFresh?: boolean } = {},
): Promise<{
  items: GeniusServiceSummary[]
  total: number
  page: number
  pages: number
  statusCounts: Record<string, number>
}> {
  const page = Math.max(1, opts.page ?? 1)
  const size = Math.min(100, Math.max(1, opts.size ?? 60))
  const maxPages = Math.max(1, opts.maxPages ?? 1)
  const cacheScope = `services:${page}:${size}:${maxPages}:${opts.q?.trim() ?? ''}:${opts.status?.trim() ?? ''}`

  return withGeniusCache(
    geniusCacheKey(config, cacheScope),
    30_000,
    async () => {
      const buildQs = (p: number) => {
        const qs = new URLSearchParams({ size: String(size), page: String(p) })
        if (opts.q?.trim()) qs.set('keyword', opts.q.trim())
        if (opts.status?.trim() && opts.status !== 'all') qs.set('status', opts.status.trim())
        return qs.toString()
      }

      const firstRes = await geniusGet(config, `/api/services?${buildQs(page)}`, 18_000)
      if (!firstRes.ok) {
        throw new Error(firstRes.error || '拉取 Genius 服务列表失败')
      }
      const firstRec = asRecord(firstRes.body)
      const firstItems = extractList(firstRes.body)
      const rows: unknown[] = [...firstItems]
      const total = typeof firstRec.total === 'number' ? firstRec.total : firstItems.length
      const pages = typeof firstRec.pages === 'number' ? firstRec.pages : Math.max(1, Math.ceil(total / size))
      const statusCounts =
        firstRec.status_counts && typeof firstRec.status_counts === 'object'
          ? (firstRec.status_counts as Record<string, number>)
          : {}

      // 多页扫描时并行拉取后续页（替代串行循环，3 页提速 ~2.5x）
      if (maxPages > 1 && firstItems.length >= size && rows.length < total) {
        const lastPage = Math.min(page + maxPages - 1, pages)
        const extraPages: number[] = []
        for (let p = page + 1; p <= lastPage; p++) extraPages.push(p)
        if (extraPages.length > 0) {
          const extraResults = await Promise.all(
            extraPages.map(p => geniusGet(config, `/api/services?${buildQs(p)}`, 18_000)),
          )
          for (const er of extraResults) {
            if (er.ok) rows.push(...extractList(er.body))
          }
        }
      }

      const normalized = rows
        .map(normalizeServiceItem)
        .filter((x): x is GeniusServiceSummary => x !== null)

      return {
        items: normalized,
        total: total || normalized.length,
        page,
        pages,
        statusCounts,
      }
    },
    Boolean(opts.forceFresh),
  )
}

/** 搜索 Genius CRM 客户线索（支持服务端 ?keyword=... 搜索全量 1600+ 线索） */
export async function searchGeniusLeads(
  config: GeniusConnConfig,
  q = '',
  opts: { page?: number; size?: number; forceFresh?: boolean } = {},
): Promise<GeniusLeadSummary[]> {
  const res = await searchGeniusLeadsPaged(config, { q, ...opts })
  return res.items
}

export async function searchGeniusLeadsPaged(
  config: GeniusConnConfig,
  opts: { q?: string; page?: number; size?: number; forceFresh?: boolean } = {},
): Promise<{ items: GeniusLeadSummary[]; total: number; page: number; pages: number }> {
  const page = Math.max(1, opts.page ?? 1)
  const size = Math.min(100, Math.max(1, opts.size ?? 50))
  const qs = new URLSearchParams({ size: String(size), page: String(page) })
  if (opts.q?.trim()) qs.set('keyword', opts.q.trim())

  const pathWithQs = `/api/crm/leads?${qs.toString()}`
  return withGeniusCache(
    geniusCacheKey(config, pathWithQs),
    30_000,
    async () => {
      const res = await geniusGet(config, pathWithQs, 18_000)
      if (!res.ok) {
        throw new Error(res.error || '拉取 Genius CRM 线索失败（可能无 CRM 权限）')
      }
      const rec = asRecord(res.body)
      const items = extractList(res.body).map(asRecord)
      const out: GeniusLeadSummary[] = []
      for (const lead of items) {
        const leadId = str(lead.id)
        if (!leadId) continue
        const org = str(asRecord(lead.organization).name)
        const contactName = str(lead.contact_name) || str(asRecord(lead.contact).name)
        const statusRec = asRecord(lead.status)
        const statusCode = str(statusRec.code)
        const statusName = str(statusRec.name) || statusCode || '跟进中'
        const isWon = statusRec.is_won === true
        const services = (Array.isArray(lead.services) ? lead.services : [])
          .map(s => str(asRecord(s).name))
          .filter(Boolean)
        const owners = (Array.isArray(lead.users) ? lead.users : [])
          .map(u => str(asRecord(asRecord(u).user).full_name))
          .filter(Boolean)
        const feas = (Array.isArray(lead.feasibility_studies) ? lead.feasibility_studies : []).map(asRecord)
        const allFeasText = feas.map(f => str(f.content)).filter(Boolean).join('\n')
        const remark = str(lead.remark)
        const uniprots = extractUniprotsFromText(`${allFeasText} ${remark}`)

        // 提取线索本身与可行性评估里的附件（重点识别 .docx 评估表）
        const attachments: GeniusLeadAttachment[] = []
        const seenPaths = new Set<string>()
        const pushAtt = (raw: unknown, source: 'lead' | 'feasibility') => {
          const a = asRecord(raw)
          const fileName = str(a.file_name)
          const filePath = str(a.file_path)
          if (!fileName || !filePath || seenPaths.has(filePath)) return
          const ext = (str(a.file_extension) || fileName.split('.').pop() || '').toLowerCase()
          if (!['docx', 'doc', 'xlsx', 'xls', 'pdf', 'csv', 'txt'].includes(ext)) return
          seenPaths.add(filePath)
          const isEvalForm = ext === 'docx' && (/评估表|靶点|结构|表征|需求|信息/i.test(fileName) || source === 'feasibility')
          attachments.push({
            id: str(a.id),
            fileName,
            filePath,
            fileSize: Number(a.file_size) || 0,
            fileExtension: ext,
            source,
            isEvalForm,
            uploadedAt: str(a.uploaded_at).slice(0, 10),
          })
        }
        for (const a of Array.isArray(lead.attachments) ? lead.attachments : []) pushAtt(a, 'lead')
        for (const f of feas) {
          for (const a of Array.isArray(f.attachments) ? f.attachments : []) pushAtt(a, 'feasibility')
        }
        // 评估表优先排在最前
        attachments.sort((a, b) => Number(b.isEvalForm) - Number(a.isEvalForm))

        out.push({
          leadId,
          organization: org,
          contactName,
          statusCode,
          statusName,
          isWon,
          services: services.slice(0, 6),
          owners: owners.slice(0, 4),
          uniprots,
          feasibilityCount: feas.length,
          feasibilityExcerpt: allFeasText.slice(0, 600),
          remark,
          attachments: attachments.slice(0, 8),
          hasEvalForm: attachments.some(a => a.fileExtension === 'docx'),
          updatedAt: str(lead.updated_at) || str(lead.created_at),
        })
      }

      const total = typeof rec.total === 'number' ? rec.total : out.length
      const pages = typeof rec.pages === 'number' ? rec.pages : Math.max(1, Math.ceil(total / size))
      return { items: out, total, page, pages }
    },
    Boolean(opts.forceFresh),
  )
}

/** 拉取单个 Genius 研发项目（/api/experiment-projects/{id}）及其所有靶点与关联实验服务详情 */
export async function fetchGeniusExperimentProjectBundle(
  config: GeniusConnConfig,
  experimentProjectId: string,
  opts: { maxServices?: number } = {},
): Promise<GeniusExperimentProjectBundle> {
  const epId = encodeURIComponent(experimentProjectId)
  const [detailRes, expRes] = await Promise.all([
    geniusGet(config, `/api/experiment-projects/${epId}`, 15_000),
    geniusGet(config, `/api/experiment-projects/${epId}/experiments?size=50&page=1`, 15_000),
  ])

  if (!detailRes.ok) {
    throw new Error(detailRes.error || `无法获取 Genius 研发项目详情 (${experimentProjectId})`)
  }

  const rec = unwrapDetail(detailRes.body)
  const summary = normalizeExperimentProject(rec)
  if (!summary) throw new Error('Genius 研发项目响应格式异常')

  const targetsRaw = Array.isArray(rec.targets) ? rec.targets : (rec.primary_target ? [rec.primary_target] : [])
  const targets = targetsRaw
    .map(parseTargetDetail)
    .filter((t): t is GeniusTargetDetail => t !== null)

  const expItems = expRes.ok ? extractList(expRes.body).map(asRecord) : []
  const linkedServices = expItems
    .map(e => ({
      serviceId: str(e.service_id),
      orderId: str(e.order_id),
      serviceCode: str(e.service_code),
      serviceName: str(e.service_name),
      status: str(e.status) || 'working',
      contractNo: str(e.contract_no),
      customerOrg: str(e.customer_org),
      customerName: str(e.customer_name),
    }))
    .filter(s => s.serviceId)

  const maxServices = opts.maxServices ?? 6
  const serviceBundles = await Promise.all(
    linkedServices.slice(0, maxServices).map(ls =>
      fetchGeniusServiceBundle(config, ls.serviceId, ls.orderId, {
        code: ls.serviceCode,
        name: ls.serviceName,
        status: ls.status,
        customer: ls.customerOrg || ls.customerName || summary.customerOrg,
        contactName: ls.customerName || summary.customerName,
        contractNo: ls.contractNo,
        experimentProjectId: summary.id,
        experimentProjectCode: summary.code,
      }).catch(() => null),
    ),
  )

  return {
    ...summary,
    notes: str(rec.notes),
    targets,
    linkedServices,
    serviceBundles: serviceBundles.filter((b): b is GeniusServiceBundle => b !== null),
  }
}

/** 解析合同/节点周期文案（如「5工作日内」「3个工作日」「10个自然日」「2周」） */
export function parseCycleDays(desc: string): { days: number | null; isWorkdays: boolean } {
  const s = desc.trim()
  if (!s) return { days: null, isWorkdays: true }
  const wkMatch = s.match(/(\d{1,3})\s*(?:个)?\s*工作日/)
  if (wkMatch) return { days: Number(wkMatch[1]), isWorkdays: true }
  const weekMatch = s.match(/(\d{1,2})\s*(?:个)?\s*(?:周|星期)/)
  if (weekMatch) return { days: Number(weekMatch[1]) * 7, isWorkdays: false }
  const dayMatch = s.match(/(\d{1,3})\s*(?:个)?\s*(?:自然日|天|日)/)
  if (dayMatch) return { days: Number(dayMatch[1]), isWorkdays: false }
  return { days: null, isWorkdays: true }
}

function addDaysYmd(baseYmd: string, days: number, isWorkdays: boolean): string {
  const ms = Date.parse(baseYmd)
  if (!Number.isFinite(ms) || days <= 0) return baseYmd
  const d = new Date(ms)
  if (!isWorkdays) {
    d.setDate(d.getDate() + days)
  } else {
    let added = 0
    while (added < days) {
      d.setDate(d.getDate() + 1)
      const wd = d.getDay()
      if (wd !== 0 && wd !== 6) added++
    }
  }
  return d.toISOString().slice(0, 10)
}

function diffDaysYmd(aYmd: string, bYmd: string): number | null {
  const a = Date.parse(aYmd)
  const b = Date.parse(bYmd)
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null
  return Math.round((a - b) / (24 * 60 * 60 * 1000))
}

function parseAttachments(raw: unknown): GeniusDeliverableAttachment[] {
  if (!Array.isArray(raw)) return []
  return raw.map(asRecord).map(a => {
    const fileName = str(a.file_name) || str(a.name)
    const filePath = str(a.file_path) || str(a.oss_key) || str(a.url)
    const ext = (str(a.file_extension) || fileName.split('.').pop() || filePath.split('.').pop() || '').toLowerCase()
    return {
      id: str(a.id),
      fileName: fileName || filePath.split('/').pop() || '附件',
      filePath,
      fileSize: Number(a.file_size) || 0,
      fileType: str(a.file_type),
      fileExtension: ext,
      uploadedAt: str(a.uploaded_at || a.created_at).slice(0, 10),
    }
  }).filter(a => a.filePath)
}

/** 按合同编号拉取 Genius 合同完整信息（带 5 分钟内存缓存 + 并发去重，多服务同合同零重复请求） */
export async function fetchGeniusContractByNo(
  config: GeniusConnConfig,
  contractNo: string,
): Promise<GeniusContractSummary | null> {
  const no = contractNo.trim()
  if (!no) return null
  return withGeniusCache(
    geniusCacheKey(config, `contract:${no.toLowerCase()}`),
    5 * 60_000,
    async () => {
      try {
        const listRes = await geniusGet(config, `/api/contracts?keyword=${encodeURIComponent(no)}&size=5&page=1`, 12_000)
        if (!listRes.ok) return null
        const items = extractList(listRes.body).map(asRecord)
        const hit = items.find(i => str(i.contract_no).toLowerCase() === no.toLowerCase()) ?? items[0]
        if (!hit) return null
        const cid = str(hit.id)
        const detailRes = cid ? await geniusGet(config, `/api/contracts/${encodeURIComponent(cid)}`, 12_000) : null
        const rec = detailRes?.ok ? unwrapDetail(detailRes.body) : hit
        const opNames = Array.isArray(hit.operator_names) ? hit.operator_names.map(str).filter(Boolean) : []
        return {
          id: cid,
          contractNo: str(rec.contract_no) || no,
          companyName: str(rec.company_name),
          unitName: str(rec.unit_name),
          customerName: str(rec.customer_name),
          salesName: str(rec.contact_name),
          operatorNames: opNames,
          totalAmount: str(rec.total_amount) || str(rec.settlement_total_amount),
          currency: str(rec.currency) || 'CNY',
          signDateStart: str(rec.sign_date_start).slice(0, 10),
          signDateEnd: str(rec.sign_date_end).slice(0, 10),
          status: str(rec.status) || str(hit.display_main_status),
          serviceTypes: str(rec.service_types),
          notes: str(rec.notes),
        }
      } catch {
        return null
      }
    },
  )
}

/** 拉取单个 Genius 服务的完整详情链（订单节点/交付物附件 + 合同信息 + 工作流/SEC + 样品制备 + 动态 feeds + 交付报告） */
export async function fetchGeniusServiceBundle(
  config: GeniusConnConfig,
  serviceId: string,
  orderId = '',
  fallbackMeta?: Partial<GeniusServiceSummary>,
): Promise<GeniusServiceBundle> {
  const sid = encodeURIComponent(serviceId)
  const initialOrderId = orderId || fallbackMeta?.orderId || ''
  const initialContractNo = fallbackMeta?.contractNo || ''

  // 当 orderId / contractNo 已知时全部放进第一波 Promise.all 并行拉取，将 4 轮串行 RTT 压至 1 轮
  const [wfRes, prepRes, reportsRes, initialOrderRes, initialFeedsRes, initialContract] = await Promise.all([
    geniusGet(config, `/api/sample-experiments/services/${sid}/workflow-summary`, 15_000),
    geniusGet(config, `/api/sample-experiments/services/${sid}/preparation`, 15_000),
    geniusGet(config, `/api/delivery-reports/?related_id=${sid}`, 15_000),
    initialOrderId
      ? geniusGet(config, `/api/orders/${encodeURIComponent(initialOrderId)}`, 15_000)
      : Promise.resolve(null),
    initialOrderId
      ? geniusGet(config, `/api/orders/${encodeURIComponent(initialOrderId)}/services/${sid}/feeds`, 15_000)
      : Promise.resolve(null),
    initialContractNo
      ? fetchGeniusContractByNo(config, initialContractNo)
      : Promise.resolve(null),
  ])

  const wf = wfRes.ok ? unwrapDetail(wfRes.body) : {}
  const prep = prepRes.ok ? unwrapDetail(prepRes.body) : {}
  const prepExp = asRecord(prep.experiment)
  const resolvedOrderId = initialOrderId || str(prepExp.order_id) || ''

  // 仅当首波未传 orderId 且从 preparation 反查出 order_id 时才补拉第二波
  let orderRes = initialOrderRes ?? { ok: false, status: 0, body: null as unknown }
  let feedsRes = initialFeedsRes ?? { ok: false, status: 0, body: null as unknown }
  if (!initialOrderId && resolvedOrderId) {
    const [oRes, fRes] = await Promise.all([
      geniusGet(config, `/api/orders/${encodeURIComponent(resolvedOrderId)}`, 15_000),
      geniusGet(config, `/api/orders/${encodeURIComponent(resolvedOrderId)}/services/${sid}/feeds`, 15_000),
    ])
    orderRes = oRes
    feedsRes = fRes
  }

  const orderRec = orderRes.ok ? unwrapDetail(orderRes.body) : {}
  const feedRows = feedsRes.ok ? extractList(feedsRes.body).map(asRecord) : []
  const reportRows = reportsRes.ok ? extractList(reportsRes.body).map(asRecord) : []

  // 从 order.projects[].services[] 中匹配当前 service，提取 nodes 与 deliverables（含真实 attachments[] 与 terms[]）
  let matchedOrderSvc: Record<string, unknown> = {}
  const orderProjects = Array.isArray(orderRec.projects) ? (orderRec.projects as unknown[]).map(asRecord) : []
  for (const op of orderProjects) {
    const svcs = Array.isArray(op.services) ? (op.services as unknown[]).map(asRecord) : []
    const hit = svcs.find(s => str(s.id) === serviceId)
    if (hit) {
      matchedOrderSvc = hit
      break
    }
  }

  const contractNo = initialContractNo || str(prepExp.contract_no) || str(orderRec.contract_no)
  const contract = initialContract
    ?? (contractNo && contractNo !== initialContractNo ? await fetchGeniusContractByNo(config, contractNo) : null)

  const baseAnchorDate =
    str(matchedOrderSvc.started_at).slice(0, 10)
    || str(matchedOrderSvc.created_at).slice(0, 10)
    || str(orderRec.created_at).slice(0, 10)
    || contract?.signDateStart
    || new Date().toISOString().slice(0, 10)

  const nodesRaw = Array.isArray(matchedOrderSvc.nodes) ? (matchedOrderSvc.nodes as unknown[]).map(asRecord) : []
  let rollingPlannedStart = baseAnchorDate
  const nodes: GeniusServiceNode[] = nodesRaw.map(n => {
    const delivs = Array.isArray(n.deliverables) ? (n.deliverables as unknown[]).map(asRecord) : []
    const terms = Array.isArray(n.terms) ? (n.terms as unknown[]).map(asRecord) : []
    const t0 = terms[0] ?? {}
    const cycleDesc = str(n.cycle_description) || str(delivs[0]?.description)
    const { days: cycleDays, isWorkdays: cycleIsWorkdays } = parseCycleDays(cycleDesc)

    const startedAt = str(t0.started_at || n.started_at).slice(0, 10)
    const endedAt = str(t0.ended_at || n.ended_at).slice(0, 10)
    const explicitDeadline = str(t0.deadline || n.deadline).slice(0, 10)

    const parsedDelivs = delivs.map(d => {
      const atts = parseAttachments(d.attachments)
      return {
        id: str(d.id),
        name: str(d.name) || '交付物',
        status: str(d.status) || 'pending',
        category: str(d.category),
        description: str(d.description),
        submittedAt: str(d.submitted_at).slice(0, 10),
        attachmentCount: Number(d.attachment_count) || atts.length,
        attachments: atts,
        updatedAt: str(d.updated_at).slice(0, 10),
      }
    })

    // 推算本步骤预期起止日期与实际交付日期
    const plannedStartDate = startedAt || rollingPlannedStart
    const plannedDueDate = explicitDeadline
      || (cycleDays ? addDaysYmd(plannedStartDate, cycleDays, cycleIsWorkdays) : addDaysYmd(plannedStartDate, 5, true))
    rollingPlannedStart = plannedDueDate

    const submittedDates = parsedDelivs
      .filter(d => ['submitted', 'delivered', 'completed', 'approved'].includes(d.status.toLowerCase()))
      .map(d => d.submittedAt || d.updatedAt)
      .filter(Boolean)
      .sort()
    const actualStartDate = startedAt
    const actualDeliveredDate = endedAt || (submittedDates.length > 0 ? submittedDates[submittedDates.length - 1] : '')
    const varianceDays = actualDeliveredDate && plannedDueDate
      ? diffDaysYmd(actualDeliveredDate, plannedDueDate)
      : null

    return {
      id: str(n.id),
      name: str(pick(n, ['name', 'node_name', 'title'])) || '实验节点',
      status: str(t0.status || n.status) || 'pending',
      cycleDescription: cycleDesc,
      cycleDays,
      cycleIsWorkdays,
      startedAt,
      endedAt,
      deadline: explicitDeadline,
      plannedStartDate,
      plannedDueDate,
      actualStartDate,
      actualDeliveredDate,
      varianceDays,
      deliverables: parsedDelivs,
    }
  })

  // 解析分子筛 / SEC 记录（来自 workflow-summary plan.molecular_sieve_records[]）
  const plan = asRecord(wf.plan ?? prep.plan)
  const msRaw = Array.isArray(plan.molecular_sieve_records)
    ? (plan.molecular_sieve_records as unknown[]).map(asRecord)
    : []
  const molecularSieveRecords: GeniusMolecularSieveRecord[] = msRaw.map(r => ({
    id: str(r.id) || Math.random().toString(36).slice(2, 8),
    title: str(pick(r, ['title', 'name', 'sample_name', 'column_name'])) || '分子筛 SEC 纯化记录',
    columnType: str(pick(r, ['column_type', 'column', 'column_name'])),
    buffer: str(pick(r, ['buffer', 'buffer_composition'])),
    flowRate: str(pick(r, ['flow_rate', 'flowRate'])),
    peakSummary: str(pick(r, ['peak_summary', 'result', 'notes', 'conclusion', 'remark'])),
    recordedAt: str(pick(r, ['recorded_at', 'experiment_date', 'created_at'])).slice(0, 10),
    attachments: parseAttachments(r.attachments ?? r.files ?? r.images),
  }))

  // 解析真实样品列表（来自 preparation.samples[]）
  const rawSamples = Array.isArray(prep.samples) ? (prep.samples as unknown[]).map(asRecord) : []
  const samples: GeniusSampleInfo[] = rawSamples.map(s => ({
    sampleCode: str(s.sample_code),
    sampleName: str(s.sample_name),
    sampleType: str(s.sample_type),
    concentration: str(s.concentration),
    volume: str(s.volume),
    molecularWeight: str(s.molecular_weight),
    bufferComposition: str(s.buffer_composition),
    preFreezeStorage: str(s.pre_freeze_storage),
    longTermStorage: str(s.long_term_storage),
    technicalGoal: str(s.technical_goal),
  })).filter(s => s.sampleName || s.sampleCode)

  // 解析 workflow-summary 真实字段
  const sampleInfo = asRecord(plan.sample_info)
  const wfStage = str(sampleInfo.workflow_mode) || str(pick(wf, ['current_stage', 'currentStage', 'mode']))
  const wfCreator = str(plan.creator_name) || str(plan.owner_name)
  const cryoReportsRaw = Array.isArray(wf.cryo_reports) ? (wf.cryo_reports as unknown[]).map(asRecord) : []
  const cryoReports = cryoReportsRaw.map(cr => ({
    id: str(cr.id),
    prepDate: str(cr.prep_date),
    experimenter: str(cr.experimenter) || str(cr.creator_name),
    boxCount: Number(cr.box_count) || 0,
    sampleCount: Number(cr.sample_count) || 0,
  }))

  // 组装人类可读的样品制备摘要
  const prepLines: string[] = []
  if (wfStage) prepLines.push(`流程模式：${wfStage}`)
  if (samples.length > 0) {
    prepLines.push(`收到样品 ${samples.length} 个`)
    for (const sm of samples.slice(0, 6)) {
      const attrs = [
        sm.sampleType,
        sm.molecularWeight ? `MW ${sm.molecularWeight}` : '',
        sm.concentration ? `浓度 ${sm.concentration}` : '',
        sm.volume ? `体积 ${sm.volume}` : '',
        sm.bufferComposition ? `缓冲液 ${sm.bufferComposition}` : '',
      ].filter(Boolean).join(' / ')
      prepLines.push(`• ${sm.sampleName || sm.sampleCode}${attrs ? `（${attrs}）` : ''}`)
    }
    const goal = samples[0]?.technicalGoal
    if (goal) prepLines.push(`技术目标：${goal}`)
  }
  if (cryoReports.length > 0) {
    const latest = cryoReports[0]
    prepLines.push(`冷冻制样记录：${cryoReports.length} 份（最近 ${latest.prepDate || '近期'}，${latest.boxCount} 盒 / ${latest.sampleCount} 样，实验员 ${latest.experimenter || '—'}）`)
  }

  // 解析真实 feeds（actor 为对象 { full_name }）
  const feeds = feedRows.slice(0, 25).map(f => {
    const actorObj = asRecord(f.actor)
    const userObj = asRecord(f.user)
    const meta = asRecord(f.feed_metadata)
    const rawMsg = str(pick(f, ['content', 'message', 'description', 'title', 'remark']))
    const statusHint = meta.to_status
      ? `（${str(meta.from_status) || '—'} → ${str(meta.to_status)}）`
      : meta.status && meta.previous
        ? `（${str(meta.previous)} → ${str(meta.status)}）`
        : ''
    return {
      id: str(pick(f, ['id', 'uid'])) || Math.random().toString(36).slice(2, 8),
      message: `${rawMsg}${statusHint}`.trim(),
      actor: str(actorObj.full_name) || str(userObj.full_name) || str(pick(f, ['actor_name', 'creator_name', 'operator'])),
      createdAt: str(pick(f, ['created_at', 'createdAt'])).slice(0, 10),
    }
  }).filter(f => f.message)

  // 解析交付报告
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
      version: str(pick(r, ['version'])) || 'v1.0',
      deliveredAt: str(pick(r, ['delivered_at', 'deliveredAt', 'completed_at', 'updated_at', 'created_at'])).slice(0, 10),
      summary: str(pick(r, ['summary', 'notes', 'remark', 'related_name'])),
      fileUrl: firstFileUrl || (rid ? `${origin}/api/delivery-reports/${encodeURIComponent(rid)}` : ''),
    }
  })

  // 计算进度百分比（基于节点状态）
  let progressPct: number | null = null
  if (nodes.length > 0) {
    const doneNodes = nodes.filter(n => ['completed', 'done', 'delivered'].includes(n.status.toLowerCase())).length
    progressPct = Math.round((doneNodes / nodes.length) * 100)
  }

  const expProjRec = asRecord(matchedOrderSvc.experiment_project)
  const code = fallbackMeta?.code || str(prepExp.service_code) || str(matchedOrderSvc.service_code) || serviceId.slice(0, 8)
  const name = fallbackMeta?.name || str(prepExp.name) || str(matchedOrderSvc.name) || `Genius 服务 ${code}`
  const category = fallbackMeta?.category || str(matchedOrderSvc.category)
  const status = fallbackMeta?.status || str(matchedOrderSvc.status) || str(orderRec.status) || 'working'
  const customer = fallbackMeta?.customer || str(prepExp.contact_org) || str(orderRec.contact_org) || str(prepExp.contact_name) || ''
  const contactName = fallbackMeta?.contactName || str(prepExp.contact_name) || str(orderRec.contact_name) || ''
  const owner =
    fallbackMeta?.owner
    || extractOwnerFromUsers(matchedOrderSvc.service_users, orderRec.users)
    || wfCreator
    || ''

  const allNodesDelivered =
    nodes.length > 0 &&
    nodes.every(n => Boolean(n.actualDeliveredDate) || ['completed', 'done', 'delivered'].includes(n.status.toLowerCase()))

  return {
    serviceId,
    orderId: resolvedOrderId,
    code,
    contractNo,
    name,
    category,
    status,
    customer,
    contactName,
    owner,
    experimentProjectId: fallbackMeta?.experimentProjectId || str(expProjRec.id),
    experimentProjectCode: fallbackMeta?.experimentProjectCode || str(expProjRec.code),
    suggestedStage: allNodesDelivered
      ? 'delivered'
      : mapGeniusToProjectStage(`${name} ${category} ${wfStage}`, status),
    workflowStageLabel: wfStage,
    progressPct,
    preparationSummary: prepLines.join('\n'),
    samples,
    nodes,
    contract,
    molecularSieveRecords,
    cryoReports,
    feeds,
    reports,
  }
}

/** 从 Genius OSS 代理路径（/api/files/preview/{filePath}）下载附件二进制流（如 CRM 客户评估表 .docx） */
export async function downloadGeniusFile(config: GeniusConnConfig, filePath: string): Promise<Buffer> {
  const clean = filePath.replace(/^\/+/, '').trim()
  if (!clean || clean.includes('..')) {
    throw new Error('非法的 Genius 文件路径')
  }
  const origin = normalizeGeniusBaseUrl(config.baseUrl)
  const headers: Record<string, string> = {}
  if (config.token) headers.Authorization = `Bearer ${config.token}`
  if (config.cookie) headers.Cookie = config.cookie

  const encodedPath = clean.split('/').map(seg => encodeURIComponent(seg)).join('/')
  const res = await fetch(`${origin}/api/files/preview/${encodedPath}`, {
    method: 'GET',
    headers,
    cache: 'no-store',
    signal: AbortSignal.timeout(25_000),
  })
  if (!res.ok) {
    throw new Error(`下载 Genius 附件失败（HTTP ${res.status}）`)
  }
  const ab = await res.arrayBuffer()
  if (ab.byteLength === 0) throw new Error('下载到的 Genius 附件为空文件')
  return Buffer.from(ab)
}
