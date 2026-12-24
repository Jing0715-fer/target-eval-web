/**
 * GET /api/projects/audit-logs
 *
 * 只读查询中心关键写操作审计日志（支持按 resourceId / resourceType / action / actorType / limit 筛选）。
 * 日志内容已在入库时强制剥离口令、Token、客户敏感字段与本地路径。
 */
import { NextRequest, NextResponse } from 'next/server'
import { listAuditLogs } from '@/lib/projects/audit-log'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams
    const rawLimit = Number(sp.get('limit') ?? '60')
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(200, Math.floor(rawLimit))) : 60

    const items = await listAuditLogs({
      resourceId: sp.get('resourceId'),
      resourceType: sp.get('resourceType'),
      action: sp.get('action'),
      actorType: sp.get('actorType'),
      limit,
    })

    return NextResponse.json({
      ok: true,
      count: items.length,
      items,
    })
  } catch (err) {
    console.error('[GET /api/projects/audit-logs] failed:', err)
    return NextResponse.json({ ok: false, error: '读取审计日志失败' }, { status: 500 })
  }
}
