#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * production standalone 产物修补
 *
 * 目的：确保 .next/standalone/server.js 始终直连项目根目录的持久化 SQLite 数据库
 * （db/custom.db），绝不复制数据库副本到 .next/standalone/db/，避免每次
 * `bun run build` 清空 .next/standalone 时覆盖/丢失运行期新增的项目与评估记录。
 */
const path = require('path')
const fs = require('fs')

const root = __dirname ? path.join(__dirname, '..') : process.cwd()
const standaloneDir = path.join(root, '.next', 'standalone')
const serverJs = path.join(standaloneDir, 'server.js')

if (!fs.existsSync(serverJs)) {
  console.error('patch-standalone: .next/standalone/server.js not found, skip')
  process.exit(0)
}

// 1. 清理历史残留的 .next/standalone/db/custom.db 副本（防止误读旧副本）
const staleStandaloneDb = path.join(standaloneDir, 'db', 'custom.db')
if (fs.existsSync(staleStandaloneDb)) {
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    try {
      fs.rmSync(staleStandaloneDb + suffix, { force: true })
    } catch {
      /* ignore */
    }
  }
  console.log('patch-standalone: removed stale .next/standalone/db/custom.db copy')
}

// 2. 注入 DATABASE_URL 动态解析（幂等，优先保留有效外部环境变量，否则指向项目根目录 db/custom.db）
const INJECT_MARK = '__PATCHED_DATABASE_URL_V2__'
let code = fs.readFileSync(serverJs, 'utf8')
if (!code.includes(INJECT_MARK)) {
  const inject = `/* ${INJECT_MARK} */
;(function () {
  const __path = require('path');
  const __fs = require('fs');
  const __toFileUrl = (p) => 'file:' + p.replace(/\\\\/g, '/');
  const __cur = process.env.DATABASE_URL || '';
  const __curPath = __cur.startsWith('file:') ? __cur.slice(5) : '';
  if (__curPath && __fs.existsSync(__curPath)) return;
  const __candidates = [
    __path.resolve(__dirname, '..', '..', 'db', 'custom.db'),
    __path.join(process.cwd(), 'db', 'custom.db'),
    __path.join(__dirname, 'db', 'custom.db'),
  ];
  for (const __c of __candidates) {
    if (__fs.existsSync(__c)) {
      process.env.DATABASE_URL = __toFileUrl(__c);
      break;
    }
  }
})();
/* end ${INJECT_MARK} */
`
  code = inject + code
  fs.writeFileSync(serverJs, code)
  console.log('patch-standalone: server.js patched to use persistent root db/custom.db')
} else {
  console.log('patch-standalone: server.js already patched')
}

// 3. standalone/.env 移除旧沙箱 DATABASE_URL，避免覆盖运行时解析
const envFile = path.join(standaloneDir, '.env')
if (fs.existsSync(envFile)) {
  const env = fs
    .readFileSync(envFile, 'utf8')
    .split('\n')
    .filter((l) => !l.startsWith('DATABASE_URL='))
    .join('\n')
  fs.writeFileSync(envFile, env)
  console.log('patch-standalone: standalone/.env DATABASE_URL removed (resolved at runtime)')
}

console.log('patch-standalone: done')
