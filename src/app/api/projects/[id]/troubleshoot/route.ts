/**
 * POST /api/projects/[id]/troubleshoot — P5-2 项目湿实验故障诊断与二轮构建体救场接口。
 *
 * 聚合项目现有构建体台账、里程碑记录、关联评估作业的 llm-ctx.json（若有）以及
 * 人机共治复盘技能（自动屏蔽 disabled、优先 pinned），调用 `runProjectTroubleshootAgent`
 * 返回根因诊断、即时工艺调整建议与可直接写入项目台账的二轮救场构建体。
 */
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { NextResponse } from 'next/server'
import { getOwner } from '@/lib/eval/request-guard'
import { getProjectDetail, isValidJobIdFormat } from '@/lib/projects/service'
import { runWithLlmOverride, sanitizeLlmOverride } from '@/lib/eval/llm-provider'
import type { ReportContext } from '@/lib/eval/report'
import { listGovernedRetrospectiveRecords } from '@/lib/agent/skills/retrospective-skills'
import {
  runProjectTroubleshootAgent,
  TROUBLESHOOT_SYMPTOMS,
  type TroubleshootSymptom,
} from '@/lib/agent/troubleshoot-agent'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 120

interface TroubleshootBody {
  symptom?: string
  symptomDescription?: string
  llm?: { providerKey?: string; baseUrl?: string; apiKey?: string; model?: string }
}

function normalizeSymptom(v?: string): TroubleshootSymptom {
  if (v && (TROUBLESHOOT_SYMPTOMS as readonly string[]).includes(v)) {
    return v as TroubleshootSymptom
  }
  return 'general'
}

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params
    const owner = getOwner(req)
    const project = await getProjectDetail(id, owner)
    if (!project) {
      return NextResponse.json({ ok: false, error: '项目不存在' }, { status: 404 })
    }

    const body = (await req.json().catch(() => ({}))) as TroubleshootBody
    const symptom = normalizeSymptom(body.symptom)
    const symptomDescription =
      typeof body.symptomDescription === 'string' ? body.symptomDescription.trim().slice(0, 600) : undefined

    // 仅从当前请求属主有权访问的 linkedJobs 读取 llm-ctx.json，并严格校验作业 ID 格式防止路径穿越
    let reportCtx: ReportContext | null = null
    const ownedDoneIds = (project.linkedJobs ?? [])
      .filter(j => j.status === 'done' && isValidJobIdFormat(j.id))
      .map(j => j.id)
    const ownedOtherIds = (project.linkedJobs ?? [])
      .filter(j => j.status !== 'done' && isValidJobIdFormat(j.id))
      .map(j => j.id)
    const candidateIds = [...new Set([...ownedDoneIds, ...ownedOtherIds])]
    const reportsRoot = path.resolve(process.cwd(), 'db', 'reports')
    for (const jid of candidateIds) {
      try {
        const ctxPath = path.resolve(reportsRoot, jid, 'llm-ctx.json')
        const rel = path.relative(reportsRoot, ctxPath)
        if (rel.startsWith('..') || path.isAbsolute(rel)) continue
        const parsed = JSON.parse(await fs.readFile(ctxPath, 'utf-8')) as { ctx?: ReportContext }
        if (parsed?.ctx) {
          reportCtx = parsed.ctx
          break
        }
      } catch {
        // 该作业无快照则尝试下一个
      }
    }

    // 加载人机共治的实验室复盘经验（跳过已停用，置顶优先）
    let governedLessons: string[] = []
    try {
      const records = await listGovernedRetrospectiveRecords({ maxRecords: 40 })
      governedLessons = records
        .filter(r => !r.disabled && (r.editedLesson || r.lessonsLearned))
        .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)))
        .slice(0, 6)
        .map(r => `[${r.projectCode}${r.pinned ? '·置顶' : ''}] ${r.editedLesson || r.lessonsLearned}`)
    } catch {
      governedLessons = []
    }

    const llmOverride = sanitizeLlmOverride(body.llm)
    const outcome = await runWithLlmOverride(llmOverride, () =>
      runProjectTroubleshootAgent(
        {
          projectCode: project.code,
          projectName: project.name,
          methodGoal: project.methodGoal,
          targetIds: project.targetIds,
          symptom,
          symptomDescription,
          constructs: project.constructs.map(c => ({
            name: c.name,
            targetId: c.targetId,
            range: c.range,
            mutation: c.mutation,
            vector: c.vector,
            tag: c.tag,
            host: c.host,
            status: c.status,
            expressionLevel: c.expressionLevel,
            solubility: c.solubility,
            notes: c.notes,
          })),
          milestones: project.milestones.map(m => ({
            stage: m.stage,
            title: m.title,
            status: m.status,
            notes: m.notes,
            lessonsLearned: m.lessonsLearned,
          })),
          reportCtx,
          governedLessons,
        },
        { signal: req.signal },
      ),
    )

    return NextResponse.json({
      ok: true,
      plan: outcome.plan,
      usedFallback: outcome.usedFallback,
      warning: outcome.usedFallback ? outcome.error : undefined,
      hasEvalSnapshot: Boolean(reportCtx),
      agentMeta: {
        durationMs: outcome.durationMs,
        toolTrace: outcome.toolTrace,
      },
    })
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : '故障诊断失败' },
      { status: 500 },
    )
  }
}
