/**
 * POST /api/jobs/[id]/reeval — 科学家「注入实验假设 · 局部重评」接口（P0）。
 *
 * 设计要点：
 * 1. 复用已缓存的 UniProt / PDB / BLAST / 覆盖率 / 寡聚 / 互作证据（优先读 db/reports/{id}/llm-ctx.json，
 *    无快照时降级读取 job.summaryJson），10–20 秒内仅重跑多阶段 Agent 评估复核 + Critic 质检；
 * 2. 每次重评都从 computeScores 确定性规则基线重新叠加 ±2 复核提案，杜绝多次假设重评造成分值漂移叠加；
 * 3. 将新版 scores（含 llmAdjust.agentMeta：skillsLoaded、internalHitCount、criticPassed、toolTrace、userHypothesis）
 *    持久化回 EvaluationJob.summaryJson，并同步更新 llm-ctx.json（若存在）。
 */
import { NextResponse } from 'next/server'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { db } from '@/lib/db'
import { getOwner, isOwnedBy, notFound } from '@/lib/eval/request-guard'
import { getEngineSummary, runWithLlmOverride, sanitizeLlmOverride } from '@/lib/eval/llm-provider'
import { computeScores } from '@/lib/eval/score'
import { applyLlmScoreAdjust, type ScoreReviewInput } from '@/lib/eval/score-llm'
import type { ReportContext } from '@/lib/eval/report'
import type { JobSummary } from '@/lib/eval/types'
import { runAgenticScoreReview } from '@/lib/agent/eval-orchestrator'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 120

interface LlmCtxSnapshot {
  v: number
  ctx: ReportContext
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const owner = getOwner(req)

    const body = (await req.json().catch(() => ({}))) as {
      hypothesis?: string
      enableCritic?: boolean
      llm?: unknown
    }
    const hypothesis = typeof body.hypothesis === 'string' ? body.hypothesis.trim() : ''
    if (hypothesis.length < 2 || hypothesis.length > 800) {
      return NextResponse.json(
        { ok: false, error: '请输入 2–800 字的实验假设或约束条件' },
        { status: 400 },
      )
    }

    const job = await db.evaluationJob.findUnique({ where: { id } })
    if (!job || !isOwnedBy(job, owner)) return notFound()
    if (job.status !== 'done') {
      return NextResponse.json({ ok: false, error: '仅已完成的评估作业支持假设局部重评' }, { status: 400 })
    }

    let summary: JobSummary | null = null
    if (job.summary) {
      try {
        summary = JSON.parse(job.summary) as JobSummary
      } catch {
        summary = null
      }
    }
    if (!summary?.uniprot) {
      return NextResponse.json({ ok: false, error: '该评估作业缺少摘要数据，无法局部重评' }, { status: 400 })
    }

    // 优先读取评估落盘的完整证据快照（db/reports/{id}/llm-ctx.json）
    const ctxPath = path.join(process.cwd(), 'db', 'reports', id, 'llm-ctx.json')
    let snapshot: LlmCtxSnapshot | null = null
    try {
      const raw = await fs.readFile(ctxPath, 'utf-8')
      const parsed = JSON.parse(raw) as LlmCtxSnapshot
      if (parsed && parsed.ctx && Array.isArray(parsed.ctx.directPdbs)) {
        snapshot = parsed
      }
    } catch {
      snapshot = null
    }

    // N1 修复：无完整证据快照（llm-ctx.json）时拒绝用空证据重算规则基线，防止扭曲并覆盖既有作业评分
    if (!snapshot?.ctx) {
      return NextResponse.json(
        {
          ok: false,
          error: '该评估作业缺少完整证据快照（如早期延迟报告或旧版作业），无法安全重算规则基线；请重新发起评估后再使用局部重评。',
        },
        { status: 400 },
      )
    }

    const ctx = snapshot.ctx
    const reviewInput: ScoreReviewInput = {
      sequenceLength: ctx.uniprot?.sequenceLength ?? summary.uniprot.sequenceLength ?? 0,
      features: ctx.uniprot?.features ?? [],
      directPdbs: ctx.directPdbs,
      blastHits: ctx.blastHits ?? [],
      coveragePercent: ctx.coverage?.coveragePercent ?? summary.coverage ?? 0,
      oligomer: ctx.oligomer ?? summary.oligomer ?? null,
      mwAugment: ctx.mwAugment ?? summary.mwAugment ?? null,
      interaction: ctx.interaction ?? summary.interaction ?? null,
      targetName: ctx.uniprot?.proteinName ?? summary.uniprot.proteinName ?? summary.targetIdentity?.name,
      uniprotId: ctx.uniprot?.uniprotId ?? summary.uniprot.uniprotId,
      goal: ctx.goal || undefined,
      gapText: ctx.gapText || undefined,
      ligandCount:
        new Set(ctx.directPdbs.flatMap(p => p.ligands.map(l => l.split('(')[0].trim()))).size ||
        undefined,
      literatureCount: ctx.literature?.length ?? 0,
    }

    // 始终从纯确定性规则基线重算，防止反复重评导致 ±2 偏移叠加
    const ruleScores = computeScores(reviewInput)
    const llmOverride = sanitizeLlmOverride(body.llm)

    const result = await runWithLlmOverride(llmOverride, async () => {
      // N2 修复：透传 parentSignal，避免客户端断开被编排器误判为内部超时而触发单次兜底并回写库
      const out = await runAgenticScoreReview(reviewInput, ruleScores, {
        signal: req.signal,
        parentSignal: req.signal,
        enableCritic: body.enableCritic !== false,
        userHypothesis: hypothesis,
      })
      if (!out.ok || !out.proposal) {
        return { ok: false as const, error: out.error || '局部重评未能生成有效提案' }
      }
      const engine = await getEngineSummary()
      const applied = applyLlmScoreAdjust(ruleScores, out.proposal, {
        engine,
        durationMs: out.durationMs,
        agentMeta: {
          skillsLoaded: out.skillsLoaded,
          internalHitCount: out.internalHitCount,
          criticPassed: out.criticPassed,
          criticIssues: out.criticIssues,
          revised: out.revised,
          userHypothesis: hypothesis,
          reevalAt: new Date().toISOString(),
          toolTrace: out.toolTrace.map(t => ({
            step: t.step,
            kind: t.kind,
            name: t.name,
            hitCount: t.hitCount,
            summary: t.summary,
            durationMs: t.durationMs,
          })),
        },
      })
      return { ok: true as const, applied }
    })

    // N2 修复：客户端在复核完成瞬间断开时禁止回写数据库与快照
    if (req.signal.aborted) {
      return NextResponse.json({ ok: false, error: '客户端已取消局部重评' }, { status: 499 })
    }

    if (!result.ok) {
      return NextResponse.json({ ok: false, error: result.error }, { status: 500 })
    }

    const updatedSummary: JobSummary = {
      ...summary,
      scores: result.applied.scores,
    }

    await db.evaluationJob.update({
      where: { id },
      data: { summary: JSON.stringify(updatedSummary) },
    })

    // 若存在 llm-ctx.json，同步回写最新 scores（失败不阻塞主响应）
    if (snapshot) {
      try {
        snapshot.ctx.scores = result.applied.scores
        await fs.writeFile(ctxPath, JSON.stringify(snapshot), 'utf-8')
      } catch { /* ignore */ }
    }

    return NextResponse.json({
      ok: true,
      scores: result.applied.scores,
      llmAdjust: result.applied.info,
    })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '局部重评失败' },
      { status: 500 },
    )
  }
}
