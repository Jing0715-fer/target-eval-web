import { describe, expect, test } from 'bun:test'
import { POST as linkPost, DELETE as linkDelete } from '@/app/api/projects/[id]/links/route'
import {
  buildLinkedProjectsByBatchId,
  buildLinkedProjectsByJobId,
} from '@/lib/projects/linked-badges'

describe('P7-2 / P6-3: 项目关联评估任务 API 参数校验回归', () => {
  const ctx = { params: Promise.resolve({ id: 'proj_test' }) }

  test('POST 空请求体或缺少关联目标时返回 400', async () => {
    const req = new Request('http://localhost/api/projects/proj_test/links', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    const res = await linkPost(req, ctx)
    expect(res.status).toBe(400)
    const json = await res.json() as { ok: boolean; error?: string }
    expect(json.ok).toBe(false)
    expect(json.error).toBeTruthy()
  })

  test('POST jobIds 仅包含空白或非法元素时返回 400', async () => {
    const req = new Request('http://localhost/api/projects/proj_test/links', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jobIds: ['   ', '', 123, null] }),
    })
    const res = await linkPost(req, ctx)
    expect(res.status).toBe(400)
    const json = await res.json() as { ok: boolean }
    expect(json.ok).toBe(false)
  })

  test('DELETE 缺少 jobId 查询参数时返回 400', async () => {
    const req = new Request('http://localhost/api/projects/proj_test/links', {
      method: 'DELETE',
    })
    const res = await linkDelete(req, ctx)
    expect(res.status).toBe(400)
    const json = await res.json() as { ok: boolean; error?: string }
    expect(json.ok).toBe(false)
    expect(json.error).toContain('jobId')
  })
})

describe('P6-3: linkedProjects 反向关联徽标纯函数映射', () => {
  test('buildLinkedProjectsByJobId 正确映射、去重、过滤目标集合并容错畸形 JSON', () => {
    const map = buildLinkedProjectsByJobId(
      [
        {
          id: 'p1',
          code: 'RP-1',
          name: '项目一',
          stage: 'expression',
          jobIdsJson: JSON.stringify(['j1', 'j1', 'j2', 'j_other', 123, '  ']),
        },
        {
          id: 'p2',
          code: 'RP-2',
          name: '项目二',
          stage: 'purification',
          jobIdsJson: JSON.stringify([' j2 ']),
        },
        {
          id: 'p3',
          code: 'RP-3',
          name: '畸形数据',
          stage: 'lead',
          jobIdsJson: '{not-valid-json',
        },
        {
          id: 'p4',
          code: 'RP-4',
          name: '非数组 JSON',
          stage: 'lead',
          jobIdsJson: '{"id":"j1"}',
        },
        {
          id: 'p5',
          code: 'RP-5',
          name: '空值',
          stage: 'lead',
          jobIdsJson: null,
        },
      ],
      ['j1', 'j2'],
    )

    expect(map.get('j1')).toEqual([
      { id: 'p1', code: 'RP-1', name: '项目一', stage: 'expression' },
    ])
    expect(map.get('j2')).toEqual([
      { id: 'p1', code: 'RP-1', name: '项目一', stage: 'expression' },
      { id: 'p2', code: 'RP-2', name: '项目二', stage: 'purification' },
    ])
    expect(map.has('j_other')).toBe(false)
  })

  test('buildLinkedProjectsByJobId 在目标集合为空或项目为空时直接返回空 Map', () => {
    expect(buildLinkedProjectsByJobId([], ['j1']).size).toBe(0)
    expect(
      buildLinkedProjectsByJobId(
        [{ id: 'p1', code: 'RP-1', name: '项目一', stage: 'lead', jobIdsJson: '["j1"]' }],
        [],
      ).size,
    ).toBe(0)
  })

  test('buildLinkedProjectsByBatchId 正确映射、去重并支持可选目标过滤', () => {
    const rows = [
      { id: 'p1', code: 'RP-1', name: '项目一', stage: 'evaluating', batchReportId: 'b1' },
      { id: 'p1', code: 'RP-1', name: '项目一', stage: 'evaluating', batchReportId: 'b1' },
      { id: 'p2', code: 'RP-2', name: '项目二', stage: 'delivered', batchReportId: 'b1' },
      { id: 'p3', code: 'RP-3', name: '项目三', stage: 'lead', batchReportId: 'b2' },
      { id: 'p4', code: 'RP-4', name: '无合并报告', stage: 'lead', batchReportId: null },
      { id: 'p5', code: 'RP-5', name: '空白编号', stage: 'lead', batchReportId: '   ' },
    ]

    const filtered = buildLinkedProjectsByBatchId(rows, ['b1'])
    expect(filtered.get('b1')).toEqual([
      { id: 'p1', code: 'RP-1', name: '项目一', stage: 'evaluating' },
      { id: 'p2', code: 'RP-2', name: '项目二', stage: 'delivered' },
    ])
    expect(filtered.has('b2')).toBe(false)

    const all = buildLinkedProjectsByBatchId(rows)
    expect(all.get('b2')).toEqual([
      { id: 'p3', code: 'RP-3', name: '项目三', stage: 'lead' },
    ])
    expect(buildLinkedProjectsByBatchId(rows, []).size).toBe(0)
  })
})
