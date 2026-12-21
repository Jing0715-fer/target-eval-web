#!/usr/bin/env node
/**
 * P5-4：production standalone 产物自动化冒烟脚本。
 *
 * 用法：
 *   bun run smoke:standalone
 *   SMOKE_PORT=4205 node scripts/smoke-standalone.mjs
 *
 * 行为：
 * 1. 校验 .next/standalone/server.js 存在，且 .next/standalone/db/{reports,cache,kb-uploads} 未混入产物；
 * 2. 在独立临时端口（默认 4199，不干扰 3015 dev 与 4015 prod）以项目根目录为 cwd 拉起 standalone 服务；
 * 3. 使用 node:http 探活 5 个核心只读 API（/api/llm/config、/api/agent/metrics、/api/agent/skills、/api/jobs、/api/projects）；
 * 4. 无论通过或失败，finally 中强制清理子进程树，零残留。
 */
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import net from 'node:net'
import { fileURLToPath } from 'node:url'
import { spawn, execFileSync } from 'node:child_process'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const STANDALONE_DIR = path.join(ROOT, '.next', 'standalone')
const SERVER_JS = path.join(STANDALONE_DIR, 'server.js')
const SMOKE_HOST = '127.0.0.1'
const SMOKE_PORT = Number(process.env.SMOKE_PORT || 4199)

function killTree(pid) {
  if (!pid) return
  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
        timeout: 15000,
      })
    } else {
      try {
        process.kill(-pid, 'SIGKILL')
      } catch {
        process.kill(pid, 'SIGKILL')
      }
    }
  } catch {
    /* already exited */
  }
}

function waitForPort(port, timeoutMs = 25000) {
  const deadline = Date.now() + timeoutMs
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const sock = net.connect({ port, host: SMOKE_HOST })
      sock.setTimeout(800)
      sock.once('connect', () => {
        sock.destroy()
        resolve()
      })
      const retry = () => {
        sock.destroy()
        if (Date.now() > deadline) {
          reject(new Error(`standalone 服务在 ${timeoutMs}ms 内未监听端口 ${port}`))
        } else {
          setTimeout(attempt, 350)
        }
      }
      sock.once('error', retry)
      sock.once('timeout', retry)
    }
    attempt()
  })
}

function httpGetJson(reqPath, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: SMOKE_HOST,
        port: SMOKE_PORT,
        path: reqPath,
        method: 'GET',
        timeout: timeoutMs,
      },
      res => {
        const chunks = []
        res.on('data', c => chunks.push(c))
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8')
          let json = null
          try {
            json = JSON.parse(raw)
          } catch {
            json = null
          }
          resolve({ status: res.statusCode ?? 0, json })
        })
      },
    )
    req.on('timeout', () => {
      req.destroy(new Error(`GET ${reqPath} 超时`))
    })
    req.on('error', reject)
    req.end()
  })
}

async function main() {
  console.log('=== Target-Eval Standalone 生产冒烟校验 ===')

  if (!fs.existsSync(SERVER_JS)) {
    console.error(`FAIL: 未找到 ${SERVER_JS}，请先执行 bun run build`)
    process.exit(1)
  }

  for (const sub of ['reports', 'cache', 'kb-uploads']) {
    const leaked = path.join(STANDALONE_DIR, 'db', sub)
    if (fs.existsSync(leaked)) {
      console.error(`FAIL: .next/standalone/db/${sub} 不应存在于打包产物中`)
      process.exit(1)
    }
  }
  console.log('[PASS] standalone 产物瘦身检查：db/{reports,cache,kb-uploads} 未混入')

  const child = spawn(process.execPath, [SERVER_JS], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(SMOKE_PORT),
      HOSTNAME: SMOKE_HOST,
      NODE_ENV: 'production',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })

  let stderrTail = ''
  child.stderr.on('data', chunk => {
    stderrTail = (stderrTail + String(chunk)).slice(-1500)
  })

  try {
    await waitForPort(SMOKE_PORT, 25000)
    console.log(`[PASS] standalone 服务启动监听 ${SMOKE_HOST}:${SMOKE_PORT} (pid=${child.pid})`)

    const endpoints = [
      { path: '/api/llm/config', check: d => d && typeof d === 'object' },
      { path: '/api/agent/metrics?limit=10', check: d => d?.ok === true && Boolean(d?.metrics) },
      { path: '/api/agent/skills', check: d => d?.ok === true && Array.isArray(d?.records) },
      { path: '/api/jobs', check: d => Array.isArray(d) || Array.isArray(d?.jobs) || d?.ok === true },
      { path: '/api/projects', check: d => d?.ok === true && Array.isArray(d?.items) },
    ]

    let failed = 0
    for (const ep of endpoints) {
      const t0 = Date.now()
      try {
        const { status, json } = await httpGetJson(ep.path, 10000)
        const ok = status >= 200 && status < 300 && ep.check(json)
        console.log(`  [${ok ? 'PASS' : 'FAIL'}] GET ${ep.path} -> HTTP ${status} (${Date.now() - t0}ms)`)
        if (!ok) failed += 1
      } catch (err) {
        console.log(`  [FAIL] GET ${ep.path} -> ${err instanceof Error ? err.message : String(err)}`)
        failed += 1
      }
    }

    if (failed > 0) {
      console.error(`\n冒烟失败：${failed}/${endpoints.length} 个探活接口未通过`)
      if (stderrTail.trim()) console.error('stderr tail:\n' + stderrTail.trim())
      process.exitCode = 1
    } else {
      console.log(`\n全部 ${endpoints.length} 项 standalone 冒烟探活通过 (100%)`)
    }
  } catch (err) {
    console.error(`FAIL: ${err instanceof Error ? err.message : String(err)}`)
    if (stderrTail.trim()) console.error('stderr tail:\n' + stderrTail.trim())
    process.exitCode = 1
  } finally {
    killTree(child.pid)
  }
}

void main()
