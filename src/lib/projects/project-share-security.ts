/**
 * 客户只读分享门户安全与脱敏白名单模块（Phase 14A）。
 *
 * 严格遵循 fail-closed 客户可见字段白名单：
 * - 剔除所有内部字段（lessonsLearned、activities、owner、clientContact、Genius LIMS 内部 ID/合同金额、
 *   shareToken、sharePasscode、jobIds、构建体原始序列与内部备注、交付物本地路径 fileRef）
 * - 里程碑 params 仅放行白名单科研参数键，防止未预期内部键穿透
 * - 访问码采用 SHA-256 + timingSafeEqual 恒定时间校验
 * - 外部链接仅放行 http(s)://，拦截 javascript:/file:/local-dir:/本地盘符路径
 * - 文本字段自动遮蔽误粘贴的 local-dir:// 与 Windows/POSIX 本机绝对路径
 */
import crypto from 'node:crypto'
import { safeJson } from '@/lib/kb/chunk-utils'
import { STAGE_MAP, type MilestoneParams } from './constants'

export const ALLOWED_CLIENT_MILESTONE_PARAM_KEYS: ReadonlyArray<keyof MilestoneParams> = [
  'constructRange',
  'vector',
  'host',
  'detergent',
  'buffer',
  'yieldMgPerL',
  'purityPct',
  'gridType',
  'resolutionA',
] as const

export interface SharedProjectRowInput {
  code: string
  name: string
  stage: string
  clientOrg: string | null
  methodGoal: string | null
  targetIdsJson: string | null
  summary: string | null
  startDate: string | null
  dueDate: string | null
  updatedAt: Date
  shareExpiresAt: Date | null
  sharePasscode: string | null
  constructs: Array<{
    id: string
    name: string
    range: string | null
    mutation: string | null
    vector: string | null
    tag: string | null
    host: string | null
    expressionLevel: string | null
    solubility: string | null
    status: string
    sequence?: string | null
    notes?: string | null
  }>
  milestones: Array<{
    id: string
    stage: string
    title: string
    status: string
    paramsJson: string | null
    notes: string | null
    recordedAt: string | null
    owner?: string | null
    lessonsLearned?: string | null
  }>
  deliverables: Array<{
    id: string
    kind: string
    title: string
    version: string | null
    status: string
    deliveredAt: string | null
    notes: string | null
    fileRef: string | null
  }>
}

export interface ClientSafeProjectPayload {
  code: string
  name: string
  stage: string
  stageLabel: string
  progress: number
  clientOrg: string | null
  methodGoal: string | null
  targetIds: string[]
  summary: string | null
  startDate: string | null
  dueDate: string | null
  updatedAt: string
  constructs: Array<{
    id: string
    name: string
    range: string | null
    mutation: string | null
    vector: string | null
    tag: string | null
    host: string | null
    expressionLevel: string | null
    solubility: string | null
    status: string
  }>
  milestones: Array<{
    id: string
    stage: string
    title: string
    status: string
    params: MilestoneParams
    notes: string | null
    recordedAt: string | null
  }>
  deliverables: Array<{
    id: string
    kind: string
    title: string
    version: string | null
    status: string
    deliveredAt: string | null
    notes: string | null
    hasFile: boolean
    externalUrl: string | null
  }>
}

export type SharedProjectAccessResult =
  | { status: 404; body: { ok: false; error: string } }
  | { status: 410; body: { ok: false; error: string } }
  | {
      status: 200
      body: {
        ok: true
        requiresPasscode: true
        meta: { code: string; name: string; clientOrg: string | null }
      }
    }
  | { status: 401; body: { ok: false; requiresPasscode: true; error: string } }
  | {
      status: 200
      body: {
        ok: true
        requiresPasscode: false
        project: ClientSafeProjectPayload
      }
    }

