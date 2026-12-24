import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_WEEKLY_CAPACITY_HOURS,
  computeWeeklyBeamtimeLoads,
  rankReallocationCandidates,
} from '@/lib/projects/beamtime-scheduler'

describe('Phase 22C — beamtime scheduler & kill-switch reallocation engine', () => {
  test('computes weekly loads, detects overload conflicts, and excludes released slots', () => {
    const loads = computeWeeklyBeamtimeLoads(
      [
        { microscope: '300kV_Krios', weekStart: '2026-12-28', hoursAllocated: 72, status: 'confirmed' },
        { microscope: '300kV_Krios', weekStart: '2026-12-28', hoursAllocated: 60, status: 'planned' },
        { microscope: '300kV_Krios', weekStart: '2026-12-28', hoursAllocated: 24, status: 'released' },
        { microscope: '200kV_Screening', weekStart: '2026-12-28', hoursAllocated: 32, status: 'confirmed' },
      ],
      DEFAULT_WEEKLY_CAPACITY_HOURS,
    )

    expect(loads).toHaveLength(2)

    const screening = loads.find(l => l.microscope === '200kV_Screening')!
    expect(screening.allocatedHours).toBe(32)
    expect(screening.utilizationPct).toBe(80)
    expect(screening.isTight).toBe(true)
    expect(screening.isOverloaded).toBe(false)

    const krios = loads.find(l => l.microscope === '300kV_Krios')!
    // released 24h must NOT count
    expect(krios.allocatedHours).toBe(132)
    expect(krios.slotCount).toBe(2)
    expect(krios.isOverloaded).toBe(true)
  })

  test('ranks Top-3 reallocation candidates prioritizing greenlight + sampleReady + high priority', () => {
    const ranked = rankReallocationCandidates(
      [
        {
          projectId: 'p-release',
          projectCode: 'PRJ-00',
          projectName: 'Released Project',
          verdict: 'greenlight_beamtime',
          roiScore: 99,
          priority: 'high',
          sampleReady: true,
        },
        {
          projectId: 'p-kill',
          projectCode: 'PRJ-01',
          projectName: 'Kill Switch Target',
          verdict: 'kill_switch',
          roiScore: 10,
          priority: 'high',
          sampleReady: true,
        },
        {
          projectId: 'p-green-ready',
          projectCode: 'PRJ-02',
          projectName: 'Greenlight Ready High',
          verdict: 'greenlight_beamtime',
          roiScore: 82,
          priority: 'high',
          sampleReady: true,
        },
        {
          projectId: 'p-green-wait',
          projectCode: 'PRJ-03',
          projectName: 'Greenlight Not Ready',
          verdict: 'greenlight_beamtime',
          roiScore: 85,
          priority: 'normal',
          sampleReady: false,
        },
        {
          projectId: 'p-monitor',
          projectCode: 'PRJ-04',
          projectName: 'Monitor Ready',
          verdict: 'monitor',
          roiScore: 60,
          priority: 'normal',
          sampleReady: true,
        },
        {
          projectId: 'p-pivot',
          projectCode: 'PRJ-05',
          projectName: 'Pivot Biochem',
          verdict: 'pivot_before_beamtime',
          roiScore: 40,
          priority: 'low',
          sampleReady: false,
        },
      ],
      { excludeProjectId: 'p-release', limit: 3 },
    )

    expect(ranked).toHaveLength(3)
    expect(ranked.map(r => r.projectId)).toEqual([
      'p-green-ready',
      'p-green-wait',
      'p-monitor',
    ])
    expect(ranked[0].reason).toContain('优先放行')
    expect(ranked[0].reason).toContain('样品已就绪')
  })
})
