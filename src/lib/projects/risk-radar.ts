/**
 * P8-4：AI 跨项目风险雷达与周一站会一页纸摘要（纯函数引擎 + 规则回退）
 * - 复用 risk.ts 的 computeProjectRisks 计算单项目 5 类风险
 * - 生成全组合健康度评分、Top 优先级清单、站会议题与负责人跟进表
 * - 支持 LLM 增强研判（在 API 层调用）与零依赖规则回退
 */
import { STAGE_MAP } from './constants'
import { computeProjectRisks, type ProjectRiskItem, type RiskInputProject } from './risk'
import { renderClientWeeklyHtml } from './weekly-report'

export interface RiskRadarProjectInput extends RiskInputProject {
  id: string
  code: string
  geniusCode?: string | null
  name: string
  clientOrg?: string | null
  owner?: string | null
  priority?: string
}

export interface RiskRadarItem {
  id: string
  code: string
  name: string
  clientOrg: string | null
  owner: string | null
  stage: string
  stageLabel: string
  priority: string
  dueDate: string | null
  riskScore: number
  topSeverity: 'high' | 'medium' | 'low' | 'none'
  risks: ProjectRiskItem[]
  recommendedAction: string
}

export interface StandupBriefStats {
  totalProjects: number
  activeProjects: number
  atRiskCount: number
  highRiskCount: number
  overdueCount: number
  dueSoonCount: number
  blockedCount: number
  staleCount: number
  noEvalCount: number
}

export interface StandupAgendaItem {
  topic: string
  priority: 'high' | 'medium' | 'low'
  summary: string
  action: string
}

export interface StandupOwnerFollowUp {
  owner: string
  projectCount: number
  items: string[]
}

export interface StandupOnePagerResult {
  mode: 'llm' | 'fallback'
  generatedAt: string
  staleDaysThreshold: number
  portfolioHealth: 'healthy' | 'watch' | 'critical'
  headline: string
  stats: StandupBriefStats
  radarItems: RiskRadarItem[]
  agenda: StandupAgendaItem[]
  ownerFollowUps: StandupOwnerFollowUp[]
  markdown: string
}

const SEVERITY_WEIGHT: Record<ProjectRiskItem['severity'], number> = {
  high: 38,
  medium: 20,
  low: 8,
}

const PRIORITY_BONUS: Record<string, number> = {
  high: 12,
  normal: 0,
  low: -4,
}

function pickRecommendedAction(risks: ProjectRiskItem[], stage: string): string {
  const kinds = new Set(risks.map(r => r.kind))
  if (kinds.has('blocked')) return '启动排障复盘，核查最新失败/阻塞节点并同步备选构建体或去垢剂方案'
  if (kinds.has('overdue')) return '确认交付缺口与新承诺日期，优先协调资源并向客户同步排期调整'
  if (kinds.has('due_soon')) return '本周内收口剩余交付物与 QC 报告，提前锁定验收节点'
  if (kinds.has('stale')) return '向负责人跟进实验进展并刷新 Genius LIMS 实况动态'
  if (kinds.has('no_eval')) return '补做 TargetEval 可行性评估并关联评估报告，明确构建风险边界'
  if (stage === 'lead' || stage === 'evaluating') return '跟进客户需求确认与立项时间表'
  return '按计划推进当前实验阶段，保持每周动态更新'
}

export function buildRiskRadarItems(
  projects: RiskRadarProjectInput[],
  staleDaysThreshold = 7,
  nowMs = Date.now(),
): {
  items: RiskRadarItem[]
  stats: StandupBriefStats
} {
  const active = projects.filter(p => p.stage !== 'delivered' && p.stage !== 'paused')
  let atRiskCount = 0
  let highRiskCount = 0
  let overdueCount = 0
  let dueSoonCount = 0
  let blockedCount = 0
  let staleCount = 0
  let noEvalCount = 0

  const items: RiskRadarItem[] = []
  for (const p of active) {
    const risks = computeProjectRisks(p, staleDaysThreshold, nowMs)
    if (risks.length === 0) continue

    atRiskCount += 1
    let score = 0
    for (const r of risks) {
      score += SEVERITY_WEIGHT[r.severity]
      if (r.kind === 'overdue') overdueCount += 1
      if (r.kind === 'due_soon') dueSoonCount += 1
      if (r.kind === 'blocked') blockedCount += 1
      if (r.kind === 'stale') staleCount += 1
      if (r.kind === 'no_eval') noEvalCount += 1
    }
    score = Math.min(100, Math.max(5, score + (PRIORITY_BONUS[p.priority ?? 'normal'] ?? 0)))
    const topSeverity = risks[0]?.severity ?? 'none'
    if (topSeverity === 'high') highRiskCount += 1

    items.push({
      id: p.id,
      code: p.geniusCode || p.code,
      name: p.name,
      clientOrg: p.clientOrg ?? null,
      owner: p.owner ?? null,
      stage: p.stage,
      stageLabel: STAGE_MAP[p.stage]?.label ?? p.stage,
      priority: p.priority ?? 'normal',
      dueDate: p.dueDate ?? null,
      riskScore: score,
      topSeverity,
      risks,
      recommendedAction: pickRecommendedAction(risks, p.stage),
    })
  }

  items.sort((a, b) => b.riskScore - a.riskScore || a.code.localeCompare(b.code))

  return {
    items,
    stats: {
      totalProjects: projects.length,
      activeProjects: active.length,
      atRiskCount,
      highRiskCount,
      overdueCount,
      dueSoonCount,
      blockedCount,
      staleCount,
      noEvalCount,
    },
  }
}

