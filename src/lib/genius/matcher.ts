/**
 * Genius LIMS ↔ TargetEval 项目智能匹配、最小化输入解析与全量/增量同步引擎。
 *
 * 支持两种绑定粒度（统一存入 Project.geniusServiceId）：
 * 1. Genius 研发项目（`ep:<experimentProjectId>`，如 `RP2026120049`）：
 *    - 自动同步靶点 UniProt ID、构建体（载体/宿主/蛋白类型/序列）、客户与负责人、
 *      目标分辨率/方法、以及名下全部关联实验服务的节点、样品制备、实验动态与交付报告。
 * 2. Genius 实验服务单（`<serviceId>`，如 `C00420260116SS2261-002`）：
 *    - 自动补齐客户单位/联系人/负责人、同步订单节点与交付物、样品制备明细、实验动态（含操作人）
 *      与深度解析后的交付报告参数。
 */
import { createHash } from 'node:crypto'
import { db } from '@/lib/db'
import { STAGE_MAP } from '@/lib/projects/constants'
import {
  addProjectConstruct,
  addProjectDeliverable,
  addProjectMilestone,
  createProject,
  getProjectDetail,
  linkJobsToProject,
  syncProjectToKb,
  type ProjectGeniusMeta,
  type ProjectGeniusServiceMeta,
} from '@/lib/projects/service'
import {
  fetchGeniusExperimentProjectBundle,
  fetchGeniusServiceBundle,
  mapWithConcurrency,
  type GeniusConnConfig,
  type GeniusExperimentProjectBundle,
  type GeniusServiceBundle,
  type GeniusServiceSummary,
} from './client'
import { indexProjectGeniusToKb } from './kb-indexer'
import { fetchAndParseGeniusReport } from './report-parser'
import type { GeniusSyncFieldKey } from './sync-diff'

export interface GeniusMatchCandidate {
  service: GeniusServiceSummary
  score: number
  confidence: 'high' | 'medium' | 'low'
  reasons: string[]
}

export interface ParsedMinimalInput {
  raw: string
  experimentProjectId?: string
  serviceId?: string
  orderId?: string
  query: string
}

export interface GeniusSyncApplyOptions {
  /** 指定允许写入/覆盖的字段列表；未传入时采用默认保守策略（仅回填空字段 + 自动向前推进阶段） */
  applyFields?: GeniusSyncFieldKey[]
}

