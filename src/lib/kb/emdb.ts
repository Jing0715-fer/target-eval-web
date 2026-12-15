/**
 * EMDB（Electron Microscopy Data Bank）冷冻电镜图谱深度元数据抓取模块（Phase 4A）。
 *
 * 弥补 RCSB PDB 仅包含原子坐标、缺少电镜制样/采集/重构参数的盲区：
 * - 从 KbStructure.emInfoJson 中提取 emdbIds（如 EMD-12345）
 * - 调用 EBI EMDB REST API（免 Key）：https://www.ebi.ac.uk/emdb/api/entry/{emdbId}
 * - 提取：FSC 0.143 分辨率、对称性、显微镜型号/电压/探测器/电子剂量、冷冻制样仪/载网、
 *   样品缓冲液、最终颗粒数、重构软件、以及 EMPIAR 原始数据编号
 * - 原始 JSON 归档至 db/kb/raw/emdb/{emdbId}.json.gz，切片写入 KbChunk（sourceType = 'emdb_map'）
 */
import { db } from '@/lib/db'
import { ensureKbSchema } from './schema-init'
import { saveRawSnapshot } from './raw-lake'
import { fetchJsonSafe, safeJson, upsertSingleKbChunk } from './chunk-utils'

export interface EmdbEnrichSummary {
  attempted: number
  enriched: number
  chunksUpserted: number
  skipped: number
  errors: number
}

interface EmdbSummaryExtracted {
  emdbId: string
  title: string | null
  resolution: number | null
  resolutionMethod: string | null
  symmetry: string | null
  microscope: string | null
  voltageKv: number | null
  detector: string | null
  electronDose: string | null
  vitrificationInstrument: string | null
  cryogen: string | null
  gridMaterial: string | null
  sampleBuffer: string | null
  particleCount: number | null
  reconstructionSoftware: string[]
  empiarIds: string[]
}

function asObj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}

function asArr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : (v != null ? [v] : [])
}

function pickStr(v: unknown): string | null {
  if (typeof v === 'string' && v.trim()) return v.trim()
  if (v && typeof v === 'object' && 'valueOf_' in (v as Record<string, unknown>)) {
    const s = String((v as Record<string, unknown>).valueOf_ ?? '').trim()
    return s || null
  }
  return null
}

function pickNum(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string') {
    const n = parseFloat(v)
    return Number.isFinite(n) ? n : null
  }
  if (v && typeof v === 'object' && 'valueOf_' in (v as Record<string, unknown>)) {
    const n = parseFloat(String((v as Record<string, unknown>).valueOf_))
    return Number.isFinite(n) ? n : null
  }
  return null
}

function parseEmdbEntry(emdbId: string, raw: Record<string, unknown>): EmdbSummaryExtracted {
  const admin = asObj(raw.admin)
  const sd = asObj(raw.structure_determination_list)
  const det = asObj(asArr(sd.structure_determination)[0])
  const sp = asObj(asArr(asObj(det.specimen_preparation_list).single_particle_preparation)[0])
  const vit = asObj(sp.vitrification)
  const grid = asObj(sp.grid)
  const buf = asObj(sp.buffer)
  const mic = asObj(asArr(asObj(det.microscopy_list).single_particle_microscopy)[0])
  const ip = asObj(asArr(asObj(det.image_processing)[0]))
  const finalRecon = asObj(ip.final_reconstruction)
  const sym = asObj(finalRecon.applied_symmetry)
  const swList = asArr(asObj(finalRecon.software_list).software)
    .map(s => pickStr(asObj(s).name))
    .filter((x): x is string => Boolean(x))

  const crossrefs = asObj(raw.crossreferences)
  const empiarIds = asArr(asObj(crossrefs.empiar_list).empiar_reference)
    .map(x => pickStr(asObj(x).empiar_id) || pickStr(x))
    .filter((x): x is string => Boolean(x))

  const doseObj = asObj(asObj(mic.illumination_mode) ? mic.electron_dose : mic.electron_dose)
  const doseVal = pickNum(mic.electron_dose) ?? pickNum(doseObj.valueOf_)
  const doseUnit = pickStr(doseObj.units) || 'e-/A^2'

  const bufPh = pickNum(buf.ph)
  const bufDetails = pickStr(buf.details)
  const sampleBuffer = [bufPh != null ? `pH ${bufPh}` : '', bufDetails].filter(Boolean).join('; ') || null

  return {
    emdbId,
    title: pickStr(admin.title),
    resolution: pickNum(finalRecon.resolution),
    resolutionMethod: pickStr(finalRecon.resolution_method),
    symmetry: pickStr(sym.point_group) || pickStr(sym.space_group),
    microscope: pickStr(mic.microscope),
    voltageKv: pickNum(mic.acceleration_voltage),
    detector: pickStr(asObj(asArr(asObj(mic.image_recording_list).image_recording)[0]).film_or_detector_model),
    electronDose: doseVal != null ? `${doseVal} ${doseUnit}` : null,
    vitrificationInstrument: pickStr(vit.instrument),
    cryogen: pickStr(vit.cryogen_name),
    gridMaterial: [pickStr(grid.model), pickStr(grid.material), pickStr(grid.mesh)].filter(Boolean).join(' / ') || null,
    sampleBuffer,
    particleCount: pickNum(finalRecon.number_images_used),
    reconstructionSoftware: [...new Set(swList)].slice(0, 6),
    empiarIds: [...new Set(empiarIds)].slice(0, 5),
  }
}

