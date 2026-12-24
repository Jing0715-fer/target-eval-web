/**
 * POST /api/projects/center-report — 生成电镜中心季度 / 年度交付统计报表与脱敏汇总
 * 支持输出格式：json（默认） / md / html（支持 preview: true 在线 A4 打印） / csv（UTF-8 BOM）
 */
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { ensureKbSchema } from '@/lib/kb/schema-init'
import { safeJson } from '@/lib/kb/chunk-utils'
import type { ProjectGeniusMeta } from '@/lib/projects/service'
import {
  buildCenterStatsReport,
  renderCenterStatsCsv,
  renderCenterStatsHtml,
  type CenterStatsHighlights,
  type CenterStatsProjectInput,
} from '@/lib/projects/center-stats-report'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function parseYear(raw: unknown, fallback: number): number {
  const n = Number(raw)
  if (Number.isFinite(n) && n >= 2000 && n <= 2100) return Math.floor(n)
  return fallback
}

function parseQuarter(raw: unknown): 0 | 1 | 2 | 3 | 4 {
  const n = Number(raw)
  if (n === 1 || n === 2 || n === 3 || n === 4) return n
  return 0
}

function extractYearFromDate(raw: string | Date | null | undefined): number | null {
  if (!raw) return null
  const d = raw instanceof Date ? raw : new Date(String(raw))
  const y = d.getUTCFullYear()
  return Number.isFinite(y) && y >= 2000 && y <= 2100 ? y : null
}

export async function POST(req: Request) {
  try {
    await ensureKbSchema()

    const body = (await req.json().catch(() => ({}))) as {
      year?: unknown
      quarter?: unknown
      compareYear?: unknown
      maskClientTargetPairing?: unknown
      title?: unknown
      highlights?: {
        methodDevelopment?: unknown
        processOptimization?: unknown
        teamTraining?: unknown
      }
      format?: unknown
      preview?: unknown
    }

    const currentYear = new Date().getFullYear()
    const year = parseYear(body.year, currentYear)
    const quarter = parseQuarter(body.quarter)
    const compareYear =
      body.compareYear === null || body.compareYear === 'none' || body.compareYear === 0
        ? null
        : parseYear(body.compareYear, year - 1)
    const maskClientTargetPairing = body.maskClientTargetPairing !== false
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 120) : undefined
    const format = typeof body.format === 'string' ? body.format.trim().toLowerCase() : 'json'
    const preview = body.preview === true

    const highlights: CenterStatsHighlights | undefined = body.highlights
      ? {
          methodDevelopment:
            typeof body.highlights.methodDevelopment === 'string'
              ? body.highlights.methodDevelopment.slice(0, 600)
              : undefined,
          processOptimization:
            typeof body.highlights.processOptimization === 'string'
              ? body.highlights.processOptimization.slice(0, 600)
              : undefined,
          teamTraining:
            typeof body.highlights.teamTraining === 'string'
              ? body.highlights.teamTraining.slice(0, 600)
              : undefined,
        }
      : undefined

    const rows = await db.project.findMany({
      orderBy: { updatedAt: 'desc' },
      select: {
        id: true,
        code: true,
        name: true,
        stage: true,
        clientOrg: true,
        owner: true,
        methodGoal: true,
        summary: true,
        startDate: true,
        deliveredAt: true,
        createdAt: true,
        updatedAt: true,
        geniusMetaJson: true,
        targetIdsJson: true,
      },
      take: 1000,
    })

    const yearSet = new Set<number>([currentYear, currentYear - 1, year])
    const inputs: CenterStatsProjectInput[] = rows.map(row => {
      const geniusMeta = safeJson<ProjectGeniusMeta | null>(row.geniusMetaJson, null)
      const targetIds = safeJson<string[]>(row.targetIdsJson, [])

      const dy = extractYearFromDate(row.deliveredAt)
      const sy = extractYearFromDate(row.startDate)
      const cy = extractYearFromDate(row.createdAt)
      if (dy) yearSet.add(dy)
      if (sy) yearSet.add(sy)
      if (cy) yearSet.add(cy)

      // 从 Genius 合同操作人与冷冻制样实验员中提取协同参与人（去重）
      const coOwners: string[] = []
      for (const svc of geniusMeta?.services ?? []) {
        for (const op of svc.contract?.operatorNames ?? []) {
          if (typeof op === 'string' && op.trim()) coOwners.push(op.trim())
        }
        for (const cr of svc.cryoReports ?? []) {
          if (typeof cr.experimenter === 'string' && cr.experimenter.trim()) {
            coOwners.push(cr.experimenter.trim())
          }
        }
      }

      return {
        id: row.id,
        code: row.code,
        name: row.name,
        stage: row.stage,
        clientOrg: row.clientOrg,
        owner: row.owner,
        coOwners: coOwners.length > 0 ? coOwners : undefined,
        methodGoal: row.methodGoal,
        summary: row.summary,
        startDate: row.startDate,
        deliveredAt: row.deliveredAt,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        businessType: geniusMeta?.businessType ?? null,
        targetIds,
      }
    })

    const report = buildCenterStatsReport(inputs, {
      year,
      quarter,
      compareYear,
      maskClientTargetPairing,
      title,
      highlights,
    })

    const periodSlug = `${year}${quarter ? `-Q${quarter}` : ''}`

    if (format === 'html') {
      const html = renderCenterStatsHtml(report)
      return new NextResponse(html, {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Disposition': `${preview ? 'inline' : 'attachment'}; filename="center-delivery-stats-${periodSlug}.html"`,
          'Cache-Control': 'no-store',
        },
      })
    }

    if (format === 'md' || format === 'markdown') {
      return new NextResponse(report.markdown, {
        status: 200,
        headers: {
          'Content-Type': 'text/markdown; charset=utf-8',
          'Content-Disposition': `attachment; filename="center-delivery-stats-${periodSlug}.md"`,
          'Cache-Control': 'no-store',
        },
      })
    }

    if (format === 'csv') {
      const csv = renderCenterStatsCsv(report)
      return new NextResponse(csv, {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="center-delivery-stats-${periodSlug}.csv"`,
          'Cache-Control': 'no-store',
        },
      })
    }

    const availableYears = [...yearSet].sort((a, b) => b - a)
    return NextResponse.json({
      ok: true,
      availableYears,
      totalProjectPool: inputs.length,
      report,
    })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '生成中心交付统计报表失败' },
      { status: 500 },
    )
  }
}
