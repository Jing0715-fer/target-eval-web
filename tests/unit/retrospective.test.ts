import { describe, expect, test } from 'bun:test'
import {
  buildProjectRetrospective,
  mergeTargetExperienceWeights,
  type KbTargetExperienceWeights,
} from '@/lib/projects/retrospective'

describe('Retrospective Loop engine', () => {
  test('generates positive calibration when delivered with high-resolution Cryo-EM result', () => {
    const card = buildProjectRetrospective({
      projectId: 'prj_1',
      projectCode: 'PRJ-2026-001',
      projectName: 'GPCR-A Cryo-EM',
      stage: 'delivered',
      methodGoal: 'Cryo-EM',
      targetIds: ['P07550'],
      trigger: 'delivered',
      predicted: { overallScore: 5.5, cryoemScore: 6.0, xrayScore: 4.0 },
      constructs: [
        { name: 'GPCR-A_dN20', host: 'Expi293F', status: 'selected' },
        { name: 'GPCR-A_FL', host: 'E. coli BL21', status: 'dropped' },
      ],
      milestones: [
        {
          stage: 'data_collection',
          title: 'Krios 300kV 最终重构',
          status: 'succeeded',
          params: { host: 'Expi293F', detergent: 'LMNG/CHS', resolutionA: '2.9 Å' },
        },
      ],
      generatedAt: '2026-12-16T00:00:00.000Z',
    })

    expect(card.outcome).toBe('success')
    expect(card.bestResolutionA).toBe(2.9)
    expect(card.succeededHosts).toContain('HEK293F / Expi293')
    expect(card.failedHosts).toContain('E. coli BL21(DE3)')
    expect(card.deviations.some(d => d.dimension === 'resolution' && d.delta > 0)).toBe(true)

    const w1 = mergeTargetExperienceWeights(null, card)
    expect(w1.retrospectiveCount).toBe(1)
    expect(w1.recommendedHostOverride).toBe('HEK293F / Expi293')
    expect(w1.avgResolutionA).toBe(2.9)
    expect(w1.detergentSuccess['LMNG/CHS']).toBe(1)

    // Idempotent re-run for same projectId should not double-count
    const w2 = mergeTargetExperienceWeights(w1, card)
    expect(w2.retrospectiveCount).toBe(1)
    expect(w2.hostWeights['HEK293F / Expi293']).toBe(w1.hostWeights['HEK293F / Expi293'])
  })

  test('generates negative calibration and pitfalls on blocked/failed milestones with bounded clamping', () => {
    const failedCard = buildProjectRetrospective({
      projectId: 'prj_2',
      projectCode: 'PRJ-2026-002',
      projectName: 'Kinase-B Expression',
      stage: 'expression',
      methodGoal: 'X-ray',
      targetIds: ['P00533'],
      trigger: 'blocked_or_failed_milestone',
      predicted: { overallScore: 8.5, cryoemScore: 6.0, xrayScore: 8.5 },
      constructs: [{ name: 'Kinase-B_KD', host: 'E. coli BL21(DE3)', status: 'dropped' }],
      milestones: [
        {
          stage: 'expression',
          title: '原核包涵体严重',
          status: 'failed',
          params: { host: 'E. coli BL21(DE3)', detergent: 'DDM' },
          lessonsLearned: '大肠杆菌全进包涵体，需切换 Sf9 杆状病毒系统',
        },
      ],
      generatedAt: '2026-12-16T01:00:00.000Z',
    })

    expect(failedCard.outcome).toBe('failed')
    expect(failedCard.pitfalls.length).toBe(1)
    expect(failedCard.deviations.some(d => d.dimension === 'score' && d.delta < 0)).toBe(true)

    // Verify bounded clamping at [-2, +2] across repeated distinct failed projects
    let weights: KbTargetExperienceWeights | null = null
    for (let i = 0; i < 6; i++) {
      weights = mergeTargetExperienceWeights(weights, {
        ...failedCard,
        projectId: `prj_fail_${i}`,
        projectCode: `PRJ-2026-F${i}`,
      })
    }
    expect(weights!.hostWeights['E. coli BL21(DE3)']).toBeGreaterThanOrEqual(-2)
    expect(weights!.hostWeights['E. coli BL21(DE3)']).toBeLessThanOrEqual(2)
    expect(weights!.methodWeights['X-ray']).toBeGreaterThanOrEqual(-2)
    expect(weights!.recentCards.length).toBe(6)
  })
})
