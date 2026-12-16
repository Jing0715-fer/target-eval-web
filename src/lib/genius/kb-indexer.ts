/**
 * Genius LIMS 交付物与实验报告自动入库知识库引擎（Phase 12）。
 *
 * 将已同步的 Genius 样品制备、分子筛（SEC）、冷冻电镜表征报告、结构化交付报告，
 * 以及已缓存到本地 `db/cache/genius-files/` 的 PDF / DOCX / PPTX / TXT 交付附件文本，
 * 幂等切片写入 `KbChunk`（`sourceType = "genius_report"`）并同步 `KbChunkFts`（FTS5）与可选 Embedding，
 * 支持在 `/kb` 知识库中跨项目检索历史 Genius 制样条件与冷冻电镜结果。
 */
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import JSZip from 'jszip'
import mammoth from 'mammoth'
import { db } from '@/lib/db'
import { upsertSingleKbChunk } from '@/lib/kb/chunk-utils'
import { ensureKbSchema } from '@/lib/kb/schema-init'
import { getProjectDetail } from '@/lib/projects/service'
import { readGeniusCreds } from './creds'
import { sanitizeGeniusImagePath } from './file-utils'
import { fetchAndParseGeniusReport } from './report-parser'

const execFileAsync = promisify(execFile)

const DETERGENT_RE = /\b(DDM|LMNG|GDN|CHS|CHAPS|digitonin|OG|DM|C12E8|Tween-?20|Triton|amphipol|nanodisc|MSP\d\w*)\b/gi
const HOST_RE = /\b(HEK293[FT]?|Expi293F?|Sf9|Sf21|High\s?Five|Hi5|E\.?\s?coli|BL21|Pichia|CHO)\b/gi
const GRID_RE = /(超薄碳膜|Quantifoil|UltrAuFoil|Lacey|C-flat|Au\s*R?\d\.\d\/\d\.\d|R1\.2\/1\.3|R2\/1|R2\/2|300\s*mesh|200\s*mesh|Graphene|GO)/gi
const RES_RE = /(\d+(?:\.\d{1,2})?\s*(?:Å|埃))/gi
const BUFFER_RE = /(\d+\s*mM\s*(?:HEPES|Tris|PBS|MES|MOPS|NaPi|Phosphate)[^;。\n]{0,50})/gi

const INDEXABLE_EXTS = new Set(['pdf', 'docx', 'pptx', 'txt', 'md', 'csv', 'tsv'])
const MAX_EXTRACT_FILE_BYTES = 25 * 1024 * 1024

export interface GeniusKbIndexResult {
  projectId: string
  projectCode: string
  chunksUpserted: number
  structuredChunks: number
  reportChunks: number
  fileChunks: number
  filesScanned: number
  skippedMissingCache: number
}

function collectUniqueMatches(text: string, re: RegExp, limit = 6): string[] {
  const out = new Set<string>()
  for (const m of text.matchAll(re)) {
    const val = (m[1] || m[0] || '').trim()
    if (val) out.add(val)
    if (out.size >= limit) break
  }
  return [...out]
}

export function extractFileExt(fileName: string, remotePath: string): string {
  const raw = (fileName || remotePath).split('?')[0].split('#')[0]
  const idx = raw.lastIndexOf('.')
  return idx >= 0 ? raw.slice(idx + 1).toLowerCase() : ''
}

function resolveCachedGeniusFilePath(remotePath: string): string | null {
  const clean = sanitizeGeniusImagePath(remotePath)
  if (!clean) return null
  const sha = createHash('sha256').update(clean).digest('hex').slice(0, 24)
  return path.join(process.cwd(), 'db', 'cache', 'genius-files', `${sha}.bin`)
}

export function decodeXmlEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
}

