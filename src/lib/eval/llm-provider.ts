/**
 * LLM 分析引擎供应商层 — 多供应商统一调用 + 配置持久化 + 模型列表获取。
 *
 * 协议支持：
 *  - zai        内置 z-ai-web-dev-sdk（默认，无需配置）
 *  - openai     OpenAI 兼容 chat/completions（OpenAI/DeepSeek/Qwen/GLM/Kimi/豆包/xAI/OpenRouter/Ollama/MiniMax/自定义）
 *  - anthropic  Anthropic Messages API（x-api-key + anthropic-version）
 *  - google     Google Gemini generateContent（x-goog-api-key）
 *
 * 内存策略：v2.19 起引擎配置完全用户本地化 — 评估请求内联携带（AsyncLocalStorage
 * 请求作用域覆写），服务端不再持久化任何 Key；历史 SQLite 存量配置惰性清除。
 * 模型列表响应截断 ≤300 条，防超大响应。
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { db } from '@/lib/db'

// ─── 供应商注册表 ─────────────────────────────────────────────────────────────

export type ProviderProtocol = 'zai' | 'openai' | 'anthropic' | 'google'

export type ProviderKey =
  | 'builtin' | 'openai' | 'anthropic' | 'google' | 'deepseek' | 'qwen'
  | 'zhipu' | 'moonshot' | 'minimax' | 'minimax-intl' | 'minimax-legacy' | 'doubao' | 'xai'
  | 'openrouter' | 'ollama' | 'custom'

export interface ProviderMeta {
  key: ProviderKey
  label: string
  /** 中文名/说明 */
  hint: string
  protocol: ProviderProtocol
  baseUrl: string
  /** chat 端点相对路径（openai 协议） */
  chatPath: string
  /** 模型列表端点相对路径；空串 = 不支持自动获取 */
  modelsPath: string
  needsKey: boolean
  defaultModel?: string
  modelsNote?: string
}

