import type {
  GeniusExperimentProjectSummary,
  GeniusLeadSummary,
} from '@/lib/genius/client'

export interface GeniusPrefillFormValues {
  name: string
  clientOrg: string
  clientContact: string
  owner: string
  methodGoal: string
  priority: 'high' | 'normal' | 'low'
  stage: string
  targetIds: string
  startDate: string
  dueDate: string
  geniusCode: string
  summary: string
  bdOwner: string
  leadSource: string
  estimatedBudget: string
  winProbability: string
  nextFollowUpAt: string
  leadNotes: string
}

/**
 * 根据 Genius 服务类型、电镜方法或评估摘要文本推断默认结构解析方法目标。
 */
export function inferMethodGoalFromText(parts: Array<string | null | undefined>): string {
  const text = parts
    .filter((p): p is string => Boolean(p && p.trim()))
    .join(' ')
    .toLowerCase()

  if (!text) return ''
  if (/(cryo[\s-]?em|cryoem|冷冻电镜|电镜|单颗粒|microed|负染)/i.test(text)) {
    return 'Cryo-EM'
  }
  if (/(x[\s-]?ray|xray|晶体|结晶|衍射|crystal)/i.test(text)) {
    return 'X-ray'
  }
  if (/(nmr|核磁)/i.test(text)) {
    return 'NMR'
  }
  if (/(spr|bli|亲和|蛋白表达|表达纯化|蛋白纯化)/i.test(text)) {
    return '蛋白表达纯化'
  }
  return ''
}

function cleanText(v: string | null | undefined): string {
  return (v ?? '').replace(/\s+/g, ' ').trim()
}

function truncateText(v: string, maxLen: number): string {
  if (v.length <= maxLen) return v
  return `${v.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`
}

function normalizeDateInput(raw: string | null | undefined): string {
  if (!raw) return ''
  const m = raw.trim().match(/^(\d{4}-\d{2}-\d{2})/)
  return m ? m[1] : ''
}

/**
 * 将 Genius CRM 意向线索映射为 ProjectFormModal 表单初始/预填值。
 */
export function mapGeniusLeadToFormValues(
  lead: GeniusLeadSummary,
  currentStage?: string,
): GeniusPrefillFormValues {
  const org = cleanText(lead.organization)
  const contact = cleanText(lead.contactName)
  const services = (lead.services ?? []).map(cleanText).filter(Boolean)
  const owners = (lead.owners ?? []).map(cleanText).filter(Boolean)
  const uniprots = Array.from(
    new Set((lead.uniprots ?? []).map(u => u.trim().toUpperCase()).filter(Boolean)),
  )
  const excerpt = cleanText(lead.feasibilityExcerpt)
  const remark = cleanText(lead.remark)
  const statusName = cleanText(lead.statusName)

  const nameParts = [org || 'Genius 客户']
  if (uniprots[0]) {
    nameParts.push(uniprots[0])
  } else if (services[0]) {
    nameParts.push(services[0])
  }
  const name = `${nameParts.join(' ')} 意向评估`

  const methodGoal =
    inferMethodGoalFromText([...services, excerpt, remark]) || 'Cryo-EM'

  const stage =
    currentStage === 'lead'
      ? 'lead'
      : lead.isWon
        ? 'contracted'
        : 'evaluating'

  const priority: 'high' | 'normal' =
    lead.isWon || lead.hasEvalForm || lead.feasibilityCount > 0 ? 'high' : 'normal'

  const winProbability = lead.isWon
    ? '90'
    : lead.hasEvalForm || lead.feasibilityCount > 0
      ? '60'
      : '40'

  const summaryLines: string[] = []
  if (statusName) summaryLines.push(`Genius 线索状态：${statusName}`)
  if (services.length > 0) summaryLines.push(`意向服务：${services.join('、')}`)
  if (excerpt) summaryLines.push(`可行性评估摘录：${truncateText(excerpt, 360)}`)
  if (remark) summaryLines.push(`商务备注：${truncateText(remark, 240)}`)

  const noteLines: string[] = []
  if (statusName) noteLines.push(`CRM 状态：${statusName}`)
  if (services.length > 0) noteLines.push(`需求方向：${services.join('、')}`)
  if (lead.attachments?.length) {
    noteLines.push(
      `关联附件：${lead.attachments.length} 份${lead.hasEvalForm ? '（含 .docx 评估表）' : ''}`,
    )
  }
  if (remark) noteLines.push(`备注：${truncateText(remark, 200)}`)

  return {
    name,
    clientOrg: org,
    clientContact: contact,
    owner: owners[0] ?? '',
    methodGoal,
    priority,
    stage,
    targetIds: uniprots.join(', '),
    startDate: normalizeDateInput(lead.updatedAt) || new Date().toISOString().slice(0, 10),
    dueDate: '',
    geniusCode: lead.leadId ? `LEAD-${lead.leadId}` : '',
    summary: summaryLines.join('\n'),
    bdOwner: owners.join('、'),
    leadSource: 'Genius 商机同步',
    estimatedBudget: '',
    winProbability,
    nextFollowUpAt: '',
    leadNotes: noteLines.join('；'),
  }
}

