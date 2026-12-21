/**
 * P2 单元测试：
 * 1. P2-A 多靶点横向对比 Agent（确定性排序 + 多轮工具调用与 Zod 校验 + jobId 防篡改降级）
 * 2. P2-B 报告事实核查 Agent（0ms 确定性核查 + 按需定向修订消除幻觉 PDB/PMID/宿主）
 * 3. P1-A 补强断言：inspect_homolog_and_domains 的 meta.{homologCount, featureCount} 语义锁死
 */
import { describe, expect, test } from 'bun:test'
import {
  buildDeterministicComparison,
  formatComparisonBriefForMergedReport,
  runMultiTargetComparisonAgent,
  type MultiTargetCandidate,
} from '@/lib/agent/multi-target-agent'
import {
  auditChapterFactsDeterministic,
  verifyAndRepairReportParts,
} from '@/lib/agent/report-verifier'
import { createTargetEvidenceTools } from '@/lib/agent/tools/eval-tools'
import type { AgentLlmFn } from '@/lib/agent/types'
import { computeScores } from '@/lib/eval/score'
import type { ReportContext, ReportPart } from '@/lib/eval/report'
import type { BlastHit, PdbEntry } from '@/lib/eval/types'

function makePdb(partial: Partial<PdbEntry> & { pdbId: string }): PdbEntry {
  return {
    method: 'X-RAY DIFFRACTION',
    resolution: 2.0,
    title: 'Crystal structure',
    releaseDate: '2024-01-01',
    ligands: [],
    journal: 'Nature',
    doi: '',
    pubmedId: '38111111',
    organisms: ['Homo sapiens'],
    isXray: true,
    isCryoem: false,
    isNmr: false,
    ...partial,
  }
}

function makeBlast(partial: Partial<BlastHit> & { pdbId: string }): BlastHit {
  return {
    description: 'Homolog',
    identity: 58.8,
    evalue: 1e-100,
    queryCoverage: 420,
    queryFrom: 3,
    queryTo: 422,
    method: 'X-RAY DIFFRACTION',
    resolution: 2.66,
    evalueRaw: '1e-100',
    ...partial,
  }
}

describe('P2-A 多靶点横向对比 Agent', () => {
  const candidates: MultiTargetCandidate[] = [
    {
      jobId: 'job-high',
      label: 'CD16a (P08637)',
      uniprotId: 'P08637',
      proteinName: 'FCGR3A',
      sequenceLength: 254,
      overallScore: 8,
      xrayScore: 8,
      cryoemScore: 3,
      nmrScore: 4,
      directPdbCount: 15,
      bestResolution: 1.9,
      coveragePercent: 76.8,
      blastHitCount: 17,
      bestIdentity: 96,
    },
    {
      jobId: 'job-low',
      label: 'OrphanGPCR (P99999)',
      uniprotId: 'P99999',
      proteinName: 'GPCR-99',
      sequenceLength: 420,
      overallScore: 4,
      xrayScore: 2,
      cryoemScore: 4,
      nmrScore: 1,
      directPdbCount: 0,
      bestResolution: null,
      coveragePercent: 0,
      blastHitCount: 3,
      bestIdentity: 32,
    },
  ]

  test('确定性对比排序与风险矩阵输出正确且可格式化为合并报告简报', () => {
    const comp = buildDeterministicComparison(candidates)
    expect(comp.priorityRanking[0].jobId).toBe('job-high')
    expect(comp.priorityRanking[0].tier).toBe('P0')
    expect(comp.priorityRanking[0].recommendedMethod).toBe('X-ray')
    expect(comp.priorityRanking[1].tier).toBe('P2')
    expect(comp.riskMatrix.some(r => r.affectedTargets.includes('OrphanGPCR (P99999)'))).toBe(true)

    const md = formatComparisonBriefForMergedReport(comp)
    expect(md).toContain('CD16a (P08637)')
    expect(md).toContain('P0')
  })

  test('Agent 模式篡改 jobId 时拒绝幻觉并安全降级到确定性排序', async () => {
    const badLlm: AgentLlmFn = async () => ({
      ok: true,
      text: JSON.stringify({
        priorityRanking: [
          {
            jobId: 'fake-job-id',
            label: 'CD16a',
            rank: 1,
            tier: 'P0',
            recommendedMethod: 'X-ray',
            rationale: '高分',
          },
        ],
        riskMatrix: [],
        executiveRecommendation: '优先立项',
        internalExperienceApplied: false,
      }),
      durationMs: 2,
    })

    const out = await runMultiTargetComparisonAgent(candidates, {
      llmFn: badLlm,
      tools: [],
    })
    expect(out.ok).toBe(false)
    expect(out.usedFallback).toBe(true)
    expect(out.comparison.priorityRanking[0].jobId).toBe('job-high')
  })
})

