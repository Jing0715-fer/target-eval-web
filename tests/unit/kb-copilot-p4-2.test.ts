import { describe, expect, it } from 'bun:test'
import { extractExternalCitationsFromText, parsePlannerCalls } from '@/lib/kb/agent'

describe('P4-2: KB Copilot 多工具规划与外部引用抽取', () => {
  it('parsePlannerCalls 识别复盘检索与 RCSB/PMC 外部补采工具并过滤未知工具', () => {
    const raw = `\`\`\`json
[
  {"tool":"fetch_pdb_experimental_meta","args":{"pdbIds":["4UFR","4KNG"]}},
  {"tool":"search_pmc_methods","args":{"query":"LGR5 HEK293F LMNG"}},
  {"tool":"search_lab_retrospectives","args":{"targetId":"O75473","onlyPitfalls":true}},
  {"tool":"unknown_tool","args":{}}
]
\`\`\``
    const calls = parsePlannerCalls(raw)
    expect(calls).toHaveLength(3)
    expect(calls.map(c => c.tool)).toEqual([
      'fetch_pdb_experimental_meta',
      'search_pmc_methods',
      'search_lab_retrospectives',
    ])
  })

  it('extractExternalCitationsFromText 精确抽取 PDB/PMC/PMID 锚点与外链并去重', () => {
    const text = [
      'PDB:4UFR | X-RAY DIFFRACTION 2.20Å | 宿主: HEK293S',
      '文献参考 PMC10123456 (PMID:38123456)，重复引用 PMC10123456 与 2024 年数据不应误判为 PDB',
    ].join('\n')

    const cites = extractExternalCitationsFromText(text)
    const anchors = cites.map(c => c.anchor)
    expect(anchors).toContain('[PDB:4UFR]')
    expect(anchors).toContain('[PMC:PMC10123456]')
    expect(anchors).toContain('[PMID:38123456]')
    expect(anchors).not.toContain('[PDB:2024]')
    expect(cites.filter(c => c.anchor === '[PMC:PMC10123456]')).toHaveLength(1)

    const pdbCite = cites.find(c => c.anchor === '[PDB:4UFR]')
    expect(pdbCite?.url).toBe('https://www.rcsb.org/structure/4UFR')
    const pmcCite = cites.find(c => c.anchor === '[PMC:PMC10123456]')
    expect(pmcCite?.url).toBe('https://pmc.ncbi.nlm.nih.gov/articles/PMC10123456/')
  })
})
