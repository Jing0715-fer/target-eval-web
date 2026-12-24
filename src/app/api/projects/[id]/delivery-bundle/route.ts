/**
 * GET  /api/projects/[id]/delivery-bundle — 获取项目交付前就绪度预检与可打包附件清单
 * POST /api/projects/[id]/delivery-bundle — 按勾选配置生成并返回项目一键交付 ZIP 包
 */
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getProjectDetail } from '@/lib/projects/service'
import { buildProjectDocxBuffer } from '@/lib/projects/docx-export'
import {
  buildProjectDeliveryBundle,
  evaluateDeliveryReadiness,
  listProjectAttachmentCandidates,
} from '@/lib/projects/delivery-bundle'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function parseRangeDays(raw: unknown): number {
  const n = Number(raw)
  if (n === 0 || n === 7 || n === 14 || n === 30) return n
  return 0
}

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params
    const detail = await getProjectDetail(id)
    if (!detail) {
      return NextResponse.json({ ok: false, error: '项目不存在' }, { status: 404 })
    }

    const readiness = evaluateDeliveryReadiness(detail)
    const attachments = await listProjectAttachmentCandidates(id)

    return NextResponse.json({
      ok: true,
      project: {
        id: detail.id,
        code: detail.geniusCode || detail.code,
        name: detail.name,
        stage: detail.stage,
        clientOrg: detail.clientOrg,
      },
      readiness,
      attachments,
    })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '交付就绪度预检失败' },
      { status: 500 },
    )
  }
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params
    const detail = await getProjectDetail(id)
    if (!detail) {
      return NextResponse.json({ ok: false, error: '项目不存在' }, { status: 404 })
    }

    const body = (await req.json().catch(() => ({}))) as {
      rangeDays?: unknown
      sanitizeForClient?: unknown
      includeHtmlReport?: unknown
      includeMarkdownReport?: unknown
      includeDocxReport?: unknown
      includeConstructCsv?: unknown
      includeMilestoneCsv?: unknown
      includeDeliverableCsv?: unknown
      attachmentNames?: unknown
      logActivity?: unknown
    }

    const includeDocxReport = body.includeDocxReport !== false
    let docxBuffer: Buffer | null = null
    if (includeDocxReport) {
      const docx = await buildProjectDocxBuffer(id).catch(() => null)
      docxBuffer = docx?.buffer ?? null
    }

    const attachmentNames = Array.isArray(body.attachmentNames)
      ? body.attachmentNames.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, 40)
      : []

    const bundle = await buildProjectDeliveryBundle(detail, {
      rangeDays: parseRangeDays(body.rangeDays),
      sanitizeForClient: body.sanitizeForClient !== false,
      includeHtmlReport: body.includeHtmlReport !== false,
      includeMarkdownReport: body.includeMarkdownReport !== false,
      includeDocxReport,
      includeConstructCsv: body.includeConstructCsv !== false,
      includeMilestoneCsv: body.includeMilestoneCsv !== false,
      includeDeliverableCsv: body.includeDeliverableCsv !== false,
      attachmentNames,
      docxBuffer,
    })

    if (body.logActivity !== false) {
      await db.projectActivity.create({
        data: {
          projectId: id,
          action: 'deliverable_created',
          detail: `导出一键项目交付包「${bundle.filename}」（含 ${bundle.includedCount} 个文件，${bundle.manifest.sanitizedForClient ? '对外脱敏版' : '内部完整版'}）`,
          actor: '项目工作台',
        },
      }).catch(() => undefined)
    }

    return new NextResponse(new Uint8Array(bundle.buffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${encodeURIComponent(bundle.filename)}"; filename*=UTF-8''${encodeURIComponent(bundle.filename)}`,
        'X-Bundle-Files': String(bundle.includedCount),
        'X-Bundle-Skipped': String(bundle.skippedAttachments.length),
        'Cache-Control': 'no-store',
      },
    })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '生成项目交付包失败' },
      { status: 500 },
    )
  }
}
