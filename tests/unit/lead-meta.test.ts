import { describe, expect, test } from 'bun:test'
import { PROJECT_STAGES, STAGE_MAP } from '@/lib/projects/constants'
import { LEAD_SOURCES, normalizeLeadMeta } from '@/lib/projects/lead-meta'

describe('Lead lifecycle stage & metadata normalization', () => {
  test('PROJECT_STAGES begins with lead stage and maps cleanly', () => {
    expect(PROJECT_STAGES[0]?.key).toBe('lead')
    expect(STAGE_MAP.lead?.label).toBe('意向线索')
    expect(STAGE_MAP.lead?.progress).toBe(5)
    expect(LEAD_SOURCES.length).toBeGreaterThan(3)
  })

  test('normalizeLeadMeta trims values, clamps winProbability 0-100, and returns null when empty', () => {
    expect(normalizeLeadMeta({})).toBeNull()
    expect(normalizeLeadMeta({ bdOwner: '   ', estimatedBudget: '' })).toBeNull()

    const meta = normalizeLeadMeta({
      bdOwner: ' 林致远 ',
      leadSource: '客户主动咨询',
      estimatedBudget: '¥450,000',
      winProbability: 120,
      nextFollowUpAt: '2026-12-25',
      leadNotes: '重点关注膜蛋白 Cryo-EM',
    })
    expect(meta).toEqual({
      bdOwner: '林致远',
      leadSource: '客户主动咨询',
      estimatedBudget: '¥450,000',
      winProbability: 100,
      nextFollowUpAt: '2026-12-25',
      leadNotes: '重点关注膜蛋白 Cryo-EM',
    })
  })
})
