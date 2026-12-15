/**
 * ChEMBL 高亲和力工具化合物（IC50 / Ki / Kd / EC50）自动补全与知识库入库。
 *
 * 解决结构解析前期高频痛点：“该靶点是否有现成的高亲和力小分子工具化合物，
 * 可用于稳定蛋白构象、热稳定性筛选（DSF）或共晶/电镜复合物制备？”
 */
import { createHash } from 'node:crypto'
import { db } from '@/lib/db'
import { ensureKbSchema } from './schema-init'
import { saveRawSnapshot } from './raw-lake'
import { computeEmbeddingsIfConfigured } from './ingest'

const CHEMBL_API = 'https://www.ebi.ac.uk/chembl/api/data'
const USER_AGENT = 'target-eval-web/1.0 (structural-biology-kb)'

export interface ChemblToolCompound {
  moleculeChemblId: string
  prefName: string | null
  standardType: string
  standardValueNm: number
  pchemblValue: number | null
  smiles: string | null
  assayDescription: string | null
  documentChemblId: string | null
}

export interface ChemblEnrichTargetResult {
  targetId: string
  targetChemblId: string | null
  compoundsFound: number
  status: 'ok' | 'no_chembl_id' | 'no_potent_hits' | 'error'
}

function sha32(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 32)
}

function safeJson<T>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback
  try { return JSON.parse(s) as T } catch { return fallback }
}

/** 通过 UniProt ID 反查 ChEMBL SINGLE PROTEIN Target ID */
async function resolveChemblTargetId(uniprotId: string): Promise<string | null> {
  try {
    const url = `${CHEMBL_API}/target.json?target_components__accession=${encodeURIComponent(uniprotId)}&limit=10`
    const res = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    })
    if (!res.ok) return null
    const data = await res.json() as {
      targets?: Array<{ target_chembl_id?: string; target_type?: string }>
    }
    const single = data.targets?.find(t => t.target_type === 'SINGLE PROTEIN' && t.target_chembl_id)
    return single?.target_chembl_id ?? data.targets?.[0]?.target_chembl_id ?? null
  } catch {
    return null
  }
}

/** 拉取靶点高亲和力小分子活性数据（优先 ≤100 nM，不足则放宽至 ≤1000 nM） */
async function fetchPotentActivities(targetChemblId: string, maxNm = 100): Promise<ChemblToolCompound[]> {
  const fetchOnce = async (cutoffNm: number): Promise<ChemblToolCompound[]> => {
    const url = `${CHEMBL_API}/activity.json?target_chembl_id=${encodeURIComponent(targetChemblId)}&standard_type__in=IC50,Ki,Kd,EC50&standard_relation==&standard_units=nM&standard_value__lte=${cutoffNm}&order_by=standard_value&limit=80`
    const res = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(18_000),
    })
    if (!res.ok) return []
    const data = await res.json() as {
      activities?: Array<{
        molecule_chembl_id?: string
        molecule_pref_name?: string | null
        standard_type?: string
        standard_value?: string | number
        pchembl_value?: string | number | null
        canonical_smiles?: string | null
        assay_description?: string | null
        document_chembl_id?: string | null
      }>
    }
    const byMol = new Map<string, ChemblToolCompound>()
    for (const a of data.activities ?? []) {
      const molId = a.molecule_chembl_id?.trim()
      const val = Number(a.standard_value)
      if (!molId || !Number.isFinite(val) || val <= 0) continue
      const prev = byMol.get(molId)
      if (!prev || val < prev.standardValueNm) {
        const pch = a.pchembl_value != null ? Number(a.pchembl_value) : null
        byMol.set(molId, {
          moleculeChemblId: molId,
          prefName: a.molecule_pref_name?.trim() || null,
          standardType: a.standard_type || 'IC50',
          standardValueNm: Math.round(val * 100) / 100,
          pchemblValue: pch != null && Number.isFinite(pch) ? Math.round(pch * 100) / 100 : null,
          smiles: a.canonical_smiles?.trim() || null,
          assayDescription: a.assay_description?.trim()?.slice(0, 180) || null,
          documentChemblId: a.document_chembl_id?.trim() || null,
        })
      }
    }
    return [...byMol.values()].sort((a, b) => a.standardValueNm - b.standardValueNm).slice(0, 25)
  }

  let hits = await fetchOnce(maxNm)
  if (hits.length === 0 && maxNm < 1000) {
    hits = await fetchOnce(1000)
  }
  return hits
}

