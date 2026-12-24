import { describe, expect, test } from 'bun:test'
import {
  buildRescueMilestonePayload,
  inferRescueContextFromDetail,
  renderClientRescueNotice,
  sanitizeRescueTextForClient,
} from '@/lib/projects/rescue-playbook'
import type { TroubleshootPlan } from '@/lib/agent/troubleshoot-shared'

const SAMPLE_PLAN: TroubleshootPlan = {
  diagnosisSummary:
    'SEC 主峰偏向前沿且伴随空体积聚集，结合 D:\\lab\\raw\\sec_01.png 与前期已淘汰构建体记录，提示去垢剂胶束稳定性不足。',
  likelyRootCauses: [
    {
      cause: 'DDM 浓度偏高导致膜蛋白局部解折叠并聚集',
      evidence: 'SEC 图谱在 8.2 mL 空体积出现主峰',
      confidence: 'high',
    },
  ],
  immediateProtocolFixes: [
    '将纯化缓冲液替换为 0.01% LMNG + 0.001% CHS 并补充 10% 甘油',
    '降低浓缩转速并改用 100 kDa 截留超滤管，避免界面析出（参考 /working_dir/internal/sop.md）',
  ],
  rescueConstructs: [
    {
      name: 'Target-dN24-BRIL',
      range: '25-410',
      vector: 'pEG BacMam',
      tag: 'C-TwinStrep-GFP',
      host: 'HEK293F',
      changeFromPrior: '截去 N 端无序区 1-24 并引入 ICL3 BRIL 融合稳定构象',
      rationale: '降低柔性环暴露并提升分子尺寸利于 Cryo-EM 对齐',
    },
  ],
  referencedLessons: [],
}

describe('rescue-playbook (Phase 12A)', () => {
  test('从 LIMS 异常告警与失败里程碑自动推断故障类型并提取待消警 keys', () => {
    const ctx = inferRescueContextFromDetail({
      id: 'proj_1',
      code: 'PRJ-2026-018',
      name: 'SLC 转运体冷冻电镜解析',
      stage: 'purification',
      owner: '李静',
      geniusMeta: {
        riskAlerts: [
          {
            alertKey: 'alert_sec_agg',
            kind: 'lims_anomaly_report',
            severity: 'high',
            serviceCode: 'SVC-01',
            title: 'SEC 异常报告：主峰聚集',
            detail: '分子筛出现明显空体积聚集，需立即调整去垢剂体系',
            detectedAt: '2026-12-20T08:00:00Z',
          },
          {
            alertKey: 'alert_acked',
            kind: 'lims_stalled_service',
            severity: 'medium',
            serviceCode: 'SVC-01',
            title: '旧停滞告警',
            detail: '已处理',
            detectedAt: '2026-12-10T08:00:00Z',
            acknowledgedAt: '2026-12-11T08:00:00Z',
          },
        ],
      },
      milestones: [
        {
          title: 'SEC 纯化验证',
          status: 'failed',
          notes: '8.2 mL 空体积聚集明显',
        },
      ],
      constructs: [
        { name: 'WT-FL', status: 'dropped', notes: '全长易聚集' },
      ],
    })

    expect(ctx.recommendedSymptom).toBe('aggregation')
    expect(ctx.alertKeys).toContain('alert_sec_agg')
    expect(ctx.alertKeys).not.toContain('alert_acked')
    expect(ctx.failedMilestoneCount).toBe(1)
    expect(ctx.droppedConstructCount).toBe(1)
    expect(ctx.hasUrgentRisk).toBe(true)
    expect(ctx.suggestedDescription).toContain('SEC 异常报告')
    expect(ctx.suggestedDescription).toContain('WT-FL')
  })

  test('将救场方案转换为标准实验里程碑载荷', () => {
    const milestone = buildRescueMilestonePayload({
      symptom: 'aggregation',
      plan: SAMPLE_PLAN,
      owner: '李静',
      today: '2026-12-24',
    })

    expect(milestone.stage).toBe('purification')
    expect(milestone.status).toBe('in_progress')
    expect(milestone.title).toContain('[救场方案]')
    expect(milestone.title).toContain('SEC 聚集')
    expect(milestone.notes).toContain('0.01% LMNG')
    expect(milestone.lessonsLearned).toContain('[HIGH]')
    expect(milestone.recordedAt).toBe('2026-12-24')
  })

  test('客户脱敏沟通草稿严格剥离本机路径与内部敏感词并支持邮件/微信双格式', () => {
    const clean = sanitizeRescueTextForClient(
      '参考 D:\\lab\\sec.png 和 /working_dir/test.md，[草稿]彻底失败且已淘汰构建体踩坑记录',
    )
    expect(clean).not.toContain('D:\\lab\\sec.png')
    expect(clean).not.toContain('/working_dir/test.md')
    expect(clean).not.toContain('[草稿]')
    expect(clean).not.toContain('踩坑')
    expect(clean).not.toContain('彻底失败')

    const email = renderClientRescueNotice(
      { code: 'PRJ-2026-018', name: 'SLC 转运体项目', clientOrg: '恒瑞医药' },
      SAMPLE_PLAN,
      'aggregation',
      { channel: 'email' },
    )
    expect(email.subject).toContain('PRJ-2026-018')
    expect(email.body).toContain('恒瑞医药 项目组老师')
    expect(email.body).not.toContain('D:\\lab\\raw\\sec_01.png')
    expect(email.body).not.toContain('/working_dir/internal/sop.md')
    expect(email.body).toContain('1 套优化构建体')

    const wechat = renderClientRescueNotice(
      { code: 'PRJ-2026-018', name: 'SLC 转运体项目', clientOrg: '恒瑞医药' },
      SAMPLE_PLAN,
      'aggregation',
      { channel: 'wechat', maskClientOrg: true },
    )
    expect(wechat.body).not.toContain('恒瑞医药')
    expect(wechat.body).toContain('0.01% LMNG')
  })
})
