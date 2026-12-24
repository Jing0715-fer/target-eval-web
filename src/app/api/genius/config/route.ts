/**
 * GET    /api/genius/config（查看当前 Genius LIMS 凭据配置状态，脱敏返回）
 * POST   /api/genius/config（保存凭据并测试连通性，返回真实用户信息与四大模块数据量）
 * DELETE /api/genius/config（清除服务端存档凭据）
 */
import { NextResponse } from 'next/server'
import { clearGeniusCreds, maskSecret, readGeniusCreds, saveGeniusCreds } from '@/lib/genius/creds'
import { clearGeniusApiCache, normalizeGeniusBaseUrl, testGeniusConnection } from '@/lib/genius/client'
import { canManageGeniusCreds, parseRoleHeader } from '@/lib/projects/role'

export const dynamic = 'force-dynamic'

export async function GET() {
  const creds = await readGeniusCreds()
  if (!creds) {
    return NextResponse.json({ ok: true, configured: false })
  }
  return NextResponse.json({
    ok: true,
    configured: true,
    baseUrl: creds.baseUrl,
    maskedToken: maskSecret(creds.token),
    hasCookie: Boolean(creds.cookie),
    savedAt: creds.savedAt,
  })
}

export async function POST(req: Request) {
  try {
    if (!canManageGeniusCreds(parseRoleHeader(req))) {
      return NextResponse.json({ ok: false, error: '仅管理员角色可修改全局 Genius LIMS 凭据' }, { status: 403 })
    }
    const body = await req.json() as {
      baseUrl?: string
      token?: string
      cookie?: string
      testOnly?: boolean
    }
    const existing = await readGeniusCreds()
    const rawBaseUrl = body.baseUrl?.trim() || existing?.baseUrl || ''
    if (!rawBaseUrl) {
      return NextResponse.json({ ok: false, error: '请填写 Genius LIMS 站点地址（Base URL）' }, { status: 400 })
    }
    const baseUrl = normalizeGeniusBaseUrl(rawBaseUrl)
    const token = body.token?.trim() || (body.token === '' ? '' : existing?.token || '')
    const cookie = body.cookie?.trim() || (body.cookie === '' ? '' : existing?.cookie || '')
    if (!token && !cookie) {
      return NextResponse.json({ ok: false, error: '请至少填写 Bearer Token 或 Cookie 之一' }, { status: 400 })
    }

    const test = await testGeniusConnection(
      { baseUrl, token: token || undefined, cookie: cookie || undefined },
      { forceFresh: true },
    )
    if (!test.ok) {
      return NextResponse.json({ ok: false, error: test.error || '连接测试失败' }, { status: 400 })
    }

    if (!body.testOnly) {
      await saveGeniusCreds({ baseUrl, token: token || undefined, cookie: cookie || undefined })
      clearGeniusApiCache()
    }

    return NextResponse.json({
      ok: true,
      configured: true,
      baseUrl,
      maskedToken: maskSecret(token || undefined),
      hasCookie: Boolean(cookie),
      profileName: test.profileName,
      email: test.email,
      organization: test.organization,
      roleLabel: test.roleLabel,
      experimentProjectCount: test.experimentProjectCount,
      serviceCount: test.serviceCount,
      orderCount: test.orderCount,
      leadCount: test.leadCount,
    })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '保存 Genius 配置失败' },
      { status: 500 },
    )
  }
}

export async function DELETE(req: Request) {
  if (!canManageGeniusCreds(parseRoleHeader(req))) {
    return NextResponse.json({ ok: false, error: '仅管理员角色可清除全局 Genius LIMS 凭据' }, { status: 403 })
  }
  await clearGeniusCreds()
  clearGeniusApiCache()
  return NextResponse.json({ ok: true, configured: false })
}
