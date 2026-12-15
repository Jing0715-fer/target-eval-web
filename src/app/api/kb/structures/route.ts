import { NextResponse } from 'next/server'
import { queryKbStructures } from '@/lib/kb/query'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url)
    const maxResRaw = searchParams.get('maxResolution')
    const hasMutRaw = searchParams.get('hasMutation')
    const res = await queryKbStructures({
      targetId: searchParams.get('targetId') || undefined,
      method: searchParams.get('method') || undefined,
      maxResolution: maxResRaw != null && maxResRaw !== '' && Number.isFinite(Number(maxResRaw))
        ? Number(maxResRaw) : undefined,
      hostOrganism: searchParams.get('host') || searchParams.get('hostOrganism') || undefined,
      ligand: searchParams.get('ligand') || undefined,
      hasMutation: hasMutRaw === 'true' ? true : hasMutRaw === 'false' ? false : undefined,
      directOnly: searchParams.get('directOnly') === 'true',
      limit: Number(searchParams.get('limit')) || 30,
    })
    return NextResponse.json({ ok: true, ...res })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    )
  }
}
