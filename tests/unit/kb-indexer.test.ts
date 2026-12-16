import { describe, expect, test } from 'bun:test'
import {
  decodeXmlEntities,
  extractFileExt,
  extractGeniusPathFromFileRef,
} from '@/lib/genius/kb-indexer'
import { sanitizeGeniusImagePath } from '@/lib/genius/file-utils'
import {
  extractBestResolutionA,
  extractBlotParamsFromText,
  inferProteinFamily,
} from '@/lib/kb/genius-compare'

describe('kb-indexer & genius-compare helpers', () => {
  test('extractFileExt strips query params and lowercases extensions', () => {
    expect(extractFileExt('CryoEM_Report_v2.PPTX', '')).toBe('pptx')
    expect(extractFileExt('', '/reports/sec_trace.PDF?token=123')).toBe('pdf')
    expect(extractFileExt('README', '')).toBe('')
  })

  test('decodeXmlEntities decodes standard and numeric XML entities', () => {
    expect(decodeXmlEntities('LMNG &amp; CHS &lt; 0.01% &#x212B;')).toBe('LMNG & CHS < 0.01% Å')
    expect(decodeXmlEntities('pH&#32;7.5 &quot;ok&quot;')).toBe('pH 7.5 "ok"')
  })

  test('extractGeniusPathFromFileRef parses /api/genius/file URLs safely', () => {
    const parsed = extractGeniusPathFromFileRef('/api/genius/file?path=uploads/2026/report.pdf&name=final.pdf')
    expect(parsed).toEqual({ remotePath: 'uploads/2026/report.pdf', name: 'final.pdf' })
    expect(extractGeniusPathFromFileRef('/api/projects/123/files?name=a.pdf')).toBeNull()
    expect(extractGeniusPathFromFileRef(null)).toBeNull()
  })

  test('sanitizeGeniusImagePath blocks traversal and protocol injection', () => {
    expect(sanitizeGeniusImagePath('deliverables/2026/em_grid.png')).toBeTruthy()
    expect(sanitizeGeniusImagePath('../../etc/passwd')).toBeNull()
    expect(sanitizeGeniusImagePath('http://evil.local/a.png')).toBeNull()
  })

  test('extractBlotParamsFromText & extractBestResolutionA parse Cryo-EM conditions', () => {
    const sample = 'Quantifoil Au R1.2/1.3 300 mesh, blot time: 3.5 s, blot force: 2, humidity: 100%, Vitrobot 4°C, 最终分辨率 2.85 Å (对比 3.4 Å)'
    const blot = extractBlotParamsFromText(sample)
    expect(blot.blotTime).toBe('3.5 s')
    expect(blot.blotForce).toBe('2')
    expect(blot.humidity).toBe('100%')
    expect(blot.temperature).toBe('4°C')
    expect(blot.summary).toContain('Time 3.5 s')

    const res = extractBestResolutionA(sample)
    expect(res.bestResolutionA).toBe(2.85)
    expect(res.resolutions).toContain('2.85 Å')
  })

  test('inferProteinFamily classifies major structural biology target families', () => {
    expect(inferProteinFamily('Beta-2 adrenergic receptor', 'GPCR 7TM')).toBe('GPCR')
    expect(inferProteinFamily('Epidermal growth factor receptor', 'tyrosine kinase')).toBe('激酶 (Kinase)')
    expect(inferProteinFamily('Transient receptor potential cation channel TRPV1')).toBe('离子通道 (Ion Channel)')
    expect(inferProteinFamily('ABC transporter ABCB1')).toBe('转运体 (Transporter)')
  })
})