export const PROVIDERS: ProviderMeta[] = [
  { key: 'builtin', label: 'Z.ai GLM（内置）', hint: '默认引擎，开箱即用，无需 API Key', protocol: 'zai', baseUrl: '', chatPath: '', modelsPath: '', needsKey: false, defaultModel: 'glm-4.6' },
  { key: 'openai', label: 'OpenAI', hint: 'GPT-4o / GPT-4.1 / o3 等', protocol: 'openai', baseUrl: 'https://api.openai.com/v1', chatPath: '/chat/completions', modelsPath: '/models', needsKey: true, defaultModel: 'gpt-4o' },
  { key: 'anthropic', label: 'Anthropic', hint: 'Claude Opus / Sonnet / Haiku', protocol: 'anthropic', baseUrl: 'https://api.anthropic.com', chatPath: '/v1/messages', modelsPath: '/v1/models', needsKey: true, defaultModel: 'claude-sonnet-4-20250514' },
  { key: 'google', label: 'Google Gemini', hint: 'Gemini 2.5 Pro / Flash', protocol: 'google', baseUrl: 'https://generativelanguage.googleapis.com', chatPath: '/v1beta/models', modelsPath: '/v1beta/models', needsKey: true, defaultModel: 'gemini-2.5-flash' },
  { key: 'deepseek', label: 'DeepSeek', hint: 'DeepSeek-V3 / R1（深度求索）', protocol: 'openai', baseUrl: 'https://api.deepseek.com/v1', chatPath: '/chat/completions', modelsPath: '/models', needsKey: true, defaultModel: 'deepseek-chat' },
  { key: 'qwen', label: '通义千问', hint: '阿里云百炼 DashScope 兼容模式', protocol: 'openai', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', chatPath: '/chat/completions', modelsPath: '/models', needsKey: true, defaultModel: 'qwen-plus' },
  { key: 'zhipu', label: '智谱 GLM', hint: 'GLM-4.5 / GLM-4-Plus（BigModel）', protocol: 'openai', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', chatPath: '/chat/completions', modelsPath: '/models', needsKey: true, defaultModel: 'glm-4-plus' },
  { key: 'moonshot', label: '月之暗面 Kimi', hint: 'Kimi k2 / moonshot-v1 系列', protocol: 'openai', baseUrl: 'https://api.moonshot.cn/v1', chatPath: '/chat/completions', modelsPath: '/models', needsKey: true, defaultModel: 'kimi-k2-0711-preview' },
  // v2.20.1：MiniMax 三端点分立（v2.20 误切端点的纠偏）——国内/国际两平台 Key 不通用：
  //  - api.minimax.cn/v1  国内新端点（platform.minimax.cn 文档），MiniMax-M3.1-Flash /
  //    M3 所在，国内 Key 在此鉴权。v2.20 曾把主条目切到 api.minimax.io（国际端点），
  //    国内 Key 打过去 = HTTP 401 "invalid api key (2049)"（用户实测报错）。
  //  - api.minimax.io/v1  国际端点（platform.minimax.io 文档），需国际 Key，独立条目。
  //  - api.minimaxi.com  旧国内端点（chatcompletion_v2），只服务 M2.x 系列 ——
  //    「模型列表只显示到 M2.7」的原始根因（/v1/models 列表仅含 M2.x）。
  { key: 'minimax', label: 'MiniMax（国内）', hint: 'MiniMax-M3.1-Flash / M3 · api.minimax.cn（国内 Key）', protocol: 'openai', baseUrl: 'https://api.minimax.cn/v1', chatPath: '/chat/completions', modelsPath: '/models', needsKey: true, defaultModel: 'MiniMax-M3.1-Flash' },
  { key: 'minimax-intl', label: 'MiniMax 国际版', hint: 'MiniMax-M3.1-Flash / M3 · api.minimax.io（国际 Key，与国内不通用）', protocol: 'openai', baseUrl: 'https://api.minimax.io/v1', chatPath: '/chat/completions', modelsPath: '/models', needsKey: true, defaultModel: 'MiniMax-M3.1-Flash' },
  { key: 'minimax-legacy', label: 'MiniMax 旧版 API', hint: '旧 chatcompletion_v2：MiniMax-M2.7 / M2.5 / M2.1（api.minimaxi.com）', protocol: 'openai', baseUrl: 'https://api.minimaxi.com', chatPath: '/v1/text/chatcompletion_v2', modelsPath: '/v1/models', needsKey: true, defaultModel: 'MiniMax-M2.7' },
  { key: 'doubao', label: '火山方舟 豆包', hint: 'Doubao / Ark endpoint 模型', protocol: 'openai', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', chatPath: '/chat/completions', modelsPath: '/models', needsKey: true, defaultModel: 'doubao-seed-1-6-250615' },
  { key: 'xai', label: 'xAI Grok', hint: 'Grok 4 / Grok 3', protocol: 'openai', baseUrl: 'https://api.x.ai/v1', chatPath: '/chat/completions', modelsPath: '/models', needsKey: true, defaultModel: 'grok-3' },
  { key: 'openrouter', label: 'OpenRouter', hint: '聚合 400+ 模型（含免费档）', protocol: 'openai', baseUrl: 'https://openrouter.ai/api/v1', chatPath: '/chat/completions', modelsPath: '/models', needsKey: false, defaultModel: 'openai/gpt-4o-mini' },
  { key: 'ollama', label: 'Ollama 本地', hint: '本地部署模型（无需 Key）', protocol: 'openai', baseUrl: 'http://localhost:11434/v1', chatPath: '/chat/completions', modelsPath: '/models', needsKey: false, defaultModel: 'qwen3:8b' },
  { key: 'custom', label: '自定义', hint: '任意 OpenAI 兼容端点（vLLM/LM Studio/网关…）', protocol: 'openai', baseUrl: '', chatPath: '/chat/completions', modelsPath: '/models', needsKey: false },
]

export function getProviderMeta(key: string): ProviderMeta | null {
  return PROVIDERS.find(p => p.key === key) ?? null
}

/** 激活配置（请求级覆写）*/
export interface ActiveLlmConfig {
  providerKey: ProviderKey
  label: string
  baseUrl: string
  apiKey: string
  model: string
}

const g = globalThis as unknown as {
  __llmOverrideStorage?: AsyncLocalStorage<ActiveLlmConfig>
  __llmCfgWiped?: boolean
}

/** v2.5 安全修复：请求级引擎覆写存 AsyncLocalStorage（随 await 链传播，请求间隔离）。 */
const llmOverrideStorage = (g.__llmOverrideStorage ??= new AsyncLocalStorage<ActiveLlmConfig>())

/**
 * 读取生效配置：请求级覆写（AsyncLocalStorage）→ 无则 null（内置 z-ai）。
 * v2.19：彻底移除服务端 SQLite 读取 — 引擎配置由用户浏览器本地存储，随评估
 * 请求内联携带；不再存在「任一用户保存的 Key 驱动所有人评估」的全局共享问题。
 */
export async function getActiveLlmConfig(): Promise<ActiveLlmConfig | null> {
  return llmOverrideStorage.getStore() ?? null
}

/** 兼容保留（旧缓存失效入口 — DB 已不存配置，无副作用） */
export function invalidateLlmConfigCache(): void {
  /* v2.19：无服务端配置缓存，空操作 */
}

/** v2.19：惰性清除历史存量 — 旧版本曾把用户 Key 存在服务端 SQLite（全局共享行），
 *  首个 GET /api/llm/config 触发一次性 deleteMany（每进程一次，幂等）。 */
export async function wipeServerLlmConfigsOnce(): Promise<void> {
  if (g.__llmCfgWiped) return
  g.__llmCfgWiped = true
  try {
    await db.llmConfig.deleteMany({})
    console.log('[llm] 已清除服务端存量引擎配置（v2.19：Key 仅存用户浏览器本地）')
  } catch { /* DB 不可用 → 跳过 */ }
}

/**
 * v2.4 无状态部署：请求级引擎配置覆写。
 * 无状态（函数计算）环境下 SQLite 不跨请求保留，用户配置的引擎读不回来；
 * 同步评估路由接受前端随请求内联携带的配置（仅本次请求期间生效）。
 * 安全说明：Key 本就由该用户在配置面板输入，回到同一用户发起的请求中，无新增暴露面。
 */
export function buildLlmOverrideConfig(override: {
  providerKey: string
  baseUrl?: string
  apiKey?: string
  model: string
}): ActiveLlmConfig {
  const meta = getProviderMeta(override.providerKey)
  return {
    providerKey: (meta?.key ?? 'custom') as ProviderKey,
    label: meta?.label ?? override.providerKey,
    baseUrl: override.baseUrl || meta?.baseUrl || '',
    apiKey: override.apiKey ?? '',
    model: override.model,
  }
}

/** 在请求作用域覆写引擎配置执行 fn（fn 内所有 LLM 调用走覆写端点） */
export function runWithLlmOverride<T>(override: {
  providerKey: string
  baseUrl?: string
  apiKey?: string
  model: string
} | null, fn: () => Promise<T>): Promise<T> {
  if (!override) return fn()
  return llmOverrideStorage.run(buildLlmOverrideConfig(override), fn)
}

/** v2.19：评估请求内联引擎配置消毒（异步评估/合并报告路由共用）。
 *  未知供应商/缺模型名 → null（回退内置）；字符串限长防注入；baseUrl 须 http(s)。 */
export function sanitizeLlmOverride(raw: unknown): { providerKey: string; baseUrl?: string; apiKey?: string; model: string } | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as { providerKey?: unknown; baseUrl?: unknown; apiKey?: unknown; model?: unknown }
  const providerKey = typeof r.providerKey === 'string' ? r.providerKey.trim().slice(0, 32) : ''
  if (!providerKey || providerKey === 'builtin' || !getProviderMeta(providerKey)) return null
  const model = typeof r.model === 'string' ? r.model.trim().slice(0, 200) : ''
  if (!model) return null
  const baseUrl = typeof r.baseUrl === 'string' ? r.baseUrl.trim().slice(0, 500) : ''
  if (baseUrl && !/^https?:\/\//i.test(baseUrl)) return null
  const apiKey = typeof r.apiKey === 'string' ? r.apiKey.trim().slice(0, 200) : ''
  const out: { providerKey: string; baseUrl?: string; apiKey?: string; model: string } = { providerKey, model }
  if (baseUrl) out.baseUrl = baseUrl
  if (apiKey) out.apiKey = apiKey
  return out
}

/** 当前引擎摘要（报告元数据/页脚展示用） */
export async function getEngineSummary(): Promise<string> {
  const cfg = await getActiveLlmConfig()
  if (!cfg) return 'Z.ai GLM-4.6（内置）'
  return `${cfg.label} · ${cfg.model}`
}

export function maskApiKey(key: string): string {
  if (!key) return ''
  if (key.length <= 8) return '••••'
  return `${key.slice(0, 3)}••••${key.slice(-4)}`
}

// ─── 统一 Chat 调用 ───────────────────────────────────────────────────────────

export interface UnifiedLlmResult {
  ok: boolean
  text: string
  error?: string
  durationMs: number
}

const CALL_TIMEOUT_MS = 180_000
const MAX_RETRIES = 6
const BASE_DELAY_MS = 4_000
/** 429 限流专用退避（秒）— 限流恢复需要更长等待 */
const RATE_LIMIT_DELAYS_MS = [20_000, 40_000, 60_000, 90_000, 120_000]

export interface ChatMessages {
  system: string
  user: string
  maxTokens?: number
  temperature?: number
}

/** 端点最小信息（ActiveLlmConfig 与临时 override 均满足） */
interface LlmEndpoint {
  baseUrl: string
  apiKey: string
  model: string
}

/**
 * 统一对话补全：按激活配置路由到对应协议。
 * 瞬态错误（429/5xx/超时）指数退避重试；400 参数不兼容做即时降级重试。
 */
export async function unifiedLlmChat(
  msgs: ChatMessages,
  signal?: AbortSignal,
  override?: { providerKey: string; baseUrl: string; apiKey: string; model: string },
): Promise<UnifiedLlmResult> {
  const t0 = Date.now()
  const cfg = (override ?? (await getActiveLlmConfig())) as (LlmEndpoint & { providerKey?: string }) | null
  const meta = getProviderMeta(cfg?.providerKey ?? 'builtin')
  const protocol: ProviderProtocol = cfg ? (meta?.protocol ?? 'openai') : 'zai'

  let lastErr = ''
  let rateLimitIdx = 0
  let currentMsgs = msgs
  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    if (signal?.aborted) return { ok: false, text: '', error: 'aborted', durationMs: 0 }
    try {
      const text = await callOnce(protocol, cfg, meta, currentMsgs, signal)
      if (!text.trim()) throw new Error('LLM 返回空内容')
      return { ok: true, text: text.trim(), durationMs: Date.now() - t0 }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err)
      lastErr = msg
      const isRateLimit = /\b429\b|too many requests|rate ?limit/i.test(msg)
      const isLengthEmpty = /finish_reason=length|思考过程耗尽 max_tokens/i.test(msg)
      const transient =
        isRateLimit ||
        isLengthEmpty ||
        /\boverloaded|temporarily|service[_\s-]?busy|(?:status|HTTP)\s*5\d\d|timeout|超时|ECONNRESET|ETIMEDOUT|fetch failed|content[_\s-]?filter|content policy|safety|moderation/i.test(msg)
      if (!transient || attempt === MAX_RETRIES - 1) break
      // 若推理模型思考过程耗尽 max_tokens 导致空正文，下次重试自动将 maxTokens 翻倍（上限 8192）
      if (isLengthEmpty) {
        const prevCap = currentMsgs.maxTokens ?? 2048
        const nextCap = Math.min(8192, Math.max(prevCap * 2, 2048))
        if (nextCap <= prevCap) break
        currentMsgs = { ...currentMsgs, maxTokens: nextCap }
        console.log(`[llm] 第 ${attempt + 1} 次重试（推理截断空内容，maxTokens ${prevCap} → ${nextCap}）`)
        continue
      }
      // 429 限流用专用长退避（20s/40s/60s/90s/120s），其他瞬态用指数退避（4s/8s/16s...）
      // v2.18.1（代码审查 P2-3）：退避可中止 — caller signal 触发时提前结束 sleep，
      // 下轮循环开头的 aborted 检查立即返回；不再让取消/段超时等完长退避。
      const delay = isRateLimit
        ? RATE_LIMIT_DELAYS_MS[Math.min(rateLimitIdx, RATE_LIMIT_DELAYS_MS.length - 1)]
        : BASE_DELAY_MS * Math.pow(2, attempt)
      rateLimitIdx++
      console.log(`[llm] 第 ${attempt + 1} 次重试（${isRateLimit ? '限流' : '瞬态'}，等 ${Math.round(delay / 1000)}s）：${msg.slice(0, 120)}`)
      await new Promise<void>(resolve => {
        const timer = setTimeout(resolve, delay)
        signal?.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true })
      })
    }
  }
  return { ok: false, text: '', error: lastErr || 'LLM 调用失败', durationMs: Date.now() - t0 }
}

