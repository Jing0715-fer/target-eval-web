/**
 * POST /api/jobs/[id]/design-constructs — P3-2 实验设计闭环 Agent 接口。
 *
 * 读取已完成评估作业的 `db/reports/{id}/llm-ctx.json` 完整证据快照，
 * 调用 `runConstructDesignAgent` 生成 3–5 个可执行构建体（含载体/标签/宿主/纯化初筛矩阵）
 * 以及可直接导入 `/projects` 构建矩阵的 `projectConstructs`。
 */
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getOwner, isOwnedBy, notFound } from '@/lib/eval/request-guard'
import { runWithLlmOverride, sanitizeLlmOverride } from '@/lib/eval/llm-provider'
import type { ReportContext } from '@/lib/eval/report'
import {
  analyzeOrderedCoreAndDisorder,
  mapPlanToProjectConstructs,
  runConstructDesignAgent,
} from '@/lib/agent/construct-designer-agent'
import {
  computeConstructBiophysics,
  type ConstructStructure3dMeta,
} from '@/lib/eval/construct-biophysics'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 120

interface DesignConstructsBody {
  preferredMethod?: 'X-ray' | 'Cryo-EM' | 'NMR' | 'auto'
  constraints?: string
  enableExternalTools?: boolean
  llm?: { providerKey?: string; baseUrl?: string; apiKey?: string; model?: string }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params
    const owner = getOwner(req)
    const job = await db.evaluationJob.findUnique({
      where: { id },
      select: { id: true, status: true, ownerKey: true, ownerMask: true, uniprotId: true },
    })

    if (!job || !isOwnedBy(job, owner)) {
      return notFound()
    }
    if (job.status !== 'done') {
      return NextResponse.json(
        { ok: false, error: '仅支持对已完成的评估作业生成构建体设计方案' },
        { status: 400 },
      )
    }

    const ctxPath = path.join(process.cwd(), 'db', 'reports', id, 'llm-ctx.json')
    let ctx: ReportContext | null = null
    try {
      const raw = JSON.parse(await fs.readFile(ctxPath, 'utf-8')) as { ctx?: ReportContext }
      ctx = raw?.ctx ?? null
    } catch {
      ctx = null
    }

    if (!ctx) {
      return NextResponse.json(
        {
          ok: false,
          error: '该评估作业缺少完整证据快照（llm-ctx.json），无法基于结构域与先例边界生成构建体设计，请重新发起评估后再试。',
        },
        { status: 400 },
      )
    }

    const body = (await req.json().catch(() => ({}))) as DesignConstructsBody
    const preferredMethod =
      body.preferredMethod === 'X-ray' ||
      body.preferredMethod === 'Cryo-EM' ||
      body.preferredMethod === 'NMR'
        ? body.preferredMethod
        : 'auto'

    const llmOverride = sanitizeLlmOverride(body.llm)
    const outcome = await runWithLlmOverride(llmOverride, () =>
      runConstructDesignAgent(ctx!, {
        preferredMethod,
        constraints: typeof body.constraints === 'string' ? body.constraints.slice(0, 500) : undefined,
        enableExternalTools: body.enableExternalTools !== false,
        signal: req.signal,
      }),
    )

    if (req.signal.aborted) {
      return NextResponse.json({ ok: false, error: '客户端已取消构建体设计请求' }, { status: 499 })
    }

    const targetId = ctx.uniprot?.uniprotId ?? job.uniprotId ?? id
    const projectConstructs = mapPlanToProjectConstructs(outcome.plan, targetId)
    const sequenceTracks = analyzeOrderedCoreAndDisorder(ctx).tracks
    const constructBiophysics = outcome.plan.constructs.map(c =>
      computeConstructBiophysics(ctx.sequence, c.startAa, c.endAa, sequenceTracks.features, c.host),
    )

    let structure3d: ConstructStructure3dMeta | null = null
    if (ctx.alphafold?.available && ctx.alphafold.modelId) {
      const ver = ctx.alphafold.version ?? 4
      structure3d = {
        source: 'alphafold',
        label: `AlphaFold ${ctx.alphafold.modelId} (v${ver})`,
        url: `https://alphafold.ebi.ac.uk/files/${encodeURIComponent(ctx.alphafold.modelId)}-model_v${ver}.cif`,
        format: 'mmcif',
        afModelId: ctx.alphafold.modelId,
      }
    } else if (ctx.directPdbs?.[0]?.pdbId) {
      const pdbId = ctx.directPdbs[0].pdbId.toUpperCase()
      structure3d = {
        source: 'pdb',
        label: `RCSB PDB ${pdbId}`,
        url: `https://files.rcsb.org/download/${encodeURIComponent(pdbId)}.cif`,
        format: 'mmcif',
        pdbId,
      }
    }

    return NextResponse.json({
      ok: true,
      plan: outcome.plan,
      projectConstructs,
      sequenceTracks,
      constructBiophysics,
      structure3d,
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
      { ok: false, error: err instanceof Error ? err.message : '构建体设计失败' },
      { status: 500 },
    )
  }
}
