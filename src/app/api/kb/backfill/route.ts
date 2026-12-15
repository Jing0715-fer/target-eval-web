import { NextResponse } from 'next/server'
import { backfillJobsToKb } from '@/lib/kb/ingest'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  try {
    let limit = 50
    try {
      const body = (await req.json()) as { limit?: number }
      if (typeof body.limit === 'number' && Number.isFinite(body.limit)) limit = body.limit
    } catch { /* 空体走默认 limit */ }
    const res = await backfillJobsToKb(limit)
    return NextResponse.json({ ok: true, ...res })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    )
  }
}
