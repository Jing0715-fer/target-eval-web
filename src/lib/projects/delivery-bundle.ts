/**
 * Phase 10B：项目一键交付包引擎（ZIP Bundle）与交付前就绪度预检
 * - 零新依赖复用 jszip，生成标准编号目录结构 + SHA-256 MANIFEST.json
 * - 内置对外脱敏防线：剥离本机路径、隐藏废弃构建体与草稿备注
 * - 附件打包内置单文件（20MB）与总包（80MB）大小保护，超大文件自动跳过并在清单注明
 */
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import JSZip from 'jszip'
import { CONSTRUCT_STATUS_MAP, STAGE_MAP } from './constants'
import { formatClientWeeklyReport, renderClientWeeklyHtml } from './weekly-report'
import type { ProjectDetail } from './service'
import { detectGeniusRiskAlerts, mergeGeniusRiskAlerts } from '../genius/risk-alerts'

export const DEFAULT_MAX_SINGLE_FILE_BYTES = 20 * 1024 * 1024 // 20 MB
export const DEFAULT_MAX_TOTAL_ATTACHMENT_BYTES = 80 * 1024 * 1024 // 80 MB

export interface DeliveryReadinessCheck {
  id: string
  label: string
  status: 'pass' | 'warn' | 'fail'
  detail: string
}

export interface DeliveryReadinessReport {
  score: number
  level: 'ready' | 'attention' | 'blocked'
  unackedRiskCount: number
  summary: string
  checks: DeliveryReadinessCheck[]
}

export interface DeliveryAttachmentCandidate {
  storedName: string
  displayName: string
  sizeBytes: number
  ext: string
  tooLarge: boolean
}

export interface DeliveryBundleOptions {
  rangeDays?: number
  sanitizeForClient?: boolean
  includeHtmlReport?: boolean
  includeMarkdownReport?: boolean
  includeDocxReport?: boolean
  includeConstructCsv?: boolean
  includeMilestoneCsv?: boolean
  includeDeliverableCsv?: boolean
  /** 勾选打包的 storedName 列表（位于 db/projects/{id}/files/） */
  attachmentNames?: string[]
  /** 可选自定义内存附件（主要用于单测或扩展来源） */
  customAttachments?: Array<{ name: string; buffer: Buffer }>
  /** 可选预生成的 Word 文档 buffer */
  docxBuffer?: Buffer | null
  maxSingleFileBytes?: number
  maxTotalAttachmentBytes?: number
}

export interface DeliveryManifestEntry {
  path: string
  bytes: number
  sha256: string
  category: 'readme' | 'report' | 'data' | 'attachment'
}

export interface DeliverySkippedAttachment {
  name: string
  reason: string
  sizeBytes?: number
}

export interface DeliveryBundleManifest {
  schemaVersion: '1.0'
  generatedAt: string
  projectCode: string
  projectName: string
  stage: string
  sanitizedForClient: boolean
  readinessScore: number
  readinessLevel: DeliveryReadinessReport['level']
  fileCount: number
  totalBytes: number
  files: DeliveryManifestEntry[]
  skippedAttachments: DeliverySkippedAttachment[]
}

export interface DeliveryBundleResult {
  filename: string
  buffer: Buffer
  manifest: DeliveryBundleManifest
  includedCount: number
  skippedAttachments: DeliverySkippedAttachment[]
}

const MSTATUS_CLIENT: Record<string, string> = {
  planned: '计划中',
  in_progress: '进行中',
  succeeded: '已完成',
  failed: '优化调整中',
  blocked: '协同推进中',
}

const MSTATUS_INTERNAL: Record<string, string> = {
  planned: '计划中',
  in_progress: '进行中',
  succeeded: '成功',
  failed: '失败/踩坑',
  blocked: '受阻',
}

const DSTATUS_LABEL: Record<string, string> = {
  draft: '整理中',
  ready: '已就绪',
  delivered: '已交付',
  accepted: '已验收',
}

const DKIND_LABEL: Record<string, string> = {
  eval_report: '靶点可行性评估报告',
  construct_plan: '构建体设计方案',
  protein_qc: '蛋白表达纯化 QC 报告',
  raw_em_data: '冷冻电镜原始数据',
  model_pdb_mrc: '电子密度图与原子模型',
  final_report: '项目结题报告',
  other: '阶段进展报告',
}

function safeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '')
}

