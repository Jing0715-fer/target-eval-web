/**
 * Open Targets Platform 成药性（Tractability）、临床管线药物与疾病关联模块（Phase 4A）。
 *
 * 使用 Open Targets 官方免 Key GraphQL API（https://api.platform.opentargets.org/api/v4/graphql）：
 * 1. 通过靶点 Ensembl ID（优先从 KbTarget.crossRefsJson.Ensembl 获取，缺失时按基因名/UniProt 搜索解析）
 * 2. 提取：
 *    - 小分子 / 抗体 / PROTAC 成药性评估（tractability）
 *    - 已知临床药物（Phase I–IV，含作用机制与适应症）
 *    - 高关联疾病 Top 8
 * 3. 归档至 db/kb/raw/open_targets/{uniprotId}.json.gz，切片写入 KbChunk（sourceType = 'open_targets'）。
 */
import { db } from '@/lib/db'
import { ensureKbSchema } from './schema-init'
import { saveRawSnapshot } from './raw-lake'
import { fetchJsonSafe, safeJson, upsertSingleKbChunk } from './chunk-utils'

export interface OpenTargetsEnrichSummary {
  attempted: number
  enriched: number
  chunksUpserted: number
  skipped: number
  errors: number
}

const OT_ENDPOINT = 'https://api.platform.opentargets.org/api/v4/graphql'

const SEARCH_QUERY = `
query SearchTarget($q: String!) {
  search(queryString: $q, entityNames: ["target"], page: { index: 0, size: 3 }) {
    hits { id name entity }
  }
}`

const TARGET_DETAIL_QUERY = `
query TargetDetail($id: String!) {
  target(ensemblId: $id) {
    id
    approvedSymbol
    approvedName
    tractability { label modality value }
    knownDrugs(size: 12) {
      count
      rows {
        phase
        status
        mechanismOfAction
        drug { id name drugType maximumClinicalTrialPhase }
        disease { name }
      }
    }
    associatedDiseases(page: { index: 0, size: 8 }) {
      count
      rows {
        score
        disease { name }
      }
    }
  }
}`

async function otGraphql<T>(query: string, variables: Record<string, unknown>): Promise<T | null> {
  const res = await fetchJsonSafe<{ data?: T }>(OT_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables }),
    timeoutMs: 14_000,
  })
  return res?.data ?? null
}

function extractEnsemblGeneId(crossRefs: Record<string, string[]>): string | null {
  for (const [k, vals] of Object.entries(crossRefs)) {
    if (!k.toLowerCase().includes('ensembl')) continue
    for (const v of vals) {
      const m = String(v).match(/ENSG\d{11}/i)
      if (m) return m[0].toUpperCase()
    }
  }
  return null
}

