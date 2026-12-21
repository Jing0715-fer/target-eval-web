/**
 * P1-C：Agent 评估黄金基准测试集（Golden-Case Eval Benchmark）。
 *
 * 覆盖 5 类典型结构生物学靶点原型与边界防护场景，作为 `bun run test` / `bun run verify`
 * 的常态化回归门禁，验证：
 * 1. 领域技能自动匹配（膜蛋白 / 小分子量 / 复合物 / 成熟 X-ray 先例）
 * 2. 新扩展的结构生物学钻取工具（inspect_current_structures / inspect_homolog_and_domains）
 * 3. 多轮 Tool-Calling → Critic 校验 → 定向修订 / 口径自检归零闭环
 * 4. 绝对分越界拒绝、文案-增量矛盾归零、缺尾花括号容错
 * 5. 长上下文自动 Compaction 下仍能收敛输出合法提案
 */
import { describe, expect, test } from 'bun:test'
import { AgentLoop } from '@/lib/agent/runtime'
import { runAgenticScoreReview } from '@/lib/agent/eval-orchestrator'
import { createTargetEvidenceTools } from '@/lib/agent/tools/eval-tools'
import type { AgentLlmFn } from '@/lib/agent/types'
import { computeScores } from '@/lib/eval/score'
import type { ScoreReviewInput } from '@/lib/eval/score-llm'
import type { BlastHit, PdbEntry, UniprotFeature } from '@/lib/eval/types'

function makePdb(partial: Partial<PdbEntry> & { pdbId: string }): PdbEntry {
  return {
    method: 'X-RAY DIFFRACTION',
    resolution: 2.1,
    title: 'Crystal structure of target protein',
    releaseDate: '2024-01-01',
    ligands: [],
    journal: 'Nature',
    doi: '',
    pubmedId: '',
    organisms: ['Homo sapiens'],
    isXray: true,
    isCryoem: false,
    isNmr: false,
    ...partial,
  }
}

function makeBlast(partial: Partial<BlastHit> & { pdbId: string }): BlastHit {
  return {
    description: 'Homolog structure',
    identity: 52.4,
    evalue: 1e-40,
    queryCoverage: 82,
    queryFrom: 25,
    queryTo: 290,
    method: 'X-RAY DIFFRACTION',
    resolution: 2.3,
    evalueRaw: '1e-40',
    ...partial,
  }
}

