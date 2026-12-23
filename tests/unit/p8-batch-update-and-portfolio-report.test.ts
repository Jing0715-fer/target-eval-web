import { describe, expect, it } from 'bun:test'
import { POST as batchUpdatePost } from '@/app/api/projects/batch-update/route'
import { normalizeBatchProjectPatch, type ProjectDetail } from '@/lib/projects/service'
import {
  formatPortfolioWeeklyReport,
  renderPortfolioWeeklyHtml,
} from '@/lib/projects/portfolio-weekly-report'

function makeDetail(overrides: Partial<ProjectDetail>): ProjectDetail {
  return {
    id: overrides.id ?? 'p1',
    code: overrides.code ?? 'PRJ-001',
    geniusCode: overrides.geniusCode ?? null,
    geniusServiceId: overrides.geniusServiceId ?? null,
    geniusOrderId: overrides.geniusOrderId ?? null,
    name: overrides.name ?? '测试靶点项目',
    clientOrg: overrides.clientOrg ?? '示例生物',
    clientContact: overrides.clientContact ?? null,
    owner: overrides.owner ?? '李京',
    stage: overrides.stage ?? 'expression',
    priority: overrides.priority ?? 'normal',
    methodGoal: overrides.methodGoal ?? 'Cryo-EM',
    targetIds: overrides.targetIds ?? ['P12345'],
    jobIds: overrides.jobIds ?? [],
    summary: overrides.summary ?? null,
    startDate: overrides.startDate ?? '2026-12-01',
    dueDate: overrides.dueDate ?? '2026-12-30',
    deliveredAt: overrides.deliveredAt ?? null,
    shareToken: null,
    hasSharePasscode: false,
    shareExpiresAt: null,
    createdAt: overrides.createdAt ?? '2026-12-01T00:00:00.000Z',
    updatedAt: overrides.updatedAt ?? '2026-12-22T00:00:00.000Z',
    constructs: overrides.constructs ?? [],
    milestones: overrides.milestones ?? [],
    deliverables: overrides.deliverables ?? [],
    activities: overrides.activities ?? [],
    leadMeta: overrides.leadMeta ?? null,
    geniusMeta: overrides.geniusMeta ?? null,
    unreadChangeCount: 0,
    lastGeniusSyncAt: null,
  } as ProjectDetail
}

describe('normalizeBatchProjectPatch', () => {
  it('accepts valid stage, owner, and priority while ignoring invalid values', () => {
    const patch = normalizeBatchProjectPatch({
      stage: 'purification',
      owner: '  王世甜  ',
      priority: 'high',
    })
    expect(patch).toEqual({
      stage: 'purification',
      owner: '王世甜',
      priority: 'high',
    })

    const bad = normalizeBatchProjectPatch({
      stage: 'not_a_stage',
      priority: 'urgent',
    })
    expect(bad).toEqual({})
  })

  it('normalizes blank owner string to null', () => {
    expect(normalizeBatchProjectPatch({ owner: '   ' })).toEqual({ owner: null })
  })
})

describe('POST /api/projects/batch-update validation', () => {
  it('rejects researcher or missing role with 403', async () => {
    const req1 = new Request('http://localhost/api/projects/batch-update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-project-role': 'researcher' },
      body: JSON.stringify({ ids: ['p1'], patch: { priority: 'high' } }),
    })
    const res1 = await batchUpdatePost(req1)
    expect(res1.status).toBe(403)

    const req2 = new Request('http://localhost/api/projects/batch-update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: ['p1'], patch: { priority: 'high' } }),
    })
    const res2 = await batchUpdatePost(req2)
    expect(res2.status).toBe(403)
  })

  it('rejects empty ids or empty patch with 400 for pm/admin', async () => {
    const emptyIdsReq = new Request('http://localhost/api/projects/batch-update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-project-role': 'pm' },
      body: JSON.stringify({ ids: [], patch: { priority: 'high' } }),
    })
    expect((await batchUpdatePost(emptyIdsReq)).status).toBe(400)

    const emptyPatchReq = new Request('http://localhost/api/projects/batch-update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-project-role': 'admin' },
      body: JSON.stringify({ ids: ['p1'], patch: { stage: 'invalid' } }),
    })
    expect((await batchUpdatePost(emptyPatchReq)).status).toBe(400)
  })
})

describe('portfolio weekly report', () => {
  it('aggregates stats, stage breakdown, owner breakdown, and respects sanitize mode', () => {
    const nowIso = new Date().toISOString()
    const projects: ProjectDetail[] = [
      makeDetail({
        id: 'p1',
        code: 'PRJ-001',
        name: 'GPCR <A>',
        owner: '李京',
        stage: 'purification',
        priority: 'high',
        milestones: [
          {
            id: 'm1',
            projectId: 'p1',
            stage: 'purification',
            title: 'SEC 主峰不均一',
            status: 'failed',
            params: {},
            notes: null,
            recordedAt: nowIso.slice(0, 10),
            createdAt: nowIso,
          } as ProjectDetail['milestones'][number],
        ],
        deliverables: [
          { id: 'd1', status: 'accepted' } as ProjectDetail['deliverables'][number],
          { id: 'd2', status: 'draft' } as ProjectDetail['deliverables'][number],
        ],
      }),
      makeDetail({
        id: 'p2',
        code: 'PRJ-002',
        name: 'Kinase B',
        owner: '王世甜',
        stage: 'delivered',
        priority: 'normal',
        milestones: [],
        deliverables: [
          { id: 'd3', status: 'delivered' } as ProjectDetail['deliverables'][number],
        ],
      }),
    ]

    const clientReport = formatPortfolioWeeklyReport(projects, { rangeDays: 7, sanitizeForClient: true })
    expect(clientReport.stats.projectCount).toBe(2)
    expect(clientReport.stats.activeCount).toBe(1)
    expect(clientReport.stats.deliveredCount).toBe(1)
    expect(clientReport.stats.highPriorityCount).toBe(1)
    expect(clientReport.stats.avgProgress).toBe(80)
    expect(clientReport.stats.milestoneCountInWindow).toBe(1)
    expect(clientReport.stats.deliverableAcceptedCount).toBe(2)
    expect(clientReport.stats.deliverableTotalCount).toBe(3)
    expect(clientReport.stats.riskProjectCount).toBe(1)
    expect(clientReport.markdown).toContain('优化调整中')
    expect(clientReport.markdown).not.toContain('失败/踩坑')

    const internalReport = formatPortfolioWeeklyReport(projects, { rangeDays: 7, sanitizeForClient: false })
    expect(internalReport.markdown).toContain('失败/踩坑')

    const html = renderPortfolioWeeklyHtml(clientReport)
    expect(html).toContain('<!DOCTYPE html>')
    expect(html).toContain('PORTFOLIO')
    expect(html).toContain('&lt;A&gt;')
  })
})