/**
 * 统一流式对话补全（P6-2）：
 * - OpenAI 兼容 / Anthropic / Google Gemini 原生走 SSE 真流式推送 delta；
 * - 内置 z-ai 或流式首帧前失败时自动无缝降级到 unifiedLlmChat（含重试退避），保证零回归。
 */
export async function unifiedLlmChatStream(
  msgs: ChatMessages,
  onDelta: (chunk: string) => void,
  signal?: AbortSignal,
  override?: { providerKey: string; baseUrl: string; apiKey: string; model: string },
): Promise<UnifiedLlmResult> {
  const t0 = Date.now()
  if (signal?.aborted) return { ok: false, text: '', error: 'aborted', durationMs: 0 }

  const cfg = (override ?? (await getActiveLlmConfig())) as (LlmEndpoint & { providerKey?: string }) | null
  const meta = getProviderMeta(cfg?.providerKey ?? 'builtin')
  const protocol: ProviderProtocol = cfg ? (meta?.protocol ?? 'openai') : 'zai'

  // z-ai SDK 走非流式兜底
  if (protocol === 'zai' || !cfg) {
    const res = await unifiedLlmChat(msgs, signal, override)
    if (res.ok && res.text) onDelta(res.text)
    return res
  }

  let emittedAny = false
  let fullText = ''
  const emit = (chunk: string) => {
    if (!chunk) return
    emittedAny = true
    fullText += chunk
    onDelta(chunk)
  }

  const timeoutCtrl = new AbortController()
  const timer = setTimeout(() => timeoutCtrl.abort(), CALL_TIMEOUT_MS)
  const onCallerAbort = () => timeoutCtrl.abort()
  signal?.addEventListener('abort', onCallerAbort, { once: true })

  try {
    if (protocol === 'anthropic') {
      await streamAnthropic(cfg, msgs, emit, timeoutCtrl.signal)
    } else if (protocol === 'google') {
      await streamGoogle(cfg, meta, msgs, emit, timeoutCtrl.signal)
    } else {
      await streamOpenaiCompat(cfg, meta, msgs, emit, timeoutCtrl.signal)
    }
    if (!fullText.trim()) throw new Error('LLM 流式返回空内容')
    return { ok: true, text: fullText.trim(), durationMs: Date.now() - t0 }
  } catch (err: unknown) {
    if (signal?.aborted) {
      return { ok: false, text: fullText.trim(), error: 'aborted', durationMs: Date.now() - t0 }
    }
    // 若尚未吐出任何 token，无缝降级到带重试退避的非流式调用
    if (!emittedAny) {
      const fallback = await unifiedLlmChat(msgs, signal, override)
      if (fallback.ok && fallback.text) onDelta(fallback.text)
      return fallback
    }
    return {
      ok: false,
      text: fullText.trim(),
      error: err instanceof Error ? err.message : String(err),
      durationMs: Date.now() - t0,
    }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onCallerAbort)
  }
}