export function buildStandupMarkdown(opts: {
  headline: string
  portfolioHealth: StandupOnePagerResult['portfolioHealth']
  stats: StandupBriefStats
  radarItems: RiskRadarItem[]
  agenda: StandupAgendaItem[]
  ownerFollowUps: StandupOwnerFollowUp[]
  staleDaysThreshold: number
}): string {
  const today = new Date().toISOString().slice(0, 10)
  const healthLabel =
    opts.portfolioHealth === 'critical'
      ? '高风险预警'
      : opts.portfolioHealth === 'watch'
        ? '需重点关注'
        : '整体健康'

  const lines: string[] = [
    `# 周一站会一页纸（${today}）`,
    ``,
    `> **组合状态**：${healthLabel}　|　**在研项目**：${opts.stats.activeProjects} 个　|　**风险项目**：${opts.stats.atRiskCount} 个（高危 ${opts.stats.highRiskCount} 个）`,
    ``,
    `**核心判断**：${opts.headline}`,
    ``,
    `## 一、风险雷达总览`,
    ``,
    `| 指标 | 数量 |`,
    `| --- | --- |`,
    `| 在研项目总数 | ${opts.stats.activeProjects} |`,
    `| 超期交付预警 | ${opts.stats.overdueCount} |`,
    `| 7 天内临期 | ${opts.stats.dueSoonCount} |`,
    `| 实验阻塞 / 失败 | ${opts.stats.blockedCount} |`,
    `| 停滞 ≥${opts.staleDaysThreshold} 天 | ${opts.stats.staleCount} |`,
    `| 待补充可行性评估 | ${opts.stats.noEvalCount} |`,
    ``,
  ]

  if (opts.agenda.length > 0) {
    lines.push(`## 二、站会优先议题`, ``)
    for (const a of opts.agenda) {
      const pTag = a.priority === 'high' ? '高优' : a.priority === 'medium' ? '关注' : '常规'
      lines.push(`- **[${pTag}] ${a.topic}**：${a.summary} → *${a.action}*`)
    }
    lines.push(``)
  }

  if (opts.radarItems.length > 0) {
    lines.push(`## 三、重点风险项目清单（Top ${Math.min(10, opts.radarItems.length)}）`, ``)
    lines.push(`| 评分 | 编号 | 项目名称 | 负责人 | 阶段 | 风险信号 | 建议动作 |`)
    lines.push(`| --- | --- | --- | --- | --- | --- | --- |`)
    for (const item of opts.radarItems.slice(0, 10)) {
      const riskText = item.risks.map(r => r.label).join('、')
      lines.push(
        `| ${item.riskScore} | \`${item.code}\` | ${item.name.replace(/\|/g, ' ')} | ${item.owner || '未指派'} | ${item.stageLabel} | ${riskText.replace(/\|/g, ' ')} | ${item.recommendedAction.replace(/\|/g, ' ')} |`,
      )
    }
    lines.push(``)
  }

  if (opts.ownerFollowUps.length > 0) {
    lines.push(`## 四、负责人跟进清单`, ``)
    for (const group of opts.ownerFollowUps) {
      lines.push(`### ${group.owner}（${group.projectCount} 项待跟进）`)
      for (const it of group.items) lines.push(`- ${it}`)
      lines.push(``)
    }
  }

  return lines.join('\n')
}

