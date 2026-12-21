/**
 * P2-B：报告生成阶段事实核查 Agent（两层闭环：0ms 确定性核查 + 按需定向修订）。
 *
 * 设计原则：
 * 1. Layer 1（确定性事实核查，`auditReportFactsDeterministic`）：0 ms 纯代码扫描，
 *    核对章节中引用的 PDB ID、PMID 是否存在于 `ReportContext` 白名单，并检测无宿主数据时是否出现表达宿主臆测。
 * 2. Layer 2（按需定向修订，`verifyAndRepairReportParts`）：仅当 Layer 1 检出确定性事实漂移
 *    且预算充裕时，才对出错章节发起单次结构化定向修订（零误伤、正常章节 0 额外延迟）。
 */
import { z } from 'zod'
import type { ReportContext, ReportPart } from '@/lib/eval/report'
import { generateStructured } from './runtime'
import type { AgentLlmFn } from './types'

export interface ReportFactIssue {
  chapterKey: string
  chapterLabel: string
  kind: 'hallucinated_pdb' | 'hallucinated_pmid' | 'ungrounded_host'
  detail: string
  evidence?: string
}

export interface ReportAuditSummary {
  checkedChapters: number
  issuesFound: ReportFactIssue[]
  repairedChapters: string[]
  remainingIssues: ReportFactIssue[]
  durationMs: number
}

const RepairedChapterSchema = z.object({
  markdown: z.string().min(20),
  fixesApplied: z.array(z.string()).default([]),
})

/** 常见四字符非 PDB 英文缩写/化学式黑名单，避免正则误报 */
const NON_PDB_TOKENS = new Set([
  '2019', '2020', '2021', '2022', '2023', '2024', '2025', '2026', '2027',
  '3DMO', '5HT1', '5HT2', '1000', '2000', '3000', '4000', '5000',
  '1ST1', '2ND1', '3RD1', '4TH1', '10AA', '20AA', '50AA', '100K', '200K',
])

/** 从 ReportContext 构建权威事实白名单（PDB ID + PMID + 是否存在宿主元数据） */
export function buildReportFactAllowlist(ctx: ReportContext): {
  pdbIds: Set<string>
  pmids: Set<string>
  hasHostMetadata: boolean
} {
  const pdbIds = new Set<string>()
  const pmids = new Set<string>()
  let hasHostMetadata = false

  const addPdb = (raw?: string | null) => {
    if (!raw) return
    const clean = raw.trim().toUpperCase().split(/[:_]/)[0]
    if (/^[1-9][A-Z0-9]{3}$/.test(clean)) pdbIds.add(clean)
  }
  const addPmid = (raw?: string | number | null) => {
    if (raw == null) return
    const clean = String(raw).trim().replace(/^PMID[:\s]*/i, '')
    if (/^\d{5,9}$/.test(clean)) pmids.add(clean)
  }

  for (const p of ctx.directPdbs) {
    addPdb(p.pdbId)
    addPmid(p.pubmedId)
    if (p.hostOrganisms && p.hostOrganisms.length > 0) hasHostMetadata = true
  }
  for (const p of ctx.rangeOutsidePdbs ?? []) {
    addPdb(p.pdbId)
    addPmid(p.pubmedId)
    if (p.hostOrganisms && p.hostOrganisms.length > 0) hasHostMetadata = true
  }
  for (const b of ctx.blastHits) {
    addPdb(b.pdbId)
    addPmid(b.pubmedId)
  }
  for (const b of ctx.rangeOutsideBlastHits ?? []) {
    addPdb(b.pdbId)
    addPmid(b.pubmedId)
  }
  for (const l of ctx.literature) {
    addPmid(l.pmid)
  }
  if (ctx.coverage?.mappings) {
    for (const m of ctx.coverage.mappings) addPdb(m.pdbId)
  }
  if (ctx.interaction) {
    for (const c of ctx.interaction.complexes ?? []) {
      for (const sp of c.sharedPdbs ?? []) {
        addPdb(sp.pdbId)
        addPmid(sp.pubmedId)
      }
    }
    for (const bp of ctx.interaction.binaryPartners ?? []) {
      for (const ep of bp.evidencePdbs ?? []) {
        addPdb(ep.pdbId)
        addPmid(ep.pubmedId)
      }
      for (const rp of bp.representativePdbs ?? []) {
        addPdb(rp.pdbId)
        addPmid(rp.pubmedId)
      }
    }
  }
  // 内部经验校准文本中也可能包含已核实的参考 PDB / PMID
  if (ctx.experienceCalibration) {
    for (const m of ctx.experienceCalibration.matchAll(/\b([1-9][A-Z0-9]{3})\b/g)) {
      addPdb(m[1])
    }
    for (const m of ctx.experienceCalibration.matchAll(/PMID[:：\s]*(\d{5,9})/gi)) {
      addPmid(m[1])
    }
  }

  return { pdbIds, pmids, hasHostMetadata }
}

