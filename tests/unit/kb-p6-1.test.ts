import { describe, expect, test } from 'bun:test'
import { buildExpandedFtsQuery, extractSearchTokens, scoreChunkByTokens } from '@/lib/kb/search-tokenize'
import { verifyAnswerCitations, type KbCitation } from '@/lib/kb/agent'

describe('P6-1: KB bilingual search tokenization & synonym expansion', () => {
  test('extractSearchTokens splits Chinese queries and expands structural biology terms', () => {
    const res = extractSearchTokens('请汇总膜蛋白纯化缓冲液和去垢剂条件')
    expect(res.rawTokens).toContain('去垢剂')
    expect(res.rawTokens).toContain('缓冲液')
    expect(res.rawTokens).toContain('膜蛋白')
    expect(res.expandedTerms).toContain('detergent')
    expect(res.expandedTerms).toContain('LMNG')
    expect(res.expandedTerms).toContain('buffer')
    expect(res.expandedTerms).toContain('membrane')
  })

  test('buildExpandedFtsQuery strips FTS5 syntax operators and emits safe OR query', () => {
    const fts = buildExpandedFtsQuery('HEK293F: (去垢剂* OR "LMNG") 表达宿主')
    expect(fts).toContain('"HEK293F"')
    expect(fts).toContain('"LMNG"')
    expect(fts).toContain('"detergent"')
    expect(fts).not.toContain('*')
    expect(fts).not.toContain('(')
    expect(fts).not.toContain(')')
  })

  test('scoreChunkByTokens ranks title and raw-token hits above weak hits', () => {
    const { rawTokens, expandedTerms } = extractSearchTokens('冷冻电镜取向优势去垢剂')
    const strong = scoreChunkByTokens(
      'Cryo-EM 去垢剂与取向优势优化复盘',
      '添加 CHAPSO 有效改善 preferred orientation 问题',
      rawTokens,
      expandedTerms,
    )
    const weak = scoreChunkByTokens(
      '常规背景介绍',
      '仅包含一般性蛋白描述',
      rawTokens,
      expandedTerms,
    )
    expect(strong).toBeGreaterThan(weak)
    expect(weak).toBe(0)
  })
})

describe('P6-1: KB citation anti-hallucination verification', () => {
  test('preserves verified anchors across PDB/EMDB/Genius/复盘 and flags fabricated ones', () => {
    const map = new Map<string, KbCitation>([
      ['[PDB:8KFX]', { anchor: '[PDB:8KFX]', entityType: 'structure', entityId: '8KFX', title: '8KFX', snippet: '' }],
      ['[EMDB:EMD-37290]', { anchor: '[EMDB:EMD-37290]', entityType: 'structure', entityId: 'EMD-37290', title: 'EMD', snippet: '' }],
      ['[Genius:G0042]', { anchor: '[Genius:G0042]', entityType: 'project_note', entityId: 'G0042', title: 'G0042', snippet: '' }],
      ['[复盘:PRJ-01]', { anchor: '[复盘:PRJ-01]', entityType: 'project_note', entityId: 'PRJ-01', title: 'PRJ-01', snippet: '' }],
    ])

    const raw = '真实结构 [PDB:8KFX] 与电镜图 [EMDB:EMD-37290]，内部实测 [Genius:G0042] 与 [复盘:PRJ-01]；伪造 [PDB:9ZZZ] 与 [EMDB:EMD-99999] 与 [Genius:FAKE-1]。'
    const verified = verifyAnswerCitations(raw, map)

    expect(verified).toContain('[PDB:8KFX]')
    expect(verified).toContain('[EMDB:EMD-37290]')
    expect(verified).toContain('[Genius:G0042]')
    expect(verified).toContain('[复盘:PRJ-01]')
    expect(verified).toContain('9ZZZ（未在本次检索证据中核实）')
    expect(verified).toContain('EMD-99999（未在本次检索证据中核实）')
    expect(verified).toContain('FAKE-1（未在本次检索证据中核实）')
  })
})
