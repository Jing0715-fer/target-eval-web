/**
 * 意向线索（Lead / CRM）元数据持久化与类型定义。
 *
 * 采用 SQLite 原生列补齐 + 读写封装，确保无论 Prisma Client 是否已重新生成，
 * 线索字段（BD/跟进人、来源、预算、意向概率、下次跟进日期、需求纪要）均可零停机稳定读写。
 */
import { db } from '@/lib/db'
import { LEAD_SOURCES, type ProjectLeadMeta } from './constants'

export { LEAD_SOURCES, type ProjectLeadMeta }

const globalForLeadMeta = globalThis as unknown as {
  __projectLeadMetaColEnsured?: Promise<void> | null
}

export function ensureLeadMetaColumn(): Promise<void> {
  if (!globalForLeadMeta.__projectLeadMetaColEnsured) {
    globalForLeadMeta.__projectLeadMetaColEnsured = (async () => {
      try {
        const cols = await db.$queryRawUnsafe<Array<{ name: string }>>('PRAGMA table_info("Project")')
        if (!cols.some(c => c.name === 'leadMetaJson')) {
          await db.$executeRawUnsafe('ALTER TABLE "Project" ADD COLUMN "leadMetaJson" TEXT')
        }
      } catch {
        // 忽略重复列错误
      }
    })()
  }
  return globalForLeadMeta.__projectLeadMetaColEnsured
}

export function normalizeLeadMeta(raw: Partial<ProjectLeadMeta> | null | undefined): ProjectLeadMeta | null {
  if (!raw || typeof raw !== 'object') return null
  const bdOwner = typeof raw.bdOwner === 'string' && raw.bdOwner.trim() ? raw.bdOwner.trim() : null
  const leadSource = typeof raw.leadSource === 'string' && raw.leadSource.trim() ? raw.leadSource.trim() : null
  const estimatedBudget = typeof raw.estimatedBudget === 'string' && raw.estimatedBudget.trim() ? raw.estimatedBudget.trim() : null
  const nextFollowUpAt = typeof raw.nextFollowUpAt === 'string' && raw.nextFollowUpAt.trim() ? raw.nextFollowUpAt.trim() : null
  const leadNotes = typeof raw.leadNotes === 'string' && raw.leadNotes.trim() ? raw.leadNotes.trim() : null
  let winProbability: number | null = null
  if (typeof raw.winProbability === 'number' && Number.isFinite(raw.winProbability)) {
    winProbability = Math.max(0, Math.min(100, Math.round(raw.winProbability)))
  } else if (typeof raw.winProbability === 'string' && String(raw.winProbability).trim()) {
    const n = Number(raw.winProbability)
    if (Number.isFinite(n)) winProbability = Math.max(0, Math.min(100, Math.round(n)))
  }
  if (!bdOwner && !leadSource && !estimatedBudget && winProbability === null && !nextFollowUpAt && !leadNotes) {
    return null
  }
  return { bdOwner, leadSource, estimatedBudget, winProbability, nextFollowUpAt, leadNotes }
}

export async function readProjectLeadMetaMap(projectIds: string[]): Promise<Map<string, ProjectLeadMeta | null>> {
  const map = new Map<string, ProjectLeadMeta | null>()
  if (projectIds.length === 0) return map
  await ensureLeadMetaColumn()
  const placeholders = projectIds.map(() => '?').join(',')
  const rows = await db.$queryRawUnsafe<Array<{ id: string; leadMetaJson: string | null }>>(
    `SELECT id, leadMetaJson FROM "Project" WHERE id IN (${placeholders})`,
    ...projectIds,
  )
  for (const row of rows) {
    if (!row.leadMetaJson) {
      map.set(row.id, null)
      continue
    }
    try {
      const parsed = JSON.parse(row.leadMetaJson) as ProjectLeadMeta
      map.set(row.id, normalizeLeadMeta(parsed))
    } catch {
      map.set(row.id, null)
    }
  }
  return map
}

export async function readProjectLeadMeta(projectId: string): Promise<ProjectLeadMeta | null> {
  const map = await readProjectLeadMetaMap([projectId])
  return map.get(projectId) ?? null
}

export async function writeProjectLeadMeta(projectId: string, meta: ProjectLeadMeta | null): Promise<void> {
  await ensureLeadMetaColumn()
  const normalized = normalizeLeadMeta(meta)
  const payload = normalized ? JSON.stringify(normalized) : null
  await db.$executeRawUnsafe(
    'UPDATE "Project" SET leadMetaJson = ? WHERE id = ?',
    payload,
    projectId,
  )
}
