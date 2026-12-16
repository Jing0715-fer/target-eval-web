/**
 * 高性能 ZIP 目录解析与单文件按需解压引擎（直接读取磁盘文件末尾 Central Directory）。
 *
 * 优势：
 * - 不将整个 100MB+ ZIP 读入 JSZip 内存，直接 seek 文件末尾 64KB 解析 EOCD + Central Directory（< 5ms）
 * - 解压单个包内文件时直接按 localHeaderOffset 定位并只解压该文件字节流（< 20ms）
 */
import { promises as fs } from 'node:fs'
import { promisify } from 'node:util'
import { inflateRaw } from 'node:zlib'

const inflateRawAsync = promisify(inflateRaw)
const MAX_UNCOMPRESSED_ENTRY_BYTES = 200 * 1024 * 1024

export interface FastZipEntry {
  path: string
  name: string
  dir: boolean
  size: number
  compressedSize: number
  compressionMethod: number
  localHeaderOffset: number
  ext: string
}

const EOCD_SIG = 0x06054b50
const CD_SIG = 0x02014b50
const LFH_SIG = 0x04034b50

/** 仅读取磁盘 ZIP 文件的 Central Directory，毫秒级列出全部内部文件 */
export async function listZipEntriesFromFile(filePath: string, maxEntries = 600): Promise<{
  totalFiles: number
  entries: FastZipEntry[]
}> {
  const stat = await fs.stat(filePath)
  const fileSize = stat.size
  if (fileSize < 22) throw new Error('ZIP 文件过小或已损坏')

  const fh = await fs.open(filePath, 'r')
  try {
    // 1. 读取末尾最多 66KB 查找 EOCD (0x06054b50)
    const tailLen = Math.min(fileSize, 66_000)
    const tailBuf = Buffer.allocUnsafe(tailLen)
    await fh.read(tailBuf, 0, tailLen, fileSize - tailLen)

    let eocdPos = -1
    for (let i = tailLen - 22; i >= 0; i--) {
      if (tailBuf.readUInt32LE(i) === EOCD_SIG) {
        eocdPos = i
        break
      }
    }
    if (eocdPos < 0) throw new Error('无法定位 ZIP 目录尾记录（可能不是标准 ZIP 或为 ZIP64 分卷）')

    const cdSize = tailBuf.readUInt32LE(eocdPos + 12)
    const cdOffset = tailBuf.readUInt32LE(eocdPos + 16)
    if (cdOffset === 0xffffffff || cdSize === 0xffffffff) {
      throw new Error('暂不支持超过 4GB 的 ZIP64 压缩包在线列目录，请直接下载查看')
    }
    if (cdOffset + cdSize > fileSize) {
      throw new Error('ZIP 中央目录偏移超出文件范围')
    }

    // 2. 仅读取 Central Directory 区域（通常几 KB ~ 几十 KB）
    const cdBuf = Buffer.allocUnsafe(cdSize)
    await fh.read(cdBuf, 0, cdSize, cdOffset)

    const entries: FastZipEntry[] = []
    let totalFiles = 0
    let pos = 0

    while (pos + 46 <= cdSize) {
      if (cdBuf.readUInt32LE(pos) !== CD_SIG) break
      const compressionMethod = cdBuf.readUInt16LE(pos + 10)
      const compressedSize = cdBuf.readUInt32LE(pos + 20)
      const uncompressedSize = cdBuf.readUInt32LE(pos + 24)
      const nameLen = cdBuf.readUInt16LE(pos + 28)
      const extraLen = cdBuf.readUInt16LE(pos + 30)
      const commentLen = cdBuf.readUInt16LE(pos + 32)
      const localHeaderOffset = cdBuf.readUInt32LE(pos + 42)

      const rawName = cdBuf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8')
      pos += 46 + nameLen + extraLen + commentLen

      if (!rawName || rawName.startsWith('__MACOSX/') || rawName.endsWith('.DS_Store')) continue
      const isDir = rawName.endsWith('/')
      if (!isDir) totalFiles++
      if (entries.length >= maxEntries) continue

      const clean = rawName.replace(/\/$/, '')
      const base = clean.split('/').pop() || clean
      const ext = isDir ? '' : (base.split('.').pop() || '').toLowerCase()
      entries.push({
        path: rawName,
        name: base,
        dir: isDir,
        size: uncompressedSize,
        compressedSize,
        compressionMethod,
        localHeaderOffset,
        ext,
      })
    }

    entries.sort((a, b) => {
      if (a.dir !== b.dir) return a.dir ? -1 : 1
      return a.path.localeCompare(b.path)
    })

    return { totalFiles, entries }
  } finally {
    await fh.close()
  }
}

/** 从磁盘 ZIP 文件中按偏移精准定位并只解压单个指定文件（支持 Store=0 与 Deflate=8） */
export async function extractZipEntryFromFile(filePath: string, targetEntryPath: string): Promise<{
  buffer: Buffer
  entry: FastZipEntry
}> {
  const { entries } = await listZipEntriesFromFile(filePath, 10_000)
  const hit = entries.find(e => !e.dir && e.path === targetEntryPath)
  if (!hit) throw new Error('压缩包内未找到指定文件')
  if (hit.compressedSize > 150 * 1024 * 1024 || hit.size > MAX_UNCOMPRESSED_ENTRY_BYTES) {
    throw new Error('压缩包内该单文件解压后超过 200 MB，请下载整个压缩包后本地查看')
  }

  const fh = await fs.open(filePath, 'r')
  try {
    const lfh = Buffer.allocUnsafe(30)
    await fh.read(lfh, 0, 30, hit.localHeaderOffset)
    if (lfh.readUInt32LE(0) !== LFH_SIG) {
      throw new Error('ZIP 本地文件头损坏')
    }
    const lfhNameLen = lfh.readUInt16LE(26)
    const lfhExtraLen = lfh.readUInt16LE(28)
    const dataOffset = hit.localHeaderOffset + 30 + lfhNameLen + lfhExtraLen

    const compBuf = Buffer.allocUnsafe(hit.compressedSize)
    await fh.read(compBuf, 0, hit.compressedSize, dataOffset)

    if (hit.compressionMethod === 0) {
      return { buffer: compBuf, entry: hit }
    }
    if (hit.compressionMethod === 8) {
      const inflated = await inflateRawAsync(compBuf, { maxOutputLength: MAX_UNCOMPRESSED_ENTRY_BYTES })
      return { buffer: inflated, entry: hit }
    }
    throw new Error(`不支持的 ZIP 压缩方式 (${hit.compressionMethod})，请下载后本地解压`)
  } finally {
    await fh.close()
  }
}
