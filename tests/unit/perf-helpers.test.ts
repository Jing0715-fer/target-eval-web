import { describe, expect, it } from 'bun:test'
import { mapWithConcurrency } from '@/lib/genius/client'
import {
  getSubpanelCache,
  invalidateSubpanelCachePrefix,
  setSubpanelCache,
} from '@/components/projects/detail-subpanel-cache'

describe('Performance helpers: mapWithConcurrency & subpanel SWR cache', () => {
  it('mapWithConcurrency preserves input ordering and enforces concurrency limit', async () => {
    let active = 0
    let maxActive = 0
    const inputs = [1, 2, 3, 4, 5, 6, 7, 8]

    const outputs = await mapWithConcurrency(inputs, 3, async (n, idx) => {
      active++
      maxActive = Math.max(maxActive, active)
      await new Promise(resolve => setTimeout(resolve, (inputs.length - idx) * 4))
      active--
      return n * 10
    })

    expect(outputs).toEqual([10, 20, 30, 40, 50, 60, 70, 80])
    expect(maxActive).toBeLessThanOrEqual(3)
    expect(maxActive).toBeGreaterThanOrEqual(2)
  })

  it('mapWithConcurrency handles empty arrays without spawning workers', async () => {
    const res = await mapWithConcurrency([], 4, async () => 1)
    expect(res).toEqual([])
  })

  it('subpanel SWR cache stores, serves fresh hits, and invalidates by prefix', () => {
    setSubpanelCache('outcomes:prj-1:t1', { count: 2 })
    setSubpanelCache('outcomes:prj-2:t1', { count: 5 })

    const hit1 = getSubpanelCache<{ count: number }>('outcomes:prj-1:t1', 60_000)
    expect(hit1?.fresh).toBe(true)
    expect(hit1?.data.count).toBe(2)

    invalidateSubpanelCachePrefix('outcomes:prj-1:')
    expect(getSubpanelCache('outcomes:prj-1:t1', 60_000)).toBeNull()
    expect(getSubpanelCache<{ count: number }>('outcomes:prj-2:t1', 60_000)?.data.count).toBe(5)
  })
})
