import { describe, expect, test } from 'bun:test'
import { z } from 'zod'
import { AgentLoop, extractJsonObject, generateStructured, tryParseToolCalls } from '@/lib/agent/runtime'
import { selectEvalSkills } from '@/lib/agent/skills/eval-skills'
import { runAgenticScoreReview } from '@/lib/agent/eval-orchestrator'
import type { AgentLlmFn, AgentTool } from '@/lib/agent/types'
import { computeScores } from '@/lib/eval/score'
import type { ScoreReviewInput } from '@/lib/eval/score-llm'

describe('AgentLoop, extractJsonObject, tryParseToolCalls & generateStructured', () => {
  test('extractJsonObject ignores leading non-JSON braces in prose (P2)', () => {
    const raw = '集合 {a, b} 分析如下：\n{"xray": 0, "cryoem": -1, "nmr": 0}'
    const extracted = extractJsonObject(raw)
    expect(extracted).toBe('{"xray": 0, "cryoem": -1, "nmr": 0}')
  })

  test('extractJsonObject repairs missing trailing closing brace without falling back to inner object (R2)', () => {
    const raw = '{"xray":0,"cryoem":0,"nmr":-1,"confidence":"high","notes":{"xray":"维持","cryoem":"维持","nmr":"略微下调","overall":"基本一致"}'
    const extracted = extractJsonObject(raw)
    expect(extracted).not.toBeNull()
    const parsed = JSON.parse(extracted!) as Record<string, unknown>
    expect(parsed.xray).toBe(0)
    expect(parsed.nmr).toBe(-1)
    expect(parsed.notes).toEqual({ xray: '维持', cryoem: '维持', nmr: '略微下调', overall: '基本一致' })
  })

  test('tryParseToolCalls parses stringified JSON arguments (P2)', () => {
    const raw = '{"tool_calls":[{"name":"search_internal_experience","arguments":"{\\"query\\":\\"EGFR\\"}"}]}'
    const calls = tryParseToolCalls(raw, new Set(['search_internal_experience']))
    expect(calls.length).toBe(1)
    expect(calls[0].arguments).toEqual({ query: 'EGFR' })
  })

  test('executes multi-turn tool call and respects steering instructions', async () => {
    let callCount = 0
    const mockLlm: AgentLlmFn = async req => {
      callCount++
      if (callCount === 1) {
        return {
          ok: true,
          text: '{"tool_calls":[{"name":"mock_lookup","arguments":{"q":"EGFR"}}]}',
          durationMs: 5,
        }
      }
      expect(req.user).toContain('[工具返回:mock_lookup]')
      expect(req.user).toContain('优先考虑膜蛋白去垢剂风险')
      return {
        ok: true,
        text: '最终结论：基于工具返回与纠偏指令完成分析。',
        durationMs: 5,
      }
    }

    const mockTool: AgentTool<z.ZodObject<{ q: z.ZodString }>> = {
      name: 'mock_lookup',
      label: '模拟检索',
      description: '模拟检索内部经验',
      parameters: z.object({ q: z.string() }),
      parameterHint: '{"q":"关键词"}',
      async execute(args) {
        return { text: `命中 ${args.q} 的 DDM/CHS 实测记录`, hitCount: 2 }
      },
    }

    const agent = new AgentLoop({
      name: 'test_agent',
      systemPrompt: '你是测试 Agent',
      tools: [mockTool],
      maxSteps: 3,
      llmFn: mockLlm,
    })
    agent.steer('优先考虑膜蛋白去垢剂风险')

    const res = await agent.run('请分析 EGFR')
    expect(res.ok).toBe(true)
    expect(res.steps).toBe(2)
    expect(res.text).toContain('最终结论')
    expect(res.trace.some(t => t.kind === 'tool' && t.name === 'mock_lookup' && t.hitCount === 2)).toBe(true)
  })

  test('generateStructured auto-repairs invalid JSON on second attempt', async () => {
    let tries = 0
    const mockLlm: AgentLlmFn = async () => {
      tries++
      if (tries === 1) {
        return { ok: true, text: '{"score": "not-a-number"}', durationMs: 3 }
      }
      return { ok: true, text: '{"score": 8, "reason": "ok"}', durationMs: 3 }
    }

    const res = await generateStructured({
      schema: z.object({ score: z.number(), reason: z.string() }),
      system: '输出 JSON',
      user: '打分',
      llmFn: mockLlm,
      maxRepairs: 1,
    })

    expect(res.ok).toBe(true)
    expect(res.repaired).toBe(true)
    expect(res.data).toEqual({ score: 8, reason: 'ok' })
  })
})

