/**
 * GET /api/projects/[id]/similar（检索历史相似项目与避坑/成功条件推荐）
 */
import { NextResponse } from 'next/server'
import { findSimilarProjects } from '@/lib/projects/similar'

export const dynamic = 'force-dynamic'

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params
    const items = await findSimilarProjects(id)
    return NextResponse.json({ ok: true, items })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '检索相似历史项目失败' },
      { status: 500 },
    )
  }
}
