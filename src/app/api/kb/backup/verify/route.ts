/**
 * POST /api/kb/backup/verify — 校验指定热备份快照的 SQLite 文件头与 SHA-256 完整性（需 admin）
 */
import { NextResponse } from 'next/server'
import { verifyHotBackup } from '@/lib/kb/backup'
import { recordAuditEvent } from '@/lib/projects/audit-log'
import { requireRoleGuard } from '@/lib/projects/role-guard'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  try {
    const guard = requireRoleGuard(req, {
      allowed: ['admin'],
      actionLabel: '校验热备份快照完整性',
      fallbackActor: '中心管理员',
    })
    if (!guard.ok) {
      return NextResponse.json(
        { ok: false, error: guard.error, reason: guard.reason },
        { status: guard.status },
      )
    }

    const body = (await req.json().catch(() => null)) as { name?: unknown } | null
    const name = typeof body?.name === 'string' ? body.name.trim() : ''
    if (!name) {
      return NextResponse.json({ ok: false, error: '缺少备份快照名称 name' }, { status: 400 })
    }

    const result = await verifyHotBackup(name)
    if (!result.dbExists && result.issues.includes('非法的备份快照标识')) {
      return NextResponse.json({ ok: false, error: '非法的备份快照标识' }, { status: 400 })
    }

    await recordAuditEvent({
      action: 'backup.verify',
      resourceType: 'backup',
      resourceId: name,
      actor: guard.actor,
      actorType: 'ui',
      summary: result.ok
        ? `热备份快照 ${name} 完整性校验通过（SHA-256: ${result.dbChecksumStatus}）`
        : `热备份快照 ${name} 完整性校验异常（${result.issues.join('；')}）`,
      diff: {
        ok: result.ok,
        dbBytes: result.dbBytes,
        sqliteHeaderValid: result.sqliteHeaderValid,
        dbChecksumStatus: result.dbChecksumStatus,
        rawChecksumStatus: result.rawChecksumStatus,
        issues: result.issues,
      },
    })

    return NextResponse.json({
      ok: true,
      result,
    })
  } catch (err) {
    console.error('[POST /api/kb/backup/verify] failed:', err)
    return NextResponse.json({ ok: false, error: '校验热备份快照失败' }, { status: 500 })
  }
}