export function buildFallbackStandupBrief(
  projects: RiskRadarProjectInput[],
  staleDaysThreshold = 7,
  nowMs = Date.now(),
): StandupOnePagerResult {
  const { items, stats } = buildRiskRadarItems(projects, staleDaysThreshold, nowMs)

  const portfolioHealth: StandupOnePagerResult['portfolioHealth'] =
    stats.highRiskCount >= 3 || stats.blockedCount >= 2 || stats.overdueCount >= 2
      ? 'critical'
      : stats.atRiskCount > 0
        ? 'watch'
        : 'healthy'

  const headline =
    stats.atRiskCount === 0
      ? `当前 ${stats.activeProjects} 个在研项目均无明显延期、阻塞或停滞风险，按原计划推进本周实验即可。`
      : `当前 ${stats.activeProjects} 个在研项目中有 ${stats.atRiskCount} 个存在风险信号（高危 ${stats.highRiskCount} 个：超期 ${stats.overdueCount}、阻塞/失败 ${stats.blockedCount}、停滞 ${stats.staleCount}），建议站会优先聚焦 Top ${Math.min(3, items.length)} 项。`

  const agenda: StandupAgendaItem[] = []
  if (stats.blockedCount > 0) {
    agenda.push({
      topic: '实验阻塞与失败破局',
      priority: 'high',
      summary: `${stats.blockedCount} 个项目存在阻塞或最近失败里程碑`,
      action: '现场敲定排障方案或切换备选构建体',
    })
  }
  if (stats.overdueCount > 0 || stats.dueSoonCount > 0) {
    agenda.push({
      topic: '交付排期校准',
      priority: stats.overdueCount > 0 ? 'high' : 'medium',
      summary: `已超期 ${stats.overdueCount} 个，7 天内临期 ${stats.dueSoonCount} 个`,
      action: '确认交付缺口并主动向客户同步最新里程碑时间',
    })
  }
  if (stats.staleCount > 0) {
    agenda.push({
      topic: `停滞项目催办（≥${staleDaysThreshold}天）`,
      priority: 'medium',
      summary: `${stats.staleCount} 个项目近期无实验动态或 LIMS 同步`,
      action: '逐项确认是否卡在样品/排机/人员分配',
    })
  }
  if (stats.noEvalCount > 0) {
    agenda.push({
      topic: '未评估靶点补评',
      priority: 'low',
      summary: `${stats.noEvalCount} 个含靶点项目尚未关联 TargetEval 评估报告`,
      action: '安排本周内完成评估以降低后续构建试错成本',
    })
  }
  if (agenda.length === 0) {
    agenda.push({
      topic: '本周交付节奏确认',
      priority: 'low',
      summary: '全部在研项目状态健康，暂无高危阻塞项',
      action: '快速过一遍本周计划里程碑与客户周报发送计划',
    })
  }

  const ownerMap = new Map<string, string[]>()
  for (const item of items.slice(0, 12)) {
    const key = item.owner?.trim() || '未指派'
    const list = ownerMap.get(key) ?? []
    list.push(`${item.code} ${item.name}（${item.risks.map(r => r.label).join(' / ')}）— ${item.recommendedAction}`)
    ownerMap.set(key, list)
  }

  const ownerFollowUps: StandupOwnerFollowUp[] = Array.from(ownerMap.entries())
    .map(([owner, list]) => ({ owner, projectCount: list.length, items: list }))
    .sort((a, b) => b.projectCount - a.projectCount)

  const markdown = buildStandupMarkdown({
    headline,
    portfolioHealth,
    stats,
    radarItems: items,
    agenda,
    ownerFollowUps,
    staleDaysThreshold,
  })

  return {
    mode: 'fallback',
    generatedAt: new Date(nowMs).toISOString(),
    staleDaysThreshold,
    portfolioHealth,
    headline,
    stats,
    radarItems: items,
    agenda,
    ownerFollowUps,
    markdown,
  }
}

export function renderStandupOnePagerHtml(brief: StandupOnePagerResult): string {
  const healthLabel =
    brief.portfolioHealth === 'critical'
      ? '高风险预警'
      : brief.portfolioHealth === 'watch'
        ? '需重点关注'
        : '整体健康'
  const healthyRatio =
    brief.stats.activeProjects > 0
      ? Math.round(((brief.stats.activeProjects - brief.stats.atRiskCount) / brief.stats.activeProjects) * 100)
      : 100

  return renderClientWeeklyHtml({
    code: 'STANDUP',
    name: 'AI 跨项目风险雷达 · 周一站会一页纸',
    clientOrg: `在研 ${brief.stats.activeProjects} · 风险 ${brief.stats.atRiskCount}`,
    periodLabel: `健康度：${healthLabel}`,
    stageLabel: brief.mode === 'llm' ? 'AI 研判版' : '规则速览版',
    progress: healthyRatio,
    markdown: brief.markdown,
  })
}
