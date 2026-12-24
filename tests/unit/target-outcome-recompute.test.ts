import { describe, expect, test } from 'bun:test'
import {
  isOutcomeChunkRevoked,
  recomputeExperienceWeightsFromOutcomes,
  reconstructOutcomeFromChunk,
  type RecomputeOutcomeRecord,
} from '@/lib/projects/target-outcome-recompute'
import {
  TARGET_OUTCOME_SCHEMA_VERSION,
  type OutcomeProjectMeta,
  type TargetOutcomeV1,
} from '@/lib/projects/target-outcome-contract'

const BASE_META: OutcomeProjectMeta = {
  projectId: 'proj-recompute-1',
  projectCode: 'PRJ-REC-01',
  projectName: 'GPCR Target A',
  methodGoal: 'Cryo-EM',
  targetIds: ['P12345'],
}

const OUTCOME_1: TargetOutcomeV1 = {
  schemaVersion: TARGET_OUTCOME_SCHEMA_VERSION,
  externalRunId: 'run-01',
  targetId: 'P12345',
  stage: 'cryo_screen',
  verdict: 'success',
  expressionHost: 'HEK293F',
  detergent: 'LMNG/CHS',
  finalResolutionA: 2.9,
  failureTaxonomy: [],
}

const OUTCOME_2: TargetOutcomeV1 = {
  schemaVersion: TARGET_OUTCOME_SCHEMA_VERSION,
  externalRunId: 'run-02',
  targetId: 'P12345',
  stage: 'expression',
  verdict: 'failed',
  expressionHost: 'E. coli',
  failureTaxonomy: ['insoluble'],
}

describe('Phase 20D: TargetOutcome Soft Revoke & Deterministic Recompute', () => {
  test('写入 2 条后撤销第 2 条，确定性重算结果应与仅写入第 1 条完全一致', () => {
    const rec1: RecomputeOutcomeRecord = {
      meta: BASE_META,
      outcome: OUTCOME_1,
      updatedAt: '2026-12-20T10:00:00Z',
    }
    const rec2: RecomputeOutcomeRecord = {
      meta: BASE_META,
      outcome: OUTCOME_2,
      updatedAt: '2026-12-21T10:00:00Z',
    }

    const withTwo = recomputeExperienceWeightsFromOutcomes([rec1, rec2])
    expect(withTwo).not.toBeNull()
    expect(withTwo?.retrospectiveCount).toBe(2)

    const afterRevokeSecond = recomputeExperienceWeightsFromOutcomes([rec1])
    const onlyFirst = recomputeExperienceWeightsFromOutcomes([rec1])
    expect(afterRevokeSecond).not.toBeNull()
    expect(afterRevokeSecond?.retrospectiveCount).toBe(1)
    expect(afterRevokeSecond?.hostWeights).toEqual(onlyFirst?.hostWeights)
    expect(afterRevokeSecond?.detergentFailures).toEqual(onlyFirst?.detergentFailures)
  })

  test('全部回流撤销后应返回 null 以清空靶点先验权重', () => {
    expect(recomputeExperienceWeightsFromOutcomes([])).toBeNull()
  })

  test('reconstructOutcomeFromChunk 应跳过已撤销记录并能从历史 Markdown 降级还原', () => {
    expect(isOutcomeChunkRevoked({ revoked: true })).toBe(true)
    expect(isOutcomeChunkRevoked({ revoked: false })).toBe(false)

    const revoked = reconstructOutcomeFromChunk({
      targetId: 'P12345',
      content: '表达宿主：HEK293F',
      metadataJson: JSON.stringify({ revoked: true, stage: 'expression', verdict: 'success' }),
    })
    expect(revoked).toBeNull()

    const legacy = reconstructOutcomeFromChunk({
      targetId: 'P12345',
      content: '表达宿主：Sf9\n去垢剂/膜体系：GDN\n实测分辨率：3.1 Å',
      metadataJson: JSON.stringify({
        stage: 'cryo_screen',
        verdict: 'success',
        finalResolutionA: 3.1,
      }),
    })
    expect(legacy).not.toBeNull()
    expect(legacy?.expressionHost).toBe('Sf9')
    expect(legacy?.detergent).toBe('GDN')
    expect(legacy?.finalResolutionA).toBe(3.1)
  })
})
