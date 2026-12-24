/**
 * Phase 22C — BeamtimeSlot 参数化 SQLite 持久层（无需 prisma generate 即可运行）
 */
import crypto from 'node:crypto'
import { db } from '@/lib/db'
import { ensureKbSchema } from '@/lib/kb/schema-init'
import type {
  BeamtimeSlotRecord,
  BeamtimeSlotStatus,
  MicroscopeKind,
} from './beamtime-scheduler'

interface RawBeamtimeSlotRow {
  id: string
  microscope: string
  weekStart: string
  hoursAllocated: number
  status: string
  projectId: string | null
  sampleReady: number | boolean
  notes: string | null
  updatedBy: string | null
  createdAt: string | Date
  updatedAt: string | Date
}

function toIso(val: string | Date): string {
  if (val instanceof Date) return val.toISOString()
  const d = new Date(val)
  return Number.isFinite(d.getTime()) ? d.toISOString() : String(val)
}

function mapRow(row: RawBeamtimeSlotRow): BeamtimeSlotRecord {
  return {
    id: row.id,
    microscope: row.microscope === '200kV_Screening' ? '200kV_Screening' : '300kV_Krios',
    weekStart: row.weekStart,
    hoursAllocated: Number(row.hoursAllocated) || 0,
    status: (['planned', 'confirmed', 'released', 'completed'].includes(row.status)
      ? row.status
      : 'planned') as BeamtimeSlotStatus,
    projectId: row.projectId ?? null,
    sampleReady: Boolean(row.sampleReady),
    notes: row.notes ?? null,
    updatedBy: row.updatedBy ?? null,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  }
}

export async function listBeamtimeSlots(opts?: {
  microscope?: string | null
  fromWeek?: string | null
  toWeek?: string | null
  limit?: number
}): Promise<BeamtimeSlotRecord[]> {
  await ensureKbSchema()
  const limit = Math.max(1, Math.min(300, Math.floor(opts?.limit ?? 120)))

  const rows = await db.$queryRaw<RawBeamtimeSlotRow[]>`
    SELECT "id", "microscope", "weekStart", "hoursAllocated", "status", "projectId",
           "sampleReady", "notes", "updatedBy", "createdAt", "updatedAt"
    FROM "BeamtimeSlot"
    ORDER BY "weekStart" ASC, "microscope" ASC, "createdAt" DESC
    LIMIT ${limit}
  `

  let mapped = rows.map(mapRow)
  if (opts?.microscope === '200kV_Screening' || opts?.microscope === '300kV_Krios') {
    mapped = mapped.filter(r => r.microscope === opts.microscope)
  }
  if (opts?.fromWeek) {
    mapped = mapped.filter(r => r.weekStart >= opts.fromWeek!)
  }
  if (opts?.toWeek) {
    mapped = mapped.filter(r => r.weekStart <= opts.toWeek!)
  }

  // Enrich with minimal sanitized project code/name (never clientOrg/clientContact/passcode)
  const projectIds = [...new Set(mapped.map(m => m.projectId).filter((v): v is string => Boolean(v)))]
  if (projectIds.length > 0) {
    const projects = await db.project.findMany({
      where: { id: { in: projectIds } },
      select: { id: true, code: true, geniusCode: true, name: true },
    })
    const pMap = new Map(projects.map(p => [p.id, p]))
    mapped = mapped.map(s => {
      const p = s.projectId ? pMap.get(s.projectId) : undefined
      return {
        ...s,
        projectCode: p ? (p.geniusCode || p.code) : null,
        projectName: p ? p.name : null,
      }
    })
  }

  return mapped
}

export async function getBeamtimeSlotById(id: string): Promise<BeamtimeSlotRecord | null> {
  await ensureKbSchema()
  const rows = await db.$queryRaw<RawBeamtimeSlotRow[]>`
    SELECT "id", "microscope", "weekStart", "hoursAllocated", "status", "projectId",
           "sampleReady", "notes", "updatedBy", "createdAt", "updatedAt"
    FROM "BeamtimeSlot"
    WHERE "id" = ${id}
    LIMIT 1
  `
  return rows[0] ? mapRow(rows[0]) : null
}

export async function createBeamtimeSlot(input: {
  microscope: MicroscopeKind
  weekStart: string
  hoursAllocated: number
  status: BeamtimeSlotStatus
  projectId: string | null
  sampleReady: boolean
  notes: string | null
  updatedBy: string | null
}): Promise<BeamtimeSlotRecord> {
  await ensureKbSchema()
  const id = `bt_${crypto.randomBytes(8).toString('hex')}`
  const now = new Date().toISOString()
  const sampleFlag = input.sampleReady ? 1 : 0

  await db.$executeRaw`
    INSERT INTO "BeamtimeSlot" (
      "id", "microscope", "weekStart", "hoursAllocated", "status", "projectId",
      "sampleReady", "notes", "updatedBy", "createdAt", "updatedAt"
    ) VALUES (
      ${id}, ${input.microscope}, ${input.weekStart}, ${input.hoursAllocated},
      ${input.status}, ${input.projectId}, ${sampleFlag}, ${input.notes},
      ${input.updatedBy}, ${now}, ${now}
    )
  `

  return {
    id,
    microscope: input.microscope,
    weekStart: input.weekStart,
    hoursAllocated: input.hoursAllocated,
    status: input.status,
    projectId: input.projectId,
    sampleReady: input.sampleReady,
    notes: input.notes,
    updatedBy: input.updatedBy,
    createdAt: now,
    updatedAt: now,
  }
}

export async function updateBeamtimeSlot(
  id: string,
  patch: {
    status?: BeamtimeSlotStatus
    projectId?: string | null
    sampleReady?: boolean
    notes?: string | null
    updatedBy?: string | null
  },
): Promise<BeamtimeSlotRecord | null> {
  const existing = await getBeamtimeSlotById(id)
  if (!existing) return null

  const nextStatus = patch.status ?? existing.status
  const nextProjectId = patch.projectId !== undefined ? patch.projectId : existing.projectId
  const nextSampleReady = patch.sampleReady !== undefined ? patch.sampleReady : existing.sampleReady
  const nextNotes = patch.notes !== undefined ? patch.notes : existing.notes
  const nextUpdatedBy = patch.updatedBy !== undefined ? patch.updatedBy : existing.updatedBy
  const now = new Date().toISOString()
  const sampleFlag = nextSampleReady ? 1 : 0

  await db.$executeRaw`
    UPDATE "BeamtimeSlot"
    SET "status" = ${nextStatus},
        "projectId" = ${nextProjectId},
        "sampleReady" = ${sampleFlag},
        "notes" = ${nextNotes},
        "updatedBy" = ${nextUpdatedBy},
        "updatedAt" = ${now}
    WHERE "id" = ${id}
  `

  return {
    ...existing,
    status: nextStatus,
    projectId: nextProjectId,
    sampleReady: nextSampleReady,
    notes: nextNotes,
    updatedBy: nextUpdatedBy,
    updatedAt: now,
  }
}
