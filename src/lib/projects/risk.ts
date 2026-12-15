/**
 * 项目风险与停滞预警引擎（Phase 8）。
 * 统一评估项目的 5 类运营风险，供列表预警条、看板角标、甘特图、运营统计与 Excel 导出复用。
 */
import type { ProjectGeniusMeta } from './service'

export type ProjectRiskKind = 'overdue' | 'due_soon' | 'blocked' | 'stale' | 'no_eval'

export interface ProjectRiskItem {
  kind: ProjectRiskKind
  severity: 'high' | 'medium' | 'low'
  label: string
  detail: string
}

export interface RiskInputProject {
  stage: string
  dueDate?: string | null
  updatedAt?: string | null
  targetIds?: string[]
  jobIds?: string[]
  hasBlockedMilestone?: boolean
  latestMilestoneFailed?: boolean
  latestMilestoneAt?: string | null
  geniusMeta?: ProjectGeniusMeta | null
  _count?: { constructs?: number; milestones?: number }
}

function parseDayMs(raw: string | null | undefined): number | null {
  if (!raw) return null
  const t = Date.parse(raw)
  return Number.isFinite(t) ? t : null
}

/** 计算单个项目的风险标签列表（按严重程度降序排列） */
export function computeProjectRisks(
  project: RiskInputProject,
  staleDaysThreshold = 7,
  nowMs = Date.now(),
): ProjectRiskItem[] {
  const risks: ProjectRiskItem[] = []
  const isClosed = project.stage === 'delivered' || project.stage === 'paused'

  // 1. 延期 / 临期预警
  if (!isClosed && project.dueDate) {
    const dueMs = parseDayMs(project.dueDate)
    if (dueMs !== null) {
      const diffDays = Math.ceil((dueMs - nowMs) / (24 * 60 * 60 * 1000))
      if (diffDays < 0) {
        risks.push({
          kind: 'overdue',
          severity: 'high',
          label: `已超期 ${Math.abs(diffDays)} 天`,
          detail: `计划交付日 ${project.dueDate} 已过`,
        })
      } else if (diffDays <= 7) {
        risks.push({
          kind: 'due_soon',
          severity: 'medium',
          label: diffDays === 0 ? '今日到期' : `${diffDays} 天内到期`,
          detail: `计划交付日 ${project.dueDate}`,
        })
      }
    }
  }

  // 2. 实验阻塞 / 最近里程碑失败
  if (!isClosed && (project.hasBlockedMilestone || project.latestMilestoneFailed)) {
    risks.push({
      kind: 'blocked',
      severity: 'high',
      label: project.hasBlockedMilestone ? '实验阻塞' : '最近实验失败',
      detail: project.hasBlockedMilestone ? '存在状态为阻塞的里程碑' : '最新实验里程碑记录为失败，需复盘调整',
    })
  }

  // 3. 停滞预警（进行中项目超过 N 天无新进展）
  if (!isClosed) {
    const candidates = [
      parseDayMs(project.geniusMeta?.lastActivityAt),
      parseDayMs(project.latestMilestoneAt),
      parseDayMs(project.updatedAt),
    ].filter((x): x is number => x !== null)
    const lastActiveMs = candidates.length > 0 ? Math.max(...candidates) : null
    if (lastActiveMs !== null) {
      const idleDays = Math.floor((nowMs - lastActiveMs) / (24 * 60 * 60 * 1000))
      if (idleDays >= staleDaysThreshold) {
        risks.push({
          kind: 'stale',
          severity: idleDays >= staleDaysThreshold * 2 ? 'high' : 'medium',
          label: `停滞 ${idleDays} 天`,
          detail: `超过 ${staleDaysThreshold} 天无实验动态或进展更新`,
        })
      }
    }
  }

  // 4. 有靶点/构建体但尚未关联任何 TargetEval 评估报告
  const hasTargets = (project.targetIds?.length ?? 0) > 0 || (project._count?.constructs ?? 0) > 0
  const hasJobs = (project.jobIds?.length ?? 0) > 0
  if (!isClosed && hasTargets && !hasJobs) {
    risks.push({
      kind: 'no_eval',
      severity: 'low',
      label: '待评估',
      detail: '项目已有靶点/构建体但尚未关联 TargetEval 可行性评估',
    })
  }

  const order = { high: 0, medium: 1, low: 2 }
  risks.sort((a, b) => order[a.severity] - order[b.severity])
  return risks
}
