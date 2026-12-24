/**
 * 统一多轮 Agent 运行时（pi-agent-core 风格循环 + Vercel AI SDK 风格 Zod 结构化输出）。
 *
 * 设计特点：
 * 1. 零新增重依赖，直接复用 `unifiedLlmChat`（保留 15+ 供应商、AsyncLocalStorage 请求级 Key、429 长退避）。
 * 2. 支持多轮 Tool-Calling Loop（Observe → Think → Act）、中途 `steer()` 插话、长上下文自动 Compaction、
 *    以及按需加载 Domain Skills。
 * 3. `generateStructured` 内置 Zod 强类型校验与 1 次自动修复重试（Schema Repair）。
 */
import type { z } from 'zod'
import { unifiedLlmChat } from '@/lib/eval/llm-provider'
import { stripReasoning } from '@/lib/eval/llm'
import type {
  AgentEvent,
  AgentLlmFn,
  AgentMessage,
  AgentRunResult,
  AgentSkill,
  AgentTool,
  AgentToolCall,
  AgentTraceEntry,
} from './types'

export type { AgentLlmFn }

const defaultLlmFn: AgentLlmFn = async (req, signal) => {
  const res = await unifiedLlmChat(
    {
      system: req.system,
      user: req.user,
      temperature: req.temperature,
      maxTokens: req.maxTokens,
    },
    signal,
  )
  return {
    ok: res.ok,
    text: res.ok ? stripReasoning(res.text) : '',
    error: res.error,
    durationMs: res.durationMs,
  }
}

/** 从 LLM 输出中提取首个能通过 JSON.parse 的平衡 JSON 对象（忽略正文前置花括号如“集合 {a,b}”） */
export function extractJsonObject(raw: string): string | null {
  const cleaned = stripReasoning(raw)
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
  if (!cleaned) return null

  // 扫描所有顶层平衡 {...} 片段，优先返回第一个合法 JSON 对象
  let i = 0
  while (i < cleaned.length) {
    const start = cleaned.indexOf('{', i)
    if (start === -1) break
    let depth = 0
    let inString = false
    let escape = false
    let matchedEnd = -1
    for (let j = start; j < cleaned.length; j++) {
      const ch = cleaned[j]
      if (inString) {
        if (escape) {
          escape = false
        } else if (ch === '\\') {
          escape = true
        } else if (ch === '"') {
          inString = false
        }
        continue
      }
      if (ch === '"') {
        inString = true
      } else if (ch === '{') {
        depth++
      } else if (ch === '}') {
        depth--
        if (depth === 0) {
          matchedEnd = j
          break
        }
      }
    }
    if (matchedEnd !== -1) {
      const candidate = cleaned.slice(start, matchedEnd + 1)
      try {
        const parsed = JSON.parse(candidate) as unknown
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return candidate
        }
      } catch {
        // 非合法 JSON（如正文里的 {a,b}），继续向后扫描
      }
      i = matchedEnd + 1
    } else {
      // R2 容错：推理模型偶发漏掉最外层 1–3 个闭合花括号（例如 2 个 {、1 个 }），
      // 优先尝试补齐尾括号并通过 JSON.parse 校验，避免退化提取成内层子对象触发 Schema Repair。
      if (!inString && depth > 0 && depth <= 3) {
        const repaired = cleaned.slice(start) + '}'.repeat(depth)
        try {
          const parsed = JSON.parse(repaired) as unknown
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            return repaired
          }
        } catch {
          // 并非有效 JSON 对象（例如正文里未闭合的花括号），继续向后扫描
        }
      }
      i = start + 1
    }
  }

  const first = cleaned.indexOf('{')
  const last = cleaned.lastIndexOf('}')
  if (first !== -1 && last > first) return cleaned.slice(first, last + 1)
  return null
}

/** 从 LLM 输出中提取首个合法 JSON 数组文本 */
export function extractJsonArray(raw: string): string | null {
  const cleaned = stripReasoning(raw)
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
  const start = cleaned.indexOf('[')
  const end = cleaned.lastIndexOf(']')
  if (start === -1 || end === -1 || end <= start) return null
  return cleaned.slice(start, end + 1)
}

