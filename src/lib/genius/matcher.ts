/**
 * Genius LIMS ↔ TargetEval 项目智能匹配、最小化输入解析与增量同步引擎（Phase 6 & 7）。
 *
 * 1. 多信号自动匹配策略（matchGeniusServicesForProject）：
 *    - 信号 1（+100）：精确编号/合同号/Service ID 命中
 *    - 信号 2（+45）：靶点 UniProt ID 或蛋白/基因核心词命中
 *    - 信号 3（+35）：客户单位（归一化去括号）命中
 *    - 信号 4（+25）：客户联系人/PI 姓名命中
 *    - 信号 5（+15）：内部负责人命中
 * 2. 最小化手工输入解析（parseMinimalGeniusInput）：
 *    - 只需输入一项：Genius 链接 URL、Service ID、合同/订单/项目编号、或客户关键词
 * 3. 一键增量刷新与报告深度解析（syncBoundGeniusService）：
 *    - 持久化绑定后，每次同步拉取最新工作流、制样、动态与交付报告
 *    - 深度解析新增交付报告内容，自动提取去垢剂/缓冲液/载网/分辨率/宿主等参数入库
 *    - 检测到新增动态、报告或阶段推进时累加 unreadChanges 提醒用户
 */
import { db } from '@/lib/db'
import { STAGE_MAP } from '@/lib/projects/constants'
import {
  addProjectDeliverable,
  addProjectMilestone,
  getProjectDetail,
  syncProjectToKb,
} from '@/lib/projects/service'
import {
  fetchGeniusServiceBundle,
  type GeniusConnConfig,
  type GeniusServiceSummary,
} from './client'
import { fetchAndParseGeniusReport } from './report-parser'

export interface GeniusMatchCandidate {
  service: GeniusServiceSummary
  score: number
  confidence: 'high' | 'medium' | 'low'
  reasons: string[]
}

export interface ParsedMinimalInput {
  raw: string
  serviceId?: string
  orderId?: string
  query: string
}

const GENERIC_TOKENS = new Set([
  'CRYO', 'CRYO-EM', 'CRYOEM', 'XRAY', 'X-RAY', 'NMR', 'SPA', 'PDB', 'EMDB',
  'PROTEIN', 'COMPLEX', 'STRUCTURE', 'EVALUATION', 'PROJECT', 'TARGET',
  '结构解析', '冷冻电镜', '晶体', '项目', '评估', '复合物', '蛋白', '靶点', '可行性',
])

function normOrg(raw: string | null | undefined): string {
  if (!raw) return ''
  return raw.trim().split(/[（(]/)[0]?.replace(/\s+/g, '').toLowerCase() ?? ''
}

function extractTargetTokens(name: string, summary: string | null | undefined, targetIds: string[]): string[] {
  const out = new Set<string>()
  for (const tid of targetIds) {
    if (tid.trim().length >= 4) out.add(tid.trim().toUpperCase())
  }
  const text = `${name} ${summary ?? ''}`
  for (const m of text.matchAll(/\b[A-Za-z][A-Za-z0-9_-]{2,14}\b/g)) {
    const tok = m[0].toUpperCase()
    if (!GENERIC_TOKENS.has(tok) && !/^\d+$/.test(tok)) {
      out.add(tok)
    }
    if (out.size >= 12) break
  }
  return [...out]
}

/** 解析用户的最小化 Genius 绑定输入（支持直接粘贴 Genius URL / 编号 / ID / 关键词） */
export function parseMinimalGeniusInput(rawInput: string): ParsedMinimalInput {
  const raw = rawInput.trim()
  const orderSvcMatch = raw.match(/\/orders\/([a-zA-Z0-9_-]+)\/services\/([a-zA-Z0-9_-]+)/i)
  if (orderSvcMatch) {
    return { raw, orderId: orderSvcMatch[1], serviceId: orderSvcMatch[2], query: orderSvcMatch[2] }
  }
  const svcOnlyMatch = raw.match(/\/services\/([a-zA-Z0-9_-]+)/i)
  if (svcOnlyMatch) {
    return { raw, serviceId: svcOnlyMatch[1], query: svcOnlyMatch[1] }
  }
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw)) {
    return { raw, serviceId: raw, query: raw }
  }
  return { raw, query: raw }
}

