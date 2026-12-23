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
import { enrichHomologPdbsForKb } from '@/lib/kb/pdb-enrich'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

type EnrichMode =
  | 'all'
  | 'homolog_pdb'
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
      targetIds?: string[]
      limit?: number
      force?: boolean
    }
    const mode: EnrichMode = body.mode ?? 'all'
    const targetId = typeof body.targetId === 'string' && body.targetId.trim() ? body.targetId.trim() : undefined
    const targetIds = Array.isArray(body.targetIds)
      ? [...new Set(body.targetIds.map(x => (typeof x === 'string' ? x.trim() : '')).filter(Boolean))].slice(0, 20)
      : []
    const limit = typeof body.limit === 'number' ? Math.min(20, Math.max(1, body.limit)) : 8
    const force = Boolean(body.force)

    const run = (k: Exclude<EnrichMode, 'all'>) => mode === 'all' || mode === k

    // 批量指定多个 targetIds 时逐个补全并汇总结果（单次最多 20 个，避免接口超时）
    if (targetIds.length > 0) {
      const results: Array<{
        targetId: string
        homologPdb: Awaited<ReturnType<typeof enrichHomologPdbsForKb>> | null
        chembl: Awaited<ReturnType<typeof enrichChemblLigandsForKb>> | null
        alphafold: Awaited<ReturnType<typeof enrichAlphafoldDomainsForKb>> | null
        emdb: Awaited<ReturnType<typeof enrichEmdbForKb>> | null
        pdbeKb: Awaited<ReturnType<typeof enrichPdbeKbForKb>> | null
        stringPpi: Awaited<ReturnType<typeof enrichStringPpiForKb>> | null
        europePmc: Awaited<ReturnType<typeof enrichEuropePmcForKb>> | null
        openTargets: Awaited<ReturnType<typeof enrichOpenTargetsForKb>> | null
      }> = []
      let homologEnriched = 0
      let homologLigandsLinked = 0
      for (const tid of targetIds) {
        const [homologPdb, chembl, alphafold, emdb, pdbeKb, stringPpi, europePmc, openTargets] = await Promise.all([
          run('homolog_pdb')
            ? enrichHomologPdbsForKb({ targetId: tid, maxStructures: 150, force }).catch(() => null)
            : Promise.resolve(null),
          run('chembl') ? enrichChemblLigandsForKb({ targetId: tid, maxTargets: 1 }).catch(() => null) : Promise.resolve(null),
          run('alphafold') ? enrichAlphafoldDomainsForKb({ targetId: tid, maxTargets: 1 }).catch(() => null) : Promise.resolve(null),
          run('emdb') ? enrichEmdbForKb({ targetId: tid, maxEntries: 6 }).catch(() => null) : Promise.resolve(null),
          run('pdbe_kb') ? enrichPdbeKbForKb({ targetId: tid, maxTargets: 1 }).catch(() => null) : Promise.resolve(null),
          run('string_ppi') ? enrichStringPpiForKb({ targetId: tid, maxTargets: 1 }).catch(() => null) : Promise.resolve(null),
          run('europe_pmc') ? enrichEuropePmcForKb({ targetId: tid, maxItems: 4 }).catch(() => null) : Promise.resolve(null),
          run('open_targets') ? enrichOpenTargetsForKb({ targetId: tid, maxTargets: 1 }).catch(() => null) : Promise.resolve(null),
        ])
        homologEnriched += homologPdb?.enriched ?? 0
        homologLigandsLinked += homologPdb?.ligandsLinked ?? 0
        results.push({ targetId: tid, homologPdb, chembl, alphafold, emdb, pdbeKb, stringPpi, europePmc, openTargets })
      }
      return NextResponse.json({
        ok: true,
        mode,
        batchCount: results.length,
        homologPdb: { enriched: homologEnriched, ligandsLinked: homologLigandsLinked },
        results,
      })
    }

    const [homologPdb, chembl, alphafold, emdb, pdbeKb, stringPpi, europePmc, openTargets] = await Promise.all([
      run('homolog_pdb')
        ? enrichHomologPdbsForKb({
            targetId,
            maxStructures: targetId ? 150 : Math.max(100, limit * 20),
            force,
          }).catch(() => null)
        : Promise.resolve(null),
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
      homologPdb,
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
