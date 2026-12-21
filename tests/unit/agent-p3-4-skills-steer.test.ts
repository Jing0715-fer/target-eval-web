import { describe, expect, it } from 'bun:test'
import { z } from 'zod'
import {
  synthesizeRetrospectiveSkills,
  type RetrospectiveSourceRecord,
} from '@/lib/agent/skills/retrospective-skills'
import { runAgenticScoreReview } from '@/lib/agent/eval-orchestrator'
import type { AgentLlmFn, AgentTool } from '@/lib/agent/types'
import { computeScores } from '@/lib/eval/score'
import type { ScoreReviewInput } from '@/lib/eval/score-llm'
import {
  attachJobSteerHandler,
  createJobSnapshot,
  getJobSnapshot,
  markStatus,
  peekJobSteering,
  pushJobSteering,
} from '@/lib/eval/job-manager'

function makeMembraneInput(): ScoreReviewInput {
  return {
    sequenceLength: 907,
    features: [
      { type: 'Transmembrane', description: 'Helical TM1', begin: 540, end: 562 },
      { type: 'Transmembrane', description: 'Helical TM2', begin: 575, end: 597 },
    ],
    directPdbs: [],
    blastHits: [],
    coveragePercent: 0,
    targetName: 'Leucine-rich repeat-containing G-protein coupled receptor 5',
    uniprotId: 'O75473',
  }
}

describe('P3-4: 历史项目复盘动态技能沉淀', () => {
  it('按同 UniProt 与膜蛋白去垢剂复盘自动合成带 [项目:CODE] 锚点的动态技能', () => {
    const records: RetrospectiveSourceRecord[] = [
      {
        projectCode: 'PRJ-2026-011',
        projectName: 'LGR5 全长膜蛋白解析',
        methodGoal: 'Cryo-EM',
        targetIds: ['O75473'],
        stage: 'purification',
        status: 'failed',
        title: 'DDM 增溶严重聚集',
        lessonsLearned: 'DDM/CHS 体系在 SEC 出现严重 void 聚集，改用 LMNG/CHS 后均一性明显改善',
        params: { host: 'HEK293F', detergent: 'LMNG/CHS', yieldMgPerL: 0.6 },
      },
      {
        projectCode: 'PRJ-2026-019',
        projectName: 'GPCR-X 跨膜蛋白冷冻电镜',
        methodGoal: 'Cryo-EM',
        targetIds: ['P99999'],
        stage: 'cryoem_grid',
        status: 'succeeded',
        title: 'GDN 置换改善取向优势',
        lessonsLearned: '跨膜蛋白置换至 0.01% GDN 并使用金网后成功拿到 2.9 Å 重构',
        params: { host: 'HEK293F', detergent: 'GDN', resolutionA: 2.9 },
      },
      {
        projectCode: 'PRJ-2026-025',
        projectName: '可溶激酶晶体项目',
        methodGoal: 'X-ray',
        targetIds: ['Q11111'],
        stage: 'expression',
        status: 'succeeded',
        title: 'E. coli 高表达',
        lessonsLearned: '可溶域常规表达顺利',
        params: { host: 'E. coli' },
      },
    ]

    const skills = synthesizeRetrospectiveSkills(records, makeMembraneInput(), 2)
    expect(skills.length).toBe(2)
    expect(skills[0].id).toBe('retro-direct-experience')
    expect(skills[0].instructions).toContain('[项目:PRJ-2026-011')
    expect(skills[0].instructions).toContain('LMNG/CHS')

    expect(skills[1].id).toBe('retro-membrane-pitfalls')
    expect(skills[1].instructions).toContain('[项目:PRJ-2026-019')
    expect(skills[1].instructions).not.toContain('PRJ-2026-025')
  })

  it('无相关复盘记录或无实质教训时返回空数组', () => {
    const records: RetrospectiveSourceRecord[] = [
      {
        projectCode: 'PRJ-EMPTY',
        projectName: '无关记录',
        targetIds: ['P00001'],
        stage: 'evaluating',
        status: 'in_progress',
        title: '启动会议',
        lessonsLearned: null,
        params: null,
      },
    ]
    expect(synthesizeRetrospectiveSkills(records, makeMembraneInput())).toEqual([])
  })
})

