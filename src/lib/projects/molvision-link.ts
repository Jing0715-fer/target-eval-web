/**
 * Phase 23C+ / v7.0-B — MolVision 3D 审阅链接校验、极简卡片 URL 构造器与双向 Bridge v1 客户端（零 DB/Node 依赖）
 *
 * 安全策略：
 * - 仅允许 https 协议，或本地回环调试地址（localhost / 127.0.0.1 / [::1]）的 http 协议；
 * - 严禁 javascript: / data: / file: / 非本地明文 http: 链接进入 iframe 预览；
 * - Bridge postMessage 严格绑定精确 targetOrigin，拒绝任意跨源伪造回执。
 *
 * v7.0-B 协议对齐：
 * - READY 握手携带 capabilities 能力声明数组（autoqc-v2 / adaptive-calibration / swipe-diff / signoff / embed-card）；
 * - 入站指令使用扁平字段，RUN_AUTO_QC 与 URL 均支持 resolutionA（?res=）与 regime（auto|soluble|membrane）透传；
 * - 出站回执兼容 MolVision 原生顶层字段（receipt / report）与旧版 payload 包装。
 */

export const MOLVISION_BRIDGE_PROTOCOL = 'molvision-bridge/v1' as const

export type MolvisionQcRegime = 'auto' | 'soluble' | 'membrane'

export type MolvisionBridgeCapability =
  | 'autoqc-v2'
  | 'adaptive-calibration'
  | 'swipe-diff'
  | 'signoff'
  | 'embed-card'
  | (string & {})

export interface MolvisionDeliverableLink {
  reviewUrl: string
  embedCardUrl: string
  origin: string
  hasHeadDiff: boolean
  isMolvision: boolean
  resolutionA?: number
  regime?: MolvisionQcRegime
}

export interface MolvisionAutoQcReceipt {
  kind: 'auto_qc'
  status: 'pass' | 'warn' | 'fail' | string
  profile?: string
  resolutionA?: number
  regime?: string
  expectedQ?: number
  oodWarningsCount?: number
  summary: string
  receivedAt: string
}

export interface MolvisionDiffReceipt {
  kind: 'diff'
  globalCaRmsd?: number
  regressedCount?: number
  fixedCount?: number
  summary: string
  receivedAt: string
}

export interface MolvisionSignOffReceipt {
  kind: 'sign_off'
  decision: 'approved' | 'changes_requested' | 'rejected' | string
  receiptId?: string
  resolutionA?: number
  reviewer?: string
  comment?: string
  summary: string
  receivedAt: string
}

export interface MolvisionSignOffOutcomePayload {
  schemaVersion: '1.0'
  externalRunId: string
  targetId?: string
  constructName?: string
  stage: 'model_build'
  verdict: 'success' | 'partial' | 'blocked'
  finalResolutionA?: number
  failureTaxonomy: []
  notes: string
  recordedAt: string
  operator: string
}

export type MolvisionBridgeReceipt =
  | MolvisionAutoQcReceipt
  | MolvisionDiffReceipt
  | MolvisionSignOffReceipt

export interface MolvisionAutoQcOptions {
  resolutionA?: number
  regime?: MolvisionQcRegime
}

export interface MolvisionIframeBridge {
  getCapabilities: () => readonly string[]
  hasCapability: (capability: MolvisionBridgeCapability) => boolean
  runAutoQc: (profile: 'cryoem' | 'medchem', opts?: MolvisionAutoQcOptions) => void
  runDiff: (opts?: { swipe?: boolean }) => void
  setSwipe: (active: boolean, split?: number) => void
  destroy: () => void
}

export interface BridgeHostWindowLike {
  addEventListener: (type: 'message', listener: (ev: MessageEvent) => void) => void
  removeEventListener: (type: 'message', listener: (ev: MessageEvent) => void) => void
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])
const VALID_REGIMES = new Set<MolvisionQcRegime>(['auto', 'soluble', 'membrane'])

function parsePositiveResolution(raw: string | null): number | undefined {
  if (!raw) return undefined
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 && n <= 20 ? n : undefined
}

function parseRegimeParam(raw: string | null): MolvisionQcRegime | undefined {
  if (!raw) return undefined
  const norm = raw.trim().toLowerCase() as MolvisionQcRegime
  return VALID_REGIMES.has(norm) ? norm : undefined
}

export function isSafeMolvisionUrl(raw: string | null | undefined): boolean {
  const trimmed = raw?.trim()
  if (!trimmed) return false
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return false
  }
  if (parsed.protocol === 'https:') return true
  if (parsed.protocol === 'http:' && LOCAL_HOSTS.has(parsed.hostname.toLowerCase())) {
    return true
  }
  return false
}

