#!/usr/bin/env bun
/**
 * P2-C：Agent 评估基准自动跑分脚本（离线确定性回归 + 可选真实模型冒烟 + 趋势记录）。
 *
 * 用法：
 *   bun run eval:bench                              # 离线快速跑分（零 API Key，全确定性）
 *   bun run eval:bench -- --record                  # 离线跑分并追加趋势记录到 db/bench-history.jsonl
 *   bun run eval:bench -- --live --record \
 *     --base-url=https://maas-api.antdigital.com/v1 \
 *     --api-key=sk-... --model=deepseek-v4.1-flash-1214
 *
 * 也支持环境变量：BENCH_BASE_URL / BENCH_API_KEY / BENCH_MODEL / BENCH_PROVIDER_KEY。
 */
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { computeScores } from '@/lib/eval/score'
import type { ScoreReviewInput } from '@/lib/eval/score-llm'
import type { BlastHit, PdbEntry, UniprotFeature } from '@/lib/eval/types'
import { runWithLlmOverride } from '@/lib/eval/llm-provider'
import { runAgenticScoreReview } from '@/lib/agent/eval-orchestrator'
import { createTargetEvidenceTools } from '@/lib/agent/tools/eval-tools'
import { auditChapterFactsDeterministic } from '@/lib/agent/report-verifier'
import { buildDeterministicComparison, runMultiTargetComparisonAgent, type MultiTargetCandidate } from '@/lib/agent/multi-target-agent'
import { analyzeOrderedCoreAndDisorder, buildDeterministicConstructPlan } from '@/lib/agent/construct-designer-agent'
import { synthesizeRetrospectiveSkills } from '@/lib/agent/skills/retrospective-skills'
import { extractExternalCitationsFromText, parsePlannerCalls } from '@/lib/kb/agent'
import { computeConstructBiophysics, formatConstructHandoverCsv } from '@/lib/eval/construct-biophysics'
import { buildDeterministicRescuePlan, runProjectTroubleshootAgent } from '@/lib/agent/troubleshoot-agent'
import type { ReportContext } from '@/lib/eval/report'

interface BenchCaseResult {
  id: string
  category: 'score-agent' | 'report-verifier' | 'multi-target' | 'tools' | 'construct-designer' | 'skills' | 'kb-copilot' | 'biophysics' | 'troubleshoot'
  passed: boolean
  durationMs: number
  criticPassed?: boolean
  detail: string
}

function argVal(prefix: string): string | undefined {
  const hit = process.argv.find(a => a.startsWith(prefix))
  return hit ? hit.slice(prefix.length) : undefined
}

const isLive = process.argv.includes('--live')
const shouldRecord = process.argv.includes('--record')

const baseUrl = argVal('--base-url=') ?? process.env.BENCH_BASE_URL
const apiKey = argVal('--api-key=') ?? process.env.BENCH_API_KEY
const model = argVal('--model=') ?? process.env.BENCH_MODEL
const providerKey = argVal('--provider=') ?? process.env.BENCH_PROVIDER_KEY ?? 'custom'

function makePdb(partial: Partial<PdbEntry> & { pdbId: string }): PdbEntry {
  return {
    method: 'X-RAY DIFFRACTION',
    resolution: 2.1,
    title: 'Crystal structure of target',
    releaseDate: '2024-01-01',
    ligands: [],
    journal: 'Nature',
    doi: '',
    pubmedId: '38123456',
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
    identity: 55.2,
    evalue: 1e-45,
    queryCoverage: 310,
    queryFrom: 12,
    queryTo: 321,
    method: 'X-RAY DIFFRACTION',
    resolution: 2.4,
    evalueRaw: '1e-45',
    ...partial,
  }
}

