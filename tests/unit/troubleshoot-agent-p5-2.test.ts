import { describe, expect, it } from 'bun:test'
import {
  buildDeterministicRescuePlan,
  parseResidueRange,
  runProjectTroubleshootAgent,
  type TroubleshootInput,
} from '@/lib/agent/troubleshoot-agent'
import type { ReportContext } from '@/lib/eval/report'
import type { AgentLlmFn } from '@/lib/agent/types'

function makeSampleInput(overrides: Partial<TroubleshootInput> = {}): TroubleshootInput {
  return {
    projectCode: 'PRJ-2026-009',
    projectName: 'EGFR 激酶域结构解析',
    methodGoal: 'Cryo-EM',
    targetIds: ['P00533'],
    symptom: 'aggregation',
    symptomDescription: 'SEC 主峰在空体积，浓缩至 3 mg/mL 出现明显沉淀',
    constructs: [
      {
        name: 'EGFR-FL',
        targetId: 'P00533',
        range: '1-400',
        vector: 'pET28a',
        tag: 'N-His6',
        host: 'E. coli BL21(DE3)',
        status: 'failed',
        expressionLevel: 'low',
        solubility: 'insoluble',
        notes: '大部分进入包涵体',
      },
    ],
    governedLessons: ['[PRJ-2026-001·置顶] 去除 N 端前 45 aa 无序区后 SEC 单分散峰显著改善'],
    ...overrides,
  }
}

describe('P5-2 项目湿实验故障诊断与二轮构建体救场 Agent', () => {
  it('parseResidueRange 正确解析中英文连字符区间并拒绝非法输入', () => {
    expect(parseResidueRange('22-540')).toEqual([22, 540])
    expect(parseResidueRange('45–380 aa')).toEqual([45, 380])
    expect(parseResidueRange('FL-ΔIDR')).toBeNull()
    expect(parseResidueRange('300-100')).toBeNull()
  })

  it('确定性基线按故障类型（低表达/聚集/取向优势）产出针对性诊断与二轮救场构建体', () => {
    const lowExpr = buildDeterministicRescuePlan(makeSampleInput({ symptom: 'low_expression' }))
    expect(lowExpr.rescueConstructs.length).toBeGreaterThanOrEqual(2)
    expect(lowExpr.rescueConstructs.some(c => /MBP|HEK293F|Sf9/i.test(`${c.tag} ${c.host}`))).toBe(true)

    const orient = buildDeterministicRescuePlan(makeSampleInput({ symptom: 'preferred_orientation' }))
    expect(orient.immediateProtocolFixes.some(f => /FFC-8|CHAPSO|石墨烯|倾转/i.test(f))).toBe(true)
    expect(orient.rescueConstructs.some(c => /BRIL|ALFA|RigidCore/i.test(`${c.name} ${c.tag}`))).toBe(true)
  })

  it('残基边界硬护栏：模型输出越界区间 1-2500（序列仅 400 aa）时拒绝幻觉并安全降级', async () => {
    const mockReportCtx = {
      sequence: 'A'.repeat(400),
      uniprot: { uniprotId: 'P00533', proteinName: 'EGFR', length: 400, features: [] },
      directPdbs: [],
      blastHits: [],
    } as unknown as ReportContext

    const hallucinatingLlm: AgentLlmFn = async () => ({
      ok: true,
      text: JSON.stringify({
        diagnosisSummary: '测试越界二轮构建体残基边界硬护栏拦截逻辑',
        likelyRootCauses: [
          { cause: '末端柔性区导致聚集', evidence: 'SEC 空体积峰明显', confidence: 'high' },
        ],
        immediateProtocolFixes: ['补加 2 mM TCEP 与 5% 甘油并避开理论 pI'],
        rescueConstructs: [
          {
            name: 'EGFR-R2-OutOfRange',
            targetId: 'P00533',
            range: '1-2500',
            vector: 'pEG BacMam',
            tag: 'C-TwinStrep',
            host: 'HEK293F',
            changeFromPrior: '切换真核宿主并调整截短区间',
            rationale: '测试越界残基区间是否被硬护栏拦截',
          },
        ],
        referencedLessons: [],
      }),
      durationMs: 0,
    })

    const res = await runProjectTroubleshootAgent(
      makeSampleInput({ reportCtx: mockReportCtx }),
      { llmFn: hallucinatingLlm, tools: [] },
    )

    expect(res.ok).toBe(false)
    expect(res.usedFallback).toBe(true)
    expect(res.error).toContain('超出序列全长')
    expect(res.plan.rescueConstructs.length).toBeGreaterThanOrEqual(2)
  })

  it('合法 LLM 响应时正常采纳二轮救场方案（usedFallback=false）', async () => {
    const validLlm: AgentLlmFn = async () => ({
      ok: true,
      text: JSON.stringify({
        diagnosisSummary: '首轮 E. coli 表达进入包涵体，建议改用 HEK293F 并切去末端无序区。',
        likelyRootCauses: [
          { cause: '原核宿主缺乏真核折叠伴侣', evidence: 'EGFR-FL 在 BL21 中主要为包涵体', confidence: 'high' },
        ],
        immediateProtocolFixes: ['纯化缓冲液加入 10% 甘油与 1 mM TCEP 抑制聚集'],
        rescueConstructs: [
          {
            name: 'EGFR-R2-KinaseCore',
            targetId: 'P00533',
            range: '45-360',
            vector: 'pEG BacMam',
            tag: 'C-3C-GFP-TwinStrep',
            host: 'HEK293F',
            changeFromPrior: '由 BL21 切换为 HEK293F，并裁切 1-44 与 361-400 无序端',
            rationale: '真核折叠环境配合 FSEC 荧光标签可快速筛出单分散可溶峰。',
          },
        ],
        referencedLessons: ['[PRJ-2026-001·置顶] 去除 N 端前 45 aa 无序区后 SEC 单分散峰显著改善'],
      }),
      durationMs: 0,
    })

    const res = await runProjectTroubleshootAgent(makeSampleInput(), { llmFn: validLlm, tools: [] })
    expect(res.ok).toBe(true)
    expect(res.usedFallback).toBe(false)
    expect(res.plan.rescueConstructs[0].name).toBe('EGFR-R2-KinaseCore')
  })
})
