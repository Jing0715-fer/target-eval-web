/**
 * 项目列表/卡片统一展示与去重规范化工具（客户端与服务端共用，零 Node 依赖）。
 *
 * 解决两类问题：
 * 1. 展示去重与版式统一：自动剥离项目名中与编号徽标重复的 `(RP2026...)` / `PRJ-...`，
 *    固定「单位」「负责人」展示文案与占位，去重样品/靶点胶囊；
 * 2. 项目查重键归一：基于 geniusCode / geniusServiceId / geniusOrderId / 规范化名称+单位
 *    生成稳定的去重键，供入库防重与历史查重合并使用。
 */

export interface ProjectDisplayInput {
  code: string
  name: string
  clientOrg?: string | null
  clientContact?: string | null
  owner?: string | null
  geniusCode?: string | null
  geniusServiceId?: string | null
  geniusOrderId?: string | null
  targetIds?: string[]
  sampleNames?: string[]
}

export interface ProjectDisplayMeta {
  /** 唯一展示编号（优先 Genius 研发号，否则本地 PRJ 编号） */
  displayCode: string
  /** 去除重复编号与冗余后缀后的纯净项目名 */
  displayName: string
  /** 统一单位展示文本（永不留空导致布局错位） */
  orgLabel: string
  /** 是否已填写有效单位 */
  hasOrg: boolean
  /** 客户联系人（若已包含在单位名内则去重省略） */
  contactLabel: string
  /** 统一负责人展示文本（永不留空导致布局错位） */
  ownerLabel: string
  /** 是否已分配负责人 */
  hasOwner: boolean
  /** 去重后的样品/靶点标签列表（剔除与编号重复项） */
  pills: string[]
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * 剥离项目名中与编号重复的片段（如 `(RP2026120017)`、`（PRJ-2026-019）`、`[RP2026120017]`）。
 */
export function stripRedundantCodeFromName(
  rawName: string,
  code?: string | null,
  geniusCode?: string | null,
): string {
  let out = (rawName || '').trim()
  if (!out) return ''

  const codes = [geniusCode, code]
    .map(c => (c || '').trim())
    .filter(c => c.length >= 4)

  for (const c of codes) {
    const esc = escapeRegExp(c)
    // 移除括号包裹的编号：(RP2026...) / （RP2026...） / [RP2026...]
    out = out.replace(new RegExp(`\\s*[(\\[（【]\\s*${esc}\\s*[)\\]）】]`, 'gi'), '')
    // 移除前缀或后缀孤立编号：RP2026... - xxx 或 xxx - RP2026...
    out = out.replace(new RegExp(`^${esc}\\s*[-—·/:：]?\\s*`, 'i'), '')
    out = out.replace(new RegExp(`\\s*[-—·/:：]?\\s*${esc}$`, 'i'), '')
  }

  // 清理多余连接符与空白
  out = out.replace(/\s{2,}/g, ' ').replace(/^[-—·/:：\s]+|[-—·/:：\s]+$/g, '')
  return out || rawName.trim()
}

/**
 * 统一格式化项目的展示元数据，确保列表/侧边栏/看板/详情头部口径完全一致。
 */
export function formatProjectDisplayMeta(
  p: ProjectDisplayInput,
  maxPills = 2,
): ProjectDisplayMeta {
  const displayCode = (p.geniusCode || p.code || '').trim()
  let displayName = stripRedundantCodeFromName(p.name, p.code, p.geniusCode)

  const rawOrg = (p.clientOrg || '').trim()
  const rawContact = (p.clientContact || '').trim()
  const rawOwner = (p.owner || '').trim()

  // 若项目名末尾重复拼接了与 clientOrg 完全相同的单位名（且去掉后仍有有效名称），顺手去重
  if (rawOrg && rawOrg.length >= 4) {
    const escOrg = escapeRegExp(rawOrg)
    const trimmed = displayName
      .replace(new RegExp(`\\s*[-—·/]\\s*${escOrg}$`, 'i'), '')
      .trim()
    if (trimmed.length >= 3) {
      displayName = trimmed
    }
  }

  const hasOrg = rawOrg.length > 0
  const orgLabel = hasOrg ? rawOrg : '未填写单位'
  const contactLabel =
    rawContact && (!hasOrg || !rawOrg.includes(rawContact)) ? rawContact : ''
  const hasOwner = rawOwner.length > 0
  const ownerLabel = hasOwner ? rawOwner : '未分配'

  // 合并并大小写不敏感去重 sampleNames 与 targetIds，同时排除与编号相同的标签
  const seen = new Set<string>()
  if (displayCode) seen.add(displayCode.toUpperCase())
  if (p.code) seen.add(p.code.trim().toUpperCase())
  const pills: string[] = []
  for (const raw of [...(p.sampleNames ?? []), ...(p.targetIds ?? [])]) {
    const s = (raw || '').trim()
    if (!s) continue
    const k = s.toUpperCase()
    if (seen.has(k)) continue
    seen.add(k)
    pills.push(s)
    if (pills.length >= maxPills) break
  }

  return {
    displayCode,
    displayName: displayName || p.name || displayCode,
    orgLabel,
    hasOrg,
    contactLabel,
    ownerLabel,
    hasOwner,
    pills,
  }
}

/**
 * 生成项目规范化名称查重指纹（去除重复编号、空白与标点，小写化）。
 */
export function normalizeProjectNameKey(
  rawName: string,
  code?: string | null,
  geniusCode?: string | null,
): string {
  const clean = stripRedundantCodeFromName(rawName, code, geniusCode)
  return clean
    .toLowerCase()
    .replace(/[\s\-—_·/()（）[\]【】:,，。.;；]+/g, '')
}

/**
 * 计算项目的稳定查重键列表（按强到弱优先级，任一命中即判定为同一项目）。
 */
export function computeProjectDedupeKeys(p: {
  name?: string | null
  code?: string | null
  clientOrg?: string | null
  geniusCode?: string | null
  geniusServiceId?: string | null
  geniusOrderId?: string | null
}): string[] {
  const keys: string[] = []
  const gCode = (p.geniusCode || '').trim().toUpperCase()
  const gSvc = (p.geniusServiceId || '').trim()
  const gOrd = (p.geniusOrderId || '').trim()

  if (gCode) keys.push(`gcode:${gCode}`)
  if (gSvc) keys.push(`gsvc:${gSvc}`)
  if (gOrd) keys.push(`gord:${gOrd}`)

  const nameKey = normalizeProjectNameKey(p.name || '', p.code, p.geniusCode)
  const orgKey = (p.clientOrg || '').trim().toLowerCase().replace(/\s+/g, '')
  if (nameKey) {
    keys.push(`name:${nameKey}|org:${orgKey}`)
  }
  return keys
}
