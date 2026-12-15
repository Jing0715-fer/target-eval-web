/**
 * 零额外依赖的原生 Microsoft Word (.docx) 客户进展报告生成器（Phase 7）。
 * 基于项目已安装的 JSZip 直接构建符合 OOXML 标准的 .docx 文件，
 * 包含项目抬头、基础信息表、构建体筛选矩阵表、实验进展与交付物验收清单。
 */
import JSZip from 'jszip'
import {
  CONSTRUCT_STATUS_MAP,
  DELIVERABLE_KINDS,
  DELIVERABLE_STATUSES,
  MILESTONE_STATUSES,
  STAGE_MAP,
} from './constants'
import { getProjectDetail } from './service'

const KIND_LABEL: Record<string, string> = Object.fromEntries(DELIVERABLE_KINDS.map(k => [k.key, k.label]))
const DSTATUS_LABEL: Record<string, string> = Object.fromEntries(DELIVERABLE_STATUSES.map(s => [s.key, s.label]))
const MSTATUS_LABEL: Record<string, string> = Object.fromEntries(MILESTONE_STATUSES.map(s => [s.key, s.label]))

function escXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function p(text: string, opts: { bold?: boolean; size?: number; color?: string; spaceBefore?: number; spaceAfter?: number } = {}): string {
  const sz = (opts.size ?? 10.5) * 2
  const rPr = [
    `<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Microsoft YaHei"/>`,
    opts.bold ? `<w:b/>` : '',
    `<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/>`,
    opts.color ? `<w:color w:val="${opts.color}"/>` : '',
  ].filter(Boolean).join('')
  const pPr = `<w:spacing w:before="${opts.spaceBefore ?? 60}" w:after="${opts.spaceAfter ?? 80}" w:line="300" w:lineRule="auto"/>`
  return `<w:p><w:pPr>${pPr}</w:pPr><w:r><w:rPr>${rPr}</w:rPr><w:t xml:space="preserve">${escXml(text)}</w:t></w:r></w:p>`
}

function heading(text: string): string {
  return `<w:p><w:pPr><w:spacing w:before="220" w:after="100"/><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="4" w:color="5E6AD2"/></w:pBdr></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Microsoft YaHei"/><w:b/><w:sz w:val="26"/><w:szCs w:val="26"/><w:color w:val="1E293B"/></w:rPr><w:t xml:space="preserve">${escXml(text)}</w:t></w:r></w:p>`
}

function table(headers: string[], rows: string[][]): string {
  const colW = Math.floor(9000 / Math.max(1, headers.length))
  const mkCell = (text: string, isHeader: boolean) => `
    <w:tc>
      <w:tcPr>
        <w:tcW w:w="${colW}" w:type="dxa"/>
        ${isHeader ? '<w:shd w:val="clear" w:color="auto" w:fill="EEF2FF"/>' : ''}
        <w:tcMar><w:top w:w="70" w:type="dxa"/><w:bottom w:w="70" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tcMar>
      </w:tcPr>
      ${p(text || '—', { bold: isHeader, size: 9.5, color: isHeader ? '1E293B' : '334155', spaceBefore: 20, spaceAfter: 20 })}
    </w:tc>`

  const headerRow = `<w:tr>${headers.map(h => mkCell(h, true)).join('')}</w:tr>`
  const bodyRows = rows.map(r => `<w:tr>${r.map(c => mkCell(c, false)).join('')}</w:tr>`).join('')
  return `
    <w:tbl>
      <w:tblPr>
        <w:tblW w:w="9000" w:type="dxa"/>
        <w:tblBorders>
          <w:top w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
          <w:left w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
          <w:bottom w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
          <w:right w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
          <w:insideH w:val="single" w:sz="4" w:space="0" w:color="E2E8F0"/>
          <w:insideV w:val="single" w:sz="4" w:space="0" w:color="E2E8F0"/>
        </w:tblBorders>
      </w:tblPr>
      ${headerRow}
      ${bodyRows}
    </w:tbl>`
}

