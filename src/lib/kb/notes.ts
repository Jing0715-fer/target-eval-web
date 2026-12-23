/**
 * 团队内部实验记录与文档（DOCX / XLSX / CSV / MD / TXT / PDF）导入引擎。
 *
 * 将实验成功经验、负结果教训、纯化缓冲液实测数据、内部报告或未公开文献
 * 沉淀到 KbProjectNote + KbChunk（sourceType="internal_note"）+ KbChunkFts，
 * 并归档原文至 Raw Data Lake，在问答时可与公共数据库隔离或融合检索。
 */
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import mammoth from 'mammoth'
import * as XLSX from 'xlsx'
import { db } from '@/lib/db'
import { ensureKbSchema } from './schema-init'
import { saveRawSnapshot } from './raw-lake'
import { computeEmbeddingsIfConfigured } from './ingest'
import { extractPdfTextPureJs } from './pdf-extract'

const execFileAsync = promisify(execFile)

export type InternalNoteCategory =
  | 'expression'
  | 'crystallization'
  | 'cryoem'
  | 'negative_result'
  | 'literature_note'
  | 'general'

export type InternalNoteOutcome = 'success' | 'failed' | 'in_progress' | 'info'

export interface CreateInternalNoteInput {
  targetId?: string | null
  title: string
  content: string
  category?: InternalNoteCategory
  outcome?: InternalNoteOutcome
  fileName?: string | null
  ownerKey?: string | null
}

export interface InternalNoteSummary {
  id: string
  jobId: string
  targetId: string
  title: string
  category: InternalNoteCategory
  outcome: InternalNoteOutcome
  fileName: string | null
  preview: string
  charCount: number
  isManual: boolean
  createdAt: string
  updatedAt: string
}

function sha32(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 32)
}

/** 从上传文件缓冲区提取纯文本（支持 .docx / .xlsx / .xls / .csv / .md / .txt / .pdf） */
export async function extractTextFromUploadedFile(
  fileName: string,
  buffer: Buffer,
): Promise<{ text: string; ext: string }> {
  const ext = path.extname(fileName).toLowerCase()
  if (ext === '.docx') {
    const res = await mammoth.extractRawText({ buffer })
    return { text: (res.value || '').trim(), ext }
  }
  if (ext === '.xlsx' || ext === '.xls' || ext === '.csv') {
    const wb = XLSX.read(buffer, { type: 'buffer' })
    const parts: string[] = []
    for (const sheetName of wb.SheetNames.slice(0, 12)) {
      const sheet = wb.Sheets[sheetName]
      if (!sheet) continue
      const csv = XLSX.utils.sheet_to_csv(sheet).trim()
      if (csv) parts.push(`### 工作表：${sheetName}\n${csv}`)
    }
    return { text: parts.join('\n\n').trim(), ext }
  }
  if (ext === '.md' || ext === '.txt' || ext === '.json' || ext === '.tsv') {
    return { text: buffer.toString('utf-8').trim(), ext }
  }
  if (ext === '.pdf') {
    // 优先尝试 pdftotext（若系统已安装 poppler-utils），不可用时自动无缝回退到纯 JS PDF 解析器
    const tmpPath = path.join(os.tmpdir(), `te_kb_${randomUUID()}.pdf`)
    try {
      await fs.writeFile(tmpPath, buffer)
      const { stdout } = await execFileAsync('pdftotext', ['-layout', tmpPath, '-'], {
        timeout: 25_000,
        maxBuffer: 10 * 1024 * 1024,
      })
      const cliText = (stdout || '').trim()
      if (cliText.length >= 10) return { text: cliText, ext }
    } catch {
      /* 环境无 pdftotext，自动走纯 JS 解析兜底 */
    } finally {
      await fs.rm(tmpPath, { force: true }).catch(() => undefined)
    }
    const pureText = extractPdfTextPureJs(buffer)
    if (pureText.length >= 10) {
      return { text: pureText, ext }
    }
    throw new Error('该 PDF 未检测到可提取文本层（可能是扫描图片版或加密 PDF），建议 OCR 后或转为 Word/Markdown 导入。')
  }
  throw new Error(`暂不支持的文件格式 ${ext || '(无后缀)'}，支持 .docx / .xlsx / .csv / .md / .txt / .pdf`)
}

function splitNoteContent(content: string, maxChars = 2000, maxChunks = 20): string[] {
  const clean = content.replace(/\r\n/g, '\n').trim()
  if (!clean) return []
  if (clean.length <= maxChars) return [clean]
  const paras = clean.split(/\n{2,}/)
  const out: string[] = []
  let buf = ''
  for (const para of paras) {
    if (out.length >= maxChunks) break
    if (buf && buf.length + para.length + 2 > maxChars) {
      out.push(buf.trim())
      buf = para
    } else {
      buf = buf ? `${buf}\n\n${para}` : para
    }
  }
  if (buf.trim() && out.length < maxChunks) {
    out.push(buf.trim().slice(0, maxChars + 400))
  }
  return out
}

const GENERAL_TARGET_ID = 'INTERNAL:GENERAL'

async function ensureTargetRow(targetId?: string | null): Promise<string> {
  const norm = targetId?.trim().toUpperCase() || GENERAL_TARGET_ID
  const exists = await db.kbTarget.findUnique({ where: { id: norm }, select: { id: true } })
  if (exists) return norm
  await db.kbTarget.create({
    data: {
      id: norm,
      uniprotId: /^[A-Z0-9]{6,10}$/.test(norm) ? norm : null,
      proteinName: norm === GENERAL_TARGET_ID ? '通用内部实验经验库' : norm,
    },
  })
  return norm
}

