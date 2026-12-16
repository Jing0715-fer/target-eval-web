/**
 * GET /api/genius/report?id=<reportId>
 * 实时拉取单份 Genius 交付报告详情，归一化为结构化富内容视图模型。
 */
import { NextResponse } from 'next/server'
import { normalizeGeniusBaseUrl } from '@/lib/genius/client'
import { readGeniusCreds } from '@/lib/genius/creds'
import { normalizeGeniusDeliveryReport } from '@/lib/genius/report-normalize'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  try {
    const creds = await readGeniusCreds()
    if (!creds) {
      return NextResponse.json({ ok: false, needConfig: true, error: '尚未配置 Genius 凭据' }, { status: 400 })
    }
    const { searchParams } = new URL(req.url)
    const id = searchParams.get('id')?.trim() || ''
    if (!id) {
      return NextResponse.json({ ok: false, error: '缺少报告 id' }, { status: 400 })
    }

    const origin = normalizeGeniusBaseUrl(creds.baseUrl)
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (creds.token) headers.Authorization = `Bearer ${creds.token}`
    if (creds.cookie) headers.Cookie = creds.cookie

    const res = await fetch(`${origin}/api/delivery-reports/${encodeURIComponent(id)}`, {
      method: 'GET',
      headers,
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
    })
    if (!res.ok) {
      return NextResponse.json({ ok: false, error: `拉取交付报告失败 (HTTP ${res.status})` }, { status: res.status })
    }
    const json = await res.json().catch(() => null)
    if (!json) {
      return NextResponse.json({ ok: false, error: '交付报告返回格式异常' }, { status: 502 })
    }
    const report = normalizeGeniusDeliveryReport(json)
    return NextResponse.json({ ok: true, report })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '拉取交付报告异常' },
      { status: 500 },
    )
  }
}
