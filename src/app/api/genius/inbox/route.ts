/**
 * GET  /api/genius/inbox — 聚合返回 Genius 未读动态（或全部绑定项目）的最新里程碑与交付报告
 * POST /api/genius/inbox — 支持：
 *   1. action: 'mark_read'  单项目 / 批量 / 全部一键已读
 *   2. action: 'summarize'  调用 LLM（支持浏览器引擎覆盖）生成结构化 AI 变更摘要与建议动作，失败自动回退规则速览
 */
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { db } from '@/lib/db'
import { ensureKbSchema } from '@/lib/kb/schema-init'
import { runWithLlmOverride, sanitizeLlmOverride } from '@/lib/eval/llm-provider'
import { generateStructured } from '@/lib/agent/runtime'
import { STAGE_MAP } from '@/lib/projects/constants'
import {
  buildFallbackInboxDigest,
  type GeniusInboxDigest,
  type GeniusInboxProject,
} from '@/lib/genius/inbox-shared'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 90

const AiInboxSchema = z.object({
  overview: z.string().min(1).max(400),
  items: z.array(
    z.object({
      projectId: z.string().min(1),
      headline: z.string().min(1).max(240),
      signal: z.enum(['positive', 'attention', 'neutral']),
      recommendedAction: z.string().min(1).max(240),
      suggestStage: z.string().nullable().optional(),
    }),
  ),
})

function serializeProject(row: {
  id: string
  code: string
  name: string
  stage: string
  priority: string
  clientOrg: string | null
  owner: string | null
  geniusCode: string | null
  geniusLastSyncedAt: Date | null
  unreadChanges: number
  milestones: Array<{
    id: string
    title: string
    stage: string
    status: string
    recordedAt: string | null
    notes: string | null
    createdAt: Date
  }>
  deliverables: Array<{
    id: string
    title: string
    kind: string
    status: string
    deliveredAt: string | null
    createdAt: Date
  }>
}): GeniusInboxProject {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    stage: row.stage,
    priority: row.priority,
    clientOrg: row.clientOrg,
    owner: row.owner,
    geniusCode: row.geniusCode,
    geniusLastSyncedAt: row.geniusLastSyncedAt ? row.geniusLastSyncedAt.toISOString() : null,
    unreadChanges: row.unreadChanges ?? 0,
    recentMilestones: row.milestones.map(m => ({
      id: m.id,
      title: m.title,
      stage: m.stage,
      status: m.status,
      recordedAt: m.recordedAt,
      notes: m.notes ? m.notes.slice(0, 260) : null,
      createdAt: m.createdAt.toISOString(),
    })),
    recentDeliverables: row.deliverables.map(d => ({
      id: d.id,
      title: d.title,
      kind: d.kind,
      status: d.status,
      deliveredAt: d.deliveredAt,
      createdAt: d.createdAt.toISOString(),
    })),
  }
}

async function fetchInboxProjects(opts: {
  includeAll?: boolean
  projectIds?: string[]
  limit?: number
}): Promise<GeniusInboxProject[]> {
  const where = opts.projectIds?.length
    ? { id: { in: opts.projectIds } }
    : opts.includeAll
      ? { OR: [{ unreadChanges: { gt: 0 } }, { geniusServiceId: { not: null } }] }
      : { unreadChanges: { gt: 0 } }

  const rows = await db.project.findMany({
    where,
    orderBy: [{ unreadChanges: 'desc' }, { geniusLastSyncedAt: 'desc' }, { updatedAt: 'desc' }],
    take: opts.limit ?? 30,
    select: {
      id: true,
      code: true,
      name: true,
      stage: true,
      priority: true,
      clientOrg: true,
      owner: true,
      geniusCode: true,
      geniusLastSyncedAt: true,
      unreadChanges: true,
      milestones: {
        orderBy: { createdAt: 'desc' },
        take: 6,
        select: {
          id: true,
          title: true,
          stage: true,
          status: true,
          recordedAt: true,
          notes: true,
          createdAt: true,
        },
      },
      deliverables: {
        orderBy: { createdAt: 'desc' },
        take: 4,
        select: {
          id: true,
          title: true,
          kind: true,
          status: true,
          deliveredAt: true,
          createdAt: true,
        },
      },
    },
  })

  return rows.map(serializeProject)
}

export async function GET(req: Request) {
  try {
    await ensureKbSchema()
    const { searchParams } = new URL(req.url)
    const includeAll = searchParams.get('includeAll') === '1'
    const projects = await fetchInboxProjects({ includeAll, limit: 40 })
    const unreadProjects = projects.filter(p => p.unreadChanges > 0)
    const totalUnread = unreadProjects.reduce((sum, p) => sum + p.unreadChanges, 0)

    return NextResponse.json({
      ok: true,
      totalUnread,
      unreadProjectCount: unreadProjects.length,
      projects,
    })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '读取 Genius 动态收件箱失败' },
      { status: 500 },
    )
  }
}

interface InboxPostBody {
  action?: 'mark_read' | 'summarize'
  all?: boolean
  projectIds?: string[]
  llm?: { providerKey?: string; baseUrl?: string; apiKey?: string; model?: string }
}

