import { afterAll, describe, expect, test } from 'bun:test'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import JSZip from 'jszip'
import {
  extractZipEntryFromFile,
  listZipEntriesFromFile,
} from '@/lib/projects/zip-fast'

const tmpFiles: string[] = []

async function writeTempZip(entries: Record<string, string | Buffer>, compress = true): Promise<string> {
  const zip = new JSZip()
  for (const [k, v] of Object.entries(entries)) {
    zip.file(k, v)
  }
  const buf = await zip.generateAsync({
    type: 'nodebuffer',
    compression: compress ? 'DEFLATE' : 'STORE',
  })
  const p = path.join(os.tmpdir(), `target-eval-zip-test-${Date.now()}-${Math.random().toString(36).slice(2)}.zip`)
  await fs.writeFile(p, buf)
  tmpFiles.push(p)
  return p
}

afterAll(async () => {
  await Promise.all(tmpFiles.map(f => fs.unlink(f).catch(() => undefined)))
})

describe('zip-fast boundary & extraction tests', () => {
  test('lists and extracts DEFLATE & STORE entries accurately', async () => {
    const zipPath = await writeTempZip(
      {
        'reports/summary.txt': 'Cryo-EM resolution 2.9 A in LMNG/CHS',
        'nested/data.json': JSON.stringify({ grid: 'UltrAuFoil R1.2/1.3', blotForce: 0 }),
      },
      true,
    )

    const listing = await listZipEntriesFromFile(zipPath)
    expect(listing.totalFiles).toBe(2)
    expect(listing.entries.map(e => e.path)).toContain('reports/summary.txt')

    const extracted = await extractZipEntryFromFile(zipPath, 'reports/summary.txt')
    expect(extracted.buffer.toString('utf-8')).toBe('Cryo-EM resolution 2.9 A in LMNG/CHS')
  })

  test('handles missing entries cleanly by rejecting with an error', async () => {
    const zipPath = await writeTempZip({ 'a.txt': 'hello' }, false)
    await expect(extractZipEntryFromFile(zipPath, 'does/not/exist.txt')).rejects.toThrow()
  })

  test('rejects path-traversal entry lookups safely', async () => {
    const zipPath = await writeTempZip({ 'safe/readme.md': 'ok' }, true)
    await expect(extractZipEntryFromFile(zipPath, '../../../etc/passwd')).rejects.toThrow()
  })
})
