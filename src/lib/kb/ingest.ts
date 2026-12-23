/**
 * 知识库自动入库与分块索引管线（P2）。
 *
 * 将评估管线收集到的完整实体数据（UniProt / RCSB PDB / 配体 / PubMed 完整摘要 /
 * BLAST 同源 / 寡聚态 / AlphaFold / 客户评估表 / 报告章节）结构化写入 Kb* 实体表，
 * 并生成带明确引用锚点（[UniProt:...] / [PDB:...] / [PMID:...] / [评估表:...]）
 * 的检索分块写入 KbChunk + KbChunkFts（SQLite FTS5）。
 *
 * 若环境配置了 OpenAI 兼容 Embedding 端点（KB_EMBEDDING_BASE_URL + KB_EMBEDDING_MODEL），
 * 自动为新增/变更的 chunk 补充向量（embeddingJson），支持混合检索；未配置时零报错，
 * 优雅运行于「结构化 SQL + FTS5 BM25」模式。
 */
import { createHash } from 'node:crypto'
import * as path from 'node:path'
import { db } from '@/lib/db'
import { ensureKbSchema } from './schema-init'
import { rawSnapshotPath } from './raw-lake'
import {
  buildPdbConditionChunkInput,
  fetchPdbRichMetadataBatch,
  upsertRichPdbStructure,
  type RichPdbMetadata,
} from './pdb-enrich'
import type {
  AlphafoldSummaryInfo,
  BlastHit,
  EsmfoldSummaryInfo,
  FormInsights,
  LiteratureItem,
  MwAugmentAnalysis,
  OligomerAnalysis,
  ParsedImage,
  PdbEntry,
  UniprotInfo,
} from '@/lib/eval/types'
import type { LigandResolution } from '@/lib/eval/ligand'

export interface KbIngestInput {
  jobId: string
  ownerKey?: string | null
  uniprot: UniprotInfo | null
  sequence?: string
  proteinNameFallback?: string
  goal?: string | null
  directPdbs: PdbEntry[]
  rangeOutsidePdbs?: PdbEntry[]
  blastHits: BlastHit[]
  literature: LiteratureItem[]
  ligands?: LigandResolution[]
  oligomer?: OligomerAnalysis | null
  mwAugment?: MwAugmentAnalysis | null
  afSummary?: AlphafoldSummaryInfo | null
  esmSummary?: EsmfoldSummaryInfo | null
  insights?: FormInsights | null
  images?: ParsedImage[]
  reportMarkdown?: string | null
}

export interface KbIngestResult {
  targetId: string
  structuresUpserted: number
  ligandsUpserted: number
  literatureUpserted: number
  chunksUpserted: number
  embeddedCount: number
}

interface ChunkDraft {
  id: string
  targetId: string
  entityType: 'target' | 'structure' | 'literature' | 'project_note' | 'report'
  entityId: string
  sourceType:
    | 'uniprot_profile'
    | 'uniprot_features'
    | 'pdb_conditions'
    | 'pubmed_abstract'
    | 'eval_table'
    | 'report_chapter'
  section: string
  citationAnchor: string
  title: string
  content: string
  metadata: Record<string, unknown>
}

function sha16(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 16)
}

function sha32(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 32)
}

function relRawPath(absPath: string): string {
  return path.relative(process.cwd(), absPath)
}

