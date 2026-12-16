import { describe, expect, test } from 'bun:test'
import {
  hostToPreset,
  normalizeHostLabel,
  parsePdbChainRange,
  sliceSeq,
} from '@/lib/projects/eval-to-constructs'

describe('eval-to-constructs helpers', () => {
  test('normalizeHostLabel maps common expression hosts consistently', () => {
    expect(normalizeHostLabel('Homo sapiens HEK293F')).toBe('HEK293F')
    expect(normalizeHostLabel('Expi293F cells')).toBe('HEK293F')
    expect(normalizeHostLabel('Spodoptera frugiperda Sf9')).toBe('Sf9')
    expect(normalizeHostLabel('Escherichia coli BL21(DE3)')).toBe('E. coli BL21(DE3)')
    expect(normalizeHostLabel('Pichia pastoris')).toBe('Pichia pastoris')
    expect(normalizeHostLabel('unknown-system')).toBeNull()
  })

  test('hostToPreset picks membrane-appropriate vectors and tags', () => {
    const memHek = hostToPreset('HEK293F', true)
    expect(memHek.vector).toContain('pEG BacMam')
    expect(memHek.tag).toContain('Strep')

    const solEcoli = hostToPreset('E. coli BL21(DE3)', false)
    expect(solEcoli.vector).toContain('pET-28a')
    expect(solEcoli.host).toBe('E. coli BL21(DE3)')
  })

  test('sliceSeq handles 1-based inclusive coordinates and rejects short/invalid ranges', () => {
    const seq20 = 'MKTAYIAKQRQISFVKSHFS'
    expect(sliceSeq(seq20, 1, 16)).toBe('MKTAYIAKQRQISFVK')
    expect(sliceSeq(seq20, 3, 18)).toBe('TAYIAKQRQISFVKSH')
    expect(sliceSeq('MKTAY', 1, 5)).toBeUndefined()
    expect(sliceSeq('MKTAY', 4, 2)).toBeUndefined()
    expect(sliceSeq(null, 1, 5)).toBeUndefined()
  })

  test('parsePdbChainRange extracts residue boundaries from chain range strings', () => {
    expect(parsePdbChainRange('A=695-1022')).toEqual({ start: 695, end: 1022 })
    expect(parsePdbChainRange('B: 120-450')).toEqual({ start: 120, end: 450 })
    expect(parsePdbChainRange('no-range')).toBeNull()
  })
})
