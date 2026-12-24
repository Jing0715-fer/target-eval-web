/**
 * Phase 20C — 轻量不可篡改审计日志类型与脱敏工具（前后端安全复用，零 DB/Node 依赖）
 */

export type AuditAction =
  | 'outcome.ingest'
  | 'outcome.revoke'
  | 'outcome.recompute'
  | 'center_settings.update'
  | 'center_settings.reset'
  | 'project.share_update'
  | 'project.share_revoke'
  | 'project.share_batch_revoke'
  | 'rescue_playbook.apply'
  | 'backup.create'
  | 'backup.verify'
  | 'backup.download'
  | 'beamtime.allocate'
  | 'beamtime.release'
  | 'beamtime.reallocate'

export type AuditActorType = 'ui' | 'integration' | 'system'

export interface AuditLogEntry {
  id: string
  action: string
  resourceType: string
  resourceId: string
  actor: string | null
  actorType: AuditActorType
  summary: string
  diff: Record<string, unknown> | null
  createdAt: string
}

export const AUDIT_ACTION_LABELS: Record<string, string> = {
  'outcome.ingest': '实测回流入库',
  'outcome.revoke': '实测回流撤销',
  'outcome.recompute': '经验权重重算',
  'center_settings.update': '机时口径变更',
  'center_settings.reset': '机时口径重置',
  'project.share_update': '客户分享外链配置',
  'project.share_revoke': '客户分享外链撤销',
  'project.share_batch_revoke': '外链批量吊销',
  'rescue_playbook.apply': '救场方案一键落地',
  'backup.create': 'SQLite 热备份创建',
  'backup.verify': '热备份完整性校验',
  'backup.download': '热备份快照下载',
  'beamtime.allocate': '电镜机时槽位排期',
  'beamtime.release': '电镜机时槽位释放',
  'beamtime.reallocate': '止损机时转派重分配',
}

const SENSITIVE_KEY_PATTERN =
  /passcode|password|apikey|api_key|secret|token|authorization|clientorg|client_org|clientcontact|client_contact/i

function redactStringPaths(raw: string): string {
  const cleaned = raw
    .replace(/local-dir:\/\/[^\s"'`]+/gi, '[redacted-path]')
    .replace(/[A-Za-z]:\\[^\s"'`]+/g, '[redacted-path]')
    .replace(/\\\\[^\s"'`]+/g, '[redacted-path]')
  return cleaned.length > 300 ? `${cleaned.slice(0, 297)}...` : cleaned
}

/**
 * 递归剥离敏感键（passcode/apiKey/token/clientOrg/clientContact 等）并脱敏本地路径，
 * 防止审计日志意外留存凭据或客户敏感信息。
 */
export function sanitizeAuditDiff(input: unknown, depth = 0): unknown {
  if (input === null || input === undefined) return null
  if (depth > 4) return '[truncated]'

  if (typeof input === 'string') {
    return redactStringPaths(input)
  }
  if (typeof input === 'number' || typeof input === 'boolean') {
    return input
  }
  if (Array.isArray(input)) {
    return input.slice(0, 20).map(item => sanitizeAuditDiff(item, depth + 1))
  }
  if (typeof input === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, val] of Object.entries(input as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) continue
      out[key] = sanitizeAuditDiff(val, depth + 1)
    }
    return out
  }
  return String(input)
}
