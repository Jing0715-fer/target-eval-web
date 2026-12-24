/**
 * Phase 14D — 下游冷冻电镜工具链标准回推与先验契约导出工具模块（纯逻辑，零 DB 依赖）
 *
 * - verifyIntegrationBearerToken: Fail-closed Bearer Token 恒定时间校验
 * - IngestOutcomeRequestSchema / parseIngestOutcomeRequest: 面向 StructAgent / MolVision / CryoSPARC / RELION / LIMS 的标准回推契约
 * - buildProjectOutcomeContractExport: 导出脱敏后的项目构建体序列与本中心实测先验 JSON（供下游直接消费）
 */
import { createHash, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import {
  TARGET_OUTCOME_SCHEMA_VERSION,
  TargetOutcomeSchema,
  type TargetOutcomeV1,
  type TargetPriorSummary,
} from './target-outcome-contract'

export const INTEGRATION_SOURCE_SYSTEMS = [
  'struct_agent',
  'molvision',
  'cryosparc',
  'relion',
  'lims',
  'custom',
] as const

export type IntegrationSourceSystem = (typeof INTEGRATION_SOURCE_SYSTEMS)[number]

export type IntegrationAuthResult =
  | { ok: true }
  | { ok: false; status: 401 | 503; error: string }

function sha256Digest(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest()
}

/**
 * 校验外部集成 Bearer Token（Fail-Closed）：
 * - 未配置预期 Token（如未设置 INTEGRATION_API_TOKEN）时返回 503，拒绝开放写入
 * - 缺失/格式错误/不匹配时返回 401，全程使用 SHA-256 + timingSafeEqual 避免时序侧信道
 */
export function verifyIntegrationBearerToken(
  authHeader: string | null | undefined,
  expectedToken: string | null | undefined,
): IntegrationAuthResult {
  const expected = expectedToken?.trim() ?? ''
  if (!expected) {
    return {
      ok: false,
      status: 503,
      error: 'INTEGRATION_API_TOKEN 未配置，下游工具链回推接口已默认关闭',
    }
  }

  const raw = authHeader?.trim() ?? ''
  const match = /^Bearer\s+(\S+)$/i.exec(raw)
  if (!match || !match[1]) {
    return {
      ok: false,
      status: 401,
      error: '缺少有效的 Authorization: Bearer <token> 请求头',
    }
  }

  const providedDigest = sha256Digest(match[1])
  const expectedDigest = sha256Digest(expected)
  if (!timingSafeEqual(providedDigest, expectedDigest)) {
    return {
      ok: false,
      status: 401,
      error: '集成凭证无效',
    }
  }

  return { ok: true }
}

const EXTERNAL_RUN_ID_RE = /^[A-Za-z0-9._:-]{2,80}$/

export const IngestOutcomeRequestSchema = TargetOutcomeSchema.extend({
  externalRunId: z
    .string()
    .trim()
    .regex(EXTERNAL_RUN_ID_RE, 'externalRunId 为必填幂等键（2~80 位字母/数字/._:-）'),
  projectId: z.string().trim().min(1).max(80).optional(),
  projectCode: z.string().trim().min(1).max(80).optional(),
  sourceSystem: z.enum(INTEGRATION_SOURCE_SYSTEMS).default('custom'),
}).refine(v => Boolean(v.projectId || v.projectCode), {
  message: '必须提供 projectId 或 projectCode 之一以定位目标项目',
  path: ['projectId'],
})

export type IngestOutcomeRequest = z.infer<typeof IngestOutcomeRequestSchema>

export type ParseIngestOutcomeResult =
  | { ok: true; data: IngestOutcomeRequest }
  | { ok: false; error: string; issues: string[] }

export function parseIngestOutcomeRequest(raw: unknown): ParseIngestOutcomeResult {
  const res = IngestOutcomeRequestSchema.safeParse(raw)
  if (res.success) {
    return { ok: true, data: res.data }
  }
  const issues = res.error.issues.map(i => {
    const path = i.path.length > 0 ? `${i.path.join('.')}: ` : ''
    return `${path}${i.message}`
  })
  return {
    ok: false,
    error: issues[0] || '无效的下游回推请求体',
    issues,
  }
}

/**
 * 从 IngestOutcomeRequest 提取纯 TargetOutcomeV1 负载，供核心契约函数复用。
 */
export function extractTargetOutcomeFromIngest(req: IngestOutcomeRequest): TargetOutcomeV1 {
  const { projectId: _pid, projectCode: _pcode, sourceSystem: _src, ...outcome } = req
  return outcome
}

export interface ProjectContractConstructInput {
  id: string
  name: string
  targetId?: string | null
  range?: string | null
  mutation?: string | null
  vector?: string | null
  tag?: string | null
  host?: string | null
  status?: string | null
  sequence?: string | null
}

export interface ProjectContractExportInput {
  id: string
  code: string
  geniusCode?: string | null
  name: string
  stage: string
  methodGoal?: string | null
  targetIds: string[]
  updatedAt: string
  constructs: ProjectContractConstructInput[]
}

export interface ExportedConstructContract {
  id: string
  name: string
  targetId: string | null
  range: string | null
  mutation: string | null
  vector: string | null
  tag: string | null
  host: string | null
  status: string | null
  sequence: string | null
  sequenceLength: number
}

export interface ProjectOutcomeContractExport {
  schemaVersion: typeof TARGET_OUTCOME_SCHEMA_VERSION
  exportedAt: string
  project: {
    id: string
    code: string
    geniusCode: string | null
    name: string
    stage: string
    methodGoal: string | null
    targetIds: string[]
    updatedAt: string
  }
  constructs: ExportedConstructContract[]
  priors: Record<string, TargetPriorSummary>
}

function normalizeProteinSequence(raw: string | null | undefined): string | null {
  if (!raw) return null
  const cleaned = raw.replace(/\s+/g, '').toUpperCase()
  return cleaned.length > 0 ? cleaned : null
}

/**
 * 构建供下游工具链（StructAgent / MolVision / CryoSPARC）直接消费的项目先验契约 JSON。
 * 严格白名单字段，不暴露客户单位（clientOrg）、联系人（clientContact）、分享口令等敏感信息。
 */
export function buildProjectOutcomeContractExport(
  detail: ProjectContractExportInput,
  priors: Record<string, TargetPriorSummary>,
  exportedAt?: string,
): ProjectOutcomeContractExport {
  const normalizedTargets = [
    ...new Set(detail.targetIds.map(t => t.trim().toUpperCase()).filter(Boolean)),
  ]

  const constructs: ExportedConstructContract[] = detail.constructs.map(c => {
    const seq = normalizeProteinSequence(c.sequence)
    return {
      id: c.id,
      name: c.name,
      targetId: c.targetId?.trim().toUpperCase() || null,
      range: c.range ?? null,
      mutation: c.mutation ?? null,
      vector: c.vector ?? null,
      tag: c.tag ?? null,
      host: c.host ?? null,
      status: c.status ?? null,
      sequence: seq,
      sequenceLength: seq ? seq.length : 0,
    }
  })

  return {
    schemaVersion: TARGET_OUTCOME_SCHEMA_VERSION,
    exportedAt: exportedAt ?? new Date().toISOString(),
    project: {
      id: detail.id,
      code: detail.code,
      geniusCode: detail.geniusCode ?? null,
      name: detail.name,
      stage: detail.stage,
      methodGoal: detail.methodGoal ?? null,
      targetIds: normalizedTargets,
      updatedAt: detail.updatedAt,
    },
    constructs,
    priors,
  }
}
