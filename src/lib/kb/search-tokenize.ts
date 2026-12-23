/**
 * 知识库中英混合检索分词、结构生物学领域同义词扩展与多词元打分器（P6-1）。
 *
 * 解决 SQLite FTS5 默认 unicode61 分词器对无空格中文问句 0 命中的问题：
 * 1. 提取英文/数字专业词元（如 HEK293F、LMNG、8KFX、P00533）与中文实词片段；
 * 2. 命中结构生物学双语术语词典时自动扩展对应中英文高频实验词元；
 * 3. 对未命中的较长中文短语补充 2-3 字滑窗切词，确保 FTS5 与 LIKE 回退都能召回高相关切块。
 */

const CN_STOP_WORDS = new Set([
  '的', '了', '和', '与', '及', '在', '中', '是', '有', '对', '把', '为', '请', '帮', '我',
  '一下', '哪些', '什么', '如何', '怎么', '怎样', '可以', '是否', '能否', '汇总', '总结',
  '对比', '比较', '给出', '介绍', '说明', '分析', '查看', '查询', '告诉', '一下', '这个',
  '那个', '目前', '当前', '本次', '本组', '本批次', '本项目', '知识库', '相关', '主要',
  '以及', '或者', '还是', '还有', '关于', '针对', '需要', '应该', '一般', '通常',
])

export const BIO_DOMAIN_SYNONYMS: Array<{ patterns: string[]; expansions: string[] }> = [
  { patterns: ['去垢剂', '表面活性剂', '增溶'], expansions: ['detergent', 'DDM', 'LMNG', 'CHS', 'GDN', 'digitonin'] },
  { patterns: ['表达宿主', '表达系统', '宿主'], expansions: ['expression', 'host', 'HEK293', 'Sf9', 'coli', 'mammalian', 'insect'] },
  { patterns: ['大肠杆菌', '原核'], expansions: ['coli', 'Escherichia', 'BL21'] },
  { patterns: ['昆虫细胞', '杆状病毒'], expansions: ['Sf9', 'Spodoptera', 'baculovirus', 'insect'] },
  { patterns: ['哺乳动物'], expansions: ['HEK293', 'Expi293', 'CHO', 'Homo sapiens', 'mammalian'] },
  { patterns: ['缓冲液', '纯化', '层析'], expansions: ['buffer', 'purification', 'HEPES', 'Tris', 'NaCl', 'SEC', 'affinity'] },
  { patterns: ['载体', '质粒', '标签'], expansions: ['vector', 'plasmid', 'tag', 'His', 'Flag', 'Strep', 'MBP', 'pET', 'pFastBac'] },
  { patterns: ['冷冻电镜', '电镜', '制样', '载网'], expansions: ['cryo-EM', 'cryo', 'electron', 'grid', 'blot', 'Quantifoil'] },
  { patterns: ['晶体', '结晶', '衍射'], expansions: ['crystal', 'crystallization', 'X-ray', 'PEG'] },
  { patterns: ['核磁'], expansions: ['NMR'] },
  { patterns: ['分辨率'], expansions: ['resolution'] },
  { patterns: ['糖基化', '糖链'], expansions: ['glycosylation', 'glycan', 'PNGase', 'EndoH', 'GnTI'] },
  { patterns: ['突变', '稳定化'], expansions: ['mutation', 'mutant', 'thermostabilizing'] },
  { patterns: ['截短', '构建体', '构建', '结构域'], expansions: ['truncation', 'construct', 'domain', 'boundary', 'IDR'] },
  { patterns: ['跨膜', '膜蛋白'], expansions: ['transmembrane', 'membrane', 'nanodisc', 'amphipol'] },
  { patterns: ['配体', '抑制剂', '共晶', '结合口袋', '口袋'], expansions: ['ligand', 'inhibitor', 'complex', 'binding', 'pocket'] },
  { patterns: ['寡聚', '复合物', '亚基', '二聚', '四聚'], expansions: ['oligomer', 'complex', 'subunit', 'dimer', 'tetramer'] },
  { patterns: ['取向优势', '优势取向'], expansions: ['orientation', 'tilt', 'CHAPSO', 'graphene'] },
  { patterns: ['避坑', '失败', '复盘', '风险', '聚集', '降解'], expansions: ['pitfall', 'failed', 'risk', 'aggregation', 'degradation'] },
]

