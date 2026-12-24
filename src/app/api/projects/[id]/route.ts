/**
 * GET /api/projects/[id]（查看详情时自动清除 unreadChanges 未读徽标）
 * PATCH /api/projects/[id]
 * DELETE /api/projects/[id]（校验角色权限，仅管理员可删除项目）
 */
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getOwner } from '@/lib/eval/request-guard'
import { deleteProject, getProjectDetail, updateProject, type CreateProjectInput } from '@/lib/projects/service'
import { canDeleteProject, parseRoleHeader } from '@/lib/projects/role'

export const dynamic = 'force-dynamic'

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params
    const project = await getProjectDetail(id, getOwner(req))
    if (!project) {
      return NextResponse.json({ ok: false, error: '项目不存在' }, { status: 404 })
    }
    if (project.unreadChanges > 0) {
      // 异步清零未读计数，避免在详情 GET 热路径上同步等待 SQLite 写锁（~60ms）
      void db.project.update({ where: { id }, data: { unreadChanges: 0 } }).catch(() => undefined)
      project.unreadChanges = 0
    }
    return NextResponse.json({ ok: true, project })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '读取项目详情失败' },
      { status: 500 },
    )
  }
}

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params
    const body = await req.json() as Partial<CreateProjectInput> & { deliveredAt?: string | null }
    const project = await updateProject(id, body, getOwner(req))
    if (!project) {
      return NextResponse.json({ ok: false, error: '项目不存在' }, { status: 404 })
    }
    return NextResponse.json({ ok: true, project })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '更新项目失败' },
      { status: 500 },
    )
  }
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const role = parseRoleHeader(req)
    if (!canDeleteProject(role)) {
      return NextResponse.json(
        { ok: false, error: '仅管理员角色可删除项目，请在顶栏切换角色后再试' },
        { status: 403 },
      )
    }
    const { id } = await ctx.params
    const ok = await deleteProject(id)
    if (!ok) {
      return NextResponse.json({ ok: false, error: '项目不存在' }, { status: 404 })
    }
    return NextResponse.json({ ok: true })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '删除项目失败' },
      { status: 500 },
    )
  }
}
