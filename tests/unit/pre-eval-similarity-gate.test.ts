import { describe, expect, it } from 'bun:test'
import {
  evaluatePreEvalSimilarityGate,
  type GateKbTargetRecord,
  type GateProjectRefRecord,
} from '@/lib/eval/pre-eval-similarity-gate'
import type { TargetPriorSummary } from '@/lib/projects/target-outcome-contract'

function makePrior(overrides: Partial<TargetPriorSummary> = {}): TargetPriorSummary {
  return {
    hasPrior: true,
    sampleCount: 3,
    badgeLabel: '本中心 3 次实测',
    recommendedHost: 'HEK293F',
    preferredDetergents: ['LMNG/CHS'],
    avoidDetergents: [],
    avgResolutionA: 2.8,
    recentCalibrationNotes: [],
    ...overrides,
  }
}

describe('evaluatePreEvalSimilarityGate', () => {
  const kbTargets: GateKbTargetRecord[] = [
    {
      targetId: 'P07550',
      proteinName: 'Beta-2 adrenergic receptor (GPCR)',
      geneNames: ['ADRB2'],
      subcellular: ['Cell membrane; Multi-pass membrane protein'],
      prior: makePrior({
        recommendedHost: 'HEK293F',
        preferredDetergents: ['LMNG/CHS', 'GDN'],
        avoidDetergents: ['DDM'],
        avgResolutionA: 2.75,
      }),
    },
    {
      targetId: 'Q8NER1',
      proteinName: 'Transient receptor potential cation channel TRPV1',
      geneNames: ['TRPV1'],
      subcellular: ['Cell membrane'],
      prior: makePrior({
        recommendedHost: 'HEK293S',
        preferredDetergents: ['Nanodisc'],
        avoidDetergents: [],
        avgResolutionA: 3.0,
      }),
    },
  ]

  const projectRefs: GateProjectRefRecord[] = [
    {
      projectId: 'prj_gpcr_1',
      projectCode: 'PRJ-2026-011',
      projectName: 'ADRB2-Gs Complex',
      stage: 'cryoem_grid',
      targetIds: ['P07550'],
      verdict: 'partial',
      resolutionA: 2.75,
      failureTags: ['preferred_orientation'],
    },
  ]

  it('flags high risk on exact UniProt match with avoidDetergents & failure pitfalls', () => {
    const res = evaluatePreEvalSimilarityGate({ targetIds: ['p07550'] }, kbTargets, projectRefs)

    expect(res.highestRisk).toBe('high')
    expect(res.hasWarnings).toBe(true)
    expect(res.matches).toHaveLength(1)
    expect(res.matches[0]?.matchType).toBe('exact_uniprot')
    expect(res.matches[0]?.topFailures).toContain('preferred_orientation')
    expect(res.suggestedConstraintText).toContain('HEK293F')
    expect(res.suggestedConstraintText).toContain('LMNG/CHS')
    expect(res.suggestedConstraintText).toContain('规避 DDM')
    expect(res.suggestedConstraintText).toContain('优势取向')
  })

  it('matches same-family historical GPCR target from FASTA header or protein description', () => {
    const res = evaluatePreEvalSimilarityGate(
      { queryText: 'Cannabinoid receptor 1 GPCR human' },
      kbTargets,
      projectRefs,
    )

    expect(res.inferredFamily).toBe('gpcr')
    expect(res.matches[0]?.targetId).toBe('P07550')
    expect(res.matches[0]?.matchType).toBe('same_family')
  })

  it('returns clean none result when no historical match exists', () => {
    const res = evaluatePreEvalSimilarityGate({ targetIds: ['P99999'] }, kbTargets, projectRefs)
    expect(res.highestRisk).toBe('none')
    expect(res.hasWarnings).toBe(false)
    expect(res.matches).toHaveLength(0)
    expect(res.suggestedConstraintText).toBeNull()
  })
})
