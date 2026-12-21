import { describe, expect, it } from 'bun:test'
import {
  analyzeOrderedCoreAndDisorder,
  buildDeterministicConstructPlan,
} from '@/lib/agent/construct-designer-agent'
import type { ReportContext } from '@/lib/eval/report'
import { computeScores } from '@/lib/eval/score'

function makeDisorderedSolubleContext(): ReportContext {
  const features = [
    { type: 'Signal', description: 'Signal peptide', begin: 1, end: 20 },
    { type: 'Region', description: 'Disordered N-terminal tail', begin: 21, end: 75 },
    { type: 'Domain', description: 'Protein kinase', begin: 80, end: 360 },
    { type: 'Region', description: 'Disordered C-terminal flexible region', begin: 390, end: 460 },
  ]
  const scores = computeScores({
    sequenceLength: 460,
    features,
    directPdbs: [],
    blastHits: [],
    coveragePercent: 0,
  })
  return {
    uniprot: {
      uniprotId: 'Q9TEST',
      entryName: 'TEST_HUMAN',
      proteinName: 'Test Disordered Kinase',
      geneNames: ['TESTK'],
      organism: 'Homo sapiens',
      sequenceLength: 460,
      sequence: 'A'.repeat(460),
      features,
      functionText: '',
      subunitText: '',
      subcellularLocations: [],
    } as unknown as ReportContext['uniprot'],
    sequence: 'A'.repeat(460),
    goalHints: [],
    directPdbs: [
      {
        pdbId: '7XYZ',
        method: 'X-RAY DIFFRACTION',
        resolution: 2.1,
        title: 'Kinase domain',
        releaseDate: '2024-01-01',
        chainRanges: 'A=82-358',
        ligands: ['ATP'],
        hostOrganisms: ['Escherichia coli BL21(DE3)'],
        isXray: true,
        isCryoem: false,
        isNmr: false,
      } as unknown as ReportContext['directPdbs'][number],
    ],
    blastHits: [],
    coverage: null,
    coverageText: '60%',
    gapText: '',
    literature: [],
    images: [],
    scores,
    alphafold: {
      available: true,
      modelId: 'AF-Q9TEST-F1',
      globalPlddt: 64.5,
      fracVeryHigh: 0.52,
    },
  }
}

describe('P4-3: AlphaFold pLDDT 与无序区（IDR）构建体边界联动', () => {
  it('正确识别信号肽与 N/C 端无序区，推导有序核心区并生成 1D 轨道元数据', () => {
    const ctx = makeDisorderedSolubleContext()
    const analysis = analyzeOrderedCoreAndDisorder(ctx)

    expect(analysis.afGlobalPlddt).toBe(64.5)
    expect(analysis.afModelId).toBe('AF-Q9TEST-F1')
    expect(analysis.disorderedRegions).toHaveLength(2)
    expect(analysis.recommendedCoreRange).toEqual([76, 389])
    expect(analysis.trimmedAa).toBe(55 + 71)
    expect(analysis.tracks.pdbSpans).toHaveLength(1)
    expect(analysis.tracks.pdbSpans[0].pdbId).toBe('7XYZ')
    expect(analysis.tracks.features.some(f => f.type === 'disordered')).toBe(true)
  })

  it('确定性构建体方案自动新增 Ordered-Core-ΔIDR 并在低 pLDDT 时注入风险告警', () => {
    const ctx = makeDisorderedSolubleContext()
    const plan = buildDeterministicConstructPlan(ctx, 'X-ray')

    const coreConstruct = plan.constructs.find(c => c.name.startsWith('Ordered-Core-ΔIDR'))
    expect(coreConstruct).toBeDefined()
    expect(coreConstruct?.startAa).toBe(76)
    expect(coreConstruct?.endAa).toBe(389)
    expect(coreConstruct?.rationale).toContain('pLDDT=64.5')
    expect(plan.keyRisks.some(r => r.includes('64.5') && r.includes('ΔIDR'))).toBe(true)
    expect(plan.evidenceSourcesUsed.some(s => s.includes('AF-Q9TEST-F1'))).toBe(true)
  })
})
