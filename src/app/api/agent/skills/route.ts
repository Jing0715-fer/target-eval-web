/**
 * GET /api/agent/skills   — 列出可用于动态技能沉淀的项目复盘记录及当前人机审核状态（置顶/屏蔽/修订文案）
 * PATCH /api/agent/skills — 更新单条复盘记录的审核状态（P4-4 复盘技能审核台，仅管理员且须存在对应里程碑）
 */
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { db } from '@/lib/db'
import { canDeleteProject, parseActorHeader, parseRoleHeader } from '@/lib/projects/role'
import {
  listGovernedRetrospectiveRecords,
  saveSkillGovernanceOverride,
} from '@/lib/agent/skills/retrospective-skills'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const PatchSkillGovernanceSchema = z.object({
  milestoneId: z.string().trim().min(1, '缺少 milestoneId'),
  disabled: z.boolean().optional(),
  pinned: z.boolean().optional(),
  editedLesson: z.string().max(400, '修订教训不超过 400 字').optional(),
})

export async function GET() {
  try {
    const records = await listGovernedRetrospectiveRecords({ maxRecords: 60 })
    return NextResponse.json({ ok: true, records })
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : '读取复盘技能审核列表失败' },
      { status: 500 },
    )
  }
}

export async function PATCH(req: Request) {
  try {
    const role = parseRoleHeader(req)
    if (!canDeleteProject(role)) {
      return NextResponse.json(
        { ok: false, error: '仅管理员角色可修改动态复盘技能审核状态，请切换至管理员角色后再试' },
        { status: 403 },
      )
    }

    const raw = await req.json().catch(() => ({}))
    const parsed = PatchSkillGovernanceSchema.safeParse(raw)
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message ?? '审核参数无效' },
        { status: 400 },
      )
    }

    const milestone = await db.projectMilestone.findUnique({
      where: { id: parsed.data.milestoneId },
      select: { id: true },
    })
    if (!milestone) {
      return NextResponse.json(
        { ok: false, error: '目标实验里程碑不存在，无法写入复盘技能审核记录' },
        { status: 404 },
      )
    }

    const actor = parseActorHeader(req, '管理员')
    const override = await saveSkillGovernanceOverride({
      milestoneId: parsed.data.milestoneId,
      disabled: parsed.data.disabled,
      pinned: parsed.data.pinned,
      editedLesson: parsed.data.editedLesson,
      updatedBy: actor,
    })

    return NextResponse.json({ ok: true, override })
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : '保存复盘技能审核状态失败' },
      { status: 500 },
    )
  }
}