export async function buildProjectDocxBuffer(projectId: string): Promise<{ code: string; buffer: Buffer } | null> {
  const detail = await getProjectDetail(projectId)
  if (!detail) return null

  const stageLabel = STAGE_MAP[detail.stage]?.label ?? detail.stage
  const progress = STAGE_MAP[detail.stage]?.progress ?? 0
  const today = new Date().toISOString().slice(0, 10)

  const blocks: string[] = []
  blocks.push(p(`${detail.name}`, { bold: true, size: 18, color: '1E1B4B', spaceBefore: 0, spaceAfter: 40 }))
  blocks.push(p(`项目进展与阶段交付汇报  |  编号：${detail.code}  |  汇报日期：${today}`, { size: 10, color: '64748B', spaceBefore: 0, spaceAfter: 160 }))

  // 一、项目基础信息表
  blocks.push(heading('一、项目概览'))
  blocks.push(table(
    ['项目属性', '详情'],
    [
      ['项目编号 / 阶段', `${detail.code}  ·  ${stageLabel}（总进度约 ${progress}%）`],
      ['客户 / 合作单位', `${detail.clientOrg || '—'}${detail.clientContact ? `（联系人：${detail.clientContact}）` : ''}`],
      ['内部负责人 / 技术路线', `${detail.owner || '—'}  /  ${detail.methodGoal || '—'}`],
      ['关联靶点', detail.targetIds.join(', ') || '—'],
      ['项目计划周期', `${detail.startDate || '—'} 至 ${detail.dueDate || '—'}`],
      ...(detail.geniusCode ? [['Genius LIMS 编号', detail.geniusCode]] : []),
    ],
  ))

  if (detail.summary) {
    blocks.push(p(`背景与目标：${detail.summary}`, { size: 10, color: '334155', spaceBefore: 100 }))
  }

  // 二、构建体矩阵
  if (detail.constructs.length > 0) {
    blocks.push(heading(`二、构建体设计与筛选矩阵（共 ${detail.constructs.length} 个）`))
    blocks.push(table(
      ['构建体', '区间 / 突变', '载体 / 标签', '宿主', '表达 / 可溶性', '状态'],
      detail.constructs.map(c => [
        c.name,
        [c.range, c.mutation].filter(Boolean).join(' / ') || '—',
        [c.vector, c.tag].filter(Boolean).join(' / ') || '—',
        c.host || '—',
        [c.expressionLevel, c.solubility].filter(Boolean).join(' / ') || '—',
        CONSTRUCT_STATUS_MAP[c.status] ?? c.status,
      ]),
    ))
  }

  // 三、实验进展
  if (detail.milestones.length > 0) {
    blocks.push(heading(`三、关键实验进展与参数记录（共 ${detail.milestones.length} 条）`))
    for (const m of detail.milestones) {
      const st = STAGE_MAP[m.stage]?.label ?? m.stage
      const ms = MSTATUS_LABEL[m.status] ?? m.status
      blocks.push(p(`[${m.recordedAt || today}] ${st} · ${ms} — ${m.title}`, { bold: true, size: 10.5, color: '0F172A', spaceBefore: 120, spaceAfter: 40 }))
      const pPairs = [
        m.params.constructRange ? `构建: ${m.params.constructRange}` : '',
        m.params.host ? `宿主: ${m.params.host}` : '',
        m.params.detergent ? `去垢剂: ${m.params.detergent}` : '',
        m.params.buffer ? `缓冲液: ${m.params.buffer}` : '',
        m.params.yieldMgPerL ? `产率/浓度: ${m.params.yieldMgPerL}` : '',
        m.params.gridType ? `载网: ${m.params.gridType}` : '',
        m.params.resolutionA ? `分辨率: ${m.params.resolutionA} Å` : '',
      ].filter(Boolean)
      if (pPairs.length) blocks.push(p(`实验参数：${pPairs.join(' | ')}`, { size: 9.5, color: '475569' }))
      if (m.notes) blocks.push(p(`过程与结果：${m.notes}`, { size: 10, color: '1E293B' }))
    }
  }

  // 四、交付物清单
  if (detail.deliverables.length > 0) {
    blocks.push(heading(`四、交付物清单与验收状态（共 ${detail.deliverables.length} 项）`))
    blocks.push(table(
      ['类别', '交付物名称', '版本', '状态', '交付日期', '说明'],
      detail.deliverables.map(d => [
        KIND_LABEL[d.kind] ?? d.kind,
        d.title,
        d.version || 'v1.0',
        DSTATUS_LABEL[d.status] ?? d.status,
        d.deliveredAt || '—',
        d.notes || (d.fileRef?.startsWith('local-dir://') ? `本地目录: ${d.fileRef.slice('local-dir://'.length)}` : d.fileRef) || '—',
      ]),
    ))
  }

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${blocks.join('\n')}
    <w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"/></w:sectPr>
  </w:body>
</w:document>`

  const zip = new JSZip()
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`,
  )
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`,
  )
  zip.file('word/document.xml', documentXml)

  const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
  return { code: detail.code, buffer }
}