export function isLikelyMolvisionUrl(raw: string | null | undefined): boolean {
  if (!isSafeMolvisionUrl(raw)) return false
  const parsed = new URL(raw!.trim())
  const host = parsed.hostname.toLowerCase()
  const path = parsed.pathname.toLowerCase()
  const sp = parsed.searchParams

  if (host.includes('molvision') || path.includes('molvision')) return true
  if (LOCAL_HOSTS.has(host) && parsed.port === '3014') return true
  if (sp.get('embed') === 'card') return true
  if (sp.has('bundle64')) return true
  if (sp.has('bundle') && (sp.has('mode') || sp.has('review'))) return true
  if (path.includes('/review/') && (sp.has('pdb') || sp.has('map'))) return true
  return false
}

/** 提取合法 MolVision 链接的精确 Origin（用于 postMessage 严格同源校验） */
export function getMolvisionOrigin(raw: string | null | undefined): string | null {
  if (!isSafeMolvisionUrl(raw)) return null
  return new URL(raw!.trim()).origin
}

/** 幂等地为合法 MolVision 链接附加 embed=card 参数，并可选透传 res / regime / autoqc */
export function buildMolvisionEmbedCardUrl(
  raw: string,
  opts?: { autoQc?: 'cryoem' | 'medchem'; resolutionA?: number; regime?: MolvisionQcRegime },
): string | null {
  if (!isSafeMolvisionUrl(raw)) return null
  const parsed = new URL(raw.trim())
  parsed.searchParams.set('embed', 'card')
  if (opts?.autoQc) parsed.searchParams.set('autoqc', opts.autoQc)
  if (typeof opts?.resolutionA === 'number' && Number.isFinite(opts.resolutionA) && opts.resolutionA > 0) {
    parsed.searchParams.set('res', String(opts.resolutionA))
  }
  if (opts?.regime && VALID_REGIMES.has(opts.regime)) {
    parsed.searchParams.set('regime', opts.regime)
  }
  return parsed.toString()
}

/** 构造完整工作台审阅链接（支持一键开启只读验收模式、Auto-QC 及 v7.0-B res/regime 透传） */
export function buildMolvisionStudioUrl(
  raw: string,
  opts?: {
    readOnly?: boolean
    autoQc?: 'cryoem' | 'medchem'
    swipe?: boolean
    resolutionA?: number
    regime?: MolvisionQcRegime
  },
): string | null {
  if (!isSafeMolvisionUrl(raw)) return null
  const parsed = new URL(raw.trim())
  parsed.searchParams.delete('embed')
  if (opts?.readOnly) {
    parsed.searchParams.set('mode', 'review')
    parsed.searchParams.set('readonly', '1')
  }
  if (opts?.autoQc) parsed.searchParams.set('autoqc', opts.autoQc)
  if (opts?.swipe) parsed.searchParams.set('swipe', '1')
  if (typeof opts?.resolutionA === 'number' && Number.isFinite(opts.resolutionA) && opts.resolutionA > 0) {
    parsed.searchParams.set('res', String(opts.resolutionA))
  }
  if (opts?.regime && VALID_REGIMES.has(opts.regime)) {
    parsed.searchParams.set('regime', opts.regime)
  }
  return parsed.toString()
}

export function parseMolvisionDeliverableLink(
  fileRef: string | null | undefined,
): MolvisionDeliverableLink | null {
  const trimmed = fileRef?.trim()
  if (!trimmed || !isLikelyMolvisionUrl(trimmed)) return null
  const parsed = new URL(trimmed)
  const embedCardUrl = buildMolvisionEmbedCardUrl(trimmed)
  if (!embedCardUrl) return null
  const resolutionA = parsePositiveResolution(parsed.searchParams.get('res') ?? parsed.searchParams.get('resolutionA'))
  const regime = parseRegimeParam(parsed.searchParams.get('regime'))
  return {
    reviewUrl: parsed.toString(),
    embedCardUrl,
    origin: parsed.origin,
    hasHeadDiff: Boolean(parsed.searchParams.get('head')),
    isMolvision: true,
    resolutionA,
    regime,
  }
}

