/**
 * P3-3：EvalOps 质量指标聚合引擎。
 *
 * 聚合三类可观测数据：
 * 1. 已完成评估作业的 `scores.llmAdjust.agentMeta`（Critic 首轮通过率、定向修订率、
 *    平均耗时、内部经验命中数、技能触发分布、各工具调用次数与命中率、局部重评次数）；
 * 2. `db/bench-history.jsonl` 基准跑分历史趋势（离线/在线 passRate 与延迟）；
 * 3. 进程内分角色模型路由统计（specialist / critic / repair / comparator / designer）。
 */
import type { JobSummary } from '@/lib/eval/types'
import type { AgentRoleName, RoleCallMetric } from './model-router'

export interface BenchHistoryPoint {
  timestamp: string
  mode: string
  model: string
  passed: number
  total: number
  passRate: number
  totalDurationMs: number
}

export interface ToolUsageStat {
  name: string
  calls: number
  totalHits: number
  hitRate: number
  avgDurationMs: number
}

export interface RoleRoutingStat {
  role: AgentRoleName
  calls: number
  successRate: number
  avgDurationMs: number
  modelsUsed: string[]
}

export interface EvalOpsMetricsReport {
  generatedAt: string
  jobs: {
    scanned: number
    withLlmReview: number
    withAgentMeta: number
    reevalCount: number
    criticFirstPassCount: number
    criticFirstPassRate: number
    criticRevisionCount: number
    criticRevisionRate: number
    avgReviewDurationMs: number
    avgInternalHitCount: number
  }
  skills: Array<{ id: string; count: number }>
  tools: ToolUsageStat[]
  roleRouting: RoleRoutingStat[]
  benchTrend: BenchHistoryPoint[]
}

export function parseBenchHistoryJsonl(raw: string, maxPoints = 30): BenchHistoryPoint[] {
  if (!raw.trim()) return []
  const points: BenchHistoryPoint[] = []
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    try {
      const obj = JSON.parse(trimmed) as Partial<BenchHistoryPoint>
      if (typeof obj.timestamp === 'string' && typeof obj.passRate === 'number') {
        points.push({
          timestamp: obj.timestamp,
          mode: String(obj.mode ?? 'offline'),
          model: String(obj.model ?? 'deterministic'),
          passed: Number(obj.passed ?? 0),
          total: Number(obj.total ?? 0),
          passRate: obj.passRate,
          totalDurationMs: Number(obj.totalDurationMs ?? 0),
        })
      }
    } catch {
      // 忽略损坏单行
    }
  }
  return points.slice(-maxPoints)
}

export function computeEvalOpsMetrics(params: {
  summaries: Array<Pick<JobSummary, 'scores'> | null | undefined>
  benchHistoryRaw?: string
  roleMetrics?: RoleCallMetric[]
}): EvalOpsMetricsReport {
  let withLlmReview = 0
  let withAgentMeta = 0
  let reevalCount = 0
  let criticFirstPassCount = 0
  let criticRevisionCount = 0
  let durationSum = 0
  let durationCount = 0
  let internalHitSum = 0

  const skillCounts = new Map<string, number>()
  const toolAcc = new Map<string, { calls: number; hits: number; hitCalls: number; durationSum: number }>()

  for (const s of params.summaries) {
    const adj = s?.scores?.llmAdjust
    if (!adj) continue
    withLlmReview += 1
    if (typeof adj.durationMs === 'number' && adj.durationMs >= 0) {
      durationSum += adj.durationMs
      durationCount += 1
    }

    const meta = adj.agentMeta
    if (!meta) continue
    withAgentMeta += 1
    if (meta.reevalAt) reevalCount += 1
    if (meta.revised) criticRevisionCount += 1
    if (meta.criticPassed && !meta.revised) criticFirstPassCount += 1
    internalHitSum += meta.internalHitCount ?? 0

    for (const sk of meta.skillsLoaded ?? []) {
      skillCounts.set(sk, (skillCounts.get(sk) ?? 0) + 1)
    }

    for (const tr of meta.toolTrace ?? []) {
      if (tr.kind !== 'tool') continue
      const cur = toolAcc.get(tr.name) ?? { calls: 0, hits: 0, hitCalls: 0, durationSum: 0 }
      cur.calls += 1
      const hc = tr.hitCount ?? 0
      cur.hits += hc
      if (hc > 0) cur.hitCalls += 1
      cur.durationSum += tr.durationMs ?? 0
      toolAcc.set(tr.name, cur)
    }
  }

  const skills = [...skillCounts.entries()]
    .map(([id, count]) => ({ id, count }))
    .sort((a, b) => b.count - a.count)

  const tools: ToolUsageStat[] = [...toolAcc.entries()]
    .map(([name, st]) => ({
      name,
      calls: st.calls,
      totalHits: st.hits,
      hitRate: Number((st.hitCalls / Math.max(1, st.calls)).toFixed(3)),
      avgDurationMs: Math.round(st.durationSum / Math.max(1, st.calls)),
    }))
    .sort((a, b) => b.calls - a.calls)

  const roleAcc = new Map<AgentRoleName, { calls: number; ok: number; durationSum: number; models: Set<string> }>()
  for (const m of params.roleMetrics ?? []) {
    const cur = roleAcc.get(m.role) ?? { calls: 0, ok: 0, durationSum: 0, models: new Set<string>() }
    cur.calls += 1
    if (m.ok) cur.ok += 1
    cur.durationSum += m.durationMs
    if (m.model) cur.models.add(m.model)
    roleAcc.set(m.role, cur)
  }

  const roleRouting: RoleRoutingStat[] = [...roleAcc.entries()].map(([role, st]) => ({
    role,
    calls: st.calls,
    successRate: Number((st.ok / Math.max(1, st.calls)).toFixed(3)),
    avgDurationMs: Math.round(st.durationSum / Math.max(1, st.calls)),
    modelsUsed: [...st.models],
  }))

  return {
    generatedAt: new Date().toISOString(),
    jobs: {
      scanned: params.summaries.length,
      withLlmReview,
      withAgentMeta,
      reevalCount,
      criticFirstPassCount,
      criticFirstPassRate: Number((criticFirstPassCount / Math.max(1, withAgentMeta)).toFixed(3)),
      criticRevisionCount,
      criticRevisionRate: Number((criticRevisionCount / Math.max(1, withAgentMeta)).toFixed(3)),
      avgReviewDurationMs: durationCount > 0 ? Math.round(durationSum / durationCount) : 0,
      avgInternalHitCount: withAgentMeta > 0 ? Number((internalHitSum / withAgentMeta).toFixed(2)) : 0,
    },
    skills,
    tools,
    roleRouting,
    benchTrend: parseBenchHistoryJsonl(params.benchHistoryRaw ?? ''),
  }
}