/** 多信号加权匹配：为本地未绑定项目自动推荐最可能的 Genius LIMS 服务项目 */
export function matchGeniusServicesForProject(
  project: {
    code: string
    name: string
    clientOrg: string | null
    clientContact: string | null
    owner: string | null
    targetIds: string[]
    summary: string | null
    geniusCode?: string | null
  },
  services: GeniusServiceSummary[],
): GeniusMatchCandidate[] {
  const pOrg = normOrg(project.clientOrg)
  const pContact = (project.clientContact ?? '').trim().toLowerCase()
  const pOwner = (project.owner ?? '').trim().toLowerCase()
  const pTextLower = `${project.code} ${project.name} ${project.summary ?? ''} ${project.geniusCode ?? ''}`.toLowerCase()
  const targetTokens = extractTargetTokens(project.name, project.summary, project.targetIds)

  const scored: GeniusMatchCandidate[] = []

  for (const s of services) {
    let score = 0
    const reasons: string[] = []
    const sHaystack = `${s.code} ${s.name} ${s.customer} ${s.owner}`.toLowerCase()
    const sHaystackUpper = sHaystack.toUpperCase()
    const sCustNorm = normOrg(s.customer)

    if (s.code && s.code.length >= 4 && pTextLower.includes(s.code.toLowerCase())) {
      score += 100
      reasons.push(`精确命中编号: ${s.code}`)
    } else if (s.serviceId.length >= 8 && pTextLower.includes(s.serviceId.toLowerCase())) {
      score += 100
      reasons.push(`命中服务 ID`)
    }

    const matchedTok = targetTokens.find(tok => sHaystackUpper.includes(tok))
    if (matchedTok) {
      score += 45
      reasons.push(`命中靶点词: ${matchedTok}`)
    }

    if (pOrg.length >= 2 && sCustNorm.length >= 2) {
      if (sCustNorm.includes(pOrg) || pOrg.includes(sCustNorm)) {
        score += 35
        reasons.push(`命中客户单位: ${s.customer}`)
      }
    }

    if (pContact.length >= 2 && sHaystack.includes(pContact)) {
      score += 25
      reasons.push(`命中联系人: ${project.clientContact}`)
    }

    if (pOwner.length >= 2 && s.owner.toLowerCase().includes(pOwner)) {
      score += 15
      reasons.push(`命中负责人: ${s.owner}`)
    }

    if (score > 0) {
      scored.push({
        service: s,
        score,
        confidence: score >= 65 ? 'high' : score >= 35 ? 'medium' : 'low',
        reasons,
      })
    }
  }

  scored.sort((a, b) => b.score - a.score)
  return scored.slice(0, 5)
}

