/**
 * AlphaFold 逐残基 pLDDT 域边界与无序区（IDR）结构化分析模块。
 *
 * 优先直接读取评估管线已缓存的本地 PDB（db/cache/alphafold/pdb/{uniprot}.pdb，零外网耗时），
 * 缺失时回落 AlphaFold DB API 拉取。解析 CA 原子 B-factor（pLDDT），自动识别：
 * 1. 有序结构域（pLDDT ≥ 70，长度 ≥ 20 aa）
 * 2. 固有无序区 IDR（pLDDT < 50，长度 ≥ 12 aa，区分 N 端尾 / C 端尾 / 内部柔性环）
 * 3. Construct 截短设计建议（推荐保留核心折叠区与待截除柔性末端/长环坐标）
 */
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { createHash } from 'node:crypto'
import { db } from '@/lib/db'
import { ensureKbSchema } from './schema-init'
import { saveRawSnapshot } from './raw-lake'
import { computeEmbeddingsIfConfigured } from './ingest'

export interface ResidueRegion {
  start: number
  end: number
  length: number
  meanPlddt: number
  kind?: 'N-term' | 'C-term' | 'Internal-loop'
}

export interface AlphafoldDomainAnalysis {
  uniprotId: string
  totalResidues: number
  meanPlddt: number
  orderedRegions: ResidueRegion[]
  disorderedRegions: ResidueRegion[]
  recommendedCoreRange: [number, number] | null
  truncationHints: string[]
}

const AF_CACHE_DIR = path.join(process.cwd(), 'db', 'cache', 'alphafold', 'pdb')
const USER_AGENT = 'target-eval-web/1.0 (structural-biology-kb)'

function sha32(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 32)
}

function safeJson<T>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback
  try { return JSON.parse(s) as T } catch { return fallback }
}

/** 从 AlphaFold PDB 文本提取逐残基 CA pLDDT 并识别有序域与无序区 */
export function analyzePlddtFromPdbText(uniprotId: string, pdbText: string): AlphafoldDomainAnalysis | null {
  const resMap = new Map<number, number>()
  const lines = pdbText.split(/\r?\n/)
  let maxVal = 0

  for (const line of lines) {
    if (!line.startsWith('ATOM  ')) continue
    const atomName = line.slice(12, 16).trim()
    if (atomName !== 'CA') continue
    const resSeq = parseInt(line.slice(22, 26).trim(), 10)
    const bFactor = parseFloat(line.slice(60, 66).trim())
    if (!Number.isFinite(resSeq) || !Number.isFinite(bFactor)) continue
    if (!resMap.has(resSeq)) {
      resMap.set(resSeq, bFactor)
      if (bFactor > maxVal) maxVal = bFactor
    }
  }

  if (resMap.size < 20) return null
  const scale = maxVal <= 1.05 ? 100 : 1
  const residues = [...resMap.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([pos, val]) => ({ pos, plddt: Math.round(val * scale * 10) / 10 }))

  const n = residues.length
  const totalMean = Math.round((residues.reduce((s, r) => s + r.plddt, 0) / n) * 10) / 10
  const firstPos = residues[0].pos
  const lastPos = residues[n - 1].pos

  // 5 残基滑动窗口平滑，消除单残基抖动
  const smoothed = residues.map((_, i) => {
    const lo = Math.max(0, i - 2)
    const hi = Math.min(n - 1, i + 2)
    let sum = 0
    for (let k = lo; k <= hi; k++) sum += residues[k].plddt
    return sum / (hi - lo + 1)
  })

  const extractContiguous = (pred: (val: number) => boolean, minLen: number): ResidueRegion[] => {
    const out: ResidueRegion[] = []
    let startIdx = -1
    for (let i = 0; i <= n; i++) {
      const ok = i < n && pred(smoothed[i])
      if (ok && startIdx < 0) {
        startIdx = i
      } else if (!ok && startIdx >= 0) {
        const len = i - startIdx
        if (len >= minLen) {
          let sum = 0
          for (let k = startIdx; k < i; k++) sum += residues[k].plddt
          out.push({
            start: residues[startIdx].pos,
            end: residues[i - 1].pos,
            length: len,
            meanPlddt: Math.round((sum / len) * 10) / 10,
          })
        }
        startIdx = -1
      }
    }
    return out
  }

  const orderedRegions = extractContiguous(v => v >= 70, 20)
  const disorderedRegions = extractContiguous(v => v < 50, 12).map(r => {
    const kind: ResidueRegion['kind'] =
      r.start <= firstPos + 10
        ? 'N-term'
        : r.end >= lastPos - 10
          ? 'C-term'
          : 'Internal-loop'
    return { ...r, kind }
  })

  const recommendedCoreRange: [number, number] | null = orderedRegions.length > 0
    ? [orderedRegions[0].start, orderedRegions[orderedRegions.length - 1].end]
    : null

  const truncationHints: string[] = []
  for (const idr of disorderedRegions) {
    if (idr.kind === 'N-term' && idr.length >= 15) {
      truncationHints.push(`N 端无序尾 ${idr.start}-${idr.end}（${idr.length} aa，均值 pLDDT ${idr.meanPlddt}）建议考虑截除`)
    } else if (idr.kind === 'C-term' && idr.length >= 15) {
      truncationHints.push(`C 端无序尾 ${idr.start}-${idr.end}（${idr.length} aa，均值 pLDDT ${idr.meanPlddt}）建议考虑截除`)
    } else if (idr.kind === 'Internal-loop' && idr.length >= 25) {
      truncationHints.push(`内部长柔性无序环 ${idr.start}-${idr.end}（${idr.length} aa，均值 pLDDT ${idr.meanPlddt}）结晶时可能阻碍晶格堆积，可考虑短 linker 替换或电镜策略`)
    }
  }
  if (recommendedCoreRange) {
    truncationHints.push(`建议优先评估核心折叠区段：${recommendedCoreRange[0]}-${recommendedCoreRange[1]}（覆盖 ${orderedRegions.length} 个高置信有序区）`)
  }

  return {
    uniprotId,
    totalResidues: n,
    meanPlddt: totalMean,
    orderedRegions,
    disorderedRegions,
    recommendedCoreRange,
    truncationHints,
  }
}

