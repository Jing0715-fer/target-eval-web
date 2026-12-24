/**
 * Genius LIMS 服务端凭据存取（参考 genius-lims-panorama/src/lib/genius/creds.ts）。
 * 凭据仅保存在服务端 db/genius-credentials.json（0600 权限，已 gitignore），不向浏览器回传明文。
 */
import { promises as fs } from 'node:fs'
import path from 'node:path'

export interface GeniusStoredCreds {
  baseUrl: string
  token?: string
  cookie?: string
  savedAt: string
}

const CREDS_FILE = path.join(process.cwd(), 'db', 'genius-credentials.json')

const globalForCreds = globalThis as unknown as {
  __geniusCredsCache?: { mtimeMs: number; value: GeniusStoredCreds | null; checkedAt: number }
}

const CREDS_STAT_TTL_MS = 2000

export async function saveGeniusCreds(creds: {
  baseUrl: string
  token?: string
  cookie?: string
}): Promise<GeniusStoredCreds> {
  const payload: GeniusStoredCreds = {
    baseUrl: creds.baseUrl.trim().replace(/\/+$/, ''),
    ...(creds.token?.trim() ? { token: creds.token.trim() } : {}),
    ...(creds.cookie?.trim() ? { cookie: creds.cookie.trim() } : {}),
    savedAt: new Date().toISOString(),
  }
  await fs.mkdir(path.dirname(CREDS_FILE), { recursive: true })
  await fs.writeFile(CREDS_FILE, JSON.stringify(payload, null, 2), { mode: 0o600 })
  await fs.chmod(CREDS_FILE, 0o600).catch(() => undefined)
  const st = await fs.stat(CREDS_FILE).catch(() => null)
  globalForCreds.__geniusCredsCache = {
    mtimeMs: st?.mtimeMs ?? Date.now(),
    value: payload,
    checkedAt: Date.now(),
  }
  return payload
}

export async function readGeniusCreds(): Promise<GeniusStoredCreds | null> {
  const now = Date.now()
  const cached = globalForCreds.__geniusCredsCache
  if (cached && now - cached.checkedAt < CREDS_STAT_TTL_MS) {
    return cached.value
  }
  try {
    const st = await fs.stat(CREDS_FILE)
    if (cached && cached.mtimeMs === st.mtimeMs) {
      cached.checkedAt = now
      return cached.value
    }
    const raw = await fs.readFile(CREDS_FILE, 'utf-8')
    const parsed = JSON.parse(raw) as GeniusStoredCreds
    const value =
      parsed && typeof parsed.baseUrl === 'string' && parsed.baseUrl.trim() ? parsed : null
    globalForCreds.__geniusCredsCache = { mtimeMs: st.mtimeMs, value, checkedAt: now }
    return value
  } catch {
    globalForCreds.__geniusCredsCache = { mtimeMs: -1, value: null, checkedAt: now }
    return null
  }
}

export async function clearGeniusCreds(): Promise<void> {
  await fs.rm(CREDS_FILE, { force: true }).catch(() => undefined)
  globalForCreds.__geniusCredsCache = { mtimeMs: -1, value: null, checkedAt: Date.now() }
}

export function maskSecret(secret?: string): string {
  if (!secret) return ''
  if (secret.length <= 8) return `${secret.slice(0, 2)}****`
  return `${secret.slice(0, 4)}…${secret.slice(-3)}（${secret.length} 位）`
}
