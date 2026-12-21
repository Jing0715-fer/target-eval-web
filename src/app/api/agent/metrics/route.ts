/**
 * GET /api/agent/metrics — P3-3 EvalOps 质量可观测指标接口。
 *
 * 按 ownerKey 隔离统计本人最近已完成评估作业的 Agent 复核质量（Critic 首轮通过率、
 * 定向修订率、工具命中率、技能触发分布、局部重评次数），并合并 `db/bench-history.jsonl`
 * 趋势记录与进程内分角色模型路由统计。
 */
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getOwner, ownerListFilter } from '@/lib/eval/request-guard'
import type { JobSummary } from '@/lib/eval/types'
import { computeEvalOpsMetrics } from '@/lib/agent/evalops-metrics'
import { getRecentAgentRoleMetrics } from '@/lib/agent/model-router'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  try {
    const owner = getOwner(req)
    const url = new URL(req.url)
    const rawLimit = Number(url.searchParams.get('limit') ?? '100')
    const limit = Number.isFinite(rawLimit) ? Math.min(200, Math.max(1, Math.trunc(rawLimit))) : 100

    const jobs = await db.evaluationJob.findMany({
      where: {
        ...ownerListFilter(owner),
        status: 'done',
      },
      orderBy: { createdAt: 'desc' },
      take: limit,
      select: { summary: true },
    })

    const summaries: Array<Pick<JobSummary, 'scores'> | null> = jobs.map(j => {
      if (!j.summary) return null
      try {
        return JSON.parse(j.summary) as JobSummary
      } catch {
        return null
      }
    })

    let benchHistoryRaw = ''
    try {
      benchHistoryRaw = await fs.readFile(path.join(process.cwd(), 'db', 'bench-history.jsonl'), 'utf-8')
    } catch {
      benchHistoryRaw = ''
    }

    const metrics = computeEvalOpsMetrics({
      summaries,
      benchHistoryRaw,
      roleMetrics: getRecentAgentRoleMetrics(),
    })

    return NextResponse.json({ ok: true, metrics })
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : '获取 Agent 指标失败' },
      { status: 500 },
    )
  }
}
