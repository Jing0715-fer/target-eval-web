import { describe, expect, test } from 'bun:test'
import { classifyProjectBusinessType, parseBusinessScope } from '@/lib/projects/constants'
import {
  buildMicroscopeRoiReport,
  DEFAULT_MICROSCOPE_ROI_CONFIG,
  evaluateProjectMicroscopeRoi,
  microscopeRoiToCsv,
  type MicroscopeRoiProjectInput,
} from '@/lib/projects/microscope-roi-advisor'

const NOW = Date.parse('2026-12-24T10:00:00Z')

describe('Phase 19: Microscope ROI & Kill-Switch Advisor', () => {
  test('空项目列表应返回零值汇总且无 NaN', () => {
    const report = buildMicroscopeRoiReport([], { nowMs: NOW })
    expect(report.summary.activeAnalyzedCount).toBe(0)
    expect(report.summary.killSwitchCount).toBe(0)
    expect(report.summary.recoverableKriosHours).toBe(0)
    expect(report.summary.totalSunkCostK).toBe(0)
    expect(report.items).toHaveLength(0)
    expect(report.insights.length).toBeGreaterThan(0)
  })

  test('300kV 数据收集连续失败 2 轮且无高分辨突破应触发 kill_switch 并计算可挽回机时', () => {
    const project: MicroscopeRoiProjectInput = {
      projectId: 'p-kill-1',
      projectCode: 'PRJ-KILL-01',
      projectName: 'Membrane Transporter X',
      stage: 'data_collection',
      priority: 'normal',
      family: 'transporter',
      evalScore: 42,
      familyHistoricalWinRatePct: 35,
      familySampleCount: 6,
      updatedAt: '2026-11-20T00:00:00Z',
      milestones: [
        {
          id: 'm1',
          stage: 'cryoem_grid',
          title: '200kV 筛网',
          status: 'failed',
          failureTags: ['preferred_orientation'],
          updatedAt: '2026-11-01T00:00:00Z',
        },
        {
          id: 'm2',
          stage: 'data_collection',
          title: 'Krios 第 1 轮收数据',
          status: 'failed',
          failureTags: ['preferred_orientation'],
          updatedAt: '2026-11-10T00:00:00Z',
        },
        {
          id: 'm3',
          stage: 'data_collection',
          title: 'Krios 第 2 轮收数据',
          status: 'failed',
          failureTags: ['flexibility'],
          updatedAt: '2026-11-20T00:00:00Z',
        },
      ],
    }

    const report = buildMicroscopeRoiReport([project], { nowMs: NOW })
    expect(report.summary.killSwitchCount).toBe(1)
    const item = report.items[0]
    expect(item.verdict).toBe('kill_switch')
    expect(item.sunk.kriosRounds).toBe(2)
    expect(item.sunk.estimatedKriosHours).toBe(48)
    expect(item.sunk.estimatedScreeningHours).toBe(4)
    expect(item.remainingKriosHours).toBe(24)
    expect(report.summary.recoverableKriosHours).toBe(24)
    expect(report.summary.recoverableCostK).toBeCloseTo(24 * DEFAULT_MICROSCOPE_ROI_CONFIG.kriosCostPerHourK, 1)
    expect(item.recommendedAction).toContain('Go/No-Go')
  })

  test('制样阶段出现优势取向且筛网受阻应触发 pivot_before_beamtime 并给出针对性建议', () => {
    const project: MicroscopeRoiProjectInput = {
      projectId: 'p-pivot-1',
      projectCode: 'PRJ-PIV-01',
      projectName: 'Ion Channel Y',
      stage: 'cryoem_grid',
      priority: 'high',
      family: 'ion_channel',
      evalScore: 68,
      updatedAt: '2026-12-20T00:00:00Z',
      milestones: [
        {
          id: 'm1',
          stage: 'cryoem_grid',
          title: '载网制样初筛',
          status: 'failed',
          failureTags: ['preferred_orientation'],
          updatedAt: '2026-12-20T00:00:00Z',
        },
      ],
      outcomes: [
        {
          stage: 'grid_screening',
          verdict: 'failed',
          gridVerdict: 'severe_orientation',
          failureTags: ['preferred_orientation'],
        },
      ],
    }

    const item = evaluateProjectMicroscopeRoi(project, DEFAULT_MICROSCOPE_ROI_CONFIG, NOW)
    expect(item.verdict).toBe('pivot_before_beamtime')
    expect(item.recommendedAction).toContain('CHAPSO')
    expect(item.triggerReasons.some(r => r.includes('severe_orientation'))).toBe(true)
  })

  test('高评估分且已达 ready_for_krios / 3.2A 突破的项目应进入 greenlight_beamtime 高 ROI 队列', () => {
    const project: MicroscopeRoiProjectInput = {
      projectId: 'p-green-1',
      projectCode: 'PRJ-GRN-01',
      projectName: 'GPCR-Gs Complex',
      stage: 'data_collection',
      priority: 'high',
      family: 'gpcr',
      evalScore: 84,
      familyHistoricalWinRatePct: 75,
      familySampleCount: 8,
      updatedAt: '2026-12-23T00:00:00Z',
      milestones: [
        {
          id: 'm1',
          stage: 'cryoem_grid',
          title: '200kV 筛网通过',
          status: 'succeeded',
          updatedAt: '2026-12-21T00:00:00Z',
        },
        {
          id: 'm2',
          stage: 'data_collection',
          title: 'Krios 初版 3D 重构',
          status: 'in_progress',
          resolutionA: 3.2,
          updatedAt: '2026-12-23T00:00:00Z',
        },
      ],
      outcomes: [
        {
          stage: 'grid_screening',
          verdict: 'succeeded',
          gridVerdict: 'ready_for_krios',
          bestResolutionA: 3.2,
        },
      ],
    }

    const item = evaluateProjectMicroscopeRoi(project, DEFAULT_MICROSCOPE_ROI_CONFIG, NOW)
    expect(item.verdict).toBe('greenlight_beamtime')
    expect(item.successProbabilityPct).toBeGreaterThanOrEqual(80)
    expect(item.roiScore).toBeGreaterThanOrEqual(75)
    expect(item.remainingKriosHours).toBe(12)
    expect(item.recommendedAction).toContain('3.2 Å')
  })

  test('同家族样本量 n < 3 时应触发低置信度保护不混入先验', () => {
    const base: MicroscopeRoiProjectInput = {
      projectId: 'p-guard',
      projectCode: 'PRJ-GRD-01',
      projectName: 'Kinase Z',
      stage: 'purification',
      family: 'kinase_enzyme',
      evalScore: 80,
      familyHistoricalWinRatePct: 10,
      familySampleCount: 2,
      updatedAt: '2026-12-23T00:00:00Z',
      milestones: [],
    }
    const lowN = evaluateProjectMicroscopeRoi(base, DEFAULT_MICROSCOPE_ROI_CONFIG, NOW)
    const highN = evaluateProjectMicroscopeRoi(
      { ...base, familySampleCount: 5 },
      DEFAULT_MICROSCOPE_ROI_CONFIG,
      NOW,
    )
    expect(lowN.familyHistoricalWinRatePct).toBeNull()
    expect(highN.familyHistoricalWinRatePct).toBe(10)
    expect(lowN.successProbabilityPct).toBeGreaterThan(highN.successProbabilityPct + 15)
  })

  test('自定义机时单价应按比例缩放沉没成本与可挽回成本，且 CSV 导出含 UTF-8 BOM', () => {
    const report = buildMicroscopeRoiReport(
      [
        {
          projectId: 'p-csv',
          projectCode: 'PRJ-CSV-01',
          projectName: 'Test Target',
          stage: 'data_collection',
          family: 'soluble_other',
          evalScore: 30,
          updatedAt: '2026-11-01T00:00:00Z',
          milestones: [
            { id: 'm1', stage: 'data_collection', title: 'R1', status: 'failed' },
            { id: 'm2', stage: 'data_collection', title: 'R2', status: 'failed' },
          ],
        },
      ],
      {
        config: { kriosCostPerHourK: 2.0 },
        nowMs: NOW,
      },
    )
    expect(report.items[0].sunk.estimatedTotalCostK).toBe(96)
    expect(report.summary.recoverableCostK).toBe(48)

    const csv = microscopeRoiToCsv(report)
    expect(csv.startsWith('\uFEFF')).toBe(true)
    expect(csv).toContain('项目编号,业务类型,蛋白家族,当前阶段')
    expect(csv).toContain('PRJ-CSV-01')
    expect(csv).toContain('建议止损 / 升级评审')
  })

  test('商业项目与内部自研项目触发 kill_switch 时应给出差异化止损行动建议', () => {
    const base: MicroscopeRoiProjectInput = {
      projectId: 'p-biz',
      projectCode: 'PRJ-BIZ-01',
      projectName: 'Target B',
      stage: 'data_collection',
      family: 'gpcr',
      evalScore: 28,
      updatedAt: '2026-11-01T00:00:00Z',
      milestones: [
        { id: 'm1', stage: 'data_collection', title: 'R1', status: 'failed' },
        { id: 'm2', stage: 'data_collection', title: 'R2', status: 'failed' },
      ],
    }
    const commercialItem = evaluateProjectMicroscopeRoi(
      { ...base, businessType: 'commercial' },
      DEFAULT_MICROSCOPE_ROI_CONFIG,
      NOW,
    )
    const selfDevItem = evaluateProjectMicroscopeRoi(
      { ...base, businessType: 'self_developed' },
      DEFAULT_MICROSCOPE_ROI_CONFIG,
      NOW,
    )
    expect(commercialItem.recommendedAction).toContain('商业项目')
    expect(commercialItem.recommendedAction).toContain('决策回放')
    expect(selfDevItem.recommendedAction).toContain('内部自研')
    expect(selfDevItem.recommendedAction).not.toContain('决策回放')
  })

  test('classifyProjectBusinessType 与 parseBusinessScope 应准确识别商业合作与内部自研', () => {
    expect(parseBusinessScope('commercial')).toBe('commercial')
    expect(parseBusinessScope('self_developed')).toBe('self_developed')
    expect(parseBusinessScope('invalid')).toBe('all')
    expect(classifyProjectBusinessType({ geniusMeta: { businessType: 'self_developed' } })).toBe('self_developed')
    expect(classifyProjectBusinessType({ geniusMetaJson: '{"businessType":"self_developed"}' })).toBe('self_developed')
    expect(classifyProjectBusinessType({ clientOrg: '内部自研' })).toBe('self_developed')
    expect(classifyProjectBusinessType({ clientOrg: '某生物医药公司' })).toBe('commercial')
  })
})