/** 解析跨供应商 JSON 工具调用信封：{"tool_calls":[{"name":"...","arguments":{...}}]} */
export function tryParseToolCalls(raw: string, allowedToolNames: Set<string>): AgentToolCall[] {
  const jsonText = extractJsonObject(raw)
  if (!jsonText) return []
  try {
    const parsed = JSON.parse(jsonText) as Record<string, unknown>
    const arr = Array.isArray(parsed.tool_calls) ? parsed.tool_calls : null
    if (!arr || arr.length === 0) return []
    const calls: AgentToolCall[] = []
    for (let i = 0; i < arr.length; i++) {
      const item = arr[i] as Record<string, unknown> | null
      if (!item || typeof item !== 'object') continue
      const name = typeof item.name === 'string' ? item.name.trim() : ''
      if (!name || !allowedToolNames.has(name)) continue
      let args: Record<string, unknown> = {}
      if (item.arguments && typeof item.arguments === 'object' && !Array.isArray(item.arguments)) {
        args = item.arguments as Record<string, unknown>
      } else if (typeof item.arguments === 'string' && item.arguments.trim()) {
        try {
          const parsedArgs = JSON.parse(item.arguments) as unknown
          if (parsedArgs && typeof parsedArgs === 'object' && !Array.isArray(parsedArgs)) {
            args = parsedArgs as Record<string, unknown>
          }
        } catch { /* ignore invalid stringified args */ }
      }
      calls.push({
        id: `tc_${Date.now()}_${i}`,
        name,
        arguments: args,
      })
    }
    return calls.slice(0, 4)
  } catch {
    return []
  }
}

export interface GenerateStructuredOptions<T> {
  schema: z.ZodType<T>
  system: string
  user: string
  temperature?: number
  maxTokens?: number
  signal?: AbortSignal
  llmFn?: AgentLlmFn
  /** 校验失败时最多自动修复重试次数（默认 1） */
  maxRepairs?: number
}

export interface GenerateStructuredResult<T> {
  ok: boolean
  data: T | null
  raw: string
  error?: string
  repaired: boolean
  durationMs: number
}

/**
 * Zod 强类型结构化输出（含 1 轮 Schema Repair 自动修复）。
 */
export async function generateStructured<T>(
  opts: GenerateStructuredOptions<T>,
): Promise<GenerateStructuredResult<T>> {
  const t0 = Date.now()
  const llm = opts.llmFn ?? defaultLlmFn
  const maxRepairs = opts.maxRepairs ?? 1

  let currentUser = opts.user
  let lastRaw = ''
  let lastError = ''

  for (let attempt = 0; attempt <= maxRepairs; attempt++) {
    if (opts.signal?.aborted) {
      return {
        ok: false,
        data: null,
        raw: lastRaw,
        error: 'aborted',
        repaired: attempt > 0,
        durationMs: Date.now() - t0,
      }
    }

    const resp = await llm(
      {
        system: opts.system,
        user: currentUser,
        temperature: opts.temperature ?? 0.1,
        maxTokens: opts.maxTokens ?? 2560,
      },
      opts.signal,
    )
    if (!resp.ok) {
      return {
        ok: false,
        data: null,
        raw: lastRaw,
        error: resp.error || 'LLM 调用失败',
        repaired: attempt > 0,
        durationMs: Date.now() - t0,
      }
    }

    lastRaw = resp.text
    const jsonText = extractJsonObject(resp.text) ?? extractJsonArray(resp.text)
    if (!jsonText) {
      lastError = '输出中未找到合法 JSON 结构'
    } else {
      try {
        const rawObj = JSON.parse(jsonText) as unknown
        const parsed = opts.schema.safeParse(rawObj)
        if (parsed.success) {
          return {
            ok: true,
            data: parsed.data,
            raw: lastRaw,
            repaired: attempt > 0,
            durationMs: Date.now() - t0,
          }
        }
        lastError = parsed.error.issues
          .slice(0, 4)
          .map(i => `${i.path.join('.') || 'root'}: ${i.message}`)
          .join('; ')
      } catch (e) {
        lastError = e instanceof Error ? e.message : 'JSON 解析失败'
      }
    }

    if (attempt < maxRepairs) {
      currentUser = [
        opts.user,
        `\n【上一次输出校验失败，请仅修正格式并直接输出合法 JSON】`,
        `校验错误：${lastError}`,
        `上一次输出片段：${lastRaw.slice(0, 600)}`,
      ].join('\n')
    }
  }

  return {
    ok: false,
    data: null,
    raw: lastRaw,
    error: lastError || '结构化输出解析失败',
    repaired: false,
    durationMs: Date.now() - t0,
  }
}

