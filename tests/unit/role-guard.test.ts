import { describe, expect, test } from 'bun:test'
import {
  canDeleteProject,
  canManageBackups,
  canManageCenterSettings,
  canManageGeniusCreds,
  canManageShareLinks,
  canRevokeOutcomes,
  canViewAuditLogs,
} from '@/lib/projects/role'
import {
  isAdminPasscodeConfigured,
  requireRoleGuard,
  verifyAdminPasscodeToken,
} from '@/lib/projects/role-guard'

function makeReq(headers: Record<string, string> = {}): Request {
  return new Request('https://localhost.invalid/api/test', { headers })
}

describe('Phase 21A — role capability matrix & admin passcode guard', () => {
  test('role capability matrix enforces admin / pm / researcher boundaries', () => {
    expect(canManageCenterSettings('admin')).toBe(true)
    expect(canManageCenterSettings('pm')).toBe(false)
    expect(canManageCenterSettings('researcher')).toBe(false)

    expect(canManageBackups('admin')).toBe(true)
    expect(canManageBackups('pm')).toBe(false)
    expect(canManageBackups(null)).toBe(false)

    expect(canRevokeOutcomes('admin')).toBe(true)
    expect(canRevokeOutcomes('pm')).toBe(true)
    expect(canRevokeOutcomes('researcher')).toBe(false)

    expect(canViewAuditLogs('admin')).toBe(true)
    expect(canViewAuditLogs('pm')).toBe(true)
    expect(canViewAuditLogs('researcher')).toBe(false)

    expect(canDeleteProject('admin')).toBe(true)
    expect(canManageGeniusCreds('admin')).toBe(true)
    expect(canManageShareLinks('pm')).toBe(true)
  })

  test('requireRoleGuard fails closed on missing or disallowed role', () => {
    const missing = requireRoleGuard(makeReq(), {
      allowed: ['admin'],
      actionLabel: '修改机时单价',
      env: {},
    })
    expect(missing.ok).toBe(false)
    if (!missing.ok) {
      expect(missing.status).toBe(403)
      expect(missing.reason).toBe('missing_role')
    }

    const forbidden = requireRoleGuard(makeReq({ 'x-project-role': 'researcher' }), {
      allowed: ['admin', 'pm'],
      actionLabel: '查看审计日志',
      env: {},
    })
    expect(forbidden.ok).toBe(false)
    if (!forbidden.ok) {
      expect(forbidden.status).toBe(403)
      expect(forbidden.reason).toBe('forbidden_role')
    }
  })

  test('requireRoleGuard allows matching role when CENTER_ADMIN_PASSCODE is not configured', () => {
    expect(isAdminPasscodeConfigured({})).toBe(false)
    const ok = requireRoleGuard(
      makeReq({
        'x-project-role': 'admin',
        'x-project-actor': encodeURIComponent('李主任'),
      }),
      {
        allowed: ['admin'],
        requireAdminPasscode: true,
        actionLabel: '创建热备份',
        env: {},
      },
    )
    expect(ok.ok).toBe(true)
    if (ok.ok) {
      expect(ok.role).toBe('admin')
      expect(ok.actor).toBe('李主任 (管理员)')
      expect(ok.passcodeVerified).toBe(false)
    }
  })

  test('CENTER_ADMIN_PASSCODE enforces constant-time token check for admin high-risk actions', () => {
    const env = { CENTER_ADMIN_PASSCODE: 'cryo-center-2026!' }
    expect(isAdminPasscodeConfigured(env)).toBe(true)

    const noToken = requireRoleGuard(makeReq({ 'x-project-role': 'admin' }), {
      allowed: ['admin'],
      requireAdminPasscode: true,
      actionLabel: '下载热备份',
      env,
    })
    expect(noToken.ok).toBe(false)
    if (!noToken.ok) {
      expect(noToken.reason).toBe('missing_admin_passcode')
    }

    const wrongToken = requireRoleGuard(
      makeReq({
        'x-project-role': 'admin',
        'x-center-admin-token': 'wrong-passcode',
      }),
      {
        allowed: ['admin'],
        requireAdminPasscode: true,
        actionLabel: '下载热备份',
        env,
      },
    )
    expect(wrongToken.ok).toBe(false)
    if (!wrongToken.ok) {
      expect(wrongToken.reason).toBe('invalid_admin_passcode')
    }

    const validToken = requireRoleGuard(
      makeReq({
        'x-project-role': 'admin',
        'x-center-admin-token': 'cryo-center-2026!',
      }),
      {
        allowed: ['admin'],
        requireAdminPasscode: true,
        actionLabel: '下载热备份',
        env,
      },
    )
    expect(validToken.ok).toBe(true)
    if (validToken.ok) {
      expect(validToken.passcodeVerified).toBe(true)
    }

    // pm role on admin|pm route is not blocked by admin-only passcode
    const pmAllowed = requireRoleGuard(makeReq({ 'x-project-role': 'pm' }), {
      allowed: ['admin', 'pm'],
      requireAdminPasscode: true,
      actionLabel: '撤销实测回流',
      env,
    })
    expect(pmAllowed.ok).toBe(true)
  })

  test('verifyAdminPasscodeToken rejects empty/whitespace and mismatched values', () => {
    expect(verifyAdminPasscodeToken('', 'abc')).toBe(false)
    expect(verifyAdminPasscodeToken('   ', 'abc')).toBe(false)
    expect(verifyAdminPasscodeToken('abc', '')).toBe(false)
    expect(verifyAdminPasscodeToken('abc', 'abcd')).toBe(false)
    expect(verifyAdminPasscodeToken('  secret-123  ', 'secret-123')).toBe(true)
  })
})
