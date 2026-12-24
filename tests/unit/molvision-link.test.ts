import { describe, expect, test } from 'bun:test'
import {
  MOLVISION_BRIDGE_PROTOCOL,
  buildMolvisionEmbedCardUrl,
  buildMolvisionSignOffOutcomePayload,
  buildMolvisionStudioUrl,
  createMolvisionIframeBridge,
  parseMolvisionDeliverableLink,
  type BridgeHostWindowLike,
  type MolvisionBridgeReceipt,
} from '@/lib/projects/molvision-link'
import { parseTargetOutcome } from '@/lib/projects/target-outcome-contract'

function createMockHostWindow() {
  const listeners = new Set<(ev: MessageEvent) => void>()
  const hostWin: BridgeHostWindowLike = {
    addEventListener: (_type, fn) => listeners.add(fn),
    removeEventListener: (_type, fn) => listeners.delete(fn),
  }
  return {
    hostWin,
    dispatch(ev: Partial<MessageEvent>) {
      for (const fn of listeners) fn(ev as MessageEvent)
    },
  }
}

describe('MolVision v7.0-B Bridge & URL forwarding', () => {
  test('parseMolvisionDeliverableLink extracts res and regime from URL', () => {
    const link = parseMolvisionDeliverableLink(
      'http://localhost:3014/?pdb=7BV2&head=7BV3&res=3.8&regime=membrane',
    )
    expect(link).not.toBeNull()
    expect(link!.origin).toBe('http://localhost:3014')
    expect(link!.hasHeadDiff).toBe(true)
    expect(link!.resolutionA).toBe(3.8)
    expect(link!.regime).toBe('membrane')
    expect(link!.embedCardUrl).toContain('embed=card')
  })

  test('buildMolvisionEmbedCardUrl and buildMolvisionStudioUrl forward res and regime', () => {
    const embedUrl = buildMolvisionEmbedCardUrl('http://localhost:3014/?pdb=7BV2', {
      autoQc: 'cryoem',
      resolutionA: 3.4,
      regime: 'membrane',
    })
    expect(embedUrl).toContain('embed=card')
    expect(embedUrl).toContain('autoqc=cryoem')
    expect(embedUrl).toContain('res=3.4')
    expect(embedUrl).toContain('regime=membrane')

    const studioUrl = buildMolvisionStudioUrl('http://localhost:3014/?embed=card&pdb=7BV2', {
      readOnly: true,
      resolutionA: 4.1,
      regime: 'soluble',
    })
    expect(studioUrl).not.toContain('embed=card')
    expect(studioUrl).toContain('mode=review')
    expect(studioUrl).toContain('readonly=1')
    expect(studioUrl).toContain('res=4.1')
    expect(studioUrl).toContain('regime=soluble')
  })

  test('createMolvisionIframeBridge handshakes READY capabilities and sends flat RUN_AUTO_QC with resolutionA/regime', () => {
    const posted: Array<{ msg: unknown; origin: string }> = []
    const contentWindow = {
      postMessage: (msg: unknown, origin: string) => posted.push({ msg, origin }),
    } as unknown as Window
    const { hostWin, dispatch } = createMockHostWindow()

    let readyCaps: readonly string[] = []
    const receipts: MolvisionBridgeReceipt[] = []
    const bridge = createMolvisionIframeBridge(
      { contentWindow },
      'http://localhost:3014',
      {
        onReady: (caps) => { readyCaps = caps },
        onReceipt: (r) => receipts.push(r),
      },
      hostWin,
    )

    // Foreign origin must be ignored
    dispatch({
      origin: 'http://localhost:9999',
      source: contentWindow,
      data: { protocol: MOLVISION_BRIDGE_PROTOCOL, type: 'READY', capabilities: ['spoofed'] },
    })
    expect(readyCaps.length).toBe(0)

    // Valid READY handshake with v7.0-B capabilities
    dispatch({
      origin: 'http://localhost:3014',
      source: contentWindow,
      data: {
        protocol: MOLVISION_BRIDGE_PROTOCOL,
        type: 'READY',
        version: 1,
        capabilities: ['autoqc-v2', 'adaptive-calibration', 'swipe-diff', 'signoff', 'embed-card'],
      },
    })
    expect(readyCaps).toEqual(['autoqc-v2', 'adaptive-calibration', 'swipe-diff', 'signoff', 'embed-card'])
    expect(bridge.getCapabilities().length).toBe(5)
    expect(bridge.hasCapability('adaptive-calibration')).toBe(true)

    // Flat-field RUN_AUTO_QC with resolutionA and regime
    bridge.runAutoQc('cryoem', { resolutionA: 3.8, regime: 'membrane' })
    expect(posted.length).toBe(1)
    expect(posted[0].origin).toBe('http://localhost:3014')
    expect(posted[0].msg).toEqual({
      protocol: MOLVISION_BRIDGE_PROTOCOL,
      type: 'RUN_AUTO_QC',
      profile: 'cryoem',
      resolutionA: 3.8,
      regime: 'membrane',
    })

    // Native v7.0-B AUTO_QC_COMPLETED receipt + calibration summary
    dispatch({
      origin: 'http://localhost:3014',
      source: contentWindow,
      data: {
        protocol: MOLVISION_BRIDGE_PROTOCOL,
        type: 'AUTO_QC_COMPLETED',
        receipt: {
          status: 'warn',
          profile: 'cryoem',
          calibration: {
            resolutionA: 3.8,
            regime: 'membrane',
            expectedQ: 0.42,
            oodWarnings: ['micelle-belt-attenuated'],
          },
        },
      },
    })
    expect(receipts.length).toBe(1)
    expect(receipts[0].kind).toBe('auto_qc')
    if (receipts[0].kind === 'auto_qc') {
      expect(receipts[0].resolutionA).toBe(3.8)
      expect(receipts[0].regime).toBe('membrane')
      expect(receipts[0].oodWarningsCount).toBe(1)
      expect(receipts[0].summary).toContain('3.8Å')
      expect(receipts[0].summary).toContain('membrane')
    }

    // Native v7.0-B DIFF_COMPLETED (report) & REVIEW_SIGNED_OFF (receipt)
    dispatch({
      origin: 'http://localhost:3014',
      source: contentWindow,
      data: {
        protocol: MOLVISION_BRIDGE_PROTOCOL,
        type: 'DIFF_COMPLETED',
        report: { globalCaRmsd: 1.25, regressedCount: 2, fixedCount: 5 },
      },
    })
    dispatch({
      origin: 'http://localhost:3014',
      source: contentWindow,
      data: {
        protocol: MOLVISION_BRIDGE_PROTOCOL,
        type: 'REVIEW_SIGNED_OFF',
        receipt: { decision: 'approved', reviewer: 'Dr. Li' },
      },
    })
    expect(receipts.length).toBe(3)
    expect(receipts[1].summary).toContain('1.25 Å')
    expect(receipts[2].summary).toContain('签收通过')

    bridge.destroy()
  })

  test('L3 buildMolvisionSignOffOutcomePayload builds deterministic idempotent TargetOutcome v1.0 payload', () => {
    const payloadA = buildMolvisionSignOffOutcomePayload({
      deliverableId: 'deliv_001',
      deliverableTitle: 'TMC1 原子模型交付包',
      deliverableVersion: 'v2.1',
      signOff: {
        kind: 'sign_off',
        decision: 'approved',
        reviewer: 'Dr. Li',
        comment: '模型与密度匹配良好，可交付',
        summary: '签收通过 (Dr. Li)',
        receivedAt: '12:00:00',
      },
      latestAutoQc: {
        kind: 'auto_qc',
        status: 'pass',
        resolutionA: 2.85,
        expectedQ: 0.68,
        summary: 'Auto-QC (cryoem · 2.9Å): PASS',
        receivedAt: '11:59:00',
      },
      targetId: 'Q8TDI8',
      constructName: 'TMC1-FL',
      recordedAt: '2026-12-25',
    })

    const payloadB = buildMolvisionSignOffOutcomePayload({
      deliverableId: 'deliv_001',
      deliverableTitle: 'TMC1 原子模型交付包',
      deliverableVersion: 'v2.1',
      signOff: {
        kind: 'sign_off',
        decision: 'approved',
        reviewer: 'Dr. Li',
        summary: '签收通过 (Dr. Li)',
        receivedAt: '12:05:00',
      },
      targetId: 'Q8TDI8',
      recordedAt: '2026-12-25',
    })

    expect(payloadA.externalRunId).toBe(payloadB.externalRunId)
    expect(payloadA.stage).toBe('model_build')
    expect(payloadA.verdict).toBe('success')
    expect(payloadA.finalResolutionA).toBe(2.85)
    expect(payloadA.operator).toBe('Dr. Li')
    expect(parseTargetOutcome(payloadA).ok).toBe(true)

    const changesPayload = buildMolvisionSignOffOutcomePayload({
      deliverableId: 'deliv_001',
      deliverableTitle: 'TMC1 原子模型交付包',
      signOff: {
        kind: 'sign_off',
        decision: 'changes_requested',
        receiptId: 'rcpt-2026-99',
        summary: '要求修改',
        receivedAt: '12:10:00',
      },
      recordedAt: '2026-12-25',
    })
    expect(changesPayload.externalRunId).toBe('mv-signoff-rcpt-2026-99')
    expect(changesPayload.verdict).toBe('partial')
    expect(parseTargetOutcome(changesPayload).ok).toBe(true)
  })
})
