/**
 * 知识库多轮对话历史持久化服务（SQLite 自愈表 KbChatSession + KbChatMessage）。
 *
 * - 支持按请求属主（ownerKey / ipKey）隔离会话列表与读写；
 * - 支持按上下文范围（global / target / job / batch / project）自动归类与回看；
 * - 服务端直接读取最近多轮历史消息作为 LLM 上下文，刷新或重开历史对话均可无缝接续追问。
 */
import crypto from 'node:crypto'
import { db } from '@/lib/db'
import type { RequestOwner } from '@/lib/eval/request-guard'
import { safeJson } from './chunk-utils'
import { ensureKbSchema } from './schema-init'
import type { KbChatTurn, KbSourceScope } from './agent'

export type KbChatScopeKind = 'global' | 'target' | 'job' | 'batch' | 'project'

export interface KbChatSessionRecord {
  id: string
  ownerKey: string | null
  title: string
  scopeKind: KbChatScopeKind
  scopeId: string | null
  scopeLabel: string | null
  sourceScope: KbSourceScope
  messageCount: number
  createdAt: string
  updatedAt: string
}

export interface KbChatMessageRecord {
  id: string
  sessionId: string
  role: 'user' | 'assistant'
  content: string
  citations: unknown[]
  toolTrace: unknown[]
  engine: string | null
  durationMs: number | null
  error: boolean
  createdAt: string
}

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(10).toString('hex')}`
}

export function deriveSessionTitle(question: string, fallback = '知识库新对话'): string {
  const cleaned = question.replace(/\s+/g, ' ').trim()
  if (!cleaned) return fallback
  return cleaned.length > 36 ? `${cleaned.slice(0, 36)}…` : cleaned
}

function isSessionOwnedBy(sessionOwnerKey: string | null | undefined, owner?: RequestOwner): boolean {
  if (!owner) return true
  if (!sessionOwnerKey) return true
  return sessionOwnerKey === owner.key || sessionOwnerKey === owner.ipKey
}

function mapSessionRow(r: Record<string, unknown>): KbChatSessionRecord {
  const rawScope = String(r.scopeKind || 'global')
  const scopeKind: KbChatScopeKind =
    rawScope === 'target' || rawScope === 'job' || rawScope === 'batch' || rawScope === 'project'
      ? rawScope
      : 'global'
  const rawSource = String(r.sourceScope || 'all')
  const sourceScope: KbSourceScope =
    rawSource === 'public_db' || rawSource === 'internal_exp' || rawSource === 'genius_report'
      ? rawSource
      : 'all'
  return {
    id: String(r.id),
    ownerKey: r.ownerKey ? String(r.ownerKey) : null,
    title: String(r.title || '知识库对话'),
    scopeKind,
    scopeId: r.scopeId ? String(r.scopeId) : null,
    scopeLabel: r.scopeLabel ? String(r.scopeLabel) : null,
    sourceScope,
    messageCount: Number(r.messageCount ?? 0),
    createdAt: String(r.createdAt || ''),
    updatedAt: String(r.updatedAt || ''),
  }
}

function mapMessageRow(r: Record<string, unknown>): KbChatMessageRecord {
  return {
    id: String(r.id),
    sessionId: String(r.sessionId),
    role: String(r.role) === 'assistant' ? 'assistant' : 'user',
    content: String(r.content || ''),
    citations: safeJson<unknown[]>(r.citationsJson ? String(r.citationsJson) : null, []),
    toolTrace: safeJson<unknown[]>(r.toolTraceJson ? String(r.toolTraceJson) : null, []),
    engine: r.engine ? String(r.engine) : null,
    durationMs: typeof r.durationMs === 'number' ? r.durationMs : r.durationMs ? Number(r.durationMs) : null,
    error: Boolean(Number(r.isError ?? 0)),
    createdAt: String(r.createdAt || ''),
  }
}

export async function createKbChatSession(input: {
  owner?: RequestOwner
  title?: string
  scopeKind?: KbChatScopeKind
  scopeId?: string | null
  scopeLabel?: string | null
  sourceScope?: KbSourceScope
}): Promise<KbChatSessionRecord> {
  await ensureKbSchema()
  const id = newId('kbs')
  const now = new Date().toISOString()
  const title = deriveSessionTitle(input.title || '', '知识库新对话')
  const scopeKind: KbChatScopeKind = input.scopeKind ?? 'global'
  const scopeId = input.scopeId?.trim() || null
  const scopeLabel = input.scopeLabel?.trim() || null
  const sourceScope: KbSourceScope = input.sourceScope ?? 'all'
  const ownerKey = input.owner?.key ?? null

  await db.$executeRawUnsafe(
    `INSERT INTO "KbChatSession" ("id", "ownerKey", "title", "scopeKind", "scopeId", "scopeLabel", "sourceScope", "messageCount", "createdAt", "updatedAt")
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
    id,
    ownerKey,
    title,
    scopeKind,
    scopeId,
    scopeLabel,
    sourceScope,
    now,
    now,
  )

  return {
    id,
    ownerKey,
    title,
    scopeKind,
    scopeId,
    scopeLabel,
    sourceScope,
    messageCount: 0,
    createdAt: now,
    updatedAt: now,
  }
}

