/**
 * 结构生物学元数据词表归一化：
 * 将 RCSB PDB 中五花八门的表达宿主与实验方法名称映射为统一标准标签，
 * 消除 "Escherichia coli BL21(DE3)" / "E. coli" / "Spodoptera frugiperda" / "Sf9" 等同名异写，
 * 支撑跨靶点准确聚合统计与筛选。
 */

export type CanonicalHost =
  | 'E. coli'
  | 'Insect (Sf9/Hi5)'
  | 'Mammalian (HEK293/CHO)'
  | 'Yeast (Pichia/S. cerevisiae)'
  | 'Cell-free'
  | 'Other'

export type CanonicalMethod = 'X-ray' | 'Cryo-EM' | 'NMR' | 'Other'

export function normalizeHostLabel(raw: string): CanonicalHost {
  const s = (raw || '').trim()
  if (!s) return 'Other'
  if (/escherichia\s*coli|\be\.?\s*coli\b|bl21|rosetta|origami|shuffl/i.test(s)) {
    return 'E. coli'
  }
  if (/spodoptera|trichoplusia|\bsf9\b|\bsf21\b|\bhi5\b|high\s*five|baculovirus|drosophila|bombyx|insect/i.test(s)) {
    return 'Insect (Sf9/Hi5)'
  }
  if (/homo\s*sapiens|hek\s*293|expi293|freestyle\s*293|gnTi|cricetulus|\bcho\b|mus\s*musculus|hela|cos-?7|mammalian|human/i.test(s)) {
    return 'Mammalian (HEK293/CHO)'
  }
  if (/pichia|komagataella|saccharomyces|schizosaccharomyces|kluyveromyces|yeast/i.test(s)) {
    return 'Yeast (Pichia/S. cerevisiae)'
  }
  if (/cell[\s-]*free|in\s+vitro\s+translation|wheat\s+germ/i.test(s)) {
    return 'Cell-free'
  }
  return 'Other'
}

export function normalizeHostOrganisms(hosts: string[]): CanonicalHost[] {
  const set = new Set<CanonicalHost>()
  for (const h of hosts) {
    if (!h || !h.trim()) continue
    set.add(normalizeHostLabel(h))
  }
  return [...set]
}

export function normalizeMethod(raw: string | null | undefined): CanonicalMethod {
  const s = (raw || '').toUpperCase()
  if (s.includes('X-RAY') || s.includes('DIFFRACTION')) return 'X-ray'
  if (s.includes('ELECTRON') || s.includes('CRYO') || s.includes('MICROSCOPY')) return 'Cryo-EM'
  if (s.includes('NMR')) return 'NMR'
  return 'Other'
}

export function medianOf(nums: number[]): number | null {
  if (nums.length === 0) return null
  const sorted = [...nums].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  const val = sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid]
  return Math.round(val * 100) / 100
}
