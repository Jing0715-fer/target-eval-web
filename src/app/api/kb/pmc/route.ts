/**
 * GET  /api/kb/pmc?targetId=... — 查询知识库文献的 PMC Methods 覆盖统计
 * POST /api/kb/pmc              — 批量抓取 PMC 开源全文 Methods 章节并切块入库
 */
import { NextResponse } from 'next/server'
import { enrichPmcMethodsForKb, getPmcMethodsStats } from '@/lib/kb/pmc'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url)
    const targetId = searchParams.get('targetId') || undefined
    const stats = await getPmcMethodsStats(targetId)
    return NextResponse.json({ ok: true, ...stats })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '获取 PMC Methods 统计失败' },
      { status: 500 },
    )
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({})) as {
      targetId?: string
      pmids?: string[]
      limit?: number
      force?: boolean
    }
    const res = await enrichPmcMethodsForKb({
      targetId: typeof body.targetId === 'string' && body.targetId.trim() ? body.targetId.trim() : undefined,
      pmids: Array.isArray(body.pmids) ? body.pmids.map(String) : undefined,
      maxPapers: typeof body.limit === 'number' ? body.limit : 12,
      force: Boolean(body.force),
    })
    return NextResponse.json({ ok: true, ...res })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '抓取 PMC 全文 Methods 失败' },
      { status: 500 },
    )
  }
}
