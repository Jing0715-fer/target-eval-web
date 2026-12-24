import { describe, expect, test } from 'bun:test'
import {
  computeProposalBudget,
  proposalBudgetToMarkdown,
  redactProposalForClient,
} from '@/lib/projects/proposal-budget'

describe('Phase 22A — commercial proposal quote & beamtime budget engine', () => {
  test('differentiates soluble high-score target vs membrane low-score target', () => {
    const soluble = computeProposalBudget({
      targetLabel: 'Soluble Kinase A',
      family: 'kinase_enzyme',
      methodRoute: 'cryoem_spa',
      evalScore: 86,
      familyHistoricalWinRatePct: 80,
      familySampleCount: 8,
    })

    const gpcr = computeProposalBudget({
      targetLabel: 'Orphan GPCR B',
      family: 'gpcr',
      methodRoute: 'cryoem_spa',
      evalScore: 48,
      familyHistoricalWinRatePct: 40,
      familySampleCount: 6,
    })

    expect(soluble.tiers).toHaveLength(3)
    expect(gpcr.tiers).toHaveLength(3)
    expect(gpcr.isMembrane).toBe(true)
    expect(soluble.isMembrane).toBe(false)

    // GPCR low-score should require higher quote, more Krios hours, and longer delivery
    expect(gpcr.tiers[1].suggestedQuoteK).toBeGreaterThan(soluble.tiers[1].suggestedQuoteK)
    expect(gpcr.tiers[1].kriosHours).toBeGreaterThan(soluble.tiers[1].kriosHours)
    expect(gpcr.tiers[1].deliveryWeeks).toBeGreaterThan(soluble.tiers[1].deliveryWeeks)
    expect(gpcr.tiers[1].bufferPct).toBeGreaterThan(soluble.tiers[1].bufferPct)
    expect(gpcr.riskNotes.some(n => n.includes('膜蛋白'))).toBe(true)
    expect(gpcr.riskNotes.some(n => n.includes('200kV 筛网'))).toBe(true)
  })

  test('applies low-confidence guard when familySampleCount < 3', () => {
    const report = computeProposalBudget({
      targetLabel: 'Rare Transporter',
      family: 'transporter',
      familyHistoricalWinRatePct: 100, // should be ignored due to n < 3
      familySampleCount: 2,
    })

    expect(report.lowConfidence).toBe(true)
    expect(report.familyHistoricalWinRatePct).toBeNull()
    expect(report.riskNotes.some(n => n.includes('n=2'))).toBe(true)
  })

  test('scales quote proportionally when custom Krios rate increases', () => {
    const base = computeProposalBudget({
      targetLabel: 'Channel X',
      family: 'ion_channel',
      roiConfig: { kriosCostPerHourK: 1.2 },
    })
    const highRate = computeProposalBudget({
      targetLabel: 'Channel X',
      family: 'ion_channel',
      roiConfig: { kriosCostPerHourK: 2.4 },
    })

    expect(highRate.tiers[1].internal!.kriosCostK).toBeCloseTo(
      base.tiers[1].internal!.kriosCostK * 2,
      1,
    )
    expect(highRate.tiers[1].suggestedQuoteK).toBeGreaterThan(base.tiers[1].suggestedQuoteK)
  })

  test('adds overconfidence risk buffer when calibrationBiasPct < -5', () => {
    const calibrated = computeProposalBudget({
      targetLabel: 'Target C',
      family: 'antibody_immune',
      evalScore: 75,
      calibrationBiasPct: 0,
      familySampleCount: 5,
    })
    const biased = computeProposalBudget({
      targetLabel: 'Target C',
      family: 'antibody_immune',
      evalScore: 75,
      calibrationBiasPct: -20,
      familySampleCount: 5,
    })

    expect(biased.overconfidencePenaltyPct).toBeGreaterThan(0)
    expect(biased.tiers[1].bufferPct).toBeGreaterThan(calibrated.tiers[1].bufferPct)
    expect(biased.estimatedSuccessProbPct).toBeLessThan(calibrated.estimatedSuccessProbPct)
  })

  test('client redaction and Markdown export hide internal cost & margin figures', () => {
    const full = computeProposalBudget({
      targetLabel: 'Client Target',
      family: 'kinase_enzyme',
      evalScore: 80,
      targetMarginPct: 40,
      familySampleCount: 5,
    })

    const client = redactProposalForClient(full)
    expect(client.includeInternal).toBe(false)
    for (const tier of client.tiers) {
      expect(tier.internal).toBeUndefined()
    }

    const clientMd = proposalBudgetToMarkdown(full, 'client')
    expect(clientMd).toContain('客户版')
    expect(clientMd).not.toContain('直接成本')
    expect(clientMd).not.toContain('目标毛利')
    expect(clientMd).not.toContain('总成本')

    const internalMd = proposalBudgetToMarkdown(full, 'internal')
    expect(internalMd).toContain('内部版')
    expect(internalMd).toContain('直接成本')
    expect(internalMd).toContain('目标毛利')
  })
})
