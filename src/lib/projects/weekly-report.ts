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

/** 将结构化 Markdown 周报渲染为独立的精美 HTML 客户简报（可直接发给客户或打印为 PDF） */
export function renderClientWeeklyHtml(opts: {
  code: string
  name: string
  clientOrg?: string | null
  periodLabel: string
  stageLabel: string
  progress: number
  markdown: string
}): string {
  const lines = opts.markdown.split(/\r?\n/)
  const htmlParts: string[] = []
  let inList = false
  let inTable = false
  let tableHeaderDone = false

  const closeList = () => {
    if (inList) {
      htmlParts.push('</ul>')
      inList = false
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
      // 主标题已展示在顶部品牌 Banner 中，跳过重复 H1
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
      if (!inList) {
        htmlParts.push('<ul>')
        inList = true
      }
      htmlParts.push(`<li>${inlineMdToHtml(trimmed.slice(2))}</li>`)
      continue
    }

    closeList()
    htmlParts.push(`<p>${inlineMdToHtml(trimmed)}</p>`)
  }
  closeList()
  closeTable()

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(opts.code)} · ${escapeHtml(opts.name)} — 客户进展周报</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 32px 20px 48px;
    background: #f4f6fb;
    color: #0f172a;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
    font-size: 14px;
    line-height: 1.7;
  }
  .page {
    max-width: 900px;
    margin: 0 auto;
    background: #ffffff;
    border-radius: 18px;
    border: 1px solid #e2e8f0;
    box-shadow: 0 10px 30px -12px rgba(15, 23, 42, 0.08);
    overflow: hidden;
  }
  .hero {
    position: relative;
    padding: 28px 34px 24px;
    background: linear-gradient(135deg, #312e81 0%, #4338ca 52%, #0d9488 100%);
    color: #ffffff;
  }
  .hero-badge {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 4px 10px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.16);
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.04em;
  }
  .hero h1 {
    margin: 12px 0 6px;
    font-size: 22px;
    font-weight: 700;
    letter-spacing: -0.02em;
  }
  .hero-meta {
    display: flex;
    flex-wrap: wrap;
    gap: 14px;
    font-size: 12.5px;
    opacity: 0.92;
  }
  .progress-wrap {
    margin-top: 16px;
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .progress-track {
    flex: 1;
    height: 7px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.22);
    overflow: hidden;
  }
  .progress-fill {
    height: 100%;
    border-radius: 999px;
    background: #5eead4;
  }
  .content {
    padding: 28px 34px 36px;
  }
  h2 {
    margin: 26px 0 12px;
    padding-bottom: 6px;
    border-bottom: 1px solid #e2e8f0;
    font-size: 16px;
    font-weight: 700;
    color: #1e293b;
  }
  h2:first-child { margin-top: 4px; }
  h3 {
    margin: 16px 0 8px;
    font-size: 14px;
    font-weight: 600;
    color: #334155;
  }
  p { margin: 8px 0; color: #334155; }
  ul { margin: 8px 0 12px; padding-left: 20px; color: #334155; }
  li { margin: 5px 0; }
  code {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 12px;
    padding: 2px 6px;
    border-radius: 6px;
    background: #f1f5f9;
    color: #4338ca;
  }
  .callout {
    margin: 12px 0 18px;
    padding: 12px 16px;
    border-left: 3px solid #4f46e5;
    border-radius: 0 10px 10px 0;
    background: #f8fafc;
    color: #334155;
    font-size: 13px;
  }
  .table-wrap { overflow-x: auto; margin: 12px 0 16px; }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 12.5px;
  }
  th, td {
    border: 1px solid #e2e8f0;
    padding: 8px 11px;
    text-align: left;
    vertical-align: top;
  }
  th {
    background: #f8fafc;
    font-weight: 600;
    color: #334155;
  }
  .footer {
    padding: 14px 34px;
    border-top: 1px solid #e2e8f0;
    background: #f8fafc;
    display: flex;
    justify-content: space-between;
    font-size: 11px;
    color: #64748b;
  }
  @media print {
    body { background: #ffffff; padding: 0; }
    .page { border: none; box-shadow: none; border-radius: 0; }
  }
</style>
</head>
<body>
  <div class="page">
    <header class="hero">
      <div class="hero-badge">TargetEval Studio · 客户进展周报</div>
      <h1>${escapeHtml(opts.name)}</h1>
      <div class="hero-meta">
        <span>编号：${escapeHtml(opts.code)}</span>
        ${opts.clientOrg ? `<span>单位：${escapeHtml(opts.clientOrg)}</span>` : ''}
        <span>周期：${escapeHtml(opts.periodLabel)}</span>
        <span>阶段：${escapeHtml(opts.stageLabel)}</span>
      </div>
      <div class="progress-wrap">
        <div class="progress-track"><div class="progress-fill" style="width:${Math.max(0, Math.min(100, opts.progress))}%"></div></div>
        <span style="font-size:12px;font-weight:700;">${opts.progress}%</span>
      </div>
    </header>
    <main class="content">
      ${htmlParts.join('\n')}
    </main>
    <footer class="footer">
      <span>TargetEval Studio · Precision Biotech CRO</span>
      <span>生成时间：${new Date().toLocaleString('zh-CN')}</span>
    </footer>
  </div>
</body>
</html>`
}
