import { NextResponse } from 'next/server'
import { searchKbChunks } from '@/lib/kb/query'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      query?: string
      targetId?: string
      sourceTypes?: string[]
      limit?: number
    }
    if (!body.query || typeof body.query !== 'string' || !body.query.trim()) {
      return NextResponse.json({ ok: false, error: 'query 不能为空' }, { status: 400 })
    }
    const res = await searchKbChunks({
      query: body.query,
      targetId: typeof body.targetId === 'string' && body.targetId.trim() ? body.targetId.trim() : undefined,
      sourceTypes: Array.isArray(body.sourceTypes) ? body.sourceTypes.filter(s => typeof s === 'string') : undefined,
      limit: typeof body.limit === 'number' ? body.limit : 8,
    })
    return NextResponse.json({ ok: true, ...res })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    )
  }
}
