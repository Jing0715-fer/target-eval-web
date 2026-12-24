import { describe, expect, test } from 'bun:test'
import {
  AUDIT_ACTION_LABELS,
  sanitizeAuditDiff,
} from '@/lib/projects/audit-log-schema'

describe('Phase 20C: AuditLog Sanitizer & Schema', () => {
  test('应递归剥离口令、Token、API Key 与客户敏感字段', () => {
    const raw = {
      projectCode: 'PRJ-2026-01',
      sharePasscode: 'secret123',
      clientOrg: '某保密生物医药公司',
      clientContact: '张总 13800000000',
      nested: {
        apiKey: 'sk-123456',
        authorization: 'Bearer xyz',
        safeMetric: 3.1,
      },
    }
    const cleaned = sanitizeAuditDiff(raw) as Record<string, unknown>
    expect(cleaned.projectCode).toBe('PRJ-2026-01')
    expect('sharePasscode' in cleaned).toBe(false)
    expect('clientOrg' in cleaned).toBe(false)
    expect('clientContact' in cleaned).toBe(false)

    const nested = cleaned.nested as Record<string, unknown>
    expect('apiKey' in nested).toBe(false)
    expect('authorization' in nested).toBe(false)
    expect(nested.safeMetric).toBe(3.1)
  })

  test('应脱敏字符串中的本地 Windows / UNC / local-dir 路径并截断超长文本', () => {
    const cleaned = sanitizeAuditDiff({
      winPath: '已保存到 D:\\Internal\\CryoEM\\secret.mrc 完成',
      uncPath: '备份于 \\\\nas01\\share\\data.star',
      localUri: 'local-dir://raw/krios/session01',
      longText: 'A'.repeat(400),
    }) as Record<string, string>

    expect(cleaned.winPath).toContain('[redacted-path]')
    expect(cleaned.winPath).not.toContain('D:\\Internal')
    expect(cleaned.uncPath).toContain('[redacted-path]')
    expect(cleaned.uncPath).not.toContain('nas01')
    expect(cleaned.localUri).toBe('[redacted-path]')
    expect(cleaned.longText.length).toBeLessThanOrEqual(300)
  })

  test('核心审计动作应全部具备中文标签映射', () => {
    expect(AUDIT_ACTION_LABELS['outcome.ingest']).toBeTruthy()
    expect(AUDIT_ACTION_LABELS['outcome.revoke']).toBeTruthy()
    expect(AUDIT_ACTION_LABELS['center_settings.update']).toBeTruthy()
    expect(AUDIT_ACTION_LABELS['project.share_update']).toBeTruthy()
    expect(AUDIT_ACTION_LABELS['rescue_playbook.apply']).toBeTruthy()
  })
})