describe('P1-C Agent 黄金基准回归集（Golden-Case Eval Benchmark）', () => {
  test('原型 1（膜蛋白 GPCR）：自动挂载 membrane-protein 技能并钻取跨膜/同源模板', async () => {
    const features: UniprotFeature[] = [
      { type: 'Transmembrane', description: 'Helical TM1', begin: 40, end: 62 },
      { type: 'Transmembrane', description: 'Helical TM2', begin: 75, end: 98 },
      { type: 'Transmembrane', description: 'Helical TM3', begin: 112, end: 135 },
      { type: 'Transmembrane', description: 'Helical TM4', begin: 150, end: 172 },
      { type: 'Transmembrane', description: 'Helical TM5', begin: 195, end: 218 },
      { type: 'Transmembrane', description: 'Helical TM6', begin: 245, end: 268 },
      { type: 'Transmembrane', description: 'Helical TM7', begin: 285, end: 308 },
      { type: 'Region', description: 'Disordered C-tail', begin: 330, end: 410 },
    ]
    const input: ScoreReviewInput = {
      targetName: 'GoldenGPCR',
      uniprotId: 'P99901',
      sequenceLength: 410,
      features,
      directPdbs: [],
      blastHits: [makeBlast({ pdbId: '7XYZ', identity: 46.5, method: 'ELECTRON MICROSCOPY', resolution: 3.1 })],
      coveragePercent: 0,
      oligomer: null,
      mwAugment: null,
      interaction: null,
    }
    const ruleScores = computeScores(input)

    let step = 0
    const observedToolOutputs: string[] = []
    const mockLlm: AgentLlmFn = async req => {
      step += 1
      if (step === 1) {
        return {
          ok: true,
          text: JSON.stringify({
            tool_calls: [
              {
                name: 'inspect_homolog_and_domains',
                arguments: { minIdentity: 30, featureType: 'transmembrane' },
              },
            ],
          }),
          durationMs: 3,
        }
      }
      if (step === 2) {
        observedToolOutputs.push(req.user)
        return {
          ok: true,
          text: JSON.stringify({
            xray: -1,
            cryoem: 1,
            nmr: 0,
            confidence: 'high',
            notes: {
              xray: '7 次跨膜且无直接晶体先例，下调 X-ray',
              cryoem: '存在 46.5% 同源电镜模板 7XYZ，小幅上调 Cryo-EM',
              nmr: '膜蛋白分子量过大，维持原分',
              overall: '优先冷冻电镜路线（参考 7XYZ）',
            },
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

    const res = await runAgenticScoreReview(input, ruleScores, {
      llmFn: mockLlm,
      tools: createTargetEvidenceTools(input),
      enableCritic: true,
    })

    expect(res.ok).toBe(true)
    expect(res.skillsLoaded).toContain('membrane-protein')
    expect(res.criticPassed).toBe(true)
    expect(res.proposal?.xray).toBe(-1)
    expect(res.proposal?.cryoem).toBe(1)
    expect(observedToolOutputs[0]).toContain('7XYZ')
    expect(observedToolOutputs[0]).toContain('Helical TM1')
  })

  test('原型 2（成熟高分 X-ray 激酶）：钻取当前靶点配体与分辨率明细（零延迟）', async () => {
    const input: ScoreReviewInput = {
      targetName: 'GoldenKinase',
      uniprotId: 'P99902',
      sequenceLength: 320,
      features: [{ type: 'Domain', description: 'Protein kinase', begin: 20, end: 295 }],
      directPdbs: [
        makePdb({
          pdbId: '6AAA',
          resolution: 1.65,
          ligands: ['ATP', 'STI'],
          hostOrganisms: ['Escherichia coli'],
          chainRanges: 'A=20-295',
          title: 'Kinase domain bound to inhibitor STI',
        }),
        makePdb({
          pdbId: '6BBB',
          resolution: 2.9,
          ligands: ['ADP'],
          title: 'Apo kinase low-res form',
        }),
        makePdb({
          pdbId: '6CCC',
          resolution: 1.85,
          ligands: ['IN1'],
          title: 'Kinase covalent complex',
        }),
      ],
      blastHits: [],
      coveragePercent: 86,
      oligomer: null,
      mwAugment: null,
      interaction: null,
    }
    const tools = createTargetEvidenceTools(input)
    const inspectPdb = tools.find(t => t.name === 'inspect_current_structures')!
    const filtered = await inspectPdb.execute({ method: 'xray', maxResolution: 2.0, ligandQuery: 'STI' })

    expect(filtered.hitCount).toBe(1)
    expect(filtered.text).toContain('6AAA')
    expect(filtered.text).toContain('1.65Å')
    expect(filtered.text).toContain('Escherichia coli')
    expect(filtered.text).not.toContain('6BBB')

    // 验证缺失 hostOrganisms 时显式输出“未收录”而非留空诱发幻觉
    const apoOnly = await inspectPdb.execute({ method: 'xray', ligandQuery: 'ADP' })
    expect(apoOnly.hitCount).toBe(1)
    expect(apoOnly.text).toContain('宿主: 未收录')

    // N1 回归：验证 BLAST queryCoverage 按残基数（aa）+ 占全长百分比格式化，绝不输出 “420%”
    const lgr5Tools = createTargetEvidenceTools({
      ...input,
      sequenceLength: 907,
      blastHits: [makeBlast({ pdbId: '4LI1', identity: 58.8, queryCoverage: 420, queryFrom: 3, queryTo: 422 })],
      features: [
        { type: 'Transmembrane', description: 'TM1', begin: 560, end: 580 },
        { type: 'Transmembrane', description: 'TM2', begin: 595, end: 615 },
      ],
    })
    const inspectHomolog = lgr5Tools.find(t => t.name === 'inspect_homolog_and_domains')!
    const homologRes = await inspectHomolog.execute({ minIdentity: 30 })
    expect(homologRes.text).toContain('覆盖 420 aa（约占全长 46%）')
    expect(homologRes.text).not.toContain('420%')

    // 验证仅按 featureType 筛选时不混入同源模板计数
    const tmOnly = await inspectHomolog.execute({ featureType: 'transmembrane' })
    expect(tmOnly.hitCount).toBe(2)
    expect(tmOnly.text).not.toContain('【同源模板')
  })

  test('原型 3（小分子量抗原 + 抗体复合物）：正确识别复合物尺寸并触发对应技能', async () => {
    const input: ScoreReviewInput = {
      targetName: 'SmallAntigen',
      uniprotId: 'P99903',
      sequenceLength: 140,
      complexLengthAa: 620,
      features: [],
      directPdbs: [],
      blastHits: [],
      coveragePercent: 0,
      oligomer: null,
      mwAugment: null,
      interaction: null,
    }
    const ruleScores = computeScores(input)

    const mockLlm: AgentLlmFn = async () => ({
      ok: true,
      text: JSON.stringify({
        xray: 0,
        cryoem: 1,
        nmr: 0,
        confidence: 'medium',
        notes: {
          xray: '维持基线',
          cryoem: '含抗体伙伴形成 620 aa 复合物，上调 Cryo-EM 可行性',
          nmr: '复合物过大，维持基线',
          overall: '抗体辅助显著改善 Cryo-EM 尺寸瓶颈',
        },
      }),
      durationMs: 2,
    })

    const res = await runAgenticScoreReview(input, ruleScores, {
      llmFn: mockLlm,
      tools: [],
      enableCritic: false,
    })

    expect(res.ok).toBe(true)
    expect(res.skillsLoaded).toContain('complex-coexp')
    expect(res.proposal?.cryoem).toBe(1)
  })

  test('原型 4（口径守卫综合）：缺尾括号 + 文案说维持但 delta=+2 时安全归零', async () => {
    const input: ScoreReviewInput = {
      targetName: 'GuardTarget',
      sequenceLength: 260,
      features: [],
      directPdbs: [],
      blastHits: [],
      coveragePercent: 0,
      oligomer: null,
      mwAugment: null,
      interaction: null,
    }
    const ruleScores = computeScores(input)

    // 刻意制造：缺最外层 `}` + X-ray 文案写“维持原分”但 delta 给了 +2
    const mockLlm: AgentLlmFn = async () => ({
      ok: true,
      text: '{"xray":2,"cryoem":0,"nmr":0,"confidence":"medium","notes":{"xray":"证据一致，维持原分","cryoem":"维持原分","nmr":"维持原分","overall":"整体维持"}',
      durationMs: 2,
    })

    const res = await runAgenticScoreReview(input, ruleScores, {
      llmFn: mockLlm,
      tools: [],
      enableCritic: false,
    })

    expect(res.ok).toBe(true)
    // 缺尾括号被无损修复后，口径守卫将自相矛盾的 xray=+2 归零
    expect(res.proposal?.xray).toBe(0)
    expect(res.criticIssues.some(i => i.includes('口径守卫归零'))).toBe(true)
  })

  test('原型 5（长工具输出 Compaction）：AgentLoop 触发上下文压缩后仍可收敛', async () => {
    let step = 0
    let compacted = false
    const hugeTool = {
      name: 'dump_large_evidence',
      label: '返回超长证据',
      description: '测试上下文自动压缩',
      parameters: (await import('zod')).z.object({}),
      parameterHint: '{}',
      async execute() {
        return { text: 'EVIDENCE_BLOCK '.repeat(1200), hitCount: 1 }
      },
    }

    const loop = new AgentLoop({
      name: 'bench_compaction',
      systemPrompt: '你是测试 Agent。',
      tools: [hugeTool],
      maxSteps: 4,
      maxContextChars: 4000,
      llmFn: async () => {
        step += 1
        if (step <= 2) {
          return {
            ok: true,
            text: JSON.stringify({ tool_calls: [{ name: 'dump_large_evidence', arguments: {} }] }),
            durationMs: 2,
          }
        }
        return { ok: true, text: '{"status":"converged"}', durationMs: 2 }
      },
      onEvent: ev => {
        if (ev.type === 'compaction') compacted = true
      },
    })

    const run = await loop.run('请检查证据并收敛输出。')
    expect(run.ok).toBe(true)
    expect(compacted).toBe(true)
    expect(run.text).toContain('converged')
  })
})
