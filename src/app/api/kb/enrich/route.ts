/**
 * POST /api/kb/enrich
 * 一键为知识库靶点补全高价值科学维度：
 * - ChEMBL 高亲和力工具化合物（IC50/Ki/Kd/EC50 ≤ 100 nM）
 * - AlphaFold 逐残基 pLDDT 有序域/无序区（IDR）边界与 Construct 截短建议
 */
import { NextResponse } from 'next/server'
import { enrichChemblLigandsForKb } from '@/lib/kb/chembl'
import { enrichAlphafoldDomainsForKb } from '@/lib/kb/alphafold-domains'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({})) as {
      mode?: 'all' | 'chembl' | 'alphafold'
      targetId?: string
      limit?: number
    }
    const mode = body.mode ?? 'all'
    const targetId = typeof body.targetId === 'string' && body.targetId.trim() ? body.targetId.trim() : undefined
    const limit = typeof body.limit === 'number' ? body.limit : 8

    const [chembl, alphafold] = await Promise.all([
      mode === 'all' || mode === 'chembl'
        ? enrichChemblLigandsForKb({ targetId, maxTargets: limit })
        : Promise.resolve(null),
      mode === 'all' || mode === 'alphafold'
        ? enrichAlphafoldDomainsForKb({ targetId, maxTargets: limit })
        : Promise.resolve(null),
    ])

    return NextResponse.json({ ok: true, mode, chembl, alphafold })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '科学维度数据补全失败' },
      { status: 500 },
    )
  }
}
