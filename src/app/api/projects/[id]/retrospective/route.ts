import { NextResponse } from 'next/server'
import {
  getProjectRetrospectiveSnapshot,
  runProjectRetrospective,
} from '@/lib/projects/retrospective'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params
    const snap = await getProjectRetrospectiveSnapshot(id)
    if (!snap) {
      return NextResponse.json({ ok: false, error: '项目不存在' }, { status: 404 })
    }
    return NextResponse.json({ ok: true, ...snap })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    )
  }
}

export async function POST(
  _req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params
    const result = await runProjectRetrospective(id, 'manual')
    return NextResponse.json({ ok: true, ...result })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    return NextResponse.json(
      { ok: false, error: msg },
      { status: msg.includes('不存在') ? 404 : 500 },
    )
  }
}
