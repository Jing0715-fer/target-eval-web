import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { ensureKbSchema } from '@/lib/kb/schema-init'
import { getKbTargetProfile } from '@/lib/kb/query'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  try {
    await ensureKbSchema()
    const { searchParams } = new URL(req.url)
    const q = searchParams.get('q')?.trim()
    const detail = searchParams.get('detail') === '1'
    if (q && detail) {
      const profile = await getKbTargetProfile(q)
      if (!profile) return NextResponse.json({ ok: false, error: '知识库中未找到该靶点' }, { status: 404 })
      return NextResponse.json({ ok: true, target: profile })
    }
    const limit = Math.min(100, Math.max(1, Number(searchParams.get('limit')) || 30))
    const rows = await db.kbTarget.findMany({
      where: q
        ? {
            OR: [
              { id: { contains: q.toUpperCase() } },
              { uniprotId: { contains: q.toUpperCase() } },
              { proteinName: { contains: q } },
              { geneNamesJson: { contains: q } },
            ],
          }
        : undefined,
      orderBy: { updatedAt: 'desc' },
      take: limit,
      select: {
        id: true,
        uniprotId: true,
        entryName: true,
        proteinName: true,
        geneNamesJson: true,
        organism: true,
        sequenceLength: true,
        updatedAt: true,
        _count: { select: { structures: true, literatures: true, chunks: true } },
      },
    })
    return NextResponse.json({
      ok: true,
      items: rows.map(r => ({
        id: r.id,
        uniprotId: r.uniprotId,
        entryName: r.entryName,
        proteinName: r.proteinName,
        geneNames: r.geneNamesJson ? JSON.parse(r.geneNamesJson) : [],
        organism: r.organism,
        sequenceLength: r.sequenceLength,
        counts: r._count,
        updatedAt: r.updatedAt.toISOString(),
      })),
    })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    )
  }
}
