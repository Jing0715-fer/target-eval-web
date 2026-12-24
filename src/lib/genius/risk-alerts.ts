/**
 * Genius LIMS 增量风险预警检测与确认引擎（Phase 9B）。
 * 扫描项目绑定服务单的节点延期、交付撞期、实验异常信号与服务停滞，支持指纹去重与已阅静默。
 */
import type {
  GeniusRiskAlertKind,
  ProjectGeniusMeta,
  ProjectGeniusRiskAlert,
} from '@/lib/projects/service'

export interface GeniusRiskScanProject {
  id: string
  code: string
  name: string
  stage: string
  dueDate?: string | null
  geniusMeta?: ProjectGeniusMeta | null
}

export interface DetectGeniusRiskOptions {
  staleDaysThreshold?: number
  nowMs?: number
}

const DAY_MS = 24 * 60 * 60 * 1000

const DONE_STATUS_RE = /完成|结束|已交付|关闭|取消|done|finish|closed|cancel/i
const ANOMALY_RE = /低表达|不表达|未表达|包涵体|沉淀|聚集|降解|无颗粒|取向优势|未见晶体|失败|异常|阻塞|中止|返工|污染|failed|blocked|aggregat|precipitat|degrad|low expression/i

function parseDateMs(raw: string | null | undefined): number | null {
  if (!raw) return null
  const t = Date.parse(raw)
  return Number.isFinite(t) ? t : null
}

export function detectGeniusRiskAlerts(
  project: GeniusRiskScanProject,
  opts: DetectGeniusRiskOptions = {},
): ProjectGeniusRiskAlert[] {
  if (project.stage === 'delivered' || project.stage === 'paused') return []
  const services = project.geniusMeta?.services
  if (!Array.isArray(services) || services.length === 0) return []

  const staleDaysThreshold = Math.max(1, opts.staleDaysThreshold ?? 7)
  const nowMs = opts.nowMs ?? Date.now()
  const nowIso = new Date(nowMs).toISOString()
  const contractDueMs = parseDateMs(project.dueDate)

  const alerts: ProjectGeniusRiskAlert[] = []
  const seenKeys = new Set<string>()
  const pushAlert = (alert: ProjectGeniusRiskAlert) => {
    if (seenKeys.has(alert.alertKey)) return
    seenKeys.add(alert.alertKey)
    alerts.push(alert)
  }

  for (const svc of services) {
    const svcCode = svc.code || svc.serviceId || 'LIMS'
    const svcClosed = DONE_STATUS_RE.test(String(svc.status ?? ''))
    const nodes = Array.isArray(svc.nodes) ? svc.nodes : []
    const reports = Array.isArray(svc.reports) ? svc.reports : []
    const feeds = Array.isArray(svc.feeds) ? svc.feeds : []

    const activityTimestamps: number[] = []
    const svcUpdatedMs = parseDateMs(svc.updatedAt)
    if (svcUpdatedMs !== null) activityTimestamps.push(svcUpdatedMs)

    // 1) 节点延期 & 交付撞期 & 节点描述异常
    for (const node of nodes) {
      const nodeDone = DONE_STATUS_RE.test(String(node.status ?? ''))
      const plannedDueMs = parseDateMs(node.plannedDueDate || node.deadline)
      const actualMs = parseDateMs(node.actualDeliveredDate || node.endedAt || node.startedAt)
      if (actualMs !== null) activityTimestamps.push(actualMs)

      if (!nodeDone) {
        const variance = typeof node.varianceDays === 'number' && Number.isFinite(node.varianceDays)
          ? node.varianceDays
          : null
        const overdueDays = plannedDueMs !== null && plannedDueMs < nowMs
          ? Math.floor((nowMs - plannedDueMs) / DAY_MS)
          : 0
        const delayDays = Math.max(variance ?? 0, overdueDays)

        if (delayDays > 0) {
          pushAlert({
            alertKey: `${svc.serviceId}:${node.id}:lims_node_delayed`,
            kind: 'lims_node_delayed',
            severity: delayDays >= 3 ? 'high' : 'medium',
            serviceCode: svcCode,
            title: `节点「${node.name}」延期 ${delayDays} 天`,
            detail: `服务单 ${svcCode} 节点计划交付 ${node.plannedDueDate || node.deadline || '—'}，当前状态：${node.status || '进行中'}`,
            detectedAt: nowIso,
          })
        }

        if (contractDueMs !== null && plannedDueMs !== null && plannedDueMs > contractDueMs) {
          const collideDays = Math.ceil((plannedDueMs - contractDueMs) / DAY_MS)
          pushAlert({
            alertKey: `${svc.serviceId}:${node.id}:lims_due_collision`,
            kind: 'lims_due_collision',
            severity: 'high',
            serviceCode: svcCode,
            title: `节点「${node.name}」晚于合同交付日 ${collideDays} 天`,
            detail: `LIMS 计划 ${node.plannedDueDate || node.deadline} 晚于项目截止日 ${project.dueDate}，需评估排期风险`,
            detectedAt: nowIso,
          })
        }
      }

      const nodeText = [
        node.name,
        node.status,
        ...(Array.isArray(node.deliverables) ? node.deliverables.map(d => `${d.name} ${d.description}`) : []),
      ].join(' ')
      const hitNodeAnomaly = nodeText.match(ANOMALY_RE)
      if (hitNodeAnomaly) {
        pushAlert({
          alertKey: `${svc.serviceId}:${node.id}:lims_anomaly_report`,
          kind: 'lims_anomaly_report',
          severity: 'high',
          serviceCode: svcCode,
          title: `实验异常信号（${hitNodeAnomaly[0]}）`,
          detail: `服务单 ${svcCode} 节点「${node.name}」提及「${hitNodeAnomaly[0]}」，建议复核并评估救场方案`,
          detectedAt: nowIso,
        })
      }
    }

    // 2) 报告 / 动态中的实验异常信号
    for (const rpt of reports) {
      const rptMs = parseDateMs(rpt.deliveredAt)
      if (rptMs !== null) activityTimestamps.push(rptMs)
      const hit = `${rpt.title ?? ''} ${rpt.summary ?? ''}`.match(ANOMALY_RE)
      if (hit) {
        pushAlert({
          alertKey: `${svc.serviceId}:rpt:${rpt.id}:lims_anomaly_report`,
          kind: 'lims_anomaly_report',
          severity: 'high',
          serviceCode: svcCode,
          title: `报告异常信号（${hit[0]}）`,
          detail: `服务单 ${svcCode} 报告「${rpt.title || '实验报告'}」命中异常关键词「${hit[0]}」`,
          detectedAt: nowIso,
        })
      }
    }

    for (const feed of feeds) {
      const feedMs = parseDateMs(feed.createdAt)
      if (feedMs !== null) activityTimestamps.push(feedMs)
      const hit = String(feed.message ?? '').match(ANOMALY_RE)
      if (hit) {
        pushAlert({
          alertKey: `${svc.serviceId}:feed:${feed.id}:lims_anomaly_report`,
          kind: 'lims_anomaly_report',
          severity: 'high',
          serviceCode: svcCode,
          title: `LIMS 动态异常（${hit[0]}）`,
          detail: `${svcCode}：${String(feed.message).slice(0, 90)}`,
          detectedAt: nowIso,
        })
      }
    }

    // 3) 进行中服务单停滞检测
    if (!svcClosed) {
      const fallbackLastMs = parseDateMs(project.geniusMeta?.lastActivityAt)
      if (fallbackLastMs !== null) activityTimestamps.push(fallbackLastMs)
      if (activityTimestamps.length > 0) {
        const latestMs = Math.max(...activityTimestamps)
        const idleDays = Math.floor((nowMs - latestMs) / DAY_MS)
        if (idleDays >= staleDaysThreshold) {
          pushAlert({
            alertKey: `${svc.serviceId}:lims_stalled_service`,
            kind: 'lims_stalled_service',
            severity: idleDays >= staleDaysThreshold * 2 ? 'high' : 'medium',
            serviceCode: svcCode,
            title: `服务单 ${svcCode} 停滞 ${idleDays} 天`,
            detail: `进行中服务「${svc.name || svcCode}」已超过 ${staleDaysThreshold} 天无新节点或报告更新`,
            detectedAt: nowIso,
          })
        }
      }
    }
  }

  // 高危优先排序
  alerts.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'high' ? -1 : 1
    return a.alertKey.localeCompare(b.alertKey)
  })
  return alerts
}

