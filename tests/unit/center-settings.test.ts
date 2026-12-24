import { describe, expect, test } from 'bun:test'
import {
  normalizeCenterRoiConfig,
  parseCenterRoiConfig,
} from '@/lib/projects/center-settings-schema'
import {
  buildMicroscopeRoiReport,
  DEFAULT_MICROSCOPE_ROI_CONFIG,
} from '@/lib/projects/microscope-roi-advisor'

describe('Phase 20B: Center Settings Schema & ROI Integration', () => {
  test('合法自定义配置应通过 Zod 校验并完整保留数值', () => {
    const res = parseCenterRoiConfig({
      screeningHoursPerGridRound: 6,
      kriosHoursPerCollectionRound: 36,
      wetlabDaysPerAttempt: 10,
      screeningCostPerHourK: 0.5,
      kriosCostPerHourK: 1.8,
      wetlabCostPerDayK: 1.0,
      staleDaysThreshold: 14,
    })
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.data.kriosCostPerHourK).toBe(1.8)
      expect(res.data.staleDaysThreshold).toBe(14)
    }
  })

  test('越界单价或非整数停滞阈值应被拒绝', () => {
    const badRate = parseCenterRoiConfig({
      ...DEFAULT_MICROSCOPE_ROI_CONFIG,
      kriosCostPerHourK: 99,
    })
    expect(badRate.ok).toBe(false)

    const badStale = parseCenterRoiConfig({
      ...DEFAULT_MICROSCOPE_ROI_CONFIG,
      staleDaysThreshold: 14.5,
    })
    expect(badStale.ok).toBe(false)
  })

  test('normalizeCenterRoiConfig 应对部分字段与异常输入安全回退默认值', () => {
    const partial = normalizeCenterRoiConfig({ kriosCostPerHourK: 2.5 })
    expect(partial.kriosCostPerHourK).toBe(2.5)
    expect(partial.screeningCostPerHourK).toBe(DEFAULT_MICROSCOPE_ROI_CONFIG.screeningCostPerHourK)

    const invalid = normalizeCenterRoiConfig({ kriosCostPerHourK: -5 })
    expect(invalid).toEqual(DEFAULT_MICROSCOPE_ROI_CONFIG)

    const empty = normalizeCenterRoiConfig(null)
    expect(empty).toEqual(DEFAULT_MICROSCOPE_ROI_CONFIG)
  })

  test('自定义停滞阈值应联动影响电镜机时止损评估的停滞扣分与触发依据', () => {
    const now = Date.parse('2026-12-24T10:00:00Z')
    const project = {
      projectId: 'p-stale',
      projectCode: 'PRJ-STALE-01',
      projectName: 'Membrane Protein S',
      stage: 'cryoem_grid',
      family: 'gpcr' as const,
      evalScore: 60,
      updatedAt: '2026-12-10T10:00:00Z', // 14 days ago
      milestones: [],
    }
    const defaultReport = buildMicroscopeRoiReport([project], {
      config: DEFAULT_MICROSCOPE_ROI_CONFIG, // staleDaysThreshold = 21
      nowMs: now,
    })
    const strictReport = buildMicroscopeRoiReport([project], {
      config: { ...DEFAULT_MICROSCOPE_ROI_CONFIG, staleDaysThreshold: 10 },
      nowMs: now,
    })
    expect(defaultReport.items[0].triggerReasons.some(r => r.includes('停滞'))).toBe(false)
    expect(strictReport.items[0].triggerReasons.some(r => r.includes('停滞'))).toBe(true)
    expect(strictReport.items[0].successProbabilityPct).toBeLessThan(
      defaultReport.items[0].successProbabilityPct,
    )
  })
})