/** 可选 Embedding 计算（配置了 KB_EMBEDDING_BASE_URL + KB_EMBEDDING_MODEL 时启用） */
export async function computeEmbeddingsIfConfigured(
  texts: string[],
): Promise<{ model: string; vectors: number[][] } | null> {
  const baseUrl = process.env.KB_EMBEDDING_BASE_URL?.trim().replace(/\/+$/, '')
  const model = process.env.KB_EMBEDDING_MODEL?.trim()
  if (!baseUrl || !model || texts.length === 0) return null
  const apiKey = process.env.KB_EMBEDDING_API_KEY?.trim() || ''
  try {
    const vectors: number[][] = []
    const BATCH = 16
    for (let i = 0; i < texts.length; i += BATCH) {
      const batch = texts.slice(i, i + BATCH).map(t => t.slice(0, 4000))
      const res = await fetch(`${baseUrl}/embeddings`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify({ model, input: batch }),
        signal: AbortSignal.timeout(25_000),
      })
      if (!res.ok) return null
      const data = (await res.json()) as { data?: Array<{ embedding?: number[]; index?: number }> }
      const sorted = [...(data.data ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
      if (sorted.length !== batch.length) return null
      for (const item of sorted) {
        if (!Array.isArray(item.embedding)) return null
        vectors.push(item.embedding)
      }
    }
    return { model, vectors }
  } catch {
    return null
  }
}

function buildTargetChunks(
  targetId: string,
  input: KbIngestInput,
  allPdbs: PdbEntry[],
): ChunkDraft[] {
  const chunks: ChunkDraft[] = []
  const u = input.uniprot
  const targetName = u?.proteinName || input.proteinNameFallback || targetId

  // 1) UniProt 蛋白全景档案分块
  if (u) {
    const profileParts: string[] = [
      `靶点：${u.proteinName}（UniProt: ${u.uniprotId} / ${u.entryName}）`,
      `基因：${u.geneNames.join(', ') || '—'}；物种：${u.organism}；全长：${u.sequenceLength} aa`,
    ]
    if (u.subcellularLocations?.length) profileParts.push(`亚细胞定位：${u.subcellularLocations.join('；')}`)
    if (u.functionFull || u.functionText) profileParts.push(`功能注释：${u.functionFull || u.functionText}`)
    if (u.subunitFull || u.subunitText) profileParts.push(`亚基与寡聚态注释：${u.subunitFull || u.subunitText}`)
    if (u.tissueSpecificity) profileParts.push(`组织特异性：${u.tissueSpecificity}`)
    if (u.catalyticActivities?.length) profileParts.push(`催化活性：${u.catalyticActivities.join('；')}`)
    if (u.cofactors?.length) profileParts.push(`辅因子：${u.cofactors.join('、')}`)
    if (u.ptmNotes?.length) profileParts.push(`翻译后修饰说明：${u.ptmNotes.join(' ')}`)
    if (u.diseases?.length) {
      profileParts.push(
        `疾病关联：${u.diseases.map(d => `${d.name}${d.acronym ? `(${d.acronym})` : ''}${d.description ? `: ${d.description}` : ''}`).join('；')}`,
      )
    }
    if (u.isoforms?.length) {
      profileParts.push(`剪接异构体：${u.isoforms.map(i => `${i.id}(${i.name})`).join('、')}`)
    }
    if (u.crossRefs) {
      const xrefSummary = Object.entries(u.crossRefs)
        .map(([k, v]) => `${k}: ${v.slice(0, 8).join(', ')}`)
        .join('；')
      if (xrefSummary) profileParts.push(`外部数据库交叉引用：${xrefSummary}`)
    }
    if (input.oligomer) {
      profileParts.push(`系统寡聚态判定：${input.oligomer.summary}（化学计量：${input.oligomer.stoichiometry || '未知'}）`)
    }
    chunks.push({
      id: `${targetId}:uniprot_profile:${u.uniprotId}:main`,
      targetId,
      entityType: 'target',
      entityId: u.uniprotId,
      sourceType: 'uniprot_profile',
      section: 'profile',
      citationAnchor: `[UniProt:${u.uniprotId}]`,
      title: `${u.proteinName} (${u.uniprotId}) 蛋白功能与注释档案`,
      content: profileParts.join('\n'),
      metadata: {
        uniprotId: u.uniprotId,
        genes: u.geneNames,
        organism: u.organism,
        sequenceLength: u.sequenceLength,
      },
    })

    // 2) UniProt 关键特征分块（结构域 / 跨膜 / 糖基化 / 突变 / 活性位点）
    if (u.features.length > 0) {
      const grouped = new Map<string, string[]>()
      for (const f of u.features) {
        const arr = grouped.get(f.type) ?? []
        arr.push(`${f.begin}-${f.end}${f.description ? ` (${f.description})` : ''}`)
        grouped.set(f.type, arr)
      }
      const featLines: string[] = [`${u.proteinName} (${u.uniprotId}) 序列特征与修饰位点（共 ${u.features.length} 条）：`]
      for (const [type, items] of grouped) {
        featLines.push(`- ${type} (${items.length}): ${items.slice(0, 40).join('；')}`)
      }
      chunks.push({
        id: `${targetId}:uniprot_features:${u.uniprotId}:features`,
        targetId,
        entityType: 'target',
        entityId: u.uniprotId,
        sourceType: 'uniprot_features',
        section: 'features',
        citationAnchor: `[UniProt:${u.uniprotId}#Features]`,
        title: `${u.proteinName} (${u.uniprotId}) 结构域、跨膜、糖基化与突变位点`,
        content: featLines.join('\n'),
        metadata: {
          uniprotId: u.uniprotId,
          featureTypes: [...grouped.keys()],
        },
      })
    }
  }

  // 3) PDB 实验条件与先例分块（按条或高价值条目生成，含表达宿主/突变/结晶/电镜/配体）
  for (const p of allPdbs.slice(0, 120)) {
    const lines: string[] = [
      `PDB ${p.pdbId}（${p.method || '未知方法'}${p.resolution != null ? `，${p.resolution} Å` : ''}，发布 ${p.releaseDate || '—'}）：${p.title}`,
    ]
    if (p.chainRanges) lines.push(`覆盖 UniProt 区间：${p.chainRanges}`)
    if (p.hostOrganisms?.length) lines.push(`表达宿主：${p.hostOrganisms.join('、')}`)
    if (p.mutations?.length) lines.push(`构建突变：${p.mutations.join('；')}`)
    if (p.ligands.length) lines.push(`共晶配体：${p.ligands.join('；')}`)
    if (p.crystallization) {
      const c = p.crystallization
      const cParts = [
        c.method ? `方法 ${c.method}` : '',
        c.pH != null ? `pH ${c.pH}` : '',
        c.temp != null ? `温度 ${c.temp} K` : '',
        c.details ? `条件 ${c.details}` : '',
      ].filter(Boolean)
      if (cParts.length) lines.push(`结晶条件：${cParts.join('，')}`)
    }
    if (p.emInfo) {
      const e = p.emInfo
      const eParts = [
        e.emdbIds?.length ? `EMDB ${e.emdbIds.join('/')}` : '',
        e.aggregationState ? `状态 ${e.aggregationState}` : '',
        e.reconstructionMethod ? `重建 ${e.reconstructionMethod}` : '',
        e.numParticles != null ? `颗粒数 ${e.numParticles}` : '',
      ].filter(Boolean)
      if (eParts.length) lines.push(`电镜参数：${eParts.join('，')}`)
    }
    if (p.quality && (p.quality.rWork != null || p.quality.rFree != null)) {
      lines.push(`精修质量：R-work ${p.quality.rWork ?? '—'} / R-free ${p.quality.rFree ?? '—'}`)
    }
    if (p.pubmedId) lines.push(`关联文献：PMID:${p.pubmedId}（${p.journal || ''}）`)

    chunks.push({
      id: `${targetId}:pdb_conditions:${p.pdbId}:main`,
      targetId,
      entityType: 'structure',
      entityId: p.pdbId,
      sourceType: 'pdb_conditions',
      section: 'structure',
      citationAnchor: `[PDB:${p.pdbId}]`,
      title: `${targetName} · PDB ${p.pdbId} 实验条件与结构元数据`,
      content: lines.join('\n'),
      metadata: {
        pdbId: p.pdbId,
        method: p.method,
        resolution: p.resolution,
        hostOrganisms: p.hostOrganisms ?? [],
        ligands: p.ligands,
        releaseDate: p.releaseDate,
      },
    })
  }

  // 4) PubMed 文献完整摘要分块
  for (const lit of input.literature) {
    const abs = lit.abstractFull || lit.abstractExcerpt || ''
    const lines: string[] = [
      `标题：${lit.title}`,
      `期刊：${lit.journal || '—'}（${lit.year || '—'}）· PMID: ${lit.pmid}${lit.doi ? ` · DOI: ${lit.doi}` : ''}${lit.pmcid ? ` · PMCID: ${lit.pmcid}` : ''}`,
    ]
    if (lit.authors?.length) lines.push(`作者：${lit.authors.slice(0, 10).join(', ')}`)
    if (lit.meshTerms?.length) lines.push(`MeSH 主题词：${lit.meshTerms.slice(0, 15).join('、')}`)
    if (abs) lines.push(`摘要：${abs}`)

    chunks.push({
      id: `${targetId}:pubmed_abstract:${lit.pmid}:main`,
      targetId,
      entityType: 'literature',
      entityId: lit.pmid,
      sourceType: 'pubmed_abstract',
      section: 'abstract',
      citationAnchor: `[PMID:${lit.pmid}]`,
      title: `${lit.title.slice(0, 120)} (${lit.year || '—'})`,
      content: lines.join('\n'),
      metadata: {
        pmid: lit.pmid,
        year: lit.year,
        journal: lit.journal,
        fromPdb: Boolean(lit.fromPdb),
      },
    })
  }

  // 5) 客户评估表与实验数据要点分块
  if (input.goal || input.insights || input.images?.length) {
    const noteLines: string[] = [`靶点 ${targetName} 项目评估表与客户实验要点（作业 ${input.jobId}）：`]
    if (input.goal) noteLines.push(`客户目标：${input.goal}`)
    if (input.insights?.scientificQuestions?.length) {
      noteLines.push(`待解决科学问题：\n${input.insights.scientificQuestions.map((q, i) => `${i + 1}. ${q}`).join('\n')}`)
    }
    if (input.insights?.experimentalSummary) noteLines.push(`实验数据摘要：${input.insights.experimentalSummary}`)
    if (input.insights?.sequenceNotes) noteLines.push(`构建与序列说明：${input.insights.sequenceNotes}`)
    if (input.insights?.homologs) noteLines.push(`客户提供同源参考：${input.insights.homologs}`)
    if (input.insights?.keyConcerns?.length) noteLines.push(`风险关注点：${input.insights.keyConcerns.join('；')}`)
    if (input.images?.length) {
      noteLines.push(
        `实验图片读数：${input.images.map(im => `[${im.kind}] ${im.caption}`).join('；')}`,
      )
    }
    chunks.push({
      id: `${targetId}:eval_table:${input.jobId}:main`,
      targetId,
      entityType: 'project_note',
      entityId: input.jobId,
      sourceType: 'eval_table',
      section: 'project',
      citationAnchor: `[评估表:${input.jobId.slice(0, 8)}]`,
      title: `${targetName} 客户评估表与实验数据要点`,
      content: noteLines.join('\n'),
      metadata: { jobId: input.jobId, targetId },
    })
  }

  // 6) 生成的评估报告按二级标题分章入块
  if (input.reportMarkdown && input.reportMarkdown.trim().length > 80) {
    const sections = input.reportMarkdown.split(/\n(?=##\s+)/)
    sections.forEach((sec, idx) => {
      const trimmed = sec.trim()
      if (trimmed.length < 40) return
      const heading = trimmed.match(/^##\s+(.+)/)?.[1]?.trim() || `章节 ${idx + 1}`
      chunks.push({
        id: `${targetId}:report_chapter:${input.jobId}:s${idx}`,
        targetId,
        entityType: 'report',
        entityId: input.jobId,
        sourceType: 'report_chapter',
        section: heading.slice(0, 60),
        citationAnchor: `[评估报告:${heading.slice(0, 24)}]`,
        title: `${targetName} 评估报告 — ${heading}`,
        content: trimmed.slice(0, 4000),
        metadata: { jobId: input.jobId, section: heading },
      })
    })
  }

  return chunks
}

/** 将一次评估作业产出的完整元数据同步入库到独立知识库（幂等 Upsert） */
export async function ingestEvaluationToKb(input: KbIngestInput): Promise<KbIngestResult> {
  const { fts5 } = await ensureKbSchema()
  const u = input.uniprot
  const seq = u?.sequence || input.sequence || ''
  const targetId = u?.uniprotId
    ? u.uniprotId.toUpperCase()
    : `seq:${sha16(seq || input.jobId)}`

  // 1) Upsert KbTarget
  await db.kbTarget.upsert({
    where: { id: targetId },
    create: {
      id: targetId,
      uniprotId: u?.uniprotId ?? null,
      entryName: u?.entryName ?? null,
      proteinName: u?.proteinName || input.proteinNameFallback || targetId,
      geneNamesJson: u?.geneNames ? JSON.stringify(u.geneNames) : null,
      organism: u?.organism ?? null,
      sequenceLength: u?.sequenceLength ?? (seq ? seq.length : null),
      sequence: seq || null,
      functionText: u?.functionFull || u?.functionText || null,
      subunitText: u?.subunitFull || u?.subunitText || null,
      tissueSpecificity: u?.tissueSpecificity ?? null,
      subcellularJson: u?.subcellularLocations ? JSON.stringify(u.subcellularLocations) : null,
      featuresJson: u?.features ? JSON.stringify(u.features) : null,
      diseasesJson: u?.diseases ? JSON.stringify(u.diseases) : null,
      catalyticJson: (u?.catalyticActivities || u?.cofactors)
        ? JSON.stringify({ activities: u?.catalyticActivities ?? [], cofactors: u?.cofactors ?? [] })
        : null,
      ptmNotesJson: u?.ptmNotes ? JSON.stringify(u.ptmNotes) : null,
      isoformsJson: u?.isoforms ? JSON.stringify(u.isoforms) : null,
      crossRefsJson: u?.crossRefs ? JSON.stringify(u.crossRefs) : null,
      oligomerJson: input.oligomer ? JSON.stringify(input.oligomer) : null,
      mwAugmentJson: input.mwAugment ? JSON.stringify(input.mwAugment) : null,
      afSummaryJson: (input.afSummary || input.esmSummary)
        ? JSON.stringify({ alphafold: input.afSummary ?? null, esmfold: input.esmSummary ?? null })
        : null,
      rawLakePath: u?.uniprotId ? relRawPath(rawSnapshotPath('uniprot', u.uniprotId)) : null,
    },
    update: {
      entryName: u?.entryName ?? undefined,
      proteinName: u?.proteinName || input.proteinNameFallback || undefined,
      geneNamesJson: u?.geneNames ? JSON.stringify(u.geneNames) : undefined,
      organism: u?.organism ?? undefined,
      sequenceLength: u?.sequenceLength ?? (seq ? seq.length : undefined),
      sequence: seq || undefined,
      functionText: u?.functionFull || u?.functionText || undefined,
      subunitText: u?.subunitFull || u?.subunitText || undefined,
      tissueSpecificity: u?.tissueSpecificity ?? undefined,
      subcellularJson: u?.subcellularLocations ? JSON.stringify(u.subcellularLocations) : undefined,
      featuresJson: u?.features ? JSON.stringify(u.features) : undefined,
      diseasesJson: u?.diseases ? JSON.stringify(u.diseases) : undefined,
      catalyticJson: (u?.catalyticActivities || u?.cofactors)
        ? JSON.stringify({ activities: u?.catalyticActivities ?? [], cofactors: u?.cofactors ?? [] })
        : undefined,
      ptmNotesJson: u?.ptmNotes ? JSON.stringify(u.ptmNotes) : undefined,
      isoformsJson: u?.isoforms ? JSON.stringify(u.isoforms) : undefined,
      crossRefsJson: u?.crossRefs ? JSON.stringify(u.crossRefs) : undefined,
      oligomerJson: input.oligomer ? JSON.stringify(input.oligomer) : undefined,
      mwAugmentJson: input.mwAugment ? JSON.stringify(input.mwAugment) : undefined,
      afSummaryJson: (input.afSummary || input.esmSummary)
        ? JSON.stringify({ alphafold: input.afSummary ?? null, esmfold: input.esmSummary ?? null })
        : undefined,
      rawLakePath: u?.uniprotId ? relRawPath(rawSnapshotPath('uniprot', u.uniprotId)) : undefined,
    },
  })

  // 2) Upsert KbStructure + KbTargetStructure + KbLigand + KbStructureLigand
  const allPdbsMap = new Map<string, PdbEntry>()
  for (const p of [...input.directPdbs, ...(input.rangeOutsidePdbs ?? [])]) {
    const id = p.pdbId.toUpperCase()
    if (/^[0-9A-Z]{4}$/.test(id) && !allPdbsMap.has(id)) allPdbsMap.set(id, p)
  }
  const allPdbs = [...allPdbsMap.values()]
  let structuresUpserted = 0
  const ligandSeen = new Set<string>()
  const pmidToPdbs = new Map<string, Set<string>>()

  for (const p of allPdbs) {
    const pdbId = p.pdbId.toUpperCase()
    if (p.pubmedId) {
      const set = pmidToPdbs.get(p.pubmedId) ?? new Set<string>()
      set.add(pdbId)
      pmidToPdbs.set(p.pubmedId, set)
    }
    await db.kbStructure.upsert({
      where: { pdbId },
      create: {
        pdbId,
        method: p.method || null,
        resolution: p.resolution,
        title: p.title || null,
        releaseDate: p.releaseDate || null,
        journal: p.journal || null,
        doi: p.doi || null,
        pubmedId: p.pubmedId || null,
        rWork: p.quality?.rWork ?? null,
        rFree: p.quality?.rFree ?? null,
        sourceOrganismsJson: p.organisms?.length ? JSON.stringify(p.organisms) : null,
        hostOrganismsJson: p.hostOrganisms?.length ? JSON.stringify(p.hostOrganisms) : null,
        mutationsJson: p.mutations?.length ? JSON.stringify(p.mutations) : null,
        crystallizationJson: p.crystallization ? JSON.stringify(p.crystallization) : null,
        emInfoJson: p.emInfo ? JSON.stringify(p.emInfo) : null,
        assembliesJson: p.assemblies ? JSON.stringify(p.assemblies) : null,
        rawLakePath: relRawPath(rawSnapshotPath('rcsb_entry', pdbId)),
      },
      update: {
        method: p.method || undefined,
        resolution: p.resolution ?? undefined,
        title: p.title || undefined,
        releaseDate: p.releaseDate || undefined,
        journal: p.journal || undefined,
        doi: p.doi || undefined,
        pubmedId: p.pubmedId || undefined,
        rWork: p.quality?.rWork ?? undefined,
        rFree: p.quality?.rFree ?? undefined,
        sourceOrganismsJson: p.organisms?.length ? JSON.stringify(p.organisms) : undefined,
        hostOrganismsJson: p.hostOrganisms?.length ? JSON.stringify(p.hostOrganisms) : undefined,
        mutationsJson: p.mutations?.length ? JSON.stringify(p.mutations) : undefined,
        crystallizationJson: p.crystallization ? JSON.stringify(p.crystallization) : undefined,
        emInfoJson: p.emInfo ? JSON.stringify(p.emInfo) : undefined,
        assembliesJson: p.assemblies ? JSON.stringify(p.assemblies) : undefined,
      },
    })
    await db.kbTargetStructure.upsert({
      where: { targetId_pdbId: { targetId, pdbId } },
      create: {
        targetId,
        pdbId,
        isDirect: true,
        chainRanges: p.chainRanges ?? null,
      },
      update: {
        isDirect: true,
        chainRanges: p.chainRanges ?? undefined,
      },
    })
    structuresUpserted++

    // 配体明细写入
    const details: Array<{
      compId: string
      name?: string
      formula?: string
      molecularWeight?: number | null
      smiles?: string
      inchiKey?: string
      chains?: string[]
    }> = p.ligandDetails ?? p.ligands.map(l => {
      const m = l.match(/^([A-Z0-9]{1,5})(?:\s*\((.+)\))?$/)
      return { compId: (m?.[1] || l.slice(0, 5)).toUpperCase(), name: m?.[2] }
    })
    for (const ld of details) {
      const compId = ld.compId.trim().toUpperCase()
      if (!compId) continue
      if (!ligandSeen.has(compId)) {
        ligandSeen.add(compId)
        await db.kbLigand.upsert({
          where: { compId },
          create: {
            compId,
            name: ld.name ?? null,
            formula: ld.formula ?? null,
            molecularWeight: ld.molecularWeight ?? null,
            smiles: ld.smiles ?? null,
            inchiKey: ld.inchiKey ?? null,
          },
          update: {
            name: ld.name ?? undefined,
            formula: ld.formula ?? undefined,
            molecularWeight: ld.molecularWeight ?? undefined,
            smiles: ld.smiles ?? undefined,
            inchiKey: ld.inchiKey ?? undefined,
          },
        })
      }
      await db.kbStructureLigand.upsert({
        where: { pdbId_compId: { pdbId, compId } },
        create: {
          pdbId,
          compId,
          chainsJson: ld.chains?.length ? JSON.stringify(ld.chains) : null,
        },
        update: {
          chainsJson: ld.chains?.length ? JSON.stringify(ld.chains) : undefined,
        },
      })
    }
  }

  // BLAST 同源命中（最多 120 条）：批量拉取完整 RCSB 元数据与配体写入 KbStructure / KbLigand，并生成检索分块
  const homologHits = input.blastHits
    .slice(0, 120)
    .map(h => ({ ...h, pdbId: (h.pdbId || '').toUpperCase() }))
    .filter(h => /^[0-9A-Z]{4}$/.test(h.pdbId) && !allPdbsMap.has(h.pdbId))
  const uniqueHomologPdbIds = [...new Set(homologHits.map(h => h.pdbId))]

  // 已在库中具备完整元数据的结构直接复用，仅对缺失条目批量请求 RCSB GraphQL
  const cachedRichMap = new Map<string, RichPdbMetadata>()
  if (uniqueHomologPdbIds.length > 0) {
    const existingRich = await db.kbStructure.findMany({
      where: { pdbId: { in: uniqueHomologPdbIds }, hostOrganismsJson: { not: null } },
      include: { ligands: { include: { ligand: true } } },
    })
    for (const s of existingRich) {
      const safeParseArr = <T>(raw: string | null): T[] => {
        if (!raw) return []
        try { return JSON.parse(raw) as T[] } catch { return [] }
      }
      const safeParseObj = <T>(raw: string | null): T | null => {
        if (!raw) return null
        try { return JSON.parse(raw) as T } catch { return null }
      }
      cachedRichMap.set(s.pdbId, {
        pdbId: s.pdbId,
        method: s.method,
        resolution: s.resolution,
        title: s.title,
        releaseDate: s.releaseDate,
        journal: s.journal,
        doi: s.doi,
        pubmedId: s.pubmedId,
        rWork: s.rWork,
        rFree: s.rFree,
        sourceOrganisms: safeParseArr<string>(s.sourceOrganismsJson),
        hostOrganisms: safeParseArr<string>(s.hostOrganismsJson),
        mutations: safeParseArr<string>(s.mutationsJson),
        crystallization: safeParseObj<RichPdbMetadata['crystallization']>(s.crystallizationJson),
        emInfo: safeParseObj<RichPdbMetadata['emInfo']>(s.emInfoJson),
        ligands: s.ligands.map(sl => ({
          compId: sl.ligand.compId,
          name: sl.ligand.name,
          formula: sl.ligand.formula,
          molecularWeight: sl.ligand.molecularWeight,
          smiles: sl.ligand.smiles,
          inchiKey: sl.ligand.inchiKey,
          chains: safeParseArr<string>(sl.chainsJson),
        })),
      })
    }
  }

  const missingHomologIds = uniqueHomologPdbIds.filter(id => !cachedRichMap.has(id))
  const fetchedHomologMap = missingHomologIds.length > 0 && process.env.KB_ENRICH_BLAST_PDBS !== 'false'
    ? await fetchPdbRichMetadataBatch(missingHomologIds).catch(() => new Map<string, RichPdbMetadata>())
    : new Map<string, RichPdbMetadata>()

  const homologChunks: ChunkDraft[] = []
  const targetDisplayName = u?.proteinName || input.proteinNameFallback || targetId
  const processedHomologIds = new Set<string>()
  for (const h of homologHits) {
    const pdbId = h.pdbId
    if (processedHomologIds.has(pdbId)) continue
    processedHomologIds.add(pdbId)
    const rich = fetchedHomologMap.get(pdbId) ?? cachedRichMap.get(pdbId) ?? null
    if (rich && fetchedHomologMap.has(pdbId)) {
      await upsertRichPdbStructure(rich)
      for (const lig of rich.ligands) ligandSeen.add(lig.compId.toUpperCase())
      structuresUpserted++
    } else if (!rich) {
      await db.kbStructure.upsert({
        where: { pdbId },
        create: {
          pdbId,
          method: h.method || null,
          resolution: h.resolution,
          title: h.description || null,
          pubmedId: h.pubmedId || null,
        },
        update: {
          method: h.method || undefined,
          resolution: h.resolution ?? undefined,
        },
      })
    }
    await db.kbTargetStructure.upsert({
      where: { targetId_pdbId: { targetId, pdbId } },
      create: {
        targetId,
        pdbId,
        isDirect: false,
        identity: h.identity,
        evalue: h.evalue,
        queryCoverage: h.queryCoverage || null,
        queryFrom: h.queryFrom ?? null,
        queryTo: h.queryTo ?? null,
      },
      update: {
        identity: h.identity,
        evalue: h.evalue,
        queryCoverage: h.queryCoverage || undefined,
        queryFrom: h.queryFrom ?? undefined,
        queryTo: h.queryTo ?? undefined,
      },
    })
    if (rich) {
      const c = buildPdbConditionChunkInput({
        targetId,
        targetName: targetDisplayName,
        meta: rich,
        link: {
          isDirect: false,
          identity: h.identity,
          queryCoverage: h.queryCoverage,
          queryFrom: h.queryFrom,
          queryTo: h.queryTo,
        },
      })
      homologChunks.push({
        id: c.id,
        targetId,
        entityType: 'structure',
        entityId: pdbId,
        sourceType: 'pdb_conditions',
        section: c.section || 'homolog_structure',
        citationAnchor: c.citationAnchor,
        title: c.title,
        content: c.content,
        metadata: c.metadata ?? {},
      })
    }
  }

  // 用户配体归一结果写入 KbLigand
  for (const lr of input.ligands ?? []) {
    const cid = lr.pubchem?.cid ?? lr.detail?.cid
    const compId = lr.compId ? lr.compId.toUpperCase() : (cid ? `PUBCHEM:${cid}` : null)
    if (!compId) continue
    ligandSeen.add(compId)
    const formula = lr.formula || null
    const molecularWeight = lr.weight ?? lr.detail?.exactMass ?? null
    const smiles = lr.detail?.canonicalSmiles ?? lr.pubchem?.smiles ?? null
    const inchiKey = lr.detail?.inchiKey ?? null
    const pubchemCid = cid ? String(cid) : null
    const propsPayload = lr.detail || lr.pubchem
      ? JSON.stringify({ pubchem: lr.pubchem, detail: lr.detail ? { ...lr.detail, structure2d: undefined, structure2dSvg: undefined } : undefined })
      : null
    await db.kbLigand.upsert({
      where: { compId },
      create: {
        compId,
        name: lr.name || lr.raw,
        formula,
        molecularWeight,
        smiles,
        inchiKey,
        pubchemCid,
        propertiesJson: propsPayload,
      },
      update: {
        name: lr.name || undefined,
        formula: formula ?? undefined,
        molecularWeight: molecularWeight ?? undefined,
        smiles: smiles ?? undefined,
        inchiKey: inchiKey ?? undefined,
        pubchemCid: pubchemCid ?? undefined,
        propertiesJson: propsPayload ?? undefined,
      },
    })
  }

  // 3) Upsert KbLiterature + KbTargetLiterature
  let literatureUpserted = 0
  for (const lit of input.literature) {
    const pmid = String(lit.pmid || '').trim()
    if (!pmid) continue
    await db.kbLiterature.upsert({
      where: { pmid },
      create: {
        pmid,
        title: lit.title || `PMID ${pmid}`,
        journal: lit.journal || null,
        year: lit.year || null,
        doi: lit.doi || null,
        pmcid: lit.pmcid || null,
        authorsJson: lit.authors?.length ? JSON.stringify(lit.authors) : null,
        abstractFull: lit.abstractFull || lit.abstractExcerpt || null,
        meshTermsJson: lit.meshTerms?.length ? JSON.stringify(lit.meshTerms) : null,
        keywordsJson: lit.keywords?.length ? JSON.stringify(lit.keywords) : null,
        rawLakePath: relRawPath(rawSnapshotPath('pubmed', pmid)),
      },
      update: {
        title: lit.title || undefined,
        journal: lit.journal || undefined,
        year: lit.year || undefined,
        doi: lit.doi || undefined,
        pmcid: lit.pmcid || undefined,
        authorsJson: lit.authors?.length ? JSON.stringify(lit.authors) : undefined,
        abstractFull: lit.abstractFull || lit.abstractExcerpt || undefined,
        meshTermsJson: lit.meshTerms?.length ? JSON.stringify(lit.meshTerms) : undefined,
        keywordsJson: lit.keywords?.length ? JSON.stringify(lit.keywords) : undefined,
      },
    })
    const linked = pmidToPdbs.get(pmid)
    await db.kbTargetLiterature.upsert({
      where: { targetId_pmid: { targetId, pmid } },
      create: {
        targetId,
        pmid,
        fromPdb: Boolean(lit.fromPdb),
        linkedPdbsJson: linked?.size ? JSON.stringify([...linked]) : null,
      },
      update: {
        fromPdb: Boolean(lit.fromPdb),
        linkedPdbsJson: linked?.size ? JSON.stringify([...linked]) : undefined,
      },
    })
    literatureUpserted++
  }

  // 4) Upsert KbProjectNote
  await db.kbProjectNote.upsert({
    where: { jobId: input.jobId },
    create: {
      jobId: input.jobId,
      targetId,
      ownerKey: input.ownerKey ?? null,
      goal: input.goal ?? null,
      scientificQuestionsJson: input.insights?.scientificQuestions?.length
        ? JSON.stringify(input.insights.scientificQuestions) : null,
      experimentalSummary: input.insights?.experimentalSummary ?? null,
      sequenceNotes: input.insights?.sequenceNotes ?? null,
      keyConcernsJson: input.insights?.keyConcerns?.length
        ? JSON.stringify(input.insights.keyConcerns) : null,
      assetsJson: input.images?.length ? JSON.stringify(input.images) : null,
      reportMarkdown: input.reportMarkdown ?? null,
    },
    update: {
      goal: input.goal ?? undefined,
      scientificQuestionsJson: input.insights?.scientificQuestions?.length
        ? JSON.stringify(input.insights.scientificQuestions) : undefined,
      experimentalSummary: input.insights?.experimentalSummary ?? undefined,
      sequenceNotes: input.insights?.sequenceNotes ?? undefined,
      keyConcernsJson: input.insights?.keyConcerns?.length
        ? JSON.stringify(input.insights.keyConcerns) : undefined,
      assetsJson: input.images?.length ? JSON.stringify(input.images) : undefined,
      reportMarkdown: input.reportMarkdown ?? undefined,
    },
  })

  // 5) 生成并写入 KbChunk + FTS5 + 可选 Embedding（合并直接结构与已补全的 BLAST 同源结构分块）
  const drafts = [...buildTargetChunks(targetId, input, allPdbs), ...homologChunks]
  const shas = drafts.map(d => sha32(`${d.title}\n${d.content}`))
  const existing = await db.kbChunk.findMany({
    where: { id: { in: drafts.map(d => d.id) } },
    select: { id: true, contentSha: true, embeddingJson: true },
  })
  const existingMap = new Map(existing.map(e => [e.id, e]))

  // 仅对新增或内容变更的 chunk 计算 Embedding（节省 token 与延迟）
  const needEmbedIdx: number[] = []
  for (let i = 0; i < drafts.length; i++) {
    const prev = existingMap.get(drafts[i].id)
    if (!prev || prev.contentSha !== shas[i] || !prev.embeddingJson) {
      needEmbedIdx.push(i)
    }
  }
  const embedRes = needEmbedIdx.length > 0
    ? await computeEmbeddingsIfConfigured(needEmbedIdx.map(i => `${drafts[i].title}\n${drafts[i].content}`))
    : null
  const embedByDraftIdx = new Map<number, number[]>()
  if (embedRes) {
    needEmbedIdx.forEach((draftIdx, k) => {
      embedByDraftIdx.set(draftIdx, embedRes.vectors[k])
    })
  }

  let chunksUpserted = 0
  for (let i = 0; i < drafts.length; i++) {
    const d = drafts[i]
    const sha = shas[i]
    const vec = embedByDraftIdx.get(i)
    await db.kbChunk.upsert({
      where: { id: d.id },
      create: {
        id: d.id,
        targetId: d.targetId,
        entityType: d.entityType,
        entityId: d.entityId,
        sourceType: d.sourceType,
        section: d.section,
        citationAnchor: d.citationAnchor,
        title: d.title,
        content: d.content,
        metadataJson: JSON.stringify(d.metadata),
        embeddingJson: vec ? JSON.stringify(vec) : null,
        embeddingModel: vec && embedRes ? embedRes.model : null,
        contentSha: sha,
      },
      update: {
        title: d.title,
        content: d.content,
        metadataJson: JSON.stringify(d.metadata),
        contentSha: sha,
        ...(vec && embedRes ? { embeddingJson: JSON.stringify(vec), embeddingModel: embedRes.model } : {}),
      },
    })
    if (fts5) {
      await db.$executeRawUnsafe(`DELETE FROM "KbChunkFts" WHERE "chunkId" = ?`, d.id).catch(() => undefined)
      await db.$executeRawUnsafe(
        `INSERT INTO "KbChunkFts" ("chunkId", "targetId", "sourceType", "citationAnchor", "title", "content") VALUES (?, ?, ?, ?, ?, ?)`,
        d.id,
        d.targetId,
        d.sourceType,
        d.citationAnchor,
        d.title,
        d.content,
      ).catch(() => undefined)
    }
    chunksUpserted++
  }

  // 异步后台补抓开源文献 PMC Methods 全文（不阻塞主评估管线与报告返回）
  if (literatureUpserted > 0 && process.env.KB_AUTO_PMC_METHODS !== 'false') {
    void import('./pmc')
      .then(m => m.enrichPmcMethodsForKb({ targetId, maxPapers: 8 }))
      .catch(() => undefined)
  }
  // 异步后台补全 7 大开放科学维度（AlphaFold 域 / ChEMBL / EMDB / PDBe-KB / STRING / Europe PMC / Open Targets）
  if (u?.uniprotId && process.env.KB_AUTO_ENRICH !== 'false') {
    void import('./alphafold-domains')
      .then(m => m.enrichAlphafoldDomainsForKb({ targetId, maxTargets: 1 }))
      .catch(() => undefined)
    void import('./chembl')
      .then(m => m.enrichChemblLigandsForKb({ targetId, maxTargets: 1 }))
      .catch(() => undefined)
    void import('./emdb')
      .then(m => m.enrichEmdbForKb({ targetId, maxEntries: 6 }))
      .catch(() => undefined)
    void import('./pdbe-kb')
      .then(m => m.enrichPdbeKbForKb({ targetId, maxTargets: 1 }))
      .catch(() => undefined)
    void import('./string-ppi')
      .then(m => m.enrichStringPpiForKb({ targetId, maxTargets: 1 }))
      .catch(() => undefined)
    void import('./europe-pmc')
      .then(m => m.enrichEuropePmcForKb({ targetId, maxItems: 4 }))
      .catch(() => undefined)
    void import('./open-targets')
      .then(m => m.enrichOpenTargetsForKb({ targetId, maxTargets: 1 }))
      .catch(() => undefined)
  }

  return {
    targetId,
    structuresUpserted,
    ligandsUpserted: ligandSeen.size,
    literatureUpserted,
    chunksUpserted,
    embeddedCount: embedByDraftIdx.size,
  }
}

/** 按 jobId 将单条已完成的 EvaluationJob 回填到独立知识库（幂等，供单任务问答按需补录） */
export async function ingestJobToKb(jobId: string): Promise<KbIngestResult | null> {
  await ensureKbSchema()
  const job = await db.evaluationJob.findUnique({
    where: { id: jobId },
    include: { assets: { orderBy: { order: 'asc' } } },
  })
  if (!job || job.status !== 'done') return null
  const summary = job.summary ? JSON.parse(job.summary) : null
  const directPdbs: PdbEntry[] = job.pdbs ? JSON.parse(job.pdbs) : []
  const blastHits: BlastHit[] = job.blastHits ? JSON.parse(job.blastHits) : []
  const literature: LiteratureItem[] = job.literature ? JSON.parse(job.literature) : []
  const uSum = summary?.uniprot
  const uniprot: UniprotInfo | null = uSum?.uniprotId
    ? {
        uniprotId: uSum.uniprotId,
        entryName: uSum.entryName || uSum.uniprotId,
        proteinName: uSum.proteinName || job.title || uSum.uniprotId,
        geneNames: uSum.geneNames || [],
        organism: uSum.organism || '',
        sequenceLength: uSum.sequenceLength || 0,
        sequence: '',
        features: [],
      }
    : null
  return ingestEvaluationToKb({
    jobId: job.id,
    ownerKey: job.ownerKey,
    uniprot,
    proteinNameFallback: uSum?.proteinName || job.title || undefined,
    goal: job.goal,
    directPdbs,
    rangeOutsidePdbs: summary?.rangeOutsidePdbs,
    blastHits,
    literature,
    ligands: summary?.ligands,
    oligomer: summary?.oligomer ?? null,
    mwAugment: summary?.mwAugment ?? null,
    afSummary: summary?.alphafold ?? null,
    esmSummary: summary?.esmfold ?? null,
    images: job.assets.map(a => ({
      id: a.id,
      kind: a.kind as ParsedImage['kind'],
      caption: a.caption ?? '',
      mime: a.mime,
      sizeKB: Math.round(a.size / 1024),
      vlmKind: a.vlm,
    })),
    reportMarkdown: job.reportMarkdown,
  })
}

/** 将历史已完成的 EvaluationJob 批量回填到独立知识库（幂等，可重复执行） */
export async function backfillJobsToKb(limit = 50): Promise<{
  processed: number
  targets: string[]
  errors: number
}> {
  await ensureKbSchema()
  const jobs = await db.evaluationJob.findMany({
    where: { status: 'done' },
    orderBy: { updatedAt: 'desc' },
    take: Math.min(200, Math.max(1, limit)),
    include: { assets: { orderBy: { order: 'asc' } } },
  })
  const targets: string[] = []
  let errors = 0
  for (const job of jobs) {
    try {
      const summary = job.summary ? JSON.parse(job.summary) : null
      const directPdbs: PdbEntry[] = job.pdbs ? JSON.parse(job.pdbs) : []
      const blastHits: BlastHit[] = job.blastHits ? JSON.parse(job.blastHits) : []
      const literature: LiteratureItem[] = job.literature ? JSON.parse(job.literature) : []
      const uSum = summary?.uniprot
      const uniprot: UniprotInfo | null = uSum?.uniprotId
        ? {
            uniprotId: uSum.uniprotId,
            entryName: uSum.entryName || uSum.uniprotId,
            proteinName: uSum.proteinName || job.title || uSum.uniprotId,
            geneNames: uSum.geneNames || [],
            organism: uSum.organism || '',
            sequenceLength: uSum.sequenceLength || 0,
            sequence: '',
            features: [],
          }
        : null
      const res = await ingestEvaluationToKb({
        jobId: job.id,
        ownerKey: job.ownerKey,
        uniprot,
        proteinNameFallback: uSum?.proteinName || job.title || undefined,
        goal: job.goal,
        directPdbs,
        rangeOutsidePdbs: summary?.rangeOutsidePdbs,
        blastHits,
        literature,
        ligands: summary?.ligands,
        oligomer: summary?.oligomer ?? null,
        mwAugment: summary?.mwAugment ?? null,
        afSummary: summary?.alphafold ?? null,
        esmSummary: summary?.esmfold ?? null,
        images: job.assets.map(a => ({
          id: a.id,
          kind: a.kind as ParsedImage['kind'],
          caption: a.caption ?? '',
          mime: a.mime,
          sizeKB: Math.round(a.size / 1024),
          vlmKind: a.vlm,
        })),
        reportMarkdown: job.reportMarkdown,
      })
      targets.push(res.targetId)
    } catch {
      errors++
    }
  }
  return { processed: jobs.length, targets: [...new Set(targets)], errors }
}
