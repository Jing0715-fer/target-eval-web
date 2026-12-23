/**
 * 隔离临时 SQLite 集成测试运行器：
 * 1. 在系统临时目录创建一次性 SQLite 文件（不触碰项目 db/*.db）
 * 2. 通过 prisma db push --skip-generate 初始化最新 schema
 * 3. 执行 bun test tests/integration
 * 4. 无论成功或失败均自动清理临时数据库文件
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'target-eval-it-'))
const dbFile = path.join(tmpDir, 'test.db')
const databaseUrl = `file:${dbFile.replace(/\\/g, '/')}`

const env = {
  ...process.env,
  DATABASE_URL: databaseUrl,
  NODE_ENV: 'test',
}

function run(cmd, args) {
  const res = spawnSync(cmd, args, {
    stdio: 'inherit',
    env,
    shell: process.platform === 'win32',
  })
  return res.status ?? 1
}

let exitCode = 1
try {
  console.log(`[integration] 临时数据库: ${dbFile}`)
  const pushCode = run('bun', ['x', 'prisma', 'db', 'push', '--skip-generate', '--accept-data-loss'])
  if (pushCode !== 0) {
    exitCode = pushCode
  } else {
    exitCode = run('bun', ['test', 'tests/integration'])
  }
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true })
  console.log(`[integration] 已清理临时目录: ${tmpDir}`)
}

process.exit(exitCode)
