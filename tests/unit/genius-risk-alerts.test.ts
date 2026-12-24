import { describe, expect, test } from 'bun:test'
import {
  acknowledgeGeniusRiskAlerts,
  detectGeniusRiskAlerts,
  mergeGeniusRiskAlerts,
  type GeniusRiskScanProject,
} from '@/lib/genius/risk-alerts'

const NOW_MS = Date.parse('2026-12-23T08:00:00Z')

describe('Phase 9B: Genius LIMS 增量风险预警引擎', () => {
  test('精准识别节点延期、交付撞期、实验异常信号与服务单停滞四类风险', () => {
    const project: GeniusRiskScanProject = {
      id: 'prj_1',
      code: 'RP20261201',
      name: 'BBOX-Cryo',
      stage: 'purification',
      dueDate: '2026-12-28',
      geniusMeta: {
        lastActivityAt: '2026-12-10T08:00:00Z',
        services: [
          {
            serviceId: 'svc_1',
            orderId: 'ord_1',
            code: 'SF20261201',
            contractNo: 'CT-01',
            name: '冷冻电镜制样',
            category: 'Cryo-EM',
            status: '进行中',
            sampleCount: 1,
            nodeCount: 2,
            reportCount: 1,
            updatedAt: '2026-12-12T08:00:00Z',
            nodes: [
              {
                id: 'n_delay',
                name: '小试表达纯化',
                status: '进行中',
                cycleDescription: '7d',
                plannedDueDate: '2026-12-19',
                varianceDays: 4,
                deliverables: [],
              },
              {
                id: 'n_collide',
                name: '冷冻数据收集',
                status: '待开始',
                cycleDescription: '10d',
                plannedDueDate: '2027-01-05',
                deliverables: [],
              },
            ],
            reports: [
              {
                id: 'rpt_1',
                title: '负染表征报告（明显聚集与取向优势）',
                reportType: 'qc',
                status: 'delivered',
                version: 'v1',
                deliveredAt: '2026-12-13',
                summary: '颗粒分布不均',
                fileUrl: '',
              },
            ],
          },
        ],
      },
    }

    const alerts = detectGeniusRiskAlerts(project, { staleDaysThreshold: 7, nowMs: NOW_MS })
    const kinds = alerts.map(a => a.kind)
    expect(kinds).toContain('lims_node_delayed')
    expect(kinds).toContain('lims_due_collision')
    expect(kinds).toContain('lims_anomaly_report')
    expect(kinds).toContain('lims_stalled_service')

    const delayed = alerts.find(a => a.kind === 'lims_node_delayed')!
    expect(delayed.severity).toBe('high')
    expect(delayed.title).toContain('延期 4 天')
  })

  test('已交付或暂停项目不触发 LIMS 告警', () => {
    const delivered: GeniusRiskScanProject = {
      id: 'prj_2',
      code: 'RP20261202',
      name: 'DoneTarget',
      stage: 'delivered',
      geniusMeta: {
        services: [
          {
            serviceId: 'svc_2',
            orderId: 'ord_2',
            code: 'SF2',
            contractNo: 'CT-02',
            name: '蛋白纯化',
            category: '蛋白',
            status: '进行中',
            sampleCount: 1,
            nodeCount: 1,
            reportCount: 0,
            nodes: [
              {
                id: 'n1',
                name: '表达失败复核',
                status: '进行中',
                cycleDescription: '5d',
                plannedDueDate: '2026-12-01',
                deliverables: [],
              },
            ],
          },
        ],
      },
    }
    expect(detectGeniusRiskAlerts(delivered, { nowMs: NOW_MS })).toEqual([])
  })

  test('mergeGeniusRiskAlerts 保持去重、保留已阅静默并自动清理已消除告警', () => {
    const prev = [
      {
        alertKey: 'svc_1:n1:lims_node_delayed',
        kind: 'lims_node_delayed' as const,
        severity: 'high' as const,
        serviceCode: 'SF1',
        title: '节点延期 3 天',
        detail: 'old',
        detectedAt: '2026-12-20T00:00:00Z',
        acknowledgedAt: '2026-12-21T00:00:00Z',
      },
      {
        alertKey: 'svc_1:resolved:lims_stalled_service',
        kind: 'lims_stalled_service' as const,
        severity: 'medium' as const,
        serviceCode: 'SF1',
        title: '已消除停滞',
        detail: 'resolved',
        detectedAt: '2026-12-19T00:00:00Z',
        acknowledgedAt: null,
      },
    ]

    const detected = [
      {
        alertKey: 'svc_1:n1:lims_node_delayed',
        kind: 'lims_node_delayed' as const,
        severity: 'high' as const,
        serviceCode: 'SF1',
        title: '节点延期 4 天',
        detail: 'updated',
        detectedAt: '2026-12-23T08:00:00Z',
      },
      {
        alertKey: 'svc_1:rpt:r1:lims_anomaly_report',
        kind: 'lims_anomaly_report' as const,
        severity: 'high' as const,
        serviceCode: 'SF1',
        title: '报告异常信号（沉淀）',
        detail: 'new anomaly',
        detectedAt: '2026-12-23T08:00:00Z',
      },
    ]

    const merged = mergeGeniusRiskAlerts(prev, detected)
    expect(merged.newCount).toBe(1)
    expect(merged.alerts.length).toBe(2)
    expect(merged.unacknowledgedCount).toBe(1)

    const existing = merged.alerts.find(a => a.alertKey === 'svc_1:n1:lims_node_delayed')!
    expect(existing.detectedAt).toBe('2026-12-20T00:00:00Z')
    expect(existing.acknowledgedAt).toBe('2026-12-21T00:00:00Z')

    const ackedAll = acknowledgeGeniusRiskAlerts(merged.alerts, 'all', '2026-12-23T09:00:00Z')
    expect(ackedAll.every(a => Boolean(a.acknowledgedAt))).toBe(true)
  })
})
