import type { z } from 'zod'

export type AgentRole = 'system' | 'user' | 'assistant' | 'tool'

export interface AgentToolCall {
  id: string
  name: string
  arguments: Record<string, unknown>
}

export interface AgentMessage {
  role: AgentRole
  content: string
  toolCalls?: AgentToolCall[]
  toolCallId?: string
  toolName?: string
  timestamp: number
}

export interface AgentToolResult {
  text: string
  hitCount?: number
  meta?: Record<string, unknown>
}

export interface AgentTool<TSchema extends z.ZodTypeAny = z.ZodTypeAny> {
  name: string
  label: string
  description: string
  parameters: TSchema
  /** JSON Schema 简述，供跨供应商 JSON 工具调用协议使用 */
  parameterHint: string
  execute: (args: z.infer<TSchema>, signal?: AbortSignal) => Promise<AgentToolResult>
}

export interface AgentSkill {
  id: string
  name: string
  description: string
  instructions: string
}

export interface AgentTraceEntry {
  step: number
  kind: 'skill' | 'tool' | 'compaction' | 'critic' | 'revision'
  name: string
  args?: Record<string, unknown>
  hitCount?: number
  summary: string
  durationMs: number
}

export type AgentEvent =
  | { type: 'status'; phase: string; message: string }
  | { type: 'skill'; skills: string[] }
  | { type: 'tool_start'; step: number; tool: string; args: Record<string, unknown> }
  | { type: 'tool_end'; step: number; tool: string; hitCount: number; durationMs: number; error?: string }
  | { type: 'compaction'; beforeChars: number; afterChars: number }
  | { type: 'critic'; passed: boolean; issues: string[] }
  | { type: 'done'; finalText: string; steps: number; durationMs: number }

export interface AgentLlmRequest {
  system: string
  user: string
  temperature?: number
  maxTokens?: number
}

export interface AgentLlmResponse {
  ok: boolean
  text: string
  error?: string
  durationMs: number
}

/** 可注入的底层 LLM 调用函数（默认绑定 src/lib/eval/llm-provider.ts 的 unifiedLlmChat） */
export type AgentLlmFn = (
  req: AgentLlmRequest,
  signal?: AbortSignal,
) => Promise<AgentLlmResponse>

export interface AgentRunResult {
  ok: boolean
  text: string
  error?: string
  steps: number
  durationMs: number
  messages: AgentMessage[]
  trace: AgentTraceEntry[]
}
