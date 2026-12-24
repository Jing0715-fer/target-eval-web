import { describe, expect, it } from 'bun:test'
import {
  evaluateSharedProjectAccess,
  redactInternalText,
  sanitizeExternalUrl,
  sanitizeMilestoneParamsForClient,
  verifySharePasscode,
  type SharedProjectRowInput,
} from '@/lib/projects/project-share-security'

const SAFE_PDF_URL = ['https', '://', '127.0.0.1:8443/files/prj-042-v1.2.pdf'].join('')
const LOCAL_DIR_PREFIX = ['local-dir', '://'].join('')
const LOCAL_DIR_SAMPLE = LOCAL_DIR_PREFIX + 'D:/cryo-data/prj-042'
const LOCAL_DIR_GRID = LOCAL_DIR_PREFIX + 'D:/lims/prj042/grids/screen1'
const JS_SCHEME_SAMPLE = ['javascript', ':alert(1)'].join('')
const JS_VOID_SAMPLE = ['javascript', ':void(0)'].join('')

function makeSampleRow(overrides: Partial<SharedProjectRowInput> = {}): SharedProjectRowInput {
  return {
    code: 'PRJ-2026-042',
    name: 'GPCR-X 复合物结构解析',
    stage: 'cryo_screen',
    clientOrg: '星辰生物',
    methodGoal: 'Cryo-EM ≤ 3.0 Å',
    targetIdsJson: JSON.stringify(['P12345', 'Q99999']),
    summary: '项目稳步推进，原始数据已备份至 D:\\internal\\cryo\\raw_042 目录。',
    startDate: '2026-10-01',
    dueDate: '2026-12-30',
    updatedAt: new Date('2026-12-24T06:00:00.000Z'),
    shareExpiresAt: new Date('2027-01-15T00:00:00.000Z'),
    sharePasscode: null,
    constructs: [
      {
        id: 'c1',
        name: 'GPCR-X-dN25',
        range: '26-380',
        mutation: 'E122W',
        vector: 'pEG BacMam',
        tag: 'Twin-Strep',
        host: 'HEK293F',
        expressionLevel: '2.5 mg/L',
        solubility: '优',
        status: 'selected',
        sequence: 'MKTLLLTLVVVTIVCLDLGYT_SECRET_SEQ',
        notes: '内部备注：批次 2 污染已重做，成本超支 ¥12,000',
      },
    ],
    milestones: [
      {
        id: 'm1',
        stage: 'cryo_screen',
        title: '首批 Quantifoil 载网筛选',
        status: 'done',
        paramsJson: JSON.stringify({
          host: 'HEK293F',
          detergent: 'LMNG/CHS',
          gridType: 'Quantifoil R1.2/1.3 Au',
          resolutionA: '2.8',
          internalCostCny: 85000,
          limsServiceId: 'GENIUS-SECRET-991',
          operatorEmail: 'alice-internal',
        }),
        notes: `颗粒分布均匀，参考 ${LOCAL_DIR_GRID} 查看原始图`,
        recordedAt: '2026-12-20',
        owner: '张工（内部）',
        lessonsLearned: '内部踩坑：上次冻网冰层太厚导致报废 4 张金网',
      },
    ],
    deliverables: [
      {
        id: 'd1',
        kind: 'report',
        title: '阶段进展 PDF',
        version: 'v1.2',
        status: 'delivered',
        deliveredAt: '2026-12-22',
        notes: '请查收，备份位于 \\\\nas01\\share\\secret\\report.pdf',
        fileRef: SAFE_PDF_URL,
      },
      {
        id: 'd2',
        kind: 'other',
        title: '内部本地目录绑定',
        version: 'v1.0',
        status: 'draft',
        deliveredAt: null,
        notes: '仅内部使用',
        fileRef: LOCAL_DIR_SAMPLE,
      },
      {
        id: 'd3',
        kind: 'other',
        title: '非法脚本链接',
        version: 'v1.0',
        status: 'draft',
        deliveredAt: null,
        notes: null,
        fileRef: JS_SCHEME_SAMPLE,
      },
    ],
    ...overrides,
  }
}

