/**
 * 知识库数据源完整度矩阵（Phase 4A）。
 *
 * 为每个入库靶点计算 10 个核心数据源的覆盖情况与完整度评分（0–100%）：
 * 1. uniprot        UniProt 完整档案
 * 2. pdb            RCSB PDB 实验结构
 * 3. emdb           EMDB 冷冻电镜图谱参数
 * 4. pdbe_kb        PDBe-KB 配体口袋/Pfam域/质量验证
 * 5. pubmed         PubMed 文献摘要
 * 6. pmc_methods    PMC / Europe PMC 全文 Methods
 * 7. chembl         ChEMBL 强效工具化合物
 * 8. alphafold      AlphaFold pLDDT 域边界/IDR
 * 9. string_ppi     STRING 高置信度互作伴侣
 * 10. open_targets  Open Targets 成药性与临床管线
 */
import { db } from '@/lib/db'
import { ensureKbSchema } from './schema-init'

export const DATA_SOURCE_KEYS = [
  'uniprot',
  'pdb',
  'emdb',
  'pdbe_kb',
  'pubmed',
  'pmc_methods',
  'chembl',
  'alphafold',
  'string_ppi',
  'open_targets',
] as const

export type DataSourceKey = (typeof DATA_SOURCE_KEYS)[number]

export interface DataSourceMeta {
  key: DataSourceKey
  label: string
  shortLabel: string
  enrichMode?: 'emdb' | 'pdbe_kb' | 'europe_pmc' | 'chembl' | 'alphafold' | 'string_ppi' | 'open_targets'
}

export const DATA_SOURCE_CATALOG: DataSourceMeta[] = [
  { key: 'uniprot', label: 'UniProt 档案', shortLabel: 'UniProt' },
  { key: 'pdb', label: 'RCSB PDB 结构', shortLabel: 'PDB' },
  { key: 'emdb', label: 'EMDB 电镜图谱', shortLabel: 'EMDB', enrichMode: 'emdb' },
  { key: 'pdbe_kb', label: 'PDBe-KB 口袋与验证', shortLabel: 'PDBe-KB', enrichMode: 'pdbe_kb' },
  { key: 'pubmed', label: 'PubMed 文献', shortLabel: 'PubMed' },
  { key: 'pmc_methods', label: 'PMC / Europe PMC Methods', shortLabel: 'Methods', enrichMode: 'europe_pmc' },
  { key: 'chembl', label: 'ChEMBL 工具化合物', shortLabel: 'ChEMBL', enrichMode: 'chembl' },
  { key: 'alphafold', label: 'AlphaFold pLDDT 域', shortLabel: 'AF-pLDDT', enrichMode: 'alphafold' },
  { key: 'string_ppi', label: 'STRING 互作伴侣', shortLabel: 'STRING', enrichMode: 'string_ppi' },
  { key: 'open_targets', label: 'Open Targets 管线', shortLabel: 'OpenTargets', enrichMode: 'open_targets' },
]

export interface TargetCompletenessRow {
  targetId: string
  uniprotId: string | null
  proteinName: string
  coveredCount: number
  totalSources: number
  completenessPct: number
  sources: Record<DataSourceKey, boolean>
  missingEnrichModes: string[]
}

export async function getKbCompletenessMatrix(opts: { targetId?: string; limit?: number } = {}) {
  await ensureKbSchema()
  const limit = Math.min(100, Math.max(1, opts.limit ?? 50))
  const tid = opts.targetId?.trim().toUpperCase() || undefined

  const targets = await db.kbTarget.findMany({
    where: tid ? { id: tid } : undefined,
    orderBy: { updatedAt: 'desc' },
    take: limit,
    select: {
      id: true,
      uniprotId: true,
      proteinName: true,
      _count: { select: { structures: true, literatures: true } },
    },
  })

  const targetIds = targets.map(t => t.id)
  const [chunkGroups, profileFlags] = targetIds.length > 0
    ? await Promise.all([
        db.kbChunk.groupBy({
          by: ['targetId', 'sourceType'],
          where: { targetId: { in: targetIds } },
          _count: { id: true },
        }),
        db.$queryRawUnsafe<Array<{ id: string; hasProfile: number }>>(
          `SELECT id, (CASE WHEN (functionText IS NOT NULL AND functionText != '') OR (featuresJson IS NOT NULL AND featuresJson != '') THEN 1 ELSE 0 END) AS hasProfile FROM "KbTarget" WHERE id IN (${targetIds.map(() => '?').join(',')})`,
          ...targetIds,
        ).catch(() => []),
      ])
    : [[], []]

  const hasProfileSet = new Set<string>(profileFlags.filter(r => Number(r.hasProfile) === 1).map(r => r.id))

  const chunkTypesByTarget = new Map<string, Set<string>>()
  for (const g of chunkGroups) {
    if (!g.targetId) continue
    const set = chunkTypesByTarget.get(g.targetId) ?? new Set<string>()
    set.add(g.sourceType)
    chunkTypesByTarget.set(g.targetId, set)
  }

  const globalCovered: Record<DataSourceKey, number> = {
    uniprot: 0,
    pdb: 0,
    emdb: 0,
    pdbe_kb: 0,
    pubmed: 0,
    pmc_methods: 0,
    chembl: 0,
    alphafold: 0,
    string_ppi: 0,
    open_targets: 0,
  }

  const items: TargetCompletenessRow[] = targets.map(t => {
    const types = chunkTypesByTarget.get(t.id) ?? new Set<string>()
    const sources: Record<DataSourceKey, boolean> = {
      uniprot: Boolean(t.uniprotId && (hasProfileSet.has(t.id) || types.has('uniprot_profile'))),
      pdb: t._count.structures > 0 || types.has('pdb_conditions'),
      emdb: types.has('emdb_map'),
      pdbe_kb: types.has('pdbe_kb_sites'),
      pubmed: t._count.literatures > 0 || types.has('pubmed_abstract'),
      pmc_methods: types.has('pmc_methods') || types.has('europe_pmc_methods'),
      chembl: types.has('chembl_ligands'),
      alphafold: types.has('alphafold_domains'),
      string_ppi: types.has('string_ppi'),
      open_targets: types.has('open_targets'),
    }

    let coveredCount = 0
    const missingEnrichModes: string[] = []
    for (const meta of DATA_SOURCE_CATALOG) {
      if (sources[meta.key]) {
        coveredCount++
        globalCovered[meta.key]++
      } else if (meta.enrichMode) {
        missingEnrichModes.push(meta.enrichMode)
      }
    }

    return {
      targetId: t.id,
      uniprotId: t.uniprotId,
      proteinName: t.proteinName,
      coveredCount,
      totalSources: DATA_SOURCE_CATALOG.length,
      completenessPct: Math.round((coveredCount / DATA_SOURCE_CATALOG.length) * 100),
      sources,
      missingEnrichModes,
    }
  })

  const avgCompletenessPct = items.length > 0
    ? Math.round(items.reduce((s, r) => s + r.completenessPct, 0) / items.length)
    : 0

  return {
    catalog: DATA_SOURCE_CATALOG,
    totalTargets: items.length,
    avgCompletenessPct,
    globalCovered,
    items,
  }
}