async function loadAlphafoldPdbText(uniprotId: string): Promise<string | null> {
  const safeId = uniprotId.replace(/[^A-Za-z0-9_-]/g, '')
  if (!safeId) return null
  // 1) 优先读本地缓存（零网络）
  const localPath = path.join(AF_CACHE_DIR, `${safeId}.pdb`)
  const local = await fs.readFile(localPath, 'utf-8').catch(() => null)
  if (local && local.includes('ATOM  ')) return local

  // 2) 回落 AlphaFold DB REST API
  try {
    const metaRes = await fetch(`https://alphafold.ebi.ac.uk/api/prediction/${encodeURIComponent(safeId)}`, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(12_000),
    })
    if (!metaRes.ok) return null
    const arr = await metaRes.json() as Array<{ pdbUrl?: string }>
    const pdbUrl = arr?.[0]?.pdbUrl
    if (!pdbUrl) return null
    const pdbRes = await fetch(pdbUrl, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(20_000),
    })
    if (!pdbRes.ok) return null
    const pdbText = await pdbRes.text()
    if (pdbText.includes('ATOM  ')) {
      await fs.mkdir(AF_CACHE_DIR, { recursive: true }).catch(() => undefined)
      await fs.writeFile(localPath, pdbText, 'utf-8').catch(() => undefined)
      return pdbText
    }
  } catch {
    /* ignore */
  }
  return null
}

