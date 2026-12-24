/**
 * Phase 12A：LIMS 风险救场诊断闭环引擎（纯函数，前后端共用，零 Node/DB 依赖）
 *
 * 1. 从项目的未确认 Genius LIMS 风险 + 失败/阻塞里程碑 + 淘汰构建体自动推断故障现象与预填描述
 * 2. 将诊断方案结构化为可直接写入台账的「救场实验里程碑」载荷
 * 3. 生成对外脱敏的客户进度沟通草稿（正式邮件版 / 微信群简讯版），自动剥离本地路径与内部敏感措辞
 */
import {
  detectGeniusRiskAlerts,
  mergeGeniusRiskAlerts,
} from '../genius/risk-alerts'
import {
  SYMPTOM_LABELS,
  type TroubleshootPlan,
  type TroubleshootSymptom,
} from '../agent/troubleshoot-shared'
import type { ProjectGeniusMeta, ProjectGeniusRiskAlert } from './service'

export interface RescueContextInput {
  id: string
  code: string
  name: string
  stage: string
  dueDate?: string | null
  owner?: string | null
  clientOrg?: string | null
  geniusMeta?: ProjectGeniusMeta | null
  milestones?: Array<{
    title: string
    status: string
    stage?: string
    notes?: string | null
    lessonsLearned?: string | null
    recordedAt?: string | null
  }>
  constructs?: Array<{
    name: string
    status: string
    notes?: string | null
  }>
}

export interface InferredRescueContext {
  recommendedSymptom: TroubleshootSymptom
  symptomLabel: string
  suggestedDescription: string
  alertKeys: string[]
  unackedAlerts: ProjectGeniusRiskAlert[]
  failedMilestoneCount: number
  droppedConstructCount: number
  hasUrgentRisk: boolean
}

export interface RescueMilestonePayload {
  stage: string
  title: string
  status: 'planned' | 'in_progress'
  owner?: string
  notes: string
  lessonsLearned: string
  recordedAt: string
}

export interface ClientRescueNoticeOptions {
  channel: 'email' | 'wechat'
  estimatedEtaText?: string
  /** 若开启则隐藏客户单位名称（用于多方抄送或脱敏留底） */
  maskClientOrg?: boolean
}

export interface ClientRescueNotice {
  channel: 'email' | 'wechat'
  subject: string
  body: string
}

const SYMPTOM_TO_STAGE: Record<TroubleshootSymptom, string> = {
  low_expression: 'expression',
  insoluble: 'expression',
  degradation: 'expression',
  aggregation: 'purification',
  preferred_orientation: 'cryoem_grid',
  low_resolution: 'data_collection',
  general: 'purification',
}

function detectSymptomFromCorpus(corpus: string, stage: string): TroubleshootSymptom {
  const text = corpus.toLowerCase()
  if (/(聚集|空体积|void\s*volume|aggregat|多聚|sec.*杂峰)/.test(text)) return 'aggregation'
  if (/(包涵体|不可溶|insoluble|沉淀不溶|增溶失败)/.test(text)) return 'insoluble'
  if (/(取向|orientation|气液界面|冰层过薄|冰层过厚|粒子分散)/.test(text)) return 'preferred_orientation'
  if (/(分辨率|resolution|构象柔性|flexib|2d.*模糊|3d.*不收敛)/.test(text)) return 'low_resolution'
  if (/(降解|断裂|条带杂|degrad|cleav|proteoly)/.test(text)) return 'degradation'
  if (/(低表达|无表达|表达量低|不表达|low\s*express|产量极低)/.test(text)) return 'low_expression'

  if (stage === 'cryoem_grid') return 'preferred_orientation'
  if (stage === 'data_collection' || stage === 'structure_solved') return 'low_resolution'
  if (stage === 'purification') return 'aggregation'
  if (stage === 'expression') return 'low_expression'
  return 'general'
}

/** 从项目详情与 LIMS 风险告警中自动推断救场上下文与推荐故障类型 */
export function inferRescueContextFromDetail(
  input: RescueContextInput,
  staleDaysThreshold = 7,
): InferredRescueContext {
  const hasLiveServices = (input.geniusMeta?.services?.length ?? 0) > 0
  const detected = hasLiveServices
    ? detectGeniusRiskAlerts(
        {
          id: input.id,
          code: input.code,
          name: input.name,
          stage: input.stage,
          dueDate: input.dueDate ?? null,
          geniusMeta: input.geniusMeta ?? null,
        },
        { staleDaysThreshold },
      )
    : []
  const merged = hasLiveServices
    ? mergeGeniusRiskAlerts(input.geniusMeta?.riskAlerts, detected).alerts
    : (input.geniusMeta?.riskAlerts ?? [])
  const unackedAlerts = merged.filter(a => !a.acknowledgedAt)

  const failedMilestones = (input.milestones ?? [])
    .filter(m => m.status === 'failed' || m.status === 'blocked')
    .slice(0, 3)

  const droppedConstructs = (input.constructs ?? [])
    .filter(c => c.status === 'dropped')
    .slice(0, 4)

  const corpusParts: string[] = []
  for (const a of unackedAlerts) {
    corpusParts.push(a.title, a.detail)
  }
  for (const m of failedMilestones) {
    corpusParts.push(m.title, m.notes ?? '', m.lessonsLearned ?? '')
  }
  for (const c of droppedConstructs) {
    corpusParts.push(c.name, c.notes ?? '')
  }

  const recommendedSymptom = detectSymptomFromCorpus(corpusParts.join(' '), input.stage)

  const lines: string[] = []
  if (unackedAlerts.length > 0) {
    lines.push('【LIMS 风险预警】')
    for (const a of unackedAlerts.slice(0, 4)) {
      lines.push(`- ${a.title}：${a.detail}`)
    }
  }
  if (failedMilestones.length > 0) {
    lines.push('【近期受阻/失败节点】')
    for (const m of failedMilestones) {
      const extra = m.lessonsLearned || m.notes || ''
      lines.push(`- ${m.title}${extra ? `（${extra.slice(0, 120)}）` : ''}`)
    }
  }
  if (droppedConstructs.length > 0) {
    lines.push(
      `【已淘汰构建体参考】${droppedConstructs.map(c => c.name).join('、')}`,
    )
  }

  return {
    recommendedSymptom,
    symptomLabel: SYMPTOM_LABELS[recommendedSymptom],
    suggestedDescription: lines.join('\n').trim(),
    alertKeys: unackedAlerts.map(a => a.alertKey),
    unackedAlerts,
    failedMilestoneCount: failedMilestones.length,
    droppedConstructCount: droppedConstructs.length,
    hasUrgentRisk: unackedAlerts.some(a => a.severity === 'high') || failedMilestones.length > 0,
  }
}

