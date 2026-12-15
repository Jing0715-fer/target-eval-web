/**
 * GET /api/kb/completeness?targetId=...&limit=50
 * 返回知识库 10 维数据源完整度矩阵与全库覆盖率统计。
 */
import { NextResponse } from 'next/server'
import { getKbCompletenessMatrix } from '@/lib/kb/completeness'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url)
    const targetId = searchParams.get('targetId')?.trim() || undefined
    const limitRaw = Number(searchParams.get('limit') || '50')
    const limit = Number.isFinite(limitRaw) ? limitRaw : 50
    const data = await getKbCompletenessMatrix({ targetId, limit })
    return NextResponse.json({ ok: true, ...data })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '读取完整度矩阵失败' },
      { status: 500 },
    )
  }
}
