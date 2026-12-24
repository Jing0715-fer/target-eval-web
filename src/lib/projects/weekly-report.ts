/**
 * P6-2：客户进展周报生成器（融合构建体矩阵、实验里程碑、交付物与 Genius LIMS 实况）
 * - 支持时间窗口筛选（近 7/14/30 天或全周期）
 * - 支持对外脱敏模式（自动隐藏内部踩坑复盘与本机绝对路径）
 * - 支持输出结构化 Markdown 以及独立可发送/打印的精美 HTML 客户简报
 */
import { CONSTRUCT_STATUS_MAP, STAGE_MAP } from './constants'
import { getProjectDetail, type ProjectDetail, type ProjectGeniusServiceMeta } from './service'

export interface ClientWeeklyOptions {
  rangeDays?: number // 7 | 14 | 30 | 0 (0 = 全周期)
  sanitizeForClient?: boolean
  nextPlanNote?: string
}

export interface ClientWeeklyReportResult {
  code: string
  name: string
  clientOrg: string | null
  stageLabel: string
  progress: number
  periodLabel: string
  stats: {
    constructCount: number
    milestoneCount: number
    deliverableCount: number
    geniusServiceCount: number
  }
  markdown: string
}

const MSTATUS_CLIENT_LABEL: Record<string, string> = {
  planned: '计划中',
  in_progress: '进行中',
  succeeded: '已完成',
  failed: '优化调整中',
  blocked: '协同推进中',
}

const MSTATUS_INTERNAL_LABEL: Record<string, string> = {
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

const KIND_LABEL: Record<string, string> = {
  eval_report: '靶点可行性评估报告',
  construct_plan: '构建体设计方案',
  protein_qc: '蛋白表达纯化 QC 报告',
  raw_em_data: '冷冻电镜原始数据',
  model_pdb_mrc: '电子密度图与原子模型',
  final_report: '项目结题报告',
  other: '阶段进展报告',
}

function parseDateMs(raw?: string | null): number | null {
  if (!raw) return null
  const normalized = raw.trim().replace(/\//g, '-')
  const ts = Date.parse(normalized)
  return Number.isFinite(ts) ? ts : null
}

function sanitizeNoteForClient(text: string | null | undefined, sanitize: boolean): string {
  if (!text) return ''
  let out = text.trim()
  if (!sanitize) return out
  // 移除本机绝对路径与 local-dir:// 引用
  out = out
    .replace(/local-dir:\/\/[^\s)）]+/gi, '项目归档目录')
    .replace(/[A-Za-z]:\\[^\s)）]+/g, '内部实验归档')
    .replace(/\/Users\/[^\s)）]+/g, '内部实验归档')
  return out
}

function summarizeGeniusService(svc: ProjectGeniusServiceMeta & {
  steps?: Array<{ name?: string; status?: string }>
  businessType?: string
  sampleRows?: unknown[]
}): {
  title: string
  stepSummary: string
  sampleCount: number
  reportCount: number
} {
  const steps = Array.isArray(svc.nodes) && svc.nodes.length > 0
    ? svc.nodes
    : Array.isArray(svc.steps)
      ? svc.steps
      : []
  const doneSteps = steps.filter(s => /完成|结束|已交付|done|finish/i.test(String(s.status ?? '')))
  const activeStep = steps.find(s => /进行|执行|处理|progress|running/i.test(String(s.status ?? '')))
  const latestStep = activeStep ?? steps[steps.length - 1]
  const stepSummary = steps.length > 0
    ? `已完成 ${doneSteps.length}/${steps.length} 个实验节点${latestStep?.name ? `（当前：${latestStep.name}）` : ''}`
    : svc.businessType || svc.category || svc.status || '实验执行中'

  const sampleCount = Array.isArray(svc.samples) && svc.samples.length > 0
    ? svc.samples.length
    : Array.isArray(svc.sampleRows)
      ? svc.sampleRows.length
      : (svc.sampleCount ?? 0)
  const reportCount = Array.isArray(svc.reports) ? svc.reports.length : (svc.reportCount ?? 0)
  return {
    title: `${svc.code}${svc.name ? ` · ${svc.name}` : ''}`,
    stepSummary,
    sampleCount,
    reportCount,
  }
}