/** 将已绑定的 Genius 服务增量同步到本地项目（去重实验动态、深度解析交付报告参数、更新未读提醒并同步知识库） */
export async function syncBoundGeniusService(
  projectId: string,
  creds: GeniusConnConfig,
  override?: {
    serviceId?: string
    orderId?: string
    code?: string
    name?: string
    customer?: string
    owner?: string
    status?: string
  },
) {
  const existing = await getProjectDetail(projectId)
  if (!existing) throw new Error('目标项目不存在')

  const serviceId = override?.serviceId?.trim() || existing.geniusServiceId?.trim() || ''
  if (!serviceId) throw new Error('该项目尚未绑定 Genius LIMS 服务，请先输入 Genius 编号或自动匹配绑定')
  const orderId = override?.orderId?.trim() || existing.geniusOrderId?.trim() || ''

  const bundle = await fetchGeniusServiceBundle(creds, serviceId, orderId, {
    code: override?.code || existing.geniusCode || undefined,
    name: override?.name || existing.name,
    customer: override?.customer || existing.clientOrg || undefined,
    owner: override?.owner || existing.owner || undefined,
    status: override?.status,
  })

  const existingMilestoneKeys = new Set(existing.milestones.map(m => `${m.title}|${m.recordedAt || ''}`))
  const existingDelivKeys = new Set(existing.deliverables.map(d => `${d.title}|${d.version || ''}`))

  let milestonesAdded = 0
  let deliverablesAdded = 0
  let reportsParsed = 0

  if (bundle.preparationSummary) {
    const prepTitle = `[Genius] 样品准备与制样信息 (${bundle.code})`
    if (!existing.milestones.some(m => m.title === prepTitle)) {
      await addProjectMilestone(projectId, {
        stage: bundle.suggestedStage,
        title: prepTitle,
        status: 'succeeded',
        owner: bundle.owner || 'Genius LIMS',
        notes: bundle.preparationSummary,
      })
      milestonesAdded++
    }
  }

  for (const feed of bundle.feeds.slice(0, 15)) {
    const title = `[Genius] ${feed.message.slice(0, 60)}`
    const key = `${title}|${feed.createdAt || ''}`
    if (existingMilestoneKeys.has(key)) continue
    await addProjectMilestone(projectId, {
      stage: bundle.suggestedStage,
      title,
      status: 'succeeded',
      owner: feed.actor || 'Genius LIMS',
      notes: feed.message,
      recordedAt: feed.createdAt || undefined,
    })
    existingMilestoneKeys.add(key)
    milestonesAdded++
  }

  let parsedBudget = 6
  for (const rep of bundle.reports.slice(0, 15)) {
    const delivTitle = `[Genius] ${rep.title}`
    const key = `${delivTitle}|${rep.version}`
    if (existingDelivKeys.has(key)) continue

    let parsedSummaryNote = ''
    if (rep.id && parsedBudget > 0) {
      parsedBudget--
      const parsed = await fetchAndParseGeniusReport(creds, rep.id)
      if (parsed) {
        const paramCount = Object.values(parsed.params).filter(Boolean).length
        if (paramCount > 0 || parsed.highlights.length > 0) {
          reportsParsed++
          const paramBrief = [
            parsed.params.host ? `宿主 ${parsed.params.host}` : '',
            parsed.params.detergent ? `去垢剂 ${parsed.params.detergent}` : '',
            parsed.params.buffer ? `缓冲液 ${parsed.params.buffer}` : '',
            parsed.params.gridType ? `载网 ${parsed.params.gridType}` : '',
            parsed.params.resolutionA ? `分辨率 ${parsed.params.resolutionA}Å` : '',
            parsed.params.yieldMgPerL ? `产率/浓度 ${parsed.params.yieldMgPerL}` : '',
          ].filter(Boolean).join(' | ')
          parsedSummaryNote = paramBrief ? `自动解析参数：${paramBrief}` : ''

          const parsedMilestoneTitle = `[Genius 报告解析] ${rep.title}`
          const mKey = `${parsedMilestoneTitle}|${rep.deliveredAt || ''}`
          if (!existingMilestoneKeys.has(mKey)) {
            await addProjectMilestone(projectId, {
              stage: bundle.suggestedStage,
              title: parsedMilestoneTitle,
              status: 'succeeded',
              owner: bundle.owner || 'Genius 报告解析',
              params: parsed.params,
              notes: [
                ...parsed.highlights,
                parsed.sampleNames.length ? `样品列表：${parsed.sampleNames.join(', ')}` : '',
                rep.summary || '',
              ].filter(Boolean).join('\n'),
              recordedAt: rep.deliveredAt || undefined,
            })
            existingMilestoneKeys.add(mKey)
            milestonesAdded++
          }
        }
      }
    }

    const kind = /final|终版/i.test(`${rep.reportType} ${rep.title}`)
      ? 'final_report'
      : /raw|原始/i.test(`${rep.reportType} ${rep.title}`)
        ? 'raw_em_data'
        : 'protein_qc'
    await addProjectDeliverable(projectId, {
      kind,
      title: delivTitle,
      version: rep.version,
      status: /deliver/i.test(rep.status) ? 'delivered' : 'ready',
      fileRef: rep.fileUrl || undefined,
      notes: [rep.summary || `同步自 Genius LIMS（${rep.reportType || '交付报告'}）`, parsedSummaryNote]
        .filter(Boolean)
        .join(' · '),
      deliveredAt: rep.deliveredAt || undefined,
    })
    existingDelivKeys.add(key)
    deliverablesAdded++
  }

  const curProg = STAGE_MAP[existing.stage]?.progress ?? 0
  const nextProg = STAGE_MAP[bundle.suggestedStage]?.progress ?? 0
  const shouldAdvanceStage = nextProg > curProg && existing.stage !== 'paused' && existing.stage !== 'delivered'
  const deltaChanges = milestonesAdded + deliverablesAdded + (shouldAdvanceStage ? 1 : 0)

  await db.project.update({
    where: { id: projectId },
    data: {
      geniusServiceId: serviceId,
      geniusOrderId: orderId || existing.geniusOrderId || null,
      geniusCode: override?.code || bundle.code || existing.geniusCode || null,
      geniusLastSyncedAt: new Date(),
      ...(shouldAdvanceStage ? { stage: bundle.suggestedStage } : {}),
      ...(deltaChanges > 0 ? { unreadChanges: { increment: deltaChanges } } : {}),
    },
  })

  await db.projectActivity.create({
    data: {
      projectId,
      action: 'genius_synced',
      detail: `Genius LIMS（${override?.code || bundle.code}）增量同步完成：+${milestonesAdded} 条动态、+${deliverablesAdded} 份报告${reportsParsed > 0 ? `（深度解析 ${reportsParsed} 份报告参数）` : ''}${shouldAdvanceStage ? `，阶段自动推进至「${STAGE_MAP[bundle.suggestedStage]?.label}」` : ''}`,
      actor: 'Genius 同步',
    },
  })

  await syncProjectToKb(projectId)
  const project = await getProjectDetail(projectId)

  return {
    project,
    stats: {
      milestonesAdded,
      deliverablesAdded,
      reportsParsed,
      stageAdvancedTo: shouldAdvanceStage ? bundle.suggestedStage : null,
    },
  }
}
