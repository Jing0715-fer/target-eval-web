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

  // 单条窄列 SQL 获取靶点与 Profile 标记，再并行聚合结构/文献计数与 KbChunk 索引扫描（命中 KbChunk_targetId_sourceType_idx）
  const targets = await db.$queryRawUnsafe<Array<{
    id: string
    uniprotId: string | null
    proteinName: string
    hasProfile: number
  }>>(
    tid
      ? `SELECT "id", "uniprotId", "proteinName",
           (CASE WHEN ("functionText" IS NOT NULL AND "functionText" != '') OR ("featuresJson" IS NOT NULL AND "featuresJson" != '') THEN 1 ELSE 0 END) AS hasProfile
         FROM "KbTarget" WHERE "id" = ? LIMIT 1`
      : `SELECT "id", "uniprotId", "proteinName",
           (CASE WHEN ("functionText" IS NOT NULL AND "functionText" != '') OR ("featuresJson" IS NOT NULL AND "featuresJson" != '') THEN 1 ELSE 0 END) AS hasProfile
         FROM "KbTarget" ORDER BY "updatedAt" DESC LIMIT ?`,
    tid ?? limit,
  )

  const targetIds = targets.map(t => t.id)
  const placeholders = targetIds.map(() => '?').join(',')
  const [chunkPairs, structRows, litRows] = targetIds.length > 0
    ? await Promise.all([
        db.$queryRawUnsafe<Array<{ targetId: string; sourceType: string }>>(
          `SELECT DISTINCT "targetId", "sourceType" FROM "KbChunk" WHERE "targetId" IN (${placeholders})`,
          ...targetIds,
        ),
        db.$queryRawUnsafe<Array<{ targetId: string }>>(
          `SELECT DISTINCT "targetId" FROM "KbTargetStructure" WHERE "targetId" IN (${placeholders})`,
          ...targetIds,
        ),
        db.$queryRawUnsafe<Array<{ targetId: string }>>(
          `SELECT DISTINCT "targetId" FROM "KbTargetLiterature" WHERE "targetId" IN (${placeholders})`,
          ...targetIds,
        ),
      ])
    : [[], [], []]

  const hasStructSet = new Set(structRows.map(r => r.targetId))
  const hasLitSet = new Set(litRows.map(r => r.targetId))

  const chunkTypesByTarget = new Map<string, Set<string>>()
  for (const g of chunkPairs) {
    if (!g.targetId) continue
    let set = chunkTypesByTarget.get(g.targetId)
    if (!set) {
      set = new Set<string>()
      chunkTypesByTarget.set(g.targetId, set)
    }
    set.add(g.sourceType)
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
      uniprot: Boolean(t.uniprotId && (Number(t.hasProfile) === 1 || types.has('uniprot_profile'))),
      pdb: hasStructSet.has(t.id) || types.has('pdb_conditions'),
      emdb: types.has('emdb_map'),
      pdbe_kb: types.has('pdbe_kb_sites'),
      pubmed: hasLitSet.has(t.id) || types.has('pubmed_abstract'),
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