export interface GeniusSyncStats {
  milestonesAdded: number
  deliverablesAdded: number
  constructsAdded: number
  reportsParsed: number
  jobsLinked?: number
  stageAdvancedTo: string | null
  fieldsUpdated?: string[]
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

/** 解析用户的最小化 Genius 绑定输入（支持研发项目 URL、服务 URL、RP 编号、合同编号、ID 或关键词） */
export function parseMinimalGeniusInput(rawInput: string): ParsedMinimalInput {
  const raw = rawInput.trim()
  const epMatch = raw.match(/\/experiment-projects\/([a-zA-Z0-9_-]+)/i)
  if (epMatch) {
    return { raw, experimentProjectId: epMatch[1], query: epMatch[1] }
  }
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
    const sHaystack = `${s.code} ${s.contractNo} ${s.experimentProjectCode} ${s.experimentProjectName} ${s.name} ${s.customer} ${s.contactName} ${s.owner} ${s.samples.map(sm => sm.sampleName).join(' ')}`.toLowerCase()
    const sHaystackUpper = sHaystack.toUpperCase()
    const sCustNorm = normOrg(s.customer)

    if (s.code && s.code.length >= 4 && pTextLower.includes(s.code.toLowerCase())) {
      score += 100
      reasons.push(`精确命中服务编号: ${s.code}`)
    } else if (s.experimentProjectCode && pTextLower.includes(s.experimentProjectCode.toLowerCase())) {
      score += 100
      reasons.push(`精确命中研发项目号: ${s.experimentProjectCode}`)
    } else if (s.contractNo && s.contractNo.length >= 6 && pTextLower.includes(s.contractNo.toLowerCase())) {
      score += 90
      reasons.push(`命中合同号: ${s.contractNo}`)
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
  return scored.slice(0, 6)
}

/** 将单个 GeniusServiceBundle 增量写入已有项目（供单服务同步与研发项目多服务聚合同步共用） */
async function mergeServiceBundleIntoProject(
  projectId: string,
  creds: GeniusConnConfig,
  bundle: GeniusServiceBundle,
  state: {
    existingMilestoneTitles: Set<string>
    existingMilestoneKeys: Set<string>
    existingDelivKeys: Set<string>
    existingConstructNames: Set<string>
    parsedBudget: number
  },
): Promise<{ milestonesAdded: number; deliverablesAdded: number; constructsAdded: number; reportsParsed: number }> {
  let milestonesAdded = 0
  let deliverablesAdded = 0
  let constructsAdded = 0
  let reportsParsed = 0

  // 1) 样品准备与制备信息
  if (bundle.preparationSummary) {
    const prepTitle = `[Genius] 样品准备与制样信息 (${bundle.code})`
    if (!state.existingMilestoneTitles.has(prepTitle)) {
      const s0 = bundle.samples[0]
      await addProjectMilestone(
        projectId,
        {
          stage: bundle.suggestedStage,
          title: prepTitle,
          status: 'succeeded',
          owner: bundle.owner || 'Genius LIMS',
          params: s0
            ? {
                buffer: s0.bufferComposition || undefined,
                yieldMgPerL: s0.concentration || undefined,
                constructRange: bundle.samples.map(x => x.sampleName).filter(Boolean).slice(0, 4).join(', ') || undefined,
              }
            : undefined,
          notes: bundle.preparationSummary,
        },
        { skipKbSync: true },
      )
      state.existingMilestoneTitles.add(prepTitle)
      milestonesAdded++
    }
  }

  // 2) 将 Genius 样品同步为构建体/样品条目（若项目尚无同名构建体且样品名称有意义）
  for (const sm of bundle.samples.slice(0, 8)) {
    const cname = sm.sampleName || sm.sampleCode
    if (!cname || state.existingConstructNames.has(cname.toLowerCase())) continue
    const notesParts = [
      sm.sampleType ? `类型：${sm.sampleType}` : '',
      sm.molecularWeight ? `MW：${sm.molecularWeight}` : '',
      sm.concentration ? `浓度：${sm.concentration}` : '',
      sm.volume ? `体积：${sm.volume}` : '',
      sm.bufferComposition ? `缓冲液：${sm.bufferComposition}` : '',
      sm.preFreezeStorage ? `冻前保存：${sm.preFreezeStorage}` : '',
      sm.sampleCode ? `样品号：${sm.sampleCode}` : '',
    ].filter(Boolean)
    await addProjectConstruct(
      projectId,
      {
        name: cname,
        status: 'purified',
        notes: notesParts.join(' · ') || '同步自 Genius 样品制备单',
      },
      { skipKbSync: true },
    )
    state.existingConstructNames.add(cname.toLowerCase())
    constructsAdded++
  }

  // 3) 订单服务节点中的结构化交付物（如“已冻好的载网”、“冷冻电镜表征报告”）
  for (const node of bundle.nodes) {
    for (const nd of node.deliverables) {
      const delivTitle = `[Genius 节点] ${nd.name}${bundle.code ? ` (${bundle.code})` : ''}`
      const key = `${delivTitle}|v1.0`
      if (state.existingDelivKeys.has(key)) continue
      const kind = /报告|report/i.test(nd.name)
        ? 'final_report'
        : /载网|grid|数据|raw/i.test(nd.name)
          ? 'raw_em_data'
          : 'protein_qc'
      const stLower = nd.status.toLowerCase()
      const status = ['submitted', 'delivered', 'completed', 'approved'].includes(stLower)
        ? 'delivered'
        : stLower === 'working'
          ? 'ready'
          : 'planned'
      const firstAtt = nd.attachments?.[0]
      const fileRef = firstAtt?.filePath
        ? `/api/genius/file?path=${encodeURIComponent(firstAtt.filePath)}&name=${encodeURIComponent(firstAtt.fileName)}`
        : undefined
      await addProjectDeliverable(
        projectId,
        {
          kind,
          title: delivTitle,
          version: 'v1.0',
          status,
          fileRef,
          notes: [
            node.name ? `所属步骤：${node.name}` : '',
            nd.category ? `分类：${nd.category}` : '',
            firstAtt ? `附件：${firstAtt.fileName}` : (nd.attachmentCount > 0 ? `附件 ${nd.attachmentCount} 个` : ''),
            nd.description || node.cycleDescription,
          ].filter(Boolean).join(' · '),
          deliveredAt: status === 'delivered' ? (nd.submittedAt || nd.updatedAt || undefined) : undefined,
        },
        { skipKbSync: true },
      )
      state.existingDelivKeys.add(key)
      deliverablesAdded++
    }
  }

  // 4) 实验动态 feeds（带真实操作人 full_name）
  for (const feed of bundle.feeds.slice(0, 15)) {
    const title = `[Genius] ${feed.message.slice(0, 64)}`
    const key = `${title}|${feed.createdAt || ''}`
    if (state.existingMilestoneKeys.has(key)) continue
    await addProjectMilestone(
      projectId,
      {
        stage: bundle.suggestedStage,
        title,
        status: 'succeeded',
        owner: feed.actor || bundle.owner || 'Genius LIMS',
        notes: feed.message,
        recordedAt: feed.createdAt || undefined,
      },
      { skipKbSync: true },
    )
    state.existingMilestoneKeys.add(key)
    milestonesAdded++
  }

  // 5) 交付报告 + 并行深度参数解析（适配 content.data 与 metadata.samples）
  const newReports = bundle.reports.slice(0, 15).filter(rep => {
    const delivTitle = `[Genius] ${rep.title}`
    return !state.existingDelivKeys.has(`${delivTitle}|${rep.version}`)
  })
  const reportsToParse = newReports.filter(r => r.id).slice(0, Math.max(0, state.parsedBudget))
  state.parsedBudget = Math.max(0, state.parsedBudget - reportsToParse.length)
  const parsedEntries = await mapWithConcurrency(reportsToParse, 4, async rep => {
    const parsed = await fetchAndParseGeniusReport(creds, rep.id)
    return [rep.id, parsed] as const
  })
  const parsedMap = new Map(parsedEntries)

  for (const rep of newReports) {
    const delivTitle = `[Genius] ${rep.title}`
    const key = `${delivTitle}|${rep.version}`
    if (state.existingDelivKeys.has(key)) continue

    let parsedSummaryNote = ''
    const parsed = rep.id ? parsedMap.get(rep.id) : null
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
        if (!state.existingMilestoneKeys.has(mKey)) {
          await addProjectMilestone(
            projectId,
            {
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
            },
            { skipKbSync: true },
          )
          state.existingMilestoneKeys.add(mKey)
          milestonesAdded++
        }
      }
    }

    const kind = /final|终版|结题/i.test(`${rep.reportType} ${rep.title}`)
      ? 'final_report'
      : /raw|原始/i.test(`${rep.reportType} ${rep.title}`)
        ? 'raw_em_data'
        : 'protein_qc'
    await addProjectDeliverable(
      projectId,
      {
        kind,
        title: delivTitle,
        version: rep.version,
        status: /deliver|complet/i.test(rep.status) ? 'delivered' : 'ready',
        fileRef: rep.fileUrl || undefined,
        notes: [rep.summary || `同步自 Genius LIMS（${rep.reportType || '交付报告'}）`, parsedSummaryNote]
          .filter(Boolean)
          .join(' · '),
        deliveredAt: rep.deliveredAt || undefined,
      },
      { skipKbSync: true },
    )
    state.existingDelivKeys.add(key)
    deliverablesAdded++
  }

