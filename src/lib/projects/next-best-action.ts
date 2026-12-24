/**
 * Phase 13A：事件驱动「下一步建议（Next-Best-Action）」纯函数引擎（前后端共用，零 Node/DB 依赖）
 *
 * 设计原则：
 * - 不新增重弹窗，只复用现有成熟闭环（救场诊断、一键交付包、A4 周报、复盘沉淀）
 * - 严格防打扰：同一项目同一时刻最多返回 1 条主建议（+ 1 条次建议），支持冷却期与本地忽略
 * - 按优先级排序：critical（LIMS 高危风险/实验受阻）> growth（救场成功待沉淀）> ready（交付就绪待打包）> routine（周报待更新）
 */
import {
  inferRescueContextFromDetail,
  sanitizeRescueTextForClient,
  type RescueContextInput,
} from './rescue-playbook'
import type { TroubleshootSymptom } from '../agent/troubleshoot-shared'

export type NextBestActionKind =
  | 'lims_rescue_needed'
  | 'rescue_succeeded_retrospective'
  | 'delivery_bundle_ready'
  | 'weekly_report_reminder'

export type NextBestActionPriority = 'critical' | 'growth' | 'ready' | 'routine'

export interface NextBestAction {
  /** 稳定 ID，用于本地 24h 忽略与去重 */
  id: string
  kind: NextBestActionKind
  priority: NextBestActionPriority
  badge: string
  title: string
  detail: string
  ctaLabel: string
  /** 供工作台路由直达的结构化上下文 */
  meta?: {
    symptom?: TroubleshootSymptom
    alertCount?: number
    readinessScore?: number
    milestoneId?: string
    milestoneTitle?: string
  }
}

export interface NextBestActionInput extends RescueContextInput {
  milestones?: Array<{
    id?: string
    title: string
    status: string
    stage?: string
    notes?: string | null
    lessonsLearned?: string | null
    recordedAt?: string | null
  }>
  deliverables?: Array<{
    id?: string
    title: string
    status: string
    kind?: string
  }>
  activities?: Array<{
    action: string
    detail: string
    createdAt?: string | Date | null
  }>
}

export interface NextBestActionOptions {
  /** 当前时间（便于单测确定性校验） */
  now?: Date
  /** 已在本地忽略的建议 ID 列表 */
  dismissedIds?: string[]
  /** 交付包与周报提醒冷却天数（默认 7 天） */
  cooldownDays?: number
  /** LIMS 停滞告警阈值天数（默认 7 天） */
  staleDaysThreshold?: number
}

export interface NextBestActionResult {
  primary: NextBestAction | null
  secondary: NextBestAction | null
  all: NextBestAction[]
  suppressedCount: number
}

const PRIORITY_RANK: Record<NextBestActionPriority, number> = {
  critical: 1,
  growth: 2,
  ready: 3,
  routine: 4,
}

function parseTs(raw: string | Date | null | undefined): number | null {
  if (!raw) return null
  const ts = raw instanceof Date ? raw.getTime() : Date.parse(String(raw))
  return Number.isFinite(ts) ? ts : null
}

function hasRecentActivity(
  activities: NextBestActionInput['activities'],
  pattern: RegExp,
  sinceTs: number,
): boolean {
  for (const act of activities ?? []) {
    if (!pattern.test(`${act.action} ${act.detail}`)) continue
    const ts = parseTs(act.createdAt)
    if (ts === null || ts >= sinceTs) return true
  }
  return false
}

