/**
 * 知识库扩展数据源通用工具：幂等切片入库（含 FTS5 同步与可选 Embedding）+ 安全 HTTP 请求。
 */
import { createHash } from 'node:crypto'
import { db } from '@/lib/db'
import { ensureKbSchema } from './schema-init'

export const KB_USER_AGENT = 'target-eval-web/1.0 (structural-biology-kb)'

export function sha32(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 32)
}

export function safeJson<T>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback
  try { return JSON.parse(s) as T } catch { return fallback }
}

export async function fetchJsonSafe<T = unknown>(
  url: string,
  init?: RequestInit & { timeoutMs?: number },
): Promise<T | null> {
  const { timeoutMs = 15_000, ...rest } = init ?? {}
  try {
    const res = await fetch(url, {
      ...rest,
      headers: {
        'User-Agent': KB_USER_AGENT,
        Accept: 'application/json',
        ...(rest.headers ?? {}),
      },
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!res.ok) return null
    return await res.json() as T
  } catch {
    return null
  }
}

export async function fetchTextSafe(
  url: string,
  init?: RequestInit & { timeoutMs?: number },
): Promise<string | null> {
  const { timeoutMs = 15_000, ...rest } = init ?? {}
  try {
    const res = await fetch(url, {
      ...rest,
      headers: {
        'User-Agent': KB_USER_AGENT,
        ...(rest.headers ?? {}),
      },
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!res.ok) return null
    return await res.text()
  } catch {
    return null
  }
}

export interface UpsertChunkInput {
  id: string
  targetId: string | null
  entityType: string
  entityId: string
  sourceType: string
  section?: string | null
  citationAnchor: string
  title: string
  content: string
  metadata?: Record<string, unknown>
}

/** 幂等写入单个 KbChunk 并同步 FTS5 虚表与可选向量 */
export async function upsertSingleKbChunk(input: UpsertChunkInput): Promise<boolean> {
  const { fts5 } = await ensureKbSchema()
  const content = input.content.trim()
  if (!content) return false
  const contentSha = sha32(`${input.title}\n${content}`)
  const existing = await db.kbChunk.findUnique({
    where: { id: input.id },
    select: { contentSha: true },
  })
  if (existing?.contentSha === contentSha) return false

  let embeddingJson: string | null = null
  let embeddingModel: string | null = null
  if (process.env.KB_EMBEDDING_BASE_URL?.trim() && process.env.KB_EMBEDDING_MODEL?.trim()) {
    const { computeEmbeddingsIfConfigured } = await import('./ingest')
    const emb = await computeEmbeddingsIfConfigured([`${input.title}\n${content.slice(0, 2000)}`])
    if (emb?.vectors[0]) {
      embeddingJson = JSON.stringify(emb.vectors[0])
      embeddingModel = emb.model
    }
  }

  await db.kbChunk.upsert({
    where: { id: input.id },
    create: {
      id: input.id,
      targetId: input.targetId,
      entityType: input.entityType,
      entityId: input.entityId,
      sourceType: input.sourceType,
      section: input.section ?? null,
      citationAnchor: input.citationAnchor,
      title: input.title,
      content,
      metadataJson: input.metadata ? JSON.stringify(input.metadata) : null,
      embeddingJson,
      embeddingModel,
      contentSha,
    },
    update: {
      targetId: input.targetId,
      title: input.title,
      content,
      metadataJson: input.metadata ? JSON.stringify(input.metadata) : null,
      embeddingJson,
      embeddingModel,
      contentSha,
    },
  })

  if (fts5) {
    try {
      await db.$executeRawUnsafe(`DELETE FROM "KbChunkFts" WHERE "chunkId" = ?`, input.id)
      await db.$executeRawUnsafe(
        `INSERT INTO "KbChunkFts" ("chunkId", "targetId", "sourceType", "citationAnchor", "title", "content") VALUES (?, ?, ?, ?, ?, ?)`,
        input.id,
        input.targetId ?? '',
        input.sourceType,
        input.citationAnchor,
        input.title,
        content,
      )
    } catch { /* ignore FTS sync failure */ }
  }
  return true
}
