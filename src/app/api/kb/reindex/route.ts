/**
 * POST /api/kb/reindex
 * 零外部 API 请求：直接扫描本地 Raw Data Lake（db/kb/raw/*.json.gz）离线重解析入库并重建 FTS5 索引。
 */
import { NextResponse } from 'next/server'
import { reindexFromRawLake } from '@/lib/kb/reindex'
import type { RawLakeSource } from '@/lib/kb/raw-lake'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({})) as {
      sources?: RawLakeSource[]
      rebuildFts?: boolean
    }
    const res = await reindexFromRawLake({
      sources: Array.isArray(body.sources) ? body.sources : undefined,
      rebuildFts: body.rebuildFts !== false,
    })
    return NextResponse.json({ ok: true, ...res })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : 'Raw Data Lake 离线重解析失败' },
      { status: 500 },
    )
  }
}