/** 创建一条内部实验记录或导入文档，并同步写入 KbProjectNote + KbChunk + FTS5 + Raw Lake */
export async function createInternalNote(input: CreateInternalNoteInput) {
  const { fts5 } = await ensureKbSchema()
  const title = input.title.trim().slice(0, 180)
  const content = input.content.trim()
  if (!title) throw new Error('请填写记录标题')
  if (content.length < 10) throw new Error('记录内容过短（至少 10 个字符）')

  const targetId = await ensureTargetRow(input.targetId)
  const category: InternalNoteCategory = input.category ?? 'general'
  const outcome: InternalNoteOutcome = input.outcome ?? 'info'
  const shortId = randomUUID().replace(/-/g, '').slice(0, 10)
  const jobId = `note:${shortId}`

  const metaObj = {
    isManual: true,
    category,
    outcome,
    fileName: input.fileName ?? null,
    sourceScope: 'internal_exp',
  }

  const note = await db.kbProjectNote.create({
    data: {
      jobId,
      targetId,
      ownerKey: input.ownerKey ?? null,
      goal: title,
      experimentalSummary: content.slice(0, 80_000),
      keyConcernsJson: JSON.stringify(metaObj),
    },
  })

  await saveRawSnapshot('internal_note', note.id, {
    noteId: note.id,
    targetId,
    title,
    category,
    outcome,
    fileName: input.fileName ?? null,
    content,
  })

  const parts = splitNoteContent(content)
  const categoryLabel: Record<InternalNoteCategory, string> = {
    expression: '表达纯化',
    crystallization: '结晶筛选',
    cryoem: '冷冻电镜制样',
    negative_result: '负结果/避坑教训',
    literature_note: '文献笔记',
    general: '通用实验记录',
  }
  const outcomeLabel: Record<InternalNoteOutcome, string> = {
    success: '成功',
    failed: '失败/负结果',
    in_progress: '进行中',
    info: '参考信息',
  }

  const drafts = parts.map((text, idx) => {
    const chunkTitle = parts.length > 1 ? `${title} (${idx + 1}/${parts.length})` : title
    const header = [
      `【内部实验记录】${title}`,
      `靶点：${targetId} · 分类：${categoryLabel[category]} · 状态：${outcomeLabel[outcome]}${input.fileName ? ` · 来源文件：${input.fileName}` : ''}`,
    ].join('\n')
    return {
      id: `${targetId}:internal_note:${note.id}:p${idx}`,
      targetId,
      entityType: 'project_note',
      entityId: note.id,
      sourceType: 'internal_note',
      section: category,
      citationAnchor: `[内部记录:${shortId.slice(0, 6)}]`,
      title: chunkTitle,
      content: `${header}\n${text}`,
      metadata: { ...metaObj, noteId: note.id, targetId },
    }
  })

  const embedRes = drafts.length > 0
    ? await computeEmbeddingsIfConfigured(drafts.map(d => `${d.title}\n${d.content}`))
    : null

  for (let i = 0; i < drafts.length; i++) {
    const d = drafts[i]
    const vec = embedRes?.vectors[i]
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
        contentSha: sha32(`${d.title}\n${d.content}`),
      },
      update: {
        title: d.title,
        content: d.content,
        metadataJson: JSON.stringify(d.metadata),
        contentSha: sha32(`${d.title}\n${d.content}`),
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
  }

  return {
    id: note.id,
    targetId,
    title,
    category,
    outcome,
    chunksCreated: drafts.length,
    citationAnchor: `[内部记录:${shortId.slice(0, 6)}]`,
  }
}

/** 列出知识库中的内部实验记录（支持按 targetId 过滤） */
export async function listInternalNotes(opts: { targetId?: string; limit?: number } = {}): Promise<InternalNoteSummary[]> {
  await ensureKbSchema()
  const tid = opts.targetId?.trim().toUpperCase() || undefined
  const rows = await db.kbProjectNote.findMany({
    where: tid ? { targetId: tid } : undefined,
    orderBy: { updatedAt: 'desc' },
    take: Math.min(100, Math.max(1, opts.limit ?? 50)),
  })

  return rows.map(r => {
    let meta: { isManual?: boolean; category?: InternalNoteCategory; outcome?: InternalNoteOutcome; fileName?: string | null } = {}
    if (r.keyConcernsJson) {
      try {
        const parsed = JSON.parse(r.keyConcernsJson)
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) meta = parsed
      } catch { /* ignore */ }
    }
    const isManual = Boolean(meta.isManual || r.jobId.startsWith('note:'))
    const text = r.experimentalSummary || r.reportMarkdown || ''
    return {
      id: r.id,
      jobId: r.jobId,
      targetId: r.targetId,
      title: r.goal || (isManual ? '未命名内部记录' : `评估作业 ${r.jobId.slice(0, 8)}`),
      category: meta.category ?? 'general',
      outcome: meta.outcome ?? 'info',
      fileName: meta.fileName ?? null,
      preview: text.slice(0, 240),
      charCount: text.length,
      isManual,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    }
  })
}

/** 删除一条内部实验记录及其对应的检索切块与 FTS5 索引 */
export async function deleteInternalNote(id: string): Promise<boolean> {
  const { fts5 } = await ensureKbSchema()
  const note = await db.kbProjectNote.findUnique({ where: { id }, select: { id: true } })
  if (!note) return false
  const chunks = await db.kbChunk.findMany({
    where: { entityType: 'project_note', entityId: id },
    select: { id: true },
  })
  if (fts5) {
    for (const c of chunks) {
      await db.$executeRawUnsafe(`DELETE FROM "KbChunkFts" WHERE "chunkId" = ?`, c.id).catch(() => undefined)
    }
  }
  await db.kbChunk.deleteMany({ where: { entityType: 'project_note', entityId: id } })
  await db.kbProjectNote.delete({ where: { id } })
  return true
}
