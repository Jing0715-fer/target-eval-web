/**
 * Phase 21A — 服务端角色与可选管理员口令防伪造守卫（仅服务端导入，含 node:crypto）。
 *
 * 设计原则：
 * 1. fail-closed 角色校验：缺失或不在 allowed 列表中的 x-project-role 一律返回 403。
 * 2. 可选管理员口令防伪造：当 .env 配置了 CENTER_ADMIN_PASSCODE 时，
 *    标记 requireAdminPasscode 的高危写/下载操作对 admin 角色额外校验
 *    x-center-admin-token（常量时间 SHA-256 + timingSafeEqual），防止浏览器伪造 Header。
 * 3. 未配置 CENTER_ADMIN_PASSCODE 时自动降级为角色头校验，保持开箱零配置体验。
 */
import crypto from 'node:crypto'
import {
  PROJECT_ROLES,
  parseActorHeader,
  parseRoleHeader,
  type ProjectRole,
} from './role'

export type RoleGuardFailureReason =
  | 'missing_role'
  | 'forbidden_role'
  | 'missing_admin_passcode'
  | 'invalid_admin_passcode'

export type RoleGuardResult =
  | {
      ok: true
      role: ProjectRole
      actor: string
      passcodeVerified: boolean
    }
  | {
      ok: false
      status: 403
      reason: RoleGuardFailureReason
      error: string
    }

function sha256Buf(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest()
}

export function isAdminPasscodeConfigured(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return Boolean(env.CENTER_ADMIN_PASSCODE?.trim())
}

/**
 * 常量时间口令比对（固定先做 SHA-256 归一化为 32 字节再 timingSafeEqual，避免长度旁路）。
 */
export function verifyAdminPasscodeToken(
  provided: string | null | undefined,
  expected: string | null | undefined,
): boolean {
  const a = provided?.trim() ?? ''
  const b = expected?.trim() ?? ''
  if (!a || !b) return false
  return crypto.timingSafeEqual(sha256Buf(a), sha256Buf(b))
}

function formatAllowedLabels(allowed: ProjectRole[]): string {
  return allowed
    .map(key => PROJECT_ROLES.find(r => r.key === key)?.label ?? key)
    .join('或')
}

export function requireRoleGuard(
  req: Request,
  opts: {
    allowed: ProjectRole[]
    actionLabel: string
    requireAdminPasscode?: boolean
    fallbackActor?: string
    env?: Record<string, string | undefined>
  },
): RoleGuardResult {
  const role = parseRoleHeader(req)
  if (!role) {
    return {
      ok: false,
      status: 403,
      reason: 'missing_role',
      error: `缺少有效操作角色，无法${opts.actionLabel}（需要：${formatAllowedLabels(opts.allowed)}）`,
    }
  }

  if (!opts.allowed.includes(role)) {
    return {
      ok: false,
      status: 403,
      reason: 'forbidden_role',
      error: `当前角色无权${opts.actionLabel}，请切换至${formatAllowedLabels(opts.allowed)}角色`,
    }
  }

  const env = opts.env ?? process.env
  const expectedPasscode = env.CENTER_ADMIN_PASSCODE?.trim() ?? ''
  let passcodeVerified = false

  if (opts.requireAdminPasscode && role === 'admin' && expectedPasscode) {
    const provided = req.headers.get('x-center-admin-token')?.trim() ?? ''
    if (!provided) {
      return {
        ok: false,
        status: 403,
        reason: 'missing_admin_passcode',
        error: `中心已启用管理员口令保护，请先输入管理员口令后再${opts.actionLabel}`,
      }
    }
    if (!verifyAdminPasscodeToken(provided, expectedPasscode)) {
      return {
        ok: false,
        status: 403,
        reason: 'invalid_admin_passcode',
        error: `管理员口令校验失败，已拦截${opts.actionLabel}`,
      }
    }
    passcodeVerified = true
  }

  const defaultLabel = PROJECT_ROLES.find(r => r.key === role)?.label ?? '成员'
  const actor = parseActorHeader(req, opts.fallbackActor ?? defaultLabel)

  return {
    ok: true,
    role,
    actor,
    passcodeVerified,
  }
}
