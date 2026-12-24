import { describe, expect, it } from 'bun:test'
import {
  buildCenterPlaybookMatrix,
  classifyProteinFamily,
  normalizeDetergentBucket,
  normalizeHostBucket,
  playbookMatrixToCsv,
  type PlaybookSampleInput,
} from '@/lib/projects/center-playbook-matrix'

describe('classifyProteinFamily', () => {
  it('classifies major structural biology target families accurately', () => {
    expect(classifyProteinFamily({ proteinName: 'Beta-2 adrenergic receptor (GPCR)' })).toBe('gpcr')
    expect(classifyProteinFamily({ proteinName: 'Transient receptor potential cation channel TRPV1' })).toBe('ion_channel')
    expect(classifyProteinFamily({ proteinName: 'ATP-binding cassette sub-family B member 1 transporter' })).toBe('transporter')
    expect(classifyProteinFamily({ proteinName: 'Tyrosine-protein kinase JAK2' })).toBe('kinase_enzyme')
    expect(classifyProteinFamily({ proteinName: 'Anti-PD-1 Fab complex' })).toBe('antibody_immune')
    expect(classifyProteinFamily({ proteinName: 'Human RNA polymerase II core complex' })).toBe('nucleic_complex')
    expect(classifyProteinFamily({ proteinName: 'Uncharacterized protein', subcellular: ['Multi-pass membrane protein'] })).toBe('membrane_other')
    expect(classifyProteinFamily({ proteinName: 'Green fluorescent protein' })).toBe('soluble_other')
  })
})

describe('normalizeHostBucket & normalizeDetergentBucket', () => {
  it('normalizes free-text expression hosts', () => {
    expect(normalizeHostBucket('Expi293F / BacMam')).toBe('hek293')
    expect(normalizeHostBucket('Sf9 insect cells')).toBe('sf9')
    expect(normalizeHostBucket('E. coli BL21(DE3)')).toBe('ecoli')
    expect(normalizeHostBucket('Pichia pastoris')).toBe('yeast_cellfree')
    expect(normalizeHostBucket('Leishmania')).toBe('other')
    expect(normalizeHostBucket('  ')).toBeNull()
  })

  it('normalizes detergents and applies soluble fallback for non-membrane families', () => {
    expect(normalizeDetergentBucket('0.002% LMNG / 0.0004% CHS')).toBe('lmng_chs')
    expect(normalizeDetergentBucket('0.006% GDN')).toBe('gdn')
    expect(normalizeDetergentBucket('0.02% DDM + CHS')).toBe('ddm_chs')
    expect(normalizeDetergentBucket('MSP1D1 lipid nanodisc')).toBe('nanodisc')
    expect(normalizeDetergentBucket('PMAL-C8 amphipol')).toBe('amphipol')
    expect(normalizeDetergentBucket(null, { family: 'kinase_enzyme' })).toBe('soluble_free')
    expect(normalizeDetergentBucket(null, { family: 'gpcr' })).toBeNull()
  })
})

