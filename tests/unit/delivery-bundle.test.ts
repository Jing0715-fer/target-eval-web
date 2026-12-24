import { describe, expect, test } from 'bun:test'
import JSZip from 'jszip'
import {
  buildProjectDeliveryBundle,
  evaluateDeliveryReadiness,
  type DeliveryBundleManifest,
} from '@/lib/projects/delivery-bundle'
import type { ProjectDetail } from '@/lib/projects/service'

function makeProject(overrides: Partial<ProjectDetail> = {}): ProjectDetail {
  return {
    id: 'prj_bundle_1',
    code: 'PRJ-2026-888',
    geniusCode: 'RP202612888',
    name: 'CLDN18.2 复合物 Cryo-EM 结构解析',
    clientOrg: '华康生物医药',
    owner: '李静',
    stage: 'cryoem_grid',
    priority: 'high',
    dueDate: '2026-12-30',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-23T00:00:00.000Z',
    constructs: [
      {
        id: 'c1',
        name: 'CLDN18.2-Core-Fab',
        uniprotId: 'P56856',
        residueRange: '1-261',
        tags: 'N-Flag / C-His',
        host: 'HEK293F',
        vector: 'pCAG',
        status: 'purified',
        yieldInfo: '1.8 mg/L',
        purityInfo: '>95% SEC',
        notes: '位于 D:\\internal\\secret\\sec.png 的纯化峰良好',
        createdAt: '2026-12-05T00:00:00.000Z',
        updatedAt: '2026-12-20T00:00:00.000Z',
      },
      {
        id: 'c2',
        name: 'CLDN18.2-Dropped',
        uniprotId: 'P56856',
        residueRange: '20-240',
        tags: 'His',
        host: 'E. coli',
        vector: 'pET28a',
        status: 'dropped',
        yieldInfo: null,
        purityInfo: null,
        notes: '不表达，已废弃',
        createdAt: '2026-12-02T00:00:00.000Z',
        updatedAt: '2026-12-04T00:00:00.000Z',
      },
    ],
    milestones: [
      {
        id: 'm1',
        title: '完成冷冻制样筛网',
        stage: 'cryoem_grid',
        status: 'succeeded',
        recordedAt: '2026-12-22',
        createdAt: '2026-12-22T01:00:00.000Z',
        notes: '冰层均一，颗粒分散清晰，归档于 local-dir://grids/g1',
      },
      {
        id: 'm2',
        title: '首轮去垢剂测试沉淀',
        stage: 'purification',
        status: 'failed',
        recordedAt: '2026-12-10',
        createdAt: '2026-12-10T01:00:00.000Z',
        notes: '已换用 GDN 解决',
      },
    ],
    deliverables: [
      {
        id: 'd1',
        kind: 'protein_qc',
        title: '蛋白表达纯化 QC 报告',
        status: 'delivered',
        version: 'v1.0',
        deliveredAt: '2026-12-18',
        notes: 'SEC 主峰对称',
      },
      {
        id: 'd2',
        kind: 'other',
        title: '内部草稿便签',
        status: 'draft',
        version: 'v0.1',
        deliveredAt: null,
        notes: '不应对外展示',
      },
    ],
    geniusMeta: null,
    ...overrides,
  } as ProjectDetail
}

