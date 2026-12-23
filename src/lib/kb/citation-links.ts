/**
 * 知识库问答正文中的生物数据库标识自动链接化工具：
 * - [PDB:7SYD] / PDB: 7SYD / PDB 7SYD / PDB ID: 7SYD / PDB：7SYD, 8KFX -> 直链 RCSB PDB
 * - Markdown 表格的 PDB ID / 关联 PDB 列中的裸 4 字符 PDB 编号（如 3UQD、6QU4）-> 直链 RCSB PDB
 * - [PMID:34567890] / PMID: 34567890 / PubMed: 34567890 / PubMed ID 34567890 -> 直链 PubMed
 * - [PMC:PMC1234567] / PMC1234567 -> 直链 PMC
 * - 其余知识库引用锚点（[UniProt:xxx] / [Genius:xxx] / [复盘:xxx] 等）保持 #kb-cite- 内联展开
 *
 * 自动跳过代码块、行内代码、已有 Markdown 链接与原始 URL，避免破坏已有链接。
 */

export function resolveExternalBioUrl(anchor: string): string | null {
  const cleaned = anchor.replace(/^\[|\]$/g, '').trim()
  const pdbMatch = /^PDB[:：\s]+([1-9][0-9A-Za-z]{3})$/i.exec(cleaned)
  if (pdbMatch) {
    return `https://www.rcsb.org/structure/${pdbMatch[1].toUpperCase()}`
  }
  const pmidMatch = /^(?:PMID|PubMed(?:\s*ID)?)[:：\s]+(\d{5,10})$/i.exec(cleaned)
  if (pmidMatch) {
    return `https://pubmed.ncbi.nlm.nih.gov/${pmidMatch[1]}/`
  }
  const pmcMatch = /^(?:PMC[:：\s]+)?(PMC\d{5,10})$/i.exec(cleaned)
  if (pmcMatch) {
    return `https://pmc.ncbi.nlm.nih.gov/articles/${pmcMatch[1].toUpperCase()}/`
  }
  return null
}

function isLikelyPdbCode(token: string): boolean {
  if (!/^[1-9][0-9A-Za-z]{3}$/.test(token)) return false
  // 排除纯数字年份（如 2024）与常见单位（如 10mM / 50uM / 100K / 20mL）
  if (/^\d{4}$/.test(token)) return false
  if (/^\d+(?:mm|um|nm|ml|ul|mg|ug|kd|hr)$/i.test(token)) return false
  // 必须至少包含一个字母
  return /[A-Za-z]/.test(token)
}

/** 针对 Markdown 表格中的 PDB ID 列 / PMID 列自动将裸 ID 转为可点击外链 */
function linkifyTableBioColumns(md: string): string {
  const lines = md.split('\n')
  const out: string[] = []
  let i = 0

  while (i < lines.length) {
    const headerLine = lines[i]
    const sepLine = lines[i + 1]
    const isTableHeader =
      headerLine.includes('|') &&
      typeof sepLine === 'string' &&
      /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(sepLine)

    if (!isTableHeader) {
      out.push(headerLine)
      i++
      continue
    }

    const splitCells = (row: string) => {
      const trimmed = row.trim().replace(/^\|/, '').replace(/\|$/, '')
      return trimmed.split('|')
    }

    const headers = splitCells(headerLine)
    const pdbCols = new Set<number>()
    const pmidCols = new Set<number>()
    headers.forEach((h, idx) => {
      if (/\bpdb\b|pdb\s*id|关联\s*pdb|结构\s*id/i.test(h)) pdbCols.add(idx)
      if (/\bpmid\b|pubmed/i.test(h)) pmidCols.add(idx)
    })

    out.push(headerLine, sepLine)
    i += 2

    while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') {
      const row = lines[i]
      if (pdbCols.size === 0 && pmidCols.size === 0) {
        out.push(row)
        i++
        continue
      }
      const cells = splitCells(row)
      const nextCells = cells.map((cell, colIdx) => {
        if (cell.includes('](') || cell.includes('http://') || cell.includes('https://')) {
          return cell
        }
        let updated = cell
        if (pdbCols.has(colIdx)) {
          updated = updated.replace(/\b([1-9][0-9A-Za-z]{3})\b/g, code => {
            if (!isLikelyPdbCode(code)) return code
            const upper = code.toUpperCase()
            return `[${upper}](https://www.rcsb.org/structure/${upper})`
          })
        }
        if (pmidCols.has(colIdx)) {
          updated = updated.replace(/\b(\d{6,9})\b/g, id => `[${id}](https://pubmed.ncbi.nlm.nih.gov/${id}/)`)
        }
        return updated
      })
      out.push(`|${nextCells.join('|')}|`)
      i++
    }
  }

  return out.join('\n')
}