export async function listKbChatSessions(
  owner?: RequestOwner,
  opts?: { scopeKind?: KbChatScopeKind; scopeId?: string; query?: string; limit?: number },
): Promise<KbChatSessionRecord[]> {
  await ensureKbSchema()
  const limit = Math.min(100, Math.max(1, opts?.limit ?? 30))
  const clauses: string[] = []
  const params: unknown[] = []

  if (owner) {
    clauses.push(`("ownerKey" = ? OR "ownerKey" = ? OR "ownerKey" IS NULL)`)
    params.push(owner.key, owner.ipKey)
  }
  if (opts?.scopeKind) {
    clauses.push(`"scopeKind" = ?`)
    params.push(opts.scopeKind)
  }
  if (opts?.scopeId) {
    clauses.push(`"scopeId" = ?`)
    params.push(opts.scopeId)
  }
  const q = opts?.query?.trim()
  if (q) {
    const like = `%${q.replace(/[%_\\]/g, '\\$&')}%`
    clauses.push(
      `("title" LIKE ? ESCAPE '\\' OR COALESCE("scopeLabel", '') LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM "KbChatMessage" m WHERE m."sessionId" = "KbChatSession"."id" AND m."content" LIKE ? ESCAPE '\\'))`,
    )
    params.push(like, like, like)
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
  const rows = await db.$queryRawUnsafe<Array<Record<string, unknown>>>(
    `SELECT "id", "ownerKey", "title", "scopeKind", "scopeId", "scopeLabel", "sourceScope", "messageCount", "createdAt", "updatedAt"
     FROM "KbChatSession"
     ${whereSql}
     ORDER BY "updatedAt" DESC
     LIMIT ?`,
    ...params,
    limit,
  )
  return rows.map(mapSessionRow)
}

export async function getKbChatSessionWithMessages(
  sessionId: string,
  owner?: RequestOwner,
): Promise<{ session: KbChatSessionRecord; messages: KbChatMessageRecord[] } | null> {
  await ensureKbSchema()
  const rows = await db.$queryRawUnsafe<Array<Record<string, unknown>>>(
    `SELECT "id", "ownerKey", "title", "scopeKind", "scopeId", "scopeLabel", "sourceScope", "messageCount", "createdAt", "updatedAt"
     FROM "KbChatSession"
     WHERE "id" = ?
     LIMIT 1`,
    sessionId,
  )
  if (rows.length === 0) return null
  const session = mapSessionRow(rows[0])
  if (!isSessionOwnedBy(session.ownerKey, owner)) return null

  const msgRows = await db.$queryRawUnsafe<Array<Record<string, unknown>>>(
    `SELECT "id", "sessionId", "role", "content", "citationsJson", "toolTraceJson", "engine", "durationMs", "isError", "createdAt"
     FROM "KbChatMessage"
     WHERE "sessionId" = ?
     ORDER BY "createdAt" ASC, rowid ASC`,
    sessionId,
  )
  return {
    session,
    messages: msgRows.map(mapMessageRow),
  }
}

export async function getRecentSessionTurns(
  sessionId: string,
  limit = 10,
): Promise<KbChatTurn[]> {
  await ensureKbSchema()
  const rows = await db.$queryRawUnsafe<Array<{ role: string; content: string }>>(
    `SELECT "role", "content"
     FROM (
       SELECT "role", "content", "createdAt", rowid AS rn
       FROM "KbChatMessage"
       WHERE "sessionId" = ? AND "isError" = 0
       ORDER BY "createdAt" DESC, rowid DESC
       LIMIT ?
     )
     ORDER BY "createdAt" ASC, rn ASC`,
    sessionId,
    Math.min(40, Math.max(2, limit)),
  )
  return rows
    .filter(r => r.role === 'user' || r.role === 'assistant')
    .map(r => ({ role: r.role as 'user' | 'assistant', content: String(r.content || '') }))
}

export async function appendKbChatMessage(
  sessionId: string,
  msg: {
    role: 'user' | 'assistant'
    content: string
    citations?: unknown[]
    toolTrace?: unknown[]
    engine?: string | null
    durationMs?: number | null
    error?: boolean
  },
): Promise<KbChatMessageRecord> {
  await ensureKbSchema()
  const id = newId(msg.role === 'user' ? 'kbu' : 'kba')
  const now = new Date().toISOString()

  await db.$executeRawUnsafe(
    `INSERT INTO "KbChatMessage" ("id", "sessionId", "role", "content", "citationsJson", "toolTraceJson", "engine", "durationMs", "isError", "createdAt")
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    sessionId,
    msg.role,
    msg.content,
    msg.citations ? JSON.stringify(msg.citations) : null,
    msg.toolTrace ? JSON.stringify(msg.toolTrace) : null,
    msg.engine ?? null,
    typeof msg.durationMs === 'number' ? Math.round(msg.durationMs) : null,
    msg.error ? 1 : 0,
    now,
  )

  await db.$executeRawUnsafe(
    `UPDATE "KbChatSession"
     SET "messageCount" = "messageCount" + 1, "updatedAt" = ?
     WHERE "id" = ?`,
    now,
    sessionId,
  )

  return {
    id,
    sessionId,
    role: msg.role,
    content: msg.content,
    citations: msg.citations ?? [],
    toolTrace: msg.toolTrace ?? [],
    engine: msg.engine ?? null,
    durationMs: msg.durationMs ?? null,
    error: Boolean(msg.error),
    createdAt: now,
  }
}

export async function renameKbChatSession(
  sessionId: string,
  title: string,
  owner?: RequestOwner,
): Promise<KbChatSessionRecord | null> {
  await ensureKbSchema()
  const cleaned = title.replace(/\s+/g, ' ').trim().slice(0, 80)
  if (!cleaned) return null
  const rows = await db.$queryRawUnsafe<Array<Record<string, unknown>>>(
    `SELECT "id", "ownerKey", "title", "scopeKind", "scopeId", "scopeLabel", "sourceScope", "messageCount", "createdAt", "updatedAt"
     FROM "KbChatSession" WHERE "id" = ? LIMIT 1`,
    sessionId,
  )
  if (rows.length === 0) return null
  const existing = mapSessionRow(rows[0])
  if (!isSessionOwnedBy(existing.ownerKey, owner)) return null

  const now = new Date().toISOString()
  await db.$executeRawUnsafe(
    `UPDATE "KbChatSession" SET "title" = ?, "updatedAt" = ? WHERE "id" = ?`,
    cleaned,
    now,
    sessionId,
  )
  return { ...existing, title: cleaned, updatedAt: now }
}

export async function deleteKbChatSession(
  sessionId: string,
  owner?: RequestOwner,
): Promise<boolean> {
  await ensureKbSchema()
  const rows = await db.$queryRawUnsafe<Array<{ id: string; ownerKey: string | null }>>(
    `SELECT "id", "ownerKey" FROM "KbChatSession" WHERE "id" = ? LIMIT 1`,
    sessionId,
  )
  if (rows.length === 0) return false
  if (!isSessionOwnedBy(rows[0].ownerKey, owner)) return false

  await db.$executeRawUnsafe(`DELETE FROM "KbChatMessage" WHERE "sessionId" = ?`, sessionId)
  await db.$executeRawUnsafe(`DELETE FROM "KbChatSession" WHERE "id" = ?`, sessionId)
  return true
}

/**
 * 长对话上下文摘要压缩：
 * 当历史轮次超过 keepRecent（默认 6 条）或总字符数超过 maxChars（默认 5500）时，
 * 将早期轮次浓缩为结构化摘要（保留关键问题、核心结论与提及的 PDB/PMID/UniProt/项目 锚点），
 * 最近 keepRecent 条保持原文，兼顾多轮指代连贯性与 token 成本。
 */
export function compressChatHistory(
  history: KbChatTurn[],
  opts?: { keepRecent?: number; maxChars?: number; maxSummaryChars?: number },
): { summary: string | null; recent: KbChatTurn[]; compressedCount: number } {
  const keepRecent = Math.max(2, opts?.keepRecent ?? 6)
  const maxChars = Math.max(1200, opts?.maxChars ?? 5500)
  const maxSummaryChars = Math.max(400, opts?.maxSummaryChars ?? 1800)

  const totalChars = history.reduce((sum, h) => sum + (h.content?.length ?? 0), 0)
  if (history.length <= keepRecent && totalChars <= maxChars) {
    return { summary: null, recent: history, compressedCount: 0 }
  }

  const splitIdx = Math.max(1, history.length - keepRecent)
  const older = history.slice(0, splitIdx)
  const recent = history.slice(splitIdx)

  const anchorRegex = /\[(?:PDB:[0-9A-Z]{4}|PMC:PMC\d+|PMID:\d+|UniProt:[A-Z0-9]{6,10}|EMDB:EMD-\d+|ChEMBL:CHEMBL\d+|Ligand:[A-Z0-9]{1,5}|Genius:[a-zA-Z0-9_.:-]+|Genius报告:[a-zA-Z0-9_.:-]+|复盘:[a-zA-Z0-9_.:-]+|项目:[a-zA-Z0-9_.:-]+)\]/gi
  const anchors = new Set<string>()
  const bullets: string[] = []

  for (const turn of older) {
    const text = (turn.content || '').trim()
    if (!text) continue
    const matches = text.match(anchorRegex)
    if (matches) {
      for (const m of matches) anchors.add(m)
    }
    const compact = text
      .replace(/```[\s\S]*?```/g, '[代码块]')
      .replace(/[#>*`]+/g, '')
      .replace(/\s+/g, ' ')
      .trim()
    const limit = turn.role === 'user' ? 110 : 180
    const clipped = compact.length > limit ? `${compact.slice(0, limit)}…` : compact
    bullets.push(`- ${turn.role === 'user' ? '用户问' : '助手答'}：${clipped}`)
  }

  const lines: string[] = []
  if (anchors.size > 0) {
    lines.push(`已涉及关键实体/引用：${[...anchors].slice(0, 18).join('、')}`)
  }
  lines.push(...bullets)
  const summary = lines.join('\n').slice(0, maxSummaryChars)

  return {
    summary: summary || null,
    recent,
    compressedCount: older.length,
  }
}