export async function POST(req: Request) {
  try {
    await ensureKbSchema()
    const body = (await req.json().catch(() => ({}))) as InboxPostBody

    if (body.action === 'mark_read') {
      const ids = Array.isArray(body.projectIds)
        ? body.projectIds.filter((x): x is string => typeof x === 'string' && x.length > 0)
        : []

      let clearedCount = 0
      if (body.all || ids.length === 0) {
        const res = await db.project.updateMany({
          where: { unreadChanges: { gt: 0 } },
          data: { unreadChanges: 0 },
        })
        clearedCount = res.count
      } else {
        const res = await db.project.updateMany({
          where: { id: { in: ids }, unreadChanges: { gt: 0 } },
          data: { unreadChanges: 0 },
        })
        clearedCount = res.count
      }

      const remaining = await db.project.aggregate({
        where: { unreadChanges: { gt: 0 } },
        _sum: { unreadChanges: true },
      })

      return NextResponse.json({
        ok: true,
        clearedCount,
        totalUnread: remaining._sum.unreadChanges ?? 0,
      })
    }

    if (body.action === 'summarize') {
      const ids = Array.isArray(body.projectIds)
        ? body.projectIds.filter((x): x is string => typeof x === 'string' && x.length > 0)
        : []

      const projects = await fetchInboxProjects({
        includeAll: ids.length === 0,
        projectIds: ids.length > 0 ? ids : undefined,
        limit: 12,
      })
      const targetProjects =
        ids.length > 0
          ? projects
          : projects.filter(p => p.unreadChanges > 0).length > 0
            ? projects.filter(p => p.unreadChanges > 0)
            : projects.slice(0, 6)

      if (targetProjects.length === 0) {
        return NextResponse.json({
          ok: true,
          digest: buildFallbackInboxDigest([]),
        })
      }

      const llmOverride = sanitizeLlmOverride(body.llm)
      const promptPayload = targetProjects.map(p => ({
        projectId: p.id,
        code: p.code,
        name: p.name,
        currentStage: p.stage,
        currentStageLabel: STAGE_MAP[p.stage]?.label ?? p.stage,
        unreadChanges: p.unreadChanges,
        recentMilestones: p.recentMilestones.slice(0, 4).map(m => ({
          title: m.title,
          status: m.status,
          date: m.recordedAt || m.createdAt.slice(0, 10),
          notes: m.notes ? m.notes.slice(0, 160) : undefined,
        })),
        recentDeliverables: p.recentDeliverables.slice(0, 3).map(d => ({
          title: d.title,
          kind: d.kind,
          status: d.status,
        })),
      }))

      const systemPrompt = [
        '你是结构生物学 CRO（冷冻电镜 / 蛋白表达纯化）资深项目总监。',
        '请基于 Genius LIMS 最新同步回来的项目动态、负染/冷冻检测报告和交付物，输出精炼、可执行的中文变更简报。',
        '要求：',
        '1. overview：用 1-2 句话概括整体同步进展与最需要优先处理的风险项。',
        '2. items：为输入中的每一个 projectId 输出 1 条摘要，不得遗漏。',
        '3. signal 判定：出现聚集/沉淀/无表达/失败/阻塞/异常/杂质等风险信号标为 attention；出现负染通过/制样推进/冷冻收集/高纯度等正向推进标为 positive；其余标为 neutral。',
        '4. headline：1 句话说清最新实验节点或报告的核心变化（严禁编造未出现的数值）。',
        '5. recommendedAction：给出 1 句具体下一步动作（例如：复核负染报告、启动排障 Agent、推进冷冻制样或标记已读）。',
        '6. suggestStage：仅当最新节点明确领先于 currentStage 时，从 [construct_design, expression, purification, cryoem_grid, data_collection, structure_solved, delivered] 中给出建议目标阶段 key，否则返回 null。',
        '严格返回 JSON 对象，不要输出任何额外解释文本。',
      ].join('\n')

      const userPrompt = `待汇总的 Genius 项目最新同步数据：\n${JSON.stringify(promptPayload, null, 2)}`

      let digest: GeniusInboxDigest | null = null
      try {
        const res = await runWithLlmOverride(llmOverride, () =>
          generateStructured({
            schema: AiInboxSchema,
            system: systemPrompt,
            user: userPrompt,
            temperature: 0.2,
            maxTokens: 1800,
          }),
        )

        if (res.ok && res.data) {
          const validIds = new Set(targetProjects.map(p => p.id))
          const fallback = buildFallbackInboxDigest(targetProjects)
          const aiById = new Map(res.data.items.filter(i => validIds.has(i.projectId)).map(i => [i.projectId, i]))

          digest = {
            mode: 'llm',
            overview: res.data.overview,
            generatedAt: new Date().toISOString(),
            items: targetProjects.map(p => {
              const hit = aiById.get(p.id)
              if (hit) {
                return {
                  projectId: p.id,
                  headline: hit.headline,
                  signal: hit.signal,
                  recommendedAction: hit.recommendedAction,
                  suggestStage:
                    hit.suggestStage && hit.suggestStage !== p.stage && STAGE_MAP[hit.suggestStage]
                      ? hit.suggestStage
                      : null,
                }
              }
              return fallback.items.find(f => f.projectId === p.id)!
            }),
          }
        }
      } catch {
        // LLM 不可用时静默回退到规则速览
      }

      return NextResponse.json({
        ok: true,
        digest: digest ?? buildFallbackInboxDigest(targetProjects),
      })
    }

    return NextResponse.json({ ok: false, error: '不支持的 action 参数' }, { status: 400 })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '操作 Genius 动态收件箱失败' },
      { status: 500 },
    )
  }
}
