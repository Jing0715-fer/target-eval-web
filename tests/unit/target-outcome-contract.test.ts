import { describe, expect, it } from 'bun:test'
import {
  TARGET_OUTCOME_SCHEMA_VERSION,
  buildTargetPriorSummary,
  formatOutcomeKbMarkdown,
  mergeOutcomeIntoExperienceWeights,
  outcomeToMilestonePayload,
  parseTargetOutcome,
  type OutcomeProjectMeta,
} from '@/lib/projects/target-outcome-contract'

const SAMPLE_META: OutcomeProjectMeta = {
  projectId: 'prj_001',
  projectCode: 'PRJ-2026-088',
  projectName: 'Membrane-GPCR 复合物解析',
  methodGoal: 'Cryo-EM ≤ 3.0 Å',
  targetIds: ['P12345'],
}

describe('Phase 14B：TargetOutcome v1.0 领域契约与经验权重回流', () => {
  it('校验合法的冷冻电镜实测成功载荷并生成规范里程碑参数', () => {
    const res = parseTargetOutcome({
      schemaVersion: '1.0',
      externalRunId: 'cryo-run-20261224-01',
      targetId: 'p12345',
      constructName: 'GPCR-dN20',
      stage: 'data_collect',
      verdict: 'success',
      expressionHost: 'Expi293F',
      detergent: 'LMNG/CHS',
      buffer: '20 mM HEPES pH 7.5, 150 mM NaCl',
      yieldMgPerL: 2.8,
      purityPct: 95,
      oligomerState: 'complex',
      gridType: 'Quantifoil R1.2/1.3 Au 300',
      gridScreeningVerdict: 'pass',
      finalResolutionA: 2.65,
      particleCount: 420000,
      recordedAt: '2026-12-24',
      operator: '李工',
    })

    expect(res.ok).toBe(true)
    if (!res.ok) throw new Error(res.error)

    expect(res.data.schemaVersion).toBe(TARGET_OUTCOME_SCHEMA_VERSION)
    expect(res.data.targetId).toBe('P12345')

    const milestone = outcomeToMilestonePayload(res.data)
    expect(milestone.stage).toBe('data_collect')
    expect(milestone.status).toBe('succeeded')
    expect(milestone.title).toContain('[实测回流]')
    expect(milestone.title).toContain('2.65 Å')
    expect(milestone.params).toEqual({
      constructRange: 'GPCR-dN20',
      host: 'HEK293F / Expi293',
      detergent: 'LMNG/CHS',
      buffer: '20 mM HEPES pH 7.5, 150 mM NaCl',
      yieldMgPerL: '2.8 mg/L',
      purityPct: '95%',
      gridType: 'Quantifoil R1.2/1.3 Au 300',
      resolutionA: '2.65',
    })
    expect(milestone.notes).toContain('420,000')

    const md = formatOutcomeKbMarkdown(SAMPLE_META, res.data)
    expect(md).toContain('TargetOutcome v1.0')
    expect(md).toContain('2.65 Å')
    expect(md).toContain('HEK293F / Expi293')
  })

  it('拒绝非法契约版本、越界分辨率、越界纯度与非法 externalRunId', () => {
    const badVersion = parseTargetOutcome({ schemaVersion: '2.0', verdict: 'success' })
    expect(badVersion.ok).toBe(false)

    const badRes = parseTargetOutcome({ verdict: 'success', finalResolutionA: 0.2 })
    expect(badRes.ok).toBe(false)

    const badPurity = parseTargetOutcome({ verdict: 'partial', purityPct: 120 })
    expect(badPurity.ok).toBe(false)

    const badRunId = parseTargetOutcome({ verdict: 'failed', externalRunId: '../escape/path' })
    expect(badRunId.ok).toBe(false)
  })

  it('失败回流写入异常分类与救援教训，并正确向 KbTarget 经验权重做负向/正向校准与幂等保护', () => {
    const failParsed = parseTargetOutcome({
      externalRunId: 'run-fail-1',
      stage: 'cryo_screen',
      verdict: 'failed',
      expressionHost: 'E. coli BL21',
      detergent: 'DDM',
      gridScreeningVerdict: 'preferred_orientation',
      failureTaxonomy: ['preferred_orientation', 'aggregation'],
      rescueActionTaken: '改用 GDN + 0.05% fluorinated fos-choline 并切换 HEK293F 表达',
    })
    expect(failParsed.ok).toBe(true)
    if (!failParsed.ok) throw new Error(failParsed.error)

    const failMilestone = outcomeToMilestonePayload(failParsed.data)
    expect(failMilestone.status).toBe('failed')
    expect(failMilestone.lessonsLearned).toContain('冷冻载网优势取向')
    expect(failMilestone.lessonsLearned).toContain('改用 GDN')

    const w1 = mergeOutcomeIntoExperienceWeights(null, SAMPLE_META, failParsed.data, '2026-12-20T00:00:00.000Z')
    expect(w1.retrospectiveCount).toBe(1)
    expect(w1.hostWeights['E. coli BL21(DE3)']).toBeLessThan(0)
    expect(w1.detergentFailures['DDM']).toBe(1)

    // 同一 externalRunId 重复提交应保持幂等（不重复累加 retrospectiveCount 与权重）
    const w1Dup = mergeOutcomeIntoExperienceWeights(w1, SAMPLE_META, failParsed.data, '2026-12-20T01:00:00.000Z')
    expect(w1Dup.retrospectiveCount).toBe(1)
    expect(w1Dup.hostWeights['E. coli BL21(DE3)']).toBe(w1.hostWeights['E. coli BL21(DE3)'])

    // 后续成功救场回流（不同 externalRunId）正向校准宿主、去垢剂与分辨率
    const okParsed = parseTargetOutcome({
      externalRunId: 'run-ok-2',
      stage: 'data_collect',
      verdict: 'success',
      expressionHost: 'HEK293F',
      detergent: 'GDN',
      gridScreeningVerdict: 'pass',
      finalResolutionA: 2.8,
    })
    expect(okParsed.ok).toBe(true)
    if (!okParsed.ok) throw new Error(okParsed.error)

    const w2 = mergeOutcomeIntoExperienceWeights(w1Dup, SAMPLE_META, okParsed.data, '2026-12-24T00:00:00.000Z')
    expect(w2.retrospectiveCount).toBe(2)
    expect(w2.hostWeights['HEK293F / Expi293']).toBeGreaterThan(0)
    expect(w2.detergentSuccess['GDN']).toBe(1)
    expect(w2.recommendedHostOverride).toBe('HEK293F / Expi293')
    expect(w2.avgResolutionA).toBe(2.8)

    const prior = buildTargetPriorSummary(w2)
    expect(prior.hasPrior).toBe(true)
    expect(prior.retrospectiveCount).toBe(2)
    expect(prior.recommendedHost).toBe('HEK293F / Expi293')
    expect(prior.preferredDetergents).toEqual(['GDN'])
    expect(prior.avoidDetergents).toEqual(['DDM'])
    expect(prior.bestResolutionA).toBe(2.8)
    expect(prior.badgeLabel).toContain('2 次实测')
    expect(prior.badgeLabel).toContain('2.8 Å')

    expect(buildTargetPriorSummary(null).hasPrior).toBe(false)
  })
})
