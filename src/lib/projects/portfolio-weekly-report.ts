/**
 * P8-2：跨项目周报汇总生成器
 * - 汇总选定项目（或全部活跃项目）的阶段分布、近期关键节点、风险预警与交付物进度
 * - 支持时间窗口筛选（近 7/14/30 天或全周期）与对外脱敏模式
 * - 输出结构化 Markdown 与可打印/发送的独立 HTML 简报
 */
import { STAGE_MAP } from './constants'
import { renderClientWeeklyHtml } from './weekly-report'
import type { ProjectDetail } from './service'

export interface PortfolioWeeklyOptions {
  rangeDays?: number
  sanitizeForClient?: boolean
  /** 对外汇总保密脱敏：隐藏项目明细表中的客户单位列，防止具体客户与具体靶点名称直接配对 */
  maskClientTargetPairing?: boolean
  title?: string
}

export interface PortfolioWeeklyProjectItem {
  id: string
  code: string
  name: string
  clientOrg: string | null
  owner: string | null
  stage: string
  stageLabel: string
  priority: string
  progress: number
  dueDate: string | null
  milestoneCountInWindow: number
  recentMilestones: Array<{ date: string; title: string; statusLabel: string }>
  deliverableAcceptedCount: number
  deliverableTotalCount: number
  hasBlockedOrFailed: boolean
}

export interface PortfolioWeeklyReportResult {
  title: string
  periodLabel: string
  generatedAt: string
  sanitizedForClient: boolean
  maskedClientTargetPairing: boolean
  stats: {
    projectCount: number
    activeCount: number
    deliveredCount: number
    pausedCount: number
    highPriorityCount: number
    avgProgress: number
    milestoneCountInWindow: number
    deliverableTotalCount: number
    deliverableAcceptedCount: number
    riskProjectCount: number
  }
  stageBreakdown: Array<{ stage: string; label: string; count: number }>
  ownerBreakdown: Array<{ owner: string; count: number }>
  projects: PortfolioWeeklyProjectItem[]
  markdown: string
}

