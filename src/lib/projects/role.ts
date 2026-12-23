/**
 * 项目管理轻量级角色权限与操作人审计助手（Phase 7）。
 * 角色分层：
 * - admin（管理员）：全权限（含删除项目、管理 Genius 全局凭据、撤销分享链接）
 * - pm（项目经理）：项目全生命周期管理、Genius 同步、分享链接、导出（不可清除全局凭据）
 * - researcher（实验员）：构建体/实验记录/交付物/附件上传/Genius 刷新（不可删除项目或管理凭据/分享）
 */

export type ProjectRole = 'admin' | 'pm' | 'researcher'

export const PROJECT_ROLES: Array<{ key: ProjectRole; label: string; desc: string }> = [
  { key: 'admin', label: '管理员', desc: '全部权限（含删除项目与 Genius 凭据管理）' },
  { key: 'pm', label: '项目经理', desc: '项目管理、Genius 同步与客户分享（不可清凭据）' },
  { key: 'researcher', label: '实验员', desc: '记录构建体/实验进展与上传附件（不可删项目）' },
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
