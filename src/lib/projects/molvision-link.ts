/**
 * Phase 23C — MolVision 3D 审阅链接校验与极简卡片预览 URL 构造器（零 DB/Node 依赖）
 *
 * 安全策略：
 * - 仅允许 https 协议，或本地回环调试地址（localhost / 127.0.0.1 / [::1]）的 http 协议；
 * - 严禁 javascript: / data: / file: / 非本地明文 http: 链接进入 iframe 预览。
 */

export interface MolvisionDeliverableLink {
  reviewUrl: string
  embedCardUrl: string
  isMolvision: boolean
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
  if (sp.get('embed') === 'card') return true
  if (sp.has('bundle') && (sp.has('mode') || sp.has('review'))) return true
  if (path.includes('/review/') && (sp.has('pdb') || sp.has('map'))) return true
  return false
}

/** 幂等地为合法 MolVision 链接附加 embed=card 参数，保留原有查询参数与 hash */
export function buildMolvisionEmbedCardUrl(raw: string): string | null {
  if (!isSafeMolvisionUrl(raw)) return null
  const parsed = new URL(raw.trim())
  parsed.searchParams.set('embed', 'card')
  return parsed.toString()
}

export function parseMolvisionDeliverableLink(
  fileRef: string | null | undefined,
): MolvisionDeliverableLink | null {
  const trimmed = fileRef?.trim()
  if (!trimmed || !isLikelyMolvisionUrl(trimmed)) return null
  const embedCardUrl = buildMolvisionEmbedCardUrl(trimmed)
  if (!embedCardUrl) return null
  return {
    reviewUrl: new URL(trimmed).toString(),
    embedCardUrl,
    isMolvision: true,
  }
}
