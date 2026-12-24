/**
 * SQLite WAL 安全热备份（VACUUM INTO）+ Raw Data Lake 打包归档 + SHA-256 完整性校验（Phase 21C）。
 *
 * 为什么使用 VACUUM INTO：
 * - 项目 SQLite 运行在 WAL 模式下，直接拷贝 db 文件可能遗漏尚未 checkpoint 的 WAL 页；
 * - SQLite 原生 `VACUUM INTO '<path>'` 可在不阻塞在线读写的前提下，生成事务一致、
 *   已碎片整理的单文件快照（`db/backups/backup_YYYYMMDD_HHmmss/targeteval.db`）。
 * - 可选同步将 `db/kb/raw/` 打包为 `raw-lake.tar.gz`，计算 SHA-256 指纹并写入 `manifest.json` 便于核验与迁移。
 */
import * as crypto from 'node:crypto'
import * as fsSync from 'node:fs'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { db } from '@/lib/db'
import { getKbStats } from './query'

const execFileAsync = promisify(execFile)

const BACKUPS_ROOT = path.join(process.cwd(), 'db', 'backups')
const RAW_LAKE_ROOT = path.join(process.cwd(), 'db', 'kb', 'raw')
const BACKUP_NAME_RE = /^backup_\d{8}_\d{6}$/
const SQLITE_MAGIC = Buffer.from('SQLite format 3\0', 'ascii')

/** 保留最近备份份数上限（默认 10 份；设 KB_MAX_BACKUPS=0 表示不自动淘汰旧备份） */
const MAX_BACKUPS = (() => {
  const raw = process.env.KB_MAX_BACKUPS
  if (raw !== undefined && raw.trim() !== '') {
    const n = Number(raw)
    if (Number.isFinite(n) && n >= 0) return Math.floor(n)
  }
  return 10
})()

export interface BackupManifest {
  name: string
  createdAt: string
  dbFile: string
  dbBytes: number
  dbSha256?: string
  rawArchiveFile: string | null
  rawArchiveBytes: number
  rawArchiveSha256?: string | null
  kbCounts: Record<string, number>
  lastVerifiedAt?: string
  lastVerifyOk?: boolean
}

export type ChecksumStatus = 'matched' | 'mismatch' | 'legacy_unhashed' | 'missing' | 'skipped'

export interface BackupVerificationResult {
  name: string
  ok: boolean
  verifiedAt: string
  dbExists: boolean
  dbBytes: number
  sqliteHeaderValid: boolean
  sqlitePageSize: number | null
  dbChecksumStatus: ChecksumStatus
  expectedDbSha256: string | null
  actualDbSha256: string | null
  rawChecksumStatus: ChecksumStatus
  issues: string[]
}

function formatStamp(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

/** 校验 SQLite 3 文件头魔数（前 16 字节必须为 "SQLite format 3\0"） */
export function isValidSqliteHeader(headerBytes: Uint8Array): boolean {
  if (headerBytes.length < SQLITE_MAGIC.length) return false
  for (let i = 0; i < SQLITE_MAGIC.length; i++) {
    if (headerBytes[i] !== SQLITE_MAGIC[i]) return false
  }
  return true
}

/** 解析 SQLite 3 文件头第 16-17 字节的大端页大小（512..65536 的 2 的幂，1 表示 65536） */
export function parseSqlitePageSize(headerBytes: Uint8Array): number | null {
  if (headerBytes.length < 18) return null
  const raw = (headerBytes[16] << 8) | headerBytes[17]
  const pageSize = raw === 1 ? 65536 : raw
  if (pageSize < 512 || pageSize > 65536) return null
  return (pageSize & (pageSize - 1)) === 0 ? pageSize : null
}

/** 流式计算本地文件 SHA-256（大文件内存安全） */
export function sha256File(absPath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256')
    const stream = fsSync.createReadStream(absPath)
    stream.on('data', chunk => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', () => resolve(hash.digest('hex')))
  })
}

export function resolveBackupFilePath(backupName: string, kind: 'db' | 'raw'): string | null {
  if (!BACKUP_NAME_RE.test(backupName)) return null
  const fileName = kind === 'db' ? 'targeteval.db' : 'raw-lake.tar.gz'
  return path.join(BACKUPS_ROOT, backupName, fileName)
}