  return { milestonesAdded, deliverablesAdded, constructsAdded, reportsParsed }
}

/** 同步 Genius 研发项目（ep:<id>）到本地项目：靶点构建体 + 全部关联实验服务一站式同步 */
export async function syncBoundGeniusExperimentProject(
  projectId: string,
  creds: GeniusConnConfig,
  experimentProjectId: string,
  applyOpts?: GeniusSyncApplyOptions,
  preloadedBundle?: GeniusExperimentProjectBundle,
): Promise<{ project: Awaited<ReturnType<typeof getProjectDetail>>; stats: GeniusSyncStats }> {
  const [existing, epBundle] = await Promise.all([
    getProjectDetail(projectId),
    preloadedBundle ? Promise.resolve(preloadedBundle) : fetchGeniusExperimentProjectBundle(creds, experimentProjectId),
  ])
  if (!existing) throw new Error('目标项目不存在')

  const state = {
    existingMilestoneTitles: new Set(existing.milestones.map(m => m.title)),
    existingMilestoneKeys: new Set(existing.milestones.map(m => `${m.title}|${m.recordedAt || ''}`)),
    existingDelivKeys: new Set(existing.deliverables.map(d => `${d.title}|${d.version || ''}`)),
    existingConstructNames: new Set(existing.constructs.map(c => c.name.trim().toLowerCase())),
    parsedBudget: 8,
  }

  let milestonesAdded = 0
  let deliverablesAdded = 0
  let constructsAdded = 0
  let reportsParsed = 0

  // 1) 同步研发项目中的靶点（UniProt + 表达系统 + 载体 + 序列 → ProjectConstruct；已存在但缺 sequence 时自动回填）
  const mergedTargetIds = new Set<string>(existing.targetIds.map(t => t.toUpperCase()))
  const existingConstructByName = new Map(existing.constructs.map(c => [c.name.trim().toLowerCase(), c]))
  for (const t of epBundle.targets) {
    if (t.uniprotId) mergedTargetIds.add(t.uniprotId)
    const cname = t.name || t.uniprotId
    if (!cname) continue
    const existedC = existingConstructByName.get(cname.toLowerCase())
    if (existedC) {
      if (!existedC.sequence && t.expressionSequence) {
        await db.projectConstruct.update({
          where: { id: existedC.id },
          data: { sequence: t.expressionSequence.replace(/\s+/g, '').toUpperCase() },
        }).catch(() => undefined)
      }
      continue
    }
    if (!state.existingConstructNames.has(cname.toLowerCase())) {
      const seqNote = t.expressionSequence
        ? `序列长度：${t.expressionSequence.length} aa（前 40 aa：${t.expressionSequence.slice(0, 40)}…）`
        : ''
      await addProjectConstruct(
        projectId,
        {
          name: cname,
          targetId: t.uniprotId || undefined,
          vector: t.expressionVector || undefined,
          host: t.expressionSystem || undefined,
          status: 'designing',
          sequence: t.expressionSequence || undefined,
          notes: [
            t.proteinType ? `蛋白类型：${t.proteinType}` : '',
            seqNote,
            `同步自 Genius 研发项目 ${epBundle.code}`,
          ].filter(Boolean).join(' · '),
        },
        { skipKbSync: true },
      )
      state.existingConstructNames.add(cname.toLowerCase())
      constructsAdded++
    }
  }

  // 2) 同步该项目下所有关联实验服务（节点/交付物/样品/动态/报告）
  for (const sb of epBundle.serviceBundles) {
    const r = await mergeServiceBundleIntoProject(projectId, creds, sb, state)
    milestonesAdded += r.milestonesAdded
    deliverablesAdded += r.deliverablesAdded
    constructsAdded += r.constructsAdded
    reportsParsed += r.reportsParsed
  }

  const explicitFields = applyOpts?.applyFields ? new Set<GeniusSyncFieldKey>(applyOpts.applyFields) : null
  const curProg = STAGE_MAP[existing.stage]?.progress ?? 0
  const nextProg = STAGE_MAP[epBundle.suggestedStage]?.progress ?? 0
  const defaultAdvanceStage = nextProg > curProg && existing.stage !== 'paused' && existing.stage !== 'delivered'
  const shouldAdvanceStage = explicitFields
    ? explicitFields.has('stage') && Boolean(epBundle.suggestedStage) && epBundle.suggestedStage !== existing.stage
    : defaultAdvanceStage

  const firstOrderId = epBundle.linkedServices.find(s => s.orderId)?.orderId || existing.geniusOrderId || null
  const remoteOwner = epBundle.scientistNames[0] || epBundle.creatorName || null
  const remoteClientOrg = epBundle.customerOrg || (epBundle.businessType === 'self_developed' ? '内部自研' : null)
  const remoteClientContact = epBundle.customerName || null

  const servicesMeta: ProjectGeniusServiceMeta[] = epBundle.serviceBundles.map(sb => ({
    serviceId: sb.serviceId,
    orderId: sb.orderId,
    code: sb.code,
    contractNo: sb.contractNo,
    name: sb.name,
    category: sb.category,
    status: sb.status,
    sampleCount: sb.samples.length,
    sampleNames: sb.samples.map(sm => sm.sampleName).filter(Boolean).slice(0, 8),
    nodeCount: sb.nodes.length,
    reportCount: sb.reports.length,
    updatedAt: sb.feeds[0]?.createdAt || epBundle.updatedAt.slice(0, 10),
    samples: sb.samples.slice(0, 20),
    nodes: sb.nodes.slice(0, 15),
    contract: sb.contract ?? null,
    molecularSieveRecords: sb.molecularSieveRecords.slice(0, 10),
    cryoReports: sb.cryoReports.slice(0, 10),
    reports: sb.reports.slice(0, 15),
    feeds: sb.feeds.slice(0, 20),
  }))
  const latestFeedDate = epBundle.serviceBundles
    .flatMap(sb => sb.feeds.map(f => f.createdAt))
    .filter(Boolean)
    .sort()
    .reverse()[0]
  const geniusMeta: ProjectGeniusMeta = {
    businessType: epBundle.businessType,
    projectType: epBundle.projectType,
    lastActivityAt: latestFeedDate || epBundle.updatedAt || undefined,
    services: servicesMeta,
  }

  // 根据合同与步骤周期自动推导项目起止日期（未手工设置时自动回填）
  const allEpNodes = epBundle.serviceBundles.flatMap(sb => sb.nodes)
  const autoStartDate = allEpNodes.map(n => n.plannedStartDate).filter(Boolean).sort()[0] || epBundle.startDate || null
  const autoDueDate = allEpNodes.map(n => n.plannedDueDate).filter(Boolean).sort().reverse()[0] || epBundle.endDate || null

  const fieldsUpdated: string[] = []
  const fieldPatch: Record<string, unknown> = {}
  const applyText = (
    key: Exclude<GeniusSyncFieldKey, 'stage'>,
    label: string,
    localVal: string | null | undefined,
    remoteVal: string | null | undefined,
  ) => {
    const r = (remoteVal ?? '').trim()
    const l = (localVal ?? '').trim()
    if (!r || r === l) return
    if (explicitFields ? explicitFields.has(key) : !l) {
      fieldPatch[key] = r
      fieldsUpdated.push(label)
    }
  }
  applyText('startDate', '开始日期', existing.startDate, autoStartDate)
  applyText('dueDate', '计划交付日', existing.dueDate, autoDueDate)
  applyText('owner', '负责人', existing.owner, remoteOwner)
  applyText('clientOrg', '客户单位', existing.clientOrg, remoteClientOrg)
  applyText('clientContact', '客户联系人', existing.clientContact, remoteClientContact)
  if (shouldAdvanceStage) {
    fieldPatch.stage = epBundle.suggestedStage
    fieldsUpdated.push('项目阶段')
  }

  const deltaChanges = milestonesAdded + deliverablesAdded + constructsAdded + (fieldsUpdated.length > 0 ? 1 : 0)

  await db.project.update({
    where: { id: projectId },
    data: {
      geniusServiceId: `ep:${epBundle.id}`,
      geniusOrderId: firstOrderId,
      geniusCode: epBundle.code,
      geniusMetaJson: JSON.stringify(geniusMeta),
      geniusLastSyncedAt: new Date(),
      targetIdsJson: JSON.stringify([...mergedTargetIds]),
      ...fieldPatch,
      ...(deltaChanges > 0 ? { unreadChanges: { increment: deltaChanges } } : {}),
    },
  })

  // 自动匹配并挂载本地已完成的 TargetEval 评估任务
  const jobsLinked = await autoLinkLocalEvalJobsForProject(projectId).catch(() => 0)

  await db.projectActivity.create({
    data: {
      projectId,
      action: 'genius_synced',
      detail: `Genius 研发项目（${epBundle.code}）全量同步完成：+${constructsAdded} 个靶点构建体、+${milestonesAdded} 条动态、+${deliverablesAdded} 份交付物${jobsLinked > 0 ? `、自动关联 ${jobsLinked} 份本地评估报告` : ''}（覆盖 ${epBundle.serviceBundles.length} 个关联实验）${fieldsUpdated.length > 0 ? `，更新字段：${fieldsUpdated.join('、')}` : ''}`,
      actor: 'Genius 同步',
    },
  })

  // 知识库同步与详情读取并行，文件附件深度索引转入后台异步执行以缩短刷新响应时间
  const [, project] = await Promise.all([
    syncProjectToKb(projectId),
    getProjectDetail(projectId),
  ])
  void indexProjectGeniusToKb(projectId, { includeCachedFiles: true, fetchRemoteReports: false }).catch(() => undefined)
  return {
    project,
    stats: {
      milestonesAdded,
      deliverablesAdded,
      constructsAdded,
      reportsParsed,
      jobsLinked,
      stageAdvancedTo: shouldAdvanceStage ? epBundle.suggestedStage : null,
      fieldsUpdated,
    },
  }
}

