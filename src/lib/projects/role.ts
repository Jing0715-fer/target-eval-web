/**
 * 项目管理轻量级角色权限与操作人审计助手（Phase 7 + Phase 21A）。
 * 角色分层：
 * - admin（管理员）：全权限（含删除项目、修改中心机时单价、管理 Genius 全局凭据、撤销分享链接、管理热备份）
 * - pm（项目经理）：项目全生命周期管理、Genius 同步、分享链接、实测回流撤销/重算、查看审计日志
 * - researcher（实验员）：构建体/实验记录/交付物/附件上传/Genius 刷新（不可删除项目或执行治理级写操作）
 *
 * 注意：本文件保持零 Node/DB 依赖，供客户端组件与服务端路由安全复用。
 */

export type ProjectRole = 'admin' | 'pm' | 'researcher'

export const ROLE_STORAGE_KEY = 'targeteval.projectRole'
export const ACTOR_STORAGE_KEY = 'targeteval.projectActor'
export const ADMIN_TOKEN_SESSION_KEY = 'targeteval.centerAdminToken'

export const PROJECT_ROLES: Array<{ key: ProjectRole; label: string; desc: string }> = [
  { key: 'admin', label: '管理员', desc: '全部权限（含删除项目、机时单价、热备份与凭据管理）' },
  { key: 'pm', label: '项目经理', desc: '项目管理、Genius 同步、客户分享、回流撤销与审计查看' },
  { key: 'researcher', label: '实验员', desc: '记录构建体/实验进展与上传附件（不可删项目或修改治理配置）' },
]

export function canDeleteProject(role: ProjectRole | null | undefined): boolean {
  return role === 'admin'
}

export function canManageShareLinks(role: ProjectRole | null | undefined): boolean {
  return role === 'admin' || role === 'pm'
}

export function canManageGeniusCreds(role: ProjectRole | null | undefined): boolean {
  return role === 'admin'
}

export function canManageCenterSettings(role: ProjectRole | null | undefined): boolean {
  return role === 'admin'
}

export function canRevokeOutcomes(role: ProjectRole | null | undefined): boolean {
  return role === 'admin' || role === 'pm'
}

export function canManageBackups(role: ProjectRole | null | undefined): boolean {
  return role === 'admin'
}

export function canViewAuditLogs(role: ProjectRole | null | undefined): boolean {
  return role === 'admin' || role === 'pm'
}

/**
 * 解析角色请求头（fail-closed：缺失或非法一律返回 null，不再默认提权为 admin）。
 */
export function parseRoleHeader(req: Request): ProjectRole | null {
  const raw = req.headers.get('x-project-role')?.trim().toLowerCase()
  if (raw === 'admin' || raw === 'pm' || raw === 'researcher') return raw
  return null
}

/**
 * 安全解析操作人请求头（捕获畸形 URI 编码异常，回退原始文本并截断长度）。
 */
export function parseActorHeader(req: Request, fallback = '成员'): string {
  const raw = req.headers.get('x-project-actor') || ''
  let decoded = raw
  try {
    decoded = decodeURIComponent(raw)
  } catch {
    decoded = raw
  }
  const actor = decoded.trim().slice(0, 64)
  const role = parseRoleHeader(req)
  const rLabel = role ? PROJECT_ROLES.find(r => r.key === role)?.label ?? '' : ''
  if (actor) return rLabel ? `${actor} (${rLabel})` : actor
  return fallback
}

/** 客户端读取当前持久化角色（与项目工作区默认 'admin' 保持兼容）。 */
export function readStoredProjectRole(): ProjectRole {
  if (typeof window === 'undefined') return 'admin'
  const raw = window.localStorage.getItem(ROLE_STORAGE_KEY)?.trim().toLowerCase()
  if (raw === 'admin' || raw === 'pm' || raw === 'researcher') return raw
  return 'admin'
}

/** 客户端读取当前持久化操作人名称。 */
export function readStoredProjectActor(role?: ProjectRole): string {
  const activeRole = role ?? readStoredProjectRole()
  const fallback = PROJECT_ROLES.find(r => r.key === activeRole)?.label ?? '管理员'
  if (typeof window === 'undefined') return fallback
  const raw = window.localStorage.getItem(ACTOR_STORAGE_KEY)?.trim()
  return raw || fallback
}

/** 客户端读写会话级管理员口令（仅存 sessionStorage，关闭标签页自动清除）。 */
export function getSessionAdminToken(): string {
  if (typeof window === 'undefined') return ''
  return window.sessionStorage.getItem(ADMIN_TOKEN_SESSION_KEY)?.trim() ?? ''
}

export function setSessionAdminToken(token: string | null): void {
  if (typeof window === 'undefined') return
  const cleaned = token?.trim() ?? ''
  if (cleaned) {
    window.sessionStorage.setItem(ADMIN_TOKEN_SESSION_KEY, cleaned)
  } else {
    window.sessionStorage.removeItem(ADMIN_TOKEN_SESSION_KEY)
  }
}

/**
 * 客户端统一构造角色/操作人/可选管理员口令请求头。
 */
export function buildProjectAuthHeaders(opts?: {
  role?: ProjectRole
  actor?: string
  adminToken?: string | null
  json?: boolean
}): Record<string, string> {
  const role = opts?.role ?? readStoredProjectRole()
  const actor = opts?.actor ?? readStoredProjectActor(role)
  const token =
    opts?.adminToken !== undefined ? (opts.adminToken ?? '').trim() : getSessionAdminToken()

  const headers: Record<string, string> = {
    'x-project-role': role,
    'x-project-actor': encodeURIComponent(actor),
  }
  if (opts?.json) {
    headers['Content-Type'] = 'application/json'
  }
  if (token) {
    headers['x-center-admin-token'] = token
  }
  return headers
}
