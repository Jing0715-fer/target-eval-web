/**
 * GET  /api/kb/backup                            — 列出本地 SQLite 热备份快照
 * GET  /api/kb/backup?download=<name>&file=db|raw — 下载指定备份的 SQLite 文件或 Raw Lake 归档（需 admin + 可选管理员口令）
 * POST /api/kb/backup                            — 触发一次 SQLite VACUUM INTO 热备份（需 admin + 可选管理员口令）
 */
import * as fs from 'node:fs/promises'
import { NextResponse } from 'next/server'
import { createHotBackup, listHotBackups, resolveBackupFilePath } from '@/lib/kb/backup'
import { recordAuditEvent } from '@/lib/projects/audit-log'
import { isAdminPasscodeConfigured, requireRoleGuard } from '@/lib/projects/role-guard'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url)
    const download = searchParams.get('download')
    if (download) {
      const guard = requireRoleGuard(req, {
        allowed: ['admin'],
        requireAdminPasscode: true,
        actionLabel: '下载 SQLite 生产库热备份',
        fallbackActor: '中心管理员',
      })
      if (!guard.ok) {
        return NextResponse.json(
          { ok: false, error: guard.error, reason: guard.reason },
          { status: guard.status },
        )
      }

      const kind = searchParams.get('file') === 'raw' ? 'raw' : 'db'
      const absPath = resolveBackupFilePath(download, kind)
      if (!absPath) {
        return NextResponse.json({ ok: false, error: '非法的备份标识' }, { status: 400 })
      }
      const buf = await fs.readFile(absPath).catch(() => null)
      if (!buf) {
        return NextResponse.json({ ok: false, error: '备份文件不存在' }, { status: 404 })
      }

      await recordAuditEvent({
        action: 'backup.download',
        resourceType: 'backup',
        resourceId: download,
        actor: guard.actor,
        actorType: 'ui',
        summary: `下载热备份快照 ${download}（${kind === 'raw' ? 'Raw Lake 归档' : 'SQLite 数据库'}，${Math.round(buf.length / 1024)} KB）`,
        diff: { kind, bytes: buf.length },
      })

      const fileName = kind === 'raw' ? `${download}_raw-lake.tar.gz` : `${download}_targeteval.db`
      return new Response(new Uint8Array(buf), {
        headers: {
          'Content-Type': kind === 'raw' ? 'application/gzip' : 'application/octet-stream',
          'Content-Disposition': `attachment; filename="${fileName}"`,
          'Content-Length': String(buf.length),
          'Cache-Control': 'no-store',
        },
      })
    }

    const backups = await listHotBackups()
    return NextResponse.json({
      ok: true,
      count: backups.length,
      items: backups,
      adminPasscodeEnabled: isAdminPasscodeConfigured(),
    })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '读取备份列表失败' },
      { status: 500 },
    )
  }
}

export async function POST(req: Request) {
  try {
    const guard = requireRoleGuard(req, {
      allowed: ['admin'],
      requireAdminPasscode: true,
      actionLabel: '创建 SQLite 热备份快照',
      fallbackActor: '中心管理员',
    })
    if (!guard.ok) {
      return NextResponse.json(
        { ok: false, error: guard.error, reason: guard.reason },
        { status: guard.status },
      )
    }

    const body = (await req.json().catch(() => ({}))) as { includeRawLake?: boolean }
    const manifest = await createHotBackup({
      includeRawLake: body.includeRawLake !== false,
    })

    await recordAuditEvent({
      action: 'backup.create',
      resourceType: 'backup',
      resourceId: manifest.name,
      actor: guard.actor,
      actorType: 'ui',
      summary: `创建 SQLite 热备份快照 ${manifest.name}（DB ${Math.round(manifest.dbBytes / 1024)} KB${manifest.rawArchiveFile ? ` + Raw Lake ${Math.round(manifest.rawArchiveBytes / 1024)} KB` : ''}）`,
      diff: {
        dbBytes: manifest.dbBytes,
        hasRawArchive: Boolean(manifest.rawArchiveFile),
        rawArchiveBytes: manifest.rawArchiveBytes,
      },
    })

    return NextResponse.json({
      ok: true,
      backup: manifest,
      downloadDbUrl: `/api/kb/backup?download=${encodeURIComponent(manifest.name)}&file=db`,
      downloadRawUrl: manifest.rawArchiveFile
        ? `/api/kb/backup?download=${encodeURIComponent(manifest.name)}&file=raw`
        : null,
    })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '创建热备份失败' },
      { status: 500 },
    )
  }
}
