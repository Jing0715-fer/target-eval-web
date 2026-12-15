/**
 * SQLite WAL 安全热备份（VACUUM INTO）+ Raw Data Lake 打包归档。
 *
 * 为什么使用 VACUUM INTO：
 * - 项目 SQLite 运行在 WAL 模式下，直接拷贝 db 文件可能遗漏尚未 checkpoint 的 WAL 页；
 * - SQLite 原生 `VACUUM INTO '<path>'` 可在不阻塞在线读写的前提下，生成事务一致、
 *   已碎片整理的单文件快照（`db/backups/backup_YYYYMMDD_HHmmss/targeteval.db`）。
 * - 可选同步将 `db/kb/raw/` 打包为 `raw-lake.tar.gz`，并写入 `manifest.json` 便于核验与迁移。
 */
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
  rawArchiveFile: string | null
  rawArchiveBytes: number
  kbCounts: Record<string, number>
}

function formatStamp(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

export function resolveBackupFilePath(backupName: string, kind: 'db' | 'raw'): string | null {
  if (!BACKUP_NAME_RE.test(backupName)) return null
  const fileName = kind === 'db' ? 'targeteval.db' : 'raw-lake.tar.gz'
  return path.join(BACKUPS_ROOT, backupName, fileName)
}

/** 执行一次事务一致的 SQLite 热备份（VACUUM INTO），可选打包 Raw Data Lake */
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

  let rawArchiveFile: string | null = null
  let rawArchiveBytes = 0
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
    rawArchiveFile,
    rawArchiveBytes,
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
