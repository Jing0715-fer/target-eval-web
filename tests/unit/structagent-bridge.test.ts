import { describe, expect, test } from 'bun:test'
import {
  STRUCTAGENT_PRIOR_PACK_VERSION,
  buildStructAgentPriorPack,
} from '@/lib/projects/structagent-bridge'
import type { ProjectOutcomeContractExport } from '@/lib/projects/outcome-integration'

function makeContract(overrides?: Partial<ProjectOutcomeContractExport['project']>): ProjectOutcomeContractExport {
  return {
    schemaVersion: '1.0',
    exportedAt: '2026-12-24T13:00:00.000Z',
    project: {
      id: 'proj_123',
      code: 'PRJ-2026-009',
      geniusCode: 'SM-009',
      name: 'Human GPCR Complex A',
      stage: 'cryoem_grid',
      methodGoal: 'Cryo-EM SPA',
      targetIds: ['P08908'],
      updatedAt: '2026-12-24T12:00:00.000Z',
      ...(overrides ?? {}),
    },
    constructs: [
      {
        id: 'c1',
        name: 'GPCR-BRIL-v2',
        targetId: 'P08908',
        range: '1-412',
        mutation: 'S120A',
        vector: 'pFastBac',
        tag: 'FLAG-His',
        host: 'Sf9',
        status: 'selected',
        sequence: 'MKTLL',
        sequenceLength: 5,
      },
      {
        id: 'c2',
        name: 'GPCR-WT-dropped',
        targetId: 'P08908',
        range: '1-420',
        mutation: null,
        vector: 'pFastBac',
        tag: 'His',
        host: 'HEK293',
        status: 'dropped',
        sequence: 'MKTAA',
        sequenceLength: 5,
      },
    ],
    priors: {},
  }
}

describe('Phase 23B — StructAgent prior pack converter', () => {
  test('enables membrane micelle guard, filters dropped constructs, and preserves callback metadata', () => {
    const pack = buildStructAgentPriorPack(makeContract(), {
      observedHosts: ['Sf9', 'HEK293F'],
      observedDetergents: ['LMNG/CHS', 'GDN'],
      observedFailureTags: ['preferred_orientation', 'ice_too_thick'],
      historicalOutcomeCount: 4,
    })

    expect(pack.schemaVersion).toBe(STRUCTAGENT_PRIOR_PACK_VERSION)
    expect(pack.project.isMembrane).toBe(true)
    expect(pack.spaPriors.membraneMicelleGuard).toBe(true)
    expect(pack.spaPriors.recommendedBoxPolicy).toBe('membrane_extended')
    expect(pack.spaPriors.expectedScreeningRounds).toBe(3)
    expect(pack.spaPriors.historicalOutcomeCount).toBe(4)
    expect(pack.spaPriors.preferredDetergents).toEqual(['LMNG/CHS', 'GDN'])
    expect(pack.spaPriors.avoidFailureTags).toEqual(['preferred_orientation', 'ice_too_thick'])

    // Dropped construct must be excluded
    expect(pack.activeConstructs).toHaveLength(1)
    expect(pack.activeConstructs[0].name).toBe('GPCR-BRIL-v2')

    expect(pack.callback.ingestEndpoint).toBe('/api/integrations/outcomes/ingest')
    expect(pack.callback.sourceSystem).toBe('struct_agent')

    // Zero client sensitive keys
    const serialized = JSON.stringify(pack)
    expect(serialized).not.toContain('clientOrg')
    expect(serialized).not.toContain('clientContact')
    expect(serialized).not.toContain('sharePasscode')
  })

  test('disables membrane guard for soluble kinase target', () => {
    const pack = buildStructAgentPriorPack(
      makeContract({ name: 'Human Kinase CDK2' }),
      { familyOverride: 'kinase_enzyme' },
    )

    expect(pack.project.isMembrane).toBe(false)
    expect(pack.spaPriors.membraneMicelleGuard).toBe(false)
    expect(pack.spaPriors.recommendedBoxPolicy).toBe('compact_soluble')
    expect(pack.spaPriors.suggestedResolutionTargetA).toBe(2.8)
    expect(pack.spaPriors.expectedScreeningRounds).toBe(2)
  })
})
