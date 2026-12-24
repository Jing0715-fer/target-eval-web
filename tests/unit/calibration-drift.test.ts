import { describe, expect, it } from 'bun:test'
import {
  calibrationDriftToCsv,
  computeCalibrationDrift,
  type CalibrationPairInput,
} from '@/lib/projects/calibration-drift'

describe('computeCalibrationDrift', () => {
  it('handles empty dataset cleanly', () => {
    const res = computeCalibrationDrift([], { generatedAt: '2026-12-24T10:00:00.000Z' })
    expect(res.summary.pairedCount).toBe(0)
    expect(res.summary.biasDirection).toBe('insufficient')
    expect(res.summary.ecePct).toBeNull()
    expect(res.buckets).toHaveLength(4)
  })

  it('detects overconfident bias, GPCR blind spot, and outlier cases accurately', () => {
    const pairs: CalibrationPairInput[] = [
      {
        projectId: 'p1',
        projectCode: 'PRJ-001',
        projectName: 'GPCR-1',
        family: 'gpcr',
        predictedScore: 85,
        predictedSource: 'cryoem',
        actualOutcome: 'failed',
        failureTags: ['preferred_orientation'],
      },
      {
        projectId: 'p2',
        projectCode: 'PRJ-002',
        projectName: 'GPCR-2',
        family: 'gpcr',
        predictedScore: 80,
        predictedSource: 'cryoem',
        actualOutcome: 'failed',
        failureTags: ['aggregation'],
      },
      {
        projectId: 'p3',
        projectCode: 'PRJ-003',
        projectName: 'GPCR-3',
        family: 'gpcr',
        predictedScore: 82,
        predictedSource: 'cryoem',
        actualOutcome: 'succeeded',
        bestResolutionA: 2.8,
      },
      {
        projectId: 'p4',
        projectCode: 'PRJ-004',
        projectName: 'Kinase-1',
        family: 'kinase_enzyme',
        predictedScore: 35,
        predictedSource: 'overall',
        actualOutcome: 'succeeded',
        bestResolutionA: 2.3,
      },
    ]

    const res = computeCalibrationDrift(pairs, { generatedAt: '2026-12-24T10:00:00.000Z' })

    expect(res.summary.pairedCount).toBe(4)
    expect(res.summary.overconfidentFailureCount).toBe(2)
    expect(res.summary.underconfidentWinCount).toBe(1)
    expect(res.summary.biasDirection).toBe('overconfident')
    expect(res.summary.ecePct).not.toBeNull()
    expect(res.summary.brierScore).not.toBeNull()

    const gpcrDrift = res.byFamily.find(f => f.family === 'gpcr')
    expect(gpcrDrift?.lowConfidence).toBe(false)
    expect(gpcrDrift?.biasPct).toBeLessThan(-40)

    expect(res.outliers[0]?.kind).toBe('overconfident_failure')
    expect(res.outliers[0]?.projectCode).toBe('PRJ-001')
    expect(res.outliers.some(o => o.kind === 'underconfident_win' && o.projectCode === 'PRJ-004')).toBe(true)

    const csv = calibrationDriftToCsv(res)
    expect(csv).toContain('ProjectCode,Family,PredictedScore,ActualOutcome')
    expect(csv).toContain('PRJ-001,GPCR 受体,85,failed,0,-85,')
  })
})
