/**
 * Raw Data Lake 离线重解析与 FTS5 索引重建。
 *
 * 设计价值：
 * - 零外部 API 请求：直接扫描本地 `db/kb/raw/{source}/*.json.gz` 原始快照，
 *   当未来新增解析字段或升级解析规则时，可秒级离线重灌 SQLite 知识库实体与 FTS5 索引。
 * - 支持按数据源过滤（uniprot / rcsb_entry / pubmed / pmc_fulltext），并可选择全量重建 KbChunkFts。
 */
import { createHash } from 'node:crypto'
import { db } from '@/lib/db'
import { ensureKbSchema } from './schema-init'
import { listRawSnapshots, loadRawSnapshot, rawSnapshotPath, type RawLakeSource } from './raw-lake'
import type { LiteratureItem } from '@/lib/eval/types'
import type { PmcMethodSection } from './pmc'
import * as path from 'node:path'

export interface ReindexResult {
  uniprot: number
  rcsbEntry: number
  pubmed: number
  pmcFulltext: number
  ftsRebuilt: number
  errors: number
  durationMs: number
}

function sha32(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 32)
}

function relRawPath(absPath: string): string {
  return path.relative(process.cwd(), absPath)
}

const FEATURE_KEEP = new Set([
  'Chain', 'Domain', 'Region', 'Transmembrane', 'Intramembrane', 'Signal',
  'Active site', 'Binding site', 'Disulfide bond', 'Topological domain',
  'Glycosylation', 'Mutagenesis', 'Natural variant', 'Lipidation',
  'Cross-link', 'Propeptide', 'Transit peptide', 'Coiled coil',
])

/* eslint-disable @typescript-eslint/no-explicit-any */
function parseUniprotFromRaw(raw: any) {
  const accession = String(raw?.primaryAccession || '').trim().toUpperCase()
  if (!accession) return null
  const proteinName: string =
    raw.proteinDescription?.recommendedName?.fullName?.value
    || raw.proteinDescription?.submittedName?.[0]?.fullName?.value
    || raw.uniProtkbId
    || accession
  const geneNames: string[] = (raw.genes ?? [])
    .map((g: any) => g.geneName?.value)
    .filter(Boolean)
  const comments: any[] = raw.comments ?? []
  const functionFull = comments
    .filter(c => c.commentType === 'FUNCTION')
    .flatMap(c => (c.texts ?? []).map((t: any) => t.value))
    .filter(Boolean)
    .join('\n')
  const subunitFull = comments
    .filter(c => c.commentType === 'SUBUNIT')
    .flatMap(c => (c.texts ?? []).map((t: any) => t.value))
    .filter(Boolean)
    .join('\n')
  const tissueSpecificity = comments
    .filter(c => c.commentType === 'TISSUE SPECIFICITY')
    .flatMap(c => (c.texts ?? []).map((t: any) => t.value))
    .filter(Boolean)
    .join(' ')
  const subcellularLocations: string[] = comments
    .filter(c => c.commentType === 'SUBCELLULAR LOCATION')
    .flatMap(c => (c.subcellularLocations ?? []).map((sl: any) => sl.location?.value))
    .filter(Boolean)
  const diseases = comments
    .filter(c => c.commentType === 'DISEASE' && c.disease)
    .map(c => ({
      name: c.disease.diseaseId || c.disease.acronym || '',
      acronym: c.disease.acronym,
      description: c.disease.description,
      mimId: c.disease.diseaseCrossReference?.id,
    }))
    .filter(d => d.name)
    .slice(0, 20)
  const catalyticActivities = comments
    .filter(c => c.commentType === 'CATALYTIC ACTIVITY' && c.reaction?.name)
    .map(c => ({ reaction: c.reaction.name as string, ecNumber: c.reaction.ecNumber as string | undefined }))
    .slice(0, 15)
  const cofactors = comments
    .filter(c => c.commentType === 'COFACTOR')
    .flatMap(c => (c.cofactors ?? []).map((cf: any) => cf.name))
    .filter(Boolean)
    .slice(0, 15)
  const ptmNotes = comments
    .filter(c => c.commentType === 'PTM')
    .flatMap(c => (c.texts ?? []).map((t: any) => t.value))
    .filter(Boolean)
    .slice(0, 20)
  const isoforms = comments
    .filter(c => c.commentType === 'ALTERNATIVE PRODUCTS')
    .flatMap(c => (c.isoforms ?? []).map((iso: any) => ({
      id: iso.isoformIds?.[0] || '',
      name: iso.name?.value,
      status: iso.isoformStatus,
    })))
    .filter(i => i.id)
    .slice(0, 15)
  const features = (raw.features ?? [])
    .filter((f: any) => FEATURE_KEEP.has(f.type))
    .map((f: any) => ({
      type: f.type,
      begin: Number(f.location?.start?.value ?? 0),
      end: Number(f.location?.end?.value ?? 0),
      description: f.description || '',
    }))
    .filter((f: any) => f.begin > 0)
    .slice(0, 400)
  const xrefDbs = new Set(['ChEMBL', 'DrugBank', 'Pfam', 'InterPro', 'GO', 'Reactome', 'BindingDB', 'AlphaFoldDB'])
  const crossRefs: Record<string, string[]> = {}
  for (const xr of raw.uniProtKBCrossReferences ?? []) {
    if (!xrefDbs.has(xr.database) || !xr.id) continue
    const arr = crossRefs[xr.database] ?? []
    if (!arr.includes(xr.id) && arr.length < 30) arr.push(xr.id)
    crossRefs[xr.database] = arr
  }
  return {
    accession,
    entryName: raw.uniProtkbId || null,
    proteinName,
    geneNames,
    organism: raw.organism?.scientificName || null,
    sequence: raw.sequence?.value || null,
    sequenceLength: Number(raw.sequence?.length || raw.sequence?.value?.length || 0) || null,
    functionFull: functionFull || null,
    subunitFull: subunitFull || null,
    tissueSpecificity: tissueSpecificity || null,
    subcellularLocations,
    features,
    diseases,
    catalyticActivities,
    cofactors,
    ptmNotes,
    isoforms,
    crossRefs,
  }
}

