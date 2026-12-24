import { describe, expect, it } from 'bun:test'
import {
  buildProjectDecisionReplay,
  decisionReplayToMarkdown,
  type DecisionReplayInput,
} from '@/lib/projects/decision-replay'

describe('buildProjectDecisionReplay & decisionReplayToMarkdown', () => {
  const sampleInput: DecisionReplayInput = {
    id: 'prj_replay_1',
    code: 'PRJ-2026-042',
    geniusCode: 'G-2026-042',
    name: 'TRPV1 Membrane Complex',
    stage: 'structure_solved',
    owner: '张工',
    methodGoal: 'Cryo-EM',
    targetIds: ['Q8NER1'],
    linkedJobs: [
      {
        id: 'job_1',
        title: 'TRPV1 可行性评估',
        uniprotId: 'Q8NER1',
        status: 'done',
        createdAt: '2026-10-01T08:00:00.000Z',
        overallScore: 76,
        cryoemScore: 79,
        overallRating: '中高可行',
      },
    ],
    constructs: [
      {
        id: 'cst_1',
        name: 'TRPV1-FL',
        host: 'Sf9',
        vector: 'pFastBac',
        mutation: 'WT',
        status: 'eliminated',
        expressionLevel: '极低',
        solubility: '聚集',
        notes: 'Sf9 表达聚集严重',
        updatedAt: '2026-10-10T08:00:00.000Z',
      },
    ],
    milestones: [
      {
        id: 'ms_1',
        stage: 'cryo_screen',
        title: '首批冷冻筛样',
        status: 'failed',
        owner: '张工',
        params: { host: 'HEK293F', detergent: 'DDM', gridType: 'Quantifoil R1.2/1.3' },
        notes: '颗粒聚集，原始路径 local-dir://share/cryo/run1',
        lessonsLearned: 'DDM 体系不稳定，建议切换 GDN',
        recordedAt: '2026-10-20',
      },
      {
        id: 'ms_2',
        stage: 'data_collection',
        title: '换用 GDN 复筛与高分辨收集',
        status: 'succeeded',
        owner: '李工',
        params: { host: 'HEK293F', detergent: 'GDN', gridType: 'Quantifoil R1.2/1.3', resolutionA: 2.7 },
        notes: '颗粒均一，最终解析 2.7 Å',
        lessonsLearned: '切换 GDN 后消除聚集',
        recordedAt: '2026-11-05',
      },
    ],
    deliverables: [
      {
        id: 'del_1',
        kind: 'map_model',
        title: '2.7 Å 最终电镜密度图与原子模型',
        version: 'v1.0',
        status: 'delivered',
        notes: '已交付客户验收',
        deliveredAt: '2026-11-12',
      },
    ],
  }

  it('detects detergent parameter pivots and builds ordered causal chain', () => {
    const replay = buildProjectDecisionReplay(sampleInput, { generatedAt: '2026-12-24T10:00:00.000Z' })

    expect(replay.stats.totalNodes).toBe(5)
    expect(replay.stats.pivotCount).toBe(1)
    expect(replay.stats.bestResolutionA).toBe(2.7)
    expect(replay.parameterPivots[0]).toMatchObject({
      field: 'detergent',
      from: 'DDM',
      to: 'GDN',
    })
    expect(replay.nodes.map(n => n.kind)).toEqual([
      'eval_prediction',
      'blocker',
      'blocker',
      'breakthrough',
      'delivery',
    ])
    expect(replay.handoverBrief).toContain('DDM → GDN')
    expect(replay.handoverBrief).toContain('2.7 Å')
  })

  it('redacts internal owners and local-dir paths in clientSafe Markdown export', () => {
    const replay = buildProjectDecisionReplay(sampleInput, { generatedAt: '2026-12-24T10:00:00.000Z' })
    const internalMd = decisionReplayToMarkdown(replay, { clientSafe: false })
    const clientMd = decisionReplayToMarkdown(replay, { clientSafe: true })

    expect(internalMd).toContain('负责：张工')
    expect(clientMd).not.toContain('负责：张工')
    expect(clientMd).not.toContain('local-dir://')
    expect(clientMd).toContain('DDM → GDN')
    expect(clientMd).toContain('2.7 Å')
  })
})
