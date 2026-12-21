import { describe, expect, test } from 'bun:test'
import { computeScores } from '@/lib/eval/score'
import { applyLlmScoreAdjust, type ScoreReviewInput } from '@/lib/eval/score-llm'

describe('P0 agentMeta persistence & baseline re-eval safety', () => {
  const input: ScoreReviewInput = {
    sequenceLength: 420,
    features: [{ type: 'Transmembrane', description: 'Helical', start: 50, end: 72 }],
    directPdbs: [],
    blastHits: [],
    coveragePercent: 0,
    targetName: 'TestMembraneTarget',
    uniprotId: 'P43220',
  }

  test('persists agentMeta fields inside llmAdjust and clamps deltas cleanly', () => {
    const ruleScores = computeScores(input)
    const { scores, info } = applyLlmScoreAdjust(
      ruleScores,
      {
        xray: 0,
        cryoem: 1,
        nmr: 0,
        confidence: 'high',
        notes: {
          xray: '跨膜蛋白无晶体先例',
          cryoem: '联合 Fab 增重后 Cryo-EM 可行性提升',
          nmr: '不适用',
          overall: '基于 Fab 增重假设微调 Cryo-EM',
        },
      },
      {
        engine: 'test-engine',
        durationMs: 3200,
        agentMeta: {
          skillsLoaded: ['membrane-protein', 'small-mw-cryoem'],
          internalHitCount: 2,
          criticPassed: true,
          criticIssues: [],
          revised: false,
          userHypothesis: '计划引入 Fab 增重支架推进单颗粒 Cryo-EM',
          reevalAt: '2026-12-20T06:00:00.000Z',
          toolTrace: [
            {
              step: 1,
              kind: 'tool',
              name: 'search_internal_experience',
              hitCount: 2,
              summary: '检索内部 Genius 实测与项目复盘 命中 2 条',
              durationMs: 120,
            },
          ],
        },
      },
    )

    expect(scores.llmAdjust?.agentMeta?.skillsLoaded).toEqual([
      'membrane-protein',
      'small-mw-cryoem',
    ])
    expect(info.agentMeta?.internalHitCount).toBe(2)
    expect(info.agentMeta?.userHypothesis).toContain('Fab 增重')
    expect(info.agentMeta?.toolTrace.length).toBe(1)

    // 模拟二次假设重评：基于同一 computeScores(input) 规则基线重算，不应叠加第一次的 +1
    const secondBaseline = computeScores(input)
    const second = applyLlmScoreAdjust(
      secondBaseline,
      {
        xray: 0,
        cryoem: -1,
        nmr: 0,
        confidence: 'medium',
        notes: {
          xray: '维持',
          cryoem: '去垢剂聚集风险下调',
          nmr: '维持',
          overall: '二次假设重评',
        },
      },
      { engine: 'test-engine', durationMs: 2800 },
    )
    expect(second.scores.cryoem.score).toBe(Math.max(1, ruleScores.cryoem.score - 1))
  })
})