function safeFileSegment(raw: string): string {
  return raw.replace(/[\\/:*?"<>|\r\n]+/g, '_').trim().slice(0, 80) || 'project'
}

function sanitizeText(raw: string | null | undefined, sanitize: boolean): string {
  if (!raw) return ''
  const trimmed = raw.trim()
  if (!sanitize) return trimmed
  return trimmed
    .replace(/local-dir:\/\/[^\s)）]+/gi, '项目归档目录')
    .replace(/[A-Za-z]:\\[^\s)）]+/g, '内部实验归档')
    .replace(/\/Users\/[^\s)）]+/g, '内部实验归档')
}

function csvCell(val: unknown): string {
  const s = val == null ? '' : String(val)
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`
  }
  return s
}

function toUtf8BomCsv(headers: string[], rows: Array<Array<unknown>>): Buffer {
  const lines = [
    headers.map(csvCell).join(','),
    ...rows.map(row => row.map(csvCell).join(',')),
  ]
  return Buffer.from('\uFEFF' + lines.join('\r\n') + '\r\n', 'utf8')
}

function sha256Hex(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex')
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

/** 评估项目交付前就绪度（含 LIMS 未读风险检查与基础材料完整度） */
export function evaluateDeliveryReadiness(detail: ProjectDetail): DeliveryReadinessReport {
  const checks: DeliveryReadinessCheck[] = []

  // 1. 基础档案完整度
  const hasCodeAndName = Boolean((detail.geniusCode || detail.code)?.trim() && detail.name?.trim())
  const hasClient = Boolean(detail.clientOrg?.trim())
  checks.push({
    id: 'basic_meta',
    label: '项目基础档案',
    status: hasCodeAndName && hasClient ? 'pass' : hasCodeAndName ? 'warn' : 'fail',
    detail:
      hasCodeAndName && hasClient
        ? `${detail.geniusCode || detail.code} · ${detail.clientOrg}`
        : hasCodeAndName
          ? '已具备编号与名称，建议补充客户单位'
          : '缺少项目编号或项目名称',
  })

  // 2. 构建体设计清单
  const activeConstructs = detail.constructs.filter(c => c.status !== 'dropped')
  checks.push({
    id: 'constructs',
    label: '构建体设计清单',
    status: activeConstructs.length > 0 ? 'pass' : 'warn',
    detail:
      activeConstructs.length > 0
        ? `共 ${activeConstructs.length} 个有效构建体（总计 ${detail.constructs.length} 个）`
        : '当前无有效构建体记录，构建体 BOM 将为空表',
  })

  // 3. 实验里程碑进展
  const blockedOrFailed = detail.milestones.filter(m => m.status === 'blocked' || m.status === 'failed')
  checks.push({
    id: 'milestones',
    label: '实验里程碑记录',
    status:
      detail.milestones.length === 0
        ? 'warn'
        : blockedOrFailed.length > 0
          ? 'warn'
          : 'pass',
    detail:
      detail.milestones.length === 0
        ? '暂无实验里程碑记录'
        : blockedOrFailed.length > 0
          ? `共 ${detail.milestones.length} 条记录，其中 ${blockedOrFailed.length} 条处于阻塞/优化中（脱敏模式将自动软化措辞）`
          : `共 ${detail.milestones.length} 条里程碑记录，状态正常`,
  })

  // 4. 交付物就绪度
  const readyDeliverables = detail.deliverables.filter(
    d => d.status === 'ready' || d.status === 'delivered' || d.status === 'accepted',
  )
  checks.push({
    id: 'deliverables',
    label: '交付物验收清单',
    status: readyDeliverables.length > 0 ? 'pass' : 'warn',
    detail:
      readyDeliverables.length > 0
        ? `${readyDeliverables.length} / ${detail.deliverables.length} 项交付物已就绪或已交付`
        : '尚无标记为「已就绪/已交付」的交付物条目',
  })

  // 5. Genius LIMS 未读风险告警
  const detected = detectGeniusRiskAlerts({
    id: detail.id,
    code: detail.geniusCode || detail.code,
    name: detail.name,
    stage: detail.stage,
    dueDate: detail.dueDate,
    updatedAt: detail.updatedAt,
    geniusMeta: detail.geniusMeta,
  })
  const merged = mergeGeniusRiskAlerts(detail.geniusMeta?.riskAlerts, detected)
  checks.push({
    id: 'lims_risks',
    label: 'Genius LIMS 风险核查',
    status: merged.unacknowledgedCount > 0 ? 'warn' : 'pass',
    detail:
      merged.unacknowledgedCount > 0
        ? `存在 ${merged.unacknowledgedCount} 条未阅 LIMS 风险告警，建议交付前复核进度口径`
        : '当前无未处理 LIMS 风险告警',
  })

  // 6. 对外脱敏防护
  checks.push({
    id: 'sanitize_guard',
    label: '对外脱敏安全防线',
    status: 'pass',
    detail: '默认开启对外脱敏：自动剥离本机路径、内部复盘、废弃构建体与草稿条目',
  })

  const passCount = checks.filter(c => c.status === 'pass').length
  const failCount = checks.filter(c => c.status === 'fail').length
  const warnCount = checks.filter(c => c.status === 'warn').length
  const score = Math.max(0, Math.min(100, Math.round((passCount * 100 + warnCount * 60) / checks.length)))
  const level: DeliveryReadinessReport['level'] =
    failCount > 0 ? 'blocked' : score >= 85 && merged.unacknowledgedCount === 0 ? 'ready' : 'attention'

  const summary =
    level === 'ready'
      ? '交付材料完备且无未处理风险，可直接打包发送客户。'
      : level === 'blocked'
        ? '缺少必要基础档案，建议补齐后再打包交付。'
        : `共有 ${warnCount} 项待关注提醒，可按需勾选后打包交付。`

  return {
    score,
    level,
    unackedRiskCount: merged.unacknowledgedCount,
    summary,
    checks,
  }
}

/** 扫描项目已上传的附件目录 db/projects/{id}/files/ */
export async function listProjectAttachmentCandidates(
  projectId: string,
  maxSingleFileBytes = DEFAULT_MAX_SINGLE_FILE_BYTES,
): Promise<DeliveryAttachmentCandidate[]> {
  const pid = safeId(projectId)
  if (!pid) return []
  const dir = path.join(process.cwd(), 'db', 'projects', pid, 'files')
  let entries: string[] = []
  try {
    entries = await fs.readdir(dir)
  } catch {
    return []
  }

  const out: DeliveryAttachmentCandidate[] = []
  for (const name of entries) {
    const clean = path.basename(name)
    if (clean !== name || clean.startsWith('.')) continue
    try {
      const stat = await fs.stat(path.join(dir, clean))
      if (!stat.isFile()) continue
      const displayName = clean.replace(/^[a-z0-9]+_/, '') || clean
      out.push({
        storedName: clean,
        displayName,
        sizeBytes: stat.size,
        ext: path.extname(displayName).toLowerCase(),
        tooLarge: stat.size > maxSingleFileBytes,
      })
    } catch {
      // 忽略无法读取的文件
    }
  }
  return out.sort((a, b) => a.displayName.localeCompare(b.displayName, 'zh-CN'))
}

/** 构建标准目录结构的项目一键交付 ZIP 包 */
export async function buildProjectDeliveryBundle(
  detail: ProjectDetail,
  opts: DeliveryBundleOptions = {},
): Promise<DeliveryBundleResult> {
  const sanitize = opts.sanitizeForClient !== false
  const rangeDays = typeof opts.rangeDays === 'number' && opts.rangeDays >= 0 ? opts.rangeDays : 0
  const maxSingle = opts.maxSingleFileBytes ?? DEFAULT_MAX_SINGLE_FILE_BYTES
  const maxTotal = opts.maxTotalAttachmentBytes ?? DEFAULT_MAX_TOTAL_ATTACHMENT_BYTES

  const projectCode = detail.geniusCode || detail.code
  const today = new Date().toISOString().slice(0, 10)
  const stageLabel = STAGE_MAP[detail.stage]?.label ?? detail.stage
  const readiness = evaluateDeliveryReadiness(detail)

  const zip = new JSZip()
  const entries: DeliveryManifestEntry[] = []
  const skippedAttachments: DeliverySkippedAttachment[] = []

  const addFile = (
    zipPath: string,
    data: Buffer | string,
    category: DeliveryManifestEntry['category'],
  ) => {
    const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : data
    zip.file(zipPath, buf)
    entries.push({
      path: zipPath,
      bytes: buf.byteLength,
      sha256: sha256Hex(buf),
      category,
    })
  }

  // 1. 客户版周报（HTML A4 + Markdown + 可选 DOCX）
  const weekly = formatClientWeeklyReport(detail, { rangeDays, sanitizeForClient: sanitize })
  if (opts.includeHtmlReport !== false) {
    const html = renderClientWeeklyHtml({
      code: weekly.code,
      name: weekly.name,
      clientOrg: weekly.clientOrg,
      periodLabel: weekly.periodLabel,
      stageLabel: weekly.stageLabel,
      progress: weekly.progress,
      markdown: weekly.markdown,
      stats: weekly.stats,
      sanitized: sanitize,
    })
    addFile(`01_项目进展报告/${safeFileSegment(projectCode)}-客户版周报-${today}.html`, html, 'report')
  }

  if (opts.includeMarkdownReport !== false) {
    addFile(`01_项目进展报告/${safeFileSegment(projectCode)}-客户版周报-${today}.md`, weekly.markdown, 'report')
  }

  if (opts.includeDocxReport !== false && opts.docxBuffer && opts.docxBuffer.byteLength > 0) {
    addFile(`01_项目进展报告/${safeFileSegment(projectCode)}-项目汇报-${today}.docx`, opts.docxBuffer, 'report')
  }

  // 2. 构建体 / 里程碑 / 交付物结构化 CSV（带 UTF-8 BOM）
  if (opts.includeConstructCsv !== false) {
    const constructs = detail.constructs.filter(c => (!sanitize ? true : c.status !== 'dropped'))
    const csv = toUtf8BomCsv(
      ['构建体名称', 'UniProt', '序列区间', '标签', '表达宿主', '载体', '状态', '表达量', '纯度', '备注'],
      constructs.map(c => [
        c.name,
        c.uniprotId || '',
        c.residueRange || '',
        c.tags || '',
        c.host || '',
        c.vector || '',
        CONSTRUCT_STATUS_MAP[c.status]?.label ?? c.status,
        c.yieldInfo || '',
        c.purityInfo || '',
        sanitizeText(c.notes, sanitize),
      ]),
    )
    addFile(`02_构建体与实验数据/构建体清单.csv`, csv, 'data')
  }

  if (opts.includeMilestoneCsv !== false) {
    const statusMap = sanitize ? MSTATUS_CLIENT : MSTATUS_INTERNAL
    const csv = toUtf8BomCsv(
      ['日期', '阶段', '实验节点标题', '状态', '说明'],
      detail.milestones.map(m => [
        (m.recordedAt || m.createdAt || '').slice(0, 10),
        STAGE_MAP[m.stage]?.label ?? m.stage,
        sanitizeText(m.title, sanitize),
        statusMap[m.status] ?? m.status,
        sanitizeText(m.notes, sanitize),
      ]),
    )
    addFile(`02_构建体与实验数据/实验里程碑进度.csv`, csv, 'data')
  }

  if (opts.includeDeliverableCsv !== false) {
    const deliverables = detail.deliverables.filter(d => (!sanitize ? true : d.status !== 'draft' || d.kind !== 'other'))
    const csv = toUtf8BomCsv(
      ['类型', '交付物名称', '版本', '状态', '交付日期', '备注'],
      deliverables.map(d => [
        DKIND_LABEL[d.kind] ?? d.kind,
        d.title,
        d.version || '',
        DSTATUS_LABEL[d.status] ?? d.status,
        d.deliveredAt || '',
        sanitizeText(d.notes, sanitize),
      ]),
    )
    addFile(`02_构建体与实验数据/交付物验收清单.csv`, csv, 'data')
  }

  // 3. 附件材料打包（带单文件与总包大小保护）
  let attachedBytes = 0
  const usedNames = new Set<string>()
  const uniqueZipName = (rawName: string) => {
    const clean = safeFileSegment(rawName)
    if (!usedNames.has(clean)) {
      usedNames.add(clean)
      return clean
    }
    const ext = path.extname(clean)
    const stem = ext ? clean.slice(0, -ext.length) : clean
    let idx = 2
    while (usedNames.has(`${stem}_${idx}${ext}`)) idx++
    const next = `${stem}_${idx}${ext}`
    usedNames.add(next)
    return next
  }

  const pushAttachment = (displayName: string, buf: Buffer) => {
    if (buf.byteLength > maxSingle) {
      skippedAttachments.push({
        name: displayName,
        sizeBytes: buf.byteLength,
        reason: `单文件体积 ${formatBytes(buf.byteLength)} 超过上限 ${formatBytes(maxSingle)}`,
      })
      return
    }
    if (attachedBytes + buf.byteLength > maxTotal) {
      skippedAttachments.push({
        name: displayName,
        sizeBytes: buf.byteLength,
        reason: `累计附件体积超出总包上限 ${formatBytes(maxTotal)}`,
      })
      return
    }
    attachedBytes += buf.byteLength
    addFile(`03_附件材料/${uniqueZipName(displayName)}`, buf, 'attachment')
  }

  if (Array.isArray(opts.attachmentNames) && opts.attachmentNames.length > 0) {
    const pid = safeId(detail.id)
    const dir = pid ? path.join(process.cwd(), 'db', 'projects', pid, 'files') : ''
    for (const rawStored of opts.attachmentNames) {
      const clean = path.basename(String(rawStored || '').trim())
      if (!clean || clean !== rawStored || clean.includes('..') || !dir) continue
      const displayName = clean.replace(/^[a-z0-9]+_/, '') || clean
      try {
        const fullPath = path.join(dir, clean)
        const stat = await fs.stat(fullPath)
        if (!stat.isFile()) continue
        if (stat.size > maxSingle) {
          skippedAttachments.push({
            name: displayName,
            sizeBytes: stat.size,
            reason: `单文件体积 ${formatBytes(stat.size)} 超过上限 ${formatBytes(maxSingle)}`,
          })
          continue
        }
        const buf = await fs.readFile(fullPath)
        pushAttachment(displayName, buf)
      } catch {
        skippedAttachments.push({
          name: displayName,
          reason: '本地附件文件不存在或无法读取',
        })
      }
    }
  }

  if (Array.isArray(opts.customAttachments)) {
    for (const item of opts.customAttachments) {
      if (!item?.name || !Buffer.isBuffer(item.buffer)) continue
      pushAttachment(item.name, item.buffer)
    }
  }

  // 4. 00_README_交付说明.md
  const readmeLines = [
    `# ${projectCode} · ${detail.name} — 项目交付包`,
    ``,
    `- **客户单位**：${detail.clientOrg || '—'}`,
    `- **当前阶段**：${stageLabel}`,
    `- **打包日期**：${today}`,
    `- **脱敏模式**：${sanitize ? '已启用对外脱敏（自动屏蔽本机路径、内部复盘与废弃构建体）' : '内部完整版'}`,
    `- **交付就绪度评分**：${readiness.score} / 100（${readiness.summary}）`,
    ``,
    `## 目录清单`,
    ``,
    `| 文件路径 | 大小 | 说明 |`,
    `| --- | --- | --- |`,
    ...entries.map(e => `| \`${e.path}\` | ${formatBytes(e.bytes)} | ${e.category} |`),
    ``,
  ]
  if (skippedAttachments.length > 0) {
    readmeLines.push(`## 未打包附件说明`, ``)
    for (const sk of skippedAttachments) {
      readmeLines.push(`- **${sk.name}**：${sk.reason}`)
    }
    readmeLines.push(``)
  }
  readmeLines.push(`> 提示：\`01_项目进展报告/*.html\` 可直接用浏览器打开并点击右上角「打印 / 另存为 PDF」导出 A4 排版 PDF。`, ``)
  addFile('00_README_交付说明.md', readmeLines.join('\n'), 'readme')

  // 5. MANIFEST.json
  const totalBytes = entries.reduce((sum, e) => sum + e.bytes, 0)
  const manifest: DeliveryBundleManifest = {
    schemaVersion: '1.0',
    generatedAt: new Date().toISOString(),
    projectCode,
    projectName: detail.name,
    stage: detail.stage,
    sanitizedForClient: sanitize,
    readinessScore: readiness.score,
    readinessLevel: readiness.level,
    fileCount: entries.length,
    totalBytes,
    files: entries,
    skippedAttachments,
  }
  zip.file('MANIFEST.json', JSON.stringify(manifest, null, 2))

  const buffer = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  })

  const filename = `${safeFileSegment(projectCode)}-交付包-${today}.zip`
  return {
    filename,
    buffer,
    manifest,
    includedCount: entries.length + 1, // + MANIFEST.json
    skippedAttachments,
  }
}