/** 为知识库中的 Cryo-EM 结构批量补齐 EMDB 制样/采集/重构元数据 */
export async function enrichEmdbForKb(opts: {
  targetId?: string
  maxEntries?: number
} = {}): Promise<EmdbEnrichSummary> {
  await ensureKbSchema()
  const maxEntries = Math.min(25, Math.max(1, opts.maxEntries ?? 12))
  const tid = opts.targetId?.trim().toUpperCase() || undefined

  const links = await db.kbTargetStructure.findMany({
    where: tid ? { targetId: tid } : undefined,
    include: {
      structure: {
        select: { pdbId: true, method: true, emInfoJson: true },
      },
    },
    take: 400,
  })

  // 收集去重的 (emdbId -> { targetIds, pdbIds, emInfo })
  const emdbJobs = new Map<string, { targetIds: Set<string>; pdbIds: Set<string> }>()
  for (const l of links) {
    const em = safeJson<Record<string, unknown> | null>(l.structure.emInfoJson, null)
    const ids = Array.isArray(em?.emdbIds) ? em.emdbIds.map(x => String(x).trim().toUpperCase()) : []
    for (const emdbId of ids) {
      if (!/^EMD-\d+$/i.test(emdbId)) continue
      const entry = emdbJobs.get(emdbId) ?? { targetIds: new Set(), pdbIds: new Set() }
      entry.targetIds.add(l.targetId)
      entry.pdbIds.add(l.pdbId)
      emdbJobs.set(emdbId, entry)
    }
  }

  let attempted = 0
  let enriched = 0
  let chunksUpserted = 0
  let skipped = 0
  let errors = 0

  for (const [emdbId, meta] of emdbJobs.entries()) {
    if (attempted >= maxEntries) break
    const primaryTarget = [...meta.targetIds][0]
    const chunkId = `${primaryTarget}:emdb_map:${emdbId}:summary`
    const existing = await db.kbChunk.findUnique({ where: { id: chunkId }, select: { id: true } })
    if (existing) {
      skipped++
      continue
    }

    attempted++
    const raw = await fetchJsonSafe<Record<string, unknown>>(
      `https://www.ebi.ac.uk/emdb/api/entry/${encodeURIComponent(emdbId)}`,
      { timeoutMs: 12_000 },
    )
    if (!raw) {
      errors++
      continue
    }

    await saveRawSnapshot('emdb', emdbId, raw)
    const parsed = parseEmdbEntry(emdbId, raw)
    const pdbList = [...meta.pdbIds].join(', ')

    const lines = [
      `EMDB 编号: ${emdbId}（关联 PDB: ${pdbList}）`,
      parsed.title ? `标题: ${parsed.title}` : '',
      parsed.resolution != null ? `图谱分辨率: ${parsed.resolution} Å${parsed.resolutionMethod ? ` (${parsed.resolutionMethod})` : ''}` : '',
      parsed.symmetry ? `对称性: ${parsed.symmetry}` : '',
      parsed.particleCount != null ? `最终重构颗粒数: ${parsed.particleCount.toLocaleString()}` : '',
      parsed.microscope ? `电镜型号: ${parsed.microscope}${parsed.voltageKv ? ` (${parsed.voltageKv} kV)` : ''}` : '',
      parsed.detector ? `探测器: ${parsed.detector}` : '',
      parsed.electronDose ? `总电子剂量: ${parsed.electronDose}` : '',
      parsed.vitrificationInstrument ? `冷冻制样仪: ${parsed.vitrificationInstrument}${parsed.cryogen ? ` / ${parsed.cryogen}` : ''}` : '',
      parsed.gridMaterial ? `载网规格: ${parsed.gridMaterial}` : '',
      parsed.sampleBuffer ? `制样缓冲液: ${parsed.sampleBuffer}` : '',
      parsed.reconstructionSoftware.length ? `重构软件: ${parsed.reconstructionSoftware.join(', ')}` : '',
      parsed.empiarIds.length ? `EMPIAR 原始数据: ${parsed.empiarIds.join(', ')}` : '',
    ].filter(Boolean)

    const content = lines.join('\n')
    let anyUpserted = false
    for (const targetId of meta.targetIds) {
      const upserted = await upsertSingleKbChunk({
        id: `${targetId}:emdb_map:${emdbId}:summary`,
        targetId,
        entityType: 'structure',
        entityId: emdbId,
        sourceType: 'emdb_map',
        section: 'summary',
        citationAnchor: `[EMDB:${emdbId}]`,
        title: `${emdbId} 电镜制样与采集参数（${pdbList}）`,
        content,
        metadata: {
          emdbId,
          pdbIds: [...meta.pdbIds],
          resolution: parsed.resolution,
          microscope: parsed.microscope,
          detector: parsed.detector,
          vitrification: parsed.vitrificationInstrument,
          empiarIds: parsed.empiarIds,
        },
      })
      if (upserted) {
        chunksUpserted++
        anyUpserted = true
      }
    }
    if (anyUpserted) enriched++
  }

  return { attempted, enriched, chunksUpserted, skipped, errors }
}
