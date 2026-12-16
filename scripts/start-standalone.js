#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * 生产环境入口 —— 启动 Next.js standalone 产物。
 *
 * 为什么不用 `bun .next/standalone/server.js`：
 *   - standalone 的 server.js 需要 DATABASE_URL 才能找到 SQLite 库，而
 *     dashboard 启动子进程时会剥离父进程里的 DATABASE_URL
 *     （见 process-manager.ts 的 sanitizedParentEnv），必须由 dashboard
 *     注入的环境变量显式注入。
 *   - 这里统一处理 PORT / HOSTNAME，缺失时给出安全可用的默认值。
 *
 * Windows / dashboard 场景下的两个关键设计（2026-11-26 修复）：
 *
 *   1. 用「绝对路径」拉起 server.js 子进程。
 *      dashboard 在 Windows 上判断某个进程属于哪个项目，只能看命令行里是否
 *      出现项目绝对路径（/proc/<pid>/cwd 在 Windows 不存在，cwd 恒为空）。
 *      之前 server 与启动脚本跑在同一个进程里，命令行是相对的
 *      `node scripts/start-standalone.js`，dashboard 认不出这是本项目的
 *      残留进程，于是 Start 时不会清理它，旧进程继续占着 4015，
 *      下一次启动直接报 "Port 4015 is already in use"。
 *      现在 server.js 以绝对路径作为子进程启动，命令行里带项目路径，
 *      dashboard 的清理逻辑能准确回收它，端口可以被正常释放/接管。
 *
 *   2. 启动前先回收占用端口的残留实例。
 *      直接执行本脚本（例如手工启动、dashboard 之外的校验流程）时，
 *      若端口已被上一次残留的实例占着，先结束它再绑定，避免 EADDRINUSE。
 *
 * 用法（dashboard 的 production 环境命令）：
 *   node scripts/start-standalone.js
 */
const path = require('path');
const fs = require('fs');
const net = require('net');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const SERVER_JS = path.join(ROOT, '.next', 'standalone', 'server.js');
// 本项目生产环境端口（dashboard 的 production 环境配置的端口）
const DEFAULT_PORT = 4015;
// dashboard 自己占用的端口：绝不绑定，也绝不清理
const DASHBOARD_OWNED_PORTS = new Set([3000, 3100, 3101, 3102, 3103, 3104, 3105]);

// ============================= .env 兜底 =============================

/** 读取一个 env 文件（只做最简解析，够用即可）。 */
function readEnvFile(file) {
  const out = {};
  let raw = '';
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch {
    return out;
  }
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq <= 0) continue;
    const key = t.slice(0, eq).trim();
    let value = t.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key) out[key] = value;
  }
  return out;
}

// 生产环境优先级：.env.production 覆盖 .env
const fileEnv = {
  ...readEnvFile(path.join(ROOT, '.env')),
  ...readEnvFile(path.join(ROOT, '.env.production')),
};

// ============================= 环境变量 =============================

/** PORT 解析：进程环境变量 → 项目 .env → 默认端口；绝不占用 dashboard 的端口。 */
function resolvePort() {
  const raw = process.env.PORT || fileEnv.PORT || String(DEFAULT_PORT);
  let port = parseInt(String(raw), 10);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    console.error(`start-standalone: 无效的 PORT "${raw}"，改用 ${DEFAULT_PORT}`);
    port = DEFAULT_PORT;
  }
  if (DASHBOARD_OWNED_PORTS.has(port)) {
    console.error(`start-standalone: 端口 ${port} 属于 dashboard 自身，改用 ${DEFAULT_PORT}`);
    port = DEFAULT_PORT;
  }
  return port;
}

const PORT = resolvePort();
const HOSTNAME = process.env.HOSTNAME || fileEnv.HOSTNAME || '0.0.0.0';

if (!process.env.DATABASE_URL && fileEnv.DATABASE_URL) {
  process.env.DATABASE_URL = fileEnv.DATABASE_URL;
}
if (!process.env.DATABASE_URL) {
  console.error('start-standalone: DATABASE_URL is not set — the app cannot open its SQLite database.');
}

process.env.PORT = String(PORT);
process.env.HOSTNAME = HOSTNAME;
process.env.NODE_ENV = process.env.NODE_ENV || 'production';

// ============================= 端口占用处理 =============================

/** Windows: netstat 解析出监听该端口的 pid。 */
function portOwnerPids(port) {
  if (process.platform !== 'win32') return [];
  try {
    const out = execFileSync('netstat', ['-ano', '-p', 'tcp'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 10000,
      maxBuffer: 8 * 1024 * 1024,
    });
    const pids = new Set();
    for (const line of out.split(/\r?\n/)) {
      const m = line.trim().match(/^TCP\s+\S+:(\d+)\s+\S+\s+LISTENING\s+(\d+)\s*$/i);
      if (!m) continue;
      if (Number(m[1]) !== port) continue;
      const pid = Number(m[2]);
      if (pid > 0) pids.add(pid);
    }
    return Array.from(pids);
  } catch {
    return [];
  }
}

