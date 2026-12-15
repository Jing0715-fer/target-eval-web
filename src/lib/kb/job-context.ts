/**
 * 单评估任务 / 合并报告级知识库上下文解析器（Phase 4B）。
 *
 * 作用：
 * 1. 当用户在历史列表或报告页点击「问知识库」时，精确提取该次评估任务（EvaluationJob）或
 *    合并报告（BatchReport）自身产生的数据边界：目标靶点、命中的 PDB 列表、命中的文献 PMID、
 *    输入参数（截短区间/配体/目标）、评估表笔记与评估报告正文。
 * 2. 若该已完成作业尚未写入 KB（例如历史遗留任务），按需自动补录一次 `ingestJobToKb(jobId)`，
 *    保证立即可查。
 * 3. 提供按问题相关性抽取报告章节的工具，让问答精准围绕该次评估任务而不被其他任务串扰。
 */
import { db } from '@/lib/db'
import { ensureKbSchema } from './schema-init'
import { ingestJobToKb } from './ingest'

function safeJson<T>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback
  try { return JSON.parse(s) as T } catch { return fallback }
}

export interface JobKbContext {
  kind: 'job'
  jobId: string
  shortId: string
  label: string
  uniprotId: string | null
  targetId: string | null
  mode: string
  status: string
  goal: string | null
  createdAt: string
  pdbIds: string[]
  pmids: string[]
  optionsSummary: string
  scoresSummary: string
  projectNoteText: string
  reportMarkdown: string
}

export interface BatchReportKbContext {
  kind: 'batch'
  batchReportId: string
  shortId: string
  title: string
  status: string
  createdAt: string
  memberJobIds: string[]
  memberTargetIds: string[]
  allPdbIds: string[]
  allPmids: string[]
  memberSummaries: Array<{
    jobId: string
    label: string
    targetId: string | null
    scoresSummary: string
  }>
  relationSummary: string
  sharedStructuresSummary: string
  reportMarkdown: string
}

/** 从评估报告 Markdown 中按用户问题关键词抽取最相关的章节（保留开篇摘要 + 高相关章节） */
export function extractRelevantMarkdownSections(md: string, query: string, maxChars = 6500): string {
  const trimmed = md.trim()
  if (!trimmed) return ''
  if (trimmed.length <= maxChars) return trimmed

  const rawSections = trimmed.split(/(?=^#{1,3}\s+)/m).map(s => s.trim()).filter(Boolean)
  if (rawSections.length <= 1) return trimmed.slice(0, maxChars)

  const tokens = query
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_-]+/gu, ' ')
    .split(/\s+/)
    .filter(t => t.length >= 2)
    .slice(0, 16)

  const scored = rawSections.map((sec, idx) => {
    const lower = sec.toLowerCase()
    let score = idx === 0 ? 3 : 0 // 开篇总览默认加权
    for (const tok of tokens) {
      if (lower.includes(tok)) {
        score += 2
        // 标题命中额外加权
        const firstLine = lower.split('\n', 1)[0] ?? ''
        if (firstLine.includes(tok)) score += 3
      }
    }
    return { idx, sec, score }
  })

  scored.sort((a, b) => b.score - a.score || a.idx - b.idx)

  const picked: Array<{ idx: number; sec: string }> = []
  let total = 0
  for (const item of scored) {
    if (total + item.sec.length > maxChars && picked.length > 0) {
      const remain = maxChars - total
      if (remain > 400) {
        picked.push({ idx: item.idx, sec: `${item.sec.slice(0, remain)}…` })
        total += remain
      }
      break
    }
    picked.push({ idx: item.idx, sec: item.sec })
    total += item.sec.length
    if (total >= maxChars) break
  }

  picked.sort((a, b) => a.idx - b.idx)
  return picked.map(p => p.sec).join('\n\n')
}

