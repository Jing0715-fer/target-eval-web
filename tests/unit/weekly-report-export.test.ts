import { describe, expect, test } from 'bun:test'
import { renderClientWeeklyHtml } from '@/lib/projects/weekly-report'
import {
  formatPortfolioWeeklyReport,
  renderPortfolioWeeklyHtml,
} from '@/lib/projects/portfolio-weekly-report'
import type { ProjectDetail } from '@/lib/projects/service'

function makeDetail(overrides: Partial<ProjectDetail> = {}): ProjectDetail {
  return {
    id: 'prj_10a_1',
    code: 'PRJ-2026-101',
    geniusCode: 'RP202612101',
    name: 'EGFR-T790M Cryo-EM 结构解析',
    clientOrg: '星辰生物医药有限公司',
    owner: '李静',
    stage: 'cryoem_grid',
    priority: 'high',
    dueDate: '2026-12-30',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-23T00:00:00.000Z',
    constructs: [],
    milestones: [
      {
        id: 'm1',
        title: '完成 300kV 冷冻制样筛选，冰层均一',
        stage: 'cryoem_grid',
        status: 'succeeded',
        recordedAt: '2026-12-22',
        createdAt: '2026-12-22T02:00:00.000Z',
        notes: '粒子分散良好',
      },
    ],
    deliverables: [
      {
        id: 'd1',
        kind: 'protein_qc',
        title: '蛋白纯化 QC 报告',
        status: 'delivered',
        version: 'v1.0',
        deliveredAt: '2026-12-18',
        notes: null,
      },
    ],
    ...overrides,
  } as ProjectDetail
}

describe('Phase 10A: 客户版周报 A4 PDF/HTML 排版与保密脱敏', () => {
  test('renderClientWeeklyHtml 输出 A4 打印样式、打印工具条、KPI 概览带与有序列表，并转义 XSS', () => {
    const html = renderClientWeeklyHtml({
      code: 'RP202612101',
      name: 'EGFR <script>alert(1)</script> 项目',
      clientOrg: '测试客户',
      periodLabel: '近 7 天（截至 2026-12-24）',
      stageLabel: '冷冻制样',
      progress: 68,
      sanitized: true,
      stats: {
        constructCount: 4,
        milestoneCount: 3,
        deliverableCount: 2,
        geniusServiceCount: 1,
      },
      markdown: [
        '# 忽略重复标题',
        '',
        '> 本期顺利完成冷冻制样筛网。',
        '',
        '## 下周计划',
        '1. 启动 Krios 正式数据收集',
        '2. 完成 2D 分类与初始三维重构',
        '',
        '| 构建体 | 状态 |',
        '| --- | --- |',
        '| EGFR-Core | 已纯化 |',
      ].join('\n'),
    })

    expect(html).toContain('@page')
    expect(html).toContain('size: A4')
    expect(html).toContain('print-toolbar')
    expect(html).toContain('window.print()')
    expect(html).toContain('对外脱敏版')
    expect(html).toContain('kpi-grid')
    expect(html).toContain('构建体设计')
    expect(html).toContain('<ol>')
    expect(html).toContain('启动 Krios 正式数据收集')
    expect(html).toContain('tabular-nums')
    expect(html).not.toContain('<script>alert(1)</script>')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
  })

  test('组合周报启用 maskClientTargetPairing 时分离客户单位与靶点明细，避免保密信息配对泄露', () => {
    const p1 = makeDetail({
      id: 'p1',
      geniusCode: 'RP-A01',
      name: 'CLDN18.2 复合物解析',
      clientOrg: '华康创新药业',
    })
    const p2 = makeDetail({
      id: 'p2',
      geniusCode: 'RP-B02',
      name: 'GPR84 膜蛋白结构解析',
      clientOrg: '清源生物研究所',
    })

    const masked = formatPortfolioWeeklyReport([p1, p2], {
      rangeDays: 30,
      sanitizeForClient: true,
      maskClientTargetPairing: true,
    })

    expect(masked.maskedClientTargetPairing).toBe(true)
    expect(masked.markdown).toContain('已分离客户单位与靶点明细')
    expect(masked.markdown).toContain('合作单位概览（脱敏聚合）')
    expect(masked.markdown).toContain('2')
    expect(masked.markdown).toContain('| 保密脱敏 |')
    expect(masked.markdown).not.toContain('华康创新药业')
    expect(masked.markdown).not.toContain('清源生物研究所')

    const unmasked = formatPortfolioWeeklyReport([p1, p2], {
      rangeDays: 30,
      sanitizeForClient: true,
      maskClientTargetPairing: false,
    })
    expect(unmasked.maskedClientTargetPairing).toBe(false)
    expect(unmasked.markdown).toContain('华康创新药业')
    expect(unmasked.markdown).toContain('清源生物研究所')
  })

  test('renderPortfolioWeeklyHtml 输出跨项目副标题与 4 宫格自定义 KPI', () => {
    const report = formatPortfolioWeeklyReport([makeDetail()], {
      rangeDays: 30,
      sanitizeForClient: true,
      maskClientTargetPairing: true,
    })
    const html = renderPortfolioWeeklyHtml(report)

    expect(html).toContain('跨项目周报汇总')
    expect(html).toContain('对外脱敏版')
    expect(html).toContain('涵盖项目')
    expect(html).toContain('平均进度')
    expect(html).toContain('交付物达成')
    expect(html).toContain('size: A4')
  })
})