/** 建立与嵌入 MolVision iframe 的双向 molvision-bridge/v1 通信通道（兼容 v7.0-B capabilities 握手与扁平字段） */
export function createMolvisionIframeBridge(
  iframe: Pick<HTMLIFrameElement, 'contentWindow'>,
  targetOrigin: string,
  callbacks: {
    onReady?: (capabilities: readonly string[]) => void
    onReceipt?: (receipt: MolvisionBridgeReceipt) => void
  },
  hostWindow?: BridgeHostWindowLike,
): MolvisionIframeBridge {
  const hostWin: BridgeHostWindowLike | undefined = hostWindow ?? (typeof window !== 'undefined' ? window : undefined)
  let capabilities: readonly string[] = []

  const send = (type: string, fields: Record<string, unknown>) => {
    const win = iframe.contentWindow
    if (!win) return
    win.postMessage({ protocol: MOLVISION_BRIDGE_PROTOCOL, type, ...fields }, targetOrigin)
  }

  const handleMessage = (ev: MessageEvent) => {
    if (ev.origin !== targetOrigin) return
    if (iframe.contentWindow && ev.source && ev.source !== iframe.contentWindow) return
    const data = ev.data as {
      protocol?: string
      type?: string
      capabilities?: unknown
      receipt?: Record<string, unknown>
      report?: Record<string, unknown>
      payload?: Record<string, unknown>
    } | null
    if (!data || data.protocol !== MOLVISION_BRIDGE_PROTOCOL) return

    const now = new Date().toLocaleTimeString('zh-CN', { hour12: false })
    if (data.type === 'READY') {
      capabilities = Array.isArray(data.capabilities)
        ? data.capabilities.filter((c): c is string => typeof c === 'string')
        : []
      callbacks.onReady?.(capabilities)
      return
    }
    if (data.type === 'AUTO_QC_COMPLETED') {
      const p = data.receipt ?? data.payload ?? {}
      const status = String(p.status ?? 'warn')
      const profile = typeof p.profile === 'string' ? p.profile : undefined
      const cal = (p.calibration && typeof p.calibration === 'object' ? p.calibration : null) as Record<string, unknown> | null
      const resolutionA = typeof cal?.resolutionA === 'number' ? cal.resolutionA : undefined
      const regime = typeof cal?.regime === 'string' ? cal.regime : undefined
      const expectedQ = typeof cal?.expectedQ === 'number' ? cal.expectedQ : undefined
      const oodWarningsCount = Array.isArray(cal?.oodWarnings) ? cal.oodWarnings.length : undefined
      const calMeta = [
        resolutionA != null ? `${resolutionA.toFixed(1)}Å` : null,
        regime && regime !== 'auto' ? regime : null,
      ].filter(Boolean).join(' · ')
      callbacks.onReceipt?.({
        kind: 'auto_qc',
        status,
        profile,
        resolutionA,
        regime,
        expectedQ,
        oodWarningsCount,
        summary: `Auto-QC (${profile ?? 'cryoem'}${calMeta ? ` · ${calMeta}` : ''}): ${status.toUpperCase()}`,
        receivedAt: now,
      })
      return
    }
    if (data.type === 'DIFF_COMPLETED') {
      const p = data.report ?? data.payload ?? {}
      const rmsd = typeof p.globalCaRmsd === 'number' ? p.globalCaRmsd : undefined
      const regressed = typeof p.regressedCount === 'number' ? p.regressedCount : undefined
      const fixed = typeof p.fixedCount === 'number' ? p.fixedCount : undefined
      callbacks.onReceipt?.({
        kind: 'diff',
        globalCaRmsd: rmsd,
        regressedCount: regressed,
        fixedCount: fixed,
        summary: `3D Diff${rmsd != null ? ` · RMSD ${rmsd.toFixed(2)} Å` : ''}${regressed != null ? ` · 退化 ${regressed} / 修复 ${fixed ?? 0}` : ''}`,
        receivedAt: now,
      })
      return
    }
    if (data.type === 'REVIEW_SIGNED_OFF') {
      const p = data.receipt ?? data.payload ?? {}
      const decision = String(p.decision ?? 'approved')
      const receiptId =
        typeof p.receiptId === 'string'
          ? p.receiptId
          : typeof p.bundleId === 'string'
            ? p.bundleId
            : typeof p.id === 'string'
              ? p.id
              : undefined
      const cal = (p.calibration && typeof p.calibration === 'object' ? p.calibration : null) as Record<string, unknown> | null
      const resolutionA =
        typeof p.resolutionA === 'number'
          ? p.resolutionA
          : typeof cal?.resolutionA === 'number'
            ? cal.resolutionA
            : undefined
      const reviewer = typeof p.reviewer === 'string' ? p.reviewer : undefined
      const comment = typeof p.comment === 'string' ? p.comment : undefined
      callbacks.onReceipt?.({
        kind: 'sign_off',
        decision,
        receiptId,
        resolutionA,
        reviewer,
        comment,
        summary: `${decision === 'approved' ? '签收通过' : decision === 'rejected' ? '签收驳回' : '要求修改'}${reviewer ? ` (${reviewer})` : ''}`,
        receivedAt: now,
      })
    }
  }

  hostWin?.addEventListener('message', handleMessage)
  return {
    getCapabilities: () => capabilities,
    hasCapability: (capability) => capabilities.includes(capability),
    runAutoQc: (profile, opts) => {
      const fields: Record<string, unknown> = { profile }
      if (typeof opts?.resolutionA === 'number' && Number.isFinite(opts.resolutionA) && opts.resolutionA > 0) {
        fields.resolutionA = opts.resolutionA
      }
      if (opts?.regime && VALID_REGIMES.has(opts.regime)) {
        fields.regime = opts.regime
      }
      send('RUN_AUTO_QC', fields)
    },
    runDiff: (opts) => send('RUN_DIFF', { swipe: opts?.swipe ?? true }),
    setSwipe: (active, split) => send('SET_SWIPE', split !== undefined ? { active, split } : { active }),
    destroy: () => hostWin?.removeEventListener('message', handleMessage),
  }
}