export async function enrichOpenTargetsForKb(opts: {
  targetId?: string
  maxTargets?: number
} = {}): Promise<OpenTargetsEnrichSummary> {
  await ensureKbSchema()
  const maxTargets = Math.min(20, Math.max(1, opts.maxTargets ?? 8))
  const tid = opts.targetId?.trim().toUpperCase() || undefined

  const targets = await db.kbTarget.findMany({
    where: {
      uniprotId: { not: null },
      ...(tid ? { id: tid } : {}),
    },
    select: { id: true, uniprotId: true, proteinName: true, geneNamesJson: true, crossRefsJson: true },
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

    const chunkId = `${t.id}:open_targets:${uniprotId}:druggability`
    const existing = await db.kbChunk.findUnique({ where: { id: chunkId }, select: { id: true } })
    if (existing) {
      skipped++
      continue
    }

    attempted++
    const crossRefs = safeJson<Record<string, string[]>>(t.crossRefsJson, {})
    const genes = safeJson<string[]>(t.geneNamesJson, [])
    let ensemblId = extractEnsemblGeneId(crossRefs)

    if (!ensemblId) {
      const searchTerm = genes[0] || uniprotId
      const sData = await otGraphql<{ search?: { hits?: Array<{ id: string }> } }>(SEARCH_QUERY, { q: searchTerm })
      ensemblId = sData?.search?.hits?.[0]?.id ?? null
    }
    if (!ensemblId) {
      errors++
      continue
    }

    const detail = await otGraphql<{ target?: Record<string, unknown> }>(TARGET_DETAIL_QUERY, { id: ensemblId })
    const targetData = detail?.target
    if (!targetData) {
      errors++
      continue
    }

    await saveRawSnapshot('open_targets', uniprotId, targetData)

    const tractability = Array.isArray(targetData.tractability)
      ? (targetData.tractability as Array<{ label?: string; modality?: string; value?: boolean }>).filter(x => x.value)
      : []
    const knownDrugs = (targetData.knownDrugs as { count?: number; rows?: Array<Record<string, unknown>> } | undefined)
    const assocDiseases = (targetData.associatedDiseases as { count?: number; rows?: Array<Record<string, unknown>> } | undefined)

    const lines: string[] = [
      `靶点 ${t.proteinName} (${uniprotId} / ${ensemblId}) Open Targets 成药性与临床管线概览：`,
    ]

    if (tractability.length > 0) {
      const byMod = new Map<string, string[]>()
      for (const tr of tractability) {
        const mod = tr.modality || 'Other'
        const arr = byMod.get(mod) ?? []
        if (tr.label) arr.push(tr.label)
        byMod.set(mod, arr)
      }
      lines.push(`\n【成药性评估（Tractability）】`)
      for (const [mod, labels] of byMod.entries()) {
        lines.push(`- ${mod}：${labels.join('、')}`)
      }
    }

    const drugRows = knownDrugs?.rows ?? []
    if (drugRows.length > 0) {
      const seen = new Set<string>()
      lines.push(`\n【临床管线药物（共 ${knownDrugs?.count ?? drugRows.length} 条记录，精选代表药物）】`)
      for (const r of drugRows) {
        const drug = (r.drug ?? {}) as Record<string, unknown>
        const dis = (r.disease ?? {}) as Record<string, unknown>
        const dName = String(drug.name ?? 'Unknown')
        if (seen.has(dName)) continue
        seen.add(dName)
        lines.push(
          `- ${dName}（${drug.drugType || '—'} · Phase ${r.phase ?? drug.maximumClinicalTrialPhase ?? '?'}）：${r.mechanismOfAction || '—'}${dis.name ? ` · 适应症: ${dis.name}` : ''}`,
        )
        if (seen.size >= 8) break
      }
    }

    const disRows = assocDiseases?.rows ?? []
    if (disRows.length > 0) {
      lines.push(`\n【高关联疾病 Top ${Math.min(8, disRows.length)}（总计 ${assocDiseases?.count ?? disRows.length}）】`)
      for (const r of disRows.slice(0, 8)) {
        const dis = (r.disease ?? {}) as Record<string, unknown>
        const sc = typeof r.score === 'number' ? r.score.toFixed(2) : '—'
        lines.push(`- ${dis.name || 'Unknown'}（关联分 ${sc}）`)
      }
    }

    const upserted = await upsertSingleKbChunk({
      id: chunkId,
      targetId: t.id,
      entityType: 'target',
      entityId: uniprotId,
      sourceType: 'open_targets',
      section: 'druggability',
      citationAnchor: `[OpenTargets:${uniprotId}]`,
      title: `${t.proteinName} (${uniprotId}) Open Targets 成药性与临床药物管线`,
      content: lines.join('\n'),
      metadata: {
        uniprotId,
        ensemblId,
        knownDrugCount: knownDrugs?.count ?? 0,
        associatedDiseaseCount: assocDiseases?.count ?? 0,
      },
    })
    if (upserted) {
      chunksUpserted++
      enriched++
    }
  }

  return { attempted, enriched, chunksUpserted, skipped, errors }
}
