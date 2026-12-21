/**
 * P3-2 单元测试：实验设计闭环 Agent（Construct Designer Agent）。
 * 覆盖：
 * 1. 膜蛋白 GPCR 确定性基线构建体（ΔSP 全长 + 胞外域 ECD + TM-Core-ΔC + LMNG/GDN 初筛矩阵）；
 * 2. 多轮 Agent 钻取同源/结构域并产出合法构建体 + `mapPlanToProjectConstructs` 映射；
 * 3. 残基越界硬护栏（模型给出超出序列全长的 endAa 时拒绝幻觉并安全降级为确定性基线）。
 */
import { describe, expect, test } from 'bun:test'
import {
  buildDeterministicConstructPlan,
  mapPlanToProjectConstructs,
  runConstructDesignAgent,
} from '@/lib/agent/construct-designer-agent'
import { createTargetEvidenceTools } from '@/lib/agent/tools/eval-tools'
import type { AgentLlmFn } from '@/lib/agent/types'
import { computeScores } from '@/lib/eval/score'
import type { ReportContext } from '@/lib/eval/report'
import type { PdbEntry, UniprotFeature } from '@/lib/eval/types'

function makePdb(partial: Partial<PdbEntry> & { pdbId: string }): PdbEntry {
  return {
    method: 'X-RAY DIFFRACTION',
    resolution: 2.2,
    title: 'Structure of LGR5 ectodomain',
    releaseDate: '2024-01-01',
    ligands: ['NAG'],
    journal: 'Nature',
    doi: '',
    pubmedId: '38123456',
    organisms: ['Homo sapiens'],
    hostOrganisms: ['Homo sapiens'],
    chainRanges: 'A=22-540',
    isXray: true,
    isCryoem: false,
    isNmr: false,
    ...partial,
  }
}

function makeGpcrContext(): ReportContext {
  const features: UniprotFeature[] = [
    { type: 'Signal', description: 'Signal peptide', begin: 1, end: 21 },
    { type: 'Domain', description: 'LRR ectodomain', begin: 32, end: 520 },
    { type: 'Transmembrane', description: 'TM1', begin: 560, end: 580 },
    { type: 'Transmembrane', description: 'TM7', begin: 800, end: 822 },
  ]
  const scores = computeScores({
    sequenceLength: 907,
    features,
    directPdbs: [makePdb({ pdbId: '4UFR' })],
    blastHits: [],
    coveragePercent: 54,
    oligomer: null,
    mwAugment: null,
    interaction: null,
  })
  return {
    uniprot: {
      uniprotId: 'O75473',
      entryName: 'LGR5_HUMAN',
      proteinName: 'Leucine-rich repeat-containing G-protein coupled receptor 5',
      geneNames: ['LGR5'],
      organism: 'Homo sapiens',
      sequenceLength: 907,
      sequence: 'M'.repeat(907),
      features,
    },
    sequence: 'M'.repeat(907),
    goal: '解析 LGR5 全长或胞外域结构',
    goalHints: [],
    directPdbs: [makePdb({ pdbId: '4UFR' })],
    blastHits: [],
    coverage: null,
    coverageText: '54%',
    gapText: '541-907',
    literature: [],
    images: [],
    scores,
  }
}

