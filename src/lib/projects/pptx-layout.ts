/**
 * 高保真 PPTX 排版与样式解析引擎（参考 pptx-template-editor 架构并扩展完整 OOXML 样式继承）。
 *
 * 核心能力：
 * 1. 有序 XML AST 解析（preserveOrder）：严格保留 <p:spTree> 真实图层 Z-order。
 * 2. 递归组合图形仿射变换（<p:grpSp>）：将组内子元素（sp / pic / graphicFrame / cxnSp / 嵌套 grpSp）
 *    精确从组局部坐标 (chOff/chExt) 映射到幻灯片绝对坐标 (off/ext)。
 * 3. 主题配色（ppt/theme/theme1.xml）与颜色修饰器（lumMod/lumOff/tint/shade/alpha）。
 * 4. 幻灯片母版与版式继承（slideMaster + slideLayout）：
 *    - 继承背景色 / 渐变背景 / 背景图
 *    - 继承母版/版式中的 Logo 与装饰图形
 *    - 继承占位符 (<p:ph type/idx>) 的真实坐标与默认字号
 * 5. 完整样式：形状填充/渐变/边框/圆角/旋转/垂直对齐、段落项目符号与换行、表格列宽/合并单元格(colSpan/rowSpan)/单元格底色。
 */
import JSZip from 'jszip'

export interface PptxTextRun {
  text: string
  fontSizePt?: number
  bold?: boolean
  italic?: boolean
  underline?: boolean
  color?: string
  fontFamily?: string
}

export interface PptxParagraph {
  align?: 'left' | 'center' | 'right' | 'justify'
  bullet?: string
  runs: PptxTextRun[]
}

export interface PptxBox {
  x: number
  y: number
  w: number
  h: number
}

export interface PptxTableCell {
  text: string
  paragraphs?: PptxParagraph[]
  colSpan: number
  rowSpan: number
  bgColor?: string
  textColor?: string
  bold?: boolean
  align?: 'left' | 'center' | 'right'
}

export type PptxSlideElement =
  | {
      kind: 'text'
      box: PptxBox
      rotation?: number
      bgColor?: string
      bgGradient?: string
      borderColor?: string
      borderWidthPx?: number
      borderRadius?: string
      vAlign?: 'top' | 'middle' | 'bottom'
      paragraphs: PptxParagraph[]
    }
  | {
      kind: 'shape'
      box: PptxBox
      rotation?: number
      bgColor?: string
      bgGradient?: string
      borderColor?: string
      borderWidthPx?: number
      borderRadius?: string
    }
  | {
      kind: 'image'
      box: PptxBox
      rotation?: number
      src: string
    }
  | {
      kind: 'table'
      box: PptxBox
      colWidthsPct?: number[]
      rows: PptxTableCell[][]
    }

export interface PptxPositionedSlide {
  index: number
  title: string
  bgColor?: string
  bgGradient?: string
  bgImage?: string
  elements: PptxSlideElement[]
  texts: string[]
  images: string[]
}

export interface PptxParsedDeck {
  slideWidthEmu: number
  slideHeightEmu: number
  aspectRatio: number
  slides: PptxPositionedSlide[]
}

// ============================================================================
// Minimal Ordered XML AST Parser (preserveOrder, zero external deps)
// ============================================================================

interface XmlNode {
  tag: string
  attrs: Record<string, string>
  children: XmlNode[]
  text: string
}

function decodeXml(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
}

function parseAttrs(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  const re = /([A-Za-z0-9_:-]+)\s*=\s*"([^"]*)"/g
  let m: RegExpExecArray | null
  while ((m = re.exec(raw)) !== null) {
    attrs[m[1]] = decodeXml(m[2])
  }
  return attrs
}

function parseXmlTree(xml: string): XmlNode {
  const root: XmlNode = { tag: '#root', attrs: {}, children: [], text: '' }
  const stack: XmlNode[] = [root]
  const tokenRe = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<\/([A-Za-z0-9_:-]+)\s*>|<([A-Za-z0-9_:-]+)((?:\s+[^<>]*?)?)(\/?)\s*>|([^<]+)/g

  let m: RegExpExecArray | null
  while ((m = tokenRe.exec(xml)) !== null) {
    const top = stack[stack.length - 1]
    if (m[1] !== undefined) {
      top.text += m[1]
    } else if (m[2] !== undefined) {
      if (stack.length > 1) stack.pop()
    } else if (m[3] !== undefined) {
      const node: XmlNode = {
        tag: m[3],
        attrs: m[4] ? parseAttrs(m[4]) : {},
        children: [],
        text: '',
      }
      top.children.push(node)
      if (!m[5]) stack.push(node)
    } else if (m[6] !== undefined) {
      if (m[6]) top.text += decodeXml(m[6])
    }
  }
  return root
}

function child(node: XmlNode | undefined, tag: string): XmlNode | undefined {
  return node?.children.find(c => c.tag === tag)
}

