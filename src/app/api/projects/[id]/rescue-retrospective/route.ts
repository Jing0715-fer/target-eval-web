/**
 * POST /api/projects/[id]/rescue-retrospective
 * Phase 13B：救场成功里程碑一键沉淀复盘至知识库，并生成对外脱敏「客户进展恢复短讯」
 */
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { ensureKbSchema } from '@/lib/kb/schema-init'
import { upsertSingleKbChunk } from '@/lib/kb/chunk-utils'
import { getProjectDetail } from '@/lib/projects/service'
import { renderRescueRecoveryClientNotice } from '@/lib/projects/next-best-action'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await ensureKbSchema()
    const { id } = await ctx.params
    const detail = await getProjectDetail(id)
    if (!detail) {
      return NextResponse.json({ ok: false, error: '项目不存在' }, { status: 404 })
    }

    const body = (await req.json().catch(() => ({}))) as {
      milestoneId?: unknown
    }
    const targetMilestoneId = typeof body.milestoneId === 'string' ? body.milestoneId.trim() : ''

    const milestone =
      (targetMilestoneId
        ? detail.milestones.find(m => m.id === targetMilestoneId)
        : undefined) ||
      detail.milestones.find(m => m.status === 'succeeded' && m.title.includes('[救场方案]'))

    if (!milestone) {
      return NextResponse.json(
        { ok: false, error: '未找到已验证成功的救场里程碑' },
        { status: 400 },
      )
    }

    let primaryTargetId: string | null = null
    if (detail.targetIds[0]) {
      const exists = await db.kbTarget.findUnique({
        where: { id: detail.targetIds[0].toUpperCase() },
        select: { id: true },
      })
      if (exists) primaryTargetId = exists.id
    }

    const kbChunkId = `project:${detail.id}:rescue_retro:${milestone.id}`
    const contentLines = [
      `项目：${detail.geniusCode || detail.code} · ${detail.name}`,
      `成功救场节点：${milestone.title}`,
      milestone.recordedAt ? `验证日期：${milestone.recordedAt}` : '',
      milestone.notes ? `\n${milestone.notes}` : '',
      milestone.lessonsLearned ? `\n${milestone.lessonsLearned}` : '',
    ].filter(Boolean)

    await upsertSingleKbChunk({
      id: kbChunkId,
      targetId: primaryTargetId,
      entityType: 'project_note',
      entityId: detail.id,
      sourceType: 'project_retrospective',
      section: 'rescue_retrospective',
      citationAnchor: `[救场复盘:${detail.geniusCode || detail.code}]`,
      title: `救场成功复盘：${detail.geniusCode || detail.code} · ${milestone.title}`,
      content: contentLines.join('\n'),
      metadata: {
        projectId: detail.id,
        milestoneId: milestone.id,
        code: detail.geniusCode || detail.code,
        stage: milestone.stage,
      },
    })

    await db.projectActivity.create({
      data: {
        projectId: detail.id,
        action: 'milestone_added',
        detail: `沉淀救场复盘至知识库：「${milestone.title}」`,
        actor: detail.owner || '静默副驾',
      },
    }).catch(() => undefined)

    const clientNotice = renderRescueRecoveryClientNotice(
      {
        code: detail.geniusCode || detail.code,
        name: detail.name,
        clientOrg: detail.clientOrg,
      },
      milestone.title,
      milestone.notes,
    )

    const updatedProject = await getProjectDetail(id)
    return NextResponse.json({
      ok: true,
      kbChunkId,
      clientNotice,
      project: updatedProject,
    })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '沉淀救场复盘失败' },
      { status: 500 },
    )
  }
}