/** 将已绑定的 Genius 服务或研发项目（ep:<id>）增量同步到本地项目 */
export async function syncBoundGeniusService(
  projectId: string,
  creds: GeniusConnConfig,
  override?: {
    serviceId?: string
    orderId?: string
    code?: string
    name?: string
    customer?: string
    contactName?: string
    owner?: string
    status?: string
  },
  applyOpts?: GeniusSyncApplyOptions,
): Promise<{ project: Awaited<ReturnType<typeof getProjectDetail>>; stats: GeniusSyncStats }> {
  const existing = await getProjectDetail(projectId)
  if (!existing) throw new Error('目标项目不存在')

  const rawServiceId = override?.serviceId?.trim() || existing.geniusServiceId?.trim() || ''
  if (!rawServiceId) throw new Error('该项目尚未绑定 Genius LIMS 项目或服务，请先绑定')

  // 若绑定的是 Genius 研发项目（ep:<id>），走研发项目全量同步链
  if (rawServiceId.startsWith('ep:')) {
    return syncBoundGeniusExperimentProject(projectId, creds, rawServiceId.slice(3), applyOpts)
  }

  const serviceId = rawServiceId
  const orderId = override?.orderId?.trim() || existing.geniusOrderId?.trim() || ''

  const bundle = await fetchGeniusServiceBundle(creds, serviceId, orderId, {
    code: override?.code || existing.geniusCode || undefined,
    name: override?.name || existing.name,
    customer: override?.customer || existing.clientOrg || undefined,
    contactName: override?.contactName || existing.clientContact || undefined,
    owner: override?.owner || existing.owner || undefined,
    status: override?.status,
  })

  const state = {
    existingMilestoneTitles: new Set(existing.milestones.map(m => m.title)),
    existingMilestoneKeys: new Set(existing.milestones.map(m => `${m.title}|${m.recordedAt || ''}`)),
    existingDelivKeys: new Set(existing.deliverables.map(d => `${d.title}|${d.version || ''}`)),
    existingConstructNames: new Set(existing.constructs.map(c => c.name.trim().toLowerCase())),
    parsedBudget: 6,
  }

  const merged = await mergeServiceBundleIntoProject(projectId, creds, bundle, state)

  const explicitFields = applyOpts?.applyFields ? new Set<GeniusSyncFieldKey>(applyOpts.applyFields) : null
  const curProg = STAGE_MAP[existing.stage]?.progress ?? 0
  const nextProg = STAGE_MAP[bundle.suggestedStage]?.progress ?? 0
  const defaultAdvanceStage = nextProg > curProg && existing.stage !== 'paused' && existing.stage !== 'delivered'
  const shouldAdvanceStage = explicitFields
    ? explicitFields.has('stage') && Boolean(bundle.suggestedStage) && bundle.suggestedStage !== existing.stage
    : defaultAdvanceStage

  const curMeta = existing.geniusMeta ?? {}
  const prevServices = Array.isArray(curMeta.services) ? curMeta.services : []
  const nextServiceEntry: ProjectGeniusServiceMeta = {
    serviceId,
    orderId: bundle.orderId || orderId,
    code: override?.code || bundle.code,
    contractNo: bundle.contractNo,
    name: bundle.name,
    category: bundle.category,
    status: bundle.status,
    sampleCount: bundle.samples.length,
    sampleNames: bundle.samples.map(sm => sm.sampleName).filter(Boolean).slice(0, 8),
    nodeCount: bundle.nodes.length,
    reportCount: bundle.reports.length,
    updatedAt: bundle.feeds[0]?.createdAt || new Date().toISOString().slice(0, 10),
    samples: bundle.samples.slice(0, 20),
    nodes: bundle.nodes.slice(0, 15),
    contract: bundle.contract ?? null,
    molecularSieveRecords: bundle.molecularSieveRecords.slice(0, 10),
    cryoReports: bundle.cryoReports.slice(0, 10),
    reports: bundle.reports.slice(0, 15),
    feeds: bundle.feeds.slice(0, 20),
  }
  const mergedServices = [
    ...prevServices.filter(s => s.serviceId !== serviceId),
    nextServiceEntry,
  ]
  const nextMeta: ProjectGeniusMeta = {
    ...curMeta,
    lastActivityAt: bundle.feeds[0]?.createdAt || curMeta.lastActivityAt || new Date().toISOString().slice(0, 10),
    services: mergedServices,
  }

  const svcAutoStart = bundle.nodes.map(n => n.plannedStartDate).filter(Boolean).sort()[0] || bundle.contract?.signDateStart || null
  const svcAutoDue = bundle.nodes.map(n => n.plannedDueDate).filter(Boolean).sort().reverse()[0] || null

  const fieldsUpdated: string[] = []
  const fieldPatch: Record<string, unknown> = {}
  const applyText = (
    key: Exclude<GeniusSyncFieldKey, 'stage'>,
    label: string,
    localVal: string | null | undefined,
    remoteVal: string | null | undefined,
  ) => {
    const r = (remoteVal ?? '').trim()
    const l = (localVal ?? '').trim()
    if (!r || r === l) return
    if (explicitFields ? explicitFields.has(key) : !l) {
      fieldPatch[key] = r
      fieldsUpdated.push(label)
    }
  }
  applyText('startDate', '开始日期', existing.startDate, svcAutoStart)
  applyText('dueDate', '计划交付日', existing.dueDate, svcAutoDue)
  applyText('clientOrg', '客户单位', existing.clientOrg, bundle.customer)
  applyText('clientContact', '客户联系人', existing.clientContact, bundle.contactName)
  applyText('owner', '负责人', existing.owner, bundle.owner)
  if (shouldAdvanceStage) {
    fieldPatch.stage = bundle.suggestedStage
    fieldsUpdated.push('项目阶段')
  }

  const deltaChanges = merged.milestonesAdded + merged.deliverablesAdded + merged.constructsAdded + (fieldsUpdated.length > 0 ? 1 : 0)

  await db.project.update({
    where: { id: projectId },
    data: {
      geniusServiceId: serviceId,
      geniusOrderId: bundle.orderId || orderId || existing.geniusOrderId || null,
      geniusCode: override?.code || bundle.code || existing.geniusCode || null,
      geniusMetaJson: JSON.stringify(nextMeta),
      geniusLastSyncedAt: new Date(),
      ...fieldPatch,
      ...(deltaChanges > 0 ? { unreadChanges: { increment: deltaChanges } } : {}),
    },
  })

  const jobsLinked = await autoLinkLocalEvalJobsForProject(projectId).catch(() => 0)

  await db.projectActivity.create({
    data: {
      projectId,
      action: 'genius_synced',
      detail: `Genius LIMS（${override?.code || bundle.code}）增量同步完成：+${merged.constructsAdded} 个样品/构建体、+${merged.milestonesAdded} 条动态、+${merged.deliverablesAdded} 份交付物${jobsLinked > 0 ? `、自动关联 ${jobsLinked} 份本地评估报告` : ''}${merged.reportsParsed > 0 ? `（深度解析 ${merged.reportsParsed} 份报告参数）` : ''}${fieldsUpdated.length > 0 ? `，更新字段：${fieldsUpdated.join('、')}` : ''}`,
      actor: 'Genius 同步',
    },
  })

  const [, project] = await Promise.all([
    syncProjectToKb(projectId),
    getProjectDetail(projectId),
  ])
  void indexProjectGeniusToKb(projectId, { includeCachedFiles: true, fetchRemoteReports: false }).catch(() => undefined)

  return {
    project,
    stats: {
      ...merged,
      jobsLinked,
      stageAdvancedTo: shouldAdvanceStage ? bundle.suggestedStage : null,
      fieldsUpdated,
    },
  }
}