export async function buildClientWeeklyReport(
  projectId: string,
  opts: ClientWeeklyOptions = {},
): Promise<ClientWeeklyReportResult | null> {
  const detail = await getProjectDetail(projectId)
  if (!detail) return null
  return formatClientWeeklyReport(detail, opts)
}

export function formatClientWeeklyReport(
  detail: ProjectDetail,
  opts: ClientWeeklyOptions = {},
): ClientWeeklyReportResult {
  const rangeDays = typeof opts.rangeDays === 'number' && opts.rangeDays >= 0 ? opts.rangeDays : 7
  const sanitize = opts.sanitizeForClient !== false
  const today = new Date().toISOString().slice(0, 10)
  const cutoffMs = rangeDays > 0 ? Date.now() - rangeDays * 24 * 60 * 60 * 1000 : 0

  const periodLabel = rangeDays > 0
    ? `近 ${rangeDays} 天（截至 ${today}）`
    : `全周期汇总（截至 ${today}）`

  const stageLabel = STAGE_MAP[detail.stage]?.label ?? detail.stage
  const progress = STAGE_MAP[detail.stage]?.progress ?? 0

  const filteredMilestones = rangeDays > 0
    ? detail.milestones.filter(m => {
        const ts = parseDateMs(m.recordedAt) ?? parseDateMs(m.createdAt)
        return ts !== null && ts >= cutoffMs
      })
    : detail.milestones
  // 若所选时间窗口内暂无新增里程碑，保留最新 3 条以便客户了解当前所处状态
  const milestonesToShow = filteredMilestones.length > 0
    ? filteredMilestones.slice(0, 10)
    : detail.milestones.slice(0, 3)

  const deliverablesToShow = detail.deliverables
    .filter(d => (!sanitize ? true : d.status !== 'draft' || d.kind !== 'other'))
    .slice(0, 12)

  const geniusServices = detail.geniusMeta?.services ?? []
  const mStatusMap = sanitize ? MSTATUS_CLIENT_LABEL : MSTATUS_INTERNAL_LABEL

  const lines: string[] = [
    `# ${detail.name} — 客户进展周报`,
    ``,
    `> **汇报周期**：${periodLabel}　|　**当前阶段**：${stageLabel}（总体进度约 **${progress}%**）`,
    ``,
    `## 一、项目概况`,
    ``,
    `| 项目信息 | 当前状态 |`,
    `| --- | --- |`,
    `| 项目编号 | \`${detail.geniusCode || detail.code}\` |`,
    `| 合作单位 | ${detail.clientOrg || '—'}${detail.clientContact ? `（${detail.clientContact}）` : ''} |`,
    `| 技术路线 | ${detail.methodGoal || 'Cryo-EM / 结构解析'} |`,
    `| 项目负责人 | ${detail.owner || '—'} |`,
    `| 关联靶点 | ${detail.targetIds.length > 0 ? detail.targetIds.join(', ') : '—'} |`,
    `| 计划周期 | ${detail.startDate || '—'} 至 ${detail.dueDate || '—'} |`,
    ``,
  ]

  if (detail.summary) {
    lines.push(`**项目目标与策略**：${sanitizeNoteForClient(detail.summary, sanitize)}`, ``)
  }

  // 二、本期核心实验进展（融合里程碑与 Genius LIMS 实况）
  lines.push(`## 二、本期核心实验进展`, ``)
  if (geniusServices.length > 0) {
    lines.push(`### 实验室 LIMS 执行实况（共 ${geniusServices.length} 项服务单）`, ``)
    lines.push(`| 服务单 | 节点进展 | 样品数 | 检测报告 |`)
    lines.push(`| --- | --- | --- | --- |`)
    for (const svc of geniusServices) {
      const s = summarizeGeniusService(svc)
      lines.push(`| ${s.title.replace(/\|/g, ' ')} | ${s.stepSummary.replace(/\|/g, ' ')} | ${s.sampleCount} | ${s.reportCount} 份 |`)
    }
    lines.push(``)
  }

  if (milestonesToShow.length > 0) {
    const windowNote = rangeDays > 0 && filteredMilestones.length === 0
      ? `（近 ${rangeDays} 天无新增记录，以下展示最近 ${milestonesToShow.length} 条关键节点）`
      : `（共 ${milestonesToShow.length} 条）`
    lines.push(`### 关键实验节点记录${windowNote}`, ``)
    for (const m of milestonesToShow) {
      const st = STAGE_MAP[m.stage]?.label ?? m.stage
      const ms = mStatusMap[m.status] ?? m.status
      const dateStr = (m.recordedAt || m.createdAt || '').slice(0, 10)
      lines.push(`- **${dateStr} · [${st} · ${ms}] ${m.title}**`)
      const pPairs = [
        m.params.constructRange ? `构建区间：${m.params.constructRange}` : '',
        m.params.host ? `表达宿主：${m.params.host}` : '',
        m.params.detergent ? `去垢剂：${m.params.detergent}` : '',
        m.params.buffer ? `缓冲体系：${m.params.buffer}` : '',
        m.params.yieldMgPerL ? `产率：${m.params.yieldMgPerL}` : '',
        m.params.gridType ? `载网：${m.params.gridType}` : '',
        m.params.resolutionA ? `分辨率：${m.params.resolutionA} Å` : '',
      ].filter(Boolean)
      if (pPairs.length > 0) {
        lines.push(`  - 关键参数：${pPairs.join('；')}`)
      }
      const cleanNotes = sanitizeNoteForClient(m.notes, sanitize)
      if (cleanNotes) {
        lines.push(`  - 进展说明：${cleanNotes}`)
      }
      if (!sanitize && m.lessonsLearned) {
        lines.push(`  - 内部复盘：${m.lessonsLearned}`)
      }
    }
    lines.push(``)
  } else {
    lines.push(`本期处于实验准备与流程推进阶段，暂无新增节点记录。`, ``)
  }

  // 三、构建体设计与筛选进展
  if (detail.constructs.length > 0) {
    const visibleConstructs = sanitize
      ? detail.constructs.filter(c => c.status !== 'dropped')
      : detail.constructs
    const list = visibleConstructs.length > 0 ? visibleConstructs : detail.constructs
    lines.push(
      `## 三、构建体设计与表达纯化矩阵（${list.length} 个）`,
      ``,
      `| 构建体 | 区间 / 突变 | 载体 / 标签 | 宿主 | 表达 / 可溶性 | 当前状态 |`,
      `| --- | --- | --- | --- | --- | --- |`,
    )
    for (const c of list) {
      const range = [c.range, c.mutation].filter(Boolean).join(' / ') || '—'
      const vec = [c.vector, c.tag].filter(Boolean).join(' / ') || '—'
      const expr = [c.expressionLevel, c.solubility].filter(Boolean).join(' / ') || '—'
      const st = CONSTRUCT_STATUS_MAP[c.status] ?? c.status
      lines.push(`| ${c.name.replace(/\|/g, ' ')} | ${range.replace(/\|/g, ' ')} | ${vec.replace(/\|/g, ' ')} | ${c.host || '—'} | ${expr.replace(/\|/g, ' ')} | ${st} |`)
    }
    lines.push(``)
  }

  // 四、交付物与检测报告
  if (deliverablesToShow.length > 0) {
    lines.push(
      `## 四、交付物与阶段报告清单`,
      ``,
      `| 类别 | 名称 | 版本 | 状态 | 日期 |`,
      `| --- | --- | --- | --- | --- |`,
    )
    for (const d of deliverablesToShow) {
      lines.push(
        `| ${KIND_LABEL[d.kind] ?? d.kind} | ${d.title.replace(/\|/g, ' ')} | ${d.version || 'v1.0'} | ${DSTATUS_LABEL[d.status] ?? d.status} | ${(d.deliveredAt || d.createdAt || '—').slice(0, 10)} |`,
      )
    }
    lines.push(``)
  }

  // 五、下阶段计划与协同事项
  lines.push(`## 五、下阶段工作计划`, ``)
  if (opts.nextPlanNote?.trim()) {
    lines.push(`- ${opts.nextPlanNote.trim()}`)
  } else {
    const defaultNextByStage: Record<string, string> = {
      lead: '完成靶点可行性评估与实验方案确认，明确优先构建体与交付节点。',
      evaluating: '完成可行性报告审阅与客户方案对齐，启动项目立项与基因合成。',
      contracted: '启动主线构建体克隆与表达测试，预计 1–2 周内反馈小试表达结果。',
      construct_design: '完成构建体克隆与测序验证，进入蛋白表达筛选阶段。',
      expression: '推进优选构建体放大表达与亲和/分子筛纯化条件优化。',
      purification: '完成高纯度蛋白样品均一性验证，安排负染电镜表征与冷冻制样评估。',
      cryoem_grid: '根据负染及筛选电镜颗粒均一性反馈优化冷冻制样条件，择机安排高分辨数据收集。',
      data_collection: '推进冷冻电镜数据收集与单颗粒三维重构分析，同步更新分辨率进展。',
      structure_solved: '完成原子模型搭建与质量验证，整理最终交付报告与数据包。',
      delivered: '项目已完成主体交付，持续提供交付数据答疑与后续衍生物合作支持。',
    }
    lines.push(`- ${defaultNextByStage[detail.stage] ?? '按既定实验里程碑稳步推进下一阶段实验与质量核验。'}`)
  }
  lines.push(`- 如有样品条件补充或交付节点调整需求，欢迎随时与项目负责人联系同步。`, ``)

  return {
    code: detail.code,
    name: detail.name,
    clientOrg: detail.clientOrg,
    stageLabel,
    progress,
    periodLabel,
    stats: {
      constructCount: detail.constructs.length,
      milestoneCount: milestonesToShow.length,
      deliverableCount: deliverablesToShow.length,
      geniusServiceCount: geniusServices.length,
    },
    markdown: lines.join('\n'),
  }
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function inlineMdToHtml(s: string): string {
  return escapeHtml(s)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
}

export interface ClientWeeklyHtmlOptions {
  code: string
  name: string
  clientOrg?: string | null
  periodLabel: string
  stageLabel: string
  progress: number
  markdown: string
  /** 可选：顶部 KPI 概览带数据 */
  stats?: {
    constructCount?: number
    milestoneCount?: number
    deliverableCount?: number
    geniusServiceCount?: number
    customKpis?: Array<{ label: string; value: string; hint?: string }>
  }
  /** 可选：文档副标题，默认「客户进展周报」 */
  documentSubtitle?: string
  /** 可选：是否处于对外脱敏模式，用于页头徽标展示 */
  sanitized?: boolean
  /** 可选：是否在顶部显示打印/另存 PDF 工具条（打印时自动隐藏），默认 true */
  showPrintToolbar?: boolean
}

/** 将结构化 Markdown 周报渲染为 A4 打印就绪的 Linear × Benchling 风格 HTML 客户简报 */
export function renderClientWeeklyHtml(opts: ClientWeeklyHtmlOptions): string {
  const lines = opts.markdown.split(/\r?\n/)
  const htmlParts: string[] = []
  let listTag: 'ul' | 'ol' | null = null
  let inTable = false
  let tableHeaderDone = false

  const closeList = () => {
    if (listTag) {
      htmlParts.push(`</${listTag}>`)
      listTag = null
    }
  }
  const closeTable = () => {
    if (inTable) {
      htmlParts.push('</tbody></table></div>')
      inTable = false
      tableHeaderDone = false
    }
  }

  for (const rawLine of lines) {
    const line = rawLine.trimEnd()
    const trimmed = line.trim()

    if (!trimmed) {
      closeList()
      closeTable()
      continue
    }

    if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
      closeList()
      const cells = trimmed
        .slice(1, -1)
        .split('|')
        .map(c => c.trim())
      if (cells.every(c => /^:?-{2,}:?$/.test(c))) {
        tableHeaderDone = true
        continue
      }
      if (!inTable) {
        inTable = true
        tableHeaderDone = false
        htmlParts.push('<div class="table-wrap"><table><thead><tr>')
        for (const c of cells) htmlParts.push(`<th>${inlineMdToHtml(c)}</th>`)
        htmlParts.push('</tr></thead><tbody>')
      } else {
        if (!tableHeaderDone) tableHeaderDone = true
        htmlParts.push('<tr>')
        for (const c of cells) htmlParts.push(`<td>${inlineMdToHtml(c)}</td>`)
        htmlParts.push('</tr>')
      }
      continue
    }

    closeTable()

    if (trimmed.startsWith('# ')) {
      closeList()
      // 主标题已展示在顶部页头中，跳过重复 H1
      continue
    }
    if (trimmed.startsWith('## ')) {
      closeList()
      htmlParts.push(`<h2>${inlineMdToHtml(trimmed.slice(3))}</h2>`)
      continue
    }
    if (trimmed.startsWith('### ')) {
      closeList()
      htmlParts.push(`<h3>${inlineMdToHtml(trimmed.slice(4))}</h3>`)
      continue
    }
    if (trimmed.startsWith('> ')) {
      closeList()
      htmlParts.push(`<div class="callout">${inlineMdToHtml(trimmed.slice(2))}</div>`)
      continue
    }
    if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
      if (listTag !== 'ul') {
        closeList()
        htmlParts.push('<ul>')
        listTag = 'ul'
      }
      htmlParts.push(`<li>${inlineMdToHtml(trimmed.slice(2))}</li>`)
      continue
    }
    const olMatch = trimmed.match(/^\d+\.\s+(.+)$/)
    if (olMatch) {
      if (listTag !== 'ol') {
        closeList()
        htmlParts.push('<ol>')
        listTag = 'ol'
      }
      htmlParts.push(`<li>${inlineMdToHtml(olMatch[1])}</li>`)
      continue
    }

    closeList()
    htmlParts.push(`<p>${inlineMdToHtml(trimmed)}</p>`)
  }
  closeList()
  closeTable()

  const clampedProgress = Math.max(0, Math.min(100, Math.round(opts.progress)))
  const subtitle = opts.documentSubtitle?.trim() || '客户进展周报'
  const showToolbar = opts.showPrintToolbar !== false

  const kpiItems: Array<{ label: string; value: string; hint?: string }> =
    opts.stats?.customKpis && opts.stats.customKpis.length > 0
      ? opts.stats.customKpis.slice(0, 4)
      : opts.stats
        ? [
            { label: '当前进度', value: `${clampedProgress}%`, hint: opts.stageLabel },
            { label: '构建体设计', value: `${opts.stats.constructCount ?? 0}`, hint: '有效构建体' },
            { label: '本期关键节点', value: `${opts.stats.milestoneCount ?? 0}`, hint: '实验里程碑' },
            {
              label: '交付与 LIMS',
              value: `${opts.stats.deliverableCount ?? 0} / ${opts.stats.geniusServiceCount ?? 0}`,
              hint: '交付物 / 关联服务',
            },
          ]
        : []

  const kpiGridHtml =
    kpiItems.length > 0
      ? `<section class="kpi-grid">${kpiItems
          .map(
            item => `<div class="kpi-card">
          <div class="kpi-label">${escapeHtml(item.label)}</div>
          <div class="kpi-value">${escapeHtml(item.value)}</div>
          ${item.hint ? `<div class="kpi-hint">${escapeHtml(item.hint)}</div>` : ''}
        </div>`,
          )
          .join('')}</section>`
      : ''

  const sanitizedBadgeHtml =
    opts.sanitized === true
      ? '<span class="pill pill-safe">对外脱敏版</span>'
      : opts.sanitized === false
        ? '<span class="pill pill-internal">内部完整版</span>'
        : ''

  const toolbarHtml = showToolbar
    ? `<div class="print-toolbar">
    <div class="toolbar-left">
      <span class="toolbar-brand">TargetEval Studio</span>
      <span class="toolbar-sep">·</span>
      <span class="toolbar-code">${escapeHtml(opts.code)}</span>
      ${sanitizedBadgeHtml}
    </div>
    <button type="button" class="print-btn" onclick="window.print()">打印 / 另存为 PDF</button>
  </div>`
    : ''

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(opts.code)} · ${escapeHtml(opts.name)} — ${escapeHtml(subtitle)}</title>
<style>
  :root {
    color-scheme: light;
    --ink: #0f172a;
    --ink-muted: #475569;
    --ink-subtle: #64748b;
    --border: #e2e8f0;
    --surface: #f8fafc;
    --cobalt: #2563eb;
    --cobalt-soft: #eff6ff;
    --cobalt-border: #bfdbfe;
  }
  * { box-sizing: border-box; }
  @page {
    size: A4;
    margin: 14mm 12mm;
  }
  body {
    margin: 0;
    padding: 24px 16px 48px;
    background: #f1f5f9;
    color: var(--ink);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
    font-size: 13.5px;
    line-height: 1.65;
    -webkit-font-smoothing: antialiased;
  }
  .print-toolbar {
    max-width: 860px;
    margin: 0 auto 14px;
    padding: 10px 16px;
    background: #ffffff;
    border: 1px solid var(--border);
    border-radius: 10px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
  }
  .toolbar-left {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    font-size: 12px;
    color: var(--ink-muted);
  }
  .toolbar-brand {
    font-weight: 700;
    color: var(--ink);
    letter-spacing: -0.01em;
  }
  .toolbar-sep { color: #cbd5e1; }
  .toolbar-code {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 11.5px;
    color: var(--cobalt);
    font-weight: 600;
  }
  .print-btn {
    appearance: none;
    border: 1px solid #1d4ed8;
    background: var(--cobalt);
    color: #ffffff;
    font-size: 12px;
    font-weight: 600;
    padding: 6px 14px;
    border-radius: 7px;
    cursor: pointer;
  }
  .print-btn:hover { background: #1d4ed8; }
  .pill {
    display: inline-flex;
    align-items: center;
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 600;
    line-height: 1.4;
  }
  .pill-safe {
    background: #ecfdf5;
    color: #047857;
    border: 1px solid #a7f3d0;
  }
  .pill-internal {
    background: #fffbeb;
    color: #b45309;
    border: 1px solid #fde68a;
  }
  .page {
    max-width: 860px;
    margin: 0 auto;
    background: #ffffff;
    border-radius: 12px;
    border: 1px solid var(--border);
    border-top: 3px solid var(--cobalt);
    box-shadow: 0 8px 24px -12px rgba(15, 23, 42, 0.08);
    overflow: hidden;
  }
  .doc-header {
    padding: 24px 32px 20px;
    border-bottom: 1px solid var(--border);
    background: linear-gradient(180deg, #ffffff 0%, #f8fafc 100%);
  }
  .doc-eyebrow {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-bottom: 10px;
  }
  .doc-badge {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 3px 9px;
    border-radius: 6px;
    background: var(--cobalt-soft);
    border: 1px solid var(--cobalt-border);
    color: #1d4ed8;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.02em;
  }
  .doc-header h1 {
    margin: 0 0 10px;
    font-size: 21px;
    font-weight: 700;
    color: var(--ink);
    letter-spacing: -0.02em;
    line-height: 1.3;
  }
  .doc-meta {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 16px;
    font-size: 12px;
    color: var(--ink-muted);
  }
  .doc-meta strong {
    color: var(--ink);
    font-weight: 600;
  }
  .progress-wrap {
    margin-top: 14px;
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .progress-track {
    flex: 1;
    height: 6px;
    border-radius: 999px;
    background: #e2e8f0;
    overflow: hidden;
  }
  .progress-fill {
    height: 100%;
    border-radius: 999px;
    background: var(--cobalt);
  }
  .progress-val {
    font-size: 12px;
    font-weight: 700;
    color: var(--cobalt);
    font-variant-numeric: tabular-nums;
    min-width: 36px;
    text-align: right;
  }
  .kpi-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 10px;
    padding: 16px 32px 0;
    break-inside: avoid;
  }
  .kpi-card {
    padding: 10px 12px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--surface);
  }
  .kpi-label {
    font-size: 11px;
    color: var(--ink-subtle);
    font-weight: 500;
  }
  .kpi-value {
    margin-top: 3px;
    font-size: 18px;
    font-weight: 700;
    color: var(--ink);
    font-variant-numeric: tabular-nums;
    line-height: 1.25;
  }
  .kpi-hint {
    margin-top: 2px;
    font-size: 10.5px;
    color: var(--ink-subtle);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .content {
    padding: 20px 32px 32px;
  }
  h2 {
    margin: 22px 0 10px;
    padding-bottom: 6px;
    border-bottom: 1px solid var(--border);
    font-size: 15px;
    font-weight: 700;
    color: var(--ink);
    letter-spacing: -0.01em;
    break-after: avoid;
  }
  h2:first-child { margin-top: 4px; }
  h3 {
    margin: 14px 0 6px;
    font-size: 13.5px;
    font-weight: 600;
    color: #1e293b;
    break-after: avoid;
  }
  p { margin: 7px 0; color: #334155; }
  ul, ol { margin: 7px 0 12px; padding-left: 20px; color: #334155; }
  li { margin: 4px 0; }
  code {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 11.5px;
    padding: 1px 5px;
    border-radius: 5px;
    background: #f1f5f9;
    border: 1px solid #e2e8f0;
    color: #1d4ed8;
  }
  .callout {
    margin: 10px 0 16px;
    padding: 10px 14px;
    border: 1px solid var(--cobalt-border);
    border-left: 3px solid var(--cobalt);
    border-radius: 6px;
    background: var(--cobalt-soft);
    color: #1e293b;
    font-size: 12.5px;
    break-inside: avoid;
  }
  .table-wrap {
    overflow-x: auto;
    margin: 10px 0 14px;
    border: 1px solid var(--border);
    border-radius: 8px;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }
  th, td {
    border-bottom: 1px solid var(--border);
    border-right: 1px solid var(--border);
    padding: 7px 10px;
    text-align: left;
    vertical-align: top;
  }
  th:last-child, td:last-child { border-right: none; }
  tbody tr:last-child td { border-bottom: none; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; }
  th {
    background: var(--surface);
    font-weight: 600;
    color: #334155;
    white-space: nowrap;
  }
  .footer {
    padding: 12px 32px;
    border-top: 1px solid var(--border);
    background: var(--surface);
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    font-size: 11px;
    color: var(--ink-subtle);
  }
  @media (max-width: 680px) {
    .kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .doc-header, .kpi-grid, .content, .footer { padding-left: 18px; padding-right: 18px; }
  }
  @media print {
    body {
      background: #ffffff;
      padding: 0;
      font-size: 11.5pt;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .print-toolbar { display: none !important; }
    .page {
      max-width: none;
      border: none;
      border-top: 2.5px solid var(--cobalt);
      box-shadow: none;
      border-radius: 0;
    }
    .doc-header { padding: 14px 4px 14px; background: #ffffff; }
    .kpi-grid { padding: 12px 4px 0; }
    .content { padding: 14px 4px 16px; }
    .footer { padding: 10px 4px 0; background: #ffffff; }
    .table-wrap { overflow: visible; }
  }
</style>
</head>
<body>
  ${toolbarHtml}
  <div class="page">
    <header class="doc-header">
      <div class="doc-eyebrow">
        <span class="doc-badge">TargetEval Studio · ${escapeHtml(subtitle)}</span>
        ${sanitizedBadgeHtml}
      </div>
      <h1>${escapeHtml(opts.name)}</h1>
      <div class="doc-meta">
        <span>编号：<strong>${escapeHtml(opts.code)}</strong></span>
        ${opts.clientOrg ? `<span>单位：<strong>${escapeHtml(opts.clientOrg)}</strong></span>` : ''}
        <span>周期：<strong>${escapeHtml(opts.periodLabel)}</strong></span>
        <span>阶段：<strong>${escapeHtml(opts.stageLabel)}</strong></span>
      </div>
      <div class="progress-wrap">
        <div class="progress-track"><div class="progress-fill" style="width:${clampedProgress}%"></div></div>
        <span class="progress-val">${clampedProgress}%</span>
      </div>
    </header>
    ${kpiGridHtml}
    <main class="content">
      ${htmlParts.join('\n')}
    </main>
    <footer class="footer">
      <span>TargetEval Studio · Structural Biology CRO</span>
      <span>生成时间：${new Date().toLocaleString('zh-CN')}</span>
    </footer>
  </div>
</body>
</html>`
}