async function extractTextFromCachedFile(cachedPath: string, ext: string): Promise<string> {
  const st = await fs.stat(cachedPath)
  if (st.size <= 0 || st.size > MAX_EXTRACT_FILE_BYTES) return ''

  if (ext === 'txt' || ext === 'md' || ext === 'csv' || ext === 'tsv') {
    const raw = await fs.readFile(cachedPath, 'utf-8')
    return raw.trim().slice(0, 12_000)
  }

  if (ext === 'docx') {
    const buf = await fs.readFile(cachedPath)
    const res = await mammoth.extractRawText({ buffer: buf })
    return (res.value || '').replace(/\n{3,}/g, '\n\n').trim().slice(0, 12_000)
  }

  if (ext === 'pptx') {
    const buf = await fs.readFile(cachedPath)
    const zip = await JSZip.loadAsync(buf)
    const slideNames = Object.keys(zip.files)
      .filter(k => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
      .sort((a, b) => {
        const na = Number(a.match(/slide(\d+)\.xml/i)?.[1] ?? 0)
        const nb = Number(b.match(/slide(\d+)\.xml/i)?.[1] ?? 0)
        return na - nb
      })
    const pages: string[] = []
    for (const sname of slideNames.slice(0, 80)) {
      const xml = await zip.files[sname].async('string')
      const runs = [...xml.matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g)]
        .map(m => decodeXmlEntities(m[1]).trim())
        .filter(Boolean)
      if (runs.length > 0) {
        const slideNo = sname.match(/slide(\d+)\.xml/i)?.[1] ?? '?'
        pages.push(`[Slide ${slideNo}] ${runs.join(' ')}`)
      }
    }
    return pages.join('\n').trim().slice(0, 12_000)
  }

  if (ext === 'pdf') {
    try {
      const { stdout } = await execFileAsync('pdftotext', ['-enc', 'UTF-8', cachedPath, '-'], {
        timeout: 15_000,
        maxBuffer: 4 * 1024 * 1024,
      })
      return stdout.replace(/\n{3,}/g, '\n\n').trim().slice(0, 12_000)
    } catch {
      return ''
    }
  }

  return ''
}

export function extractGeniusPathFromFileRef(fileRef: string | null | undefined): { remotePath: string; name: string } | null {
  if (!fileRef) return null
  if (!fileRef.includes('/api/genius/file')) return null
  try {
    const u = new URL(fileRef, 'http://localhost')
    const p = u.searchParams.get('path')?.trim() || ''
    const n = u.searchParams.get('name')?.trim() || path.basename(p)
    if (!p) return null
    return { remotePath: p, name: n }
  } catch {
    return null
  }
}

