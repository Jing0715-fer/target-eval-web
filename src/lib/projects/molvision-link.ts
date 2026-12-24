/**
 * Phase 23C+ — MolVision 3D 审阅链接校验、极简卡片 URL 构造器与双向 Bridge v1 客户端（零 DB/Node 依赖）
 *
 * 安全策略：
 * - 仅允许 https 协议，或本地回环调试地址（localhost / 127.0.0.1 / [::1]）的 http 协议；
 * - 严禁 javascript: / data: / file: / 非本地明文 http: 链接进入 iframe 预览；
 * - Bridge postMessage 严格绑定精确 targetOrigin，拒绝任意跨源伪造回执。
 */

export const MOLVISION_BRIDGE_PROTOCOL = 'molvision-bridge/v1' as const

export interface MolvisionDeliverableLink {
  reviewUrl: string
  embedCardUrl: string
  origin: string
  hasHeadDiff: boolean
  isMolvision: boolean
}

export interface MolvisionAutoQcReceipt {
  kind: 'auto_qc'
  status: 'pass' | 'warn' | 'fail' | string
  profile?: string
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
  decision: 'approved' | 'changes_requested' | string
  reviewer?: string
  comment?: string
  summary: string
  receivedAt: string
}

export type MolvisionBridgeReceipt =
  | MolvisionAutoQcReceipt
  | MolvisionDiffReceipt
  | MolvisionSignOffReceipt

export interface MolvisionIframeBridge {
  runAutoQc: (profile: 'cryoem' | 'medchem') => void
  runDiff: (opts?: { swipe?: boolean }) => void
  setSwipe: (active: boolean, split?: number) => void
  destroy: () => void
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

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

/** 幂等地为合法 MolVision 链接附加 embed=card 参数，保留原有查询参数与 hash */
export function buildMolvisionEmbedCardUrl(raw: string): string | null {
  if (!isSafeMolvisionUrl(raw)) return null
  const parsed = new URL(raw.trim())
  parsed.searchParams.set('embed', 'card')
  return parsed.toString()
}

/** 构造完整工作台审阅链接（支持一键开启只读验收模式或 Auto-QC） */
export function buildMolvisionStudioUrl(
  raw: string,
  opts?: { readOnly?: boolean; autoQc?: 'cryoem' | 'medchem'; swipe?: boolean },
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
  return {
    reviewUrl: parsed.toString(),
    embedCardUrl,
    origin: parsed.origin,
    hasHeadDiff: Boolean(parsed.searchParams.get('head')),
    isMolvision: true,
  }
}

/** 建立与嵌入 MolVision iframe 的双向 molvision-bridge/v1 通信通道 */
export function createMolvisionIframeBridge(
  iframe: HTMLIFrameElement,
  targetOrigin: string,
  callbacks: {
    onReady?: () => void
    onReceipt?: (receipt: MolvisionBridgeReceipt) => void
  },
): MolvisionIframeBridge {
  const send = (type: string, payload: Record<string, unknown>) => {
    const win = iframe.contentWindow
    if (!win) return
    win.postMessage({ protocol: MOLVISION_BRIDGE_PROTOCOL, type, payload }, targetOrigin)
  }

  const handleMessage = (ev: MessageEvent) => {
    if (ev.origin !== targetOrigin) return
    if (iframe.contentWindow && ev.source !== iframe.contentWindow) return
    const data = ev.data as { protocol?: string; type?: string; payload?: Record<string, unknown> } | null
    if (!data || data.protocol !== MOLVISION_BRIDGE_PROTOCOL) return

    const now = new Date().toLocaleTimeString('zh-CN', { hour12: false })
    if (data.type === 'READY') {
      callbacks.onReady?.()
      return
    }
    if (data.type === 'AUTO_QC_COMPLETED') {
      const p = data.payload ?? {}
      const status = String(p.status ?? 'warn')
      const profile = typeof p.profile === 'string' ? p.profile : undefined
      callbacks.onReceipt?.({
        kind: 'auto_qc',
        status,
        profile,
        summary: `Auto-QC (${profile ?? 'cryoem'}): ${status.toUpperCase()}`,
        receivedAt: now,
      })
      return
    }
    if (data.type === 'DIFF_COMPLETED') {
      const p = data.payload ?? {}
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
      const p = data.payload ?? {}
      const decision = String(p.decision ?? 'approved')
      const reviewer = typeof p.reviewer === 'string' ? p.reviewer : undefined
      const comment = typeof p.comment === 'string' ? p.comment : undefined
      callbacks.onReceipt?.({
        kind: 'sign_off',
        decision,
        reviewer,
        comment,
        summary: `${decision === 'approved' ? '签收通过' : '要求修改'}${reviewer ? ` (${reviewer})` : ''}`,
        receivedAt: now,
      })
    }
  }

  window.addEventListener('message', handleMessage)
  return {
    runAutoQc: (profile) => send('RUN_AUTO_QC', { profile }),
    runDiff: (opts) => send('RUN_DIFF', { swipe: opts?.swipe ?? true }),
    setSwipe: (active, split) => send('SET_SWIPE', { active, split }),
    destroy: () => window.removeEventListener('message', handleMessage),
  }
}
