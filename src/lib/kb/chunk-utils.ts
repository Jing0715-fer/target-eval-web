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

/** 批量幂等写入多个 KbChunk：1 次 findMany 预校验 contentSha，未变更切块零写库开销 */
export async function upsertKbChunksBatch(inputs: UpsertChunkInput[]): Promise<number> {
  const valid = inputs
    .map(inp => ({ ...inp, content: inp.content.trim() }))
    .filter(inp => inp.content.length > 0)
  if (valid.length === 0) return 0

  const { fts5 } = await ensureKbSchema()
  const withSha = valid.map(inp => ({
    ...inp,
    contentSha: sha32(`${inp.title}\n${inp.content}`),
  }))

  const existingRows = await db.kbChunk.findMany({
    where: { id: { in: withSha.map(x => x.id) } },
    select: { id: true, contentSha: true },
  })
  const shaById = new Map(existingRows.map(r => [r.id, r.contentSha]))
  const dirty = withSha.filter(x => shaById.get(x.id) !== x.contentSha)
  if (dirty.length === 0) return 0

  let embModel: string | null = null
  let embVectors: number[][] = []
  if (process.env.KB_EMBEDDING_BASE_URL?.trim() && process.env.KB_EMBEDDING_MODEL?.trim()) {
    const { computeEmbeddingsIfConfigured } = await import('./ingest')
    const emb = await computeEmbeddingsIfConfigured(
      dirty.map(d => `${d.title}\n${d.content.slice(0, 2000)}`),
    )
    if (emb) {
      embModel = emb.model
      embVectors = emb.vectors
    }
  }

  for (let i = 0; i < dirty.length; i++) {
    const item = dirty[i]
    const embeddingJson = embVectors[i] ? JSON.stringify(embVectors[i]) : null
    const embeddingModel = embVectors[i] ? embModel : null
    await db.kbChunk.upsert({
      where: { id: item.id },
      create: {
        id: item.id,
        targetId: item.targetId,
        entityType: item.entityType,
        entityId: item.entityId,
        sourceType: item.sourceType,
        section: item.section ?? null,
        citationAnchor: item.citationAnchor,
        title: item.title,
        content: item.content,
        metadataJson: item.metadata ? JSON.stringify(item.metadata) : null,
        embeddingJson,
        embeddingModel,
        contentSha: item.contentSha,
      },
      update: {
        targetId: item.targetId,
        title: item.title,
        content: item.content,
        metadataJson: item.metadata ? JSON.stringify(item.metadata) : null,
        embeddingJson,
        embeddingModel,
        contentSha: item.contentSha,
      },
    })
  }

  if (fts5) {
    try {
      const dirtyIds = dirty.map(d => d.id)
      await db.$executeRawUnsafe(
        `DELETE FROM "KbChunkFts" WHERE "chunkId" IN (${dirtyIds.map(() => '?').join(',')})`,
        ...dirtyIds,
      )
      for (const item of dirty) {
        await db.$executeRawUnsafe(
          `INSERT INTO "KbChunkFts" ("chunkId", "targetId", "sourceType", "citationAnchor", "title", "content") VALUES (?, ?, ?, ?, ?, ?)`,
          item.id,
          item.targetId ?? '',
          item.sourceType,
          item.citationAnchor,
          item.title,
          item.content,
        )
      }
    } catch { /* ignore FTS sync failure */ }
  }

  return dirty.length
}
