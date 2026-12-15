/**
 * PDBe-KB / SIFTS 残基级配体结合口袋、Pfam 结构域映射与 PDBe 结构质量验证模块（Phase 4A）。
 *
 * 全部免 Key 开放 API：
 * 1. 配体结合位点：https://www.ebi.ac.uk/pdbe/graph-api/uniprot/ligand_sites/{uniprotId}
 * 2. Pfam/SIFTS 结构域映射：https://www.ebi.ac.uk/pdbe/api/mappings/pfam/{uniprotId}
 * 3. 代表 PDB 质量验证（Clashscore / Ramachandran / RSRZ / 综合百分位）：
 *    https://www.ebi.ac.uk/pdbe/api/validation/summary_quality_scores/entry/{pdbId}
 * 归档至 db/kb/raw/pdbe_kb/{uniprotId}.json.gz，切片写入 KbChunk（sourceType = 'pdbe_kb_sites'）。
 */
import { db } from '@/lib/db'
import { ensureKbSchema } from './schema-init'
import { saveRawSnapshot } from './raw-lake'
import { fetchJsonSafe, upsertSingleKbChunk } from './chunk-utils'

export interface PdbeKbEnrichSummary {
  attempted: number
  enriched: number
  chunksUpserted: number
  skipped: number
  errors: number
}

