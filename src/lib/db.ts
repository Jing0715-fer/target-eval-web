import { PrismaClient } from '@prisma/client'

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
  __dbWalReady?: Promise<unknown>
}

export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.PRISMA_LOG_QUERIES === '1' ? ['query', 'warn', 'error'] : ['error'],
  })

// v2.103+：SQLite 性能与并发 PRAGMA 一次性初始化：
// - WAL：读写不互斥，避免并发查询与后台同步互相阻塞
// - synchronous=NORMAL：WAL 模式下安全且写入提速 2–5x
// - cache_size=-32000：32MB 页缓存，大幅降低 Windows 磁盘随机读
// - temp_store=MEMORY：GROUP BY / ORDER BY / FTS5 临时表驻留内存
// - busy_timeout=5000：短暂锁竞争自动等待而非立刻抛 SQLITE_BUSY
globalForPrisma.__dbWalReady ??= (async () => {
  const pragmas = [
    'PRAGMA journal_mode=WAL',
    'PRAGMA synchronous=NORMAL',
    'PRAGMA cache_size=-32000',
    'PRAGMA temp_store=MEMORY',
    'PRAGMA busy_timeout=5000',
  ]
  for (const sql of pragmas) {
    await db.$queryRawUnsafe(sql).catch(() => undefined)
  }
})()

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = db
