/**
 * STRING 蛋白互作网络与复合物伴侣抓取模块（Phase 4A）。
 *
 * 自动识别靶点的高置信度内源性结合伙伴与必需辅助亚基（combined_score ≥ 0.70），
 * 辅助判断“单表达不稳定/膜蛋白难出结构时应优先共表达哪些伴侣蛋白”。
 * - API（免 Key）：https://string-db.org/api/json/interaction_partners
 * - 原始 JSON 归档至 db/kb/raw/string_ppi/{uniprotId}.json.gz
 * - 切片写入 KbChunk（sourceType = 'string_ppi'，锚点 [STRING:{uniprotId}]）
 */
import { db } from '@/lib/db'
import { ensureKbSchema } from './schema-init'
import { saveRawSnapshot } from './raw-lake'
import { fetchJsonSafe, upsertSingleKbChunk } from './chunk-utils'

export interface StringPpiEnrichSummary {
  attempted: number
  enriched: number
  chunksUpserted: number
  skipped: number
  errors: number
}

interface StringPartnerItem {
  stringId_A?: string
  stringId_B?: string
  preferredName_A?: string
  preferredName_B?: string
  ncbiTaxonId?: number
  score?: number
  escore?: number // experimental evidence
  dscore?: number // curated database evidence
  tscore?: number // textmining
}

/** 为知识库靶点批量补齐 STRING 高置信度蛋白互作伴侣 */
export async function enrichStringPpiForKb(opts: {
  targetId?: string
  maxTargets?: number
} = {}): Promise<StringPpiEnrichSummary> {
  await ensureKbSchema()
  const maxTargets = Math.min(20, Math.max(1, opts.maxTargets ?? 8))
  const tid = opts.targetId?.trim().toUpperCase() || undefined

  const targets = await db.kbTarget.findMany({
    where: {
      uniprotId: { not: null },
      ...(tid ? { id: tid } : {}),
    },
    select: { id: true, uniprotId: true, proteinName: true, organism: true },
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

    const chunkId = `${t.id}:string_ppi:${uniprotId}:partners`
    const existing = await db.kbChunk.findUnique({ where: { id: chunkId }, select: { id: true } })
    if (existing) {
      skipped++
      continue
    }

    attempted++
    const url = `https://string-db.org/api/json/interaction_partners?identifiers=${encodeURIComponent(uniprotId)}&limit=15&required_score=700&caller_identity=target_eval_web`
    const data = await fetchJsonSafe<StringPartnerItem[]>(url, { timeoutMs: 12_000 })
    if (!Array.isArray(data)) {
      errors++
      continue
    }

    await saveRawSnapshot('string_ppi', uniprotId, data)

    const partners = data
      .filter(p => p && (p.preferredName_B || p.stringId_B))
      .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
      .slice(0, 15)

    if (partners.length === 0) continue

    const expValidated = partners.filter(p => (p.escore ?? 0) >= 0.4 || (p.dscore ?? 0) >= 0.6)
    const lines: string[] = [
      `靶点 ${t.proteinName} (${uniprotId}) 在 STRING 数据库中命中 ${partners.length} 个高置信度互作伙伴（综合分 ≥ 0.70），其中 ${expValidated.length} 个有强实验/复合物数据库证据（优先考虑共表达稳定化）：`,
    ]
    for (const p of partners) {
      const name = p.preferredName_B || p.stringId_B || 'Unknown'
      const score = p.score != null ? p.score.toFixed(3) : '—'
      const exp = p.escore != null && p.escore > 0 ? `实验分 ${p.escore.toFixed(2)}` : ''
      const dbSc = p.dscore != null && p.dscore > 0 ? `复合物库分 ${p.dscore.toFixed(2)}` : ''
      const evidence = [exp, dbSc].filter(Boolean).join(', ')
      lines.push(`- ${name}：综合分 ${score}${evidence ? `（${evidence}）` : ''}`)
    }

    const upserted = await upsertSingleKbChunk({
      id: chunkId,
      targetId: t.id,
      entityType: 'target',
      entityId: uniprotId,
      sourceType: 'string_ppi',
      section: 'partners',
      citationAnchor: `[STRING:${uniprotId}]`,
      title: `${t.proteinName} (${uniprotId}) STRING 高置信度互作与复合物伴侣`,
      content: lines.join('\n'),
      metadata: {
        uniprotId,
        partnerCount: partners.length,
        experimentalCount: expValidated.length,
        topPartners: partners.slice(0, 8).map(p => p.preferredName_B || p.stringId_B),
      },
    })
    if (upserted) {
      chunksUpserted++
      enriched++
    }
  }

  return { attempted, enriched, chunksUpserted, skipped, errors }
}