function childrenOf(node: XmlNode | undefined, tag: string): XmlNode[] {
  return node ? node.children.filter(c => c.tag === tag) : []
}

function collectText(node: XmlNode): string {
  let out = node.text
  for (const c of node.children) out += collectText(c)
  return out
}

// ============================================================================
// Theme Colors & Color Modifiers
// ============================================================================

type ThemeColorMap = Record<string, string>

const DEFAULT_THEME_COLORS: ThemeColorMap = {
  dk1: '1E293B',
  lt1: 'FFFFFF',
  dk2: '334155',
  lt2: 'F1F5F9',
  accent1: '2563EB',
  accent2: '0EA5E9',
  accent3: '10B981',
  accent4: 'F59E0B',
  accent5: '8B5CF6',
  accent6: 'EC4899',
  hlink: '2563EB',
  folHlink: '7C3AED',
  bg1: 'FFFFFF',
  bg2: 'F1F5F9',
  tx1: '1E293B',
  tx2: '475569',
}

function parseThemeColors(themeXml: string | null): ThemeColorMap {
  const map: ThemeColorMap = { ...DEFAULT_THEME_COLORS }
  if (!themeXml) return map
  const root = parseXmlTree(themeXml)
  const theme = child(root, 'a:theme')
  const themeEl = child(theme, 'a:themeElements')
  const clrScheme = child(themeEl, 'a:clrScheme')
  if (!clrScheme) return map

  for (const c of clrScheme.children) {
    const key = c.tag.replace(/^a:/, '')
    const srgb = child(c, 'a:srgbClr')
    const sys = child(c, 'a:sysClr')
    const hex = srgb?.attrs.val || sys?.attrs.lastClr
    if (hex && /^[0-9A-Fa-f]{6}$/.test(hex)) {
      map[key] = hex.toUpperCase()
    }
  }
  map.bg1 = map.lt1
  map.bg2 = map.lt2
  map.tx1 = map.dk1
  map.tx2 = map.dk2
  return map
}