describe('selectEvalSkills & runAgenticScoreReview', () => {
  const baseInput: ScoreReviewInput = {
    sequenceLength: 420,
    features: [
      { type: 'Transmembrane', description: 'Helical', start: 50, end: 72 },
      { type: 'Transmembrane', description: 'Helical', start: 90, end: 112 },
    ],
    directPdbs: [],
    blastHits: [],
    coveragePercent: 0,
    targetName: 'TestGPCR',
    uniprotId: 'P43220',
  }

  const baseScores = computeScores(baseInput)

  test('selects membrane-protein and small-mw-cryoem skills for small GPCR', () => {
    const skills = selectEvalSkills(baseInput)
    const ids = skills.map(s => s.id)
    expect(ids).toContain('membrane-protein')
    expect(ids).toContain('small-mw-cryoem')
  })

  test('rejects absolute scores instead of silently clamping them to +2 (P0-3)', async () => {
    let step = 0
    const mockLlm: AgentLlmFn = async () => {
      step++
      // 1) Specialist mistakenly returns absolute scores (8, 9, 1)
      if (step === 1) {
        return {
          ok: true,
          text: JSON.stringify({
            xray: 8,
            cryoem: 9,
            nmr: 1,
            confidence: 'high',
            notes: { xray: '维持 8 分', cryoem: '维持 9 分', nmr: '维持 1 分', overall: '维持' },
          }),
          durationMs: 4,
        }
      }
      // 2) Schema repair converts absolute scores into proper 0 deltas
      return {
        ok: true,
        text: JSON.stringify({
          xray: 0,
          cryoem: 0,
          nmr: 0,
          confidence: 'high',
          notes: { xray: '维持规则分', cryoem: '维持规则分', nmr: '维持规则分', overall: '维持规则分' },
        }),
        durationMs: 4,
      }
    }

    const res = await runAgenticScoreReview(baseInput, baseScores, {
      llmFn: mockLlm,
      tools: [],
      enableCritic: false,
    })

    expect(res.ok).toBe(true)
    expect(res.proposal?.xray).toBe(0)
    expect(res.proposal?.cryoem).toBe(0)
    expect(res.proposal?.nmr).toBe(0)
  })

  test('marks criticPassed=false when Critic call fails instead of fail-open (P1-1)', async () => {
    let step = 0
    const mockLlm: AgentLlmFn = async () => {
      step++
      if (step === 1) {
        return {
          ok: true,
          text: JSON.stringify({
            xray: 0,
            cryoem: 0,
            nmr: 0,
            confidence: 'medium',
            notes: { xray: '维持', cryoem: '维持', nmr: '维持', overall: '维持' },
          }),
          durationMs: 4,
        }
      }
      return { ok: false, text: '', error: 'LLM 输出被截断为空（finish_reason=length）', durationMs: 4 }
    }

    const res = await runAgenticScoreReview(baseInput, baseScores, {
      llmFn: mockLlm,
      tools: [],
      enableCritic: true,
    })

    expect(res.ok).toBe(true)
    expect(res.criticPassed).toBe(false)
    expect(res.criticIssues.some(i => i.includes('Critic 质检未完成'))).toBe(true)
    expect(res.toolTrace.some(t => t.kind === 'critic')).toBe(true)
  })

  test('runs Specialist tool lookup -> Critic rejection -> 1-round revision', async () => {
    let step = 0
    const mockLlm: AgentLlmFn = async () => {
      step++
      if (step === 1) {
        return {
          ok: true,
          text: '{"tool_calls":[{"name":"search_internal_experience","arguments":{"query":"TestGPCR","targetId":"P43220"}}]}',
          durationMs: 4,
        }
      }
      if (step === 2) {
        return {
          ok: true,
          text: JSON.stringify({
            xray: 0,
            cryoem: 2,
            nmr: 0,
            confidence: 'high',
            notes: {
              xray: '无晶体先例',
              cryoem: '建议直接上冷冻电镜',
              nmr: '不适用',
              overall: '看好 Cryo-EM',
            },
          }),
          durationMs: 4,
        }
      }
      if (step === 3) {
        return {
          ok: true,
          text: JSON.stringify({
            passed: false,
            needsRevision: true,
            issues: ['内部复盘明确记录该蛋白在 DDM/CHS 下严重聚集，不应上调 Cryo-EM +2'],
            revisionInstruction: '将 cryoem 调整改为 -1 并提示去垢剂聚集风险',
          }),
          durationMs: 4,
        }
      }
      return {
        ok: true,
        text: JSON.stringify({
          xray: 0,
          cryoem: -1,
          nmr: 0,
          confidence: 'medium',
          notes: {
            xray: '无晶体先例',
            cryoem: '结合内部复盘聚集风险小幅下调，建议改筛 GDN/Nanodisc',
            nmr: '不适用',
            overall: '已结合内部复盘校准 Cryo-EM 风险',
          },
        }),
        durationMs: 4,
      }
    }

    const mockInternalTool: AgentTool<z.ZodObject<{ query: z.ZodString; targetId: z.ZodOptional<z.ZodString> }>> = {
      name: 'search_internal_experience',
      label: '检索内部经验',
      description: '模拟返回内部复盘',
      parameters: z.object({ query: z.string(), targetId: z.string().optional() }),
      parameterHint: '{"query":"..."}',
      async execute() {
        return {
          text: '[复盘:PRJ-01] TestGPCR 在 DDM/CHS 条件下纯化后严重聚集，Cryo-EM 制样失败。',
          hitCount: 1,
        }
      },
    }

    const res = await runAgenticScoreReview(baseInput, baseScores, {
      llmFn: mockLlm,
      tools: [mockInternalTool],
      enableCritic: true,
    })

    expect(res.ok).toBe(true)
    expect(res.internalHitCount).toBe(1)
    expect(res.criticPassed).toBe(false)
    expect(res.revised).toBe(true)
    expect(res.proposal?.cryoem).toBe(-1)
    expect(res.skillsLoaded).toContain('membrane-protein')
  })

  test('N2/N3: Critic 阶段遇到 parentSignal 中断时应立即失败退出而非返回提案或触发兜底', async () => {
    const ac = new AbortController()
    let callCount = 0
    const mockLlm: AgentLlmFn = async () => {
      callCount += 1
      if (callCount === 1) {
        return {
          ok: true,
          text: JSON.stringify({
            xray: 0,
            cryoem: 1,
            nmr: 0,
            confidence: 'medium',
            notes: {
              xray: '维持',
              cryoem: '略微上调',
              nmr: '维持',
              overall: '小幅上调 Cryo-EM',
            },
          }),
          durationMs: 3,
        }
      }
      // 模拟客户端在 Critic 调用期间断开
      ac.abort()
      return { ok: false, text: '', error: 'aborted', durationMs: 2 }
    }

    const res = await runAgenticScoreReview(baseInput, baseScores, {
      llmFn: mockLlm,
      tools: [],
      signal: ac.signal,
      parentSignal: ac.signal,
      enableCritic: true,
    })

    expect(res.ok).toBe(false)
    expect(res.proposal).toBeNull()
    expect(callCount).toBe(2)
  })

  test('R4: Critic 阶段应默认传入 maxTokens=4096 防止推理模型思考耗尽', async () => {
    const observedMaxTokens: Array<number | undefined> = []
    const mockLlm: AgentLlmFn = async req => {
      observedMaxTokens.push(req.maxTokens)
      if (observedMaxTokens.length === 1) {
        return {
          ok: true,
          text: JSON.stringify({
            xray: 0,
            cryoem: 0,
            nmr: 0,
            confidence: 'high',
            notes: { xray: '维持', cryoem: '维持', nmr: '维持', overall: '维持规则分' },
          }),
          durationMs: 3,
        }
      }
      return {
        ok: true,
        text: JSON.stringify({
          passed: true,
          needsRevision: false,
          issues: [],
          revisionInstruction: '',
        }),
        durationMs: 2,
      }
    }

    const res = await runAgenticScoreReview(baseInput, baseScores, {
      llmFn: mockLlm,
      tools: [],
      enableCritic: true,
    })

    expect(res.ok).toBe(true)
    expect(res.criticPassed).toBe(true)
    expect(observedMaxTokens.length).toBe(2)
    expect(observedMaxTokens[1]).toBe(4096)
  })
})
