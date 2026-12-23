/**
 * GET  /api/projects/risk-radar — 返回规则版跨项目风险雷达与周一站会一页纸
 * POST /api/projects/risk-radar — 支持：
 *   - useLlm: true 调用 LLM 生成 AI 研判摘要（失败自动回退规则版，不抛 500/502）
 *   - format: 'json' | 'md' | 'html'
 */
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { db } from '@/lib/db'
import { ensureKbSchema } from '@/lib/kb/schema-init'
import { runWithLlmOverride, sanitizeLlmOverride } from '@/lib/eval/llm-provider'
import { generateStructured } from '@/lib/agent/runtime'
import {
  buildFallbackStandupBrief,
  buildStandupMarkdown,
  renderStandupOnePagerHtml,
  type RiskRadarProjectInput,
  type StandupOnePagerResult,
} from '@/lib/projects/risk-radar'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 90

const AiStandupSchema = z.object({
  headline: z.string().min(1).max(320),
  agenda: z.array(
    z.object({
      topic: z.string().min(1).max(60),
      priority: z.enum(['high', 'medium', 'low']),
      summary: z.string().min(1).max(160),
      action: z.string().min(1).max(160),
    }),
  ).min(1).max(6),
  projectActions: z.array(
    z.object({
      id: z.string().min(1),
      recommendedAction: z.string().min(1).max(180),
    }),
  ).optional(),
})

function safeJsonArray(raw: string | null | undefined): string[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

async function loadRadarInputs(): Promise<RiskRadarProjectInput[]> {
  await ensureKbSchema()
  const rows = await db.project.findMany({
    where: { stage: { notIn: ['delivered', 'paused'] } },
    orderBy: { updatedAt: 'desc' },
    take: 120,
    select: {
      id: true,
      code: true,
      geniusCode: true,
      name: true,
      clientOrg: true,
      owner: true,
      stage: true,
      priority: true,
      dueDate: true,
      updatedAt: true,
      targetIdsJson: true,
      jobIdsJson: true,
      geniusMetaJson: true,
      milestones: {
        orderBy: { createdAt: 'desc' },
        take: 8,
        select: { status: true, recordedAt: true, createdAt: true },
      },
      _count: { select: { constructs: true, milestones: true } },
    },
  })

  return rows.map(row => {
    let geniusMeta: RiskRadarProjectInput['geniusMeta'] = null
    if (row.geniusMetaJson) {
      try {
        geniusMeta = JSON.parse(row.geniusMetaJson)
      } catch {
        geniusMeta = null
      }
    }
    const latest = row.milestones[0]
    return {
      id: row.id,
      code: row.code,
      geniusCode: row.geniusCode,
      name: row.name,
      clientOrg: row.clientOrg,
      owner: row.owner,
      stage: row.stage,
      priority: row.priority,
      dueDate: row.dueDate,
      updatedAt: row.updatedAt.toISOString(),
      targetIds: safeJsonArray(row.targetIdsJson),
      jobIds: safeJsonArray(row.jobIdsJson),
      geniusMeta,
      hasBlockedMilestone: row.milestones.some(m => m.status === 'blocked'),
      latestMilestoneFailed: latest?.status === 'failed',
      latestMilestoneAt: latest?.recordedAt || latest?.createdAt?.toISOString() || null,
      _count: row._count,
    }
  })
}

export async function GET(req: Request) {
  try {
    const url = new URL(req.url)
    const rawThreshold = Number(url.searchParams.get('staleDays'))
    const staleDaysThreshold = Number.isFinite(rawThreshold) && rawThreshold >= 1
      ? Math.min(90, Math.floor(rawThreshold))
      : 7
    const inputs = await loadRadarInputs()
    const brief = buildFallbackStandupBrief(inputs, staleDaysThreshold)
    return NextResponse.json({ ok: true, brief })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '加载跨项目风险雷达失败' },
      { status: 500 },
    )
  }
}

