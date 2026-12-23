import { describe, expect, it } from 'bun:test'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  LocalDirPolicyError,
  assertAllowedLocalDir,
  isPathWithinRoot,
  parseAllowedLocalRootsEnv,
  resolveInsideRealRoot,
  validateDeliverableFileRef,
} from '@/lib/projects/local-dir'
import {
  canDeleteProject,
  canManageGeniusCreds,
  canManageShareLinks,
  parseActorHeader,
  parseRoleHeader,
} from '@/lib/projects/role'
import { isValidJobIdFormat } from '@/lib/projects/service'

describe('安全加固：本地目录白名单（P0-1）', () => {
  it('未配置 ALLOWED_LOCAL_ROOTS 时默认 fail-closed 拒绝所有 local-dir 绑定', async () => {
    expect(parseAllowedLocalRootsEnv('')).toEqual([])
    await expect(assertAllowedLocalDir(os.tmpdir(), '')).rejects.toThrow(LocalDirPolicyError)
    await expect(validateDeliverableFileRef(`local-dir://${os.tmpdir()}`, '')).rejects.toThrow(
      LocalDirPolicyError,
    )
    // 非 local-dir:// 的普通外部链接或文件名不受影响
    expect(await validateDeliverableFileRef('https://example.com/report.pdf', '')).toBe(
      'https://example.com/report.pdf',
    )
  })

  it('仅放行白名单根内部目录，拒绝根外路径与 .. 穿越', async () => {
    const base = await fs.mkdtemp(path.join(os.tmpdir(), 'te-local-dir-test-'))
    const subDir = path.join(base, 'project-a')
    const fileInSub = path.join(subDir, 'summary.txt')
    await fs.mkdir(subDir, { recursive: true })
    await fs.writeFile(fileInSub, 'hello', 'utf-8')

    try {
      const realSub = await assertAllowedLocalDir(subDir, base)
      const realBase = await fs.realpath(base)
      expect(isPathWithinRoot(realBase, realSub)).toBe(true)

      const ref = await validateDeliverableFileRef(`local-dir://${subDir}`, base)
      expect(ref).toBe(`local-dir://${realSub}`)

      // 合法子文件放行
      const resolvedFile = await resolveInsideRealRoot(realSub, 'summary.txt')
      expect(resolvedFile).toBe(await fs.realpath(fileInSub))

      // ../ 穿越被拦截
      await expect(resolveInsideRealRoot(realSub, '../outside.txt')).rejects.toThrow(
        LocalDirPolicyError,
      )
      // 根外目录被拦截
      await expect(assertAllowedLocalDir(os.tmpdir(), subDir)).rejects.toThrow(LocalDirPolicyError)
    } finally {
      await fs.rm(base, { recursive: true, force: true })
    }
  })
})

describe('安全加固：角色 fail-closed 与 actor 安全解码（P1-1 / P3-1）', () => {
  it('省略或传入非法 x-project-role 时返回 null 且所有管理权限均拒绝', () => {
    const noRoleReq = new Request('http://localhost/api/projects/p1', { method: 'DELETE' })
    const badRoleReq = new Request('http://localhost/api/projects/p1', {
      method: 'DELETE',
      headers: { 'x-project-role': 'superadmin' },
    })
    const adminReq = new Request('http://localhost/api/projects/p1', {
      method: 'DELETE',
      headers: { 'x-project-role': 'admin' },
    })

    expect(parseRoleHeader(noRoleReq)).toBeNull()
    expect(parseRoleHeader(badRoleReq)).toBeNull()
    expect(canDeleteProject(parseRoleHeader(noRoleReq))).toBe(false)
    expect(canManageShareLinks(parseRoleHeader(noRoleReq))).toBe(false)
    expect(canManageGeniusCreds(parseRoleHeader(noRoleReq))).toBe(false)

    expect(parseRoleHeader(adminReq)).toBe('admin')
    expect(canDeleteProject(parseRoleHeader(adminReq))).toBe(true)
  })

  it('畸形 URI 编码的 x-project-actor 不抛 URIError，安全回退原文', () => {
    const malformedReq = new Request('http://localhost/api/projects/p1/share', {
      method: 'POST',
      headers: {
        'x-project-role': 'admin',
        'x-project-actor': '%E0%A4%A',
      },
    })
    expect(() => parseActorHeader(malformedReq, '项目经理')).not.toThrow()
    expect(parseActorHeader(malformedReq, '项目经理')).toBe('%E0%A4%A (管理员)')
  })
})

describe('安全加固：评估作业 ID 格式校验（P2-1）', () => {
  it('接受标准 cuid，拒绝路径穿越与畸形 ID', () => {
    expect(isValidJobIdFormat('cmwkbcd0g0000uy2awgz7xvqi')).toBe(true)
    expect(isValidJobIdFormat('../secret')).toBe(false)
    expect(isValidJobIdFormat('..\\secret')).toBe(false)
    expect(isValidJobIdFormat('short')).toBe(false)
  })
})