export interface AgentLoopConfig {
  name: string
  systemPrompt: string
  tools?: AgentTool[]
  skills?: AgentSkill[]
  maxSteps?: number
  maxContextChars?: number
  temperature?: number
  maxTokens?: number
  llmFn?: AgentLlmFn
  onEvent?: (ev: AgentEvent) => void
}

/**
 * pi-agent-core 风格的多轮智能体循环：
 * - 支持工具调用、Skill 渐进式注入、长上下文自动 Compaction、以及中途 `steer()` 指令插入。
 */
export class AgentLoop {
  private readonly cfg: Required<Pick<AgentLoopConfig, 'name' | 'systemPrompt' | 'maxSteps' | 'maxContextChars' | 'temperature' | 'maxTokens'>> & {
    tools: AgentTool[]
    skills: AgentSkill[]
    llmFn: AgentLlmFn
    onEvent?: (ev: AgentEvent) => void
  }

  private steeringQueue: string[] = []

  constructor(config: AgentLoopConfig) {
    this.cfg = {
      name: config.name,
      systemPrompt: config.systemPrompt,
      tools: config.tools ?? [],
      skills: config.skills ?? [],
      maxSteps: Math.max(1, config.maxSteps ?? 4),
      maxContextChars: Math.max(4_000, config.maxContextChars ?? 22_000),
      temperature: config.temperature ?? 0.2,
      maxTokens: config.maxTokens ?? 2048,
      llmFn: config.llmFn ?? defaultLlmFn,
      onEvent: config.onEvent,
    }
  }

  /** 运行中注入纠偏或追问指令（将在下一轮 LLM 调用前自动追加） */
  steer(instruction: string): void {
    const trimmed = instruction.trim()
    if (trimmed) this.steeringQueue.push(trimmed)
  }

  private buildSystemPrompt(): string {
    const parts: string[] = [this.cfg.systemPrompt.trim()]
    if (this.cfg.skills.length > 0) {
      const skillBlock = this.cfg.skills
        .map(s => `### Skill: ${s.name}\n${s.instructions.trim()}`)
        .join('\n\n')
      parts.push(`【已激活领域评估技能】\n${skillBlock}`)
    }
    if (this.cfg.tools.length > 0) {
      const toolLines = this.cfg.tools.map(
        t => `- ${t.name}（${t.label}）：${t.description} | 参数：${t.parameterHint}`,
      )
      parts.push(
        [
          '【工具调用协议】',
          '若需要补充内部经验或结构先例，必须且仅输出如下 JSON（不要混入解释文字）：',
          '{"tool_calls":[{"name":"工具名","arguments":{...}}]}',
          '若现有证据已充分，直接输出最终答案，不要再输出 tool_calls。',
          ...toolLines,
        ].join('\n'),
      )
    }
    return parts.join('\n\n')
  }

  private compactMessagesIfNeeded(messages: AgentMessage[], trace: AgentTraceEntry[], step: number): void {
    const totalChars = messages.reduce((sum, m) => sum + m.content.length, 0)
    if (totalChars <= this.cfg.maxContextChars || messages.length <= 3) return

    // 保留首条 user 问题与最近 2 条消息，对中间较长的 tool 证据进行截断压缩
    const beforeChars = totalChars
    for (let i = 1; i < messages.length - 2; i++) {
      if (messages[i].content.length > 1200) {
        messages[i] = {
          ...messages[i],
          content: `${messages[i].content.slice(0, 1000)}\n…[历史上下文已自动压缩，原长 ${messages[i].content.length} 字符]`,
        }
      }
    }
    const afterChars = messages.reduce((sum, m) => sum + m.content.length, 0)
    if (afterChars < beforeChars) {
      this.cfg.onEvent?.({ type: 'compaction', beforeChars, afterChars })
      trace.push({
        step,
        kind: 'compaction',
        name: 'context_compaction',
        summary: `上下文从 ${beforeChars} 字符压缩至 ${afterChars} 字符`,
        durationMs: 0,
      })
    }
  }