/** 解析单个评估任务的完整知识库上下文 */
export async function resolveJobKbContext(jobId: string): Promise<JobKbContext | null> {
  await ensureKbSchema()
  const id = jobId.trim()
  if (!id) return null

  const job = await db.evaluationJob.findUnique({ where: { id } })
  if (!job) return null

  // 若该作业已完成但尚未入库 KB，按需补录一次（静默容错）
  let note = await db.kbProjectNote.findUnique({ where: { jobId: job.id } })
  if (!note && job.status === 'done') {
    try {
      await ingestJobToKb(job.id)
      note = await db.kbProjectNote.findUnique({ where: { jobId: job.id } })
    } catch { /* 入库失败不阻塞单任务问答 */ }
  }

  const summary = safeJson<Record<string, unknown>>(job.summary, {})
  const options = safeJson<Record<string, unknown>>(job.options, {})
  const pdbs = safeJson<Array<Record<string, unknown>>>(job.pdbs, [])
  const blastHits = safeJson<Array<Record<string, unknown>>>(job.blastHits, [])
  const literature = safeJson<Array<Record<string, unknown>>>(job.literature, [])

  const uniprotObj = (summary.uniprot && typeof summary.uniprot === 'object' ? summary.uniprot : {}) as Record<string, unknown>
  const uniprotId = (typeof uniprotObj.uniprotId === 'string' && uniprotObj.uniprotId.trim())
    || (job.uniprotId?.trim() || null)
  const proteinName = (typeof uniprotObj.proteinName === 'string' && uniprotObj.proteinName.trim())
    || (job.title?.trim())
    || uniprotId
    || `任务 ${job.id.slice(0, 8)}`
  const targetId = note?.targetId || (uniprotId ? uniprotId.toUpperCase() : null)

  // 提取本任务精确命中的 PDB IDs（直接结构 + BLAST 同源命中）
  const pdbSet = new Set<string>()
  for (const p of pdbs) {
    const pid = String(p.pdbId ?? p.id ?? '').trim().toUpperCase()
    if (/^[0-9A-Z]{4}$/.test(pid)) pdbSet.add(pid)
  }
  for (const h of blastHits) {
    const pid = String(h.pdbId ?? '').trim().toUpperCase()
    if (/^[0-9A-Z]{4}$/.test(pid)) pdbSet.add(pid)
  }

  // 提取本任务精确命中的文献 PMIDs
  const pmidSet = new Set<string>()
  for (const l of literature) {
    const pmid = String(l.pmid ?? '').trim()
    if (/^\d+$/.test(pmid)) pmidSet.add(pmid)
  }

  // 组装用户输入参数摘要
  const optLines: string[] = [`评估模式: ${job.mode}`]
  if (job.goal) optLines.push(`评估目标: ${job.goal}`)
  if (options.seqFrom || options.seqTo) {
    optLines.push(`关注残基区间: ${options.seqFrom ?? 1}–${options.seqTo ?? '末端'}`)
  }
  if (typeof options.sequence === 'string' && options.sequence.trim()) {
    optLines.push(`输入自定义序列长度: ${options.sequence.replace(/\s+/g, '').length} aa`)
  }
  if (Array.isArray(options.ligands) && options.ligands.length > 0) {
    optLines.push(`输入配体: ${options.ligands.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join(', ').slice(0, 260)}`)
  } else if (typeof options.ligand === 'string' && options.ligand.trim()) {
    optLines.push(`输入配体: ${options.ligand.trim()}`)
  }
  if (typeof options.notes === 'string' && options.notes.trim()) {
    optLines.push(`用户备注: ${options.notes.trim().slice(0, 400)}`)
  }

  // 组装本任务评分与关键计数摘要
  const scoreParts: string[] = []
  const scores = (summary.scores && typeof summary.scores === 'object' ? summary.scores : {}) as Record<string, unknown>
  if (scores.overall != null) scoreParts.push(`综合评分: ${JSON.stringify(scores.overall)}`)
  if (scores.xray != null) scoreParts.push(`X-ray: ${JSON.stringify(scores.xray)}`)
  if (scores.cryoem != null) scoreParts.push(`Cryo-EM: ${JSON.stringify(scores.cryoem)}`)
  if (scores.nmr != null) scoreParts.push(`NMR: ${JSON.stringify(scores.nmr)}`)
  if (summary.coverage != null) scoreParts.push(`结构覆盖率: ${summary.coverage}`)
  scoreParts.push(`本任务命中直接 PDB: ${pdbs.length} 个，BLAST 同源命中: ${blastHits.length} 个（去重 PDB 共 ${pdbSet.size} 个），关联文献: ${pmidSet.size} 篇`)
  if (pdbSet.size > 0) {
    scoreParts.push(`本任务 PDB 清单: ${[...pdbSet].slice(0, 40).join(', ')}`)
  }

  // 组装评估表笔记要点
  const noteParts: string[] = []
  if (note) {
    if (note.goal) noteParts.push(`项目目标: ${note.goal}`)
    const sqs = safeJson<string[]>(note.scientificQuestionsJson, [])
    if (sqs.length) noteParts.push(`科学问题: ${sqs.join('；')}`)
    if (note.experimentalSummary) noteParts.push(`已有实验进展: ${note.experimentalSummary}`)
    if (note.sequenceNotes) noteParts.push(`序列与构建备注: ${note.sequenceNotes}`)
    const concerns = safeJson<string[]>(note.keyConcernsJson, [])
    if (concerns.length) noteParts.push(`重点关注点: ${concerns.join('；')}`)
  }

  return {
    kind: 'job',
    jobId: job.id,
    shortId: job.id.slice(0, 8),
    label: uniprotId ? `${uniprotId} · ${proteinName}` : proteinName,
    uniprotId,
    targetId,
    mode: job.mode,
    status: job.status,
    goal: job.goal ?? null,
    createdAt: job.createdAt.toISOString(),
    pdbIds: [...pdbSet],
    pmids: [...pmidSet],
    optionsSummary: optLines.join('\n'),
    scoresSummary: scoreParts.join('\n'),
    projectNoteText: noteParts.join('\n'),
    reportMarkdown: job.reportMarkdown || note?.reportMarkdown || '',
  }
}

