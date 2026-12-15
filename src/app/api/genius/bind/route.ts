/**
 * POST   /api/genius/bind（支持最小化单框输入：粘贴 Genius URL / 合同或服务编号 / Service ID / 关键词，解析并永久绑定 + 自动首次同步）
 * DELETE /api/genius/bind?projectId=...（解除当前项目的 Genius 绑定）
 */
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { readGeniusCreds } from '@/lib/genius/creds'
import { searchGeniusServices } from '@/lib/genius/client'
import { parseMinimalGeniusInput, syncBoundGeniusService } from '@/lib/genius/matcher'
import { getProjectDetail, syncProjectToKb } from '@/lib/projects/service'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function POST(req: Request) {
  try {
    const creds = await readGeniusCreds()
    if (!creds) {
      return NextResponse.json({ ok: false, needConfig: true, error: '请先配置 Genius LIMS 连接凭据' }, { status: 400 })
    }
    const body = await req.json() as {
      projectId?: string
      input?: string
      serviceId?: string
      orderId?: string
      code?: string
      name?: string
      customer?: string
      owner?: string
      status?: string
      syncNow?: boolean
    }
    const projectId = body.projectId?.trim()
    if (!projectId) {
      return NextResponse.json({ ok: false, error: '缺少 projectId' }, { status: 400 })
    }

    // 情况 1：前端已选定具体 serviceId（来自自动匹配卡片或候选列表）
    if (body.serviceId?.trim()) {
      const res = await syncBoundGeniusService(projectId, creds, {
        serviceId: body.serviceId.trim(),
        orderId: body.orderId?.trim(),
        code: body.code?.trim(),
        name: body.name?.trim(),
        customer: body.customer?.trim(),
        owner: body.owner?.trim(),
        status: body.status?.trim(),
      })
      return NextResponse.json({ ok: true, bound: true, ...res })
    }

    // 情况 2：用户使用最小化单框输入（URL / 编号 / ID / 关键词）
    const rawInput = body.input?.trim() || ''
    if (!rawInput) {
      return NextResponse.json({ ok: false, error: '请输入 Genius 编号、服务 ID、链接 URL 或客户关键词' }, { status: 400 })
    }

    const parsed = parseMinimalGeniusInput(rawInput)

    // 若直接解析出了 URL 中的 serviceId，直接绑定并同步
    if (parsed.serviceId) {
      const res = await syncBoundGeniusService(projectId, creds, {
        serviceId: parsed.serviceId,
        orderId: parsed.orderId,
        code: parsed.serviceId.slice(0, 12),
      })
      return NextResponse.json({ ok: true, bound: true, ...res })
    }

    // 按关键词/编号在 Genius 服务列表中检索
    const matches = await searchGeniusServices(creds, parsed.query)
    if (matches.length === 0) {
      return NextResponse.json(
        { ok: false, error: `在 Genius LIMS 中未找到匹配「${rawInput}」的项目，请尝试更短的编号或直接粘贴 Genius 页面链接` },
        { status: 404 },
      )
    }

    // 若唯一命中，或精确命中 code / serviceId，则直接绑定并同步
    const exact = matches.find(
      m =>
        m.code.toLowerCase() === parsed.query.toLowerCase()
        || m.serviceId.toLowerCase() === parsed.query.toLowerCase(),
    )
    const picked = exact ?? (matches.length === 1 ? matches[0] : null)

    if (picked) {
      const res = await syncBoundGeniusService(projectId, creds, {
        serviceId: picked.serviceId,
        orderId: picked.orderId,
        code: picked.code,
        name: picked.name,
        customer: picked.customer,
        owner: picked.owner,
        status: picked.status,
      })
      return NextResponse.json({ ok: true, bound: true, ...res })
    }

    // 多条模糊命中：返回候选让用户一键点选确认
    return NextResponse.json({
      ok: true,
      bound: false,
      needsPick: true,
      candidates: matches.slice(0, 8),
    })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '绑定 Genius 项目失败' },
      { status: 500 },
    )
  }
}

export async function DELETE(req: Request) {
  try {
    const { searchParams } = new URL(req.url)
    const projectId = searchParams.get('projectId')?.trim()
    if (!projectId) {
      return NextResponse.json({ ok: false, error: '缺少 projectId' }, { status: 400 })
    }
    await db.project.update({
      where: { id: projectId },
      data: {
        geniusServiceId: null,
        geniusOrderId: null,
        geniusCode: null,
        geniusLastSyncedAt: null,
      },
    })
    await db.projectActivity.create({
      data: {
        projectId,
        action: 'genius_unbound',
        detail: '已解除 Genius LIMS 项目绑定',
        actor: '成员',
      },
    })
    await syncProjectToKb(projectId)
    const project = await getProjectDetail(projectId)
    return NextResponse.json({ ok: true, project })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '解绑失败' },
      { status: 500 },
    )
  }
}