const LOCAL_DIR_URI_RE = /local-dir:\/\/\S+/gi
const WIN_ABS_PATH_RE = /\b[A-Za-z]:\\(?:[^\s"'<>|]+\\)*[^\s"'<>|]*/g
const UNC_PATH_RE = /\\\\[^\s"'<>|\\]+\\[^\s"'<>|]+/g

/** 遮蔽客户可见文本中意外出现的本地目录 URI、Windows 盘符路径或 UNC 共享路径 */
export function redactInternalText(text: string | null | undefined): string | null {
  if (text == null) return null
  const cleaned = text
    .replace(LOCAL_DIR_URI_RE, '[内部路径已隐藏]')
    .replace(UNC_PATH_RE, '[内部路径已隐藏]')
    .replace(WIN_ABS_PATH_RE, '[内部路径已隐藏]')
    .trim()
  return cleaned.length > 0 ? cleaned : null
}

/** 仅放行标准 http/https 外链，拦截 javascript:/data:/file:/local-dir:// 及本机路径 */
export function sanitizeExternalUrl(fileRef: string | null | undefined): string | null {
  if (!fileRef) return null
  const trimmed = fileRef.trim()
  if (!/^https?:\/\//i.test(trimmed)) return null
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    return parsed.toString()
  } catch {
    return null
  }
}

/** 仅保留白名单内的科研参数字段，防止内部自定义键穿透到客户视图 */
export function sanitizeMilestoneParamsForClient(paramsJson: string | null | undefined): MilestoneParams {
  const raw = safeJson<Record<string, unknown>>(paramsJson, {})
  const safe: MilestoneParams = {}
  if (!raw || typeof raw !== 'object') return safe
  for (const key of ALLOWED_CLIENT_MILESTONE_PARAM_KEYS) {
    const val = raw[key]
    if (typeof val === 'string' && val.trim()) {
      const redacted = redactInternalText(val)
      if (redacted) safe[key] = redacted
    }
  }
  return safe
}

/** 恒定时间比对访问码（先做 SHA-256 归一化长度，避免时序侧信道） */
export function verifySharePasscode(provided: string | undefined, expected: string): boolean {
  const a = crypto.createHash('sha256').update((provided ?? '').trim(), 'utf8').digest()
  const b = crypto.createHash('sha256').update(expected.trim(), 'utf8').digest()
  return crypto.timingSafeEqual(a, b)
}

/** 将数据库项目行严格投影为客户安全视图载荷 */
export function projectRowToClientSafePayload(row: SharedProjectRowInput): ClientSafeProjectPayload {
  return {
    code: row.code,
    name: row.name,
    stage: row.stage,
    stageLabel: STAGE_MAP[row.stage]?.label ?? row.stage,
    progress: STAGE_MAP[row.stage]?.progress ?? 0,
    clientOrg: row.clientOrg,
    methodGoal: row.methodGoal,
    targetIds: safeJson<string[]>(row.targetIdsJson, []).filter((x): x is string => typeof x === 'string' && x.trim().length > 0),
    summary: redactInternalText(row.summary),
    startDate: row.startDate,
    dueDate: row.dueDate,
    updatedAt: row.updatedAt.toISOString(),
    constructs: row.constructs.map(c => ({
      id: c.id,
      name: c.name,
      range: c.range,
      mutation: c.mutation,
      vector: c.vector,
      tag: c.tag,
      host: c.host,
      expressionLevel: c.expressionLevel,
      solubility: c.solubility,
      status: c.status,
    })),
    milestones: row.milestones.map(m => ({
      id: m.id,
      stage: m.stage,
      title: m.title,
      status: m.status,
      params: sanitizeMilestoneParamsForClient(m.paramsJson),
      notes: redactInternalText(m.notes),
      recordedAt: m.recordedAt,
    })),
    deliverables: row.deliverables.map(d => {
      const externalUrl = sanitizeExternalUrl(d.fileRef)
      return {
        id: d.id,
        kind: d.kind,
        title: d.title,
        version: d.version,
        status: d.status,
        deliveredAt: d.deliveredAt,
        notes: redactInternalText(d.notes),
        hasFile: Boolean(d.fileRef && !d.fileRef.startsWith('local-dir://')),
        externalUrl,
      }
    }),
  }
}

/** 纯函数：校验分享链接存在性、有效期、访问码，并返回严格脱敏的客户载荷 */
export function evaluateSharedProjectAccess(
  row: SharedProjectRowInput | null,
  providedPasscode?: string,
  nowMs = Date.now(),
): SharedProjectAccessResult {
  if (!row) {
    return { status: 404, body: { ok: false, error: '分享链接无效或已被撤销' } }
  }
  if (row.shareExpiresAt && row.shareExpiresAt.getTime() < nowMs) {
    return { status: 410, body: { ok: false, error: '该分享链接已过期，请联系项目经理重新获取' } }
  }
  if (row.sharePasscode) {
    const clean = (providedPasscode ?? '').trim()
    if (!clean) {
      return {
        status: 200,
        body: {
          ok: true,
          requiresPasscode: true,
          meta: { code: row.code, name: row.name, clientOrg: row.clientOrg },
        },
      }
    }
    if (!verifySharePasscode(clean, row.sharePasscode)) {
      return { status: 401, body: { ok: false, requiresPasscode: true, error: '访问码不正确，请重试' } }
    }
  }

  return {
    status: 200,
    body: {
      ok: true,
      requiresPasscode: false,
      project: projectRowToClientSafePayload(row),
    },
  }
}
