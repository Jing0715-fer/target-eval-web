/**
 * Phase 20B — 中心配置持久化读写层（SQLite CenterSetting 表，参数化查询）
 */
import { db } from '@/lib/db'
import { ensureKbSchema } from '@/lib/kb/schema-init'
import { safeJson } from '@/lib/kb/chunk-utils'
import {
  DEFAULT_MICROSCOPE_ROI_CONFIG,
  type MicroscopeRoiConfig,
} from './microscope-roi-advisor'
import {
  CENTER_ROI_CONFIG_KEY,
  normalizeCenterRoiConfig,
} from './center-settings-schema'

export interface CenterRoiConfigRecord {
  config: MicroscopeRoiConfig
  customized: boolean
  updatedAt: string | null
  updatedBy: string | null
}

interface RawCenterSettingRow {
  key: string
  valueJson: string
  updatedBy: string | null
  updatedAt: string | Date | null
}

function toIsoOrNull(v: string | Date | null | undefined): string | null {
  if (!v) return null
  if (v instanceof Date) return v.toISOString()
  const parsed = Date.parse(String(v))
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : String(v)
}

export async function getCenterRoiConfig(): Promise<CenterRoiConfigRecord> {
  await ensureKbSchema()
  const rows = await db.$queryRaw<RawCenterSettingRow[]>`
    SELECT "key", "valueJson", "updatedBy", "updatedAt"
    FROM "CenterSetting"
    WHERE "key" = ${CENTER_ROI_CONFIG_KEY}
    LIMIT 1
  `
  const row = rows[0]
  if (!row) {
    return {
      config: { ...DEFAULT_MICROSCOPE_ROI_CONFIG },
      customized: false,
      updatedAt: null,
      updatedBy: null,
    }
  }
  const parsed = safeJson<Record<string, unknown> | null>(row.valueJson, null)
  return {
    config: normalizeCenterRoiConfig(parsed),
    customized: true,
    updatedAt: toIsoOrNull(row.updatedAt),
    updatedBy: row.updatedBy ?? null,
  }
}

export async function saveCenterRoiConfig(
  config: MicroscopeRoiConfig,
  updatedBy?: string | null,
): Promise<CenterRoiConfigRecord> {
  await ensureKbSchema()
  const normalized = normalizeCenterRoiConfig(config)
  const valueJson = JSON.stringify(normalized)
  const nowIso = new Date().toISOString()
  const actor = updatedBy?.trim() || null

  await db.$executeRaw`
    INSERT INTO "CenterSetting" ("key", "valueJson", "updatedBy", "updatedAt")
    VALUES (${CENTER_ROI_CONFIG_KEY}, ${valueJson}, ${actor}, ${nowIso})
    ON CONFLICT("key") DO UPDATE SET
      "valueJson" = excluded."valueJson",
      "updatedBy" = excluded."updatedBy",
      "updatedAt" = excluded."updatedAt"
  `

  return {
    config: normalized,
    customized: true,
    updatedAt: nowIso,
    updatedBy: actor,
  }
}

export async function resetCenterRoiConfig(): Promise<CenterRoiConfigRecord> {
  await ensureKbSchema()
  await db.$executeRaw`
    DELETE FROM "CenterSetting"
    WHERE "key" = ${CENTER_ROI_CONFIG_KEY}
  `
  return {
    config: { ...DEFAULT_MICROSCOPE_ROI_CONFIG },
    customized: false,
    updatedAt: null,
    updatedBy: null,
  }
}