function linkifyPlainSegment(text: string): string {
  // 1. 先处理方括号形式的引用锚点 [PDB:XXXX] / [PMID:xxxx] / [PMC:PMCxxxx] / 其它 [类型:ID]
  let out = text.replace(
    /\[(PDB:[0-9A-Z]{4}|PMC:PMC\d+|PMID:\d+|UniProt:[A-Z0-9]{6,10}|Ligand:[A-Z0-9]{1,5}|ChEMBL:CHEMBL\d+|AlphaFold:[A-Z0-9]+|EMDB:EMD-\d+|PDBe-KB:[A-Z0-9]+|STRING:[A-Z0-9]+|EuropePMC:[A-Z0-9_-]+|OpenTargets:[A-Z0-9]+|内部记录:[a-zA-Z0-9_.:-]+|评估表:[a-zA-Z0-9_.:-]+|评估任务:[a-zA-Z0-9_.:-]+|报告:[a-zA-Z0-9_.:-]+|合并报告:[a-zA-Z0-9_.:-]+|项目:[a-zA-Z0-9_.:-]+|项目构建体:[a-zA-Z0-9_.:-]+|项目实验:[a-zA-Z0-9_.:-]+|项目交付:[a-zA-Z0-9_.:-]+|Genius:[a-zA-Z0-9_.:-]+|Genius报告:[a-zA-Z0-9_.:-]+|复盘:[a-zA-Z0-9_.:-]+)\](?!\()/gi,
    (_m, inner: string) => {
      const extUrl = resolveExternalBioUrl(inner)
      if (extUrl) {
        return `[${inner}](${extUrl})`
      }
      return `[\\[${inner}\\]](#kb-cite-${encodeURIComponent(`[${inner}]`)})`
    },
  )

  // 2. 保护刚生成的 Markdown 链接，再处理裸写的 PDB / PMID / PubMed / PMC 标识
  const protectedLinks: string[] = []
  const mask = (s: string) => {
    const idx = protectedLinks.push(s) - 1
    return `\u0000LNK${idx}\u0000`
  }

  out = out.replace(/\[[^\]]+\]\([^)]+\)/g, m => mask(m))

  // 2a. 裸写 PubMed / PMID（支持 PMID: 12345678、PMID 12345678、PubMed ID: 12345678、PubMed: 12345678）
  out = out.replace(
    /\b(PMID|PubMed(?:\s*ID)?)\s*[:：#]?\s*(\d{5,10})\b/gi,
    (_m, prefix: string, id: string) => {
      const label = `${prefix.trim()}:${id}`
      return mask(`[${label}](https://pubmed.ncbi.nlm.nih.gov/${id}/)`)
    },
  )

  // 2b. 裸写 PDB ID（支持 PDB: 7SYD、PDB 7SYD、PDB ID: 7SYD、PDB：7SYD, 8KFX / 7SYD、8KFX）
  out = out.replace(
    /\b(PDB(?:\s*ID)?)\s*([:：#]|\s)\s*([1-9][0-9A-Za-z]{3}(?:\s*[,，、/]\s*[1-9][0-9A-Za-z]{3})*)\b/gi,
    (_m, prefix: string, sep: string, listStr: string) => {
      const linkedList = listStr.replace(/\b([1-9][0-9A-Za-z]{3})\b/g, id => {
        if (!isLikelyPdbCode(id)) return id
        const upper = id.toUpperCase()
        return mask(`[${upper}](https://www.rcsb.org/structure/${upper})`)
      })
      const cleanSep = sep.trim() ? `${sep.trim()} ` : ' '
      return `${prefix}${cleanSep}${linkedList}`
    },
  )

  // 2c. 裸写 PMC ID（如 PMC9876543）
  out = out.replace(/\b(PMC\d{5,10})\b/gi, (_m, id: string) => {
    const upper = id.toUpperCase()
    return mask(`[${upper}](https://pmc.ncbi.nlm.nih.gov/articles/${upper}/)`)
  })

  return out.replace(/\u0000LNK(\d+)\u0000/g, (_m, i: string) => protectedLinks[Number(i)] ?? '')
}

export function linkifyCitationAnchors(md: string): string {
  if (!md) return md
  // 先对表格中的 PDB/PMID 列做裸 ID 链接化，再切分保护代码块/已有链接/URL 处理正文
  const withTables = linkifyTableBioColumns(md)
  const tokenRegex = /(```[\s\S]*?```|`[^`\n]+`|\[[^\]]+\]\([^)]+\)|https?:\/\/[^\s)<>]+)/g
  let lastIdx = 0
  let result = ''
  let match: RegExpExecArray | null

  while ((match = tokenRegex.exec(withTables)) !== null) {
    if (match.index > lastIdx) {
      result += linkifyPlainSegment(withTables.slice(lastIdx, match.index))
    }
    result += match[0]
    lastIdx = match.index + match[0].length
  }
  if (lastIdx < withTables.length) {
    result += linkifyPlainSegment(withTables.slice(lastIdx))
  }
  return result
}
