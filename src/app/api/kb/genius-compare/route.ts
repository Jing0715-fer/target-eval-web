import { NextResponse } from 'next/server'
import { queryGeniusPrepComparison } from '@/lib/kb/genius-compare'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url)
    const data = await queryGeniusPrepComparison({
      q: searchParams.get('q') || undefined,
      family: searchParams.get('family') || undefined,
      host: searchParams.get('host') || undefined,
      detergent: searchParams.get('detergent') || undefined,
      targetId: searchParams.get('targetId') || undefined,
      limit: searchParams.get('limit') ? Number(searchParams.get('limit')) : undefined,
    })
    return NextResponse.json({ ok: true, ...data })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    )
  }
}
