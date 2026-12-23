import { describe, expect, test } from 'bun:test'
import { linkifyCitationAnchors, resolveExternalBioUrl } from '@/lib/kb/citation-links'
import { verifyAnswerCitations } from '@/lib/kb/agent'

describe('KB citation links (RCSB PDB / PubMed / PMC) & evidence verification', () => {
  test('resolves direct URLs for PDB, PMID, PubMed, and PMC anchors', () => {
    expect(resolveExternalBioUrl('[PDB:7syd]')).toBe('https://www.rcsb.org/structure/7SYD')
    expect(resolveExternalBioUrl('PMID:34567890')).toBe('https://pubmed.ncbi.nlm.nih.gov/34567890/')
    expect(resolveExternalBioUrl('PubMed ID: 29876543')).toBe('https://pubmed.ncbi.nlm.nih.gov/29876543/')
    expect(resolveExternalBioUrl('[PMC:PMC9876543]')).toBe('https://pmc.ncbi.nlm.nih.gov/articles/PMC9876543/')
    expect(resolveExternalBioUrl('[复盘:m_001]')).toBeNull()
  })

  test('converts bracketed, bare, and table-column PDB/PMID/PMC mentions into direct links', () => {
    const input = [
      '代表冷冻电镜结构 [PDB:7SYD] 与晶体结构 PDB: 8KFX, 1A2B。',
      '相关文献见 [PMID:34567890]、PubMed ID: 29876543 及 PMC9876543。',
      '内部复盘保持内联展开 [复盘:m_001]。',
      '',
      '| PDB ID | 物种 | 文献 PMID |',
      '| --- | --- | --- |',
      '| 3UQD | E. coli | 30986866 |',
      '| 6QU4, 6QU5, 6SY7 | T. brucei | 31234567 |',
    ].join('\n')

    const out = linkifyCitationAnchors(input)
    expect(out).toContain('[PDB:7SYD](https://www.rcsb.org/structure/7SYD)')
    expect(out).toContain('[8KFX](https://www.rcsb.org/structure/8KFX)')
    expect(out).toContain('[1A2B](https://www.rcsb.org/structure/1A2B)')
    expect(out).toContain('[3UQD](https://www.rcsb.org/structure/3UQD)')
    expect(out).toContain('[6QU4](https://www.rcsb.org/structure/6QU4)')
    expect(out).toContain('[6SY7](https://www.rcsb.org/structure/6SY7)')
    expect(out).toContain('[30986866](https://pubmed.ncbi.nlm.nih.gov/30986866/)')
    expect(out).toContain('[PMID:34567890](https://pubmed.ncbi.nlm.nih.gov/34567890/)')
    expect(out).toContain('[PubMed ID:29876543](https://pubmed.ncbi.nlm.nih.gov/29876543/)')
    expect(out).toContain('[PMC9876543](https://pmc.ncbi.nlm.nih.gov/articles/PMC9876543/)')
    expect(out).toContain('#kb-cite-')
  })

  test('does not corrupt existing markdown links, raw URLs, or inline code', () => {
    const input = '已有链接 [7SYD](https://www.rcsb.org/structure/7SYD) 与 `PDB: 7SYD` 和 https://pubmed.ncbi.nlm.nih.gov/34567890/'
    const out = linkifyCitationAnchors(input)
    expect(out).toBe(input)
  })

  test('verifyAnswerCitations accepts IDs present in evidenceBundle while still flagging hallucinated IDs', () => {
    const emptyMap = new Map()
    const evidence = '评估报告 [报告:cmxy56iu] 中的 BLAST 同源命中包含 3UQD、2HIG 与 6QU3，文献 PMC6429617。'
    const verified = verifyAnswerCitations(
      '同源结构 [PDB:3UQD] 与 [PDB:2HIG] 见 [PMC:PMC6429617]，而 [PDB:9ZZZ] 是编造的。',
      emptyMap,
      evidence,
    )
    expect(verified).toContain('[PDB:3UQD]')
    expect(verified).toContain('[PDB:2HIG]')
    expect(verified).toContain('[PMC:PMC6429617]')
    expect(verified).toContain('9ZZZ（未在本次检索证据中核实）')
  })
})
