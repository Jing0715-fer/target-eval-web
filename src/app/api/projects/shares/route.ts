/**
 * GET  /api/projects/shares — 全中心客户只读分享外链治理盘点（需 admin | pm）
 * POST /api/projects/shares — 单条吊销或批量清理过期/无访问码外链（批量模式需 admin + 可选管理员口令）
 */
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { ensureKbSchema } from '@/lib/kb/schema-init'
import { recordAuditEvent } from '@/lib/projects/audit-log'
import { isAdminPasscodeConfigured, requireRoleGuard } from '@/lib/projects/role-guard'
import {
  evaluateShareGovernance,
  selectShareIdsForBatchRevoke,
  type ShareBatchRevokeMode,
  type ShareGovernanceReport,
} from '@/lib/projects/share-governance'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

async function loadShareGovernanceReport(): Promise<ShareGovernanceReport> {
  const rows = await db.project.findMany({
    where: { shareToken: { not: null } },
    select: {
      id: true,
      code: true,
      geniusCode: true,
      name: true,
      stage: true,
      owner: true,
      shareToken: true,
      sharePasscode: true,
      shareExpiresAt: true,
      updatedAt: true,
    },
    orderBy: { updatedAt: 'desc' },
  })

  return evaluateShareGovernance(
    rows.map(r => ({
      id: r.id,
      code: r.code,
      geniusCode: r.geniusCode,
      name: r.name,
      stage: r.stage,
      owner: r.owner,
      shareToken: r.shareToken,
      hasPasscode: Boolean(r.sharePasscode?.trim()),
      shareExpiresAt: r.shareExpiresAt,
      updatedAt: r.updatedAt,
    })),
  )
}

export async function GET(req: Request) {
  try {
    const guard = requireRoleGuard(req, {
      allowed: ['admin', 'pm'],
      actionLabel: '查看全中心客户分享外链清单',
    })
    if (!guard.ok) {
      return NextResponse.json(
        { ok: false, error: guard.error, reason: guard.reason },
        { status: guard.status },
      )
    }

    await ensureKbSchema()
    const report = await loadShareGovernanceReport()
    return NextResponse.json({
      ok: true,
      ...report,
      adminPasscodeEnabled: isAdminPasscodeConfigured(),
    })
  } catch (err) {
    console.error('[GET /api/projects/shares] failed:', err)
    return NextResponse.json({ ok: false, error: '读取外部分享治理清单失败' }, { status: 500 })
  }
}

export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => null)) as {
      mode?: unknown
      projectId?: unknown
    } | null

    const mode = body?.mode as ShareBatchRevokeMode | undefined
    if (mode !== 'revoke_one' && mode !== 'cleanup_expired' && mode !== 'revoke_all_unprotected') {
      return NextResponse.json(
        { ok: false, error: '不支持的外链清理模式（仅支持 revoke_one / cleanup_expired / revoke_all_unprotected）' },
        { status: 400 },
      )
    }

    const isBatch = mode !== 'revoke_one'
    const guard = requireRoleGuard(req, {
      allowed: isBatch ? ['admin'] : ['admin', 'pm'],
      requireAdminPasscode: isBatch,
      actionLabel: isBatch ? '批量清理客户分享外链' : '吊销客户分享外链',
    })
    if (!guard.ok) {
      return NextResponse.json(
        { ok: false, error: guard.error, reason: guard.reason },
        { status: guard.status },
      )
    }

    await ensureKbSchema()
    const current = await loadShareGovernanceReport()

    let targetIds: string[] = []
    if (mode === 'revoke_one') {
      const pid = typeof body?.projectId === 'string' ? body.projectId.trim() : ''
      if (!pid) {
        return NextResponse.json({ ok: false, error: '缺少 projectId 参数' }, { status: 400 })
      }
      if (!current.items.some(i => i.projectId === pid)) {
        return NextResponse.json({ ok: false, error: '该项目当前未开启客户分享链接' }, { status: 404 })
      }
      targetIds = [pid]
    } else {
      targetIds = selectShareIdsForBatchRevoke(current.items, mode)
    }

    const targetMeta = current.items.filter(i => targetIds.includes(i.projectId))

    if (targetIds.length > 0) {
      await db.project.updateMany({
        where: { id: { in: targetIds } },
        data: {
          shareToken: null,
          sharePasscode: null,
          shareExpiresAt: null,
        },
      })

      const detailText =
        mode === 'cleanup_expired'
          ? '治理中心自动清理已过期客户只读分享链接'
          : mode === 'revoke_all_unprotected'
            ? '治理中心批量吊销未设访问码的客户只读分享链接'
            : '通过治理中心撤销客户只读分享链接'

      await db.projectActivity.createMany({
        data: targetIds.map(pid => ({
          projectId: pid,
          action: 'share_revoked',
          detail: detailText,
          actor: guard.actor,
        })),
      })

      const projectCodes = targetMeta.map(m => m.projectCode).slice(0, 20)
      await recordAuditEvent({
        action: isBatch ? 'project.share_batch_revoke' : 'project.share_revoke',
        resourceType: isBatch ? 'share_governance' : 'project',
        resourceId: isBatch ? mode : targetIds[0],
        actor: guard.actor,
        actorType: 'ui',
        summary: isBatch
          ? `外链治理批量吊销 ${targetIds.length} 条外链（${mode === 'cleanup_expired' ? '清理已过期' : '吊销无访问码'}）`
          : `通过治理中心撤销项目 ${projectCodes[0] ?? targetIds[0]} 客户只读分享链接`,
        diff: {
          mode,
          revokedCount: targetIds.length,
          projectCodes,
        },
      })
    }

    const nextReport = await loadShareGovernanceReport()
    return NextResponse.json({
      ok: true,
      mode,
      revokedCount: targetIds.length,
      revokedProjectIds: targetIds,
      report: nextReport,
    })
  } catch (err) {
    console.error('[POST /api/projects/shares] failed:', err)
    return NextResponse.json({ ok: false, error: '执行外链吊销失败' }, { status: 500 })
  }
}
