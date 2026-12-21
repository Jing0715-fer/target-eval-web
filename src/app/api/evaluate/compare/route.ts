/**
 * POST /api/evaluate/compare — 多靶点 / 竞品横向对比 Agent 接口（P2-A）。
 *
 * 接收 ≥2 个已完成的评估作业 ID（严格校验 ownerKey 归属），加载各靶点量化证据，
 * 调用 `runMultiTargetComparisonAgent` 生成优先级排序（P0/P1/P2）、跨靶点风险矩阵
 * 与 CRO 资源分配建议；LLM 不可用时自动降级为确定性排序矩阵。
 */
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getOwner, isOwnedBy, notFound } from '@/lib/eval/request-guard'
import { loadMergedTargets } from '@/lib/eval/report-merged'
import { runWithLlmOverride, sanitizeLlmOverride } from '@/lib/eval/llm-provider'
import {
  runMultiTargetComparisonAgent,
  type MultiTargetCandidate,
} from '@/lib/agent/multi-target-agent'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 120

interface CompareRequestBody {
  jobIds?: string[]
  goal?: string
  relationSummary?: string
  llm?: { providerKey?: string; baseUrl?: string; apiKey?: string; model?: string }
}

export async function POST(req: Request) {
  try {
    const owner = getOwner(req)
    const body = (await req.json().catch(() => ({}))) as CompareRequestBody
    const rawIds = Array.isArray(body.jobIds) ? body.jobIds : []
    const jobIds = [...new Set(rawIds.map(id => String(id).trim()).filter(Boolean))].slice(0, 12)

    if (jobIds.length < 2) {
      return NextResponse.json(
        { ok: false, error: '多靶点横向对比至少需要 2 个已完成的评估作业 ID' },
        { status: 400 },
      )
    }

    const jobs = await db.evaluationJob.findMany({
      where: { id: { in: jobIds } },
      select: { id: true, status: true, ownerKey: true, ownerMask: true },
    })

    if (jobs.length !== jobIds.length || jobs.some(j => !isOwnedBy(j, owner))) {
      return notFound()
    }
    const notDone = jobs.filter(j => j.status !== 'done')
    if (notDone.length > 0) {
      return NextResponse.json(
        { ok: false, error: '仅支持对已完成的评估作业执行横向对比' },
        { status: 400 },
      )
    }

    const targets = await loadMergedTargets(jobIds)
    if (targets.length < 2) {
      return NextResponse.json(
        { ok: false, error: '未能加载足够的靶点摘要数据用于横向对比' },
        { status: 400 },
      )
    }

    const candidates: MultiTargetCandidate[] = targets.map(t => {
      const bestRes = t.directPdbs.reduce<number | null>(
        (best, p) => (p.resolution != null && (best == null || p.resolution < best) ? p.resolution : best),
        null,
      )
      const bestIdentity =
        t.blastHits.length > 0 ? Math.max(...t.blastHits.map(b => b.identity)) : null
      return {
        jobId: t.jobId,
        label: t.label,
        uniprotId: t.uniprotId,
        proteinName: t.proteinName,
        organism: t.organism,
        sequenceLength: t.sequenceLength,
        overallScore: t.scores.overall.score,
        xrayScore: t.scores.xray.score,
        cryoemScore: t.scores.cryoem.score,
        nmrScore: t.scores.nmr.score,
        directPdbCount: t.directPdbs.length,
        bestResolution: bestRes,
        coveragePercent: t.coveragePercent,
        blastHitCount: t.blastHits.length,
        bestIdentity,
        oligomerSummary: t.oligomer?.label,
      }
    })

    const llmOverride = sanitizeLlmOverride(body.llm)
    const outcome = await runWithLlmOverride(llmOverride, () =>
      runMultiTargetComparisonAgent(candidates, {
        goal: typeof body.goal === 'string' ? body.goal.slice(0, 1000) : undefined,
        relationSummary:
          typeof body.relationSummary === 'string' ? body.relationSummary.slice(0, 600) : undefined,
        signal: req.signal,
      }),
    )

    if (req.signal.aborted) {
      return NextResponse.json({ ok: false, error: '客户端已取消对比请求' }, { status: 499 })
    }

    return NextResponse.json({
      ok: true,
      comparison: outcome.comparison,
      usedFallback: outcome.usedFallback,
      warning: outcome.usedFallback ? outcome.error : undefined,
      agentMeta: {
        durationMs: outcome.durationMs,
        internalHitCount: outcome.internalHitCount,
        toolTrace: outcome.toolTrace,
      },
    })
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : '多靶点对比失败' },
      { status: 500 },
    )
  }
}