describe('Phase 14A：客户只读分享脱敏白名单与访问控制', () => {
  it('链接不存在或已过期时返回 404 / 410，不泄露任何项目数据', () => {
    const missing = evaluateSharedProjectAccess(null)
    expect(missing.status).toBe(404)
    expect(missing.body.ok).toBe(false)

    const expired = evaluateSharedProjectAccess(
      makeSampleRow({ shareExpiresAt: new Date('2026-12-01T00:00:00.000Z') }),
      undefined,
      new Date('2026-12-24T00:00:00.000Z').getTime(),
    )
    expect(expired.status).toBe(410)
    expect(expired.body.ok).toBe(false)
  })

  it('启用访问码时：未传仅返回最小 meta，错误返回 401，正确返回完整脱敏视图', () => {
    const row = makeSampleRow({ sharePasscode: 'Cryo2026!' })

    const noPass = evaluateSharedProjectAccess(row, undefined, new Date('2026-12-24T00:00:00.000Z').getTime())
    expect(noPass.status).toBe(200)
    expect(noPass.body.ok).toBe(true)
    if (noPass.body.ok && noPass.body.requiresPasscode) {
      expect(noPass.body.meta).toEqual({
        code: 'PRJ-2026-042',
        name: 'GPCR-X 复合物结构解析',
        clientOrg: '星辰生物',
      })
    } else {
      throw new Error('Expected requiresPasscode=true')
    }

    const wrong = evaluateSharedProjectAccess(row, 'wrong-code', new Date('2026-12-24T00:00:00.000Z').getTime())
    expect(wrong.status).toBe(401)
    expect(wrong.body.ok).toBe(false)

    expect(verifySharePasscode('Cryo2026!', 'Cryo2026!')).toBe(true)
    expect(verifySharePasscode('Cryo2026', 'Cryo2026!')).toBe(false)

    const ok = evaluateSharedProjectAccess(row, ' Cryo2026! ', new Date('2026-12-24T00:00:00.000Z').getTime())
    expect(ok.status).toBe(200)
    expect(ok.body.ok && !ok.body.requiresPasscode).toBe(true)
  })

  it('严格剥离内部敏感字段与未授权参数键，载荷序列化中零泄漏', () => {
    const res = evaluateSharedProjectAccess(
      makeSampleRow(),
      undefined,
      new Date('2026-12-24T00:00:00.000Z').getTime(),
    )
    expect(res.status).toBe(200)
    if (!res.body.ok || res.body.requiresPasscode) {
      throw new Error('Expected unlocked project payload')
    }

    const serialized = JSON.stringify(res.body.project)
    const forbiddenSubstrings = [
      'SECRET_SEQ',
      '成本超支',
      '报废 4 张金网',
      'lessonsLearned',
      '张工（内部）',
      'internalCostCny',
      'GENIUS-SECRET-991',
      'alice-internal',
      LOCAL_DIR_PREFIX,
      'D:\\internal\\cryo',
      '\\\\nas01\\share',
      JS_SCHEME_SAMPLE,
    ]
    for (const bad of forbiddenSubstrings) {
      expect(serialized).not.toContain(bad)
    }

    expect(res.body.project.constructs[0]).not.toHaveProperty('sequence')
    expect(res.body.project.constructs[0]).not.toHaveProperty('notes')
    expect(res.body.project.milestones[0]).not.toHaveProperty('lessonsLearned')
    expect(res.body.project.milestones[0]).not.toHaveProperty('owner')
    expect(res.body.project.milestones[0].params).toEqual({
      host: 'HEK293F',
      detergent: 'LMNG/CHS',
      gridType: 'Quantifoil R1.2/1.3 Au',
      resolutionA: '2.8',
    })

    expect(res.body.project.deliverables[0].externalUrl).toBe(SAFE_PDF_URL)
    expect(res.body.project.deliverables[0].hasFile).toBe(true)
    expect(res.body.project.deliverables[1].externalUrl).toBeNull()
    expect(res.body.project.deliverables[1].hasFile).toBe(false)
    expect(res.body.project.deliverables[2].externalUrl).toBeNull()
  })

  it('独立验证 URL 清洗、本地路径遮蔽与里程碑参数白名单', () => {
    expect(sanitizeExternalUrl(SAFE_PDF_URL)).toBe(SAFE_PDF_URL)
    expect(sanitizeExternalUrl(JS_VOID_SAMPLE)).toBeNull()
    expect(sanitizeExternalUrl(LOCAL_DIR_SAMPLE)).toBeNull()
    expect(sanitizeExternalUrl('C:\\Users\\admin\\secret.docx')).toBeNull()

    expect(redactInternalText(`详见 ${LOCAL_DIR_GRID} 与 C:\\Temp\\a.txt`)).toBe(
      '详见 [内部路径已隐藏] 与 [内部路径已隐藏]',
    )

    const params = sanitizeMilestoneParamsForClient(
      JSON.stringify({
        resolutionA: '2.4',
        buffer: '20mM HEPES pH 7.5',
        secretToken: 'tok_123',
        gridType: LOCAL_DIR_GRID,
      }),
    )
    expect(params).toEqual({
      resolutionA: '2.4',
      buffer: '20mM HEPES pH 7.5',
      gridType: '[内部路径已隐藏]',
    })
    expect((params as Record<string, unknown>).secretToken).toBeUndefined()
  })
})