async function consumeSseLines(
  body: ReadableStream<Uint8Array>,
  onData: (raw: string) => void,
): Promise<void> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buf += decoder.decode(value, { stream: true })
    const lines = buf.split(/\r?\n/)
    buf = lines.pop() ?? ''
    for (const line of lines) {
      if (!line.startsWith('data:')) continue
      const raw = line.slice(5).trim()
      if (!raw || raw === '[DONE]') continue
      onData(raw)
    }
  }
  if (buf.startsWith('data:')) {
    const raw = buf.slice(5).trim()
    if (raw && raw !== '[DONE]') onData(raw)
  }
}

async function streamOpenaiCompat(
  cfg: LlmEndpoint,
  meta: ProviderMeta | null,
  msgs: ChatMessages,
  onDelta: (chunk: string) => void,
  abortSignal: AbortSignal,
): Promise<void> {
  const url = joinUrl(cfg.baseUrl, meta?.chatPath || '/chat/completions')
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`
  const isMiniMaxM31 = /minimax-m3\.1/i.test(cfg.model)
  const cap = isMiniMaxM31 ? Math.max(msgs.maxTokens ?? 4096, 16384) : (msgs.maxTokens ?? 4096)

  const body: Record<string, unknown> = {
    model: cfg.model,
    stream: true,
    messages: [
      { role: 'system', content: msgs.system },
      { role: 'user', content: msgs.user },
    ],
    max_tokens: cap,
  }
  if (isMiniMaxM31) body.reasoning_effort = 'medium'
  else body.temperature = msgs.temperature ?? 0.2

  const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: abortSignal })
  if (!res.ok || !res.body) {
    const errText = (await res.text().catch(() => '')).slice(0, 300)
    throw new Error(`HTTP ${res.status} ${errText || res.statusText}`)
  }

  let inThink = false
  let pendingTag = ''
  const emitFiltered = (piece: string) => {
    let text = pendingTag + piece
    pendingTag = ''
    while (text.length > 0) {
      if (inThink) {
        const endIdx = text.indexOf('</think>')
        if (endIdx < 0) {
          pendingTag = text.length > 8 ? text.slice(-8) : text
          return
        }
        inThink = false
        text = text.slice(endIdx + 8)
      } else {
        const startIdx = text.indexOf('<think>')
        if (startIdx >= 0) {
          if (startIdx > 0) onDelta(text.slice(0, startIdx))
          inThink = true
          text = text.slice(startIdx + 7)
        } else {
          const ltIdx = text.lastIndexOf('<')
          if (ltIdx >= 0 && text.length - ltIdx < 7 && '<think>'.startsWith(text.slice(ltIdx))) {
            if (ltIdx > 0) onDelta(text.slice(0, ltIdx))
            pendingTag = text.slice(ltIdx)
            return
          }
          onDelta(text)
          return
        }
      }
    }
  }

  await consumeSseLines(res.body, raw => {
    try {
      const ev = JSON.parse(raw) as {
        choices?: Array<{ delta?: { content?: unknown } }>
      }
      const chunk = contentToString(ev.choices?.[0]?.delta?.content)
      if (chunk) emitFiltered(chunk)
    } catch { /* ignore malformed SSE chunk */ }
  })
  if (!inThink && pendingTag) onDelta(pendingTag)
}

async function streamAnthropic(
  cfg: LlmEndpoint,
  msgs: ChatMessages,
  onDelta: (chunk: string) => void,
  abortSignal: AbortSignal,
): Promise<void> {
  const url = joinUrl(cfg.baseUrl, '/v1/messages')
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': cfg.apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: cfg.model,
      stream: true,
      max_tokens: msgs.maxTokens ?? 4096,
      temperature: msgs.temperature ?? 0.2,
      system: msgs.system,
      messages: [{ role: 'user', content: msgs.user }],
    }),
    signal: abortSignal,
  })
  if (!res.ok || !res.body) {
    const errText = (await res.text().catch(() => '')).slice(0, 300)
    throw new Error(`HTTP ${res.status} ${errText || res.statusText}`)
  }
  await consumeSseLines(res.body, raw => {
    try {
      const ev = JSON.parse(raw) as { type?: string; delta?: { type?: string; text?: string } }
      if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && ev.delta.text) {
        onDelta(ev.delta.text)
      }
    } catch { /* ignore */ }
  })
}

async function streamGoogle(
  cfg: LlmEndpoint,
  meta: ProviderMeta | null,
  msgs: ChatMessages,
  onDelta: (chunk: string) => void,
  abortSignal: AbortSignal,
): Promise<void> {
  const model = cfg.model.startsWith('models/') ? cfg.model.slice(7) : cfg.model
  const base = cfg.baseUrl || meta?.baseUrl || 'https://generativelanguage.googleapis.com'
  const url = `${base.replace(/\/$/, '')}/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': cfg.apiKey,
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: msgs.system }] },
      contents: [{ role: 'user', parts: [{ text: msgs.user }] }],
      generationConfig: {
        maxOutputTokens: msgs.maxTokens ?? 4096,
        temperature: msgs.temperature ?? 0.2,
      },
    }),
    signal: abortSignal,
  })
  if (!res.ok || !res.body) {
    const errText = (await res.text().catch(() => '')).slice(0, 300)
    throw new Error(`HTTP ${res.status} ${errText || res.statusText}`)
  }
  await consumeSseLines(res.body, raw => {
    try {
      const ev = JSON.parse(raw) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>
      }
      const chunk = (ev.candidates?.[0]?.content?.parts ?? []).map(p => p.text ?? '').join('')
      if (chunk) onDelta(chunk)
    } catch { /* ignore */ }
  })
}

