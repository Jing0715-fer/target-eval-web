import { NextResponse } from 'next/server'
import { getOwner } from '@/lib/eval/request-guard'
import {
  getProjectRetrospectiveSnapshot,
  runProjectRetrospective,
} from '@/lib/projects/retrospective'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params
    const snap = await getProjectRetrospectiveSnapshot(id, getOwner(req))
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
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params
    const result = await runProjectRetrospective(id, 'manual', getOwner(req))
    return NextResponse.json({ ok: true, ...result })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    return NextResponse.json(
      { ok: false, error: msg },
      { status: msg.includes('不存在') ? 404 : 500 },
    )
  }
}
