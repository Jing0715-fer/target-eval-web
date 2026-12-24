/**
 * Phase 20C — 轻量只追加审计日志读写层（SQLite AuditLog 表，参数化查询）
 *
 * 设计原则：
 * 1. 只追加（Append-only），不提供修改或删除接口；
 * 2. 写入前强制经 sanitizeAuditDiff 剥离口令、Token、客户敏感字段与本地路径；
 * 3. 写入异常仅记录 warn 日志，绝不阻断核心业务写链路。
 */
import crypto from 'node:crypto'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { ensureKbSchema } from '@/lib/kb/schema-init'
import { safeJson } from '@/lib/kb/chunk-utils'
import {
  sanitizeAuditDiff,
  type AuditAction,
  type AuditActorType,
  type AuditLogEntry,
} from './audit-log-schema'

export interface RecordAuditEventInput {
  action: AuditAction | string
  resourceType: 'project' | 'center_settings' | 'target' | string
  resourceId: string
  actor?: string | null
  actorType?: AuditActorType
  summary: string
  diff?: Record<string, unknown> | null
}

interface RawAuditRow {
  id: string
  action: string
  resourceType: string
  resourceId: string
  actor: string | null
  actorType: string
  summary: string
  diffJson: string | null
  createdAt: string | Date
}

function toIso(v: string | Date): string {
  if (v instanceof Date) return v.toISOString()
  const parsed = Date.parse(String(v))
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : String(v)
}

export async function recordAuditEvent(input: RecordAuditEventInput): Promise<void> {
  try {
    await ensureKbSchema()
    const id = `aud_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`
    const actor = input.actor?.trim() ? input.actor.trim().slice(0, 80) : null
    const actorType: AuditActorType = input.actorType ?? 'ui'
    const summary = input.summary.trim().slice(0, 400)
    const sanitizedDiff = input.diff ? sanitizeAuditDiff(input.diff) : null
    const diffJson = sanitizedDiff ? JSON.stringify(sanitizedDiff) : null
    const nowIso = new Date().toISOString()

    await db.$executeRaw`
      INSERT INTO "AuditLog" ("id", "action", "resourceType", "resourceId", "actor", "actorType", "summary", "diffJson", "createdAt")
      VALUES (${id}, ${input.action}, ${input.resourceType}, ${input.resourceId}, ${actor}, ${actorType}, ${summary}, ${diffJson}, ${nowIso})
    `
  } catch (err) {
    console.warn('[audit-log] recordAuditEvent failed (non-blocking):', err)
  }
}

export async function listAuditLogs(filter?: {
  resourceId?: string | null
  resourceType?: string | null
  action?: string | null
  actorType?: string | null
  limit?: number
}): Promise<AuditLogEntry[]> {
  await ensureKbSchema()
  const limit = Math.max(1, Math.min(200, Math.floor(filter?.limit ?? 60)))

  const conditions: Prisma.Sql[] = []
  if (filter?.resourceId?.trim()) {
    conditions.push(Prisma.sql`"resourceId" = ${filter.resourceId.trim()}`)
  }
  if (filter?.resourceType?.trim()) {
    conditions.push(Prisma.sql`"resourceType" = ${filter.resourceType.trim()}`)
  }
  if (filter?.action?.trim()) {
    conditions.push(Prisma.sql`"action" = ${filter.action.trim()}`)
  }
  if (filter?.actorType?.trim()) {
    conditions.push(Prisma.sql`"actorType" = ${filter.actorType.trim()}`)
  }

  const whereClause =
    conditions.length > 0
      ? Prisma.sql`WHERE ${Prisma.join(conditions, ' AND ')}`
      : Prisma.empty

  const rows = await db.$queryRaw<RawAuditRow[]>(Prisma.sql`
    SELECT "id", "action", "resourceType", "resourceId", "actor", "actorType", "summary", "diffJson", "createdAt"
    FROM "AuditLog"
    ${whereClause}
    ORDER BY "createdAt" DESC
    LIMIT ${limit}
  `)

  return rows.map(row => ({
    id: row.id,
    action: row.action,
    resourceType: row.resourceType,
    resourceId: row.resourceId,
    actor: row.actor ?? null,
    actorType:
      row.actorType === 'integration' || row.actorType === 'system'
        ? row.actorType
        : 'ui',
    summary: row.summary,
    diff: row.diffJson ? safeJson<Record<string, unknown> | null>(row.diffJson, null) : null,
    createdAt: toIso(row.createdAt),
  }))
}