describe('buildCenterPlaybookMatrix & playbookMatrixToCsv', () => {
  const samples: PlaybookSampleInput[] = [
    {
      projectId: 'p1',
      projectCode: 'PRJ-2026-001',
      projectName: 'GPCR-A',
      family: 'gpcr',
      stage: 'cryo_screen',
      verdict: 'success',
      host: 'HEK293F',
      detergent: 'LMNG/CHS',
      yieldMgPerL: 2.0,
      resolutionA: 2.6,
      source: 'outcome',
    },
    {
      projectId: 'p2',
      projectCode: 'PRJ-2026-002',
      projectName: 'GPCR-B',
      family: 'gpcr',
      stage: 'data_collect',
      verdict: 'success',
      host: 'Expi293',
      detergent: 'LMNG/CHS',
      yieldMgPerL: 3.0,
      resolutionA: 3.0,
      source: 'milestone',
    },
    {
      projectId: 'p3',
      projectCode: 'PRJ-2026-003',
      projectName: 'GPCR-C',
      family: 'gpcr',
      stage: 'cryo_screen',
      verdict: 'success',
      host: 'HEK293S',
      detergent: 'LMNG/CHS',
      yieldMgPerL: 2.5,
      resolutionA: 2.8,
      source: 'milestone',
    },
    {
      projectId: 'p4',
      projectCode: 'PRJ-2026-004',
      projectName: 'GPCR-D',
      family: 'gpcr',
      stage: 'cryo_screen',
      verdict: 'failed',
      host: 'E. coli BL21',
      detergent: 'DDM',
      failureTags: ['insoluble', 'aggregation'],
      source: 'outcome',
    },
    {
      projectId: 'p5',
      projectCode: 'PRJ-2026-005',
      projectName: 'GPCR-E',
      family: 'gpcr',
      stage: 'expression',
      verdict: 'failed',
      host: 'E. coli',
      detergent: 'DDM',
      failureTags: ['insoluble'],
      source: 'milestone',
    },
    {
      projectId: 'p6',
      projectCode: 'PRJ-2026-006',
      projectName: 'GPCR-F',
      family: 'gpcr',
      stage: 'expression',
      verdict: 'failed',
      host: 'E. coli Rosetta',
      detergent: 'DDM',
      failureTags: ['insoluble'],
      source: 'milestone',
    },
    {
      projectId: 'p7',
      projectCode: 'PRJ-2026-007',
      projectName: 'Kinase-X',
      family: 'kinase_enzyme',
      stage: 'data_collect',
      verdict: 'partial',
      host: 'Sf9',
      detergent: null,
      resolutionA: 3.4,
      source: 'milestone',
    },
  ]

  it('computes winRate, medianResolutionA, lowConfidence, and recommendations accurately', () => {
    const res = buildCenterPlaybookMatrix(samples, {
      mode: 'family_host',
      generatedAt: '2026-12-24T09:00:00.000Z',
    })

    expect(res.coverage.totalSamples).toBe(7)
    expect(res.coverage.totalProjects).toBe(7)

    const gpcrHek = res.cells.find(c => c.rowKey === 'gpcr' && c.colKey === 'hek293')
    expect(gpcrHek).toBeDefined()
    expect(gpcrHek?.winRatePct).toBe(100)
    expect(gpcrHek?.lowConfidence).toBe(false)
    expect(gpcrHek?.medianResolutionA).toBe(2.8)
    expect(gpcrHek?.bestResolutionA).toBe(2.6)
    expect(gpcrHek?.avgYieldMgPerL).toBe(2.5)

    const gpcrEcoli = res.cells.find(c => c.rowKey === 'gpcr' && c.colKey === 'ecoli')
    expect(gpcrEcoli?.winRatePct).toBe(0)
    expect(gpcrEcoli?.topFailures[0]).toEqual({ tag: 'insoluble', count: 3 })

    const kinaseSf9 = res.cells.find(c => c.rowKey === 'kinase_enzyme' && c.colKey === 'sf9')
    expect(kinaseSf9?.lowConfidence).toBe(true)
    expect(kinaseSf9?.winRatePct).toBe(50)

    expect(res.recommendations.some(r => r.kind === 'best_practice' && r.family === 'gpcr' && r.host === 'hek293')).toBe(true)
    expect(res.recommendations.some(r => r.kind === 'caution' && r.family === 'gpcr' && r.host === 'ecoli')).toBe(true)
  })

  it('supports host_detergent drill-down with familyFilter and exports clean CSV', () => {
    const res = buildCenterPlaybookMatrix(samples, {
      mode: 'host_detergent',
      familyFilter: 'gpcr',
      generatedAt: '2026-12-24T09:00:00.000Z',
    })

    expect(res.rows.map(r => r.key)).toEqual(['hek293', 'ecoli'])
    expect(res.cols.map(c => c.key)).toEqual(['lmng_chs', 'ddm_chs'])

    const csv = playbookMatrixToCsv(res)
    expect(csv).toContain('Row,Column,Samples,Projects,WinRatePct')
    expect(csv).toContain('HEK293 / 哺乳动物,LMNG / CHS,3,3,100,no,2.8,2.6,2.5')
  })
})
