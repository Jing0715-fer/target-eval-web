/**
 * Phase 21B — 外部分享治理中心纯逻辑评估器（零 DB / Node 依赖，前后端安全复用）。
 *
 * 职责：
 * - 对全中心已开启客户只读分享的项目进行状态分桶（active / expiring_soon / expired）
 * - 标记安全风险旗标（no_passcode / never_expires / expired_lingering）
 * - 计算顶部治理 KPI 汇总与批量清理候选集合
 * - 严禁接触或输出 sharePasscode 明文、clientOrg、clientContact
 */

export type ShareLinkStatus = 'active' | 'expiring_soon' | 'expired'

export type ShareRiskFlag = 'no_passcode' | 'never_expires' | 'expired_lingering'

export type ShareRiskLevel = 'high' | 'medium' | 'low'

export type ShareBatchRevokeMode = 'revoke_one' | 'cleanup_expired' | 'revoke_all_unprotected'

export const SHARE_EXPIRING_SOON_DAYS = 7

export const SHARE_STATUS_LABELS: Record<ShareLinkStatus, string> = {
  active: '有效',
  expiring_soon: '7天内到期',
  expired: '已过期未清理',
}

export const SHARE_RISK_FLAG_LABELS: Record<ShareRiskFlag, string> = {
  no_passcode: '未设访问码',
  never_expires: '永久有效',
  expired_lingering: '过期残留',
}

export interface ShareGovernanceInput {
  id: string
  code: string
  geniusCode?: string | null
  name: string
  stage: string
  owner?: string | null
  shareToken: string | null | undefined
  hasPasscode: boolean
  shareExpiresAt: string | Date | null | undefined
  updatedAt: string | Date
}

export interface ShareGovernanceItem {
  projectId: string
  projectCode: string
  projectName: string
  stage: string
  owner: string | null
  status: ShareLinkStatus
  hasPasscode: boolean
  shareExpiresAt: string | null
  daysUntilExpiry: number | null
  riskFlags: ShareRiskFlag[]
  riskLevel: ShareRiskLevel
  sharePath: string
  updatedAt: string
}

export interface ShareGovernanceSummary {
  totalShares: number
  activeCount: number
  expiringSoonCount: number
  expiredCount: number
  unprotectedCount: number
  neverExpiresCount: number
  highRiskCount: number
}

export interface ShareGovernanceReport {
  generatedAt: string
  expiringWindowDays: number
  summary: ShareGovernanceSummary
  items: ShareGovernanceItem[]
}

const MS_PER_DAY = 86_400_000

function toValidDate(value: string | Date | null | undefined): Date | null {
  if (!value) return null
  const d = value instanceof Date ? value : new Date(value)
  return Number.isFinite(d.getTime()) ? d : null
}

function riskOrder(level: ShareRiskLevel): number {
  if (level === 'high') return 0
  if (level === 'medium') return 1
  return 2
}

function statusOrder(status: ShareLinkStatus): number {
  if (status === 'expired') return 0
  if (status === 'expiring_soon') return 1
  return 2
}

export function evaluateShareGovernance(
  rows: ShareGovernanceInput[],
  opts?: { now?: Date; expiringWindowDays?: number },
): ShareGovernanceReport {
  const now = opts?.now ?? new Date()
  const nowMs = now.getTime()
  const expiringWindowDays = Math.max(
    1,
    Math.floor(opts?.expiringWindowDays ?? SHARE_EXPIRING_SOON_DAYS),
  )
  const expiringWindowMs = expiringWindowDays * MS_PER_DAY

  const items: ShareGovernanceItem[] = []

  for (const row of rows) {
    const token = row.shareToken?.trim()
    if (!token) continue

    const expiresDate = toValidDate(row.shareExpiresAt)
    const updatedDate = toValidDate(row.updatedAt) ?? now

    let status: ShareLinkStatus = 'active'
    let daysUntilExpiry: number | null = null

    if (expiresDate) {
      const diffMs = expiresDate.getTime() - nowMs
      if (diffMs <= 0) {
        status = 'expired'
        daysUntilExpiry = Math.floor(diffMs / MS_PER_DAY)
      } else if (diffMs <= expiringWindowMs) {
        status = 'expiring_soon'
        daysUntilExpiry = Math.ceil(diffMs / MS_PER_DAY)
      } else {
        status = 'active'
        daysUntilExpiry = Math.ceil(diffMs / MS_PER_DAY)
      }
    }

    const riskFlags: ShareRiskFlag[] = []
    if (status === 'expired') {
      riskFlags.push('expired_lingering')
    }
    if (!row.hasPasscode) {
      riskFlags.push('no_passcode')
    }
    if (!expiresDate) {
      riskFlags.push('never_expires')
    }

    const riskLevel: ShareRiskLevel =
      status === 'expired' || !row.hasPasscode
        ? 'high'
        : !expiresDate || status === 'expiring_soon'
          ? 'medium'
          : 'low'

    items.push({
      projectId: row.id,
      projectCode: row.geniusCode?.trim() || row.code,
      projectName: row.name,
      stage: row.stage,
      owner: row.owner?.trim() || null,
      status,
      hasPasscode: Boolean(row.hasPasscode),
      shareExpiresAt: expiresDate ? expiresDate.toISOString() : null,
      daysUntilExpiry,
      riskFlags,
      riskLevel,
      sharePath: `/share/project/${token}`,
      updatedAt: updatedDate.toISOString(),
    })
  }

  items.sort((a, b) => {
    const rDiff = riskOrder(a.riskLevel) - riskOrder(b.riskLevel)
    if (rDiff !== 0) return rDiff
    const sDiff = statusOrder(a.status) - statusOrder(b.status)
    if (sDiff !== 0) return sDiff
    if (a.daysUntilExpiry !== null && b.daysUntilExpiry !== null) {
      if (a.daysUntilExpiry !== b.daysUntilExpiry) return a.daysUntilExpiry - b.daysUntilExpiry
    }
    return Date.parse(b.updatedAt) - Date.parse(a.updatedAt)
  })

  const summary: ShareGovernanceSummary = {
    totalShares: items.length,
    activeCount: items.filter(i => i.status === 'active').length,
    expiringSoonCount: items.filter(i => i.status === 'expiring_soon').length,
    expiredCount: items.filter(i => i.status === 'expired').length,
    unprotectedCount: items.filter(i => i.status !== 'expired' && !i.hasPasscode).length,
    neverExpiresCount: items.filter(i => i.status !== 'expired' && i.shareExpiresAt === null).length,
    highRiskCount: items.filter(i => i.riskLevel === 'high').length,
  }

  return {
    generatedAt: now.toISOString(),
    expiringWindowDays,
    summary,
    items,
  }
}

export function selectShareIdsForBatchRevoke(
  items: ShareGovernanceItem[],
  mode: 'cleanup_expired' | 'revoke_all_unprotected',
): string[] {
  if (mode === 'cleanup_expired') {
    return items.filter(i => i.status === 'expired').map(i => i.projectId)
  }
  return items.filter(i => i.status !== 'expired' && !i.hasPasscode).map(i => i.projectId)
}