/** 将单个项目的 Genius 制样/电镜结构化记录与已缓存 PDF/DOCX/PPTX 交付报告写入 KbChunk */
export async function indexProjectGeniusToKb(
  projectId: string,
  opts?: {
    includeCachedFiles?: boolean
    fetchRemoteReports?: boolean
  },
): Promise<GeniusKbIndexResult> {
  await ensureKbSchema()
  const project = await getProjectDetail(projectId)
  if (!project) throw new Error('项目不存在')

  let primaryTargetId: string | null = null
  if (project.targetIds[0]) {
    const exists = await db.kbTarget.findUnique({
      where: { id: project.targetIds[0].toUpperCase() },
      select: { id: true },
    })
    if (exists) primaryTargetId = exists.id
  }

  const includeCachedFiles = opts?.includeCachedFiles ?? true
  const fetchRemoteReports = opts?.fetchRemoteReports ?? false
  const creds = fetchRemoteReports ? await readGeniusCreds() : null

  let chunksUpserted = 0
  let structuredChunks = 0
  let reportChunks = 0
  let fileChunks = 0
  let filesScanned = 0
  let skippedMissingCache = 0

  const services = project.geniusMeta?.services ?? []
  const fileCandidates = new Map<string, { remotePath: string; fileName: string; context: string }>()

  // 1) 结构化 Genius 服务制样条件、分子筛（SEC）与冷冻电镜表征记录
  for (const svc of services) {
    const lines: string[] = [
      `项目：${project.code} · ${project.name}`,
      `Genius 服务：${svc.code} · ${svc.name}${svc.category ? `（${svc.category}）` : ''} · 状态：${svc.status}`,
      project.targetIds.length ? `关联靶点：${project.targetIds.join(', ')}` : '',
    ].filter(Boolean)

    if (svc.samples && svc.samples.length > 0) {
      lines.push('\n【样品与制样缓冲液】')
      for (const sm of svc.samples) {
        const parts = [
          sm.sampleName || sm.sampleCode,
          sm.sampleType ? `类型:${sm.sampleType}` : '',
          sm.molecularWeight ? `MW:${sm.molecularWeight}` : '',
          sm.concentration ? `浓度:${sm.concentration}` : '',
          sm.volume ? `体积:${sm.volume}` : '',
          sm.bufferComposition ? `缓冲液:${sm.bufferComposition}` : '',
          sm.preFreezeStorage ? `冻前保存:${sm.preFreezeStorage}` : '',
        ].filter(Boolean)
        if (parts.length) lines.push(`- ${parts.join(' | ')}`)
      }
    }

    if (svc.molecularSieveRecords && svc.molecularSieveRecords.length > 0) {
      lines.push('\n【分子筛 / SEC 纯化记录】')
      for (const rec of svc.molecularSieveRecords) {
        lines.push(`- ${JSON.stringify(rec).slice(0, 400)}`)
      }
    }

    if (svc.cryoReports && svc.cryoReports.length > 0) {
      lines.push('\n【冷冻电镜表征与制样记录】')
      for (const cr of svc.cryoReports) {
        lines.push(`- ${JSON.stringify(cr).slice(0, 500)}`)
      }
    }

    if (lines.length > 3) {
      const changed = await upsertSingleKbChunk({
        id: `genius:${project.id}:${svc.serviceId}:cryo_prep`,
        targetId: primaryTargetId,
        entityType: 'genius_deliverable',
        entityId: project.id,
        sourceType: 'genius_report',
        section: 'cryo_prep',
        citationAnchor: `[Genius:${svc.code}]`,
        title: `${project.code} · Genius 制样与电镜实测记录 (${svc.code})`,
        content: lines.join('\n').slice(0, 11_000),
        metadata: {
          projectId: project.id,
          projectCode: project.code,
          geniusServiceId: svc.serviceId,
          geniusCode: svc.code,
          targetIds: project.targetIds,
        },
      })
      if (changed) {
        chunksUpserted++
        structuredChunks++
      }
    }

    // 2) 远端结构化交付报告（fetchRemoteReports=true 时深度拉取解析参数与结论）
    for (const rep of (svc.reports ?? []).slice(0, 12)) {
      if (!rep.id) continue
      const repLines: string[] = [
        `项目：${project.code} · ${project.name}`,
        `Genius 交付报告：${rep.title}（版本 ${rep.version || 'v1.0'} · 状态 ${rep.status || '—'}）`,
        rep.deliveredAt ? `交付时间：${rep.deliveredAt}` : '',
        rep.summary ? `报告摘要：${rep.summary}` : '',
      ].filter(Boolean)

      if (creds) {
        const parsed = await fetchAndParseGeniusReport(creds, rep.id).catch(() => null)
        if (parsed) {
          const p = parsed.params
          const paramPairs = [
            p.host ? `表达宿主: ${p.host}` : '',
            p.detergent ? `去垢剂: ${p.detergent}` : '',
            p.buffer ? `缓冲液: ${p.buffer}` : '',
            p.gridType ? `载网: ${p.gridType}` : '',
            p.resolutionA ? `分辨率: ${p.resolutionA} Å` : '',
            p.yieldMgPerL ? `浓度/产率: ${p.yieldMgPerL}` : '',
            p.purityPct ? `纯度: ${p.purityPct}` : '',
          ].filter(Boolean)
          if (paramPairs.length) repLines.push(`实测关键参数：${paramPairs.join(' | ')}`)
          if (parsed.sampleNames.length) repLines.push(`涉及样品：${parsed.sampleNames.join(', ')}`)
          if (parsed.highlights.length) {
            repLines.push('\n【报告核心结论与制样要点】')
            for (const h of parsed.highlights) repLines.push(`- ${h}`)
          }
        }
      }

      if (repLines.length >= 3) {
        const changed = await upsertSingleKbChunk({
          id: `genius:${project.id}:report:${rep.id}`,
          targetId: primaryTargetId,
          entityType: 'genius_deliverable',
          entityId: project.id,
          sourceType: 'genius_report',
          section: 'delivery_report',
          citationAnchor: `[Genius报告:${svc.code}]`,
          title: `${project.code} · ${rep.title} (${svc.code})`,
          content: repLines.join('\n').slice(0, 11_000),
          metadata: {
            projectId: project.id,
            projectCode: project.code,
            geniusReportId: rep.id,
            geniusCode: svc.code,
            targetIds: project.targetIds,
          },
        })
        if (changed) {
          chunksUpserted++
          reportChunks++
        }
      }
    }

    // 收集节点交付附件路径
    for (const node of svc.nodes ?? []) {
      for (const nd of node.deliverables ?? []) {
        for (const att of nd.attachments ?? []) {
          if (att.filePath) {
            fileCandidates.set(att.filePath, {
              remotePath: att.filePath,
              fileName: att.fileName || path.basename(att.filePath),
              context: `${svc.code} · ${node.name} · ${nd.name}`,
            })
          }
        }
      }
    }
  }

  // 收集项目交付物表中的 /api/genius/file 引用
  for (const d of project.deliverables) {
    const parsed = extractGeniusPathFromFileRef(d.fileRef)
    if (parsed && !fileCandidates.has(parsed.remotePath)) {
      fileCandidates.set(parsed.remotePath, {
        remotePath: parsed.remotePath,
        fileName: parsed.name || d.title,
        context: d.title,
      })
    }
  }

  // 3) 解析本地已缓存的 PDF / DOCX / PPTX / TXT 附件文本并写入 KbChunk
  if (includeCachedFiles) {
    for (const item of fileCandidates.values()) {
      const ext = extractFileExt(item.fileName, item.remotePath)
      if (!INDEXABLE_EXTS.has(ext)) continue
      filesScanned++

      const cachedPath = resolveCachedGeniusFilePath(item.remotePath)
      if (!cachedPath) {
        skippedMissingCache++
        continue
      }
      try {
        await fs.access(cachedPath)
      } catch {
        skippedMissingCache++
        continue
      }

      const extracted = await extractTextFromCachedFile(cachedPath, ext).catch(() => '')
      if (!extracted || extracted.length < 20) continue

      const detergents = collectUniqueMatches(extracted, DETERGENT_RE)
      const hosts = collectUniqueMatches(extracted, HOST_RE)
      const grids = collectUniqueMatches(extracted, GRID_RE)
      const resolutions = collectUniqueMatches(extracted, RES_RE)
      const buffers = collectUniqueMatches(extracted, BUFFER_RE)

      const tagLines = [
        `项目：${project.code} · ${project.name}`,
        `来源交付文件：${item.fileName}（${item.context}）`,
        project.targetIds.length ? `关联靶点：${project.targetIds.join(', ')}` : '',
        hosts.length ? `识别宿主：${hosts.join(', ')}` : '',
        detergents.length ? `识别去垢剂：${detergents.join(', ')}` : '',
        buffers.length ? `识别缓冲液：${buffers.join(' | ')}` : '',
        grids.length ? `识别载网：${grids.join(', ')}` : '',
        resolutions.length ? `识别分辨率：${resolutions.join(', ')}` : '',
        '\n【文档提取正文】',
        extracted,
      ].filter(Boolean)

      const fileSha = createHash('sha256').update(item.remotePath).digest('hex').slice(0, 16)
      const changed = await upsertSingleKbChunk({
        id: `genius:${project.id}:file:${fileSha}`,
        targetId: primaryTargetId,
        entityType: 'genius_deliverable',
        entityId: project.id,
        sourceType: 'genius_report',
        section: `file_${ext}`,
        citationAnchor: `[Genius文档:${item.fileName}]`,
        title: `${project.code} · ${item.fileName}（Genius 交付文档）`,
        content: tagLines.join('\n').slice(0, 12_000),
        metadata: {
          projectId: project.id,
          projectCode: project.code,
          fileName: item.fileName,
          ext,
          targetIds: project.targetIds,
        },
      })
      if (changed) {
        chunksUpserted++
        fileChunks++
      }
    }
  }

  return {
    projectId: project.id,
    projectCode: project.code,
    chunksUpserted,
    structuredChunks,
    reportChunks,
    fileChunks,
    filesScanned,
    skippedMissingCache,
  }
}
