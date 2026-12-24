/**
 * POST /api/projects/[id]/outcomes/parse-note
 * L2：接收粘贴的湿实验周报 / 微信实验记录，返回结构化的 TargetOutcome v1.0 草稿以一键回填表单。
 */
import { NextResponse } from 'next/server'
import { getProjectDetail } from '@/lib/projects/service'
import { parseWetlabNoteToOutcomeDraft } from '@/lib/projects/wetlab-note-parser'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params
    const detail = await getProjectDetail(id)
    if (!detail) {
      return NextResponse.json({ ok: false, error: '项目不存在' }, { status: 404 })
    }

    const body = (await req.json().catch(() => null)) as { text?: unknown } | null
    const text = typeof body?.text === 'string' ? body.text.trim() : ''
    if (text.length < 6) {
      return NextResponse.json({ ok: false, error: '请至少粘贴 6 个字符以上的实验记录或周报摘要' }, { status: 400 })
    }
    if (text.length > 8000) {
      return NextResponse.json({ ok: false, error: '单次解析文本请控制在 8000 字符以内' }, { status: 400 })
    }

    const result = await parseWetlabNoteToOutcomeDraft(text, {
      projectStage: detail.stage,
      targetIds: detail.targetIds,
      constructs: detail.constructs.map(c => ({ name: c.name, host: c.host })),
      owner: detail.owner,
    })

    return NextResponse.json({
      ok: true,
      draft: result.draft,
      parserMode: result.parserMode,
      matchedSignals: result.matchedSignals,
    })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '解析湿实验记录失败' },
      { status: 500 },
    )
  }
}