/** 将救场诊断方案转化为可直接写入项目台账的「救场实验里程碑」载荷 */
export function buildRescueMilestonePayload(opts: {
  symptom: TroubleshootSymptom
  plan: TroubleshootPlan
  projectStage?: string
  owner?: string | null
  today?: string
}): RescueMilestonePayload {
  const stage =
    opts.symptom === 'general' && opts.projectStage
      ? opts.projectStage
      : SYMPTOM_TO_STAGE[opts.symptom]
  const label = SYMPTOM_LABELS[opts.symptom]
  const recordedAt = opts.today || new Date().toISOString().slice(0, 10)

  const fixesText = opts.plan.immediateProtocolFixes
    .map((step, i) => `${i + 1}. ${step}`)
    .join('\n')

  const rootCausesText = opts.plan.likelyRootCauses
    .map(rc => `• [${rc.confidence.toUpperCase()}] ${rc.cause}（依据：${rc.evidence}）`)
    .join('\n')

  return {
    stage,
    title: `[救场方案] ${label} — 工艺优化与二轮验证`,
    status: 'in_progress',
    owner: opts.owner?.trim() || undefined,
    notes: `【诊断结论】\n${opts.plan.diagnosisSummary}\n\n【立即执行工艺调整】\n${fixesText}`,
    lessonsLearned: `【根因分析】\n${rootCausesText}`,
    recordedAt,
  }
}

/** 剥离本地磁盘路径、内部草稿标记与不当措辞，确保客户沟通文本安全专业 */
export function sanitizeRescueTextForClient(raw: string): string {
  return raw
    .replace(/[A-Za-z]:\\[^\s，。；、）】"']+/g, '[内部实验数据]')
    .replace(/(?:\/Users\/|\/home\/|\/working_dir\/|\/tmp\/)[^\s，。；、）】"']+/g, '[内部实验数据]')
    .replace(/\[(?:草稿|内部|保密|机密)\]/g, '')
    .replace(/踩坑/g, '实验难点')
    .replace(/彻底失败|完全失败/g, '未达预期标准')
    .replace(/已淘汰|废弃构建体/g, '前期候选方案')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

/** 生成对外脱敏客户沟通草稿（正式邮件版 / 微信群简讯版） */
export function renderClientRescueNotice(
  project: Pick<RescueContextInput, 'code' | 'name' | 'clientOrg'>,
  plan: TroubleshootPlan,
  symptom: TroubleshootSymptom,
  opts: ClientRescueNoticeOptions,
): ClientRescueNotice {
  const label = SYMPTOM_LABELS[symptom]
  const safeSummary = sanitizeRescueTextForClient(plan.diagnosisSummary)
  const safeFixes = plan.immediateProtocolFixes
    .slice(0, 4)
    .map(f => sanitizeRescueTextForClient(f))
    .filter(Boolean)
  const etaLine = opts.estimatedEtaText?.trim() || '预计在 5–7 个工作日内完成本轮验证并同步最新质检结果'
  const greeting = opts.maskClientOrg || !project.clientOrg?.trim()
    ? '您好：'
    : `${project.clientOrg.trim()} 项目组老师，您好：`

  const subject = `【项目进展与优化方案同步】${project.code} · ${project.name}`

  if (opts.channel === 'wechat') {
    const bullets = safeFixes.map((step, i) => `${i + 1}) ${step}`).join('\n')
    const body = [
      `${greeting}`,
      `同步一下 ${project.code}（${project.name}）最新实验进展：`,
      `当前针对「${label}」已完成专项技术复盘，核心结论：${safeSummary}`,
      `下一步已启动并行优化措施：`,
      bullets,
      `时间节点：${etaLine}。如有任何建议欢迎随时沟通！`,
    ].join('\n')
    return { channel: 'wechat', subject, body }
  }

  const emailLines = [
    greeting,
    '',
    `现向您同步项目 ${project.code}（${project.name}）的最新阶段进展与针对性优化安排：`,
    '',
    `一、当前技术评估（${label}）`,
    safeSummary,
    '',
    '二、已启动的工艺优化与并行推进方案',
    ...safeFixes.map((step, i) => `${i + 1}. ${step}`),
    ...(plan.rescueConstructs.length > 0
      ? [`${safeFixes.length + 1}. 同步推进 ${plan.rescueConstructs.length} 套优化构建体/表达策略并行验证，以提升样品均一性与后续结构解析成功率。`]
      : []),
    '',
    '三、下一步计划与反馈节点',
    `${etaLine}。我们将第一时间整理更新后的质检数据与客户版进展简报发送给您。`,
    '',
    '顺颂商祺，',
    '结构生物学与冷冻电镜项目交付团队',
  ]

  return {
    channel: 'email',
    subject,
    body: emailLines.join('\n'),
  }
}