/** 轻量级纯前端安全交付就绪度评分（与 Phase 10B 6 项指标口径一致，零 Node 依赖） */
function computeLightweightReadinessScore(
  input: NextBestActionInput,
  unackedRiskCount: number,
): { score: number; readyDeliverableCount: number } {
  const deliverables = input.deliverables ?? []
  const readyDeliverables = deliverables.filter(
    d => d.status === 'ready' || d.status === 'delivered' || d.status === 'accepted',
  )
  const constructs = input.constructs ?? []
  const milestones = input.milestones ?? []

  let score = 0
  // 1) 基础元数据完整
  if (input.name?.trim() && input.code?.trim()) score += 15
  // 2) 构建体记录
  if (constructs.length > 0) score += 15
  // 3) 实验里程碑记录
  if (milestones.length > 0) score += 15
  // 4) 就绪交付物
  if (readyDeliverables.length > 0) score += 25
  // 5) LIMS 风险清零
  if (unackedRiskCount === 0) score += 15
  // 6) 脱敏校验就绪（默认安全基线）
  score += 15

  return { score, readyDeliverableCount: readyDeliverables.length }
}

/** 计算单个项目当前最值得立刻执行的 1–2 条「下一步建议」 */
export function evaluateProjectNextBestActions(
  input: NextBestActionInput,
  opts: NextBestActionOptions = {},
): NextBestActionResult {
  const now = opts.now ?? new Date()
  const nowTs = now.getTime()
  const cooldownDays = opts.cooldownDays ?? 7
  const cooldownSinceTs = nowTs - cooldownDays * 24 * 60 * 60 * 1000
  const staleDaysThreshold = opts.staleDaysThreshold ?? 7
  const dismissedSet = new Set(opts.dismissedIds ?? [])

  const isClosed = input.stage === 'delivered' || input.stage === 'paused'
  const candidates: NextBestAction[] = []

  const rescueCtx = inferRescueContextFromDetail(input, staleDaysThreshold)

  // 1) CRITICAL：存在高危 LIMS 未消警风险或近期受阻/失败实验节点
  if (!isClosed && rescueCtx.hasUrgentRisk) {
    const highAlertCount = rescueCtx.unackedAlerts.filter(a => a.severity === 'high').length
    const title =
      highAlertCount > 0
        ? `检测到 ${highAlertCount} 条高危 LIMS 风险，建议立即启动救场诊断`
        : `检测到 ${rescueCtx.failedMilestoneCount} 个受阻/失败实验节点，可一键启动二轮救场`
    const firstHint =
      rescueCtx.unackedAlerts[0]?.title ||
      `已自动识别推荐场景：${rescueCtx.symptomLabel}`
    candidates.push({
      id: `lims_rescue:${input.id}:${rescueCtx.alertKeys[0] || rescueCtx.recommendedSymptom}`,
      kind: 'lims_rescue_needed',
      priority: 'critical',
      badge: '高危救场',
      title,
      detail: `${firstHint} · 点击将直接展开救场面板并自动回填上下文`,
      ctaLabel: '一键进入救场诊断',
      meta: {
        symptom: rescueCtx.recommendedSymptom,
        alertCount: rescueCtx.unackedAlerts.length,
      },
    })
  }

  // 2) GROWTH：救场里程碑已标记成功，提示一键沉淀至知识库并同步客户
  const succeededRescue = (input.milestones ?? []).find(
    m => m.status === 'succeeded' && m.title.includes('[救场方案]'),
  )
  if (succeededRescue) {
    const alreadyCaptured = hasRecentActivity(
      input.activities,
      /(沉淀救场复盘|救场经验已沉淀|rescue_retro)/i,
      nowTs - 30 * 24 * 60 * 60 * 1000,
    )
    if (!alreadyCaptured) {
      candidates.push({
        id: `rescue_retro:${input.id}:${succeededRescue.id || succeededRescue.title}`,
        kind: 'rescue_succeeded_retrospective',
        priority: 'growth',
        badge: '经验沉淀',
        title: '救场方案已验证成功，可一键沉淀为团队避坑规则',
        detail: `节点「${succeededRescue.title}」已完成验证，沉淀后可反哺后续评估与构建体设计`,
        ctaLabel: '沉淀复盘与客户喜报',
        meta: {
          milestoneId: succeededRescue.id,
          milestoneTitle: succeededRescue.title,
        },
      })
    }
  }

  // 3) READY：交付就绪（得分 ≥85 且无未消警风险）且近 7 天未打包交付包
  const { score: readinessScore, readyDeliverableCount } = computeLightweightReadinessScore(
    input,
    rescueCtx.unackedAlerts.length,
  )
  const isDeliveryCandidateStage =
    input.stage === 'structure_solved' ||
    input.stage === 'delivered' ||
    readyDeliverableCount >= 1
  if (
    input.stage !== 'paused' &&
    isDeliveryCandidateStage &&
    readinessScore >= 85 &&
    rescueCtx.unackedAlerts.length === 0
  ) {
    const bundledRecently = hasRecentActivity(
      input.activities,
      /(一键项目交付包|delivery-bundle)/i,
      cooldownSinceTs,
    )
    if (!bundledRecently) {
      candidates.push({
        id: `delivery_bundle:${input.id}:${readyDeliverableCount}`,
        kind: 'delivery_bundle_ready',
        priority: 'ready',
        badge: `就绪 ${readinessScore} 分`,
        title: `项目交付就绪（${readinessScore}/100），可一键打包交付`,
        detail: `已具备 ${readyDeliverableCount} 项就绪交付物且无未消警 LIMS 风险，自动含 SHA-256 校验清单与脱敏保护`,
        ctaLabel: '一键打包交付 (.zip)',
        meta: {
          readinessScore,
        },
      })
    }
  }

  // 4) ROUTINE：在研项目近 7 天有实验更新，但尚未生成本周客户进展周报
  if (!isClosed) {
    const hasRecentProgress = (input.milestones ?? []).some(m => {
      const ts = parseTs(m.recordedAt)
      return ts !== null && ts >= cooldownSinceTs
    })
    const reportedRecently = hasRecentActivity(
      input.activities,
      /(客户进展周报|周报|weekly_report)/i,
      cooldownSinceTs,
    )
    if (hasRecentProgress && !reportedRecently) {
      candidates.push({
        id: `weekly_report:${input.id}:${now.toISOString().slice(0, 10)}`,
        kind: 'weekly_report_reminder',
        priority: 'routine',
        badge: '周报待发',
        title: '近 7 天有新实验进展，建议生成本周客户版 A4 周报',
        detail: '已自动汇总最新里程碑与构建体状态，支持一键新标签页打印或另存 PDF',
        ctaLabel: '生成 A4 周报',
      })
    }
  }

  const sorted = candidates.sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority])
  const visible = sorted.filter(item => !dismissedSet.has(item.id))
  const suppressedCount = sorted.length - visible.length

  return {
    primary: visible[0] ?? null,
    secondary: visible[1] ?? null,
    all: visible,
    suppressedCount,
  }
}

/** 救场里程碑验证成功后，生成可直接复制给客户的脱敏进展恢复短讯 */
export function renderRescueRecoveryClientNotice(
  project: Pick<RescueContextInput, 'code' | 'name' | 'clientOrg'>,
  milestoneTitle: string,
  summaryNote?: string | null,
): string {
  const greeting = project.clientOrg?.trim()
    ? `${project.clientOrg.trim()} 项目组老师，您好：`
    : '您好：'
  const cleanTitle = sanitizeRescueTextForClient(milestoneTitle.replace(/\[救场方案\]\s*/g, ''))
  const cleanNote = summaryNote ? sanitizeRescueTextForClient(summaryNote).slice(0, 180) : ''

  return [
    greeting,
    `同步一个好消息：项目 ${project.code}（${project.name}）针对「${cleanTitle}」的专项工艺优化已验证成功。`,
    ...(cleanNote ? [`核心进展：${cleanNote}`] : []),
    '项目已顺利切回主线推进下一阶段，最新质检数据与客户版进展简报将于整理后第一时间发送给您。',
  ].join('\n')
}
