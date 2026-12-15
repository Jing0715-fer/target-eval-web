/**
 * GET /api/kb/aggregate?targetId=...&directOnly=true
 * 返回知识库中按表达宿主、实验方法、分辨率区间与高频配体聚合的结构化指标。
 */
import { NextResponse } from 'next/server'
import { aggregateKbMetrics } from '@/lib/kb/query'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url)
    const targetId = searchParams.get('targetId') || undefined
    const directOnly = searchParams.get('directOnly') === 'true'
    const data = await aggregateKbMetrics({ targetId, directOnly })
    return NextResponse.json({ ok: true, ...data })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '知识库聚合统计失败' },
      { status: 500 },
    )
  }
}
