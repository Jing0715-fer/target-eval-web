/**
 * POST /api/projects/batch-update — 批量修改项目阶段 / 负责人 / 优先级
 * 权限：管理员（admin）或项目经理（pm）可执行；实验员（researcher）只读不可批量改状态。
 */
import { NextResponse } from 'next/server'
import {
  normalizeBatchProjectIds,
  normalizeBatchProjectPatch,
  updateProjectsBatch,
} from '@/lib/projects/service'
import { canManageShareLinks, parseActorHeader, parseRoleHeader } from '@/lib/projects/role'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  try {
    const role = parseRoleHeader(req)
    if (!canManageShareLinks(role)) {
      return NextResponse.json(
        { ok: false, error: '仅项目经理或管理员角色可批量修改项目，请在顶栏切换角色后再试' },
        { status: 403 },
      )
    }

    const body = (await req.json().catch(() => ({}))) as {
      ids?: unknown
      patch?: unknown
      stage?: unknown
      owner?: unknown
      priority?: unknown
    }
    const ids = normalizeBatchProjectIds(body.ids, 100)
    if (ids.length === 0) {
      return NextResponse.json(
        { ok: false, error: '请至少选择一个需要修改的项目' },
        { status: 400 },
      )
    }

    const rawPatch = body.patch && typeof body.patch === 'object'
      ? body.patch
      : { stage: body.stage, owner: body.owner, priority: body.priority }
    const patch = normalizeBatchProjectPatch(rawPatch)
    const hasAnyField = patch.stage !== undefined || patch.owner !== undefined || patch.priority !== undefined
    if (!hasAnyField) {
      return NextResponse.json(
        { ok: false, error: '请至少指定一个要批量修改的字段（阶段、负责人或优先级）' },
        { status: 400 },
      )
    }

    const actor = parseActorHeader(req)
    const result = await updateProjectsBatch(ids, patch, actor)
    return NextResponse.json({
      ok: true,
      updatedCount: result.updatedCount,
      updatedIds: result.updatedIds,
      notFoundIds: result.notFoundIds,
      appliedPatch: result.appliedPatch,
    })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '批量修改项目失败' },
      { status: 500 },
    )
  }
}