function sanitizeRunIdSegment(raw: string, maxLen: number): string {
  const cleaned = raw.replace(/[^A-Za-z0-9._:-]+/g, '-').replace(/^-+|-+$/g, '')
  return (cleaned || 'item').slice(0, maxLen)
}

/** L3：将 MolVision REVIEW_SIGNED_OFF 回执构造成幂等的 TargetOutcome v1.0 回流载荷 */
export function buildMolvisionSignOffOutcomePayload(input: {
  deliverableId: string
  deliverableTitle: string
  deliverableVersion?: string | null
  signOff: MolvisionSignOffReceipt
  latestAutoQc?: MolvisionAutoQcReceipt | null
  fallbackResolutionA?: number
  targetId?: string
  constructName?: string
  recordedAt?: string
}): MolvisionSignOffOutcomePayload {
  const decisionNorm = input.signOff.decision.trim().toLowerCase()
  const verdict: 'success' | 'partial' | 'blocked' =
    decisionNorm === 'approved'
      ? 'success'
      : decisionNorm === 'rejected'
        ? 'blocked'
        : 'partial'

  const externalRunId = input.signOff.receiptId
    ? `mv-signoff-${sanitizeRunIdSegment(input.signOff.receiptId, 64)}`
    : `mv-signoff-${sanitizeRunIdSegment(input.deliverableId, 32)}-${sanitizeRunIdSegment(input.deliverableVersion || 'v1', 16)}-${verdict === 'success' ? 'approved' : verdict === 'blocked' ? 'rejected' : 'changes'}`

  const candidateRes =
    input.signOff.resolutionA ?? input.latestAutoQc?.resolutionA ?? input.fallbackResolutionA
  const finalResolutionA =
    typeof candidateRes === 'number' && Number.isFinite(candidateRes) && candidateRes >= 0.8 && candidateRes <= 25
      ? Number(candidateRes.toFixed(2))
      : undefined

  const noteParts = [
    `[MolVision 3D 签收自动回流] 交付物「${input.deliverableTitle}」${input.signOff.summary}`,
    input.signOff.comment ? `审阅意见：${input.signOff.comment}` : '',
    input.latestAutoQc
      ? `同会话 Auto-QC：${input.latestAutoQc.summary}${input.latestAutoQc.expectedQ != null ? `（预期 Q-score ${input.latestAutoQc.expectedQ.toFixed(2)}）` : ''}${input.latestAutoQc.oodWarningsCount ? ` · OOD 预警 ${input.latestAutoQc.oodWarningsCount} 项` : ''}`
      : '',
  ].filter(Boolean)

  return {
    schemaVersion: '1.0',
    externalRunId: externalRunId.slice(0, 80),
    ...(input.targetId?.trim() ? { targetId: input.targetId.trim().toUpperCase().slice(0, 40) } : {}),
    constructName: (input.constructName?.trim() || input.deliverableTitle.trim()).slice(0, 120),
    stage: 'model_build',
    verdict,
    ...(finalResolutionA !== undefined ? { finalResolutionA } : {}),
    failureTaxonomy: [],
    notes: noteParts.join('\n').slice(0, 1950),
    recordedAt: input.recordedAt || new Date().toISOString().slice(0, 10),
    operator: (input.signOff.reviewer?.trim() || 'MolVision 3D 审阅').slice(0, 60),
  }
}
