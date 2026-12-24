/**
 * POST   /api/projects/[id]/share（生成或更新带可选访问码与有效期的客户只读分享链接）
 * DELETE /api/projects/[id]/share（撤销客户分享链接）
 */
import crypto from 'node:crypto'
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { ensureKbSchema } from '@/lib/kb/schema-init'
import { canManageShareLinks, parseActorHeader, parseRoleHeader } from '@/lib/projects/role'
import { recordAuditEvent } from '@/lib/projects/audit-log'

export const dynamic = 'force-dynamic'

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const role = parseRoleHeader(req)
    if (!canManageShareLinks(role)) {
      return NextResponse.json(
        { ok: false, error: '当前角色无权创建客户分享链接，请切换至项目经理或管理员角色' },
        { status: 403 },
      )
    }

    const actor = parseActorHeader(req, '项目经理')
    await ensureKbSchema()
    const { id } = await ctx.params
    const existing = await db.project.findUnique({ where: { id }, select: { id: true, shareToken: true, sharePasscode: true } })
    if (!existing) {
      return NextResponse.json({ ok: false, error: '项目不存在' }, { status: 404 })
    }

    const body = await req.json().catch(() => ({})) as {
      passcode?: string
      clearPasscode?: boolean
      expiresInDays?: number | null
      regenerate?: boolean
    }

    const token = body.regenerate || !existing.shareToken
      ? crypto.randomBytes(12).toString('base64url')
      : existing.shareToken
    const passcode = body.clearPasscode
      ? null
      : typeof body.passcode === 'string' && body.passcode.trim()
        ? body.passcode.trim().slice(0, 32)
        : existing.sharePasscode ?? null
    const days = typeof body.expiresInDays === 'number' && body.expiresInDays > 0
      ? Math.min(365, Math.floor(body.expiresInDays))
      : null
    const expiresAt = days ? new Date(Date.now() + days * 86_400_000) : null

    await db.project.update({
      where: { id },
      data: {
        shareToken: token,
        sharePasscode: passcode,
        shareExpiresAt: expiresAt,
      },
    })

    await db.projectActivity.create({
      data: {
        projectId: id,
        action: 'share_enabled',
        detail: `已开启客户只读分享页${passcode ? '（带访问码）' : ''}${expiresAt ? `，有效期至 ${expiresAt.toISOString().slice(0, 10)}` : ''}`,
        actor,
      },
    })

    await recordAuditEvent({
      action: 'project.share_update',
      resourceType: 'project',
      resourceId: id,
      actor,
      actorType: 'ui',
      summary: `配置客户只读分享链接（${passcode ? '含访问码' : '无访问码'}${expiresAt ? `，有效期至 ${expiresAt.toISOString().slice(0, 10)}` : ''}）`,
      diff: {
        hasPasscode: Boolean(passcode),
        regenerated: Boolean(body.regenerate || !existing.shareToken),
        shareExpiresAt: expiresAt ? expiresAt.toISOString() : null,
      },
    })

    return NextResponse.json({
      ok: true,
      shareToken: token,
      hasPasscode: Boolean(passcode),
      shareExpiresAt: expiresAt ? expiresAt.toISOString() : null,
      sharePath: `/share/project/${token}`,
    })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '生成分享链接失败' },
      { status: 500 },
    )
  }
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const role = parseRoleHeader(req)
    if (!canManageShareLinks(role)) {
      return NextResponse.json(
        { ok: false, error: '当前角色无权撤销客户分享链接' },
        { status: 403 },
      )
    }

    const actor = parseActorHeader(req, '项目经理')
    await ensureKbSchema()
    const { id } = await ctx.params
    await db.project.update({
      where: { id },
      data: { shareToken: null, sharePasscode: null, shareExpiresAt: null },
    })
    await db.projectActivity.create({
      data: {
        projectId: id,
        action: 'share_revoked',
        detail: '已撤销客户只读分享链接',
        actor,
      },
    })
    await recordAuditEvent({
      action: 'project.share_revoke',
      resourceType: 'project',
      resourceId: id,
      actor,
      actorType: 'ui',
      summary: '撤销客户只读分享链接',
      diff: { revoked: true },
    })
    return NextResponse.json({ ok: true })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '撤销分享链接失败' },
      { status: 500 },
    )
  }
}
