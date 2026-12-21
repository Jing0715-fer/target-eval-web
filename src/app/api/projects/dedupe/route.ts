/**
 * POST /api/projects/dedupe — 扫描并合并清理已存在的重复项目（仅管理员可执行）。
 *
 * 按 geniusCode / geniusServiceId / geniusOrderId / 规范化(项目名+单位) 归组，
 * 每组保留数据最完整的一条主项目，合并缺失的靶点/评估关联/客户信息，并级联删除冗余副本。
 */
import { NextResponse } from 'next/server'
import { deduplicateExistingProjects } from '@/lib/projects/service'
import { canDeleteProject, parseRoleHeader } from '@/lib/projects/role'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  try {
    const role = parseRoleHeader(req)
    if (!canDeleteProject(role)) {
      return NextResponse.json(
        { ok: false, error: '仅管理员角色可执行项目去重清理，请在顶栏切换为「管理员」角色后再试' },
        { status: 403 },
      )
    }

    const result = await deduplicateExistingProjects()
    return NextResponse.json({
      ok: true,
      ...result,
    })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '项目去重清理失败' },
      { status: 500 },
    )
  }
}
