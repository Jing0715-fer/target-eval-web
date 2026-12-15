/**
 * POST /api/kb/enrich
 * 一键为知识库靶点补全 7 大开放科学维度（全部免 Key，自动归档 Raw Data Lake）：
 * - chembl        ChEMBL 高亲和力工具化合物（IC50/Ki/Kd/EC50 ≤ 100 nM）
 * - alphafold     AlphaFold 逐残基 pLDDT 有序域/无序区（IDR）边界与截短建议
 * - emdb          EMDB 冷冻电镜图谱制样/采集/重构参数与 EMPIAR 链接
 * - pdbe_kb       PDBe-KB 配体结合口袋、Pfam 域坐标与 PDBe Validation 质量分
 * - string_ppi    STRING 高置信度蛋白互作伙伴与复合物共表达伴侣
 * - europe_pmc    Europe PMC 开源全文 Methods 补抓与 bioRxiv 预印本
 * - open_targets  Open Targets 成药性评估、临床药物管线与疾病关联
 */
import { NextResponse } from 'next/server'
import { enrichChemblLigandsForKb } from '@/lib/kb/chembl'
import { enrichAlphafoldDomainsForKb } from '@/lib/kb/alphafold-domains'
import { enrichEmdbForKb } from '@/lib/kb/emdb'
import { enrichPdbeKbForKb } from '@/lib/kb/pdbe-kb'
import { enrichStringPpiForKb } from '@/lib/kb/string-ppi'
import { enrichEuropePmcForKb } from '@/lib/kb/europe-pmc'
import { enrichOpenTargetsForKb } from '@/lib/kb/open-targets'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export type EnrichMode =
  | 'all'
  | 'chembl'
  | 'alphafold'
  | 'emdb'
  | 'pdbe_kb'
  | 'string_ppi'
  | 'europe_pmc'
  | 'open_targets'

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({})) as {
      mode?: EnrichMode
      targetId?: string
      limit?: number
    }
    const mode: EnrichMode = body.mode ?? 'all'
    const targetId = typeof body.targetId === 'string' && body.targetId.trim() ? body.targetId.trim() : undefined
    const limit = typeof body.limit === 'number' ? Math.min(20, Math.max(1, body.limit)) : 8

    const run = (k: Exclude<EnrichMode, 'all'>) => mode === 'all' || mode === k

    const [chembl, alphafold, emdb, pdbeKb, stringPpi, europePmc, openTargets] = await Promise.all([
      run('chembl') ? enrichChemblLigandsForKb({ targetId, maxTargets: limit }).catch(() => null) : Promise.resolve(null),
      run('alphafold') ? enrichAlphafoldDomainsForKb({ targetId, maxTargets: limit }).catch(() => null) : Promise.resolve(null),
      run('emdb') ? enrichEmdbForKb({ targetId, maxEntries: limit + 4 }).catch(() => null) : Promise.resolve(null),
      run('pdbe_kb') ? enrichPdbeKbForKb({ targetId, maxTargets: limit }).catch(() => null) : Promise.resolve(null),
      run('string_ppi') ? enrichStringPpiForKb({ targetId, maxTargets: limit }).catch(() => null) : Promise.resolve(null),
      run('europe_pmc') ? enrichEuropePmcForKb({ targetId, maxItems: limit }).catch(() => null) : Promise.resolve(null),
      run('open_targets') ? enrichOpenTargetsForKb({ targetId, maxTargets: limit }).catch(() => null) : Promise.resolve(null),
    ])

    return NextResponse.json({
      ok: true,
      mode,
      chembl,
      alphafold,
      emdb,
      pdbeKb,
      stringPpi,
      europePmc,
      openTargets,
    })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '科学维度数据补全失败' },
      { status: 500 },
    )
  }
}