/** 单次调用（无重试）。抛错带信息。 */
async function callOnce(
  protocol: ProviderProtocol,
  cfg: LlmEndpoint | null,
  meta: ProviderMeta | null,
  msgs: ChatMessages,
  signal?: AbortSignal,
): Promise<string> {
  const timeoutCtrl = new AbortController()
  const timer = setTimeout(() => timeoutCtrl.abort(), CALL_TIMEOUT_MS)
  const onCallerAbort = () => timeoutCtrl.abort()
  signal?.addEventListener('abort', onCallerAbort, { once: true })
  try {
    if (protocol === 'zai') {
      // 仅 z-ai SDK 需要 timeoutPromise 竞态，避免其他协议在 abort/超时时产生未处理的 Promise rejection
      const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutCtrl.signal.addEventListener('abort', () => reject(new Error('LLM 调用超时')), { once: true })
      })
      const text = await Promise.race([callZai(msgs), timeoutPromise])
      return text
    }
    if (!cfg) throw new Error('未配置外部 LLM 引擎')
    if (protocol === 'anthropic') return await callAnthropic(cfg, msgs, timeoutCtrl.signal)
    if (protocol === 'google') return await callGoogle(cfg, meta, msgs, timeoutCtrl.signal)
    return await callOpenaiCompat(cfg, meta, msgs, timeoutCtrl.signal)
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onCallerAbort)
  }
}

