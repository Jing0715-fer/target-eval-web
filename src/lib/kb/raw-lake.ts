/**
 * Raw Data Lake — 全量原始元数据归档层（独立于 EvaluationJob 的 30 天 TTL）。
 *
 * 设计要点：
 * - 按 source/entityId 归档上游完整原始 JSON（gzip 压缩存盘，体积缩小 ~80%），
 *   保留 UniProt / RCSB / PDBe / PubMed / BLAST 等全部可获取元数据，避免后续需要
 *   新字段时重复抓取外部 API。
 * - 存储路径：db/kb/raw/{source}/{safeEntityId}.json.gz + 元数据校验（sha256）。
 * - 失败静默：在只读/无状态沙箱环境下写入失败绝不阻塞主评估管线。
 */
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { createHash } from 'node:crypto'
import { gzipSync, gunzipSync } from 'node:zlib'

export type RawLakeSource =
  | 'uniprot'
  | 'rcsb_entry'
  | 'pdbe'
  | 'pubmed'
  | 'pmc_fulltext'
  | 'blast_pdb'
  | 'blast_nr'
  | 'alphafold'
  | 'pubchem'
  | 'chembl'
  | 'emdb'
  | 'pdbe_kb'
  | 'string_ppi'
  | 'europe_pmc'
  | 'open_targets'
  | 'eval_table'
  | 'internal_note'

export interface RawSnapshotEnvelope<T = unknown> {
  source: RawLakeSource
  entityId: string
  fetchedAt: string
  contentSha: string
  payload: T
}

export interface SaveRawResult {
  path: string
  contentSha: string
  bytes: number
}

const RAW_LAKE_ROOT = path.join(process.cwd(), 'db', 'kb', 'raw')

function sanitizeId(id: string): string {
  return id.trim().replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'unknown'
}

export function rawSnapshotPath(source: RawLakeSource, entityId: string): string {
  return path.join(RAW_LAKE_ROOT, source, `${sanitizeId(entityId)}.json.gz`)
}

/** 写入原始快照（gzip 压缩 + SHA-256 去重校验）；只读环境失败返回 null 不抛错 */
export async function saveRawSnapshot<T>(
  source: RawLakeSource,
  entityId: string,
  payload: T,
): Promise<SaveRawResult | null> {
  if (!entityId || payload == null) return null
  try {
    const payloadJson = JSON.stringify(payload)
    const contentSha = createHash('sha256').update(payloadJson).digest('hex').slice(0, 32)
    const envelope: RawSnapshotEnvelope<T> = {
      source,
      entityId,
      fetchedAt: new Date().toISOString(),
      contentSha,
      payload,
    }
    const gz = gzipSync(Buffer.from(JSON.stringify(envelope), 'utf-8'), { level: 6 })
    const filePath = rawSnapshotPath(source, entityId)
    await fs.mkdir(path.dirname(filePath), { recursive: true })
    await fs.writeFile(filePath, gz)
    invalidateRawLakeStatsCache()
    return {
      path: path.relative(process.cwd(), filePath),
      contentSha,
      bytes: gz.length,
    }
  } catch {
    return null
  }
}

/** 读取已归档的原始快照；不存在或损坏返回 null */
export async function loadRawSnapshot<T = unknown>(
  source: RawLakeSource,
  entityId: string,
): Promise<RawSnapshotEnvelope<T> | null> {
  try {
    const filePath = rawSnapshotPath(source, entityId)
    const gz = await fs.readFile(filePath)
    const text = gunzipSync(gz).toString('utf-8')
    return JSON.parse(text) as RawSnapshotEnvelope<T>
  } catch {
    return null
  }
}

type RawLakeStatsResult = {
  totalFiles: number
  totalBytes: number
  bySource: Record<string, { files: number; bytes: number }>
}

const RAW_LAKE_STATS_TTL_MS = 60_000
const globalForRawLake = globalThis as unknown as {
  __rawLakeStatsCache?: { data: RawLakeStatsResult; ts: number } | null
  __rawLakeStatsInflight?: Promise<RawLakeStatsResult> | null
}

export function invalidateRawLakeStatsCache(): void {
  globalForRawLake.__rawLakeStatsCache = null
}

async function computeRawLakeStats(): Promise<RawLakeStatsResult> {
  const bySource: Record<string, { files: number; bytes: number }> = {}
  let totalFiles = 0
  let totalBytes = 0
  try {
    const dirs = await fs.readdir(RAW_LAKE_ROOT, { withFileTypes: true })
    await Promise.all(
      dirs
        .filter(d => d.isDirectory())
        .map(async d => {
          const subDir = path.join(RAW_LAKE_ROOT, d.name)
          const entries = await fs.readdir(subDir, { withFileTypes: true }).catch(() => [])
          const gzFiles = entries.filter(f => f.isFile() && f.name.endsWith('.json.gz'))
          let fCount = 0
          let bCount = 0
          const BATCH = 32
          for (let i = 0; i < gzFiles.length; i += BATCH) {
            const slice = gzFiles.slice(i, i + BATCH)
            const stats = await Promise.all(
              slice.map(f => fs.stat(path.join(subDir, f.name)).catch(() => null)),
            )
            for (const st of stats) {
              if (st) {
                fCount++
                bCount += st.size
              }
            }
          }
          bySource[d.name] = { files: fCount, bytes: bCount }
          totalFiles += fCount
          totalBytes += bCount
        }),
    )
  } catch {
    /* 尚未初始化目录 */
  }
  return { totalFiles, totalBytes, bySource }
}

/** 统计 Raw Data Lake 各数据源归档文件数与总字节数（globalThis 60s 缓存 + 并发 stat，避免跨路由重复扫盘） */
export async function getRawLakeStats(opts?: { force?: boolean }): Promise<RawLakeStatsResult> {
  const now = Date.now()
  if (
    !opts?.force &&
    globalForRawLake.__rawLakeStatsCache &&
    now - globalForRawLake.__rawLakeStatsCache.ts < RAW_LAKE_STATS_TTL_MS
  ) {
    return globalForRawLake.__rawLakeStatsCache.data
  }
  if (globalForRawLake.__rawLakeStatsInflight) return globalForRawLake.__rawLakeStatsInflight
  globalForRawLake.__rawLakeStatsInflight = computeRawLakeStats()
    .then(data => {
      globalForRawLake.__rawLakeStatsCache = { data, ts: Date.now() }
      return data
    })
    .finally(() => {
      globalForRawLake.__rawLakeStatsInflight = null
    })
  return globalForRawLake.__rawLakeStatsInflight
}

/** 列出某数据源在 Raw Data Lake 中所有已归档的实体 ID */
export async function listRawSnapshots(source: RawLakeSource): Promise<string[]> {
  try {
    const dir = path.join(RAW_LAKE_ROOT, source)
    const entries = await fs.readdir(dir, { withFileTypes: true })
    return entries
      .filter(e => e.isFile() && e.name.endsWith('.json.gz'))
      .map(e => e.name.slice(0, -'.json.gz'.length))
      .sort()
  } catch {
    return []
  }
}