function sanitizeTerm(term: string): string {
  return term.replace(/["'*():^+\-\\/<>[\]{}|~]/g, ' ').trim()
}

export interface ExtractedSearchTokens {
  /** 从原始问句抽取出的中英文核心词元 */
  rawTokens: string[]
  /** 领域同义词典扩展出的双语检索词 */
  expandedTerms: string[]
  /** 去重合并后的检索词列表（原词优先） */
  allTokens: string[]
}

export function extractSearchTokens(raw: string): ExtractedSearchTokens {
  const cleaned = raw.trim()
  if (!cleaned) return { rawTokens: [], expandedTerms: [], allTokens: [] }

  const rawSet = new Set<string>()
  const expandedSet = new Set<string>()

  // 1) 抽取英文/数字技术词元（保留内部 . _ -）
  const enMatches = cleaned.match(/[A-Za-z0-9][A-Za-z0-9._-]{1,}/g) ?? []
  for (const m of enMatches) {
    const s = sanitizeTerm(m)
    if (s.length >= 2) rawSet.add(s)
  }

  // 2) 匹配结构生物学领域双语词典
  const lower = cleaned.toLowerCase()
  for (const entry of BIO_DOMAIN_SYNONYMS) {
    const hitPattern = entry.patterns.find(p => lower.includes(p.toLowerCase()))
    if (hitPattern) {
      rawSet.add(hitPattern)
      for (const exp of entry.expansions) {
        expandedSet.add(exp)
      }
    }
  }

  // 3) 抽取中文连续片段并剔除高频停用词，必要时补充 2-3 字切词
  const cnRuns = cleaned.match(/[\u4e00-\u9fff]{2,}/g) ?? []
  for (const run of cnRuns) {
    let trimmed = run
    for (const sw of CN_STOP_WORDS) {
      if (trimmed.length > 2 && trimmed.includes(sw)) {
        trimmed = trimmed.split(sw).join(' ')
      }
    }
    const parts = trimmed
      .split(/\s+/)
      .map(s => s.trim())
      .filter(s => s.length >= 2 && !CN_STOP_WORDS.has(s))

    for (const part of parts) {
      if (part.length <= 4) {
        rawSet.add(part)
      } else {
        // 长中文短语拆出首尾及 2-3 字滑窗词元，避免整句无法匹配
        rawSet.add(part.slice(0, 4))
        for (let i = 0; i <= part.length - 2 && rawSet.size < 14; i += 2) {
          const gram = part.slice(i, i + 2)
          if (!CN_STOP_WORDS.has(gram)) rawSet.add(gram)
        }
      }
    }
  }

  const rawTokens = [...rawSet].slice(0, 12)
  const expandedTerms = [...expandedSet].filter(t => !rawSet.has(t)).slice(0, 16)
  const allTokens = [...rawTokens, ...expandedTerms].slice(0, 24)

  return { rawTokens, expandedTerms, allTokens }
}

/** 构造安全的 FTS5 MATCH 表达式（自动中英分词 + 领域同义词扩展） */
export function buildExpandedFtsQuery(raw: string): string {
  const { allTokens } = extractSearchTokens(raw)
  if (allTokens.length === 0) return ''
  return allTokens
    .map(t => sanitizeTerm(t))
    .filter(t => t.length >= 2)
    .slice(0, 18)
    .map(t => `"${t}"`)
    .join(' OR ')
}

/** 为 LIKE 回退召回的切块计算多词元命中分（标题命中加权，原词优先于扩展词） */
export function scoreChunkByTokens(
  title: string,
  content: string,
  rawTokens: string[],
  expandedTerms: string[] = [],
): number {
  const tLower = title.toLowerCase()
  const cLower = content.toLowerCase()
  let score = 0

  for (const tok of rawTokens) {
    const k = tok.toLowerCase()
    if (tLower.includes(k)) score += 3.0
    if (cLower.includes(k)) score += 1.5
  }
  for (const exp of expandedTerms) {
    const k = exp.toLowerCase()
    if (tLower.includes(k)) score += 1.2
    if (cLower.includes(k)) score += 0.6
  }
  return score
}