  async run(initialUserPrompt: string, signal?: AbortSignal): Promise<AgentRunResult> {
    const t0 = Date.now()
    const trace: AgentTraceEntry[] = []
    const messages: AgentMessage[] = [
      { role: 'user', content: initialUserPrompt, timestamp: Date.now() },
    ]

    if (this.cfg.skills.length > 0) {
      const skillIds = this.cfg.skills.map(s => s.id)
      this.cfg.onEvent?.({ type: 'skill', skills: skillIds })
      trace.push({
        step: 0,
        kind: 'skill',
        name: skillIds.join(', '),
        summary: `加载 ${skillIds.length} 项领域技能`,
        durationMs: 0,
      })
    }

    const system = this.buildSystemPrompt()
    const toolMap = new Map(this.cfg.tools.map(t => [t.name, t]))
    const allowedNames = new Set(toolMap.keys())

    let finalText = ''
    let steps = 0

    for (let step = 1; step <= this.cfg.maxSteps; step++) {
      if (signal?.aborted) {
        return {
          ok: false,
          text: '',
          error: 'aborted',
          steps,
          durationMs: Date.now() - t0,
          messages,
          trace,
        }
      }

      // 注入中途 steering 指令
      while (this.steeringQueue.length > 0) {
        const steerMsg = this.steeringQueue.shift()!
        messages.push({
          role: 'user',
          content: `【运行中纠偏指令】${steerMsg}`,
          timestamp: Date.now(),
        })
      }

      this.compactMessagesIfNeeded(messages, trace, step)

      const serializedUser = messages
        .map(m => {
          if (m.role === 'tool') return `[工具返回:${m.toolName ?? 'unknown'}]\n${m.content}`
          if (m.role === 'assistant') return `[助手]\n${m.content}`
          return `[用户]\n${m.content}`
        })
        .join('\n\n')

      // 最后一步禁止再调用工具，强制收敛产出最终回答
      const isLastStep = step === this.cfg.maxSteps
      const stepUser = isLastStep && this.cfg.tools.length > 0
        ? `${serializedUser}\n\n【系统提示】已达最大工具轮次，请勿再调用工具，直接基于已有证据输出最终结果。`
        : serializedUser

      steps = step
      const resp = await this.cfg.llmFn(
        {
          system,
          user: stepUser,
          temperature: this.cfg.temperature,
          maxTokens: this.cfg.maxTokens,
        },
        signal,
      )

      if (!resp.ok) {
        return {
          ok: false,
          text: '',
          error: resp.error || 'Agent LLM 调用失败',
          steps,
          durationMs: Date.now() - t0,
          messages,
          trace,
        }
      }

      const calls = isLastStep ? [] : tryParseToolCalls(resp.text, allowedNames)
      messages.push({
        role: 'assistant',
        content: resp.text,
        toolCalls: calls.length > 0 ? calls : undefined,
        timestamp: Date.now(),
      })

      if (calls.length === 0) {
        finalText = resp.text
        break
      }

      // 并行执行本轮工具调用
      const toolResults = await Promise.all(
        calls.map(async call => {
          const tool = toolMap.get(call.name)!
          const ts0 = Date.now()
          this.cfg.onEvent?.({
            type: 'tool_start',
            step,
            tool: call.name,
            args: call.arguments,
          })
          try {
            const parsedArgs = tool.parameters.safeParse(call.arguments)
            const validArgs = parsedArgs.success ? parsedArgs.data : call.arguments
            const out = await tool.execute(validArgs, signal)
            const ms = Date.now() - ts0
            this.cfg.onEvent?.({
              type: 'tool_end',
              step,
              tool: call.name,
              hitCount: out.hitCount ?? 0,
              durationMs: ms,
            })
            trace.push({
              step,
              kind: 'tool',
              name: call.name,
              args: call.arguments,
              hitCount: out.hitCount ?? 0,
              summary: `${tool.label} 命中 ${out.hitCount ?? 0} 条`,
              durationMs: ms,
            })
            return { call, text: out.text }
          } catch (e) {
            const ms = Date.now() - ts0
            const errMsg = e instanceof Error ? e.message : '工具执行异常'
            this.cfg.onEvent?.({
              type: 'tool_end',
              step,
              tool: call.name,
              hitCount: 0,
              durationMs: ms,
              error: errMsg,
            })
            trace.push({
              step,
              kind: 'tool',
              name: call.name,
              args: call.arguments,
              hitCount: 0,
              summary: `${tool.label} 失败：${errMsg}`,
              durationMs: ms,
            })
            return { call, text: `工具执行失败：${errMsg}` }
          }
        }),
      )

      for (const tr of toolResults) {
        messages.push({
          role: 'tool',
          toolCallId: tr.call.id,
          toolName: tr.call.name,
          content: tr.text.slice(0, 6000),
          timestamp: Date.now(),
        })
      }
    }

    const durationMs = Date.now() - t0
    this.cfg.onEvent?.({ type: 'done', finalText, steps, durationMs })
    return {
      ok: true,
      text: finalText,
      steps,
      durationMs,
      messages,
      trace,
    }
  }
}