/**
 * 将 Genius 研发项目映射为 ProjectFormModal 表单预填值。
 */
export function mapGeniusExperimentToFormValues(
  proj: GeniusExperimentProjectSummary,
  currentStage?: string,
): GeniusPrefillFormValues {
  const org = cleanText(proj.customerOrg)
  const contact = cleanText(proj.customerName)
  const scientists = (proj.scientistNames ?? []).map(cleanText).filter(Boolean)
  const creator = cleanText(proj.creatorName)
  const emMethods = (proj.emMethods ?? []).map(cleanText).filter(Boolean)
  const uniprot = cleanText(proj.primaryTarget?.uniprotId).toUpperCase()

  const name =
    cleanText(proj.name) ||
    `${org || cleanText(proj.code) || 'Genius'} 结构解析项目`

  const methodGoal =
    inferMethodGoalFromText([
      ...emMethods,
      proj.projectType,
      proj.businessType,
      proj.emResearchObject,
      proj.name,
    ]) || 'Cryo-EM'

  const stage =
    currentStage === 'lead'
      ? 'lead'
      : proj.suggestedStage || 'evaluating'

  const summaryLines: string[] = []
  const metaTags = [proj.projectType, proj.businessType, proj.status]
    .map(cleanText)
    .filter(Boolean)
  if (metaTags.length > 0) summaryLines.push(`Genius 项目信息：${metaTags.join(' / ')}`)
  if (emMethods.length > 0) summaryLines.push(`实验方法：${emMethods.join('、')}`)
  if (proj.targetResolutionA) summaryLines.push(`目标分辨率：${proj.targetResolutionA} Å`)
  if (proj.emResearchObject) summaryLines.push(`研究对象：${cleanText(proj.emResearchObject)}`)
  if (proj.primaryTarget?.name) {
    const extra = [proj.primaryTarget.proteinType, proj.primaryTarget.expressionSystem]
      .map(cleanText)
      .filter(Boolean)
      .join(' / ')
    summaryLines.push(
      `主靶点：${cleanText(proj.primaryTarget.name)}${extra ? `（${extra}）` : ''}`,
    )
  }

  return {
    name,
    clientOrg: org,
    clientContact: contact,
    owner: scientists[0] ?? creator,
    methodGoal,
    priority: proj.progressPercent >= 50 ? 'high' : 'normal',
    stage,
    targetIds: uniprot,
    startDate: normalizeDateInput(proj.startDate) || new Date().toISOString().slice(0, 10),
    dueDate: normalizeDateInput(proj.endDate),
    geniusCode: cleanText(proj.code),
    summary: summaryLines.join('\n'),
    bdOwner: creator,
    leadSource: 'Genius 商机同步',
    estimatedBudget: '',
    winProbability: '95',
    nextFollowUpAt: '',
    leadNotes: `由 Genius 研发项目 ${cleanText(proj.code) || proj.id} 同步（状态：${cleanText(proj.status) || '进行中'}，进度 ${proj.progressPercent}%）`,
  }
}