export async function enrichPdbeKbForKb(opts: {
  targetId?: string
  maxTargets?: number
} = {}): Promise<PdbeKbEnrichSummary> {
  await ensureKbSchema()
  const maxTargets = Math.min(20, Math.max(1, opts.maxTargets ?? 8))
  const tid = opts.targetId?.trim().toUpperCase() || undefined

  const targets = await db.kbTarget.findMany({
    where: {
      uniprotId: { not: null },
      ...(tid ? { id: tid } : {}),
    },
    select: {
      id: true,
      uniprotId: true,
      proteinName: true,
      structures: {
        where: { isDirect: true },
        select: { pdbId: true },
        take: 6,
      },
    },
    orderBy: { updatedAt: 'desc' },
    take: 80,
  })

  let attempted = 0
  let enriched = 0
  let chunksUpserted = 0
  let skipped = 0
  let errors = 0

  for (const t of targets) {
    if (attempted >= maxTargets) break
    const uniprotId = t.uniprotId?.trim().toUpperCase()
    if (!uniprotId) continue

    const chunkId = `${t.id}:pdbe_kb_sites:${uniprotId}:summary`
    const existing = await db.kbChunk.findUnique({ where: { id: chunkId }, select: { id: true } })
    if (existing) {
      skipped++
      continue
    }

    attempted++
    const topPdbs = t.structures.map(s => s.pdbId.toLowerCase()).slice(0, 4)

    const [ligSitesRaw, pfamRaw, ...valRaws] = await Promise.all([
      fetchJsonSafe<Record<string, unknown>>(
        `https://www.ebi.ac.uk/pdbe/graph-api/uniprot/ligand_sites/${encodeURIComponent(uniprotId)}`,
        { timeoutMs: 10_000 },
      ),
      fetchJsonSafe<Record<string, unknown>>(
        `https://www.ebi.ac.uk/pdbe/api/mappings/pfam/${encodeURIComponent(uniprotId)}`,
        { timeoutMs: 10_000 },
      ),
      ...topPdbs.map(pdb =>
        fetchJsonSafe<Record<string, unknown>>(
          `https://www.ebi.ac.uk/pdbe/api/validation/summary_quality_scores/entry/${encodeURIComponent(pdb)}`,
          { timeoutMs: 8_000 },
        ),
      ),
    ])

    if (!ligSitesRaw && !pfamRaw && valRaws.every(v => !v)) {
      errors++
      continue
    }

    await saveRawSnapshot('pdbe_kb', uniprotId, {
      ligandSites: ligSitesRaw,
      pfamMappings: pfamRaw,
      validation: Object.fromEntries(topPdbs.map((p, i) => [p.toUpperCase(), valRaws[i] ?? null])),
    })

    const lines: string[] = [`靶点 ${t.proteinName} (${uniprotId}) PDBe-KB / SIFTS 残基级口袋与结构质量验证：`]

    // 1) 解析配体结合口袋残基
    const ligEntry = (ligSitesRaw?.[uniprotId] ?? ligSitesRaw?.[uniprotId.toLowerCase()]) as { data?: Array<Record<string, unknown>> } | undefined
    const ligData = Array.isArray(ligEntry?.data) ? ligEntry.data : []
    if (ligData.length > 0) {
      lines.push(`\n【实测配体结合口袋（${ligData.length} 组配体位点）】`)
      for (const d of ligData.slice(0, 12)) {
        const name = String(d.name ?? d.accession ?? 'Ligand')
        const resArr = Array.isArray(d.residues) ? d.residues : []
        const positions = resArr
          .map((r: unknown) => {
            const o = r as Record<string, unknown>
            return o.startIndex != null ? String(o.startIndex) : ''
          })
          .filter(Boolean)
          .slice(0, 20)
        lines.push(`- ${name}：接触残基位点（UniProt 编号）${positions.join(', ') || '见原始记录'}${resArr.length > 20 ? ` 等共 ${resArr.length} 个残基` : ''}`)
      }
    }

    // 2) 解析 Pfam / SIFTS 域边界
    const pfamEntry = (pfamRaw?.[uniprotId] ?? pfamRaw?.[uniprotId.toLowerCase()]) as { Pfam?: Record<string, Record<string, unknown>> } | undefined
    const pfamMap = pfamEntry?.Pfam ?? {}
    const pfamKeys = Object.keys(pfamMap)
    if (pfamKeys.length > 0) {
      lines.push(`\n【Pfam / SIFTS 结构域坐标】`)
      for (const pfId of pfamKeys.slice(0, 10)) {
        const pf = pfamMap[pfId]
        const desc = String(pf.description ?? pf.identifier ?? pfId)
        const mappings = Array.isArray(pf.mappings) ? (pf.mappings as Array<Record<string, unknown>>) : []
        const sampleRange = mappings[0]
        const start = sampleRange?.unp_start ?? (sampleRange?.start as Record<string, unknown> | undefined)?.residue_number
        const end = sampleRange?.unp_end ?? (sampleRange?.end as Record<string, unknown> | undefined)?.residue_number
        lines.push(`- ${pfId}（${desc}）${start && end ? `：UniProt ${start}–${end}` : ''}（覆盖 ${mappings.length} 条 PDB 链映射）`)
      }
    }

    // 3) 解析 PDBe Validation 质量分
    const valLines: string[] = []
    topPdbs.forEach((pdb, i) => {
      const vObj = valRaws[i]?.[pdb] as Record<string, unknown> | undefined
      if (!vObj) return
      const parts: string[] = []
      if (vObj.overall_quality != null) parts.push(`综合质量分 ${vObj.overall_quality}`)
      if (vObj.clashscore != null) parts.push(`Clashscore ${vObj.clashscore}`)
      if (vObj.percent_ramachandran_outliers != null) parts.push(`Ramachandran outliers ${vObj.percent_ramachandran_outliers}%`)
      if (vObj.percent_rotamer_outliers != null) parts.push(`Rotamer outliers ${vObj.percent_rotamer_outliers}%`)
      if (vObj.percent_RSRZ_outliers != null) parts.push(`RSRZ outliers ${vObj.percent_RSRZ_outliers}%`)
      if (parts.length) valLines.push(`- [PDB:${pdb.toUpperCase()}]：${parts.join(' · ')}`)
    })
    if (valLines.length > 0) {
      lines.push(`\n【代表结构 PDBe Validation 质量评估】`)
      lines.push(...valLines)
    }

    if (lines.length <= 1) continue

    const upserted = await upsertSingleKbChunk({
      id: chunkId,
      targetId: t.id,
      entityType: 'target',
      entityId: uniprotId,
      sourceType: 'pdbe_kb_sites',
      section: 'summary',
      citationAnchor: `[PDBe-KB:${uniprotId}]`,
      title: `${t.proteinName} (${uniprotId}) PDBe-KB 结合口袋、Pfam 域与结构质量验证`,
      content: lines.join('\n'),
      metadata: {
        uniprotId,
        ligandSiteGroups: ligData.length,
        pfamDomains: pfamKeys.slice(0, 10),
        validatedPdbs: topPdbs.map(x => x.toUpperCase()),
      },
    })
    if (upserted) {
      chunksUpserted++
      enriched++
    }
  }

  return { attempted, enriched, chunksUpserted, skipped, errors }
}