describe('P2-B 报告生成阶段事实核查与按需定向修订', () => {
  const baseScores = computeScores({
    sequenceLength: 254,
    features: [],
    directPdbs: [makePdb({ pdbId: '9PRU', resolution: 1.9, pubmedId: '38111111' })],
    blastHits: [],
    coveragePercent: 76,
    oligomer: null,
    mwAugment: null,
    interaction: null,
  })
  const baseCtx: ReportContext = {
    uniprot: null,
    sequence: 'A'.repeat(254),
    goalHints: [],
    directPdbs: [makePdb({ pdbId: '9PRU', resolution: 1.9, pubmedId: '38111111' })],
    blastHits: [],
    coverage: null,
    coverageText: '76%',
    gapText: '',
    literature: [
      {
        pmid: '38111111',
        title: 'Real paper',
        journal: 'Nature',
        year: '2024',
        authors: ['Smith'],
        doi: '',
        abstractExcerpt: '',
        fromPdb: true,
      },
    ],
    images: [],
    scores: baseScores,
  }

  test('Layer 1 0ms 核查精准识别幻觉 PDB / PMID / 无证据宿主断言，且对真实引用 0 误报', () => {
    const clean = auditChapterFactsDeterministic(
      { key: 'exec', label: '执行摘要', markdown: '**已解析 PDB 9PRU（1.9Å，PMID: 38111111）。**' },
      baseCtx,
    )
    expect(clean).toHaveLength(0)

    const dirty = auditChapterFactsDeterministic(
      {
        key: 'exec',
        label: '执行摘要',
        markdown: '先例 PDB 9ZZZ（PMID: 99887766）显示所有哺乳动物表达体系均成功。',
      },
      baseCtx,
    )
    expect(dirty.map(i => i.kind)).toContain('hallucinated_pdb')
    expect(dirty.map(i => i.kind)).toContain('hallucinated_pmid')
    expect(dirty.map(i => i.kind)).toContain('ungrounded_host')
  })

  test('Layer 2 仅对出错章节触发单次定向修订，干净章节零 LLM 调用', async () => {
    let llmCalls = 0
    const repairLlm: AgentLlmFn = async () => {
      llmCalls += 1
      return {
        ok: true,
        text: JSON.stringify({
          markdown: '**已有直接高分辨晶体先例 PDB 9PRU（1.9Å，PMID: 38111111），本次数据未收录宿主信息。**',
          fixesApplied: ['移除未收录的 PDB 9ZZZ', '修正为白名单真实 PMID 38111111', '移除无依据的宿主断言'],
        }),
        durationMs: 3,
      }
    }

    const parts: ReportPart[] = [
      {
        key: 'clean_ch',
        label: '干净章节',
        markdown: '**已解析 PDB 9PRU（PMID: 38111111）。**',
        llmOk: true,
      },
      {
        key: 'dirty_ch',
        label: '漂移章节',
        markdown: '先例 PDB 9ZZZ（PMID: 99887766）表明所有哺乳动物表达体系均可行。',
        llmOk: true,
      },
    ]

    const { parts: fixed, audit } = await verifyAndRepairReportParts(parts, baseCtx, {
      llmFn: repairLlm,
    })

    expect(llmCalls).toBe(1)
    expect(audit.repairedChapters).toEqual(['dirty_ch'])
    expect(audit.remainingIssues).toHaveLength(0)
    expect(fixed[1].markdown).toContain('9PRU')
    expect(fixed[1].markdown).not.toContain('9ZZZ')
  })
})

describe('P1-A 计数语义 meta 锁死断言', () => {
  test('inspect_homolog_and_domains 返回精确 meta.homologCount 与 meta.featureCount', async () => {
    const tools = createTargetEvidenceTools({
      targetName: 'LGR5',
      uniprotId: 'O75473',
      sequenceLength: 907,
      features: [
        { type: 'Transmembrane', description: 'TM1', begin: 560, end: 580 },
        { type: 'Transmembrane', description: 'TM2', begin: 595, end: 615 },
        { type: 'Domain', description: 'LRR', begin: 50, end: 500 },
      ],
      directPdbs: [],
      blastHits: [makeBlast({ pdbId: '4LI1', identity: 58.8, queryCoverage: 420 })],
      coveragePercent: 0,
      oligomer: null,
      mwAugment: null,
      interaction: null,
    })
    const tool = tools.find(t => t.name === 'inspect_homolog_and_domains')!

    const tmOnly = await tool.execute({ featureType: 'transmembrane' })
    expect(tmOnly.hitCount).toBe(2)
    expect(tmOnly.meta).toEqual({ homologCount: 0, featureCount: 2 })

    const allWithId = await tool.execute({ featureType: 'all', minIdentity: 40 })
    expect(allWithId.hitCount).toBe(4)
    expect(allWithId.meta).toEqual({ homologCount: 1, featureCount: 3 })
  })
})
