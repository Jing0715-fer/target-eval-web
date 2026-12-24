/**
 * 前端项目详情子面板轻量级 SWR 内存缓存：
 * 避免切换标签或来回切换项目时重复请求 /decision-replay、/retrospective、/similar、/outcomes、/api/genius/report。
 */

interface CacheEntry<T> {
  data: T
  ts: number
}

const MAX_ENTRIES = 120
const store = new Map<string, CacheEntry<unknown>>()

export function getSubpanelCache<T>(key: string, ttlMs = 60_000): { data: T; fresh: boolean } | null {
  const hit = store.get(key)
  if (!hit) return null
  const age = Date.now() - hit.ts
  if (age > ttlMs * 5) {
    store.delete(key)
    return null
  }
  return { data: hit.data as T, fresh: age <= ttlMs }
}

export function setSubpanelCache<T>(key: string, data: T): void {
  if (store.size >= MAX_ENTRIES) {
    const oldest = store.keys().next().value
    if (oldest) store.delete(oldest)
  }
  store.set(key, { data, ts: Date.now() })
}

export function invalidateSubpanelCachePrefix(prefix: string): void {
  for (const k of store.keys()) {
    if (k.startsWith(prefix)) store.delete(k)
  }
}
