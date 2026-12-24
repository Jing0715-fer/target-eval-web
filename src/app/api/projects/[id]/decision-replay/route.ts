/**
 * GET /api/projects/[id]/decision-replay
 *
 * 聚合单项目的评估预测、构建体优选/淘汰、里程碑参数切换、湿实验回流与交付记录，
 * 输出因果决策回放时间轴及内部交接/客户脱敏双版 Markdown。
 */
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { ensureKbSchema } from '@/lib/kb/schema-init'
import { safeJson } from '@/lib/kb/chunk-utils'
import { getProjectDetail } from '@/lib/projects/service'
import {
  buildProjectDecisionReplay,
  decisionReplayToMarkdown,
} from '@/lib/projects/decision-replay'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await ensureKbSchema()
    const { id } = await ctx.params
    const [detail, outcomeChunks] = await Promise.all([
      getProjectDetail(id),
      db.kbChunk.findMany({
        where: {
          entityId: id,
          sourceType: 'project_outcome',
        },
        orderBy: { updatedAt: 'asc' },
        take: 30,
        select: {
          id: true,
          title: true,
          content: true,
          metadataJson: true,
          updatedAt: true,
        },
      }),
    ])
    if (!detail) {
      return NextResponse.json({ ok: false, error: '项目不存在' }, { status: 404 })
    }

    const replay = buildProjectDecisionReplay({
      id: detail.id,
      code: detail.code,
      geniusCode: detail.geniusCode,
      name: detail.name,
      stage: detail.stage,
      owner: detail.owner,
      methodGoal: detail.methodGoal,
      targetIds: detail.targetIds,
      linkedJobs: detail.linkedJobs,
      constructs: detail.constructs,
      milestones: detail.milestones,
      deliverables: detail.deliverables,
      outcomeChunks: outcomeChunks.map(c => ({
        id: c.id,
        title: c.title,
        content: c.content,
        meta: safeJson<Record<string, unknown>>(c.metadataJson, {}),
        updatedAt: c.updatedAt.toISOString(),
      })),
      limsAlerts: (detail.geniusMeta?.riskAlerts ?? []).map((a, idx) => ({
        id: `${a.kind}_${idx}`,
        kind: a.kind,
        severity: a.severity,
        title: a.title,
        detail: a.detail,
        detectedAt: a.detectedAt,
      })),
    })

    const url = new URL(req.url)
    if (url.searchParams.get('format') === 'md') {
      const clientSafe = url.searchParams.get('clientSafe') === '1'
      const md = decisionReplayToMarkdown(replay, { clientSafe })
      return new NextResponse(md, {
        status: 200,
        headers: {
          'Content-Type': 'text/markdown; charset=utf-8',
          'Content-Disposition': `attachment; filename="${encodeURIComponent(replay.projectCode)}-decision-replay${clientSafe ? '-client' : ''}.md"`,
        },
      })
    }

    return NextResponse.json({
      ok: true,
      replay,
      internalMarkdown: decisionReplayToMarkdown(replay, { clientSafe: false }),
      clientSafeMarkdown: decisionReplayToMarkdown(replay, { clientSafe: true }),
    })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '生成项目决策回放失败' },
      { status: 500 },
    )
  }
}