/** 批量提取 AlphaFold 域边界与无序区（IDR）并写入 KbTarget + KbChunk + FTS5 */
export async function enrichAlphafoldDomainsForKb(opts: {
  targetId?: string
  maxTargets?: number
} = {}): Promise<{
  attempted: number
  enriched: number
  errors: number
}> {
  const { fts5 } = await ensureKbSchema()
  const tid = opts.targetId?.trim().toUpperCase() || undefined
  const maxTargets = Math.min(30, Math.max(1, opts.maxTargets ?? 8))

  const targets = await db.kbTarget.findMany({
    where: tid ? { id: tid } : { uniprotId: { not: null } },
    orderBy: { updatedAt: 'desc' },
    take: maxTargets,
  })

  let enriched = 0
  let errors = 0

  for (const t of targets) {
    const uniprotId = t.uniprotId?.trim().toUpperCase()
    if (!uniprotId) continue
    try {
      const pdbText = await loadAlphafoldPdbText(uniprotId)
      if (!pdbText) continue
      const analysis = analyzePlddtFromPdbText(uniprotId, pdbText)
      if (!analysis) continue

      await saveRawSnapshot('alphafold', `${uniprotId}_domains`, analysis)

      const prevAf = safeJson<Record<string, unknown>>(t.afSummaryJson, {})
      await db.kbTarget.update({
        where: { id: t.id },
        data: { afSummaryJson: JSON.stringify({ ...prevAf, domainAnalysis: analysis }) },
      })

      const lines: string[] = [
        `靶点：${t.proteinName} (${uniprotId}) AlphaFold 逐残基 pLDDT 域边界与无序区（IDR）分析：`,
        `总残基数：${analysis.totalResidues} aa · 全长平均 pLDDT：${analysis.meanPlddt}`,
        analysis.orderedRegions.length
          ? `有序折叠区（pLDDT ≥ 70）：${analysis.orderedRegions.map(r => `${r.start}-${r.end} (${r.length} aa, pLDDT ${r.meanPlddt})`).join('；')}`
          : '有序折叠区：未检出 ≥20 aa 的高置信有序区',
        analysis.disorderedRegions.length
          ? `无序区 IDR（pLDDT < 50）：${analysis.disorderedRegions.map(r => `[${r.kind}] ${r.start}-${r.end} (${r.length} aa, pLDDT ${r.meanPlddt})`).join('；')}`
          : '无序区 IDR：未检出明显长段无序区（全长较紧凑）',
        ...analysis.truncationHints.map(h => `Construct 建议：${h}`),
      ]
      const chunkId = `${t.id}:alphafold_domains:${uniprotId}:main`
      const title = `${t.proteinName} (${uniprotId}) AlphaFold 域边界与 Construct 截短分析`
      const content = lines.join('\n')
      const anchor = `[AlphaFold:${uniprotId}]`
      const embedRes = await computeEmbeddingsIfConfigured([`${title}\n${content}`])
      const vec = embedRes?.vectors[0]

      await db.kbChunk.upsert({
        where: { id: chunkId },
        create: {
          id: chunkId,
          targetId: t.id,
          entityType: 'target',
          entityId: uniprotId,
          sourceType: 'alphafold_domains',
          section: 'construct_design',
          citationAnchor: anchor,
          title,
          content,
          metadataJson: JSON.stringify({
            uniprotId,
            meanPlddt: analysis.meanPlddt,
            recommendedCoreRange: analysis.recommendedCoreRange,
            idrCount: analysis.disorderedRegions.length,
          }),
          embeddingJson: vec ? JSON.stringify(vec) : null,
          embeddingModel: vec && embedRes ? embedRes.model : null,
          contentSha: sha32(`${title}\n${content}`),
        },
        update: {
          title,
          content,
          metadataJson: JSON.stringify({
            uniprotId,
            meanPlddt: analysis.meanPlddt,
            recommendedCoreRange: analysis.recommendedCoreRange,
            idrCount: analysis.disorderedRegions.length,
          }),
          contentSha: sha32(`${title}\n${content}`),
          ...(vec && embedRes ? { embeddingJson: JSON.stringify(vec), embeddingModel: embedRes.model } : {}),
        },
      })
      if (fts5) {
        await db.$executeRawUnsafe(`DELETE FROM "KbChunkFts" WHERE "chunkId" = ?`, chunkId).catch(() => undefined)
        await db.$executeRawUnsafe(
          `INSERT INTO "KbChunkFts" ("chunkId", "targetId", "sourceType", "citationAnchor", "title", "content") VALUES (?, ?, ?, ?, ?, ?)`,
          chunkId, t.id, 'alphafold_domains', anchor, title, content,
        ).catch(() => undefined)
      }
      enriched++
    } catch {
      errors++
    }
  }

  return { attempted: targets.length, enriched, errors }
}
