import { describe, expect, test } from 'bun:test'
import {
  evaluateShareGovernance,
  selectShareIdsForBatchRevoke,
  type ShareGovernanceInput,
} from '@/lib/projects/share-governance'

const NOW = new Date('2026-12-24T12:00:00.000Z')

describe('Phase 21B — share governance evaluator', () => {
  test('handles empty list cleanly', () => {
    const report = evaluateShareGovernance([], { now: NOW })
    expect(report.summary.totalShares).toBe(0)
    expect(report.summary.highRiskCount).toBe(0)
    expect(report.items).toEqual([])
  })

  test('classifies active, expiring_soon, expired, unprotected, and never_expires accurately', () => {
    const inputs: ShareGovernanceInput[] = [
      {
        id: 'p-safe',
        code: 'PRJ-001',
        geniusCode: 'SM-001',
        name: 'Protected Active Target',
        stage: 'cryoem_grid',
        owner: 'Alice',
        shareToken: 'tok_safe',
        hasPasscode: true,
        shareExpiresAt: '2027-01-20T00:00:00.000Z',
        updatedAt: '2026-12-24T08:00:00.000Z',
      },
      {
        id: 'p-expiring',
        code: 'PRJ-002',
        name: 'Expiring Soon Target',
        stage: 'data_collection',
        owner: 'Bob',
        shareToken: 'tok_expiring',
        hasPasscode: true,
        shareExpiresAt: '2026-12-29T12:00:00.000Z', // 5 days
        updatedAt: '2026-12-24T09:00:00.000Z',
      },
      {
        id: 'p-expired',
        code: 'PRJ-003',
        name: 'Expired Lingering Target',
        stage: 'delivered',
        owner: 'Carol',
        shareToken: 'tok_expired',
        hasPasscode: true,
        shareExpiresAt: '2026-12-20T00:00:00.000Z',
        updatedAt: '2026-12-20T00:00:00.000Z',
      },
      {
        id: 'p-unprotected',
        code: 'PRJ-004',
        name: 'No Passcode Permanent Target',
        stage: 'purification',
        owner: 'Dave',
        shareToken: 'tok_open',
        hasPasscode: false,
        shareExpiresAt: null,
        updatedAt: '2026-12-23T00:00:00.000Z',
      },
      {
        id: 'p-none',
        code: 'PRJ-005',
        name: 'Not Shared',
        stage: 'evaluating',
        shareToken: null,
        hasPasscode: false,
        shareExpiresAt: null,
        updatedAt: '2026-12-24T00:00:00.000Z',
      },
    ]

    const report = evaluateShareGovernance(inputs, { now: NOW })

    expect(report.summary).toEqual({
      totalShares: 4,
      activeCount: 2,
      expiringSoonCount: 1,
      expiredCount: 1,
      unprotectedCount: 1,
      neverExpiresCount: 1,
      highRiskCount: 2,
    })

    // High risk items sorted first (expired before active unprotected)
    expect(report.items.map(i => i.projectId)).toEqual([
      'p-expired',
      'p-unprotected',
      'p-expiring',
      'p-safe',
    ])

    const expired = report.items[0]
    expect(expired.status).toBe('expired')
    expect(expired.riskFlags).toContain('expired_lingering')
    expect(expired.riskLevel).toBe('high')

    const unprotected = report.items[1]
    expect(unprotected.status).toBe('active')
    expect(unprotected.riskFlags).toEqual(['no_passcode', 'never_expires'])
    expect(unprotected.riskLevel).toBe('high')

    const expiring = report.items[2]
    expect(expiring.status).toBe('expiring_soon')
    expect(expiring.daysUntilExpiry).toBe(5)
    expect(expiring.riskLevel).toBe('medium')

    const safe = report.items[3]
    expect(safe.projectCode).toBe('SM-001')
    expect(safe.status).toBe('active')
    expect(safe.riskFlags).toEqual([])
    expect(safe.riskLevel).toBe('low')
    expect(safe.sharePath).toBe('/share/project/tok_safe')

    // Sensitive fields must never appear on governance output
    const serialized = JSON.stringify(report)
    expect(serialized).not.toContain('sharePasscode')
    expect(serialized).not.toContain('clientOrg')
    expect(serialized).not.toContain('clientContact')
  })

  test('selectShareIdsForBatchRevoke isolates expired vs active unprotected targets', () => {
    const report = evaluateShareGovernance(
      [
        {
          id: 'p-exp',
          code: 'P1',
          name: 'Expired Open',
          stage: 'delivered',
          shareToken: 't1',
          hasPasscode: false,
          shareExpiresAt: '2026-12-01T00:00:00.000Z',
          updatedAt: '2026-12-01T00:00:00.000Z',
        },
        {
          id: 'p-open',
          code: 'P2',
          name: 'Active Open',
          stage: 'expression',
          shareToken: 't2',
          hasPasscode: false,
          shareExpiresAt: null,
          updatedAt: '2026-12-24T00:00:00.000Z',
        },
        {
          id: 'p-ok',
          code: 'P3',
          name: 'Active Protected',
          stage: 'expression',
          shareToken: 't3',
          hasPasscode: true,
          shareExpiresAt: '2027-02-01T00:00:00.000Z',
          updatedAt: '2026-12-24T00:00:00.000Z',
        },
      ],
      { now: NOW },
    )

    expect(selectShareIdsForBatchRevoke(report.items, 'cleanup_expired')).toEqual(['p-exp'])
    expect(selectShareIdsForBatchRevoke(report.items, 'revoke_all_unprotected')).toEqual(['p-open'])
  })
})