/** 幂等导入或增量更新单个 Genius 研发项目（按 geniusServiceId / geniusCode 自动去重） */
export async function importOrSyncGeniusExperimentProject(
  creds: GeniusConnConfig,
  experimentProjectId: string,
  targetProjectId?: string,
) {
  const epKey = `ep:${experimentProjectId}`
  let projectId = targetProjectId?.trim() || ''

  let preloadedBundle: GeniusExperimentProjectBundle | undefined

  if (!projectId) {
    const existing = await db.project.findFirst({
      where: { geniusServiceId: epKey },
      select: { id: true },
    })
    if (existing) {
      projectId = existing.id
    } else {
      // 一次拉取完整研发项目与服务包并复用到后续同步，避免新建项目时对远端重复拉取 2 次
      const epBundle = await fetchGeniusExperimentProjectBundle(creds, experimentProjectId)
      preloadedBundle = epBundle
      const methodGoal = epBundle.projectType === 'electron_microscopy' || epBundle.emMethods.length > 0
        ? `Cryo-EM${epBundle.targetResolutionA ? ` (${epBundle.targetResolutionA}Å)` : ''}`
        : '蛋白表达纯化 / 结构解析'
      const targetIds = epBundle.targets.map(t => t.uniprotId).filter(Boolean)
      const created = await createProject({
        name: `${epBundle.name}${epBundle.code && !epBundle.name.includes(epBundle.code) ? ` (${epBundle.code})` : ''}`,
        clientOrg: epBundle.customerOrg || (epBundle.businessType === 'self_developed' ? '内部自研' : undefined),
        clientContact: epBundle.customerName || undefined,
        owner: epBundle.scientistNames[0] || epBundle.creatorName || undefined,
        stage: epBundle.suggestedStage,
        methodGoal,
        targetIds,
        geniusServiceId: epKey,
        geniusCode: epBundle.code,
        summary: [
          `来源：Genius 研发项目 ${epBundle.code}（${epBundle.projectType} · ${epBundle.businessType === 'self_developed' ? '内部自研' : '商业合作'}）`,
          epBundle.primaryTarget ? `核心靶点：${epBundle.primaryTarget.name}${epBundle.primaryTarget.uniprotId ? ` (${epBundle.primaryTarget.uniprotId})` : ''}${epBundle.primaryTarget.expressionSystem ? ` · ${epBundle.primaryTarget.expressionSystem}` : ''}${epBundle.primaryTarget.expressionVector ? ` / ${epBundle.primaryTarget.expressionVector}` : ''}` : '',
          epBundle.notes || '',
        ].filter(Boolean).join('\n'),
      })
      if (!created) throw new Error('创建本地项目失败')
      projectId = created.id
    }
  }

  return syncBoundGeniusExperimentProject(projectId, creds, experimentProjectId, undefined, preloadedBundle)
}