export function formatSessionAsMarkdown(
  session: { title?: string; scopeLabel?: string | null; updatedAt?: string },
  messages: Array<{
    role: 'user' | 'assistant'
    content: string
    citations?: Array<{ anchor?: string; title?: string; url?: string }>
    engine?: string | null
  }>,
): string {
  const title = (session.title || '知识库问答记录').trim()
  const lines: string[] = [`# ${title}`, '']
  const meta: string[] = []
  if (session.scopeLabel) meta.push(`- 范围：${session.scopeLabel}`)
  meta.push(`- 导出时间：${new Date().toISOString().slice(0, 19).replace('T', ' ')}`)
  meta.push(`- 消息数：${messages.length}`)
  lines.push(...meta, '')

  let turnIdx = 0
  for (const m of messages) {
    if (m.role === 'user') {
      turnIdx += 1
      lines.push(`## Q${turnIdx}：用户提问`, '', m.content.trim(), '')
    } else {
      const eng = m.engine ? `（${m.engine}）` : ''
      lines.push(`### 助手回答${eng}`, '', m.content.trim(), '')
      if (m.citations && m.citations.length > 0) {
        lines.push('**引用来源**', '')
        for (const c of m.citations) {
          const label = [c.anchor, c.title].filter(Boolean).join(' ') || '引用'
          lines.push(c.url ? `- [${label}](${c.url})` : `- ${label}`)
        }
        lines.push('')
      }
    }
  }
  return lines.join('\n').trim() + '\n'
}