describe('P3-4: 作业级实时 steer 队列与挂载投递', () => {
  it('Agent 启动前入队，挂载后自动排空，运行中直接实时投递，终态后拒绝', () => {
    const jobId = `test-steer-${Date.now()}`
    createJobSnapshot(jobId)

    const r1 = pushJobSteering(jobId, '优先考察 HEK293F + GDN 路线')
    expect(r1.ok).toBe(true)
    expect(r1.queued).toBe(true)
    expect(r1.deliveredImmediately).toBe(false)
    expect(peekJobSteering(jobId)).toEqual(['优先考察 HEK293F + GDN 路线'])

    const received: string[] = []
    const detach = attachJobSteerHandler(jobId, msg => received.push(msg))
    expect(received).toEqual(['优先考察 HEK293F + GDN 路线'])
    expect(peekJobSteering(jobId)).toEqual([])

    const r2 = pushJobSteering(jobId, '忽略低分辨同源结构')
    expect(r2.ok).toBe(true)
    expect(r2.queued).toBe(false)
    expect(r2.deliveredImmediately).toBe(true)
    expect(received).toEqual(['优先考察 HEK293F + GDN 路线', '忽略低分辨同源结构'])

    const snap = getJobSnapshot(jobId)
    expect(snap?.logs.some(l => l.includes('[Agent] 收到科学家实时干预：优先考察 HEK293F + GDN 路线'))).toBe(true)

    detach()
    markStatus(jobId, 'done')
    const r3 = pushJobSteering(jobId, '终态后不应接受')
    expect(r3.ok).toBe(false)
  })
})

describe('P3-4: eval-orchestrator 集成动态技能与中途实时 steer()', () => {
  it('在 Specialist 第 1 轮工具调用期间实时注入 steer 指令，第 2 轮 Prompt 可见且动态技能已加载', async () => {
    const input = makeMembraneInput()
    const ruleScores = computeScores({
      sequenceLength: input.sequenceLength,
      features: input.features,
      directPdbs: input.directPdbs,
      blastHits: input.blastHits,
      coveragePercent: input.coveragePercent,
    })

    const dynamicSkills = synthesizeRetrospectiveSkills(
      [
        {
          projectCode: 'PRJ-2026-088',
          projectName: 'LGR5 复盘',
          targetIds: ['O75473'],
          stage: 'purification',
          status: 'failed',
          title: 'DDM 聚集',
          lessonsLearned: 'DDM 体系聚集严重，建议切换 LMNG/CHS',
          params: { detergent: 'LMNG/CHS' },
        },
      ],
      input,
    )

    let steerFn: ((instruction: string) => void) | null = null
    let callIdx = 0
    const seenSystems: string[] = []
    const seenUsers: string[] = []

    const mockTool: AgentTool = {
      name: 'mock_check',
      label: 'Mock 检索',
      description: '测试工具',
      parameters: z.object({}),
      parameterHint: '{}',
      async execute() {
        // 模拟科学家在 Specialist 第 1 轮工具执行中途点击「实时干预」
        steerFn?.('请特别注意客户仅接受 HEK293F 表达体系')
        return { text: '内部检索命中 1 条记录', hitCount: 1 }
      },
    }

    const mockLlm: AgentLlmFn = async req => {
      callIdx += 1
      seenSystems.push(req.system)
      seenUsers.push(req.user)
      if (callIdx === 1) {
        return {
          ok: true,
          text: JSON.stringify({ tool_calls: [{ name: 'mock_check', arguments: {} }] }),
          durationMs: 5,
        }
      }
      return {
        ok: true,
        text: JSON.stringify({
          xray: 0,
          cryoem: 1,
          nmr: 0,
          confidence: 'medium',
          notes: {
            xray: '维持基线分',
            cryoem: '结合 HEK293F + LMNG/CHS 复盘经验小幅上调 Cryo-EM',
            nmr: '维持基线分',
            overall: '已采纳动态复盘技能与实时干预指令',
          },
        }),
        durationMs: 8,
      }
    }

    const out = await runAgenticScoreReview(input, ruleScores, {
      llmFn: mockLlm,
      tools: [mockTool],
      dynamicSkills,
      enableCritic: false,
      enableExternalTools: false,
      onAgentReady: steer => {
        steerFn = steer
        return () => {
          steerFn = null
        }
      },
    })

    expect(out.ok).toBe(true)
    expect(out.skillsLoaded).toContain('retro-direct-experience')
    expect(seenSystems[0]).toContain('[项目:PRJ-2026-088')
    expect(seenUsers[1]).toContain('【运行中纠偏指令】请特别注意客户仅接受 HEK293F 表达体系')
    expect(steerFn).toBeNull()
  })
})
