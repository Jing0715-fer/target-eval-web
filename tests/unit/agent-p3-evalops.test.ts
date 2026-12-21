/**
 * P3-3 单元测试：分角色模型路由（Role-Based Model Routing）+ EvalOps 指标聚合引擎。
 */
import { describe, expect, test } from 'bun:test'
import {
  clearAgentRoleMetrics,
  createRoleRoutedLlmFn,
  getRecentAgentRoleMetrics,
  resolveModelForRole,
} from '@/lib/agent/model-router'
import { computeEvalOpsMetrics, parseBenchHistoryJsonl } from '@/lib/agent/evalops-metrics'
import type { JobSummary } from '@/lib/eval/types'

describe('P3-3 分角色模型路由（Role-Based Model Routing）', () => {
  test('优先级解析：显式 roleModels > 环境变量 AGENT_MODEL_<ROLE> > 活跃默认模型', () => {
    const env = {
      AGENT_MODEL_CRITIC: 'qwen-turbo-fast',
      AGENT_MODEL_REPAIR: 'deepseek-chat',
    }
    expect(resolveModelForRole('critic', 'deepseek-v4.1-flash-1214', { critic: 'explicit-fast' }, env)).toBe('explicit-fast')
    expect(resolveModelForRole('critic', 'deepseek-v4.1-flash-1214', undefined, env)).toBe('qwen-turbo-fast')
    expect(resolveModelForRole('repair', 'deepseek-v4.1-flash-1214', undefined, env)).toBe('deepseek-chat')
    expect(resolveModelForRole('specialist', 'deepseek-v4.1-flash-1214', undefined, env)).toBe('deepseek-v4.1-flash-1214')
  })

  test('createRoleRoutedLlmFn 透传自定义 llmFn 并记录角色耗时指标', async () => {
    clearAgentRoleMetrics()
    const fn = createRoleRoutedLlmFn(
      'critic',
      async () => ({ ok: true, text: '{"passed":true}', durationMs: 42 }),
      { critic: 'fast-critic-model' },
    )
    const out = await fn({ system: 'sys', user: 'usr' })
    expect(out.ok).toBe(true)
    const metrics = getRecentAgentRoleMetrics()
    expect(metrics).toHaveLength(1)
    expect(metrics[0].role).toBe('critic')
    expect(metrics[0].model).toBe('fast-critic-model')
    expect(metrics[0].durationMs).toBe(42)
  })
})

describe('P3-3 EvalOps 质量指标聚合与趋势解析', () => {
  test('准确统计 Critic 首轮通过率、修订率、技能频率、工具命中率与重评计数', () => {
    const mockSummaries: Array<Pick<JobSummary, 'scores'>> = [
      {
        scores: {
          xray: { score: 8, rating: '高' },
          cryoem: { score: 3, rating: '低' },
          nmr: { score: 4, rating: '低' },
          overall: { score: 8, rating: '高' },
          llmAdjust: {
            applied: false,
            xray: 0,
            cryoem: 0,
            nmr: 0,
            overall: 0,
            notes: { xray: '', cryoem: '', nmr: '', overall: '' },
            confidence: 'high',
            engine: 'test',
            durationMs: 20_000,
            agentMeta: {
              skillsLoaded: ['membrane-protein', 'high-precedent-xray'],
              internalHitCount: 2,
              criticPassed: true,
              criticIssues: [],
              revised: false,
              toolTrace: [
                { step: 1, kind: 'tool', name: 'search_internal_experience', hitCount: 2, summary: 'ok', durationMs: 120 },
                { step: 2, kind: 'tool', name: 'inspect_current_structures', hitCount: 10, summary: 'ok', durationMs: 2 },
              ],
            },
          },
        },
      },
      {
        scores: {
          xray: { score: 6, rating: '中' },
          cryoem: { score: 7, rating: '中' },
          nmr: { score: 2, rating: '低' },
          overall: { score: 7, rating: '中' },
          llmAdjust: {
            applied: true,
            xray: 0,
            cryoem: -1,
            nmr: 0,
            overall: -1,
            notes: { xray: '', cryoem: '', nmr: '', overall: '' },
            confidence: 'medium',
            engine: 'test',
            durationMs: 30_000,
            agentMeta: {
              skillsLoaded: ['membrane-protein'],
              internalHitCount: 0,
              criticPassed: false,
              criticIssues: ['矛盾'],
              revised: true,
              reevalAt: '2026-12-20T10:00:00Z',
              toolTrace: [
                { step: 1, kind: 'tool', name: 'search_internal_experience', hitCount: 0, summary: 'miss', durationMs: 80 },
              ],
            },
          },
        },
      },
    ]

    const benchRaw = [
      JSON.stringify({ timestamp: '2026-12-19T10:00:00Z', mode: 'offline', model: 'deterministic', passed: 3, total: 3, passRate: 1, totalDurationMs: 15 }),
      '{bad-json-line}',
      JSON.stringify({ timestamp: '2026-12-20T10:00:00Z', mode: 'live', model: 'deepseek-v4.1-flash-1214', passed: 5, total: 5, passRate: 1, totalDurationMs: 21000 }),
    ].join('\n')

    const report = computeEvalOpsMetrics({
      summaries: mockSummaries,
      benchHistoryRaw: benchRaw,
      roleMetrics: [
        { role: 'specialist', model: 'deepseek-v4.1-flash-1214', ok: true, durationMs: 14000, ts: 1 },
        { role: 'critic', model: 'fast-critic', ok: true, durationMs: 2200, ts: 2 },
      ],
    })

    expect(report.jobs.withAgentMeta).toBe(2)
    expect(report.jobs.criticFirstPassRate).toBe(0.5)
    expect(report.jobs.criticRevisionRate).toBe(0.5)
    expect(report.jobs.reevalCount).toBe(1)
    expect(report.jobs.avgReviewDurationMs).toBe(25_000)
    expect(report.jobs.avgInternalHitCount).toBe(1)
    expect(report.skills[0]).toEqual({ id: 'membrane-protein', count: 2 })

    const internalTool = report.tools.find(t => t.name === 'search_internal_experience')!
    expect(internalTool.calls).toBe(2)
    expect(internalTool.hitRate).toBe(0.5)
    expect(report.roleRouting).toHaveLength(2)
    expect(report.benchTrend).toHaveLength(2)
  })

  test('parseBenchHistoryJsonl 容错忽略损坏行', () => {
    const pts = parseBenchHistoryJsonl('not-json\n{"timestamp":"2026-12-20","passRate":0.8,"passed":4,"total":5,"totalDurationMs":100}')
    expect(pts).toHaveLength(1)
    expect(pts[0].passRate).toBe(0.8)
  })
})