describe('P3-2 实验设计闭环 Agent（Construct Designer）', () => {
  test('膜蛋白 GPCR 确定性基线生成 ΔSP 全长、PDB 验证区间、ECD 与 TM-Core 截短方案', () => {
    const ctx = makeGpcrContext()
    const plan = buildDeterministicConstructPlan(ctx)

    expect(plan.preferredHost).toBe('HEK293F')
    expect(plan.constructs.length).toBeGreaterThanOrEqual(3)
    expect(plan.constructs.every(c => c.startAa >= 1 && c.endAa <= 907 && c.startAa < c.endAa)).toBe(true)
    expect(plan.constructs.some(c => c.name.includes('ECD'))).toBe(true)
    expect(plan.constructs.some(c => c.name.includes('4UFR'))).toBe(true)
    expect(plan.screeningMatrix.detergentsOrBuffers.some(d => d.includes('LMNG'))).toBe(true)

    const mapped = mapPlanToProjectConstructs(plan, 'O75473')
    expect(mapped).toHaveLength(plan.constructs.length)
    expect(mapped[0].targetId).toBe('O75473')
    expect(mapped[0].range).toMatch(/^\d+-\d+$/)
  })

  test('多轮 Agent 工具钻取后产出合法构建体计划并正确映射', async () => {
    const ctx = makeGpcrContext()
    let step = 0
    const mockLlm: AgentLlmFn = async () => {
      step += 1
      if (step === 1) {
        return {
          ok: true,
          text: JSON.stringify({
            tool_calls: [{ name: 'inspect_homolog_and_domains', arguments: { featureType: 'transmembrane' } }],
          }),
          durationMs: 2,
        }
      }
      return {
        ok: true,
        text: JSON.stringify({
          strategySummary: '优先在 HEK293F 平行筛选 LGR5 胞外域（X-ray）与去 C 端全长（Cryo-EM）。',
          preferredHost: 'HEK293F',
          backupHost: 'Sf9',
          constructs: [
            {
              name: 'LGR5-ECD-4UFR',
              startAa: 22,
              endAa: 540,
              targetMethod: 'X-ray',
              host: 'HEK293F',
              vector: 'pcDNA3.4',
              tag: 'His8-TEV',
              rationale: '复刻 4UFR 验证胞外域区间，去糖基化后易于结晶。',
              detergentOrBuffer: '20 mM HEPES pH 7.4, 150 mM NaCl',
              affinityStep: 'Ni-Excel 捕获',
              polishingStep: 'Superdex 200 SEC',
            },
            {
              name: 'LGR5-FL-ΔC',
              startAa: 22,
              endAa: 837,
              targetMethod: 'Cryo-EM',
              host: 'HEK293F',
              vector: 'pEG BacMam',
              tag: 'Twin-Strep-Flag',
              rationale: '保留 7 次跨膜区并截去柔性 C 尾，配合 LMNG/CHS 增溶推进 Cryo-EM。',
              detergentOrBuffer: '1% LMNG/0.1% CHS → 0.005% LMNG',
              affinityStep: 'Strep-Tactin XT',
              polishingStep: 'Superose 6 Increase',
            },
          ],
          screeningMatrix: {
            expressionHosts: ['HEK293F', 'Sf9'],
            detergentsOrBuffers: ['LMNG/CHS', 'GDN'],
            qcCheckpoints: ['FSEC', 'SEC-MALS', 'Negative-Stain EM'],
          },
          keyRisks: ['全长膜区在去垢剂中易聚集'],
          evidenceSourcesUsed: ['4UFR', 'UniProt TM1-TM7'],
        }),
        durationMs: 3,
      }
    }

    const res = await runConstructDesignAgent(ctx, {
      llmFn: mockLlm,
      tools: createTargetEvidenceTools({
        sequenceLength: 907,
        features: ctx.uniprot!.features,
        directPdbs: ctx.directPdbs,
        blastHits: [],
        coveragePercent: 54,
        oligomer: null,
        mwAugment: null,
        interaction: null,
      }),
    })

    expect(res.ok).toBe(true)
    expect(res.usedFallback).toBe(false)
    expect(res.plan.constructs).toHaveLength(2)
    expect(res.plan.constructs[0].expectedKda).toBeGreaterThan(50)
  })

  test('残基边界硬护栏：模型输出越界 endAa=1500 时拒绝幻觉并安全降级基线', async () => {
    const ctx = makeGpcrContext()
    const badLlm: AgentLlmFn = async () => ({
      ok: true,
      text: JSON.stringify({
        strategySummary: '测试越界构建体防护策略校验',
        preferredHost: 'HEK293F',
        backupHost: 'Sf9',
        constructs: [
          {
            name: 'Invalid-OutOfRange',
            startAa: 1,
            endAa: 1500,
            targetMethod: 'Cryo-EM',
            host: 'HEK293F',
            vector: 'pEG BacMam',
            tag: 'Flag',
            rationale: '超出 907 aa 全长的错误区间',
          },
        ],
        screeningMatrix: {
          expressionHosts: ['HEK293F'],
          detergentsOrBuffers: ['LMNG/CHS'],
          qcCheckpoints: ['FSEC'],
        },
        keyRisks: [],
        evidenceSourcesUsed: [],
      }),
      durationMs: 2,
    })

    const res = await runConstructDesignAgent(ctx, {
      llmFn: badLlm,
      tools: [],
    })

    expect(res.ok).toBe(false)
    expect(res.usedFallback).toBe(true)
    expect(res.error).toContain('超出序列全长')
    expect(res.plan.constructs.every(c => c.endAa <= 907)).toBe(true)
  })
})
