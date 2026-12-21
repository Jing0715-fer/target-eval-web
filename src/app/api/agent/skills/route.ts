/**
 * GET /api/agent/skills   — 列出可用于动态技能沉淀的项目复盘记录及当前人机审核状态（置顶/屏蔽/修订文案）
 * PATCH /api/agent/skills — 更新单条复盘记录的审核状态（P4-4 复盘技能审核台）
 */
import { NextResponse } from 'next/server'
import { z } from 'zod'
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
    const raw = await req.json().catch(() => ({}))
    const parsed = PatchSkillGovernanceSchema.safeParse(raw)
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message ?? '审核参数无效' },
        { status: 400 },
      )
    }

    const override = await saveSkillGovernanceOverride({
      milestoneId: parsed.data.milestoneId,
      disabled: parsed.data.disabled,
      pinned: parsed.data.pinned,
      editedLesson: parsed.data.editedLesson,
    })

    return NextResponse.json({ ok: true, override })
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : '保存复盘技能审核状态失败' },
      { status: 500 },
    )
  }
}