/** 合并新旧告警：保留已存在告警的首次发现时间与已阅状态，移除已消除告警 */
export function mergeGeniusRiskAlerts(
  previous: ProjectGeniusRiskAlert[] | undefined,
  detected: ProjectGeniusRiskAlert[],
): {
  alerts: ProjectGeniusRiskAlert[]
  newCount: number
  unacknowledgedCount: number
} {
  const prevMap = new Map<string, ProjectGeniusRiskAlert>()
  for (const item of previous ?? []) {
    prevMap.set(item.alertKey, item)
  }

  let newCount = 0
  const merged = detected.map(item => {
    const existing = prevMap.get(item.alertKey)
    if (!existing) {
      newCount++
      return item
    }
    return {
      ...item,
      detectedAt: existing.detectedAt || item.detectedAt,
      acknowledgedAt: existing.acknowledgedAt ?? null,
    }
  })

  const unacknowledgedCount = merged.filter(a => !a.acknowledgedAt).length
  return { alerts: merged, newCount, unacknowledgedCount }
}

/** 标记指定告警或全部告警为已阅 */
export function acknowledgeGeniusRiskAlerts(
  alerts: ProjectGeniusRiskAlert[] | undefined,
  alertKeys: string[] | 'all',
  nowIso = new Date().toISOString(),
): ProjectGeniusRiskAlert[] {
  const list = Array.isArray(alerts) ? alerts : []
  if (alertKeys === 'all') {
    return list.map(a => (a.acknowledgedAt ? a : { ...a, acknowledgedAt: nowIso }))
  }
  const keySet = new Set(alertKeys)
  return list.map(a => (keySet.has(a.alertKey) && !a.acknowledgedAt ? { ...a, acknowledgedAt: nowIso } : a))
}

export const GENIUS_ALERT_KIND_LABEL: Record<GeniusRiskAlertKind, string> = {
  lims_node_delayed: '节点延期',
  lims_due_collision: '交付撞期',
  lims_anomaly_report: '实验异常',
  lims_stalled_service: '服务停滞',
}
