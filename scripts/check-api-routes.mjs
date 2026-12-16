#!/usr/bin/env node
/**
 * Next.js App Router API 路由合法导出护栏脚本。
 *
 * Next.js 16+ App Router 的 route.ts 只允许导出标准 HTTP 方法与路由段配置常量；
 * 误导出辅助函数/常量会导致 `next build` 类型检查失败。
 */
import fs from 'node:fs'
import path from 'node:path'

const ALLOWED_EXPORTS = new Set([
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
  'runtime',
  'dynamic',
  'revalidate',
  'maxDuration',
  'fetchCache',
  'preferredRegion',
  'dynamicParams',
])

const apiRoot = path.join(process.cwd(), 'src', 'app', 'api')
const violations = []
let routeCount = 0

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      walk(full)
    } else if (entry.isFile() && entry.name === 'route.ts') {
      routeCount++
      const content = fs.readFileSync(full, 'utf-8')
      const re = /^export\s+(?:async\s+)?(?:function|const|let|var|class)\s+(\w+)/gm
      for (const m of content.matchAll(re)) {
        const name = m[1]
        if (!ALLOWED_EXPORTS.has(name)) {
          violations.push({
            file: path.relative(process.cwd(), full),
            exportName: name,
          })
        }
      }
    }
  }
}

if (!fs.existsSync(apiRoot)) {
  console.error('API root not found:', apiRoot)
  process.exit(1)
}

walk(apiRoot)

if (violations.length > 0) {
  console.error('App Router route.ts 非法导出校验失败：')
  for (const v of violations) {
    console.error(`  - ${v.file}: 非法导出 "${v.exportName}"`)
  }
  process.exit(1)
}

console.log(`OK: 已校验 ${routeCount} 个 App Router API 路由，无非法导出。`)
