/**
 * P8-3 隔离临时 SQLite 集成测试
 * 必须通过 `bun run test:integration`（scripts/run-integration-tests.mjs）运行，
 * 以避免触碰本地生产数据库 db/*.db。
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { db } from '@/lib/db'
import { ensureKbSchema } from '@/lib/kb/schema-init'
import { linkJobsToProject, updateProjectsBatch } from '@/lib/projects/service'
import { POST as inboxPost } from '@/app/api/genius/inbox/route'
import { POST as reportPost } from '@/app/api/projects/[id]/report/route'

const isIsolatedDb =
  Boolean(process.env.DATABASE_URL?.includes('target-eval-it-')) &&
  process.env.NODE_ENV === 'test'

const suite = isIsolatedDb ? describe : describe.skip

suite('isolated SQLite integration workflows (P8-3)', () => {
  afterAll(async () => {
    await db.$disconnect()
  })

  it('linkJobsToProject batches valid jobs, ignores missing ones, and is idempotent', async () => {
    await ensureKbSchema()

    const project = await db.project.create({
      data: {
        code: 'IT-LINK-001',
        name: '批量关联集成测试项目',
        stage: 'evaluating',
        priority: 'normal',
      },
    })

    const jobA = await db.evaluationJob.create({
      data: { status: 'done', mode: 'uniprot', title: 'Target A', uniprotId: 'P00001' },
    })
    const jobB = await db.evaluationJob.create({
      data: { status: 'done', mode: 'uniprot', title: 'Target B', uniprotId: 'P00002' },
    })

    const first = await linkJobsToProject(project.id, [jobA.id, jobB.id, 'non-existent-job'])
    expect(first).not.toBeNull()
    expect(first?.linkedCount).toBe(2)
    expect(first?.skippedCount).toBe(0)
    expect(first?.project.jobIds).toContain(jobA.id)
    expect(first?.project.jobIds).toContain(jobB.id)
    expect(first?.project.targetIds).toEqual(expect.arrayContaining(['P00001', 'P00002']))

    const second = await linkJobsToProject(project.id, [jobA.id, jobB.id])
    expect(second?.linkedCount).toBe(0)
    expect(second?.skippedCount).toBe(2)
  })

  it('updateProjectsBatch updates stage, owner, priority and sets deliveredAt', async () => {
    await ensureKbSchema()

    const p1 = await db.project.create({
      data: { code: 'IT-BATCH-001', name: '批量修改项目 1', stage: 'expression', priority: 'normal', owner: '张三' },
    })
    const p2 = await db.project.create({
      data: { code: 'IT-BATCH-002', name: '批量修改项目 2', stage: 'purification', priority: 'low', owner: '李四' },
    })

    const res = await updateProjectsBatch(
      [p1.id, p2.id, 'missing-project-id'],
      { stage: 'delivered', owner: '王五', priority: 'high' },
      '集成测试管理员',
    )

    expect(res.updatedCount).toBe(2)
    expect(res.notFoundIds).toEqual(['missing-project-id'])

    const updated1 = await db.project.findUnique({ where: { id: p1.id } })
    expect(updated1?.stage).toBe('delivered')
    expect(updated1?.owner).toBe('王五')
    expect(updated1?.priority).toBe('high')
    expect(Boolean(updated1?.deliveredAt)).toBe(true)

    const activities = await db.projectActivity.findMany({ where: { projectId: p1.id } })
    expect(activities.some(a => a.detail.includes('批量修改'))).toBe(true)
  })

  it('POST /api/genius/inbox mark_read clears selected projects then all remaining', async () => {
    await ensureKbSchema()

    const p1 = await db.project.create({
      data: { code: 'IT-INBOX-001', name: '收件箱测试 1', stage: 'evaluating', priority: 'normal', unreadChanges: 3 },
    })
    const p2 = await db.project.create({
      data: { code: 'IT-INBOX-002', name: '收件箱测试 2', stage: 'evaluating', priority: 'normal', unreadChanges: 2 },
    })

    const req1 = new Request('http://localhost/api/genius/inbox', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'mark_read', projectIds: [p1.id] }),
    })
    const data1 = await (await inboxPost(req1)).json()
    expect(data1.ok).toBe(true)
    expect(data1.clearedCount).toBe(1)

    const after1 = await db.project.findUnique({ where: { id: p1.id } })
    const other1 = await db.project.findUnique({ where: { id: p2.id } })
    expect(after1?.unreadChanges).toBe(0)
    expect(other1?.unreadChanges).toBe(2)

    const req2 = new Request('http://localhost/api/genius/inbox', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'mark_read', all: true }),
    })
    const data2 = await (await inboxPost(req2)).json()
    expect(data2.ok).toBe(true)
    expect(data2.totalUnread).toBe(0)
  })

  it('POST /api/projects/[id]/report publish_deliverable persists deliverable and activity', async () => {
    await ensureKbSchema()

    const project = await db.project.create({
      data: { code: 'IT-REP-001', name: '周报归档测试项目', stage: 'purification', priority: 'normal' },
    })

    const req = new Request(`http://localhost/api/projects/${project.id}/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'publish_deliverable',
        title: '第 12 周客户进展周报',
        periodLabel: '2026-W51',
        markdown: '# 进展汇报\n\n- 完成亲和纯化',
      }),
    })
    const res = await reportPost(req, { params: Promise.resolve({ id: project.id }) })
    expect(res.status).toBe(200)
    const data = await res.json()
    expect(data.ok).toBe(true)
    expect(data.deliverable?.title).toBe('第 12 周客户进展周报')

    const rows = await db.projectDeliverable.findMany({ where: { projectId: project.id } })
    expect(rows.length).toBe(1)
    expect(rows[0]?.status).toBe('ready')
  })
})