/** 解析合并评估报告的完整知识库上下文 */
export async function resolveBatchReportKbContext(batchReportId: string): Promise<BatchReportKbContext | null> {
  await ensureKbSchema()
  const id = batchReportId.trim()
  if (!id) return null

  const batch = await db.batchReport.findUnique({ where: { id } })
  if (!batch) return null

  const jobIds = safeJson<string[]>(batch.jobIds, []).filter(Boolean).slice(0, 12)
  const memberJobs = (await Promise.all(jobIds.map(jid => resolveJobKbContext(jid).catch(() => null))))
    .filter((x): x is JobKbContext => x !== null)

  const targetSet = new Set<string>()
  const pdbSet = new Set<string>()
  const pmidSet = new Set<string>()
  for (const m of memberJobs) {
    if (m.targetId) targetSet.add(m.targetId)
    for (const p of m.pdbIds) pdbSet.add(p)
    for (const pm of m.pmids) pmidSet.add(pm)
  }

  const relation = safeJson<Record<string, unknown>>(batch.relation, {})
  const shared = safeJson<Array<Record<string, unknown>>>(batch.sharedStructures, [])
  for (const s of shared) {
    const pid = String(s.pdbId ?? '').trim().toUpperCase()
    if (/^[0-9A-Z]{4}$/.test(pid)) pdbSet.add(pid)
  }

  return {
    kind: 'batch',
    batchReportId: batch.id,
    shortId: batch.id.slice(0, 8),
    title: batch.title || `合并报告 ${batch.id.slice(0, 8)}`,
    status: batch.status,
    createdAt: batch.createdAt.toISOString(),
    memberJobIds: memberJobs.map(m => m.jobId),
    memberTargetIds: [...targetSet],
    allPdbIds: [...pdbSet],
    allPmids: [...pmidSet],
    memberSummaries: memberJobs.map(m => ({
      jobId: m.jobId,
      label: m.label,
      targetId: m.targetId,
      scoresSummary: m.scoresSummary.split('\n').slice(0, 5).join(' | '),
    })),
    relationSummary: Object.keys(relation).length ? JSON.stringify(relation).slice(0, 1500) : '',
    sharedStructuresSummary: shared.length
      ? `共有结构 (${shared.length} 个): ${shared.slice(0, 20).map(s => `${s.pdbId ?? ''}${s.resolution ? `(${s.resolution}Å)` : ''}`).join(', ')}`
      : '无直接共有 PDB 结构',
    reportMarkdown: batch.markdown || '',
  }
}
