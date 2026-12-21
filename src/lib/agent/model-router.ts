/**
 * P3-3：分角色模型路由（Role-Based Model Routing）+ 进程内角色调用指标采集。
 *
 * 允许为不同 Agent 角色分配不同模型，例如：
 * - `specialist` / `designer`：强推理模型（如 deepseek-v4.1-flash-1214 / claude-sonnet）
 * - `critic` / `repair`：低延迟轻量模型，在保证校验质量的同时压低 30–50% 端到端延迟
 *
 * 优先级：显式传入 `roleModels[role]` > 环境变量 `AGENT_MODEL_<ROLE>` > 当前请求 `ActiveLlmConfig.model`。
 * 当调用方注入了自定义 `baseLlmFn`（如单测 mock）时直接透传，不触发真实网络请求。
 */
import { getActiveLlmConfig, runWithLlmOverride, unifiedLlmChat } from '@/lib/eval/llm-provider'
import { stripReasoning } from '@/lib/eval/llm'
import type { AgentLlmFn } from './types'

export type AgentRoleName = 'specialist' | 'critic' | 'repair' | 'comparator' | 'designer'

export type RoleModelMap = Partial<Record<AgentRoleName, string>>

export interface RoleCallMetric {
  role: AgentRoleName
  model: string
  ok: boolean
  durationMs: number
  ts: number
}

const MAX_ROLE_METRICS = 300
const g = globalThis as unknown as { __agentRoleMetrics?: RoleCallMetric[] }
const roleMetricRing: RoleCallMetric[] = (g.__agentRoleMetrics ??= [])

export function recordAgentRoleMetric(entry: RoleCallMetric): void {
  roleMetricRing.push(entry)
  if (roleMetricRing.length > MAX_ROLE_METRICS) {
    roleMetricRing.splice(0, roleMetricRing.length - MAX_ROLE_METRICS)
  }
}

export function getRecentAgentRoleMetrics(): RoleCallMetric[] {
  return [...roleMetricRing]
}

export function clearAgentRoleMetrics(): void {
  roleMetricRing.length = 0
}

const ROLE_ENV_KEYS: Record<AgentRoleName, string> = {
  specialist: 'AGENT_MODEL_SPECIALIST',
  critic: 'AGENT_MODEL_CRITIC',
  repair: 'AGENT_MODEL_REPAIR',
  comparator: 'AGENT_MODEL_COMPARATOR',
  designer: 'AGENT_MODEL_DESIGNER',
}

/** 解析指定角色生效的模型 ID（显式配置 > 环境变量 > 活跃默认模型） */
export function resolveModelForRole(
  role: AgentRoleName,
  defaultModel: string | undefined,
  roleModels?: RoleModelMap,
  env: Record<string, string | undefined> = process.env,
): string | undefined {
  const explicit = roleModels?.[role]?.trim()
  if (explicit) return explicit
  const fromEnv = env[ROLE_ENV_KEYS[role]]?.trim()
  if (fromEnv) return fromEnv
  return defaultModel?.trim() || undefined
}

/**
 * 构造按角色路由的 `AgentLlmFn`。
 * - 若传入 `baseLlmFn`（单测/自定义调用器），直接透传并记录角色指标；
 * - 否则基于当前 AsyncLocalStorage 激活的供应商（复用 baseUrl/apiKey）仅覆写该角色的 model ID。
 */
export function createRoleRoutedLlmFn(
  role: AgentRoleName,
  baseLlmFn?: AgentLlmFn,
  roleModels?: RoleModelMap,
): AgentLlmFn {
  if (baseLlmFn) {
    return async (req, signal) => {
      const res = await baseLlmFn(req, signal)
      recordAgentRoleMetric({
        role,
        model: roleModels?.[role] ?? 'injected',
        ok: res.ok,
        durationMs: res.durationMs,
        ts: Date.now(),
      })
      return res
    }
  }

  return async (req, signal) => {
    const active = await getActiveLlmConfig()
    const targetModel = resolveModelForRole(role, active?.model, roleModels)

    const execChat = () =>
      unifiedLlmChat(
        {
          system: req.system,
          user: req.user,
          temperature: req.temperature,
          maxTokens: req.maxTokens,
        },
        signal,
      )

    const res =
      active && targetModel && targetModel !== active.model
        ? await runWithLlmOverride(
            {
              providerKey: active.providerKey,
              baseUrl: active.baseUrl,
              apiKey: active.apiKey,
              model: targetModel,
            },
            execChat,
          )
        : await execChat()

    recordAgentRoleMetric({
      role,
      model: targetModel ?? active?.model ?? 'builtin',
      ok: res.ok,
      durationMs: res.durationMs,
      ts: Date.now(),
    })

    return {
      ok: res.ok,
      text: res.ok ? stripReasoning(res.text) : '',
      error: res.error,
      durationMs: res.durationMs,
    }
  }
}
