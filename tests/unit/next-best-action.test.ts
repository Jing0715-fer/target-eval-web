import { describe, expect, test } from 'bun:test'
import {
  evaluateProjectNextBestActions,
  renderRescueRecoveryClientNotice,
  type NextBestActionInput,
} from '@/lib/projects/next-best-action'

const NOW = new Date('2026-12-24T10:00:00Z')

const BASE_PROJECT: NextBestActionInput = {
  id: 'proj_nba_1',
  code: 'PRJ-2026-042',
  name: 'GPCR 复合物冷冻电镜解析',
  stage: 'purification',
  clientOrg: '恒瑞医药',
  owner: '李静',
  constructs: [{ name: 'GPCR-dN18', status: 'selected', notes: null }],
  milestones: [
    {
      id: 'ms_1',
      title: '亲和+SEC 纯化',
      status: 'succeeded',
      recordedAt: '2026-12-22',
    },
  ],
  deliverables: [],
  activities: [],
}

describe('next-best-action (Phase 13A)', () => {
  test('高危 LIMS 风险优先级最高，排在周报提醒之前并自动带入推荐故障类型', () => {
    const res = evaluateProjectNextBestActions(
      {
        ...BASE_PROJECT,
        geniusMeta: {
          riskAlerts: [
            {
              alertKey: 'risk_agg_01',
              kind: 'lims_anomaly_report',
              severity: 'high',
              serviceCode: 'SVC-09',
              title: 'SEC 主峰空体积聚集异常',
              detail: '分子筛出现聚集峰，需更换去垢剂体系',
              detectedAt: '2026-12-23T09:00:00Z',
            },
          ],
        },
      },
      { now: NOW },
    )

    expect(res.primary?.kind).toBe('lims_rescue_needed')
    expect(res.primary?.priority).toBe('critical')
    expect(res.primary?.meta?.symptom).toBe('aggregation')
    expect(res.secondary?.kind).toBe('weekly_report_reminder')
  })

  test('交付物齐全且无未消警风险时触发一键打包建议，7 天内已打包则自动冷却静默', () => {
    const readyInput: NextBestActionInput = {
      ...BASE_PROJECT,
      stage: 'structure_solved',
      deliverables: [
        { id: 'd1', title: '最终原子模型与图谱', status: 'ready', kind: 'model_pdb_mrc' },
      ],
    }

    const first = evaluateProjectNextBestActions(readyInput, { now: NOW })
    expect(first.primary?.kind).toBe('delivery_bundle_ready')
    expect(first.primary?.meta?.readinessScore).toBe(100)

    const cooledDown = evaluateProjectNextBestActions(
      {
        ...readyInput,
        activities: [
          {
            action: 'deliverable_created',
            detail: '导出一键项目交付包「PRJ-2026-042.zip」',
            createdAt: '2026-12-22T12:00:00Z',
          },
        ],
      },
      { now: NOW },
    )
    expect(cooledDown.all.some(a => a.kind === 'delivery_bundle_ready')).toBe(false)
  })

  test('救场里程碑成功后触发经验沉淀建议，支持 dismissedIds 过滤与客户喜报脱敏生成', () => {
    const input: NextBestActionInput = {
      ...BASE_PROJECT,
      milestones: [
        {
          id: 'ms_rescue_1',
          title: '[救场方案] SEC 聚集 / 空体积 — 工艺优化与二轮验证',
          status: 'succeeded',
          recordedAt: '2026-12-23',
        },
      ],
    }

    const res = evaluateProjectNextBestActions(input, { now: NOW })
    expect(res.primary?.kind).toBe('rescue_succeeded_retrospective')
    expect(res.primary?.meta?.milestoneId).toBe('ms_rescue_1')

    const dismissed = evaluateProjectNextBestActions(input, {
      now: NOW,
      dismissedIds: [res.primary!.id],
    })
    expect(dismissed.suppressedCount).toBe(1)
    expect(dismissed.primary?.kind).toBe('weekly_report_reminder')

    const notice = renderRescueRecoveryClientNotice(
      { code: 'PRJ-2026-042', name: 'GPCR 复合物项目', clientOrg: '恒瑞医药' },
      '[救场方案] SEC 聚集优化',
      '切换 LMNG 后均一性达标（详见 D:\\lab\\raw\\sec.png）',
    )
    expect(notice).toContain('恒瑞医药 项目组老师')
    expect(notice).not.toContain('D:\\lab\\raw\\sec.png')
    expect(notice).not.toContain('[救场方案]')
  })
})