async function runBenchmark() {
  const startedAt = new Date().toISOString()
  const results: BenchCaseResult[] = []

  // Case 1: 结构生物学钻取工具（覆盖残基数 + 缺失宿主显式标注 + 纯特征计数）
  {
    const t0 = Date.now()
    const input: ScoreReviewInput = {
      targetName: 'BenchLGR5',
      uniprotId: 'O75473',
      sequenceLength: 907,
      features: [
        { type: 'Transmembrane', description: 'TM1', begin: 560, end: 580 },
        { type: 'Transmembrane', description: 'TM2', begin: 595, end: 615 },
      ] as UniprotFeature[],
      directPdbs: [makePdb({ pdbId: '4UFR', resolution: 2.2, ligands: ['NAG'] })],
      blastHits: [makeBlast({ pdbId: '4LI1', identity: 58.8, queryCoverage: 420 })],
      coveragePercent: 50,
      oligomer: null,
      mwAugment: null,
      interaction: null,
    }
    const tools = createTargetEvidenceTools(input)
    const pdbOut = await tools[0].execute({ method: 'xray' })
    const homOut = await tools[1].execute({ minIdentity: 30 })
    const tmOut = await tools[1].execute({ featureType: 'transmembrane' })
    const ok =
      pdbOut.text.includes('宿主: 未收录') &&
      homOut.text.includes('覆盖 420 aa（约占全长 46%）') &&
      !homOut.text.includes('420%') &&
      tmOut.hitCount === 2 &&
      (tmOut.meta?.featureCount as number | undefined) === 2 &&
      (tmOut.meta?.homologCount as number | undefined) === 0
    results.push({
      id: 'tools_grounding_guards',
      category: 'tools',
      passed: ok,
      durationMs: Date.now() - t0,
      detail: ok ? '覆盖单位/缺失宿主/纯特征计数全部达标' : '工具输出校验未通过',
    })
  }

  // Case 2: 报告事实核查器（拦截幻觉 PDB/PMID/宿主断言，放行白名单真实引用）
  {
    const t0 = Date.now()
    const scores = computeScores({
      sequenceLength: 254,
      features: [],
      directPdbs: [makePdb({ pdbId: '9PRU', resolution: 1.9, pubmedId: '38123456' })],
      blastHits: [],
      coveragePercent: 75,
      oligomer: null,
      mwAugment: null,
      interaction: null,
    })
    const ctx: ReportContext = {
      uniprot: null,
      sequence: 'M'.repeat(254),
      goalHints: [],
      directPdbs: [makePdb({ pdbId: '9PRU', resolution: 1.9, pubmedId: '38123456' })],
      blastHits: [],
      coverage: null,
      coverageText: '75%',
      gapText: '',
      literature: [
        {
          pmid: '38123456',
          title: 'Real structure paper',
          journal: 'Nature',
          year: '2024',
          authors: ['A et al.'],
          doi: '',
          abstractExcerpt: '',
          fromPdb: true,
        },
      ],
      images: [],
      scores,
    }
    const cleanIssues = auditChapterFactsDeterministic(
      { key: 'exec', label: '执行摘要', markdown: '**已解析 PDB 9PRU（1.9Å，PMID: 38123456）。**' },
      ctx,
    )
    const badIssues = auditChapterFactsDeterministic(
      {
        key: 'exec',
        label: '执行摘要',
        markdown: '参考 PDB 9ZZZ 与 PMID: 99999999，所有哺乳动物表达体系均表现良好。',
      },
      ctx,
    )
    const ok =
      cleanIssues.length === 0 &&
      badIssues.some(i => i.kind === 'hallucinated_pdb') &&
      badIssues.some(i => i.kind === 'hallucinated_pmid') &&
      badIssues.some(i => i.kind === 'ungrounded_host')
    results.push({
      id: 'report_fact_auditor',
      category: 'report-verifier',
      passed: ok,
      durationMs: Date.now() - t0,
      detail: ok ? `精准拦截 ${badIssues.length} 项幻觉，真实引用 0 误报` : '事实核查断言失败',
    })
  }

  // Case 3: 多靶点横向对比确定性矩阵
  {
    const t0 = Date.now()
    const candidates: MultiTargetCandidate[] = [
      {
        jobId: 'job-a',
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
        bestIdentity: 98,
      },
      {
        jobId: 'job-b',
        label: 'NovelGPCR (P99901)',
        uniprotId: 'P99901',
        proteinName: 'GPCR-X',
        sequenceLength: 410,
        overallScore: 5,
        xrayScore: 2,
        cryoemScore: 5,
        nmrScore: 1,
        directPdbCount: 0,
        bestResolution: null,
        coveragePercent: 0,
        blastHitCount: 6,
        bestIdentity: 38,
      },
    ]
    const comp = buildDeterministicComparison(candidates)
    const ok =
      comp.priorityRanking.length === 2 &&
      comp.priorityRanking[0].jobId === 'job-a' &&
      comp.priorityRanking[0].tier === 'P0' &&
      comp.riskMatrix.some(r => r.affectedTargets.includes('NovelGPCR (P99901)'))
    results.push({
      id: 'multi_target_deterministic',
      category: 'multi-target',
      passed: ok,
      durationMs: Date.now() - t0,
      detail: ok ? `Top1=${comp.priorityRanking[0].label}(${comp.priorityRanking[0].tier})，风险维度=${comp.riskMatrix.length}` : '确定性排序校验失败',
    })
  }

  // Case 4 (P3-2 / P4-3): 构建体设计 + AlphaFold pLDDT 与无序区（IDR）截短边界护栏
  {
    const t0 = Date.now()
    const features: UniprotFeature[] = [
      { type: 'Signal', description: 'Signal peptide', begin: 1, end: 20 },
      { type: 'Region', description: 'Disordered N-terminal region', begin: 21, end: 70 },
      { type: 'Domain', description: 'Catalytic core', begin: 75, end: 350 },
      { type: 'Region', description: 'Disordered C-terminal tail', begin: 380, end: 440 },
    ]
    const scores = computeScores({
      sequenceLength: 440,
      features,
      directPdbs: [],
      blastHits: [],
      coveragePercent: 0,
    })
    const ctx: ReportContext = {
      uniprot: {
        uniprotId: 'Q9BNCH',
        entryName: 'BNCH_HUMAN',
        proteinName: 'BenchKinase',
        geneNames: ['BNCHK'],
        organism: 'Homo sapiens',
        sequenceLength: 440,
        sequence: 'A'.repeat(440),
        features,
        functionText: '',
        subunitText: '',
        subcellularLocations: [],
      } as unknown as ReportContext['uniprot'],
      sequence: 'A'.repeat(440),
      goalHints: [],
      directPdbs: [],
      blastHits: [],
      coverage: null,
      coverageText: '0%',
      gapText: '',
      literature: [],
      images: [],
      scores,
      alphafold: { available: true, modelId: 'AF-Q9BNCH-F1', globalPlddt: 63.2, fracVeryHigh: 0.48 },
    }
    const core = analyzeOrderedCoreAndDisorder(ctx)
    const plan = buildDeterministicConstructPlan(ctx, 'X-ray')
    const allInBounds = plan.constructs.every(c => c.startAa >= 1 && c.endAa <= 440 && c.startAa < c.endAa)
    const hasCore = plan.constructs.some(c => c.name.startsWith('Ordered-Core-ΔIDR') && c.startAa === 71 && c.endAa === 379)
    const ok = core.recommendedCoreRange?.[0] === 71 && allInBounds && hasCore && plan.keyRisks.some(r => r.includes('63.2'))
    results.push({
      id: 'construct_plddt_and_bounds',
      category: 'construct-designer',
      passed: ok,
      durationMs: Date.now() - t0,
      detail: ok ? `Ordered-Core-ΔIDR (71-379) 生成且 ${plan.constructs.length} 个构建体全在 440 aa 内` : '构建体 pLDDT/边界护栏未达标',
    })
  }

  // Case 5 (P3-4 / P4-4): 动态复盘技能沉淀与人机审核治理（置顶 / 屏蔽 / 修订文案）
  {
    const t0 = Date.now()
    const input: ScoreReviewInput = {
      targetName: 'BenchGPCR',
      uniprotId: 'O75473',
      sequenceLength: 907,
      features: [{ type: 'Transmembrane', description: 'TM1', begin: 540, end: 562 }] as UniprotFeature[],
      directPdbs: [],
      blastHits: [],
      coveragePercent: 0,
    }
    const skills = synthesizeRetrospectiveSkills(
      [
        {
          projectCode: 'PRJ-BAD',
          projectName: '脏数据复盘',
          targetIds: ['O75473'],
          stage: 'purification',
          status: 'failed',
          title: '误操作',
          lessonsLearned: '不应注入的脏记录',
          disabled: true,
        },
        {
          projectCode: 'PRJ-GOLD',
          projectName: 'GPCR 金标准',
          targetIds: ['O75473'],
          stage: 'purification',
          status: 'succeeded',
          title: 'LMNG 突破',
          lessonsLearned: '原始文案',
          editedLesson: '人工修订：优先使用 LMNG/CHS 并在 SEC 换液 GDN',
          pinned: true,
        },
      ],
      input,
    )
    const text = skills[0]?.instructions ?? ''
    const ok = skills.length === 1 && text.includes('[项目:PRJ-GOLD') && text.includes('人工修订：优先使用 LMNG/CHS') && !text.includes('PRJ-BAD')
    results.push({
      id: 'retro_skill_governance',
      category: 'skills',
      passed: ok,
      durationMs: Date.now() - t0,
      detail: ok ? '置顶金标准、修订文案覆盖与屏蔽隔离全部生效' : '动态技能审核治理校验失败',
    })
  }

  // Case 6 (P4-2): KB Copilot 外部补采工具规划与 PDB/PMC/PMID 锚点抽取
  {
    const t0 = Date.now()
    const calls = parsePlannerCalls(
      JSON.stringify([
        { tool: 'fetch_pdb_experimental_meta', args: { pdbIds: ['4UFR'] } },
        { tool: 'search_lab_retrospectives', args: { targetId: 'O75473' } },
      ]),
    )
    const cites = extractExternalCitationsFromText('PDB:4UFR 对应论文 PMC10123456 (PMID:38123456)，2024 年发表')
    const ok =
      calls.length === 2 &&
      cites.some(c => c.anchor === '[PDB:4UFR]') &&
      cites.some(c => c.anchor === '[PMC:PMC10123456]') &&
      cites.some(c => c.anchor === '[PMID:38123456]') &&
      !cites.some(c => c.anchor === '[PDB:2024]')
    results.push({
      id: 'kb_copilot_tools_and_citations',
      category: 'kb-copilot',
      passed: ok,
      durationMs: Date.now() - t0,
      detail: ok ? `Copilot 识别 ${calls.length} 项新工具，抽取 ${cites.length} 个外链锚点（0 年份误报）` : 'KB Copilot 校验失败',
    })
  }

  // Case 7 (P5-1): 构建体理化参数、TM 切割/糖基化预警与 CSV 交接表导出
  {
    const t0 = Date.now()
    const seq = 'ANASPNPTANGTCCCCIIIIIIIIIIIIIIIIIIII'
    const bio = computeConstructBiophysics(
      seq,
      1,
      25,
      [{ type: 'tm', label: 'TM1', begin: 15, end: 34 }],
      'E. coli BL21(DE3)',
    )
    const csv = formatConstructHandoverCsv(
      'BenchTM',
      [
        {
          name: 'TM-Cut-Test',
          startAa: 1,
          endAa: 25,
          targetMethod: 'Cryo-EM',
          host: 'E. coli BL21(DE3)',
          vector: 'pET28a',
          tag: 'N-His6',
          rationale: '基准校验构建体',
        },
      ],
      [bio],
    )
    const ok =
      Boolean(bio) &&
      bio!.nGlycoSites.length === 2 &&
      bio!.boundaryWarnings.some(w => w.includes('跨膜段')) &&
      bio!.boundaryWarnings.some(w => w.includes('N-糖基化')) &&
      csv.startsWith('\uFEFF')
    results.push({
      id: 'construct_biophysics_and_handover',
      category: 'biophysics',
      passed: ok,
      durationMs: Date.now() - t0,
      detail: ok
        ? `MW=${bio!.mwKda.toFixed(2)}kDa, pI=${bio!.theoreticalPi.toFixed(2)}, 命中 ${bio!.boundaryWarnings.length} 项边界/宿主预警`
        : '构建体理化参数与预警校验失败',
    })
  }

  // Case 8 (P5-2): 项目湿实验二轮救场基线 + 残基越界幻觉硬护栏
  {
    const t0 = Date.now()
    const basePlan = buildDeterministicRescuePlan({
      projectCode: 'PRJ-BENCH',
      projectName: 'BenchGPCR',
      targetIds: ['P00533'],
      symptom: 'preferred_orientation',
      constructs: [{ name: 'FL', range: '1-300', host: 'HEK293F', status: 'failed' }],
    })
    const guardRes = await runProjectTroubleshootAgent(
      {
        projectCode: 'PRJ-BENCH',
        projectName: 'BenchGPCR',
        targetIds: ['P00533'],
        symptom: 'aggregation',
        constructs: [{ name: 'FL', range: '1-300', host: 'HEK293F', status: 'failed' }],
        reportCtx: { sequence: 'A'.repeat(300), uniprot: null, directPdbs: [], blastHits: [] } as unknown as ReportContext,
      },
      {
        tools: [],
        llmFn: async () => ({
          ok: true,
          text: JSON.stringify({
            diagnosisSummary: '测试二轮救场残基越界护栏是否有效拦截',
            likelyRootCauses: [{ cause: '柔性尾聚集', evidence: 'SEC 空体积峰', confidence: 'high' }],
            immediateProtocolFixes: ['补加 TCEP 与甘油稳定构象'],
            rescueConstructs: [
              {
                name: 'Bad-OutOfBounds',
                range: '1-999',
                vector: 'pEG BacMam',
                tag: 'C-TwinStrep',
                host: 'HEK293F',
                changeFromPrior: '测试越界截短',
                rationale: '测试残基边界硬护栏拦截越界输出',
              },
            ],
            referencedLessons: [],
          }),
          durationMs: 0,
        }),
      },
    )
    const ok =
      basePlan.immediateProtocolFixes.some(f => /FFC-8|CHAPSO|石墨烯|倾转/i.test(f)) &&
      guardRes.usedFallback === true &&
      Boolean(guardRes.error?.includes('超出序列全长'))
    results.push({
      id: 'project_troubleshoot_guardrails',
      category: 'troubleshoot',
      passed: ok,
      durationMs: Date.now() - t0,
      detail: ok ? '取向优势救场基线达标，越界区间 1-999 精准拦截降级' : '二轮救场护栏校验失败',
    })
  }

  // Case 9 (Live 可选): 真实模型冒烟（Score Agent + Multi-Target Agent）
  if (isLive) {
    if (!baseUrl || !apiKey || !model) {
      console.error('错误：--live 模式需要提供 --base-url / --api-key / --model（或对应 BENCH_* 环境变量）')
      process.exit(1)
    }
    const llmOverride = { providerKey, baseUrl, apiKey, model }
    const liveInput: ScoreReviewInput = {
      targetName: 'BenchCD16a',
      uniprotId: 'P08637',
      sequenceLength: 254,
      features: [{ type: 'Transmembrane', description: 'TM1', begin: 209, end: 229 }],
      directPdbs: [
        makePdb({ pdbId: '9PRU', resolution: 1.9, ligands: ['NAG'], title: 'FCGR3A crystal structure' }),
        makePdb({ pdbId: '7SEG', resolution: 2.16, ligands: ['NAG'], title: 'FCGR3A complex' }),
      ],
      blastHits: [makeBlast({ pdbId: '9X35', identity: 96, queryCoverage: 166 })],
      coveragePercent: 76.8,
      oligomer: null,
      mwAugment: null,
      interaction: null,
    }
    const ruleScores = computeScores(liveInput)
    const t0 = Date.now()
    const out = await runWithLlmOverride(llmOverride, () =>
      runAgenticScoreReview(liveInput, ruleScores, {
        enableCritic: true,
        signal: AbortSignal.timeout(60_000),
      }),
    )
    const deltasOk =
      out.ok &&
      out.proposal != null &&
      Math.abs(out.proposal.xray) <= 2 &&
      Math.abs(out.proposal.cryoem) <= 2 &&
      Math.abs(out.proposal.nmr) <= 2
    results.push({
      id: 'live_score_agent_cd16a',
      category: 'score-agent',
      passed: Boolean(deltasOk),
      durationMs: Date.now() - t0,
      criticPassed: out.criticPassed,
      detail: deltasOk
        ? `delta=${out.proposal!.xray}/${out.proposal!.cryoem}/${out.proposal!.nmr}，criticPassed=${out.criticPassed}，耗时=${((Date.now() - t0) / 1000).toFixed(1)}s`
        : `失败：${out.error ?? '提案越界'}`,
    })

    const t1 = Date.now()
    const cmpOut = await runWithLlmOverride(llmOverride, () =>
      runMultiTargetComparisonAgent(
        [
          {
            jobId: 'live-1',
            label: 'CD16a',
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
            jobId: 'live-2',
            label: 'NovelGPCR',
            proteinName: 'GPCR-X',
            sequenceLength: 410,
            overallScore: 5,
            xrayScore: 2,
            cryoemScore: 5,
            nmrScore: 1,
            directPdbCount: 0,
            bestResolution: null,
            coveragePercent: 0,
            blastHitCount: 4,
            bestIdentity: 35,
          },
        ],
        { signal: AbortSignal.timeout(45_000), maxSteps: 2 },
      ),
    )
    results.push({
      id: 'live_multi_target_agent',
      category: 'multi-target',
      passed: cmpOut.ok && !cmpOut.usedFallback,
      durationMs: Date.now() - t1,
      detail: cmpOut.ok
        ? `Top1=${cmpOut.comparison.priorityRanking[0]?.label}，风险数=${cmpOut.comparison.riskMatrix.length}，耗时=${(cmpOut.durationMs / 1000).toFixed(1)}s`
        : `降级：${cmpOut.error}`,
    })
  }

  const passedCount = results.filter(r => r.passed).length
  const totalMs = results.reduce((s, r) => s + r.durationMs, 0)
  const summary = {
    timestamp: startedAt,
    mode: isLive ? 'live' : 'offline',
    model: isLive ? model : 'deterministic',
    passed: passedCount,
    total: results.length,
    passRate: Number((passedCount / Math.max(1, results.length)).toFixed(3)),
    totalDurationMs: totalMs,
    results,
  }

  console.log('\n=== Target-Eval Agent Benchmark Scorecard ===')
  console.log(`模式: ${summary.mode} | 模型: ${summary.model} | 通过: ${passedCount}/${results.length} (${(summary.passRate * 100).toFixed(0)}%) | 总耗时: ${totalMs}ms`)
  for (const r of results) {
    console.log(`  [${r.passed ? 'PASS' : 'FAIL'}] ${r.id} (${r.durationMs}ms) — ${r.detail}`)
  }

  if (shouldRecord) {
    const outPath = path.join(process.cwd(), 'db', 'bench-history.jsonl')
    await fs.mkdir(path.dirname(outPath), { recursive: true })
    await fs.appendFile(outPath, `${JSON.stringify(summary)}\n`, 'utf-8')
    console.log(`\n趋势记录已追加至: ${outPath}`)
  }

  if (passedCount < results.length) {
    process.exit(1)
  }
}

runBenchmark().catch(err => {
  console.error('Benchmark 执行异常:', err)
  process.exit(1)
})