/** 取进程命令行（wmic 优先，PowerShell 兜底）。 */
function commandLineOf(pid) {
  if (process.platform !== 'win32') return '';
  try {
    const out = execFileSync('wmic', ['process', 'where', `processid=${pid}`, 'get', 'commandline', '/value'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 10000,
      maxBuffer: 4 * 1024 * 1024,
    });
    const m = out.match(/CommandLine=(.*)/i);
    if (m && m[1].trim()) return m[1].trim();
  } catch {
    /* wmic 在新系统上已被移除 → 走 PowerShell */
  }
  try {
    const out = execFileSync(
      'powershell',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}" -ErrorAction SilentlyContinue).CommandLine`,
      ],
      { encoding: 'utf8', windowsHide: true, timeout: 20000, maxBuffer: 4 * 1024 * 1024 }
    );
    return String(out || '').trim();
  } catch {
    return '';
  }
}

/** 结束进程树（Windows: taskkill /T /F）。 */
function killTree(pid) {
  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
        timeout: 20000,
      });
    } else {
      try {
        process.kill(-pid, 'SIGKILL');
      } catch {
        process.kill(pid, 'SIGKILL');
      }
    }
  } catch {
    /* 进程已经退出 */
  }
}

/** 端口是否有监听（TCP connect 探测）。 */
function isPortListening(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: '127.0.0.1' });
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(800);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

/**
 * 回收占用端口的残留实例。
 * 只有「命令行指向本项目」或「就是一个 node/bun 应用进程」的占用者会被结束，
 * 其它系统服务一律不动。
 */
async function releasePort(port) {
  const owners = portOwnerPids(port);
  if (!owners.length) return true;

  console.warn(`start-standalone: 端口 ${port} 已被占用（pid ${owners.join(', ')}），回收残留实例`);
  for (const pid of owners) {
    if (pid === process.pid || pid <= 4) continue;
    const cmd = commandLineOf(pid);
    const lower = cmd.toLowerCase();
    const ours = lower.includes(ROOT.toLowerCase());
    const isApp = !cmd || /\b(node|bun)(\.exe)?\b/i.test(cmd);
    if (!ours && !isApp) {
      console.error(
        `start-standalone: 端口 ${port} 被其它进程占用（pid ${pid}: ${cmd.slice(0, 120)}），不予处理`
      );
      continue;
    }
    console.warn(
      `start-standalone: 结束残留进程 pid ${pid}${cmd ? ` (${cmd.slice(0, 120)})` : ''}`
    );
    killTree(pid);
  }

  for (let i = 0; i < 30; i++) {
    if (!(await isPortListening(port))) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return !(await isPortListening(port));
}

// ============================= 启动 =============================

if (!fs.existsSync(SERVER_JS)) {
  console.error(`start-standalone: ${SERVER_JS} 不存在 —— 请先构建（npm run build）`);
  process.exit(1);
}

(async () => {
  const released = await releasePort(PORT);
  if (!released) {
    console.error(`start-standalone: 端口 ${PORT} 仍被占用，无法启动`);
    process.exit(1);
  }

  console.log(
    `start-standalone: 启动 standalone 产物 → http://${HOSTNAME}:${PORT} (NODE_ENV=${process.env.NODE_ENV})`
  );
  console.log(`start-standalone:   entry=${SERVER_JS}`);

  // 用绝对路径 + 子进程启动：命令行里带项目路径，dashboard 才能把这个进程
  // 识别成本项目的实例并在下次启动前回收它（见文件头说明）。
  const child = spawn(process.execPath, [SERVER_JS], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(PORT),
      HOSTNAME,
      NODE_ENV: process.env.NODE_ENV || 'production',
    },
    stdio: 'inherit',
    windowsHide: true,
  });

  console.log(`start-standalone:   pid=${child.pid}`);

  child.on('error', (err) => {
    console.error(`start-standalone: 启动失败: ${err.message}`);
    process.exit(1);
  });

  child.on('exit', (code, signal) => {
    if (signal) {
      console.error(`start-standalone: 服务进程被信号 ${signal} 终止`);
      process.exit(code == null ? 1 : code);
    }
    console.log(`start-standalone: 服务进程退出（code ${code}）`);
    process.exit(code == null ? 0 : code);
  });

  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(sig, () => {
      console.warn(`start-standalone: 收到 ${sig}，结束服务进程`);
      killTree(child.pid);
      process.exit(0);
    });
  }
})();
