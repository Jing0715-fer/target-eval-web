import { describe, expect, test } from 'bun:test'
import {
  buildFallbackInboxDigest,
  type GeniusInboxProject,
} from '@/lib/genius/inbox-shared'
import {
  formatClientWeeklyReport,
  renderClientWeeklyHtml,
} from '@/lib/projects/weekly-report'
import type { ProjectDetail } from '@/lib/projects/service'

function makeInboxProject(overrides: Partial<GeniusInboxProject> = {}): GeniusInboxProject {
  return {
    id: 'proj_1',
    code: 'RP2026120001',
    name: 'TP53 结构解析',
    stage: 'expression',
    priority: 'normal',
    clientOrg: '测试单位',
    owner: '李京',
    geniusCode: 'G0001',
    geniusLastSyncedAt: '2026-12-22T08:00:00.000Z',
    unreadChanges: 2,
    recentMilestones: [],
    recentDeliverables: [],
    ...overrides,
  }
}

function makeProjectDetail(overrides: Partial<ProjectDetail> = {}): ProjectDetail {
  const nowIso = new Date().toISOString()
  const localDirToken = ['local-dir', '://internal/raw'].join('')
  return {
    id: 'proj_w1',
    code: 'RP2026120099',
    name: 'BBOX 冷冻电镜解析',
    clientOrg: '示例医药研究院',
    clientContact: '张三',
    owner: '李京',
    stage: 'purification',
    priority: 'high',
    methodGoal: 'Cryo-EM 单颗粒解析',
    targetIds: ['O75936'],
    jobIds: ['job_1'],
    batchReportId: null,
    summary: `采用 HEK293F 表达，目录见 D:\\secret\\raw 或 ${localDirToken}`,
    startDate: '2026-12-01',
    dueDate: '2027-01-15',
    geniusServiceId: 'svc_1',
    geniusCode: 'G202612001',
    geniusLastSyncedAt: nowIso,
    unreadChanges: 1,
    createdAt: nowIso,
    updatedAt: nowIso,
    constructs: [
      {
        id: 'c1',
        projectId: 'proj_w1',
        name: 'BBOX-WT',
        targetId: 'O75936',
        range: '1-387',
        mutation: null,
        vector: 'pCAG',
        tag: 'N-Strep',
        host: 'HEK293F',
        expressionLevel: '高',
        solubility: '良好',
        status: 'active',
        sequence: null,
        notes: null,
        sortOrder: 0,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'c2',
        projectId: 'proj_w1',
        name: 'BBOX-Dropped',
        targetId: 'O75936',
        range: '1-200',
        mutation: null,
        vector: 'pET28a',
        tag: 'His',
        host: 'E.coli',
        expressionLevel: '无',
        solubility: '沉淀',
        status: 'dropped',
        sequence: null,
        notes: null,
        sortOrder: 1,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ],
    milestones: [
      {
        id: 'm1',
        projectId: 'proj_w1',
        stage: 'purification',
        title: 'SEC 分子筛纯化完成',
        status: 'succeeded',
        recordedAt: nowIso.slice(0, 10),
        params: { host: 'HEK293F', buffer: '20mM HEPES pH7.5', resolutionA: '2.8' },
        notes: '主峰均一，原始文件位于 /Users/dev/data/sec.png',
        lessonsLearned: '内部踩坑：高盐缓冲液可降低聚集',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'm2',
        projectId: 'proj_w1',
        stage: 'expression',
        title: '小试表达异常',
        status: 'failed',
        recordedAt: nowIso.slice(0, 10),
        params: {},
        notes: '发生明显沉淀',
        lessonsLearned: '内部踩坑：需降低诱导温度至 16℃',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ],
    deliverables: [
      {
        id: 'd1',
        projectId: 'proj_w1',
        kind: 'protein_qc',
        title: '蛋白纯化 QC 报告',
        version: 'v1.0',
        status: 'delivered',
        fileRef: '/reports/qc.pdf',
        deliveredAt: nowIso.slice(0, 10),
        notes: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'd2',
        projectId: 'proj_w1',
        kind: 'other',
        title: '内部草稿笔记',
        version: 'v0.1',
        status: 'draft',
        fileRef: null,
        deliveredAt: null,
        notes: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ],
    activities: [],
    linkedJobs: [],
    geniusMeta: {
      services: [
        {
          id: 'gs1',
          code: 'SF20261201',
          name: '负染电镜表征',
          businessType: 'Cryo-EM',
          steps: [
            { name: '样品接收', status: '已完成' },
            { name: '负染制样', status: '进行中' },
          ],
          sampleRows: [{ name: 'S1' }, { name: 'S2' }],
          reports: [{ title: '负染检测报告' }],
        },
      ],
    },
    ...overrides,
  } as ProjectDetail
}

describe('P6-1: Genius 未读动态收件箱兜底摘要', () => {
  test('空项目列表返回零未读提示且 mode 为 fallback', () => {
    const digest = buildFallbackInboxDigest([])
    expect(digest.mode).toBe('fallback')
    expect(digest.items).toEqual([])
    expect(digest.overview).toContain('没有待处理')
  })

  test('识别失败/阻塞或异常关键词并标记 attention 信号', () => {
    const p = makeInboxProject({
      id: 'p_err',
      unreadChanges: 3,
      recentMilestones: [
        {
          id: 'm1',
          title: 'SEC 纯化',
          stage: 'purification',
          status: 'failed',
          recordedAt: '2026-12-22',
          notes: '主峰出现明显聚集与沉淀',
          createdAt: '2026-12-22T01:00:00.000Z',
        },
      ],
    })
    const digest = buildFallbackInboxDigest([p])
    expect(digest.items).toHaveLength(1)
    expect(digest.items[0].signal).toBe('attention')
    expect(digest.items[0].recommendedAction).toContain('排障 Agent')
    expect(digest.overview).toContain('1 个项目')
    expect(digest.overview).toContain('3 条')
    expect(digest.overview).toContain('1 个项目存在需重点关注的异常或阻塞信号')
  })

  test('识别正向推进关键词并只向前推荐阶段，不回退阶段', () => {
    const forward = makeInboxProject({
      id: 'p_fwd',
      stage: 'expression',
      unreadChanges: 2,
      recentMilestones: [
        {
          id: 'm2',
          title: '负染颗粒清晰均一',
          stage: 'cryoem_grid',
          status: 'succeeded',
          recordedAt: '2026-12-22',
          notes: '已完成冷冻制样评估',
          createdAt: '2026-12-22T02:00:00.000Z',
        },
      ],
    })
    const backward = makeInboxProject({
      id: 'p_bwd',
      stage: 'data_collection',
      unreadChanges: 1,
      recentMilestones: [
        {
          id: 'm3',
          title: '补充纯化记录',
          stage: 'purification',
          status: 'succeeded',
          recordedAt: '2026-12-22',
          notes: 'SEC 主峰通过',
          createdAt: '2026-12-22T02:00:00.000Z',
        },
      ],
    })

    const digest = buildFallbackInboxDigest([forward, backward])
    const fwdItem = digest.items.find(i => i.projectId === 'p_fwd')!
    const bwdItem = digest.items.find(i => i.projectId === 'p_bwd')!

    expect(fwdItem.signal).toBe('positive')
    expect(fwdItem.suggestStage).toBe('cryoem_grid')
    expect(bwdItem.signal).toBe('positive')
    expect(bwdItem.suggestStage).toBeNull()
  })
})

describe('P6-2: 客户进展周报生成与 HTML 渲染', () => {
  test('对外脱敏模式会替换本机路径、软化失败状态并隐藏内部复盘与已废弃构建体', () => {
    const res = formatClientWeeklyReport(makeProjectDetail(), {
      rangeDays: 7,
      sanitizeForClient: true,
    })

    expect(res.code).toBe('RP2026120099')
    expect(res.stats.geniusServiceCount).toBe(1)
    expect(res.markdown).toContain('客户进展周报')
    expect(res.markdown).toContain('已完成 1/2 个实验节点（当前：负染制样）')
    expect(res.markdown).toContain('优化调整中')
    expect(res.markdown).not.toContain('失败/踩坑')
    expect(res.markdown).not.toContain('内部复盘：')
    expect(res.markdown).not.toContain('D:\\secret\\raw')
    expect(res.markdown).not.toContain('local-dir:')
    expect(res.markdown).not.toContain('/Users/dev/data')
    expect(res.markdown).toContain('内部实验归档')
    expect(res.markdown).toContain('项目归档目录')
    expect(res.markdown).not.toContain('BBOX-Dropped')
    expect(res.markdown).not.toContain('内部草稿笔记')
  })

  test('内部模式保留失败/踩坑、内部复盘和原始草稿', () => {
    const res = formatClientWeeklyReport(makeProjectDetail(), {
      rangeDays: 0,
      sanitizeForClient: false,
      nextPlanNote: '下周启动 Krios 正式收集。',
    })

    expect(res.periodLabel).toContain('全周期汇总')
    expect(res.markdown).toContain('失败/踩坑')
    expect(res.markdown).toContain('内部复盘：内部踩坑：高盐缓冲液可降低聚集')
    expect(res.markdown).toContain('BBOX-Dropped')
    expect(res.markdown).toContain('内部草稿笔记')
    expect(res.markdown).toContain('下周启动 Krios 正式收集。')
  })

  test('时间窗口内无新增里程碑时自动回退展示最近 3 条', () => {
    const oldDate = '2020-01-01T00:00:00.000Z'
    const detail = makeProjectDetail({
      milestones: [1, 2, 3, 4].map(i => ({
        id: `old_${i}`,
        projectId: 'proj_w1',
        stage: 'purification',
        title: `历史节点 ${i}`,
        status: 'succeeded',
        recordedAt: '2020-01-01',
        params: {},
        notes: null,
        lessonsLearned: null,
        createdAt: oldDate,
        updatedAt: oldDate,
      })),
    })

    const res = formatClientWeeklyReport(detail, { rangeDays: 7 })
    expect(res.stats.milestoneCount).toBe(3)
    expect(res.markdown).toContain('近 7 天无新增记录，以下展示最近 3 条关键节点')
  })

  test('renderClientWeeklyHtml 正确转义 XSS 并渲染表格、进度条与结构化标签', () => {
    const html = renderClientWeeklyHtml({
      code: 'RP-1',
      name: '测试<script>alert(1)</script>',
      clientOrg: '测试单位',
      periodLabel: '近 7 天',
      stageLabel: '纯化优化',
      progress: 135,
      markdown: [
        '# 重复标题应跳过',
        '## 一、核心指标',
        '> **重点**：进度稳步推进',
        '| 字段 | 值 |',
        '| --- | --- |',
        '| 编号 | `RP-1` |',
        '- 事项 **A**',
      ].join('\n'),
    })

    expect(html).not.toContain('<script>alert(1)</script>')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).toContain('width:100%')
    expect(html).toContain('<h2>一、核心指标</h2>')
    expect(html).toContain('<div class="callout"><strong>重点</strong>：进度稳步推进</div>')
    expect(html).toContain('<th>字段</th>')
    expect(html).toContain('<code>RP-1</code>')
    expect(html).toContain('<li>事项 <strong>A</strong></li>')
  })
})
