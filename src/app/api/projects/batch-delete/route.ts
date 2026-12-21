/**
 * POST /api/projects/batch-delete — 批量删除项目/线索（仅管理员角色可执行，级联清理知识库切片）
 */
import { NextResponse } from 'next/server'
import { deleteProjectsBatch, normalizeBatchProjectIds } from '@/lib/projects/service'
import { canDeleteProject, parseRoleHeader } from '@/lib/projects/role'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  try {
    const role = parseRoleHeader(req)
    if (!canDeleteProject(role)) {
      return NextResponse.json(
        { ok: false, error: '仅管理员角色可批量删除项目，请在顶栏切换为「管理员」角色后再试' },
        { status: 403 },
      )
    }

    const body = (await req.json().catch(() => ({}))) as { ids?: unknown }
    const ids = normalizeBatchProjectIds(body.ids, 100)
    if (ids.length === 0) {
      return NextResponse.json(
        { ok: false, error: '请至少选择一个需要删除的项目' },
        { status: 400 },
      )
    }

    const result = await deleteProjectsBatch(ids)
    return NextResponse.json({
      ok: true,
      deletedCount: result.deletedCount,
      deletedIds: result.deletedIds,
      notFoundIds: result.notFoundIds,
    })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '批量删除项目失败' },
      { status: 500 },
    )
  }
}