/**
 * 自动将本地已完成的 TargetEval 评估任务（EvaluationJob）匹配挂载到指定项目。
 * 匹配策略（幂等去重）：
 * 1. 精确 UniProt ID 命中（Project.targetIds ∪ ProjectConstruct.targetId）
 * 2. 表达序列 SHA-256 前 16 位精确命中（对照 EvaluationJob.summary.seqSha）
 * 3. 构建体/项目核心靶点词命中 EvaluationJob.title
 */
export async function autoLinkLocalEvalJobsForProject(projectId: string): Promise<number> {
  const project = await getProjectDetail(projectId)
  if (!project) return 0

  const alreadyLinked = new Set(project.jobIds)
  const uniprots = new Set<string>()
  for (const tid of project.targetIds) {
    if (/^[A-Z0-9]{6,10}$/i.test(tid.trim())) uniprots.add(tid.trim().toUpperCase())
  }
  const seqShas = new Set<string>()
  const constructTokens = new Set<string>()
  for (const c of project.constructs) {
    if (c.targetId && /^[A-Z0-9]{6,10}$/i.test(c.targetId.trim())) {
      uniprots.add(c.targetId.trim().toUpperCase())
    }
    if (c.sequence && c.sequence.length >= 20) {
      const sha = createHash('sha256').update(c.sequence.toUpperCase().replace(/\s+/g, '')).digest('hex').slice(0, 16)
      seqShas.add(sha)
    }
    const cleanName = c.name.trim().toUpperCase()
    if (/^[A-Z][A-Z0-9_-]{2,12}$/.test(cleanName) && !GENERIC_TOKENS.has(cleanName)) {
      constructTokens.add(cleanName)
    }
  }

  if (uniprots.size === 0 && seqShas.size === 0 && constructTokens.size === 0) return 0

  const jobs = await db.evaluationJob.findMany({
    where: { status: 'done' },
    orderBy: { createdAt: 'desc' },
    take: 250,
    select: { id: true, uniprotId: true, title: true, summary: true },
  })

  const matchedJobIds: string[] = []
  for (const j of jobs) {
    if (alreadyLinked.has(j.id)) continue
    let matched = false
    if (j.uniprotId && uniprots.has(j.uniprotId.trim().toUpperCase())) {
      matched = true
    }
    if (!matched && j.summary) {
      for (const sha of seqShas) {
        if (j.summary.includes(sha)) {
          matched = true
          break
        }
      }
      if (!matched) {
        for (const uid of uniprots) {
          if (j.summary.includes(`"${uid}"`)) {
            matched = true
            break
          }
        }
      }
    }
    if (!matched && j.title && constructTokens.size > 0) {
      const upperTitle = j.title.toUpperCase()
      for (const tok of constructTokens) {
        if (new RegExp(`\\b${tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(upperTitle)) {
          matched = true
          break
        }
      }
    }
    if (matched) {
      matchedJobIds.push(j.id)
      alreadyLinked.add(j.id)
      if (matchedJobIds.length >= 10) break
    }
  }
  if (matchedJobIds.length === 0) return 0
  const res = await linkJobsToProject(projectId, matchedJobIds).catch(() => null)
  return res?.linkedCount ?? 0
}