/** 为指定靶点（或知识库中尚未补全的靶点）抓取 ChEMBL 高亲和力工具化合物并入库 */
export async function enrichChemblLigandsForKb(opts: {
  targetId?: string
  maxTargets?: number
  maxNm?: number
} = {}): Promise<{
  attempted: number
  enriched: number
  totalCompounds: number
  details: ChemblEnrichTargetResult[]
}> {
  const { fts5 } = await ensureKbSchema()
  const tid = opts.targetId?.trim().toUpperCase() || undefined
  const maxTargets = Math.min(25, Math.max(1, opts.maxTargets ?? 6))
  const maxNm = opts.maxNm ?? 100

  const targets = await db.kbTarget.findMany({
    where: tid
      ? { id: tid }
      : { uniprotId: { not: null } },
    orderBy: { updatedAt: 'desc' },
    take: maxTargets,
  })

  const details: ChemblEnrichTargetResult[] = []
  let enriched = 0
  let totalCompounds = 0

  for (const t of targets) {
    const uniprotId = t.uniprotId?.trim().toUpperCase()
    if (!uniprotId) continue
    try {
      const xrefs = safeJson<Record<string, string[]>>(t.crossRefsJson, {})
      let chemblId = xrefs.ChEMBL?.[0] || null
      if (!chemblId) {
        chemblId = await resolveChemblTargetId(uniprotId)
        if (chemblId) {
          xrefs.ChEMBL = [chemblId]
          await db.kbTarget.update({
            where: { id: t.id },
            data: { crossRefsJson: JSON.stringify(xrefs) },
          }).catch(() => undefined)
        }
      }
      if (!chemblId) {
        details.push({ targetId: t.id, targetChemblId: null, compoundsFound: 0, status: 'no_chembl_id' })
        continue
      }

      const compounds = await fetchPotentActivities(chemblId, maxNm)
      if (compounds.length === 0) {
        details.push({ targetId: t.id, targetChemblId: chemblId, compoundsFound: 0, status: 'no_potent_hits' })
        continue
      }

      await saveRawSnapshot('chembl', uniprotId, {
        targetId: t.id,
        uniprotId,
        targetChemblId: chemblId,
        compounds,
      })

      // 写入 KbLigand
      for (const c of compounds) {
        const compId = c.moleculeChemblId.toUpperCase()
        await db.kbLigand.upsert({
          where: { compId },
          create: {
            compId,
            name: c.prefName || compId,
            smiles: c.smiles,
            propertiesJson: JSON.stringify({
              source: 'ChEMBL',
              targetId: t.id,
              targetChemblId: chemblId,
              standardType: c.standardType,
              standardValueNm: c.standardValueNm,
              pchemblValue: c.pchemblValue,
              assayDescription: c.assayDescription,
            }),
          },
          update: {
            name: c.prefName || undefined,
            smiles: c.smiles ?? undefined,
            propertiesJson: JSON.stringify({
              source: 'ChEMBL',
              targetId: t.id,
              targetChemblId: chemblId,
              standardType: c.standardType,
              standardValueNm: c.standardValueNm,
              pchemblValue: c.pchemblValue,
              assayDescription: c.assayDescription,
            }),
          },
        })
      }

      // 写入 chembl_ligands 语义切块
      const named = compounds.filter(c => c.prefName)
      const lines: string[] = [
        `靶点：${t.proteinName} (${uniprotId}) · ChEMBL Target: ${chemblId}`,
        `共检索到 ${compounds.length} 个高亲和力活性化合物（其中 ${named.length} 个有通用名/药物名），按亲和力排序前 15 个：`,
        ...compounds.slice(0, 15).map((c, idx) =>
          `${idx + 1}. ${c.prefName ? `${c.prefName} (${c.moleculeChemblId})` : c.moleculeChemblId} — ${c.standardType} = ${c.standardValueNm} nM${c.pchemblValue ? ` (pChEMBL ${c.pchemblValue})` : ''}${c.smiles ? ` | SMILES: ${c.smiles.slice(0, 80)}` : ''}${c.assayDescription ? ` | ${c.assayDescription.slice(0, 90)}` : ''}`,
        ),
      ]
      const chunkId = `${t.id}:chembl_ligands:${chemblId}:main`
      const title = `${t.proteinName} (${uniprotId}) ChEMBL 高亲和力工具化合物（${chemblId}）`
      const content = lines.join('\n')
      const anchor = `[ChEMBL:${chemblId}]`
      const embedRes = await computeEmbeddingsIfConfigured([`${title}\n${content}`])
      const vec = embedRes?.vectors[0]

      await db.kbChunk.upsert({
        where: { id: chunkId },
        create: {
          id: chunkId,
          targetId: t.id,
          entityType: 'target',
          entityId: uniprotId,
          sourceType: 'chembl_ligands',
          section: 'tool_compounds',
          citationAnchor: anchor,
          title,
          content,
          metadataJson: JSON.stringify({ targetChemblId: chemblId, count: compounds.length, bestNm: compounds[0]?.standardValueNm }),
          embeddingJson: vec ? JSON.stringify(vec) : null,
          embeddingModel: vec && embedRes ? embedRes.model : null,
          contentSha: sha32(`${title}\n${content}`),
        },
        update: {
          title,
          content,
          metadataJson: JSON.stringify({ targetChemblId: chemblId, count: compounds.length, bestNm: compounds[0]?.standardValueNm }),
          contentSha: sha32(`${title}\n${content}`),
          ...(vec && embedRes ? { embeddingJson: JSON.stringify(vec), embeddingModel: embedRes.model } : {}),
        },
      })
      if (fts5) {
        await db.$executeRawUnsafe(`DELETE FROM "KbChunkFts" WHERE "chunkId" = ?`, chunkId).catch(() => undefined)
        await db.$executeRawUnsafe(
          `INSERT INTO "KbChunkFts" ("chunkId", "targetId", "sourceType", "citationAnchor", "title", "content") VALUES (?, ?, ?, ?, ?, ?)`,
          chunkId, t.id, 'chembl_ligands', anchor, title, content,
        ).catch(() => undefined)
      }

      enriched++
      totalCompounds += compounds.length
      details.push({ targetId: t.id, targetChemblId: chemblId, compoundsFound: compounds.length, status: 'ok' })
    } catch {
      details.push({ targetId: t.id, targetChemblId: null, compoundsFound: 0, status: 'error' })
    }
    await new Promise(r => setTimeout(r, 200))
  }

  return { attempted: targets.length, enriched, totalCompounds, details }
}
