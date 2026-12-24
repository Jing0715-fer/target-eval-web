/**
 * POST /api/projects/portfolio-report — 生成跨项目周报汇总（支持 JSON / Markdown / HTML）
 */
import { NextResponse } from 'next/server'
import { getProjectDetail, listProjects, normalizeBatchProjectIds, type ProjectDetail } from '@/lib/projects/service'
import {
  formatPortfolioWeeklyReport,
  renderPortfolioWeeklyHtml,
} from '@/lib/projects/portfolio-weekly-report'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      ids?: unknown
      rangeDays?: unknown
      sanitizeForClient?: unknown
      maskClientTargetPairing?: unknown
      preview?: unknown
      title?: unknown
      format?: unknown
    }

    const requestedIds = normalizeBatchProjectIds(body.ids, 50)
    const targetIds = requestedIds.length > 0
      ? requestedIds
      : (await listProjects()).slice(0, 50).map(p => p.id)

    if (targetIds.length === 0) {
      return NextResponse.json(
        { ok: false, error: '当前没有可用于汇总周报的项目' },
        { status: 400 },
      )
    }

    const details: ProjectDetail[] = []
    for (const id of targetIds) {
      const detail = await getProjectDetail(id)
      if (detail) details.push(detail)
    }

    if (details.length === 0) {
      return NextResponse.json(
        { ok: false, error: '未找到所选项目的详情数据' },
        { status: 404 },
      )
    }

    const rawRange = Number(body.rangeDays)
    const rangeDays = Number.isFinite(rawRange) && rawRange >= 0 ? Math.min(365, Math.floor(rawRange)) : 7
    const sanitizeForClient = body.sanitizeForClient !== false
    const maskClientTargetPairing = body.maskClientTargetPairing === true
    const preview = body.preview === true
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 120) : undefined
    const format = typeof body.format === 'string' ? body.format.trim().toLowerCase() : 'json'

    const report = formatPortfolioWeeklyReport(details, {
      rangeDays,
      sanitizeForClient,
      maskClientTargetPairing,
      title,
    })

    if (format === 'html') {
      const html = renderPortfolioWeeklyHtml(report)
      const dateStr = new Date().toISOString().slice(0, 10)
      return new NextResponse(html, {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Disposition': `${preview ? 'inline' : 'attachment'}; filename="portfolio-weekly-${dateStr}.html"`,
        },
      })
    }

    if (format === 'markdown' || format === 'md') {
      const dateStr = new Date().toISOString().slice(0, 10)
      return new NextResponse(report.markdown, {
        status: 200,
        headers: {
          'Content-Type': 'text/markdown; charset=utf-8',
          'Content-Disposition': `attachment; filename="portfolio-weekly-${dateStr}.md"`,
        },
      })
    }

    return NextResponse.json({
      ok: true,
      report,
    })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '生成跨项目周报汇总失败' },
      { status: 500 },
    )
  }
}