export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      staleDaysThreshold?: unknown
      useLlm?: unknown
      format?: unknown
      llm?: { providerKey?: string; baseUrl?: string; apiKey?: string; model?: string }
    }
    const rawThreshold = Number(body.staleDaysThreshold)
    const staleDaysThreshold = Number.isFinite(rawThreshold) && rawThreshold >= 1
      ? Math.min(90, Math.floor(rawThreshold))
      : 7
    const format = typeof body.format === 'string' ? body.format.trim().toLowerCase() : 'json'
    const inputs = await loadRadarInputs()
    let brief: StandupOnePagerResult = buildFallbackStandupBrief(inputs, staleDaysThreshold)

    if (body.useLlm && brief.radarItems.length > 0) {
      const llmOverride = sanitizeLlmOverride(body.llm)
      const payload = brief.radarItems.slice(0, 12).map(item => ({
        id: item.id,
        code: item.code,
        name: item.name,
        owner: item.owner || '未指派',
        stage: item.stageLabel,
        priority: item.priority,
        dueDate: item.dueDate,
        riskScore: item.riskScore,
        risks: item.risks.map(r => r.label),
      }))
      const system = [
        '你是结构生物学 CRO（冷冻电镜 / 蛋白表达纯化）项目总监，正在准备周一团队站会一页纸。',
        '请基于跨项目风险雷达 JSON 输出简洁、可执行、无废话的中文研判（严禁编造输入中不存在的数字或项目）。',
        '1. headline：1-2 句话指出整体风险格局与本周最优先破局的 1-2 个点。',
        '2. agenda：输出 2-4 条站会优先议题（topic / priority / summary / action）。',
        '3. projectActions：针对输入中的高风险项目给出 1 句具体可执行动作（recommendedAction）。',
        '严格返回 JSON 对象。',
      ].join('\n')

      try {
        const res = await runWithLlmOverride(llmOverride, () =>
          generateStructured({
            schema: AiStandupSchema,
            system,
            user: `在研统计：${JSON.stringify(brief.stats)}\n风险项目清单：${JSON.stringify(payload)}`,
            temperature: 0.2,
            maxTokens: 1600,
          }),
        )
        if (res.ok && res.data) {
          const actionById = new Map(
            (res.data.projectActions ?? []).map(a => [a.id, a.recommendedAction]),
          )
          const radarItems = brief.radarItems.map(item => ({
            ...item,
            recommendedAction: actionById.get(item.id) || item.recommendedAction,
          }))
          const ownerMap = new Map<string, string[]>()
          for (const item of radarItems.slice(0, 12)) {
            const key = item.owner?.trim() || '未指派'
            const list = ownerMap.get(key) ?? []
            list.push(`${item.code} ${item.name}（${item.risks.map(r => r.label).join(' / ')}）— ${item.recommendedAction}`)
            ownerMap.set(key, list)
          }
          const ownerFollowUps = Array.from(ownerMap.entries())
            .map(([owner, list]) => ({ owner, projectCount: list.length, items: list }))
            .sort((a, b) => b.projectCount - a.projectCount)

          const markdown = buildStandupMarkdown({
            headline: res.data.headline,
            portfolioHealth: brief.portfolioHealth,
            stats: brief.stats,
            radarItems,
            agenda: res.data.agenda,
            ownerFollowUps,
            staleDaysThreshold,
          })

          brief = {
            ...brief,
            mode: 'llm',
            headline: res.data.headline,
            radarItems,
            agenda: res.data.agenda,
            ownerFollowUps,
            markdown,
          }
        }
      } catch {
        // 自动回退到规则版 brief
      }
    }

    if (format === 'html') {
      const html = renderStandupOnePagerHtml(brief)
      const dateStr = new Date().toISOString().slice(0, 10)
      return new NextResponse(html, {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Disposition': `attachment; filename="monday-standup-${dateStr}.html"`,
        },
      })
    }

    if (format === 'md' || format === 'markdown') {
      const dateStr = new Date().toISOString().slice(0, 10)
      return new NextResponse(brief.markdown, {
        status: 200,
        headers: {
          'Content-Type': 'text/markdown; charset=utf-8',
          'Content-Disposition': `attachment; filename="monday-standup-${dateStr}.md"`,
        },
      })
    }

    return NextResponse.json({ ok: true, brief })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '生成 AI 风险雷达与站会一页纸失败' },
      { status: 500 },
    )
  }
}