/**
 * Layer 1：确定性报告章节事实核查（0 ms）。
 * 精准捕捉：
 * - 显式 PDB 引用（如 `PDB 9ZZZ`、`PDB: 9ZZZ`、`| 9ZZZ |`）不在上下文白名单中
 * - 显式 PMID 引用（如 `PMID: 99999999`）不在上下文白名单中
 * - 在所有 PDB 均无宿主信息且无内部校准文本时，断言“所有/全部先例均为哺乳动物/大肠杆菌/昆虫表达体系”
 */
export function auditChapterFactsDeterministic(
  part: Pick<ReportPart, 'key' | 'label' | 'markdown'>,
  ctx: ReportContext,
): ReportFactIssue[] {
  const md = part.markdown || ''
  if (!md.trim()) return []
  const allow = buildReportFactAllowlist(ctx)
  const issues: ReportFactIssue[] = []
  const seen = new Set<string>()

  // 1. 检查显式 PDB 引用（降低普通四字符缩写误报：要求紧邻 PDB 关键词、括号编号或 Markdown 表格首列）
  const pdbContexts = [
    /(?:PDB(?:\s*ID)?[:：\s#]*|结构\s*|先例\s*|模板\s*)([1-9][A-Z0-9]{3})\b/g,
    /\|\s*([1-9][A-Z0-9]{3})\s*\|/g,
  ]
  for (const re of pdbContexts) {
    for (const m of md.matchAll(re)) {
      const id = m[1].toUpperCase()
      // 必须包含至少一个字母，排除纯数字年份（如 2024）
      if (!/[A-Z]/.test(id) || NON_PDB_TOKENS.has(id)) continue
      if (!allow.pdbIds.has(id) && !seen.has(`pdb:${id}`)) {
        seen.add(`pdb:${id}`)
        issues.push({
          chapterKey: part.key,
          chapterLabel: part.label,
          kind: 'hallucinated_pdb',
          detail: `章节引用了未出现在本次数据上下文中的 PDB ID：${id}`,
          evidence: id,
        })
      }
    }
  }

  // 2. 检查显式 PMID 引用
  for (const m of md.matchAll(/PMID[:：\s#]*(\d{5,9})\b/gi)) {
    const pmid = m[1]
    if (!allow.pmids.has(pmid) && !seen.has(`pmid:${pmid}`)) {
      seen.add(`pmid:${pmid}`)
      issues.push({
        chapterKey: part.key,
        chapterLabel: part.label,
        kind: 'hallucinated_pmid',
        detail: `章节引用了未出现在本次文献列表中的 PMID：${pmid}`,
        evidence: pmid,
      })
    }
  }

  // 3. 当数据上下文完全没有宿主信息且无外部纯化方案/内部校准文本时，拦截绝对化宿主断言
  const hasProtocolOrCalibration = Boolean(ctx.literatureProtocolsText || ctx.experienceCalibration)
  if (!allow.hasHostMetadata && !hasProtocolOrCalibration) {
    const hostClaim = md.match(/(?:所有|全部|均为|大多(?:数)?采用)(?:哺乳动物|HEK293|CHO|昆虫|Sf9|大肠杆菌|E\.?\s*coli)(?:表达体系|细胞表达|宿主)/)
    if (hostClaim) {
      issues.push({
        chapterKey: part.key,
        chapterLabel: part.label,
        kind: 'ungrounded_host',
        detail: `数据上下文未收录实验宿主信息，但章节断言了“${hostClaim[0]}”`,
        evidence: hostClaim[0],
      })
    }
  }

  return issues
}

export interface VerifyReportOptions {
  signal?: AbortSignal
  deadline?: number
  llmFn?: AgentLlmFn
  /** 最多自动修复的出错章节数（默认 2，控制时延） */
  maxRepairs?: number
  /** 是否允许调用 LLM 做定向修订（默认 true；false 时仅执行 0ms 核查） */
  enableRepair?: boolean
}

/**
 * Layer 1 + Layer 2：核查已生成的报告章节，并仅对检出事实漂移的章节发起按需定向修订。
 */
export async function verifyAndRepairReportParts(
  parts: ReportPart[],
  ctx: ReportContext,
  opts: VerifyReportOptions = {},
): Promise<{ parts: ReportPart[]; audit: ReportAuditSummary }> {
  const t0 = Date.now()
  const allIssues: ReportFactIssue[] = []
  const byChapter = new Map<string, ReportFactIssue[]>()

  for (const p of parts) {
    if (!p.llmOk || !p.markdown.trim()) continue
    const found = auditChapterFactsDeterministic(p, ctx)
    if (found.length > 0) {
      allIssues.push(...found)
      byChapter.set(p.key, found)
    }
  }

  if (allIssues.length === 0 || opts.enableRepair === false || opts.signal?.aborted) {
    return {
      parts,
      audit: {
        checkedChapters: parts.filter(p => p.llmOk).length,
        issuesFound: allIssues,
        repairedChapters: [],
        remainingIssues: allIssues,
        durationMs: Date.now() - t0,
      },
    }
  }

  const allow = buildReportFactAllowlist(ctx)
  const allowedPdbsText = [...allow.pdbIds].slice(0, 30).join(', ') || '无'
  const allowedPmidsText = [...allow.pmids].slice(0, 20).join(', ') || '无'
  const maxRepairs = opts.maxRepairs ?? 2
  const updatedParts = [...parts]
  const repairedChapters: string[] = []
  const remainingIssues: ReportFactIssue[] = []

  let repairCount = 0
  for (let i = 0; i < updatedParts.length; i++) {
    const p = updatedParts[i]
    const chIssues = byChapter.get(p.key)
    if (!chIssues || chIssues.length === 0) continue

    const budgetLeft = opts.deadline != null && opts.deadline > 0 ? opts.deadline - Date.now() : 60_000
    if (repairCount >= maxRepairs || budgetLeft < 10_000 || opts.signal?.aborted) {
      remainingIssues.push(...chIssues)
      continue
    }

    repairCount += 1
    const res = await generateStructured({
      schema: RepairedChapterSchema,
      system:
        '你是结构生物学评估报告的事实核查编辑。请严格按检出的事实漂移清单定向修正给定 Markdown 章节：删除或替换为白名单内真实存在的 PDB ID / PMID，删除无证据支持的宿主断言并改为“本次数据未收录宿主信息”。保留原有标题层级、专业风格和正确内容，不要缩水重写。只输出 JSON：{"markdown":"修正后完整章节","fixesApplied":["修正说明"]}',
      user: [
        `【章节】${p.label}（${p.key}）`,
        `【允许引用的 PDB ID 白名单】${allowedPdbsText}`,
        `【允许引用的 PMID 白名单】${allowedPmidsText}`,
        `【检出的事实漂移问题】\n${chIssues.map((iss, idx) => `${idx + 1}. ${iss.detail}`).join('\n')}`,
        `【原始章节 Markdown】\n${p.markdown}`,
      ].join('\n\n'),
      llmFn: opts.llmFn,
      signal: opts.signal,
      temperature: 0.1,
      maxTokens: 3072,
      maxRepairs: 0,
    })

    if (res.ok && res.data?.markdown.trim()) {
      const candidate: ReportPart = { ...p, markdown: res.data.markdown.trim() }
      const postIssues = auditChapterFactsDeterministic(candidate, ctx)
      if (postIssues.length < chIssues.length) {
        updatedParts[i] = candidate
        repairedChapters.push(p.key)
        remainingIssues.push(...postIssues)
        continue
      }
    }
    remainingIssues.push(...chIssues)
  }

  return {
    parts: updatedParts,
    audit: {
      checkedChapters: parts.filter(p => p.llmOk).length,
      issuesFound: allIssues,
      repairedChapters,
      remainingIssues,
      durationMs: Date.now() - t0,
    },
  }
}
