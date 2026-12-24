import { describe, expect, test } from 'bun:test'
import {
  buildCenterStatsReport,
  classifyCenterTrack,
  classifyClientCategory,
  renderCenterStatsCsv,
  renderCenterStatsHtml,
  type CenterStatsProjectInput,
} from '@/lib/projects/center-stats-report'

const SAMPLE_PROJECTS: CenterStatsProjectInput[] = [
  {
    id: 'p1',
    code: 'PRJ-2026-001',
    name: 'EGFR-Fab 复合物冷冻电镜结构解析',
    stage: 'delivered',
    clientOrg: '恒瑞医药股份有限公司',
    owner: '李静',
    coOwners: ['张伟', '王敏'],
    methodGoal: 'Cryo-EM SPA 高分辨解析',
    startDate: '2026-01-05',
    deliveredAt: '2026-02-20',
    sampleCount: 2,
    targetIds: ['P00533'],
  },
  {
    id: 'p2',
    code: 'PRJ-2026-002',
    name: '病毒颗粒 Cryo-ET 原位断层成像',
    stage: 'delivered',
    clientOrg: '清华大学生命科学学院',
    owner: '张伟',
    coOwners: ['李静'],
    methodGoal: 'Cryo-ET TOMO 断层扫描',
    startDate: '2026-03-01',
    deliveredAt: '2026-04-15',
    sampleCount: 1,
    targetIds: ['Q99999'],
  },
  {
    id: 'p3',
    code: 'PRJ-2026-003',
    name: '抗体样品负染初筛与均一性表征',
    stage: 'delivered',
    clientOrg: '北京协和医院',
    owner: '王敏',
    methodGoal: '负染 NS-EM 初筛表征',
    startDate: '2026-05-01',
    deliveredAt: '2026-05-10',
    sampleCount: 3,
  },
  {
    id: 'p4',
    code: 'PRJ-2026-004',
    name: '膜通道自研方法学验证',
    stage: 'delivered',
    clientOrg: '内部自研',
    businessType: 'self_developed',
    owner: '李静',
    methodGoal: 'Cryo-EM 单颗粒结构解析',
    startDate: '2026-07-01',
    deliveredAt: '2026-08-12',
    sampleCount: 1,
  },
  {
    id: 'p5',
    code: 'PRJ-2025-010',
    name: '2025 基期 GPCR 单颗粒项目',
    stage: 'delivered',
    clientOrg: 'Novartis Institutes',
    owner: '李静',
    coOwners: ['张伟'],
    methodGoal: 'Cryo-EM SPA',
    startDate: '2025-02-01',
    deliveredAt: '2025-03-18',
    sampleCount: 2,
  },
  {
    id: 'p6',
    code: 'PRJ-2026-099',
    name: '在研膜蛋白纯化阶段项目',
    stage: 'purification',
    clientOrg: '百济神州生物科技',
    owner: '张伟',
    methodGoal: 'Cryo-EM SPA',
    startDate: '2026-06-01',
  },
]

describe('center-stats-report (Phase 11A)', () => {
  test('正确分类 SPA、TOMO、负染筛选与合作单位属性', () => {
    expect(classifyCenterTrack({ methodGoal: 'Cryo-EM SPA 高分辨', name: '' })).toBe('spa')
    expect(classifyCenterTrack({ methodGoal: 'Cryo-ET TOMO', name: '' })).toBe('tomo')
    expect(classifyCenterTrack({ methodGoal: '负染 NS-EM 表征', name: '' })).toBe('screening_nsem')
    expect(classifyClientCategory('恒瑞医药股份有限公司')).toBe('pharma')
    expect(classifyClientCategory('清华大学生命科学学院')).toBe('academic')
    expect(classifyClientCategory('北京协和医院')).toBe('hospital')
    expect(classifyClientCategory('Novartis Institutes')).toBe('overseas')
    expect(classifyClientCategory('内部自研', 'self_developed')).toBe('internal')
  })

  test('SPA 总量严格排除 TOMO 与负染筛选，并准确计算年度同比与双口径团队统计', () => {
    const report = buildCenterStatsReport(SAMPLE_PROJECTS, {
      year: 2026,
      compareYear: 2025,
      quarter: 0,
      maskClientTargetPairing: true,
    })

    // 2026 交付：p1(SPA 2) + p2(TOMO 1) + p3(NS-EM 3) + p4(SPA 1 内部) = 7 项
    expect(report.overview.totalDeliveredItems).toBe(7)
    expect(report.overview.totalDeliveredProjects).toBe(4)
    expect(report.overview.spaItems).toBe(3) // 2 + 1，不含 TOMO 与 NS-EM
    expect(report.overview.tomoItems).toBe(1)
    expect(report.overview.screeningNsemItems).toBe(3)
    expect(report.overview.externalItems).toBe(6)
    expect(report.overview.internalItems).toBe(1)
    expect(report.overview.activePipelineProjects).toBe(1)

    // 2025 同比基期：p5(SPA 2)
    expect(report.compareOverview?.totalDeliveredItems).toBe(2)
    expect(report.compareOverview?.spaItems).toBe(2)
    expect(report.yoy.spaDeltaPct).toBe(50)

    // 去重主责之和 === 总交付项数 7；协同参与人次 > 主责
    const leadSum = report.ownerMetrics.reduce((s, o) => s + o.leadItems, 0)
    expect(leadSum).toBe(7)
    const lijing = report.ownerMetrics.find(o => o.owner === '李静')
    expect(lijing?.leadItems).toBe(3) // p1(2) + p4(1)
    expect(lijing?.participantItems).toBe(4) // p1(2) + p2(1) + p4(1)
    expect(lijing?.compareLeadItems).toBe(2)

    // 季度表：Q2 负染 3 项，覆盖 1 家客户
    const q2 = report.quarterlyBreakdown.find(q => q.quarter === 2)
    expect(q2?.screeningNsemItems).toBe(3)
    expect(q2?.screeningClientCount).toBe(1)
  })

  test('严格遵守保密脱敏红线：Markdown / A4 HTML / CSV 均不出现具体靶点名称与客户配对', () => {
    const report = buildCenterStatsReport(SAMPLE_PROJECTS, {
      year: 2026,
      compareYear: 2025,
      maskClientTargetPairing: true,
    })

    // 四段式标题齐全
    expect(report.markdown).toContain('## 一、项目量与完成情况')
    expect(report.markdown).toContain('## 二、代表性合作单位与项目类型（保密脱敏聚合）')
    expect(report.markdown).toContain('## 三、表征、筛选与负染（NS-EM）季度统计')
    expect(report.markdown).toContain('## 四、团队交付双口径与方法/流程/培训亮点')

    // 严禁把靶点名/项目名（EGFR-Fab）带入脱敏汇报
    expect(report.markdown).not.toContain('EGFR-Fab')
    expect(report.markdown).not.toContain('P00533')

    const html = renderCenterStatsHtml(report)
    expect(html).toContain('@page')
    expect(html).toContain('电镜中心季度 / 年度交付统计汇报')
    expect(html).toContain('对外脱敏版')
    expect(html).not.toContain('EGFR-Fab')

    const csv = renderCenterStatsCsv(report)
    expect(csv.startsWith('\uFEFF')).toBe(true)
    expect(csv).toContain('合作单位分类(脱敏)')
    expect(csv).toContain('团队交付双口径')
    expect(csv).not.toContain('EGFR-Fab')
  })
})
