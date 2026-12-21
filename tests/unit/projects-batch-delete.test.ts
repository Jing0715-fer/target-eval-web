import { describe, expect, it } from 'bun:test'
import { normalizeBatchProjectIds } from '@/lib/projects/service'
import { canDeleteProject } from '@/lib/projects/role'

describe('批量删除项目：ID 归一化与权限校验', () => {
  it('去重、去除空白、过滤非法值并限制单次最多 100 条', () => {
    expect(normalizeBatchProjectIds(null)).toEqual([])
    expect(normalizeBatchProjectIds([' p1 ', '', 'p2', 'p1', 123, '  '])).toEqual(['p1', 'p2'])

    const huge = Array.from({ length: 130 }, (_, i) => `proj_${i}`)
    const out = normalizeBatchProjectIds(huge)
    expect(out.length).toBe(100)
    expect(out[0]).toBe('proj_0')
    expect(out[99]).toBe('proj_99')
  })

  it('仅管理员角色允许删除项目', () => {
    expect(canDeleteProject('admin')).toBe(true)
    expect(canDeleteProject('pm')).toBe(false)
    expect(canDeleteProject('researcher')).toBe(false)
  })
})
