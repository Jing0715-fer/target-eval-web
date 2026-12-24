import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import * as crypto from 'node:crypto'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  isValidSqliteHeader,
  parseSqlitePageSize,
  verifyHotBackup,
} from '@/lib/kb/backup'

function buildFakeSqliteBuffer(pageSize = 4096, pages = 2): Buffer {
  const buf = Buffer.alloc(pageSize * pages, 0)
  buf.write('SQLite format 3\0', 0, 'ascii')
  buf.writeUInt16BE(pageSize === 65536 ? 1 : pageSize, 16)
  buf.write('TARGET_EVAL_TEST_PAYLOAD', 120, 'utf8')
  return buf
}

describe('Phase 21C — SQLite hot backup SHA-256 & header integrity verification', () => {
  let tmpRoot = ''

  beforeAll(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'te-backup-verify-'))
  })

  afterAll(async () => {
    if (tmpRoot) {
      await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => undefined)
    }
  })

  test('validates SQLite magic header and page size', () => {
    const valid = buildFakeSqliteBuffer(4096, 1)
    expect(isValidSqliteHeader(valid)).toBe(true)
    expect(parseSqlitePageSize(valid)).toBe(4096)

    const bad = Buffer.from('Not a sqlite file at all', 'utf8')
    expect(isValidSqliteHeader(bad)).toBe(false)
  })

  test('rejects invalid / path-traversal backup names', async () => {
    const res = await verifyHotBackup('../etc/passwd', { backupsRoot: tmpRoot })
    expect(res.ok).toBe(false)
    expect(res.dbExists).toBe(false)
    expect(res.issues[0]).toContain('非法')
  })

  test('passes when SQLite header, page alignment, and SHA-256 all match', async () => {
    const name = 'backup_20261224_200001'
    const dir = path.join(tmpRoot, name)
    await fs.mkdir(dir, { recursive: true })
    const dbBuf = buildFakeSqliteBuffer(4096, 2)
    const dbSha = crypto.createHash('sha256').update(dbBuf).digest('hex')
    await fs.writeFile(path.join(dir, 'targeteval.db'), dbBuf)
    await fs.writeFile(
      path.join(dir, 'manifest.json'),
      JSON.stringify({
        name,
        createdAt: '2026-12-24T12:00:00.000Z',
        dbFile: 'targeteval.db',
        dbBytes: dbBuf.length,
        dbSha256: dbSha,
        rawArchiveFile: null,
        rawArchiveBytes: 0,
        kbCounts: { targets: 12 },
      }),
    )

    const res = await verifyHotBackup(name, { backupsRoot: tmpRoot })
    expect(res.ok).toBe(true)
    expect(res.sqliteHeaderValid).toBe(true)
    expect(res.sqlitePageSize).toBe(4096)
    expect(res.dbChecksumStatus).toBe('matched')
    expect(res.actualDbSha256).toBe(dbSha)
    expect(res.issues).toEqual([])

    const updatedManifest = JSON.parse(await fs.readFile(path.join(dir, 'manifest.json'), 'utf-8')) as {
      lastVerifyOk?: boolean
      lastVerifiedAt?: string
    }
    expect(updatedManifest.lastVerifyOk).toBe(true)
    expect(Boolean(updatedManifest.lastVerifiedAt)).toBe(true)
  })

  test('detects tampering when a single byte is mutated after manifest creation', async () => {
    const name = 'backup_20261224_200002'
    const dir = path.join(tmpRoot, name)
    await fs.mkdir(dir, { recursive: true })
    const dbBuf = buildFakeSqliteBuffer(4096, 1)
    const origSha = crypto.createHash('sha256').update(dbBuf).digest('hex')
    dbBuf[200] ^= 0xff // flip 1 byte
    await fs.writeFile(path.join(dir, 'targeteval.db'), dbBuf)
    await fs.writeFile(
      path.join(dir, 'manifest.json'),
      JSON.stringify({
        name,
        createdAt: '2026-12-24T12:00:00.000Z',
        dbFile: 'targeteval.db',
        dbBytes: dbBuf.length,
        dbSha256: origSha,
        rawArchiveFile: null,
        rawArchiveBytes: 0,
        kbCounts: {},
      }),
    )

    const res = await verifyHotBackup(name, { backupsRoot: tmpRoot })
    expect(res.ok).toBe(false)
    expect(res.sqliteHeaderValid).toBe(true)
    expect(res.dbChecksumStatus).toBe('mismatch')
    expect(res.issues.some(i => i.includes('SHA-256'))).toBe(true)
  })

  test('supports legacy manifest without dbSha256 while still validating SQLite header', async () => {
    const name = 'backup_20261224_200003'
    const dir = path.join(tmpRoot, name)
    await fs.mkdir(dir, { recursive: true })
    const dbBuf = buildFakeSqliteBuffer(4096, 1)
    await fs.writeFile(path.join(dir, 'targeteval.db'), dbBuf)
    await fs.writeFile(
      path.join(dir, 'manifest.json'),
      JSON.stringify({
        name,
        createdAt: '2026-12-20T12:00:00.000Z',
        dbFile: 'targeteval.db',
        dbBytes: dbBuf.length,
        rawArchiveFile: null,
        rawArchiveBytes: 0,
        kbCounts: {},
      }),
    )

    const res = await verifyHotBackup(name, { backupsRoot: tmpRoot })
    expect(res.ok).toBe(true)
    expect(res.dbChecksumStatus).toBe('legacy_unhashed')
    expect(res.actualDbSha256?.length).toBe(64)
  })
})