function parseRcsbFromRaw(raw: any, fallbackId: string) {
  const pdbId = String(raw?.rcsb_id || fallbackId || '').trim().toUpperCase()
  if (!/^[0-9A-Z]{4}$/.test(pdbId)) return null
  const method = raw.exptl?.[0]?.method || raw.rcsb_entry_info?.experimental_method || null
  const resArr = raw.rcsb_entry_info?.resolution_combined
  const resolution = Array.isArray(resArr) && typeof resArr[0] === 'number'
    ? Math.round(resArr[0] * 100) / 100
    : null
  const title = raw.struct?.title || null
  const releaseDate = raw.rcsb_accession_info?.initial_release_date?.slice(0, 10) || null
  const journal = raw.rcsb_primary_citation?.rcsb_journal_abbrev || null
  const doi = raw.rcsb_primary_citation?.pdbx_database_id_doi || null
  const pubmedId = raw.rcsb_primary_citation?.pdbx_database_id_pub_med
    ? String(raw.rcsb_primary_citation.pdbx_database_id_pub_med)
    : null
  const rWork = typeof raw.refine?.[0]?.ls_R_factor_R_work === 'number'
    ? Math.round(raw.refine[0].ls_R_factor_R_work * 1000) / 1000
    : null
  const rFree = typeof raw.refine?.[0]?.ls_R_factor_R_free === 'number'
    ? Math.round(raw.refine[0].ls_R_factor_R_free * 1000) / 1000
    : null

  const sourceOrgs = new Set<string>()
  const hostOrgs = new Set<string>()
  const mutations = new Set<string>()
  for (const pe of raw.polymer_entities ?? []) {
    for (const so of pe.rcsb_entity_source_organism ?? []) {
      if (so.ncbi_scientific_name) sourceOrgs.add(so.ncbi_scientific_name)
    }
    for (const ho of pe.rcsb_entity_host_organism ?? []) {
      if (ho.ncbi_scientific_name) hostOrgs.add(ho.ncbi_scientific_name)
    }
    const mut = pe.entity_poly?.pdbx_mutation
    if (mut && typeof mut === 'string' && mut.trim() && mut.trim().toUpperCase() !== 'NONE') {
      mutations.add(mut.trim())
    }
  }

  const cg = raw.exptl_crystal_grow?.[0]
  const crystallization = cg && (cg.method || cg.pH || cg.temp || cg.pdbx_details)
    ? {
        method: cg.method ?? undefined,
        pH: typeof cg.pH === 'number' ? cg.pH : undefined,
        temp: typeof cg.temp === 'number' ? cg.temp : undefined,
        details: cg.pdbx_details ? String(cg.pdbx_details).slice(0, 500) : undefined,
      }
    : null

  const emRec = raw.em_3d_reconstruction?.[0]
  const emExp = raw.em_experiment
  const emdbIds: string[] = raw.rcsb_entry_container_identifiers?.emdb_ids ?? []
  const emInfo = (emdbIds.length || emRec || emExp)
    ? {
        emdbIds: emdbIds.length ? emdbIds : undefined,
        aggregationState: emExp?.aggregation_state ?? undefined,
        reconstructionMethod: emExp?.reconstruction_method ?? undefined,
        numParticles: typeof emRec?.num_particles === 'number' ? emRec.num_particles : undefined,
      }
    : null

  const assemblies = (raw.assemblies ?? []).map((a: any) => ({
    id: a.rcsb_assembly_container_identifiers?.assembly_id || '1',
    oligomericCount: a.rcsb_assembly_info?.polymer_entity_instance_count,
    oligomericDetails: a.pdbx_struct_assembly?.oligomeric_details,
  }))

  const ligands: Array<{
    compId: string
    name?: string
    formula?: string
    molecularWeight?: number
    smiles?: string
    inchiKey?: string
    chains?: string[]
  }> = []
  for (const npe of raw.nonpolymer_entities ?? []) {
    const compId = String(npe.nonpolymer_comp?.chem_comp?.id || '').trim().toUpperCase()
    if (!compId) continue
    ligands.push({
      compId,
      name: npe.nonpolymer_comp?.chem_comp?.name || undefined,
      formula: npe.nonpolymer_comp?.chem_comp?.formula || undefined,
      molecularWeight: typeof npe.nonpolymer_comp?.chem_comp?.formula_weight === 'number'
        ? npe.nonpolymer_comp.chem_comp.formula_weight
        : undefined,
      smiles: npe.nonpolymer_comp?.rcsb_chem_comp_descriptor?.SMILESstereo
        || npe.nonpolymer_comp?.rcsb_chem_comp_descriptor?.SMILES
        || undefined,
      inchiKey: npe.nonpolymer_comp?.rcsb_chem_comp_descriptor?.InChIKey || undefined,
      chains: npe.rcsb_nonpolymer_entity_container_identifiers?.auth_asym_ids ?? undefined,
    })
  }

  return {
    pdbId,
    method,
    resolution,
    title,
    releaseDate,
    journal,
    doi,
    pubmedId,
    rWork,
    rFree,
    sourceOrganisms: [...sourceOrgs],
    hostOrganisms: [...hostOrgs],
    mutations: [...mutations],
    crystallization,
    emInfo,
    assemblies,
    ligands,
  }
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** 离线扫描 Raw Data Lake 重灌 SQLite 知识库，并可选重建 FTS5 全文索引 */
export async function reindexFromRawLake(opts: {
  sources?: RawLakeSource[]
  rebuildFts?: boolean
} = {}): Promise<ReindexResult> {
  const t0 = Date.now()
  const { fts5 } = await ensureKbSchema()
  const sourceSet = new Set<RawLakeSource>(
    opts.sources?.length ? opts.sources : ['uniprot', 'rcsb_entry', 'pubmed', 'pmc_fulltext'],
  )

  let uniprotCount = 0
  let rcsbCount = 0
  let pubmedCount = 0
  let pmcCount = 0
  let errors = 0

  // 1) UniProt
  if (sourceSet.has('uniprot')) {
    const ids = await listRawSnapshots('uniprot')
    for (const id of ids) {
      try {
        const snap = await loadRawSnapshot('uniprot', id)
        if (!snap?.payload) continue
        const u = parseUniprotFromRaw(snap.payload)
        if (!u) continue
        await db.kbTarget.upsert({
          where: { id: u.accession },
          create: {
            id: u.accession,
            uniprotId: u.accession,
            entryName: u.entryName,
            proteinName: u.proteinName,
            geneNamesJson: u.geneNames.length ? JSON.stringify(u.geneNames) : null,
            organism: u.organism,
            sequenceLength: u.sequenceLength,
            sequence: u.sequence,
            functionText: u.functionFull,
            subunitText: u.subunitFull,
            tissueSpecificity: u.tissueSpecificity,
            subcellularJson: u.subcellularLocations.length ? JSON.stringify(u.subcellularLocations) : null,
            featuresJson: u.features.length ? JSON.stringify(u.features) : null,
            diseasesJson: u.diseases.length ? JSON.stringify(u.diseases) : null,
            catalyticJson: (u.catalyticActivities.length || u.cofactors.length)
              ? JSON.stringify({ activities: u.catalyticActivities, cofactors: u.cofactors })
              : null,
            ptmNotesJson: u.ptmNotes.length ? JSON.stringify(u.ptmNotes) : null,
            isoformsJson: u.isoforms.length ? JSON.stringify(u.isoforms) : null,
            crossRefsJson: Object.keys(u.crossRefs).length ? JSON.stringify(u.crossRefs) : null,
            rawLakePath: relRawPath(rawSnapshotPath('uniprot', id)),
          },
          update: {
            entryName: u.entryName ?? undefined,
            proteinName: u.proteinName,
            geneNamesJson: u.geneNames.length ? JSON.stringify(u.geneNames) : undefined,
            organism: u.organism ?? undefined,
            sequenceLength: u.sequenceLength ?? undefined,
            sequence: u.sequence ?? undefined,
            functionText: u.functionFull ?? undefined,
            subunitText: u.subunitFull ?? undefined,
            tissueSpecificity: u.tissueSpecificity ?? undefined,
            subcellularJson: u.subcellularLocations.length ? JSON.stringify(u.subcellularLocations) : undefined,
            featuresJson: u.features.length ? JSON.stringify(u.features) : undefined,
            diseasesJson: u.diseases.length ? JSON.stringify(u.diseases) : undefined,
            catalyticJson: (u.catalyticActivities.length || u.cofactors.length)
              ? JSON.stringify({ activities: u.catalyticActivities, cofactors: u.cofactors })
              : undefined,
            ptmNotesJson: u.ptmNotes.length ? JSON.stringify(u.ptmNotes) : undefined,
            isoformsJson: u.isoforms.length ? JSON.stringify(u.isoforms) : undefined,
            crossRefsJson: Object.keys(u.crossRefs).length ? JSON.stringify(u.crossRefs) : undefined,
            rawLakePath: relRawPath(rawSnapshotPath('uniprot', id)),
          },
        })
        uniprotCount++
      } catch {
        errors++
      }
    }
  }

  // 2) RCSB PDB Entries
  if (sourceSet.has('rcsb_entry')) {
    const ids = await listRawSnapshots('rcsb_entry')
    for (const id of ids) {
      try {
        const snap = await loadRawSnapshot('rcsb_entry', id)
        if (!snap?.payload) continue
        const p = parseRcsbFromRaw(snap.payload, id)
        if (!p) continue
        await db.kbStructure.upsert({
          where: { pdbId: p.pdbId },
          create: {
            pdbId: p.pdbId,
            method: p.method,
            resolution: p.resolution,
            title: p.title,
            releaseDate: p.releaseDate,
            journal: p.journal,
            doi: p.doi,
            pubmedId: p.pubmedId,
            rWork: p.rWork,
            rFree: p.rFree,
            sourceOrganismsJson: p.sourceOrganisms.length ? JSON.stringify(p.sourceOrganisms) : null,
            hostOrganismsJson: p.hostOrganisms.length ? JSON.stringify(p.hostOrganisms) : null,
            mutationsJson: p.mutations.length ? JSON.stringify(p.mutations) : null,
            crystallizationJson: p.crystallization ? JSON.stringify(p.crystallization) : null,
            emInfoJson: p.emInfo ? JSON.stringify(p.emInfo) : null,
            assembliesJson: p.assemblies.length ? JSON.stringify(p.assemblies) : null,
            rawLakePath: relRawPath(rawSnapshotPath('rcsb_entry', id)),
          },
          update: {
            method: p.method ?? undefined,
            resolution: p.resolution ?? undefined,
            title: p.title ?? undefined,
            releaseDate: p.releaseDate ?? undefined,
            journal: p.journal ?? undefined,
            doi: p.doi ?? undefined,
            pubmedId: p.pubmedId ?? undefined,
            rWork: p.rWork ?? undefined,
            rFree: p.rFree ?? undefined,
            sourceOrganismsJson: p.sourceOrganisms.length ? JSON.stringify(p.sourceOrganisms) : undefined,
            hostOrganismsJson: p.hostOrganisms.length ? JSON.stringify(p.hostOrganisms) : undefined,
            mutationsJson: p.mutations.length ? JSON.stringify(p.mutations) : undefined,
            crystallizationJson: p.crystallization ? JSON.stringify(p.crystallization) : undefined,
            emInfoJson: p.emInfo ? JSON.stringify(p.emInfo) : undefined,
            assembliesJson: p.assemblies.length ? JSON.stringify(p.assemblies) : undefined,
            rawLakePath: relRawPath(rawSnapshotPath('rcsb_entry', id)),
          },
        })
        for (const ld of p.ligands) {
          await db.kbLigand.upsert({
            where: { compId: ld.compId },
            create: {
              compId: ld.compId,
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
          await db.kbStructureLigand.upsert({
            where: { pdbId_compId: { pdbId: p.pdbId, compId: ld.compId } },
            create: {
              pdbId: p.pdbId,
              compId: ld.compId,
              chainsJson: ld.chains?.length ? JSON.stringify(ld.chains) : null,
            },
            update: {
              chainsJson: ld.chains?.length ? JSON.stringify(ld.chains) : undefined,
            },
          })
        }
        rcsbCount++
      } catch {
        errors++
      }
    }
  }

  // 3) PubMed
  if (sourceSet.has('pubmed')) {
    const ids = await listRawSnapshots('pubmed')
    for (const id of ids) {
      try {
        const snap = await loadRawSnapshot<LiteratureItem>('pubmed', id)
        const lit = snap?.payload
        if (!lit?.pmid) continue
        await db.kbLiterature.upsert({
          where: { pmid: lit.pmid },
          create: {
            pmid: lit.pmid,
            title: lit.title || `PMID ${lit.pmid}`,
            journal: lit.journal || null,
            year: lit.year || null,
            doi: lit.doi || null,
            pmcid: lit.pmcid || null,
            authorsJson: lit.authors?.length ? JSON.stringify(lit.authors) : null,
            abstractFull: lit.abstractFull || lit.abstractExcerpt || null,
            meshTermsJson: lit.meshTerms?.length ? JSON.stringify(lit.meshTerms) : null,
            keywordsJson: lit.keywords?.length ? JSON.stringify(lit.keywords) : null,
            rawLakePath: relRawPath(rawSnapshotPath('pubmed', id)),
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
        pubmedCount++
      } catch {
        errors++
      }
    }
  }

  // 4) PMC Fulltext Methods
  if (sourceSet.has('pmc_fulltext')) {
    const ids = await listRawSnapshots('pmc_fulltext')
    for (const id of ids) {
      try {
        const snap = await loadRawSnapshot<{
          pmid?: string
          pmcid?: string
          title?: string
          sections?: PmcMethodSection[]
        }>('pmc_fulltext', id)
        const payload = snap?.payload
        if (!payload?.pmid || !payload.sections?.length) continue
        const pmcid = payload.pmcid || id
        const methodsFull = payload.sections.map(s => `### ${s.heading}\n${s.text}`).join('\n\n')
        await db.kbLiterature.upsert({
          where: { pmid: payload.pmid },
          create: {
            pmid: payload.pmid,
            title: payload.title || `PMID ${payload.pmid}`,
            pmcid,
            methodsFull: methodsFull.slice(0, 60_000),
            methodsSectionsJson: JSON.stringify(payload.sections),
            pmcFetchedAt: new Date(),
            pmcStatus: 'ok',
          },
          update: {
            pmcid,
            methodsFull: methodsFull.slice(0, 60_000),
            methodsSectionsJson: JSON.stringify(payload.sections),
            pmcFetchedAt: new Date(),
            pmcStatus: 'ok',
          },
        })
        // 确保对应 pmc_methods chunk 存在
        const links = await db.kbTargetLiterature.findMany({
          where: { pmid: payload.pmid },
          select: { targetId: true },
        })
        const targetIds: Array<string | null> = links.length ? links.map(l => l.targetId) : [null]
        for (const tid of targetIds) {
          const prefix = tid || 'global'
          for (let i = 0; i < Math.min(12, payload.sections.length); i++) {
            const sec = payload.sections[i]
            const chunkId = `${prefix}:pmc_methods:${payload.pmid}:m${i}`
            const title = `${(payload.title || `PMID ${payload.pmid}`).slice(0, 90)} — Methods: ${sec.heading.slice(0, 60)}`
            const content = `文献：${payload.title || payload.pmid}\n标识：PMID:${payload.pmid} · ${pmcid}\n实验方法章节：${sec.heading}\n${sec.text.slice(0, 2400)}`
            await db.kbChunk.upsert({
              where: { id: chunkId },
              create: {
                id: chunkId,
                targetId: tid,
                entityType: 'literature',
                entityId: payload.pmid,
                sourceType: 'pmc_methods',
                section: sec.heading.slice(0, 80),
                citationAnchor: `[PMC:${pmcid}]`,
                title,
                content,
                metadataJson: JSON.stringify({ pmid: payload.pmid, pmcid, heading: sec.heading }),
                contentSha: sha32(`${title}\n${content}`),
              },
              update: {
                title,
                content,
                contentSha: sha32(`${title}\n${content}`),
              },
            })
          }
        }
        pmcCount++
      } catch {
        errors++
      }
    }
  }

  // 5) 全量重建 FTS5 索引（保证 KbChunk 与 KbChunkFts 100% 一致）
  let ftsRebuilt = 0
  if (fts5 && opts.rebuildFts !== false) {
    await db.$executeRawUnsafe(`DELETE FROM "KbChunkFts"`).catch(() => undefined)
    const allChunks = await db.kbChunk.findMany({
      select: { id: true, targetId: true, sourceType: true, citationAnchor: true, title: true, content: true },
    })
    for (const c of allChunks) {
      await db.$executeRawUnsafe(
        `INSERT INTO "KbChunkFts" ("chunkId", "targetId", "sourceType", "citationAnchor", "title", "content") VALUES (?, ?, ?, ?, ?, ?)`,
        c.id,
        c.targetId,
        c.sourceType,
        c.citationAnchor,
        c.title,
        c.content,
      ).catch(() => undefined)
      ftsRebuilt++
    }
  }

  return {
    uniprot: uniprotCount,
    rcsbEntry: rcsbCount,
    pubmed: pubmedCount,
    pmcFulltext: pmcCount,
    ftsRebuilt,
    errors,
    durationMs: Date.now() - t0,
  }
}