describe('Phase 10B: 项目一键交付包 ZIP 引擎与就绪度预检', () => {
  test('evaluateDeliveryReadiness 识别完整项目、缺失材料及未阅 LIMS 风险告警', () => {
    const clean = evaluateDeliveryReadiness(makeProject())
    expect(clean.score).toBeGreaterThanOrEqual(70)
    expect(clean.checks.length).toBe(6)
    expect(clean.unackedRiskCount).toBe(0)

    const risky = evaluateDeliveryReadiness(
      makeProject({
        constructs: [],
        deliverables: [],
        geniusMeta: {
          services: [
            {
              id: 'svc_1',
              code: 'SV-001',
              name: '冷冻电镜制样',
              status: '进行中',
              nodes: [{ name: '负染制样', status: '进行中', varianceDays: 6 }],
            },
          ],
        },
      }),
    )
    expect(risky.unackedRiskCount).toBeGreaterThan(0)
    expect(risky.level).toBe('attention')
    expect(risky.checks.find(c => c.id === 'lims_risks')?.status).toBe('warn')
  })

  test('buildProjectDeliveryBundle 生成完整标准目录 ZIP、UTF-8 BOM CSV、脱敏过滤与 SHA-256 MANIFEST', async () => {
    const result = await buildProjectDeliveryBundle(makeProject(), {
      rangeDays: 0,
      sanitizeForClient: true,
      includeDocxReport: true,
      docxBuffer: Buffer.from('FAKE-DOCX-BYTES'),
      customAttachments: [{ name: 'qc-chart.png', buffer: Buffer.from('PNGDATA') }],
    })

    expect(result.filename).toContain('RP202612888-交付包-')
    expect(result.filename.endsWith('.zip')).toBe(true)
    expect(result.skippedAttachments).toHaveLength(0)

    const zip = await JSZip.loadAsync(result.buffer)
    const paths = Object.keys(zip.files)
    expect(paths).toContain('00_README_交付说明.md')
    expect(paths).toContain('MANIFEST.json')
    expect(paths.some(p => p.startsWith('01_项目进展报告/') && p.endsWith('.html'))).toBe(true)
    expect(paths.some(p => p.startsWith('01_项目进展报告/') && p.endsWith('.md'))).toBe(true)
    expect(paths.some(p => p.startsWith('01_项目进展报告/') && p.endsWith('.docx'))).toBe(true)
    expect(paths).toContain('02_构建体与实验数据/构建体清单.csv')
    expect(paths).toContain('02_构建体与实验数据/实验里程碑进度.csv')
    expect(paths).toContain('02_构建体与实验数据/交付物验收清单.csv')
    expect(paths).toContain('03_附件材料/qc-chart.png')

    // 验证 UTF-8 BOM 与对外脱敏（过滤废弃构建体、剥离本机路径、软化失败状态、过滤内部草稿）
    const constructCsv = await zip.file('02_构建体与实验数据/构建体清单.csv')!.async('string')
    expect(constructCsv.startsWith('\uFEFF')).toBe(true)
    expect(constructCsv).toContain('CLDN18.2-Core-Fab')
    expect(constructCsv).not.toContain('CLDN18.2-Dropped')
    expect(constructCsv).not.toContain('D:\\internal\\secret')
    expect(constructCsv).toContain('内部实验归档')

    const milestoneCsv = await zip.file('02_构建体与实验数据/实验里程碑进度.csv')!.async('string')
    expect(milestoneCsv).toContain('优化调整中')
    expect(milestoneCsv).not.toContain('失败/踩坑')
    expect(milestoneCsv).not.toContain('local-dir://')

    const delivCsv = await zip.file('02_构建体与实验数据/交付物验收清单.csv')!.async('string')
    expect(delivCsv).toContain('蛋白表达纯化 QC 报告')
    expect(delivCsv).not.toContain('内部草稿便签')

    // 验证 MANIFEST.json 结构与 SHA-256 校验码
    const manifest = JSON.parse(await zip.file('MANIFEST.json')!.async('string')) as DeliveryBundleManifest
    expect(manifest.schemaVersion).toBe('1.0')
    expect(manifest.sanitizedForClient).toBe(true)
    expect(manifest.files.length).toBeGreaterThanOrEqual(7)
    expect(manifest.files.every(f => /^[a-f0-9]{64}$/.test(f.sha256))).toBe(true)
  })

  test('超过单文件体积上限的附件会被安全跳过并记录到 skippedAttachments 与 MANIFEST', async () => {
    const result = await buildProjectDeliveryBundle(makeProject(), {
      maxSingleFileBytes: 10,
      customAttachments: [
        { name: 'small.txt', buffer: Buffer.from('12345') },
        { name: 'huge.mrc', buffer: Buffer.from('0123456789ABCDEF') },
      ],
    })

    expect(result.skippedAttachments).toHaveLength(1)
    expect(result.skippedAttachments[0].name).toBe('huge.mrc')

    const zip = await JSZip.loadAsync(result.buffer)
    expect(zip.file('03_附件材料/small.txt')).not.toBeNull()
    expect(zip.file('03_附件材料/huge.mrc')).toBeNull()
    const readme = await zip.file('00_README_交付说明.md')!.async('string')
    expect(readme).toContain('未打包附件说明')
    expect(readme).toContain('huge.mrc')
  })
})