/** 执行一次事务一致的 SQLite 热备份（VACUUM INTO），计算 SHA-256 并可选打包 Raw Data Lake */
export async function createHotBackup(opts: { includeRawLake?: boolean } = {}): Promise<BackupManifest> {
  await fs.mkdir(BACKUPS_ROOT, { recursive: true })
  const name = `backup_${formatStamp()}`
  const dir = path.join(BACKUPS_ROOT, name)
  await fs.mkdir(dir, { recursive: true })

  const dbPath = path.join(dir, 'targeteval.db')
  // SQLite VACUUM INTO 需要单引号转义绝对路径（目标文件必须尚不存在）
  const escaped = dbPath.replace(/'/g, "''")
  await db.$executeRawUnsafe(`VACUUM INTO '${escaped}'`)
  const dbStat = await fs.stat(dbPath)
  const dbSha256 = await sha256File(dbPath)

  let rawArchiveFile: string | null = null
  let rawArchiveBytes = 0
  let rawArchiveSha256: string | null = null
  if (opts.includeRawLake !== false) {
    try {
      const rawExists = await fs.stat(RAW_LAKE_ROOT).then(s => s.isDirectory()).catch(() => false)
      if (rawExists) {
        const tarPath = path.join(dir, 'raw-lake.tar.gz')
        await execFileAsync('tar', ['-czf', tarPath, '-C', path.dirname(RAW_LAKE_ROOT), path.basename(RAW_LAKE_ROOT)], {
          timeout: 60_000,
        })
        const tarStat = await fs.stat(tarPath)
        rawArchiveFile = 'raw-lake.tar.gz'
        rawArchiveBytes = tarStat.size
        rawArchiveSha256 = await sha256File(tarPath)
      }
    } catch {
      /* 极简容器无 tar 命令或目录为空时静默跳过，保留 SQLite 热备份 */
    }
  }

  const stats = await getKbStats().catch(() => null)
  const manifest: BackupManifest = {
    name,
    createdAt: new Date().toISOString(),
    dbFile: 'targeteval.db',
    dbBytes: dbStat.size,
    dbSha256,
    rawArchiveFile,
    rawArchiveBytes,
    rawArchiveSha256,
    kbCounts: stats?.counts ?? {},
  }
  await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf-8')

  // 超出最大备份份数时清理最旧的备份目录（不影响线上数据库与 Raw Lake）
  if (MAX_BACKUPS > 0) {
    const all = await listHotBackups()
    if (all.length > MAX_BACKUPS) {
      for (const old of all.slice(MAX_BACKUPS)) {
        await fs.rm(path.join(BACKUPS_ROOT, old.name), { recursive: true, force: true }).catch(() => undefined)
      }
    }
  }

  return manifest
}

/** 校验指定热备份快照的 SQLite 魔数、页对齐与 SHA-256 指纹，并回写最近校验状态 */
export async function verifyHotBackup(
  backupName: string,
  opts?: { backupsRoot?: string },
): Promise<BackupVerificationResult> {
  const verifiedAt = new Date().toISOString()
  if (!BACKUP_NAME_RE.test(backupName)) {
    return {
      name: backupName,
      ok: false,
      verifiedAt,
      dbExists: false,
      dbBytes: 0,
      sqliteHeaderValid: false,
      sqlitePageSize: null,
      dbChecksumStatus: 'missing',
      expectedDbSha256: null,
      actualDbSha256: null,
      rawChecksumStatus: 'skipped',
      issues: ['非法的备份快照标识'],
    }
  }

  const root = opts?.backupsRoot ?? BACKUPS_ROOT
  const dir = path.join(root, backupName)
  const dbPath = path.join(dir, 'targeteval.db')
  const manifestPath = path.join(dir, 'manifest.json')
  const issues: string[] = []

  let manifest: BackupManifest | null = null
  try {
    const raw = await fs.readFile(manifestPath, 'utf-8')
    manifest = JSON.parse(raw) as BackupManifest
  } catch {
    manifest = null
  }

  const dbStat = await fs.stat(dbPath).catch(() => null)
  if (!dbStat || !dbStat.isFile()) {
    return {
      name: backupName,
      ok: false,
      verifiedAt,
      dbExists: false,
      dbBytes: 0,
      sqliteHeaderValid: false,
      sqlitePageSize: null,
      dbChecksumStatus: 'missing',
      expectedDbSha256: manifest?.dbSha256 ?? null,
      actualDbSha256: null,
      rawChecksumStatus: 'skipped',
      issues: ['备份数据库文件不存在'],
    }
  }

  // 读取前 100 字节校验 SQLite 3 文件头魔数与页对齐
  const fh = await fs.open(dbPath, 'r')
  const headerBuf = Buffer.alloc(100)
  try {
    await fh.read(headerBuf, 0, 100, 0)
  } finally {
    await fh.close()
  }

  const sqliteHeaderValid = isValidSqliteHeader(headerBuf)
  const sqlitePageSize = sqliteHeaderValid ? parseSqlitePageSize(headerBuf) : null
  if (!sqliteHeaderValid) {
    issues.push('SQLite 文件头魔数校验失败（文件可能已损坏）')
  } else if (sqlitePageSize && dbStat.size % sqlitePageSize !== 0) {
    issues.push(`数据库字节数（${dbStat.size}）未按 SQLite 页大小（${sqlitePageSize}B）对齐`)
  }

  const actualDbSha256 = await sha256File(dbPath)
  const expectedDbSha256 = manifest?.dbSha256?.trim() || null
  let dbChecksumStatus: ChecksumStatus = 'legacy_unhashed'
  if (expectedDbSha256) {
    if (actualDbSha256.toLowerCase() === expectedDbSha256.toLowerCase()) {
      dbChecksumStatus = 'matched'
    } else {
      dbChecksumStatus = 'mismatch'
      issues.push('SQLite 快照 SHA-256 与 manifest 记录不一致（可能发生磁盘损坏或篡改）')
    }
  }

  let rawChecksumStatus: ChecksumStatus = 'skipped'
  if (manifest?.rawArchiveFile) {
    const rawPath = path.join(dir, path.basename(manifest.rawArchiveFile))
    const rawStat = await fs.stat(rawPath).catch(() => null)
    if (!rawStat || !rawStat.isFile()) {
      rawChecksumStatus = 'missing'
      issues.push('Raw Lake 归档文件缺失')
    } else if (manifest.rawArchiveSha256) {
      const actualRaw = await sha256File(rawPath)
      if (actualRaw.toLowerCase() === manifest.rawArchiveSha256.toLowerCase()) {
        rawChecksumStatus = 'matched'
      } else {
        rawChecksumStatus = 'mismatch'
        issues.push('Raw Lake 归档 SHA-256 校验失败')
      }
    } else {
      rawChecksumStatus = 'legacy_unhashed'
    }
  }

  const ok = issues.length === 0

  if (manifest) {
    const updated: BackupManifest = {
      ...manifest,
      lastVerifiedAt: verifiedAt,
      lastVerifyOk: ok,
    }
    await fs.writeFile(manifestPath, JSON.stringify(updated, null, 2), 'utf-8').catch(() => undefined)
  }

  return {
    name: backupName,
    ok,
    verifiedAt,
    dbExists: true,
    dbBytes: dbStat.size,
    sqliteHeaderValid,
    sqlitePageSize,
    dbChecksumStatus,
    expectedDbSha256,
    actualDbSha256,
    rawChecksumStatus,
    issues,
  }
}

/** 列出所有本地热备份（最新在前） */
export async function listHotBackups(): Promise<BackupManifest[]> {
  try {
    const entries = await fs.readdir(BACKUPS_ROOT, { withFileTypes: true })
    const dirs = entries
      .filter(e => e.isDirectory() && BACKUP_NAME_RE.test(e.name))
      .map(e => e.name)
      .sort()
      .reverse()

    const out: BackupManifest[] = []
    for (const name of dirs) {
      try {
        const raw = await fs.readFile(path.join(BACKUPS_ROOT, name, 'manifest.json'), 'utf-8')
        out.push(JSON.parse(raw) as BackupManifest)
      } catch {
        const st = await fs.stat(path.join(BACKUPS_ROOT, name, 'targeteval.db')).catch(() => null)
        if (st) {
          out.push({
            name,
            createdAt: st.mtime.toISOString(),
            dbFile: 'targeteval.db',
            dbBytes: st.size,
            rawArchiveFile: null,
            rawArchiveBytes: 0,
            kbCounts: {},
          })
        }
      }
    }
    return out
  } catch {
    return []
  }
}