const PRIORITY_LABEL: Record<string, string> = {
  high: '高优先',
  normal: '常规',
  low: '低优先',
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

function parseDateMs(raw?: string | null): number | null {
  if (!raw) return null
  const ts = Date.parse(raw.trim().replace(/\//g, '-'))
  return Number.isFinite(ts) ? ts : null
}

function cleanCell(text: string): string {
  return text.replace(/\|/g, ' ').replace(/\r?\n/g, ' ').trim()
}

export function formatPortfolioWeeklyReport(
  details: ProjectDetail[],
  opts: PortfolioWeeklyOptions = {},
): PortfolioWeeklyReportResult {
  const rangeDays = typeof opts.rangeDays === 'number' && opts.rangeDays >= 0 ? opts.rangeDays : 7
  const sanitize = opts.sanitizeForClient !== false
  const maskClientTargetPairing = opts.maskClientTargetPairing === true
  const now = new Date()
  const today = now.toISOString().slice(0, 10)
  const cutoffMs = rangeDays > 0 ? now.getTime() - rangeDays * 24 * 60 * 60 * 1000 : 0
  const periodLabel = rangeDays > 0
    ? `近 ${rangeDays} 天（截至 ${today}）`
    : `全周期汇总（截至 ${today}）`
  const title = opts.title?.trim() || `跨项目周报汇总（${details.length} 个项目）`
  const mStatusMap = sanitize ? MSTATUS_CLIENT : MSTATUS_INTERNAL

  const stageCounts = new Map<string, number>()
  const ownerCounts = new Map<string, number>()

  let activeCount = 0
  let deliveredCount = 0
  let pausedCount = 0
  let highPriorityCount = 0
  let progressSum = 0
  let totalMilestonesInWindow = 0
  let totalDeliverables = 0
  let totalAcceptedDeliverables = 0
  let riskProjectCount = 0

  const items: PortfolioWeeklyProjectItem[] = details.map(d => {
    const stageInfo = STAGE_MAP[d.stage]
    const stageLabel = stageInfo?.label ?? d.stage
    const progress = stageInfo?.progress ?? 0

    stageCounts.set(d.stage, (stageCounts.get(d.stage) ?? 0) + 1)
    const ownerKey = d.owner?.trim() || '未指派'
    ownerCounts.set(ownerKey, (ownerCounts.get(ownerKey) ?? 0) + 1)

    if (d.stage === 'delivered') deliveredCount += 1
    else if (d.stage === 'paused') pausedCount += 1
    else activeCount += 1

    if (d.priority === 'high') highPriorityCount += 1
    progressSum += progress

    const windowMilestones = rangeDays > 0
      ? d.milestones.filter(m => {
          const ts = parseDateMs(m.recordedAt) ?? parseDateMs(m.createdAt)
          return ts !== null && ts >= cutoffMs
        })
      : d.milestones

    totalMilestonesInWindow += windowMilestones.length

    const hasBlockedOrFailed = d.milestones.some(m => m.status === 'blocked' || m.status === 'failed')
    if (hasBlockedOrFailed) riskProjectCount += 1

    const deliverableTotalCount = d.deliverables.length
    const deliverableAcceptedCount = d.deliverables.filter(x => x.status === 'accepted' || x.status === 'delivered').length
    totalDeliverables += deliverableTotalCount
    totalAcceptedDeliverables += deliverableAcceptedCount

    const displayMilestones = (windowMilestones.length > 0 ? windowMilestones : d.milestones).slice(0, 2)
    return {
      id: d.id,
      code: d.geniusCode || d.code,
      name: d.name,
      clientOrg: d.clientOrg,
      owner: d.owner,
      stage: d.stage,
      stageLabel,
      priority: d.priority,
      progress,
      dueDate: d.dueDate,
      milestoneCountInWindow: windowMilestones.length,
      recentMilestones: displayMilestones.map(m => ({
        date: (m.recordedAt || m.createdAt || '').slice(0, 10),
        title: m.title,
        statusLabel: mStatusMap[m.status] ?? m.status,
      })),
      deliverableAcceptedCount,
      deliverableTotalCount,
      hasBlockedOrFailed,
    }
  })

  const stageBreakdown = Array.from(stageCounts.entries())
    .map(([stage, count]) => ({ stage, label: STAGE_MAP[stage]?.label ?? stage, count }))
    .sort((a, b) => b.count - a.count)

  const ownerBreakdown = Array.from(ownerCounts.entries())
    .map(([owner, count]) => ({ owner, count }))
    .sort((a, b) => b.count - a.count)

  const avgProgress = details.length > 0 ? Math.round(progressSum / details.length) : 0

  const distinctClientCount = new Set(
    details.map(d => d.clientOrg?.trim()).filter((v): v is string => Boolean(v)),
  ).size
  const confidentialityTag = maskClientTargetPairing
    ? '　|　**保密脱敏**：已分离客户单位与靶点明细'
    : ''

  const lines: string[] = [
    `# ${title}`,
    ``,
    `> **汇报周期**：${periodLabel}　|　**涵盖项目**：**${details.length}** 个（进行中 **${activeCount}** / 已交付 **${deliveredCount}** / 暂停 **${pausedCount}**）　|　**平均进度**：**${avgProgress}%**${confidentialityTag}`,
    ``,
    `## 一、全局概览`,
    ``,
    `| 指标 | 数值 |`,
    `| --- | --- |`,
    `| 项目总数 | ${details.length} |`,
    `| 高优先级项目 | ${highPriorityCount} |`,
    `| 本期新增关键节点 | ${totalMilestonesInWindow} 条 |`,
    `| 交付物完成情况 | ${totalAcceptedDeliverables} / ${totalDeliverables} |`,
    `| 存在阻塞或待优化节点 | ${riskProjectCount} 个项目 |`,
    ``,
  ]

  if (stageBreakdown.length > 0) {
    lines.push(`### 阶段分布`, ``)
    lines.push(stageBreakdown.map(s => `- **${s.label}**：${s.count} 个`).join('\n'), ``)
  }

  if (ownerBreakdown.length > 0) {
    lines.push(`### 负责人负载`, ``)
    lines.push(ownerBreakdown.map(o => `- **${o.owner}**：${o.count} 个项目`).join('\n'), ``)
  }

  if (maskClientTargetPairing && distinctClientCount > 0) {
    lines.push(`### 合作单位概览（脱敏聚合）`, ``)
    lines.push(`- 本期涵盖 **${distinctClientCount}** 家合作单位（为保障项目保密要求，明细表中已隐去客户与具体靶点的对应关系）。`, ``)
  }

  lines.push(`## 二、项目进展明细`, ``)
  if (items.length === 0) {
    lines.push(`暂无符合条件的项目。`, ``)
  } else if (maskClientTargetPairing) {
    lines.push(`| 编号 | 项目名称 | 合作方 | 负责人 | 阶段 | 优先级 | 进度 | 本期节点 | 交付物 |`)
    lines.push(`| --- | --- | --- | --- | --- | --- | --- | --- | --- |`)
    for (const item of items) {
      const flag = item.hasBlockedOrFailed ? '（含风险）' : ''
      lines.push(
        `| \`${cleanCell(item.code)}\` | ${cleanCell(item.name)}${flag} | 保密脱敏 | ${cleanCell(item.owner || '未指派')} | ${cleanCell(item.stageLabel)} | ${PRIORITY_LABEL[item.priority] ?? item.priority} | ${item.progress}% | ${item.milestoneCountInWindow} | ${item.deliverableAcceptedCount}/${item.deliverableTotalCount} |`,
      )
    }
    lines.push(``)
  } else {
    lines.push(`| 编号 | 项目名称 | 客户 | 负责人 | 阶段 | 优先级 | 进度 | 本期节点 | 交付物 |`)
    lines.push(`| --- | --- | --- | --- | --- | --- | --- | --- | --- |`)
    for (const item of items) {
      const flag = item.hasBlockedOrFailed ? '（含风险）' : ''
      lines.push(
        `| \`${cleanCell(item.code)}\` | ${cleanCell(item.name)}${flag} | ${cleanCell(item.clientOrg || '—')} | ${cleanCell(item.owner || '未指派')} | ${cleanCell(item.stageLabel)} | ${PRIORITY_LABEL[item.priority] ?? item.priority} | ${item.progress}% | ${item.milestoneCountInWindow} | ${item.deliverableAcceptedCount}/${item.deliverableTotalCount} |`,
      )
    }
    lines.push(``)
  }

  const withRecent = items.filter(i => i.recentMilestones.length > 0)
  if (withRecent.length > 0) {
    lines.push(`## 三、近期关键实验节点摘录`, ``)
    for (const item of withRecent) {
      lines.push(`### ${item.code} · ${item.name}（${item.stageLabel}）`)
      for (const m of item.recentMilestones) {
        lines.push(`- **${m.date || '—'} · [${m.statusLabel}]** ${cleanCell(m.title)}`)
      }
      lines.push(``)
    }
  }

  return {
    title,
    periodLabel,
    generatedAt: now.toISOString(),
    sanitizedForClient: sanitize,
    maskedClientTargetPairing: maskClientTargetPairing,
    stats: {
      projectCount: details.length,
      activeCount,
      deliveredCount,
      pausedCount,
      highPriorityCount,
      avgProgress,
      milestoneCountInWindow: totalMilestonesInWindow,
      deliverableTotalCount: totalDeliverables,
      deliverableAcceptedCount: totalAcceptedDeliverables,
      riskProjectCount,
    },
    stageBreakdown,
    ownerBreakdown,
    projects: items,
    markdown: lines.join('\n'),
  }
}

export function renderPortfolioWeeklyHtml(report: PortfolioWeeklyReportResult): string {
  return renderClientWeeklyHtml({
    code: 'PORTFOLIO',
    name: report.title,
    clientOrg: `${report.stats.projectCount} 个项目汇总`,
    periodLabel: report.periodLabel,
    stageLabel: `进行中 ${report.stats.activeCount} · 已交付 ${report.stats.deliveredCount}`,
    progress: report.stats.avgProgress,
    markdown: report.markdown,
    documentSubtitle: '跨项目周报汇总',
    sanitized: report.sanitizedForClient || report.maskedClientTargetPairing,
    stats: {
      customKpis: [
        { label: '涵盖项目', value: `${report.stats.projectCount}`, hint: `进行中 ${report.stats.activeCount} / 已交付 ${report.stats.deliveredCount}` },
        { label: '平均进度', value: `${report.stats.avgProgress}%`, hint: `高优先 ${report.stats.highPriorityCount} 项` },
        { label: '本期关键节点', value: `${report.stats.milestoneCountInWindow}`, hint: `含风险项目 ${report.stats.riskProjectCount} 个` },
        { label: '交付物达成', value: `${report.stats.deliverableAcceptedCount}/${report.stats.deliverableTotalCount}`, hint: '已交付或已验收' },
      ],
    },
  })
}
