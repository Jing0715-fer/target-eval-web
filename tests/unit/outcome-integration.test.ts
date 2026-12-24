import { describe, expect, it } from 'bun:test'
import {
  buildProjectOutcomeContractExport,
  extractTargetOutcomeFromIngest,
  parseIngestOutcomeRequest,
  verifyIntegrationBearerToken,
} from '@/lib/projects/outcome-integration'
import { buildTargetPriorSummary } from '@/lib/projects/target-outcome-contract'

describe('verifyIntegrationBearerToken (fail-closed)', () => {
  it('returns 503 when expected token is unset or blank', () => {
    const res1 = verifyIntegrationBearerToken('Bearer secret-123', undefined)
    expect(res1.ok).toBe(false)
    if (!res1.ok) expect(res1.status).toBe(503)

    const res2 = verifyIntegrationBearerToken('Bearer secret-123', '   ')
    expect(res2.ok).toBe(false)
    if (!res2.ok) expect(res2.status).toBe(503)
  })

  it('returns 401 when Authorization header is missing, malformed, or mismatched', () => {
    const missing = verifyIntegrationBearerToken(null, 'top-secret-token')
    expect(missing.ok).toBe(false)
    if (!missing.ok) expect(missing.status).toBe(401)

    const wrongScheme = verifyIntegrationBearerToken('Basic dXNlcjpwYXNz', 'top-secret-token')
    expect(wrongScheme.ok).toBe(false)
    if (!wrongScheme.ok) expect(wrongScheme.status).toBe(401)

    const wrongToken = verifyIntegrationBearerToken('Bearer wrong-token', 'top-secret-token')
    expect(wrongToken.ok).toBe(false)
    if (!wrongToken.ok) expect(wrongToken.status).toBe(401)
  })

  it('returns ok=true for valid Bearer token (case-insensitive scheme)', () => {
    expect(verifyIntegrationBearerToken('Bearer top-secret-token', 'top-secret-token')).toEqual({ ok: true })
    expect(verifyIntegrationBearerToken('bearer top-secret-token', 'top-secret-token')).toEqual({ ok: true })
  })
})

describe('parseIngestOutcomeRequest', () => {
  it('rejects requests missing externalRunId or missing both projectId and projectCode', () => {
    const noRunId = parseIngestOutcomeRequest({
      projectCode: 'PRJ-2026-001',
      stage: 'cryoem_grid',
      verdict: 'succeeded',
    })
    expect(noRunId.ok).toBe(false)

    const noProject = parseIngestOutcomeRequest({
      externalRunId: 'sa-run-001',
      stage: 'cryoem_grid',
      verdict: 'succeeded',
    })
    expect(noProject.ok).toBe(false)
  })

  it('accepts valid StructAgent payload with projectCode and extracts pure TargetOutcomeV1', () => {
    const parsed = parseIngestOutcomeRequest({
      projectCode: 'G-2026-088',
      externalRunId: 'struct_agent:J42:refine',
      sourceSystem: 'struct_agent',
      targetId: 'p12345',
      constructName: 'WT-DeltaN20',
      stage: 'data_collection',
      verdict: 'succeeded',
      finalResolutionA: 2.65,
      particleCount: 185000,
    })

    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return

    expect(parsed.data.schemaVersion).toBe('1.0')
    expect(parsed.data.sourceSystem).toBe('struct_agent')
    expect(parsed.data.targetId).toBe('P12345')

    const outcome = extractTargetOutcomeFromIngest(parsed.data)
    expect('projectCode' in outcome).toBe(false)
    expect('sourceSystem' in outcome).toBe(false)
    expect(outcome.finalResolutionA).toBe(2.65)
  })
})

describe('buildProjectOutcomeContractExport', () => {
  it('normalizes construct sequences, includes priors, and excludes sensitive client fields', () => {
    const detailWithSensitiveExtras = {
      id: 'prj_001',
      code: 'PRJ-2026-001',
      geniusCode: 'G-2026-088',
      name: 'TRPV1 Complex Cryo-EM',
      stage: 'cryoem_grid',
      methodGoal: 'Cryo-EM',
      targetIds: [' q8ner1 ', 'Q8NER1'],
      updatedAt: '2026-12-24T08:00:00.000Z',
      clientOrg: 'CONFIDENTIAL_PHARMA_INC',
      clientContact: 'alice-secret-contact',
      sharePasscode: '999999',
      constructs: [
        {
          id: 'cst_1',
          name: 'hTRPV1-FL',
          targetId: 'q8ner1',
          range: '1-839',
          mutation: 'WT',
          vector: 'pEG BacMam',
          tag: 'C-TwinStrep',
          host: 'HEK293F',
          status: 'preferred',
          sequence: ' mkkw \n sst \t gaa ',
        },
      ],
    }

    const priors = {
      Q8NER1: buildTargetPriorSummary(null),
    }

    const exported = buildProjectOutcomeContractExport(
      detailWithSensitiveExtras,
      priors,
      '2026-12-24T08:05:00.000Z',
    )

    expect(exported.schemaVersion).toBe('1.0')
    expect(exported.project.targetIds).toEqual(['Q8NER1'])
    expect(exported.constructs[0]?.sequence).toBe('MKKWSSTGAA')
    expect(exported.constructs[0]?.sequenceLength).toBe(10)
    expect(exported.constructs[0]?.targetId).toBe('Q8NER1')
    expect(exported.priors.Q8NER1?.hasExperience).toBe(false)

    const serialized = JSON.stringify(exported)
    expect(serialized).not.toContain('CONFIDENTIAL_PHARMA_INC')
    expect(serialized).not.toContain('alice-secret-contact')
    expect(serialized).not.toContain('999999')
  })
})