// ─── 内置 z-ai SDK ────────────────────────────────────────────────────────────

type ZaiClient = Awaited<ReturnType<typeof import('z-ai-web-dev-sdk').default.create>>
const gz = globalThis as unknown as { __evalZai?: ZaiClient }

async function getZaiClient(): Promise<ZaiClient> {
  if (gz.__evalZai) return gz.__evalZai
  const ZAI = (await import('z-ai-web-dev-sdk')).default
  const client = await ZAI.create()
  gz.__evalZai = client
  return client
}

async function callZai(msgs: ChatMessages): Promise<string> {
  const zai = await getZaiClient()
  const resp = await zai.chat.completions.create({
    model: 'glm-4.6',
    messages: [
      { role: 'system', content: msgs.system },
      { role: 'user', content: msgs.user },
    ],
    thinking: { type: 'disabled' },
  })
  return resp.choices?.[0]?.message?.content ?? ''
}

// ─── OpenAI 兼容 ──────────────────────────────────────────────────────────────

function contentToString(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content.map((c: { text?: string }) => (typeof c === 'string' ? c : String(c?.text ?? ''))).join('')
  }
  return ''
}

async function callOpenaiCompat(
  cfg: LlmEndpoint,
  meta: ProviderMeta | null,
  msgs: ChatMessages,
  abortSignal: AbortSignal,
): Promise<string> {
  const url = joinUrl(cfg.baseUrl, meta?.chatPath || '/chat/completions')
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`

  // v2.20：MiniMax-M3.1-Flash 是思考型模型 — thinking 默认开启且不可关（传 disabled
  // 会 400），思考 token 计入 max_tokens：官方默认 effort=max 在评估长提示下既慢又
  // 极易吃光 8192 输出额度导致正文为空。适配：reasoning_effort=medium 限深思考、
  // 输出额度抬到 ≥16384；temperature 对该模型恒被忽略，干脆不送。
  const isMiniMaxM31 = /minimax-m3\.1/i.test(cfg.model)
  const mkBody = (variant: 0 | 1 | 2) => {
    const body: Record<string, unknown> = {
      model: cfg.model,
      messages: [
        { role: 'system', content: msgs.system },
        { role: 'user', content: msgs.user },
      ],
    }
    if (isMiniMaxM31) body.reasoning_effort = 'medium'
    if (variant !== 2 && !isMiniMaxM31) body.temperature = msgs.temperature ?? 0.4
    const cap = isMiniMaxM31 ? Math.max(msgs.maxTokens ?? 8192, 16384) : (msgs.maxTokens ?? 8192)
    if (variant === 0) body.max_tokens = cap
    if (variant === 1) body.max_completion_tokens = cap
    return JSON.stringify(body)
  }

  // variant 0 常规；400 且提示参数不兼容 → 1（max_completion_tokens）/ 2（去掉采样参数）
  for (const variant of [0, 1, 2] as const) {
    const res = await fetch(url, { method: 'POST', headers, body: mkBody(variant), signal: abortSignal })
    if (res.ok) {
      const data = (await res.json().catch(() => null)) as {
        choices?: Array<{ finish_reason?: string | null; message?: { content?: unknown } }>
        base_resp?: { status_code?: number; status_msg?: string }
      } | null
      // v2.19：MiniMax 约定 — 错误也走 HTTP 200，正文 base_resp 携带状态码/消息
      // （如 1004 = 鉴权失败）；提取出来给出真实原因而非误导性的「返回空内容」。
      if (data?.base_resp && (data.base_resp.status_code ?? 0) !== 0) {
        throw new Error(`供应商错误（code ${data.base_resp.status_code}）：${String(data.base_resp.status_msg ?? '').slice(0, 200)}`)
      }
      const firstChoice = data?.choices?.[0]
      const text = contentToString(firstChoice?.message?.content)
      if (!text) {
        if (firstChoice?.finish_reason === 'length') {
          throw new Error('LLM 输出被截断为空（finish_reason=length，思考过程耗尽 max_tokens）')
        }
        throw new Error('LLM 返回空内容')
      }
      return text
    }
    const errText = (await res.text().catch(() => '')).slice(0, 400)
    // v2.20.2：402 额度不足追补人话指引（MiniMax Token Plan 用尽时返回的 message
    // 是中文但用户未必知道下一步去哪充值；其他供应商 402 同样适用）
    if (res.status === 402) {
      const balanceHint = /insufficient[_\s-]?balance|Token Plan|用量上限|quota|余额|积分/i.test(errText)
        ? '（Key 鉴权成功，但该账户额度/余额不足 — 请到供应商平台充值或升级套餐后重试）'
        : ''
      throw new Error(`HTTP ${res.status} ${errText || res.statusText}${balanceHint}`)
    }
    if (res.status === 400 && variant < 2) {
      if (/max_completion_tokens/i.test(errText) && variant === 0) continue
      if (/max_tokens/i.test(errText) || /temperature/i.test(errText) || /unsupported|unknown parameter|not supported/i.test(errText)) continue
    }
    throw new Error(`HTTP ${res.status} ${errText || res.statusText}`)
  }
  throw new Error('LLM 请求参数不被支持（已尝试降级重试）')
}

// ─── Anthropic Messages ───────────────────────────────────────────────────────

async function callAnthropic(
  cfg: LlmEndpoint,
  msgs: ChatMessages,
  abortSignal: AbortSignal,
): Promise<string> {
  const url = joinUrl(cfg.baseUrl, '/v1/messages')
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': cfg.apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: cfg.model,
      max_tokens: msgs.maxTokens ?? 8192,
      temperature: msgs.temperature ?? 0.4,
      system: msgs.system,
      messages: [{ role: 'user', content: msgs.user }],
    }),
    signal: abortSignal,
  })
  if (!res.ok) {
    const errText = (await res.text().catch(() => '')).slice(0, 400)
    throw new Error(`HTTP ${res.status} ${errText || res.statusText}`)
  }
  const data = (await res.json().catch(() => null)) as {
    content?: Array<{ type?: string; text?: string }>
  } | null
  const text = (data?.content ?? []).filter(b => b.type === 'text').map(b => b.text ?? '').join('')
  if (!text) throw new Error('LLM 返回空内容')
  return text
}

// ─── Google Gemini ────────────────────────────────────────────────────────────

async function callGoogle(
  cfg: LlmEndpoint,
  meta: ProviderMeta | null,
  msgs: ChatMessages,
  abortSignal: AbortSignal,
): Promise<string> {
  const model = cfg.model.startsWith('models/') ? cfg.model.slice(7) : cfg.model
  const base = cfg.baseUrl || meta?.baseUrl || 'https://generativelanguage.googleapis.com'
  const url = `${base.replace(/\/$/, '')}/v1beta/models/${encodeURIComponent(model)}:generateContent`
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': cfg.apiKey,
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: msgs.system }] },
      contents: [{ role: 'user', parts: [{ text: msgs.user }] }],
      generationConfig: {
        maxOutputTokens: msgs.maxTokens ?? 8192,
        temperature: msgs.temperature ?? 0.4,
      },
    }),
    signal: abortSignal,
  })
  if (!res.ok) {
    const errText = (await res.text().catch(() => '')).slice(0, 400)
    throw new Error(`HTTP ${res.status} ${errText || res.statusText}`)
  }
  const data = (await res.json().catch(() => null)) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>
  } | null
  const text = (data?.candidates?.[0]?.content?.parts ?? []).map(p => p.text ?? '').join('')
  if (!text) throw new Error('LLM 返回空内容')
  return text
}

// ─── 模型列表 ─────────────────────────────────────────────────────────────────

export interface ModelInfo { id: string; label?: string }

const MAX_MODELS = 300
const MODELS_TIMEOUT_MS = 15_000

/** v2.18.1：表单 Key 留空时回填（models/test 路由共用）。
 *  v2.19：服务端不再持久化 Key（无库可读），退化为恒等返回 — 前端 localStorage
 *  中的 Key 由面板预填表单后显式携带，无需服务端回填。保留签名避免两处调用点改动。 */
export async function reuseSavedApiKey(_providerKey: string, _baseUrl: string, apiKey: string): Promise<string> {
  return apiKey
}

/** 拉取供应商模型列表（服务端执行，key 不经过前端）。 */
export async function fetchProviderModels(
  providerKey: string,
  baseUrlOverride?: string,
  apiKeyOverride?: string,
): Promise<{ ok: boolean; models: ModelInfo[]; error?: string }> {
  const meta = getProviderMeta(providerKey)
  if (!meta) return { ok: false, models: [], error: `未知供应商：${providerKey}` }
  if (providerKey === 'builtin') {
    return { ok: true, models: [{ id: 'glm-4.6', label: 'GLM-4.6（内置）' }] }
  }
  if (!meta.modelsPath) {
    return { ok: false, models: [], error: meta.modelsNote ?? '该供应商不支持自动获取模型列表，请手动填写模型名' }
  }
  const baseUrl = (baseUrlOverride?.trim() || meta.baseUrl).replace(/\/$/, '')
  if (!baseUrl) return { ok: false, models: [], error: '请先填写 API Base URL' }
  // v2.18.1：表单 Key 留空 → 自动沿用已保存同供应商 Key（仅发往保存时的同一 baseUrl，
  // 与配置保存路由 v2.5 防定向外送规则同口径）——此前留空会裸发请求吃 401，用户无从知道
  // 「留空沿用」其实对模型列表也生效。v2.19：服务端不再存 Key（恒等返回），提示语同步更新。
  const key = await reuseSavedApiKey(providerKey, baseUrl, apiKeyOverride ?? '')
  if (meta.needsKey && !key.trim()) {
    return {
      ok: false,
      models: [],
      error: `${meta.label} 需要 API Key 才能获取模型列表 — 请先在上方填写 API Key（也可直接手动输入模型名）`,
    }
  }
  const url = joinUrl(baseUrl, meta.modelsPath)
  const headers: Record<string, string> = {}
  if (meta.protocol === 'anthropic') {
    headers['x-api-key'] = key
    headers['anthropic-version'] = '2023-06-01'
  } else if (meta.protocol === 'google') {
    headers['x-goog-api-key'] = key
  } else if (key) {
    headers.Authorization = `Bearer ${key}`
  }
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), MODELS_TIMEOUT_MS)
  try {
    const res = await fetch(url, { headers, signal: ctrl.signal })
    if (!res.ok) {
      const errText = (await res.text().catch(() => '')).slice(0, 240)
      // v2.18.1：常见错误码追加人话提示，让用户知道下一步该填什么
      // v2.20.1：MiniMax 家族 401 追加端点/Key 平台不匹配提示（国内 Key 打国际端点报
      // invalid api key (2049)，反之亦然 — 两平台 Key 不通用是实测高频坑）
      const hint = res.status === 401 || res.status === 403
        ? (providerKey.startsWith('minimax')
            ? ' — 鉴权失败：MiniMax 国内 Key 请用 api.minimax.cn 端点、国际 Key 请用 api.minimax.io 端点（两平台 Key 不通用）；也可切「MiniMax 旧版 API」用 M2.x'
            : ' — 鉴权失败：请检查 API Key 是否填写正确')
        : res.status === 404
          ? ' — 端点不存在：请检查 API Base URL 是否正确'
          : ''
      return { ok: false, models: [], error: `HTTP ${res.status} ${errText || res.statusText}${hint}` }
    }
    const raw = (await res.text().catch(() => ''))
    if (raw.length > 2_000_000) return { ok: false, models: [], error: '模型列表响应过大' }
    const data = JSON.parse(raw) as {
      data?: Array<{ id?: string }>
      models?: Array<{ name?: string; displayName?: string; supportedGenerationMethods?: string[] }>
    } | null
    let models: ModelInfo[] = []
    if (Array.isArray(data?.data)) {
      // OpenAI 兼容 /models
      models = (data?.data ?? [])
        .map(m => ({ id: String(m.id ?? '') }))
        .filter(m => m.id)
    } else if (Array.isArray(data?.models)) {
      // Gemini /v1beta/models
      models = (data?.models ?? [])
        .filter(m => (m.supportedGenerationMethods ?? ['generateContent']).includes('generateContent'))
        .map(m => ({
          id: String(m.name ?? '').replace(/^models\//, ''),
          label: m.displayName,
        }))
        .filter(m => m.id)
    }
    if (!models.length) return { ok: false, models: [], error: '响应中未解析到模型列表' }
    // 体积防护 + 排序
    models = models.slice(0, MAX_MODELS)
    models.sort((a, b) => a.id.localeCompare(b.id))
    return { ok: true, models }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    return { ok: false, models: [], error: /aborted|timeout/i.test(msg) ? '获取模型列表超时（15s）' : msg }
  } finally {
    clearTimeout(timer)
  }
}

// ─── 工具 ─────────────────────────────────────────────────────────────────────

function joinUrl(base: string, path: string): string {
  const b = (base || '').trim().replace(/\/+$/, '')
  const p = path.startsWith('/') ? path : `/${path}`
  if (/\/v1$|\/v3$|\/v4$/.test(b) && /^\/v\d/.test(p)) {
    // base 已带版本号而 path 也带版本号（如 anthropic 自定义 base）→ 仅保留一份
    return b + p.replace(/^\/v\d+(beta)?(?=\/)/, '')
  }
  return b + p
}