function applyColorModifiers(hex6: string, colorNode: XmlNode): string {
  let r = parseInt(hex6.slice(0, 2), 16)
  let g = parseInt(hex6.slice(2, 4), 16)
  let b = parseInt(hex6.slice(4, 6), 16)
  let alpha = 1

  const lumModNode = child(colorNode, 'a:lumMod')
  const lumOffNode = child(colorNode, 'a:lumOff')
  const tintNode = child(colorNode, 'a:tint')
  const shadeNode = child(colorNode, 'a:shade')
  const alphaNode = child(colorNode, 'a:alpha')

  if (tintNode?.attrs.val) {
    const f = Number(tintNode.attrs.val) / 100000
    r = Math.round(r * f + 255 * (1 - f))
    g = Math.round(g * f + 255 * (1 - f))
    b = Math.round(b * f + 255 * (1 - f))
  }
  if (shadeNode?.attrs.val) {
    const f = Number(shadeNode.attrs.val) / 100000
    r = Math.round(r * f)
    g = Math.round(g * f)
    b = Math.round(b * f)
  }
  if (lumModNode?.attrs.val || lumOffNode?.attrs.val) {
    const mod = lumModNode?.attrs.val ? Number(lumModNode.attrs.val) / 100000 : 1
    const off = lumOffNode?.attrs.val ? Number(lumOffNode.attrs.val) / 100000 : 0
    const adjust = (ch: number) => Math.max(0, Math.min(255, Math.round(ch * mod + 255 * off)))
    r = adjust(r)
    g = adjust(g)
    b = adjust(b)
  }
  if (alphaNode?.attrs.val) {
    alpha = Math.max(0, Math.min(1, Number(alphaNode.attrs.val) / 100000))
  }

  r = Math.max(0, Math.min(255, r))
  g = Math.max(0, Math.min(255, g))
  b = Math.max(0, Math.min(255, b))

  if (alpha < 0.99) {
    return `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(2)})`
  }
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`
}

function resolveColorNode(container: XmlNode | undefined, theme: ThemeColorMap): string | undefined {
  if (!container) return undefined
  const srgb = child(container, 'a:srgbClr')
  if (srgb?.attrs.val && /^[0-9A-Fa-f]{6}$/.test(srgb.attrs.val)) {
    return applyColorModifiers(srgb.attrs.val, srgb)
  }
  const scheme = child(container, 'a:schemeClr')
  if (scheme?.attrs.val) {
    const base = theme[scheme.attrs.val]
    if (base) return applyColorModifiers(base, scheme)
  }
  const sys = child(container, 'a:sysClr')
  if (sys?.attrs.lastClr && /^[0-9A-Fa-f]{6}$/.test(sys.attrs.lastClr)) {
    return applyColorModifiers(sys.attrs.lastClr, sys)
  }
  return undefined
}

function resolveFill(
  spPr: XmlNode | undefined,
  theme: ThemeColorMap,
): { bgColor?: string; bgGradient?: string } {
  if (!spPr) return {}
  if (child(spPr, 'a:noFill')) return {}
  const solid = child(spPr, 'a:solidFill')
  if (solid) {
    const c = resolveColorNode(solid, theme)
    return c ? { bgColor: c } : {}
  }
  const grad = child(spPr, 'a:gradFill')
  if (grad) {
    const gsLst = child(grad, 'a:gsLst')
    const stops: string[] = []
    for (const gs of childrenOf(gsLst, 'a:gs')) {
      const c = resolveColorNode(gs, theme)
      const pos = gs.attrs.pos ? Math.round(Number(gs.attrs.pos) / 1000) : undefined
      if (c) stops.push(pos !== undefined ? `${c} ${pos}%` : c)
    }
    if (stops.length >= 2) {
      const lin = child(grad, 'a:lin')
      const deg = lin?.attrs.ang ? Math.round(Number(lin.attrs.ang) / 60000) + 90 : 135
      return { bgGradient: `linear-gradient(${deg}deg, ${stops.join(', ')})` }
    }
  }
  return {}
}

// ============================================================================
// Coordinate & Group Transform Helpers (ported from pptx-template-editor)
// ============================================================================

interface EmuPos {
  x: number
  y: number
  width: number
  height: number
  rotation?: number
}

interface GroupTransform {
  offX: number
  offY: number
  extCx: number
  extCy: number
  chOffX: number
  chOffY: number
  chExtCx: number
  chExtCy: number
}

function extractPosFromXfrm(xfrm: XmlNode | undefined): EmuPos | null {
  if (!xfrm) return null
  const off = child(xfrm, 'a:off')
  const ext = child(xfrm, 'a:ext')
  if (!off || !ext) return null
  const x = parseInt(off.attrs.x || '0', 10)
  const y = parseInt(off.attrs.y || '0', 10)
  const width = parseInt(ext.attrs.cx || '0', 10)
  const height = parseInt(ext.attrs.cy || '0', 10)
  if (!Number.isFinite(width) || !Number.isFinite(height) || (width <= 0 && height <= 0)) return null
  const rotRaw = xfrm.attrs.rot ? parseInt(xfrm.attrs.rot, 10) / 60000 : 0
  return { x, y, width, height, rotation: Math.abs(rotRaw) > 0.5 ? Number(rotRaw.toFixed(1)) : undefined }
}

function extractGroupTransform(grpSpPr: XmlNode | undefined): GroupTransform | null {
  const xfrm = child(grpSpPr, 'a:xfrm')
  if (!xfrm) return null
  const off = child(xfrm, 'a:off')
  const ext = child(xfrm, 'a:ext')
  const chOff = child(xfrm, 'a:chOff')
  const chExt = child(xfrm, 'a:chExt')

  const offX = parseInt(off?.attrs.x || '0', 10)
  const offY = parseInt(off?.attrs.y || '0', 10)
  const extCx = parseInt(ext?.attrs.cx || '0', 10)
  const extCy = parseInt(ext?.attrs.cy || '0', 10)
  const chOffX = chOff?.attrs.x !== undefined ? parseInt(chOff.attrs.x, 10) : offX
  const chOffY = chOff?.attrs.y !== undefined ? parseInt(chOff.attrs.y, 10) : offY
  const chExtCx = chExt?.attrs.cx !== undefined ? parseInt(chExt.attrs.cx, 10) : extCx
  const chExtCy = chExt?.attrs.cy !== undefined ? parseInt(chExt.attrs.cy, 10) : extCy
  return { offX, offY, extCx, extCy, chOffX, chOffY, chExtCx, chExtCy }
}

function applyGroupChain(pos: EmuPos, chain: GroupTransform[]): EmuPos {
  let cur = { ...pos }
  for (let i = chain.length - 1; i >= 0; i--) {
    const tr = chain[i]
    const sx = tr.chExtCx !== 0 ? tr.extCx / tr.chExtCx : 1
    const sy = tr.chExtCy !== 0 ? tr.extCy / tr.chExtCy : 1
    cur = {
      ...cur,
      x: Math.round(tr.offX + (cur.x - tr.chOffX) * sx),
      y: Math.round(tr.offY + (cur.y - tr.chOffY) * sy),
      width: Math.round(cur.width * sx),
      height: Math.round(cur.height * sy),
    }
  }
  return cur
}

function emuToBox(pos: EmuPos, slideW: number, slideH: number): PptxBox {
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
  return {
    x: Number(clamp((pos.x / slideW) * 100, -10, 99).toFixed(2)),
    y: Number(clamp((pos.y / slideH) * 100, -10, 99).toFixed(2)),
    w: Number(clamp((pos.width / slideW) * 100, 0.2, 110).toFixed(2)),
    h: Number(clamp((pos.height / slideH) * 100, 0.2, 110).toFixed(2)),
  }
}

// ============================================================================
// Path & Rels Helpers
// ============================================================================

function resolveZipPath(baseFile: string, relTarget: string): string {
  if (relTarget.startsWith('/')) return relTarget.slice(1)
  const baseParts = baseFile.split('/').slice(0, -1)
  for (const seg of relTarget.split('/')) {
    if (seg === '..') baseParts.pop()
    else if (seg && seg !== '.') baseParts.push(seg)
  }
  return baseParts.join('/')
}

async function parseRelsForFile(
  zip: JSZip,
  xmlPath: string,
): Promise<Map<string, { target: string; type: string }>> {
  const map = new Map<string, { target: string; type: string }>()
  const parts = xmlPath.split('/')
  const fileName = parts.pop() || ''
  const relsPath = [...parts, '_rels', `${fileName}.rels`].join('/')
  const relFile = zip.files[relsPath]
  if (!relFile) return map
  const relXml = await relFile.async('text')
  const tree = parseXmlTree(relXml)
  const rels = child(tree, 'Relationships')
  for (const rel of childrenOf(rels, 'Relationship')) {
    if (rel.attrs.Id && rel.attrs.Target) {
      map.set(rel.attrs.Id, {
        target: resolveZipPath(xmlPath, rel.attrs.Target),
        type: rel.attrs.Type || '',
      })
    }
  }
  return map
}

async function loadMediaDataUri(
  zip: JSZip,
  mediaPath: string,
  cache: Map<string, string | null>,
): Promise<string | null> {
  if (cache.has(mediaPath)) return cache.get(mediaPath) ?? null
  const file = zip.files[mediaPath]
  if (!file) {
    cache.set(mediaPath, null)
    return null
  }
  const ext = mediaPath.split('.').pop()?.toLowerCase() || ''
  if (!['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'bmp'].includes(ext)) {
    cache.set(mediaPath, null)
    return null
  }
  const buf = await file.async('nodebuffer')
  if (buf.length > 4 * 1024 * 1024) {
    cache.set(mediaPath, null)
    return null
  }
  const mime = ext === 'jpg' ? 'image/jpeg' : ext === 'svg' ? 'image/svg+xml' : `image/${ext}`
  const uri = `data:${mime};base64,${buf.toString('base64')}`
  cache.set(mediaPath, uri)
  return uri
}

// ============================================================================
// Text & Table Extraction
// ============================================================================

function parseParagraphsFromTxBody(
  txBody: XmlNode,
  theme: ThemeColorMap,
  defaults: { fontSizePt?: number; bold?: boolean; color?: string; align?: PptxParagraph['align'] },
): PptxParagraph[] {
  const paragraphs: PptxParagraph[] = []
  let autoNumCounter = 1

  for (const pNode of childrenOf(txBody, 'a:p')) {
    const pPr = child(pNode, 'a:pPr')
    const algn = pPr?.attrs.algn
    const align: PptxParagraph['align'] =
      algn === 'ctr' ? 'center'
        : algn === 'r' ? 'right'
          : algn === 'just' ? 'justify'
            : defaults.align || 'left'

    let bullet: string | undefined
    if (pPr && !child(pPr, 'a:buNone')) {
      const buChar = child(pPr, 'a:buChar')
      const buAuto = child(pPr, 'a:buAutoNum')
      if (buChar?.attrs.char) bullet = buChar.attrs.char
      else if (buAuto) bullet = `${autoNumCounter++}.`
    }

    const defRPr = child(pPr, 'a:defRPr')
    const paraDefaultPt = defRPr?.attrs.sz ? parseInt(defRPr.attrs.sz, 10) / 100 : defaults.fontSizePt
    const paraDefaultColor = resolveColorNode(child(defRPr, 'a:solidFill'), theme) || defaults.color
    const paraDefaultBold = defRPr?.attrs.b === '1' || defRPr?.attrs.b === 'true' || defaults.bold

    const runs: PptxTextRun[] = []
    for (const c of pNode.children) {
      if (c.tag === 'a:r' || c.tag === 'a:fld') {
        const tNode = child(c, 'a:t')
        const text = tNode ? collectText(tNode) : ''
        if (!text) continue
        const rPr = child(c, 'a:rPr')
        const sz = rPr?.attrs.sz ? parseInt(rPr.attrs.sz, 10) / 100 : paraDefaultPt
        const bAttr = rPr?.attrs.b
        const bold = bAttr !== undefined ? (bAttr === '1' || bAttr === 'true') : Boolean(paraDefaultBold)
        const italic = rPr?.attrs.i === '1' || rPr?.attrs.i === 'true'
        const underline = Boolean(rPr?.attrs.u && rPr.attrs.u !== 'none')
        const color = resolveColorNode(child(rPr, 'a:solidFill'), theme) || paraDefaultColor
        const latin = child(rPr, 'a:latin')
        const ea = child(rPr, 'a:ea')
        const fontFamily = ea?.attrs.typeface || latin?.attrs.typeface
        runs.push({ text, fontSizePt: sz, bold, italic, underline, color, fontFamily })
      } else if (c.tag === 'a:br') {
        runs.push({ text: '\n' })
      }
    }

    if (runs.length > 0 && runs.some(r => r.text.trim().length > 0)) {
      paragraphs.push({ align, bullet, runs })
    }
  }
  return paragraphs
}

function parseTableFromNode(
  tblNode: XmlNode,
  theme: ThemeColorMap,
): { colWidthsPct?: number[]; rows: PptxTableCell[][] } {
  const tblGrid = child(tblNode, 'a:tblGrid')
  const gridCols = childrenOf(tblGrid, 'a:gridCol').map(c => parseInt(c.attrs.w || '0', 10)).filter(n => n > 0)
  const totalGridW = gridCols.reduce((a, b) => a + b, 0)
  const colWidthsPct = totalGridW > 0 ? gridCols.map(w => Number(((w / totalGridW) * 100).toFixed(2))) : undefined

  const rows: PptxTableCell[][] = []
  for (const tr of childrenOf(tblNode, 'a:tr')) {
    const row: PptxTableCell[] = []
    for (const tc of childrenOf(tr, 'a:tc')) {
      // 跳过被横向或纵向合并覆盖的占位单元格
      if (tc.attrs.hMerge === '1' || tc.attrs.vMerge === '1') continue
      const colSpan = Math.max(1, parseInt(tc.attrs.gridSpan || '1', 10))
      const rowSpan = Math.max(1, parseInt(tc.attrs.rowSpan || '1', 10))
      const tcPr = child(tc, 'a:tcPr')
      const { bgColor } = resolveFill(tcPr, theme)
      const txBody = child(tc, 'a:txBody')
      const paragraphs = txBody ? parseParagraphsFromTxBody(txBody, theme, { fontSizePt: 11 }) : []
      const text = paragraphs.map(p => p.runs.map(r => r.text).join('')).join('\n').trim()
      const firstRun = paragraphs[0]?.runs[0]
      row.push({
        text,
        paragraphs: paragraphs.length > 0 ? paragraphs : undefined,
        colSpan,
        rowSpan,
        bgColor,
        textColor: firstRun?.color,
        bold: firstRun?.bold,
        align: paragraphs[0]?.align === 'center' ? 'center' : paragraphs[0]?.align === 'right' ? 'right' : 'left',
      })
    }
    if (row.length > 0) rows.push(row)
    if (rows.length >= 40) break
  }
  return { colWidthsPct, rows }
}

// ============================================================================
// Placeholder & Layout Inheritance
// ============================================================================

interface PlaceholderDef {
  pos?: EmuPos
  fontSizePt?: number
  bold?: boolean
  color?: string
  align?: PptxParagraph['align']
}

interface ParsedTemplateLayer {
  bgColor?: string
  bgGradient?: string
  bgImage?: string
  placeholders: Map<string, PlaceholderDef>
  decorElements: PptxSlideElement[]
}

function phKey(type?: string, idx?: string): string {
  return `${type || ''}:${idx || ''}`
}

async function parseBackground(
  cSld: XmlNode | undefined,
  rels: Map<string, { target: string; type: string }>,
  zip: JSZip,
  theme: ThemeColorMap,
  mediaCache: Map<string, string | null>,
): Promise<{ bgColor?: string; bgGradient?: string; bgImage?: string }> {
  const bg = child(cSld, 'p:bg')
  if (!bg) return {}
  const bgPr = child(bg, 'p:bgPr')
  if (bgPr) {
    const blipFill = child(bgPr, 'a:blipFill')
    const blip = child(blipFill, 'a:blip')
    const rId = blip?.attrs['r:embed']
    if (rId && rels.has(rId)) {
      const uri = await loadMediaDataUri(zip, rels.get(rId)!.target, mediaCache)
      if (uri) return { bgImage: uri }
    }
    const fill = resolveFill(bgPr, theme)
    if (fill.bgColor || fill.bgGradient) return fill
  }
  const bgRef = child(bg, 'p:bgRef')
  if (bgRef) {
    const c = resolveColorNode(bgRef, theme)
    if (c) return { bgColor: c }
  }
  return {}
}

/** 递归解析 <p:spTree> 或 <p:grpSp> 中的所有元素（严格保持 Z-order 与组仿射变换） */
async function parseSpTreeElements(
  containerNode: XmlNode,
  ctx: {
    zip: JSZip
    rels: Map<string, { target: string; type: string }>
    theme: ThemeColorMap
    mediaCache: Map<string, string | null>
    slideW: number
    slideH: number
    placeholders?: Map<string, PlaceholderDef>
    skipPlaceholders?: boolean
    groupChain: GroupTransform[]
    outElements: PptxSlideElement[]
    outTexts?: string[]
    outImages?: string[]
    titleRef?: { value: string }
  },
): Promise<void> {
  for (const node of containerNode.children) {
    const tag = node.tag

    // 1. 组合图形（递归仿射变换）
    if (tag === 'p:grpSp') {
      const grpSpPr = child(node, 'p:grpSpPr')
      const tr = extractGroupTransform(grpSpPr)
      const nextChain = tr ? [...ctx.groupChain, tr] : ctx.groupChain
      await parseSpTreeElements(node, { ...ctx, groupChain: nextChain })
      continue
    }

    // 2. 图片 (<p:pic>)
    if (tag === 'p:pic') {
      const nvPicPr = child(node, 'p:nvPicPr')
      const nvPr = child(nvPicPr, 'p:nvPr')
      if (ctx.skipPlaceholders && child(nvPr, 'p:ph')) continue

      const spPr = child(node, 'p:spPr')
      let pos = extractPosFromXfrm(child(spPr, 'a:xfrm'))
      if (!pos) continue
      if (ctx.groupChain.length > 0) pos = applyGroupChain(pos, ctx.groupChain)

      const blipFill = child(node, 'p:blipFill')
      const blip = child(blipFill, 'a:blip')
      const rId = blip?.attrs['r:embed']
      if (!rId || !ctx.rels.has(rId)) continue
      const uri = await loadMediaDataUri(ctx.zip, ctx.rels.get(rId)!.target, ctx.mediaCache)
      if (!uri) continue

      ctx.outElements.push({
        kind: 'image',
        box: emuToBox(pos, ctx.slideW, ctx.slideH),
        rotation: pos.rotation,
        src: uri,
      })
      if (ctx.outImages && ctx.outImages.length < 10) ctx.outImages.push(uri)
      continue
    }

    // 3. 表格 (<p:graphicFrame>)
    if (tag === 'p:graphicFrame') {
      const xfrm = child(node, 'p:xfrm')
      let pos = extractPosFromXfrm(xfrm)
      if (!pos) continue
      if (ctx.groupChain.length > 0) pos = applyGroupChain(pos, ctx.groupChain)

      const graphic = child(node, 'a:graphic')
      const graphicData = child(graphic, 'a:graphicData')
      const tbl = child(graphicData, 'a:tbl')
      if (!tbl) continue

      const { colWidthsPct, rows } = parseTableFromNode(tbl, ctx.theme)
      if (rows.length === 0) continue

      ctx.outElements.push({
        kind: 'table',
        box: emuToBox(pos, ctx.slideW, ctx.slideH),
        colWidthsPct,
        rows,
      })
      if (ctx.outTexts) {
        for (const r of rows.slice(0, 8)) {
          const line = r.map(c => c.text).filter(Boolean).join(' | ')
          if (line) ctx.outTexts.push(line)
        }
      }
      continue
    }

    // 4. 连接线/分割线 (<p:cxnSp>)
    if (tag === 'p:cxnSp') {
      const spPr = child(node, 'p:spPr')
      let pos = extractPosFromXfrm(child(spPr, 'a:xfrm'))
      if (!pos) continue
      if (ctx.groupChain.length > 0) pos = applyGroupChain(pos, ctx.groupChain)
      const ln = child(spPr, 'a:ln')
      const strokeColor = resolveColorNode(child(ln, 'a:solidFill'), ctx.theme) || '#cbd5e1'
      const box = emuToBox(pos, ctx.slideW, ctx.slideH)
      // 水平或垂直细线
      if (box.h < 0.6) box.h = 0.25
      if (box.w < 0.6) box.w = 0.25
      ctx.outElements.push({
        kind: 'shape',
        box,
        rotation: pos.rotation,
        bgColor: strokeColor,
      })
      continue
    }

    // 5. 文本框 / 形状 (<p:sp>)
    if (tag === 'p:sp') {
      const nvSpPr = child(node, 'p:nvSpPr')
      const nvPr = child(nvSpPr, 'p:nvPr')
      const phNode = child(nvPr, 'p:ph')
      if (ctx.skipPlaceholders && phNode) continue

      const phType = phNode?.attrs.type
      const phIdx = phNode?.attrs.idx
      const inherited =
        ctx.placeholders?.get(phKey(phType, phIdx)) ||
        (phIdx ? ctx.placeholders?.get(phKey('', phIdx)) : undefined) ||
        (phType ? ctx.placeholders?.get(phKey(phType, '')) : undefined)

      const spPr = child(node, 'p:spPr')
      let pos = extractPosFromXfrm(child(spPr, 'a:xfrm')) || inherited?.pos || null
      if (!pos) continue
      if (ctx.groupChain.length > 0 && extractPosFromXfrm(child(spPr, 'a:xfrm'))) {
        pos = applyGroupChain(pos, ctx.groupChain)
      }

      const { bgColor, bgGradient } = resolveFill(spPr, ctx.theme)
      const ln = child(spPr, 'a:ln')
      const borderColor = ln && !child(ln, 'a:noFill') ? resolveColorNode(child(ln, 'a:solidFill'), ctx.theme) : undefined
      const borderWidthPx = ln?.attrs.w ? Math.max(1, Math.min(4, Math.round(parseInt(ln.attrs.w, 10) / 12700))) : borderColor ? 1 : undefined

      const prstGeom = child(spPr, 'a:prstGeom')?.attrs.prst
      const borderRadius =
        prstGeom === 'ellipse' ? '9999px'
          : prstGeom === 'roundRect' ? '8px'
            : undefined

      const txBody = child(node, 'p:txBody')
      const bodyPr = child(txBody, 'a:bodyPr')
      const anchor = bodyPr?.attrs.anchor
      const vAlign: 'top' | 'middle' | 'bottom' =
        anchor === 'ctr' ? 'middle' : anchor === 'b' ? 'bottom' : 'top'

      const defaultPt =
        inherited?.fontSizePt ??
        (phType === 'ctrTitle' ? 30 : phType === 'title' ? 22 : phType === 'subTitle' ? 16 : 13)
      const defaultBold = inherited?.bold ?? (phType === 'title' || phType === 'ctrTitle')

      const paragraphs = txBody
        ? parseParagraphsFromTxBody(txBody, ctx.theme, {
            fontSizePt: defaultPt,
            bold: defaultBold,
            color: inherited?.color,
            align: inherited?.align || (phType === 'ctrTitle' || phType === 'subTitle' ? 'center' : 'left'),
          })
        : []

      const box = emuToBox(pos, ctx.slideW, ctx.slideH)

      if (paragraphs.length > 0) {
        ctx.outElements.push({
          kind: 'text',
          box,
          rotation: pos.rotation,
          bgColor,
          bgGradient,
          borderColor,
          borderWidthPx,
          borderRadius,
          vAlign,
          paragraphs,
        })
        const plain = paragraphs.map(p => p.runs.map(r => r.text).join('')).join(' ').trim()
        if (plain) {
          if (ctx.titleRef && !ctx.titleRef.value && (phType === 'title' || phType === 'ctrTitle' || box.y < 18)) {
            ctx.titleRef.value = plain.slice(0, 90)
          }
          ctx.outTexts?.push(plain)
        }
      } else if (bgColor || bgGradient || borderColor) {
        // 装饰性色块/卡片/横条（按真实 Z-order 保留）
        ctx.outElements.push({
          kind: 'shape',
          box,
          rotation: pos.rotation,
          bgColor,
          bgGradient,
          borderColor,
          borderWidthPx,
          borderRadius,
        })
      }
    }
  }
}

async function parseTemplateLayer(
  zip: JSZip,
  xmlPath: string,
  theme: ThemeColorMap,
  mediaCache: Map<string, string | null>,
  slideW: number,
  slideH: number,
  layerCache: Map<string, ParsedTemplateLayer>,
): Promise<ParsedTemplateLayer> {
  const existing = layerCache.get(xmlPath)
  if (existing) return existing

  const empty: ParsedTemplateLayer = { placeholders: new Map(), decorElements: [] }
  const file = zip.files[xmlPath]
  if (!file) {
    layerCache.set(xmlPath, empty)
    return empty
  }

  const xml = await file.async('text')
  const rels = await parseRelsForFile(zip, xmlPath)
  const tree = parseXmlTree(xml)
  const rootTag = child(tree, 'p:sldLayout') || child(tree, 'p:sldMaster')
  const cSld = child(rootTag, 'p:cSld')
  const spTree = child(cSld, 'p:spTree')

  // 若是 layout，先递归继承其所属 slideMaster
  let masterLayer: ParsedTemplateLayer | null = null
  for (const rel of rels.values()) {
    if (rel.type.includes('/slideMaster') && rel.target !== xmlPath) {
      masterLayer = await parseTemplateLayer(zip, rel.target, theme, mediaCache, slideW, slideH, layerCache)
      break
    }
  }

  const bg = await parseBackground(cSld, rels, zip, theme, mediaCache)
  const placeholders = new Map<string, PlaceholderDef>(masterLayer ? masterLayer.placeholders : [])

  if (spTree) {
    for (const sp of childrenOf(spTree, 'p:sp')) {
      const nvSpPr = child(sp, 'p:nvSpPr')
      const ph = child(child(nvSpPr, 'p:nvPr'), 'p:ph')
      if (!ph) continue
      const spPr = child(sp, 'p:spPr')
      const pos = extractPosFromXfrm(child(spPr, 'a:xfrm')) || undefined
      const txBody = child(sp, 'p:txBody')
      const firstP = child(txBody, 'a:p')
      const firstRPr = child(child(firstP, 'a:r'), 'a:rPr') || child(child(firstP, 'a:pPr'), 'a:defRPr')
      const fontSizePt = firstRPr?.attrs.sz ? parseInt(firstRPr.attrs.sz, 10) / 100 : undefined
      const color = resolveColorNode(child(firstRPr, 'a:solidFill'), theme)
      const def: PlaceholderDef = {
        pos,
        fontSizePt,
        bold: firstRPr?.attrs.b === '1' || firstRPr?.attrs.b === 'true' || undefined,
        color,
      }
      if (pos || fontSizePt || color) {
        placeholders.set(phKey(ph.attrs.type, ph.attrs.idx), def)
        if (ph.attrs.type && !placeholders.has(phKey(ph.attrs.type, ''))) {
          placeholders.set(phKey(ph.attrs.type, ''), def)
        }
      }
    }
  }

  const decorElements: PptxSlideElement[] = masterLayer ? [...masterLayer.decorElements] : []
  if (spTree) {
    await parseSpTreeElements(spTree, {
      zip,
      rels,
      theme,
      mediaCache,
      slideW,
      slideH,
      skipPlaceholders: true,
      groupChain: [],
      outElements: decorElements,
    })
  }

  const result: ParsedTemplateLayer = {
    bgColor: bg.bgColor || masterLayer?.bgColor,
    bgGradient: bg.bgGradient || masterLayer?.bgGradient,
    bgImage: bg.bgImage || masterLayer?.bgImage,
    placeholders,
    decorElements,
  }
  layerCache.set(xmlPath, result)
  return result
}

// ============================================================================
// Main Entry
// ============================================================================

/** 解析 PPTX 全部幻灯片（完整主题、母版/版式继承、组仿射变换与真实 Z-order） */
export async function parsePptxPositionedDeck(buffer: Buffer, maxSlides = 40): Promise<PptxParsedDeck> {
  const zip = await JSZip.loadAsync(buffer)

  // 1. 画布尺寸（默认 16:9 widescreen）
  let slideWidthEmu = 12_192_000
  let slideHeightEmu = 6_858_000
  const presFile = zip.files['ppt/presentation.xml']
  if (presFile) {
    const presXml = await presFile.async('text')
    const tree = parseXmlTree(presXml)
    const sldSz = child(child(tree, 'p:presentation'), 'p:sldSz')
    const cx = parseInt(sldSz?.attrs.cx || '0', 10)
    const cy = parseInt(sldSz?.attrs.cy || '0', 10)
    if (cx > 0 && cy > 0) {
      slideWidthEmu = cx
      slideHeightEmu = cy
    }
  }
  const aspectRatio = Number((slideWidthEmu / slideHeightEmu).toFixed(4))

  // 2. 加载主题配色表
  const themePath = Object.keys(zip.files).find(p => /^ppt\/theme\/theme\d+\.xml$/i.test(p))
  const themeXml = themePath ? await zip.files[themePath].async('text') : null
  const theme = parseThemeColors(themeXml)

  const mediaCache = new Map<string, string | null>()
  const layerCache = new Map<string, ParsedTemplateLayer>()

  const slidePaths = Object.keys(zip.files)
    .filter(p => /^ppt\/slides\/slide\d+\.xml$/i.test(p))
    .sort((a, b) => Number(a.match(/slide(\d+)\.xml/i)?.[1] ?? 0) - Number(b.match(/slide(\d+)\.xml/i)?.[1] ?? 0))

  const slides: PptxPositionedSlide[] = []

  for (let i = 0; i < Math.min(maxSlides, slidePaths.length); i++) {
    const sp = slidePaths[i]
    const xml = await zip.files[sp].async('text')
    const rels = await parseRelsForFile(zip, sp)
    const tree = parseXmlTree(xml)
    const sld = child(tree, 'p:sld')
    const cSld = child(sld, 'p:cSld')
    const spTree = child(cSld, 'p:spTree')

    // 继承所属 slideLayout（及 slideMaster）的背景、Logo/装饰层与占位符坐标
    let layoutLayer: ParsedTemplateLayer | null = null
    for (const rel of rels.values()) {
      if (rel.type.includes('/slideLayout')) {
        layoutLayer = await parseTemplateLayer(zip, rel.target, theme, mediaCache, slideWidthEmu, slideHeightEmu, layerCache)
        break
      }
    }

    const slideBg = await parseBackground(cSld, rels, zip, theme, mediaCache)
    const elements: PptxSlideElement[] = layoutLayer ? [...layoutLayer.decorElements] : []
    const texts: string[] = []
    const images: string[] = []
    const titleRef = { value: '' }

    if (spTree) {
      await parseSpTreeElements(spTree, {
        zip,
        rels,
        theme,
        mediaCache,
        slideW: slideWidthEmu,
        slideH: slideHeightEmu,
        placeholders: layoutLayer?.placeholders,
        groupChain: [],
        outElements: elements,
        outTexts: texts,
        outImages: images,
        titleRef,
      })
    }

    slides.push({
      index: i + 1,
      title: titleRef.value || texts[0]?.slice(0, 90) || `第 ${i + 1} 页`,
      bgColor: slideBg.bgColor || layoutLayer?.bgColor,
      bgGradient: slideBg.bgGradient || layoutLayer?.bgGradient,
      bgImage: slideBg.bgImage || layoutLayer?.bgImage,
      elements,
      texts: texts.slice(0, 30),
      images,
    })
  }

  return {
    slideWidthEmu,
    slideHeightEmu,
    aspectRatio,
    slides,
  }
}
