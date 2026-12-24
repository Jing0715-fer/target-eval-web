/**
 * 全生命周期项目管理服务与知识库双向闭环（Phase 4C + Phase 5 实战增强）。
 *
 * - 项目全字段 CRUD + 一键由 EvaluationJob / BatchReport 转立项 + 后续动态关联/解绑评估任务
 * - 构建体（ProjectConstruct）追踪：载体/标签/宿主/截短突变/表达量/可溶性/优选与淘汰原因
 * - 实验进展（ProjectMilestone）完整编辑/状态流转/删除 + 交付物（ProjectDeliverable）完整编辑与附件管理
 * - 所有变更自动同步至知识库（project_overview / project_constructs / project_execution / project_delivery）
 * - 支持一键生成结构化项目进展周报/结题报告（Markdown）
 */
import { db } from '@/lib/db'
import { ensureKbSchema } from '@/lib/kb/schema-init'
import { safeJson, upsertSingleKbChunk } from '@/lib/kb/chunk-utils'
import { resolveJobKbContext, type JobKbContext } from '@/lib/kb/job-context'
import { isOwnedBy, type RequestOwner } from '@/lib/eval/request-guard'
import { runProjectRetrospective } from './retrospective'
import {
  normalizeLeadMeta,
  readProjectLeadMeta,
  readProjectLeadMetaMap,
  writeProjectLeadMeta,
  type ProjectLeadMeta,
} from './lead-meta'
import {
  CONSTRUCT_STATUS_MAP,
  DELIVERABLE_KINDS,
  DELIVERABLE_STATUSES,
  MILESTONE_STATUSES,
  STAGE_MAP,
  type MilestoneParams,
} from './constants'
import { computeProjectDedupeKeys, stripRedundantCodeFromName } from './display'

const KIND_LABEL: Record<string, string> = Object.fromEntries(DELIVERABLE_KINDS.map(k => [k.key, k.label]))
const DSTATUS_LABEL: Record<string, string> = Object.fromEntries(DELIVERABLE_STATUSES.map(s => [s.key, s.label]))
const MSTATUS_LABEL: Record<string, string> = Object.fromEntries(MILESTONE_STATUSES.map(s => [s.key, s.label]))

const SAFE_JOB_ID_RE = /^[a-z0-9]{20,32}$/i

export function isValidJobIdFormat(id: string): boolean {
  return SAFE_JOB_ID_RE.test(id)
}

/**
 * 过滤并校验评估作业 ID：传入 owner 时仅保留数据库中存在且归属于当前 owner 的作业。
 */
export async function filterOwnedJobIds(rawJobIds: string[], owner?: RequestOwner): Promise<string[]> {
  const unique = [...new Set(rawJobIds.map(x => x.trim()).filter(Boolean))]
  if (unique.length === 0 || !owner) return unique
  const rows = await db.evaluationJob.findMany({
    where: { id: { in: unique } },
    select: { id: true, ownerKey: true, ownerMask: true },
  })
  const allowed = new Set(rows.filter(j => isOwnedBy(j, owner)).map(j => j.id))
  return unique.filter(id => allowed.has(id))
}

async function generateProjectCode(): Promise<string> {
  const year = new Date().getFullYear()
  const prefix = `PRJ-${year}-`
  const count = await db.project.count({ where: { code: { startsWith: prefix } } })
  for (let seq = count + 1; seq < count + 50; seq++) {
    const candidate = `${prefix}${String(seq).padStart(3, '0')}`
    const exists = await db.project.findUnique({ where: { code: candidate }, select: { id: true } })
    if (!exists) return candidate
  }
  return `${prefix}${Date.now().toString(36).toUpperCase().slice(-5)}`
}

/** 将项目的总览、构建体矩阵、实验进展（含踩坑复盘）与交付清单同步入库到 KbChunk */
export async function syncProjectToKb(projectId: string): Promise<{ chunksUpserted: number }> {
  await ensureKbSchema()
  const project = await db.project.findUnique({
    where: { id: projectId },
    include: {
      constructs: { orderBy: { createdAt: 'desc' } },
      milestones: { orderBy: { createdAt: 'desc' } },
      deliverables: { orderBy: { createdAt: 'desc' } },
    },
  })
  if (!project) return { chunksUpserted: 0 }

  const targetIds = safeJson<string[]>(project.targetIdsJson, []).filter(Boolean)
  const jobIds = safeJson<string[]>(project.jobIdsJson, []).filter(Boolean)
  let primaryTargetId: string | null = null
  if (targetIds[0]) {
    const exists = await db.kbTarget.findUnique({
      where: { id: targetIds[0].toUpperCase() },
      select: { id: true },
    })
    if (exists) primaryTargetId = exists.id
  }

  let chunksUpserted = 0
  const stageLabel = STAGE_MAP[project.stage]?.label ?? project.stage
  const leadMeta = await readProjectLeadMeta(project.id)

  // 1) 项目总览 chunk
  const overviewLines = [
    `项目编号: ${project.code}`,
    `项目名称: ${project.name}`,
    `当前阶段: ${stageLabel}（优先级: ${project.priority}）`,
    project.clientOrg ? `客户/合作单位: ${project.clientOrg}${project.clientContact ? `（联系人: ${project.clientContact}）` : ''}` : '',
    project.owner ? `项目负责人: ${project.owner}` : '',
    leadMeta?.bdOwner ? `BD/跟进人: ${leadMeta.bdOwner}` : '',
    leadMeta?.leadSource ? `线索来源: ${leadMeta.leadSource}` : '',
    leadMeta?.estimatedBudget ? `预计预算: ${leadMeta.estimatedBudget}` : '',
    typeof leadMeta?.winProbability === 'number' ? `意向概率: ${leadMeta.winProbability}%` : '',
    leadMeta?.nextFollowUpAt ? `下次跟进日期: ${leadMeta.nextFollowUpAt}` : '',
    project.methodGoal ? `目标技术路线: ${project.methodGoal}` : '',
    targetIds.length ? `关联靶点: ${targetIds.join(', ')}` : '',
    jobIds.length ? `关联评估作业: ${jobIds.join(', ')}` : '',
    project.startDate || project.dueDate ? `计划周期: ${project.startDate || '未定'} ~ ${project.dueDate || '未定'}` : '',
    project.deliveredAt ? `交付日期: ${project.deliveredAt}` : '',
    project.geniusCode || project.geniusServiceId ? `Genius LIMS 绑定: ${project.geniusCode || project.geniusServiceId}` : '',
    project.summary ? `\n【项目背景与目标】\n${project.summary}` : '',
  ].filter(Boolean)

  if (await upsertSingleKbChunk({
    id: `project:${project.id}:overview`,
    targetId: primaryTargetId,
    entityType: 'project_note',
    entityId: project.id,
    sourceType: 'project_overview',
    section: 'overview',
    citationAnchor: `[项目:${project.code}]`,
    title: `${project.code} · ${project.name}（项目总览 · ${stageLabel}）`,
    content: overviewLines.join('\n'),
    metadata: { projectId: project.id, code: project.code, stage: project.stage, targetIds, jobIds },
  })) {
    chunksUpserted++
  }

  // 2) 构建体矩阵 chunk（Constructs）
  if (project.constructs.length > 0) {
    const cLines: string[] = [`项目 ${project.code}（${project.name}）构建体设计及筛选结果（共 ${project.constructs.length} 个）：`]
    for (const c of project.constructs) {
      const st = CONSTRUCT_STATUS_MAP[c.status] ?? c.status
      const attrs = [
        c.range ? `区间 ${c.range}` : '',
        c.mutation ? `突变/截短: ${c.mutation}` : '',
        c.vector ? `载体: ${c.vector}` : '',
        c.tag ? `标签: ${c.tag}` : '',
        c.host ? `宿主: ${c.host}` : '',
        c.expressionLevel ? `表达量: ${c.expressionLevel}` : '',
        c.solubility ? `可溶性: ${c.solubility}` : '',
      ].filter(Boolean)
      cLines.push(`- [${st}] ${c.name}${c.targetId ? ` (${c.targetId})` : ''}：${attrs.join(' | ') || '基础设计'}${c.notes ? `\n  结论/备注：${c.notes}` : ''}`)
    }
    if (await upsertSingleKbChunk({
      id: `project:${project.id}:constructs`,
      targetId: primaryTargetId,
      entityType: 'project_note',
      entityId: project.id,
      sourceType: 'project_constructs',
      section: 'constructs',
      citationAnchor: `[项目构建体:${project.code}]`,
      title: `${project.code} · ${project.name}（构建体设计与筛选结果）`,
      content: cLines.join('\n').slice(0, 10_000),
      metadata: { projectId: project.id, code: project.code, constructCount: project.constructs.length, targetIds },
    })) {
      chunksUpserted++
    }
  }

  // 3) 实验进展与踩坑复盘 chunk
  if (project.milestones.length > 0) {
    const mLines: string[] = [`项目 ${project.code}（${project.name}）共记录 ${project.milestones.length} 条实验进展与复盘：`]
    for (const m of project.milestones) {
      const mStage = STAGE_MAP[m.stage]?.label ?? m.stage
      const mStatus = MSTATUS_LABEL[m.status] ?? m.status
      const params = safeJson<MilestoneParams>(m.paramsJson, {})
      const pPairs = [
        params.constructRange ? `构建区间: ${params.constructRange}` : '',
        params.vector ? `载体: ${params.vector}` : '',
        params.host ? `宿主: ${params.host}` : '',
        params.detergent ? `去垢剂: ${params.detergent}` : '',
        params.buffer ? `缓冲液: ${params.buffer}` : '',
        params.yieldMgPerL ? `产率: ${params.yieldMgPerL}` : '',
        params.purityPct ? `纯度: ${params.purityPct}` : '',
        params.gridType ? `载网/制样: ${params.gridType}` : '',
        params.resolutionA ? `分辨率: ${params.resolutionA} Å` : '',
      ].filter(Boolean)
      mLines.push(
        `\n- [${mStage} · ${mStatus}] ${m.title}${m.recordedAt ? `（${m.recordedAt}）` : ''}${m.owner ? ` · 执行人: ${m.owner}` : ''}`
        + (pPairs.length ? `\n  实验参数：${pPairs.join(' | ')}` : '')
        + (m.notes ? `\n  过程记录：${m.notes}` : '')
        + (m.lessonsLearned ? `\n  复盘/避坑经验：${m.lessonsLearned}` : ''),
      )
    }

    if (await upsertSingleKbChunk({
      id: `project:${project.id}:execution`,
      targetId: primaryTargetId,
      entityType: 'project_note',
      entityId: project.id,
      sourceType: 'project_execution',
      section: 'execution',
      citationAnchor: `[项目实验:${project.code}]`,
      title: `${project.code} · ${project.name}（实验进展与避坑复盘）`,
      content: mLines.join('\n').slice(0, 12_000),
      metadata: { projectId: project.id, code: project.code, milestoneCount: project.milestones.length, targetIds },
    })) {
      chunksUpserted++
    }
  }

  // 4) 交付物清单 chunk
  if (project.deliverables.length > 0) {
    const dLines: string[] = [`项目 ${project.code}（${project.name}）交付物清单（共 ${project.deliverables.length} 项）：`]
    for (const d of project.deliverables) {
      const kLabel = KIND_LABEL[d.kind] ?? d.kind
      const sLabel = DSTATUS_LABEL[d.status] ?? d.status
      dLines.push(
        `- [${kLabel} · ${sLabel}] ${d.title}${d.version ? ` (${d.version})` : ''}${d.deliveredAt ? ` · 交付于 ${d.deliveredAt}` : ''}${d.fileRef ? ` · ${d.fileRef.startsWith('local-dir://') ? `本地目录: ${d.fileRef.slice('local-dir://'.length)}` : `路径/链接: ${d.fileRef}`}` : ''}${d.notes ? `\n  说明：${d.notes}` : ''}`,
      )
    }
    if (await upsertSingleKbChunk({
      id: `project:${project.id}:delivery`,
      targetId: primaryTargetId,
      entityType: 'project_note',
      entityId: project.id,
      sourceType: 'project_delivery',
      section: 'delivery',
      citationAnchor: `[项目交付:${project.code}]`,
      title: `${project.code} · ${project.name}（交付物与验收记录）`,
      content: dLines.join('\n').slice(0, 8000),
      metadata: { projectId: project.id, code: project.code, deliverableCount: project.deliverables.length, targetIds },
    })) {
      chunksUpserted++
    }
  }

  return { chunksUpserted }
}

export interface ProjectGeniusServiceMeta {
  serviceId: string
  orderId: string
  code: string
  contractNo: string
  name: string
  category: string
  status: string
  sampleCount: number
  sampleNames?: string[]
  nodeCount: number
  reportCount: number
  updatedAt?: string
  samples?: Array<{
    sampleCode: string
    sampleName: string
    sampleType: string
    concentration: string
    volume: string
    molecularWeight: string
    bufferComposition: string
    preFreezeStorage: string
    longTermStorage: string
    technicalGoal: string
  }>
  nodes?: Array<{
    id: string
    name: string
    status: string
    cycleDescription: string
    cycleDays?: number | null
    cycleIsWorkdays?: boolean
    startedAt?: string
    endedAt?: string
    deadline?: string
    plannedStartDate?: string
    plannedDueDate?: string
    actualStartDate?: string
    actualDeliveredDate?: string
    varianceDays?: number | null
    deliverables: Array<{
      id: string
      name: string
      status: string
      category: string
      description: string
      submittedAt?: string
      attachmentCount: number
      attachments?: Array<{
        id: string
        fileName: string
        filePath: string
        fileSize: number
        fileType: string
        fileExtension: string
        uploadedAt: string
      }>
      updatedAt: string
    }>
  }>
  contract?: {
    id: string
    contractNo: string
    companyName: string
    unitName: string
    customerName: string
    salesName: string
    operatorNames: string[]
    totalAmount: string
    currency: string
    signDateStart: string
    signDateEnd: string
    status: string
    serviceTypes: string
    notes: string
  } | null
  molecularSieveRecords?: Array<{
    id: string
    title: string
    columnType: string
    buffer: string
    flowRate: string
    peakSummary: string
    recordedAt: string
    attachments: Array<{
      id: string
      fileName: string
      filePath: string
      fileSize: number
      fileType: string
      fileExtension: string
      uploadedAt: string
    }>
  }>
  cryoReports?: Array<{
    id: string
    prepDate: string
    experimenter: string
    boxCount: number
    sampleCount: number
  }>
  reports?: Array<{
    id: string
    title: string
    reportType: string
    status: string
    version: string
    deliveredAt: string
    summary: string
    fileUrl: string
  }>
  feeds?: Array<{
    id: string
    message: string
    actor: string
    createdAt: string
  }>
}

export type GeniusRiskAlertKind =
  | 'lims_node_delayed'
  | 'lims_due_collision'
  | 'lims_anomaly_report'
  | 'lims_stalled_service'

export interface ProjectGeniusRiskAlert {
  alertKey: string
  kind: GeniusRiskAlertKind
  severity: 'high' | 'medium'
  serviceCode: string
  title: string
  detail: string
  detectedAt: string
  acknowledgedAt?: string | null
}

export interface ProjectGeniusMeta {
  businessType?: string
  projectType?: string
  lastActivityAt?: string
  services?: ProjectGeniusServiceMeta[]
  riskAlerts?: ProjectGeniusRiskAlert[]
}

export async function listProjects(opts: { q?: string; stage?: string; priority?: string } = {}) {
  await ensureKbSchema()
  const q = opts.q?.trim() || ''
  const projects = await db.project.findMany({
    where: {
      ...(opts.stage ? { stage: opts.stage } : {}),
      ...(opts.priority ? { priority: opts.priority } : {}),
      ...(q
        ? {
            OR: [
              { code: { contains: q } },
              { name: { contains: q } },
              { clientOrg: { contains: q } },
              { clientContact: { contains: q } },
              { owner: { contains: q } },
              { targetIdsJson: { contains: q } },
            ],
          }
        : {}),
    },
    orderBy: { updatedAt: 'desc' },
    include: {
      _count: { select: { constructs: true, milestones: true, deliverables: true, activities: true } },
      constructs: {
        select: { name: true, targetId: true },
        orderBy: { createdAt: 'desc' },
        take: 6,
      },
      milestones: {
        select: { title: true, status: true, recordedAt: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
        take: 5,
      },
    },
    take: 150,
  })

  const leadMetaMap = await readProjectLeadMetaMap(projects.map(p => p.id))

  return projects.map(p => {
    const geniusMeta = safeJson<ProjectGeniusMeta | null>(p.geniusMetaJson, null)
    const leadMeta = leadMetaMap.get(p.id) ?? null
    const hasBlockedMilestone = p.milestones.some(m => m.status === 'blocked')
    const latestMilestoneFailed = p.milestones[0]?.status === 'failed'
    const latestMilestoneAt = p.milestones[0]?.recordedAt || p.milestones[0]?.createdAt?.toISOString() || null
    const sampleSet = new Set<string>()
    for (const svc of geniusMeta?.services ?? []) {
      for (const sn of svc.sampleNames ?? []) {
        if (sn && sampleSet.size < 6) sampleSet.add(sn)
      }
      for (const sm of svc.samples ?? []) {
        if (sm.sampleName && sampleSet.size < 6) sampleSet.add(sm.sampleName)
      }
    }
    for (const c of p.constructs) {
      if (c.name && sampleSet.size < 6) sampleSet.add(c.name)
    }
    const latestActivitySummary =
      p.milestones.find(m => !m.title.startsWith('[Genius]'))?.title
      || geniusMeta?.services?.[0]?.feeds?.[0]?.message
      || p.milestones[0]?.title
      || null
    const { milestones: _m, constructs: _c, sharePasscode, geniusMetaJson: _gm, ...rest } = p
    void _m
    void _c
    void _gm
    return {
      ...rest,
      hasSharePasscode: Boolean(sharePasscode),
      targetIds: safeJson<string[]>(p.targetIdsJson, []),
      jobIds: safeJson<string[]>(p.jobIdsJson, []),
      sampleNames: [...sampleSet],
      latestActivitySummary,
      geniusMeta,
      leadMeta,
      hasBlockedMilestone,
      latestMilestoneFailed,
      latestMilestoneAt,
      geniusLastSyncedAt: p.geniusLastSyncedAt ? p.geniusLastSyncedAt.toISOString() : null,
      shareExpiresAt: p.shareExpiresAt ? p.shareExpiresAt.toISOString() : null,
      createdAt: p.createdAt.toISOString(),
      updatedAt: p.updatedAt.toISOString(),
    }
  })
}

export type ProjectDetail = NonNullable<Awaited<ReturnType<typeof getProjectDetail>>>

export async function getProjectDetail(id: string, owner?: RequestOwner) {
  await ensureKbSchema()
  const p = await db.project.findUnique({
    where: { id },
    include: {
      constructs: { orderBy: { createdAt: 'desc' } },
      milestones: { orderBy: { createdAt: 'desc' } },
      deliverables: { orderBy: { createdAt: 'desc' } },
      activities: { orderBy: { createdAt: 'desc' }, take: 50 },
    },
  })
  if (!p) return null

  const jobIds = safeJson<string[]>(p.jobIdsJson, []).filter(Boolean)
  const rawLinkedJobs = jobIds.length > 0
    ? await db.evaluationJob.findMany({
        where: { id: { in: jobIds } },
        select: { id: true, title: true, uniprotId: true, mode: true, status: true, summary: true, createdAt: true, ownerKey: true, ownerMask: true },
        orderBy: { createdAt: 'desc' },
      })
    : []
  const linkedJobs = owner ? rawLinkedJobs.filter(j => isOwnedBy(j, owner)) : rawLinkedJobs

  const geniusMeta = safeJson<ProjectGeniusMeta | null>(p.geniusMetaJson, null)
  const leadMeta = await readProjectLeadMeta(p.id)

  const { sharePasscode, ...pSafe } = p
  return {
    ...pSafe,
    hasSharePasscode: Boolean(sharePasscode),
    targetIds: safeJson<string[]>(p.targetIdsJson, []),
    jobIds,
    geniusMeta,
    leadMeta,
    linkedJobs: linkedJobs.map(j => {
      const sum = safeJson<Record<string, unknown> | null>(j.summary, null)
      const scores = sum && typeof sum.scores === 'object' ? (sum.scores as Record<string, { score?: number; rating?: string }>) : null
      const uniprot = sum && typeof sum.uniprot === 'object' ? (sum.uniprot as Record<string, unknown>) : null
      return {
        id: j.id,
        title: j.title,
        uniprotId: j.uniprotId,
        mode: j.mode,
        status: j.status,
        createdAt: j.createdAt.toISOString(),
        proteinName: typeof uniprot?.proteinName === 'string' ? uniprot.proteinName : null,
        overallScore: scores?.overall?.score ?? null,
        overallRating: scores?.overall?.rating ?? null,
        cryoemScore: scores?.cryoem?.score ?? null,
        xrayScore: scores?.xray?.score ?? null,
        directPdbCount: typeof sum?.directPdbCount === 'number' ? sum.directPdbCount : null,
        coverage: typeof sum?.coverage === 'string' ? sum.coverage : null,
      }
    }),
    constructs: p.constructs.map(c => ({
      ...c,
      createdAt: c.createdAt.toISOString(),
      updatedAt: c.updatedAt.toISOString(),
    })),
    milestones: p.milestones.map(m => ({
      ...m,
      params: safeJson<MilestoneParams>(m.paramsJson, {}),
      createdAt: m.createdAt.toISOString(),
      updatedAt: m.updatedAt.toISOString(),
    })),
    deliverables: p.deliverables.map(d => ({
      ...d,
      createdAt: d.createdAt.toISOString(),
      updatedAt: d.updatedAt.toISOString(),
    })),
    activities: p.activities.map(a => ({
      ...a,
      createdAt: a.createdAt.toISOString(),
    })),
    geniusLastSyncedAt: p.geniusLastSyncedAt ? p.geniusLastSyncedAt.toISOString() : null,
    shareExpiresAt: p.shareExpiresAt ? p.shareExpiresAt.toISOString() : null,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  }
}

export interface CreateProjectInput {
  name?: string
  clientOrg?: string
  clientContact?: string
  owner?: string
  stage?: string
  priority?: string
  methodGoal?: string
  targetIds?: string[]
  jobIds?: string[]
  batchReportId?: string
  summary?: string
  startDate?: string
  dueDate?: string
  fromJobId?: string
  fromBatchReportId?: string
  geniusServiceId?: string | null
  geniusOrderId?: string | null
  geniusCode?: string | null
  leadMeta?: ProjectLeadMeta | null
}

export async function createProject(input: CreateProjectInput, owner?: RequestOwner) {
  await ensureKbSchema()

  let name = input.name?.trim() || ''
  const targetIds = new Set<string>((input.targetIds ?? []).map(x => x.trim().toUpperCase()).filter(Boolean))
  const initialJobIds = await filterOwnedJobIds(input.jobIds ?? [], owner)
  const jobIds = new Set<string>(initialJobIds)
  let batchReportId = input.batchReportId?.trim() || null
  let summary = input.summary?.trim() || ''
  let clientOrg = input.clientOrg?.trim() || null
  let clientContact = input.clientContact?.trim() || null
  let methodGoal = input.methodGoal?.trim() || null

  if (input.fromJobId?.trim()) {
    const job = await db.evaluationJob.findUnique({ where: { id: input.fromJobId.trim() } })
    if (owner && (!job || !isOwnedBy(job, owner))) {
      throw new Error('指定的评估任务不存在或无权关联')
    }
    if (job) {
      jobIds.add(job.id)
      const jobSummary = safeJson<Record<string, unknown>>(job.summary, {})
      const u = (jobSummary.uniprot && typeof jobSummary.uniprot === 'object' ? jobSummary.uniprot : {}) as Record<string, unknown>
      const uid = typeof u.uniprotId === 'string' ? u.uniprotId.toUpperCase() : (job.uniprotId?.toUpperCase() || null)
      if (uid) targetIds.add(uid)
      if (!name) {
        const pName = typeof u.proteinName === 'string' && u.proteinName ? u.proteinName : (job.title || uid || `评估项目 ${job.id.slice(0, 8)}`)
        name = `${pName} 结构解析项目`
      }
      if (!summary) {
        summary = [job.goal ? `评估目标：${job.goal}` : '', job.title ? `来源评估：${job.title}` : ''].filter(Boolean).join('\n')
      }
      if (!clientOrg && job.title && job.title.includes('-')) {
        const segs = job.title.split('-').map(s => s.trim()).filter(Boolean)
        if (segs.length >= 2 && /医院|大学|研究所|学院|生物|医药|药业|科技|中心/.test(segs[0])) {
          clientOrg = segs[0]
          if (!clientContact && segs[1].length <= 6) clientContact = segs[1]
        }
      }
      if (!methodGoal && /冷冻电镜|cryo/i.test(`${job.title ?? ''} ${job.goal ?? ''}`)) {
        methodGoal = 'Cryo-EM'
      }
    }
  }

  if (input.fromBatchReportId?.trim()) {
    const batch = await db.batchReport.findUnique({ where: { id: input.fromBatchReportId.trim() } })
    if (batch) {
      batchReportId = batch.id
      const bJobIds = safeJson<string[]>(batch.jobIds, [])
      for (const jid of bJobIds) jobIds.add(jid)
      if (!name) name = batch.title || `多靶点合并项目 ${batch.id.slice(0, 8)}`
      const memberJobs = bJobIds.length
        ? await db.evaluationJob.findMany({ where: { id: { in: bJobIds } }, select: { uniprotId: true } })
        : []
      for (const mj of memberJobs) {
        if (mj.uniprotId) targetIds.add(mj.uniprotId.toUpperCase())
      }
    }
  }

  if (!name) {
    throw new Error('请填写项目名称，或选择要转立项的评估记录')
  }

  const normalizedGeniusCode = input.geniusCode?.trim() || null
  const normalizedGeniusServiceId = input.geniusServiceId?.trim() || null
  const normalizedGeniusOrderId = input.geniusOrderId?.trim() || null
  const normalizedOwner = input.owner?.trim() || null
  const cleanName = stripRedundantCodeFromName(name, null, normalizedGeniusCode) || name

  // 入库前自动防重：命中相同 Genius 编号/服务单/订单、同一合并报告/评估任务、或同名同单位时合并返回既有项目
  const existingDup = await findExistingDuplicateProject({
    name: cleanName,
    clientOrg,
    geniusCode: normalizedGeniusCode,
    geniusServiceId: normalizedGeniusServiceId,
    geniusOrderId: normalizedGeniusOrderId,
    fromJobId: input.fromJobId?.trim() || null,
    batchReportId,
  })
  if (existingDup) {
    const mergedTargets = new Set<string>([...safeJson<string[]>(existingDup.targetIdsJson, []), ...targetIds])
    const mergedJobs = new Set<string>([...safeJson<string[]>(existingDup.jobIdsJson, []), ...jobIds])
    const mergedGeniusCode = existingDup.geniusCode || normalizedGeniusCode
    const nextCleanName = stripRedundantCodeFromName(existingDup.name, existingDup.code, mergedGeniusCode) || existingDup.name

    await db.project.update({
      where: { id: existingDup.id },
      data: {
        name: nextCleanName,
        clientOrg: existingDup.clientOrg || clientOrg,
        clientContact: existingDup.clientContact || clientContact,
        owner: existingDup.owner || normalizedOwner,
        methodGoal: existingDup.methodGoal || methodGoal,
        batchReportId: existingDup.batchReportId || batchReportId,
        summary: existingDup.summary || (summary || null),
        dueDate: existingDup.dueDate || input.dueDate || null,
        geniusServiceId: existingDup.geniusServiceId || normalizedGeniusServiceId,
        geniusOrderId: existingDup.geniusOrderId || normalizedGeniusOrderId,
        geniusCode: mergedGeniusCode,
        targetIdsJson: JSON.stringify([...mergedTargets]),
        jobIdsJson: JSON.stringify([...mergedJobs]),
      },
    })

    if (input.leadMeta) {
      const existingLead = await readProjectLeadMeta(existingDup.id)
      if (!existingLead) {
        await writeProjectLeadMeta(existingDup.id, input.leadMeta)
      }
    }

    await db.projectActivity.create({
      data: {
        projectId: existingDup.id,
        action: 'dedupe_merged',
        detail: `防重机制命中既有项目 ${existingDup.code}，已自动合并新提交的关联信息而非重复建项`,
        actor: normalizedOwner || input.leadMeta?.bdOwner?.trim() || '系统',
      },
    })
    await syncProjectToKb(existingDup.id)
    return getProjectDetail(existingDup.id)
  }

  const code = await generateProjectCode()
  const today = new Date().toISOString().slice(0, 10)

  const project = await db.project.create({
    data: {
      code,
      name: cleanName,
      clientOrg,
      clientContact,
      owner: normalizedOwner,
      stage: input.stage && STAGE_MAP[input.stage] ? input.stage : (input.fromJobId || input.fromBatchReportId ? 'contracted' : 'evaluating'),
      priority: input.priority || 'normal',
      methodGoal,
      targetIdsJson: JSON.stringify([...targetIds]),
      jobIdsJson: JSON.stringify([...jobIds]),
      batchReportId,
      summary: summary || null,
      startDate: input.startDate || today,
      dueDate: input.dueDate || null,
      geniusServiceId: normalizedGeniusServiceId,
      geniusOrderId: normalizedGeniusOrderId,
      geniusCode: normalizedGeniusCode,
    },
  })

  if (input.leadMeta) {
    await writeProjectLeadMeta(project.id, input.leadMeta)
  }

  await db.projectActivity.create({
    data: {
      projectId: project.id,
      action: 'created',
      detail: input.fromJobId
        ? `由评估任务 #${input.fromJobId.slice(0, 8)} 一键转立项创建（编号 ${code}）`
        : input.fromBatchReportId
          ? `由合并报告 #${input.fromBatchReportId.slice(0, 8)} 一键转立项创建（编号 ${code}）`
          : project.stage === 'lead'
            ? `新建意向线索 ${code} · ${name}`
            : `新建项目 ${code} · ${name}`,
      actor: input.owner?.trim() || input.leadMeta?.bdOwner?.trim() || '系统',
    },
  })

  if (input.fromJobId || input.fromBatchReportId) {
    await db.projectDeliverable.create({
      data: {
        projectId: project.id,
        kind: 'eval_report',
        title: input.fromBatchReportId ? '多靶点可行性合并评估报告' : '靶点结构解析可行性评估报告',
        version: 'v1.0',
        status: 'delivered',
        fileRef: input.fromJobId ? `/eval?jobId=${input.fromJobId}` : `batch:${input.fromBatchReportId}`,
        deliveredAt: today,
        notes: '立项前自动关联的评估报告交付物',
      },
    })
  }

  await syncProjectToKb(project.id)
  return getProjectDetail(project.id)
}

export async function updateProject(
  id: string,
  patch: Partial<CreateProjectInput> & { deliveredAt?: string | null },
  owner?: RequestOwner,
) {
  await ensureKbSchema()
  const prev = await db.project.findUnique({ where: { id } })
  if (!prev) return null

  const filteredJobIds = patch.jobIds !== undefined ? await filterOwnedJobIds(patch.jobIds, owner) : undefined
  const nextStage = patch.stage && STAGE_MAP[patch.stage] ? patch.stage : prev.stage
  const deliveredAt = patch.deliveredAt !== undefined
    ? patch.deliveredAt
    : (nextStage === 'delivered' && !prev.deliveredAt ? new Date().toISOString().slice(0, 10) : prev.deliveredAt)

  await db.project.update({
    where: { id },
    data: {
      ...(patch.name !== undefined ? { name: patch.name.trim() || prev.name } : {}),
      ...(patch.clientOrg !== undefined ? { clientOrg: patch.clientOrg?.trim() || null } : {}),
      ...(patch.clientContact !== undefined ? { clientContact: patch.clientContact?.trim() || null } : {}),
      ...(patch.owner !== undefined ? { owner: patch.owner?.trim() || null } : {}),
      ...(patch.stage !== undefined ? { stage: nextStage } : {}),
      ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
      ...(patch.methodGoal !== undefined ? { methodGoal: patch.methodGoal?.trim() || null } : {}),
      ...(patch.targetIds !== undefined ? { targetIdsJson: JSON.stringify(patch.targetIds.map(x => x.trim().toUpperCase()).filter(Boolean)) } : {}),
      ...(filteredJobIds !== undefined ? { jobIdsJson: JSON.stringify(filteredJobIds) } : {}),
      ...(patch.summary !== undefined ? { summary: patch.summary?.trim() || null } : {}),
      ...(patch.startDate !== undefined ? { startDate: patch.startDate || null } : {}),
      ...(patch.dueDate !== undefined ? { dueDate: patch.dueDate || null } : {}),
      ...(patch.geniusServiceId !== undefined ? { geniusServiceId: patch.geniusServiceId?.trim() || null } : {}),
      ...(patch.geniusOrderId !== undefined ? { geniusOrderId: patch.geniusOrderId?.trim() || null } : {}),
      ...(patch.geniusCode !== undefined ? { geniusCode: patch.geniusCode?.trim() || null } : {}),
      deliveredAt,
    },
  })

  if (patch.leadMeta !== undefined) {
    const existingLead = await readProjectLeadMeta(id)
    const merged = patch.leadMeta === null
      ? null
      : normalizeLeadMeta({ ...(existingLead ?? {}), ...patch.leadMeta })
    await writeProjectLeadMeta(id, merged)
  }

  if (nextStage !== prev.stage) {
    await db.projectActivity.create({
      data: {
        projectId: id,
        action: 'stage_changed',
        detail: `项目阶段变更：${STAGE_MAP[prev.stage]?.label ?? prev.stage} → ${STAGE_MAP[nextStage]?.label ?? nextStage}`,
        actor: patch.owner?.trim() || prev.owner || '成员',
      },
    })
  } else {
    await db.projectActivity.create({
      data: {
        projectId: id,
        action: 'updated',
        detail: '更新项目基础信息并同步知识库',
        actor: patch.owner?.trim() || prev.owner || '成员',
      },
    })
  }

  await syncProjectToKb(id)
  if (nextStage === 'delivered' && prev.stage !== 'delivered') {
    await runProjectRetrospective(id, 'delivered').catch(() => undefined)
  }
  return getProjectDetail(id)
}

export async function deleteProject(id: string): Promise<boolean> {
  await ensureKbSchema()
  const prev = await db.project.findUnique({ where: { id }, select: { id: true } })
  if (!prev) return false
  await db.project.delete({ where: { id } })
  const chunkIds = [
    `project:${id}:overview`,
    `project:${id}:constructs`,
    `project:${id}:execution`,
    `project:${id}:delivery`,
  ]
  await db.kbChunk.deleteMany({ where: { id: { in: chunkIds } } }).catch(() => undefined)
  for (const cid of chunkIds) {
    await db.$executeRawUnsafe(`DELETE FROM "KbChunkFts" WHERE "chunkId" = ?`, cid).catch(() => undefined)
  }
  return true
}

/** 归一并去重批量操作的项目 ID 列表（最多 100 条） */
export function normalizeBatchProjectIds(rawIds: unknown, maxCount = 100): string[] {
  if (!Array.isArray(rawIds)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of rawIds) {
    const id = typeof item === 'string' ? item.trim() : ''
    if (!id || seen.has(id)) continue
    seen.add(id)
    out.push(id)
    if (out.length >= maxCount) break
  }
  return out
}

export async function deleteProjectsBatch(ids: string[]): Promise<{
  deletedIds: string[]
  notFoundIds: string[]
  deletedCount: number
}> {
  const normalized = normalizeBatchProjectIds(ids)
  const deletedIds: string[] = []
  const notFoundIds: string[] = []
  for (const id of normalized) {
    const ok = await deleteProject(id)
    if (ok) deletedIds.push(id)
    else notFoundIds.push(id)
  }
  return {
    deletedIds,
    notFoundIds,
    deletedCount: deletedIds.length,
  }
}

export interface BatchProjectUpdatePatch {
  stage?: string
  owner?: string | null
  priority?: string
}

const VALID_PRIORITY_KEYS = new Set(['high', 'normal', 'low'])

/** 校验并归一化批量修改字段，仅保留合法且显式传入的字段 */
export function normalizeBatchProjectPatch(raw: unknown): BatchProjectUpdatePatch {
  if (!raw || typeof raw !== 'object') return {}
  const src = raw as Record<string, unknown>
  const out: BatchProjectUpdatePatch = {}
  if (typeof src.stage === 'string' && STAGE_MAP[src.stage.trim()]) {
    out.stage = src.stage.trim()
  }
  if (src.owner !== undefined) {
    if (src.owner === null) {
      out.owner = null
    } else if (typeof src.owner === 'string') {
      const trimmed = src.owner.trim().slice(0, 64)
      out.owner = trimmed || null
    }
  }
  if (typeof src.priority === 'string' && VALID_PRIORITY_KEYS.has(src.priority.trim())) {
    out.priority = src.priority.trim()
  }
  return out
}

export async function updateProjectsBatch(
  ids: string[],
  rawPatch: BatchProjectUpdatePatch,
  actor = '成员',
): Promise<{
  updatedIds: string[]
  notFoundIds: string[]
  updatedCount: number
  appliedPatch: BatchProjectUpdatePatch
}> {
  await ensureKbSchema()
  const normalizedIds = normalizeBatchProjectIds(ids, 100)
  const patch = normalizeBatchProjectPatch(rawPatch)
  const hasAnyField = patch.stage !== undefined || patch.owner !== undefined || patch.priority !== undefined
  if (normalizedIds.length === 0 || !hasAnyField) {
    return { updatedIds: [], notFoundIds: [], updatedCount: 0, appliedPatch: patch }
  }

  const today = new Date().toISOString().slice(0, 10)
  const updatedIds: string[] = []
  const notFoundIds: string[] = []
  const safeActor = actor.trim().slice(0, 64) || '成员'

  for (const id of normalizedIds) {
    const prev = await db.project.findUnique({ where: { id } })
    if (!prev) {
      notFoundIds.push(id)
      continue
    }

    const nextStage = patch.stage ?? prev.stage
    const deliveredAt = nextStage === 'delivered' && !prev.deliveredAt ? today : prev.deliveredAt

    await db.project.update({
      where: { id },
      data: {
        ...(patch.stage !== undefined ? { stage: nextStage } : {}),
        ...(patch.owner !== undefined ? { owner: patch.owner } : {}),
        ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
        deliveredAt,
      },
    })

    const changes: string[] = []
    if (patch.stage !== undefined && patch.stage !== prev.stage) {
      changes.push(`阶段：${STAGE_MAP[prev.stage]?.label ?? prev.stage} → ${STAGE_MAP[nextStage]?.label ?? nextStage}`)
    }
    if (patch.owner !== undefined && patch.owner !== prev.owner) {
      changes.push(`负责人：${prev.owner || '未指派'} → ${patch.owner || '未指派'}`)
    }
    if (patch.priority !== undefined && patch.priority !== prev.priority) {
      changes.push(`优先级：${prev.priority} → ${patch.priority}`)
    }

    if (changes.length > 0) {
      await db.projectActivity.create({
        data: {
          projectId: id,
          action: patch.stage !== undefined && patch.stage !== prev.stage ? 'stage_changed' : 'updated',
          detail: `批量修改：${changes.join('；')}`,
          actor: safeActor,
        },
      })
    }

    await syncProjectToKb(id)
    if (nextStage === 'delivered' && prev.stage !== 'delivered') {
      await runProjectRetrospective(id, 'delivered').catch(() => undefined)
    }
    updatedIds.push(id)
  }

  return {
    updatedIds,
    notFoundIds,
    updatedCount: updatedIds.length,
    appliedPatch: patch,
  }
}

async function findExistingDuplicateProject(candidate: {
  name: string
  clientOrg?: string | null
  geniusCode?: string | null
  geniusServiceId?: string | null
  geniusOrderId?: string | null
  fromJobId?: string | null
  batchReportId?: string | null
}) {
  const candidateKeys = new Set(computeProjectDedupeKeys(candidate))
  if (candidateKeys.size === 0 && !candidate.fromJobId && !candidate.batchReportId) {
    return null
  }

  const rows = await db.project.findMany({
    orderBy: { updatedAt: 'desc' },
    select: {
      id: true,
      code: true,
      name: true,
      clientOrg: true,
      clientContact: true,
      owner: true,
      methodGoal: true,
      targetIdsJson: true,
      jobIdsJson: true,
      batchReportId: true,
      summary: true,
      dueDate: true,
      geniusServiceId: true,
      geniusOrderId: true,
      geniusCode: true,
    },
  })

  for (const row of rows) {
    if (candidate.batchReportId && row.batchReportId && row.batchReportId === candidate.batchReportId) {
      return row
    }
    if (candidate.fromJobId) {
      const existingJobs = safeJson<string[]>(row.jobIdsJson, [])
      if (existingJobs.includes(candidate.fromJobId)) {
        return row
      }
    }
    const rowKeys = computeProjectDedupeKeys(row)
    if (rowKeys.some(k => candidateKeys.has(k))) {
      return row
    }
  }
  return null
}

export async function deduplicateExistingProjects(): Promise<{
  duplicateGroups: number
  removedCount: number
  removedIds: string[]
  keptIds: string[]
}> {
  await ensureKbSchema()
  const rows = await db.project.findMany({
    include: {
      _count: { select: { constructs: true, milestones: true, deliverables: true } },
    },
    orderBy: { updatedAt: 'desc' },
  })

  if (rows.length <= 1) {
    return { duplicateGroups: 0, removedCount: 0, removedIds: [], keptIds: [] }
  }

  // Union-Find 按查重键将重复项目归组
  const parent = new Map<string, string>(rows.map(r => [r.id, r.id]))
  const find = (id: string): string => {
    const p = parent.get(id) ?? id
    if (p === id) return id
    const root = find(p)
    parent.set(id, root)
    return root
  }
  const union = (a: string, b: string) => {
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) parent.set(rb, ra)
  }

  const keyOwner = new Map<string, string>()
  for (const row of rows) {
    const keys = computeProjectDedupeKeys(row)
    if (row.batchReportId) keys.push(`batch:${row.batchReportId}`)
    for (const k of keys) {
      const prev = keyOwner.get(k)
      if (prev) union(prev, row.id)
      else keyOwner.set(k, row.id)
    }
  }

  const groups = new Map<string, typeof rows>()
  for (const row of rows) {
    const root = find(row.id)
    const list = groups.get(root) ?? []
    list.push(row)
    groups.set(root, list)
  }

  const richness = (r: (typeof rows)[number]) =>
    r._count.constructs * 3 +
    r._count.milestones * 2 +
    r._count.deliverables * 2 +
    (r.geniusServiceId ? 5 : 0) +
    (r.geniusCode ? 4 : 0) +
    (r.clientOrg ? 2 : 0) +
    (r.owner ? 2 : 0) +
    (r.summary ? 1 : 0)

  let duplicateGroups = 0
  const removedIds: string[] = []
  const keptIds: string[] = []

  for (const members of groups.values()) {
    if (members.length <= 1) continue
    duplicateGroups += 1
    members.sort((a, b) => {
      const diff = richness(b) - richness(a)
      if (diff !== 0) return diff
      return b.updatedAt.getTime() - a.updatedAt.getTime()
    })
    const [keeper, ...dups] = members
    keptIds.push(keeper.id)

    const mergedTargets = new Set<string>(safeJson<string[]>(keeper.targetIdsJson, []))
    const mergedJobs = new Set<string>(safeJson<string[]>(keeper.jobIdsJson, []))
    let clientOrg = keeper.clientOrg
    let clientContact = keeper.clientContact
    let owner = keeper.owner
    let methodGoal = keeper.methodGoal
    let batchReportId = keeper.batchReportId
    let summary = keeper.summary
    let dueDate = keeper.dueDate
    let geniusServiceId = keeper.geniusServiceId
    let geniusOrderId = keeper.geniusOrderId
    let geniusCode = keeper.geniusCode

    for (const dup of dups) {
      for (const t of safeJson<string[]>(dup.targetIdsJson, [])) mergedTargets.add(t)
      for (const j of safeJson<string[]>(dup.jobIdsJson, [])) mergedJobs.add(j)
      if (!clientOrg && dup.clientOrg) clientOrg = dup.clientOrg
      if (!clientContact && dup.clientContact) clientContact = dup.clientContact
      if (!owner && dup.owner) owner = dup.owner
      if (!methodGoal && dup.methodGoal) methodGoal = dup.methodGoal
      if (!batchReportId && dup.batchReportId) batchReportId = dup.batchReportId
      if (!summary && dup.summary) summary = dup.summary
      if (!dueDate && dup.dueDate) dueDate = dup.dueDate
      if (!geniusServiceId && dup.geniusServiceId) geniusServiceId = dup.geniusServiceId
      if (!geniusOrderId && dup.geniusOrderId) geniusOrderId = dup.geniusOrderId
      if (!geniusCode && dup.geniusCode) geniusCode = dup.geniusCode
    }

    const cleanName = stripRedundantCodeFromName(keeper.name, keeper.code, geniusCode) || keeper.name

    await db.project.update({
      where: { id: keeper.id },
      data: {
        name: cleanName,
        clientOrg,
        clientContact,
        owner,
        methodGoal,
        batchReportId,
        summary,
        dueDate,
        geniusServiceId,
        geniusOrderId,
        geniusCode,
        targetIdsJson: JSON.stringify([...mergedTargets]),
        jobIdsJson: JSON.stringify([...mergedJobs]),
      },
    })

    await db.projectActivity.create({
      data: {
        projectId: keeper.id,
        action: 'dedupe_merged',
        detail: `一键查重合并了 ${dups.length} 条重复记录（${dups.map(d => d.code).join('、')}）`,
        actor: '系统',
      },
    })

    for (const dup of dups) {
      const ok = await deleteProject(dup.id)
      if (ok) removedIds.push(dup.id)
    }
    await syncProjectToKb(keeper.id)
  }

  return {
    duplicateGroups,
    removedCount: removedIds.length,
    removedIds,
    keptIds,
  }
}

/* ---------------- 动态关联/解绑评估任务 ---------------- */

export async function linkJobToProject(projectId: string, jobId: string, owner?: RequestOwner) {
  await ensureKbSchema()
  const [project, job] = await Promise.all([
    db.project.findUnique({ where: { id: projectId } }),
    db.evaluationJob.findUnique({
      where: { id: jobId },
      select: { id: true, title: true, uniprotId: true, ownerKey: true, ownerMask: true },
    }),
  ])
  if (!project || !job) return null
  if (owner && !isOwnedBy(job, owner)) return null

  const jobIds = new Set(safeJson<string[]>(project.jobIdsJson, []))
  const targetIds = new Set(safeJson<string[]>(project.targetIdsJson, []))
  jobIds.add(job.id)
  if (job.uniprotId) targetIds.add(job.uniprotId.toUpperCase())

  await db.project.update({
    where: { id: projectId },
    data: {
      jobIdsJson: JSON.stringify([...jobIds]),
      targetIdsJson: JSON.stringify([...targetIds]),
    },
  })

  // 若项目尚未挂载该评估报告交付物，则自动补齐（幂等）
  const reportFileRef = `/eval?jobId=${job.id}`
  const existingDeliverable = await db.projectDeliverable.findFirst({
    where: { projectId, fileRef: reportFileRef },
    select: { id: true },
  })
  if (!existingDeliverable) {
    await db.projectDeliverable.create({
      data: {
        projectId,
        kind: 'eval_report',
        title: job.title ? `评估报告 · ${job.title}` : '靶点结构解析可行性评估报告',
        version: 'v1.0',
        status: 'delivered',
        fileRef: reportFileRef,
        deliveredAt: new Date().toISOString().slice(0, 10),
        notes: '从评估结果关联挂载的评估报告交付物',
      },
    })
  }

  await db.projectActivity.create({
    data: {
      projectId,
      action: 'job_linked',
      detail: `关联评估任务「${job.title || job.uniprotId || job.id.slice(0, 8)}」(#${job.id.slice(0, 8)})`,
      actor: project.owner || '成员',
    },
  })
  await syncProjectToKb(projectId)
  return getProjectDetail(projectId, owner)
}

export async function linkJobsToProject(projectId: string, rawJobIds: string[], owner?: RequestOwner) {
  await ensureKbSchema()
  const uniqueIds = [...new Set(rawJobIds.map(id => id.trim()).filter(Boolean))]
  if (uniqueIds.length === 0) return null

  const [project, jobs] = await Promise.all([
    db.project.findUnique({ where: { id: projectId } }),
    db.evaluationJob.findMany({
      where: { id: { in: uniqueIds } },
      select: { id: true, title: true, uniprotId: true, ownerKey: true, ownerMask: true },
    }),
  ])
  if (!project) return null

  const validJobs = jobs.filter(j => !owner || isOwnedBy(j, owner))
  if (validJobs.length === 0) return null

  const jobIds = new Set(safeJson<string[]>(project.jobIdsJson, []))
  const targetIds = new Set(safeJson<string[]>(project.targetIdsJson, []))
  const newlyLinked: typeof validJobs = []
  let skippedCount = 0

  for (const job of validJobs) {
    if (jobIds.has(job.id)) {
      skippedCount += 1
    } else {
      jobIds.add(job.id)
      newlyLinked.push(job)
    }
    if (job.uniprotId) targetIds.add(job.uniprotId.toUpperCase())
  }

  await db.project.update({
    where: { id: projectId },
    data: {
      jobIdsJson: JSON.stringify([...jobIds]),
      targetIdsJson: JSON.stringify([...targetIds]),
    },
  })

  // 幂等补齐评估报告交付物
  const fileRefs = validJobs.map(j => `/eval?jobId=${j.id}`)
  const existingDeliverables = await db.projectDeliverable.findMany({
    where: { projectId, fileRef: { in: fileRefs } },
    select: { fileRef: true },
  })
  const existingRefs = new Set(existingDeliverables.map(d => d.fileRef))
  const today = new Date().toISOString().slice(0, 10)
  for (const job of validJobs) {
    const reportFileRef = `/eval?jobId=${job.id}`
    if (!existingRefs.has(reportFileRef)) {
      await db.projectDeliverable.create({
        data: {
          projectId,
          kind: 'eval_report',
          title: job.title ? `评估报告 · ${job.title}` : '靶点结构解析可行性评估报告',
          version: 'v1.0',
          status: 'delivered',
          fileRef: reportFileRef,
          deliveredAt: today,
          notes: '从评估历史批量关联挂载的评估报告交付物',
        },
      })
    }
  }

  if (newlyLinked.length > 0) {
    const labels = newlyLinked
      .slice(0, 4)
      .map(j => j.uniprotId || j.title || `#${j.id.slice(0, 8)}`)
      .join('、')
    const suffix = newlyLinked.length > 4 ? ` 等 ${newlyLinked.length} 个` : ''
    await db.projectActivity.create({
      data: {
        projectId,
        action: 'job_linked',
        detail: `批量关联评估任务：${labels}${suffix}${skippedCount > 0 ? `（跳过已关联 ${skippedCount} 个）` : ''}`,
        actor: project.owner || '成员',
      },
    })
  }

  await syncProjectToKb(projectId)
  const detail = await getProjectDetail(projectId, owner)
  return detail ? { project: detail, linkedCount: newlyLinked.length, skippedCount } : null
}

export async function linkBatchReportToProject(
  projectId: string,
  batchReportId: string,
  owner?: RequestOwner,
) {
  await ensureKbSchema()
  const [project, batch] = await Promise.all([
    db.project.findUnique({ where: { id: projectId } }),
    db.batchReport.findUnique({ where: { id: batchReportId } }),
  ])
  if (!project || !batch) return null

  const rawBatchJobIds = safeJson<string[]>(batch.jobIds, [])
  const ownedBatchJobIds = await filterOwnedJobIds(rawBatchJobIds, owner)
  if (owner && rawBatchJobIds.length > 0 && ownedBatchJobIds.length === 0) {
    return null
  }

  const jobIds = new Set(safeJson<string[]>(project.jobIdsJson, []))
  const targetIds = new Set(safeJson<string[]>(project.targetIdsJson, []))
  for (const jid of ownedBatchJobIds) jobIds.add(jid)

  if (ownedBatchJobIds.length > 0) {
    const memberJobs = await db.evaluationJob.findMany({
      where: { id: { in: ownedBatchJobIds } },
      select: { uniprotId: true },
    })
    for (const mj of memberJobs) {
      if (mj.uniprotId) targetIds.add(mj.uniprotId.toUpperCase())
    }
  }

  await db.project.update({
    where: { id: projectId },
    data: {
      batchReportId: project.batchReportId || batch.id,
      jobIdsJson: JSON.stringify([...jobIds]),
      targetIdsJson: JSON.stringify([...targetIds]),
    },
  })

  const reportFileRef = `batch:${batch.id}`
  const existingDeliverable = await db.projectDeliverable.findFirst({
    where: { projectId, fileRef: reportFileRef },
    select: { id: true },
  })
  if (!existingDeliverable) {
    await db.projectDeliverable.create({
      data: {
        projectId,
        kind: 'eval_report',
        title: batch.title ? `合并评估报告 · ${batch.title}` : '多靶点可行性合并评估报告',
        version: 'v1.0',
        status: 'delivered',
        fileRef: reportFileRef,
        deliveredAt: new Date().toISOString().slice(0, 10),
        notes: '从多靶点合并评估结果关联挂载的评估报告交付物',
      },
    })
  }

  await db.projectActivity.create({
    data: {
      projectId,
      action: 'batch_linked',
      detail: `关联多靶点合并评估报告「${batch.title || batch.id.slice(0, 8)}」(#${batch.id.slice(0, 8)})`,
      actor: project.owner || '成员',
    },
  })
  await syncProjectToKb(projectId)
  return getProjectDetail(projectId, owner)
}

export async function unlinkJobFromProject(projectId: string, jobId: string) {
  await ensureKbSchema()
  const project = await db.project.findUnique({ where: { id: projectId } })
  if (!project) return null
  const nextJobIds = safeJson<string[]>(project.jobIdsJson, []).filter(id => id !== jobId)
  await db.project.update({
    where: { id: projectId },
    data: { jobIdsJson: JSON.stringify(nextJobIds) },
  })
  await syncProjectToKb(projectId)
  return getProjectDetail(projectId)
}

/* ---------------- 构建体（ProjectConstruct）CRUD ---------------- */

export interface ConstructInput {
  name: string
  targetId?: string
  range?: string
  mutation?: string
  vector?: string
  tag?: string
  host?: string
  status?: string
  expressionLevel?: string
  solubility?: string
  sequence?: string
  notes?: string
}

export async function addProjectConstruct(projectId: string, input: ConstructInput) {
  await ensureKbSchema()
  const c = await db.projectConstruct.create({
    data: {
      projectId,
      name: input.name.trim(),
      targetId: input.targetId?.trim().toUpperCase() || null,
      range: input.range?.trim() || null,
      mutation: input.mutation?.trim() || null,
      vector: input.vector?.trim() || null,
      tag: input.tag?.trim() || null,
      host: input.host?.trim() || null,
      status: input.status || 'designing',
      expressionLevel: input.expressionLevel?.trim() || null,
      solubility: input.solubility?.trim() || null,
      sequence: input.sequence?.replace(/\s+/g, '').toUpperCase() || null,
      notes: input.notes?.trim() || null,
    },
  })
  await db.projectActivity.create({
    data: {
      projectId,
      action: 'construct_added',
      detail: `新增构建体「${c.name}」（${c.host || '待定宿主'} · ${CONSTRUCT_STATUS_MAP[c.status] ?? c.status}），已同步知识库`,
      actor: '成员',
    },
  })
  await syncProjectToKb(projectId)
  return c
}

export async function updateProjectConstruct(projectId: string, constructId: string, patch: Partial<ConstructInput>) {
  await ensureKbSchema()
  await db.projectConstruct.updateMany({
    where: { id: constructId, projectId },
    data: {
      ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
      ...(patch.targetId !== undefined ? { targetId: patch.targetId?.trim().toUpperCase() || null } : {}),
      ...(patch.range !== undefined ? { range: patch.range?.trim() || null } : {}),
      ...(patch.mutation !== undefined ? { mutation: patch.mutation?.trim() || null } : {}),
      ...(patch.vector !== undefined ? { vector: patch.vector?.trim() || null } : {}),
      ...(patch.tag !== undefined ? { tag: patch.tag?.trim() || null } : {}),
      ...(patch.host !== undefined ? { host: patch.host?.trim() || null } : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.expressionLevel !== undefined ? { expressionLevel: patch.expressionLevel?.trim() || null } : {}),
      ...(patch.solubility !== undefined ? { solubility: patch.solubility?.trim() || null } : {}),
      ...(patch.notes !== undefined ? { notes: patch.notes?.trim() || null } : {}),
    },
  })
  await syncProjectToKb(projectId)
}

export async function deleteProjectConstruct(projectId: string, constructId: string) {
  await ensureKbSchema()
  await db.projectConstruct.deleteMany({ where: { id: constructId, projectId } })
  await syncProjectToKb(projectId)
}

/* ---------------- 实验节点（ProjectMilestone）CRUD ---------------- */

export async function addProjectMilestone(
  projectId: string,
  input: {
    stage: string
    title: string
    status?: string
    owner?: string
    params?: MilestoneParams
    notes?: string
    lessonsLearned?: string
    recordedAt?: string
  },
) {
  await ensureKbSchema()
  const m = await db.projectMilestone.create({
    data: {
      projectId,
      stage: STAGE_MAP[input.stage] ? input.stage : 'expression',
      title: input.title.trim(),
      status: input.status || 'in_progress',
      owner: input.owner?.trim() || null,
      paramsJson: input.params ? JSON.stringify(input.params) : null,
      notes: input.notes?.trim() || null,
      lessonsLearned: input.lessonsLearned?.trim() || null,
      recordedAt: input.recordedAt || new Date().toISOString().slice(0, 10),
    },
  })
  await db.projectActivity.create({
    data: {
      projectId,
      action: 'milestone_added',
      detail: `新增实验节点「${m.title}」（${STAGE_MAP[m.stage]?.label ?? m.stage} · ${MSTATUS_LABEL[m.status] ?? m.status}），已自动沉淀至知识库`,
      actor: m.owner || '成员',
    },
  })
  await syncProjectToKb(projectId)
  if (m.status === 'blocked' || m.status === 'failed') {
    await runProjectRetrospective(projectId, 'blocked_or_failed_milestone').catch(() => undefined)
  }
  return m
}

export async function updateProjectMilestone(
  projectId: string,
  milestoneId: string,
  patch: {
    stage?: string
    title?: string
    status?: string
    owner?: string
    params?: MilestoneParams
    notes?: string
    lessonsLearned?: string
    recordedAt?: string
  },
) {
  await ensureKbSchema()
  await db.projectMilestone.updateMany({
    where: { id: milestoneId, projectId },
    data: {
      ...(patch.stage !== undefined && STAGE_MAP[patch.stage] ? { stage: patch.stage } : {}),
      ...(patch.title !== undefined ? { title: patch.title.trim() } : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.owner !== undefined ? { owner: patch.owner?.trim() || null } : {}),
      ...(patch.params !== undefined ? { paramsJson: JSON.stringify(patch.params) } : {}),
      ...(patch.notes !== undefined ? { notes: patch.notes?.trim() || null } : {}),
      ...(patch.lessonsLearned !== undefined ? { lessonsLearned: patch.lessonsLearned?.trim() || null } : {}),
      ...(patch.recordedAt !== undefined ? { recordedAt: patch.recordedAt || null } : {}),
    },
  })
  await syncProjectToKb(projectId)
  if (patch.status === 'blocked' || patch.status === 'failed') {
    await runProjectRetrospective(projectId, 'blocked_or_failed_milestone').catch(() => undefined)
  }
}

export async function deleteProjectMilestone(projectId: string, milestoneId: string) {
  await ensureKbSchema()
  await db.projectMilestone.deleteMany({ where: { id: milestoneId, projectId } })
  await syncProjectToKb(projectId)
}

/* ---------------- 交付物（ProjectDeliverable）CRUD ---------------- */

export async function addProjectDeliverable(
  projectId: string,
  input: {
    kind: string
    title: string
    version?: string
    status?: string
    fileRef?: string
    notes?: string
    deliveredAt?: string
  },
) {
  await ensureKbSchema()
  const d = await db.projectDeliverable.create({
    data: {
      projectId,
      kind: input.kind || 'other',
      title: input.title.trim(),
      version: input.version?.trim() || 'v1.0',
      status: input.status || 'draft',
      fileRef: input.fileRef?.trim() || null,
      notes: input.notes?.trim() || null,
      deliveredAt: input.deliveredAt || (input.status === 'delivered' || input.status === 'accepted' ? new Date().toISOString().slice(0, 10) : null),
    },
  })
  await db.projectActivity.create({
    data: {
      projectId,
      action: 'deliverable_added',
      detail: `新增交付物「${d.title}」(${KIND_LABEL[d.kind] ?? d.kind} · ${DSTATUS_LABEL[d.status] ?? d.status})`,
      actor: '成员',
    },
  })
  await syncProjectToKb(projectId)
  return d
}

export async function updateProjectDeliverable(
  projectId: string,
  deliverableId: string,
  patch: {
    kind?: string
    title?: string
    version?: string
    status?: string
    fileRef?: string
    notes?: string
  },
) {
  await ensureKbSchema()
  await db.projectDeliverable.updateMany({
    where: { id: deliverableId, projectId },
    data: {
      ...(patch.kind !== undefined ? { kind: patch.kind } : {}),
      ...(patch.title !== undefined ? { title: patch.title.trim() } : {}),
      ...(patch.version !== undefined ? { version: patch.version?.trim() || null } : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.fileRef !== undefined ? { fileRef: patch.fileRef?.trim() || null } : {}),
      ...(patch.notes !== undefined ? { notes: patch.notes?.trim() || null } : {}),
      ...(patch.status === 'delivered' || patch.status === 'accepted' ? { deliveredAt: new Date().toISOString().slice(0, 10) } : {}),
    },
  })
  await syncProjectToKb(projectId)
}

export async function deleteProjectDeliverable(projectId: string, deliverableId: string) {
  await ensureKbSchema()
  await db.projectDeliverable.deleteMany({ where: { id: deliverableId, projectId } })
  await syncProjectToKb(projectId)
}

/* ---------------- 结构化客户进展汇报生成（Markdown） ---------------- */

export async function buildProjectMarkdownReport(projectId: string): Promise<{ code: string; markdown: string } | null> {
  const detail = await getProjectDetail(projectId)
  if (!detail) return null

  const stageLabel = STAGE_MAP[detail.stage]?.label ?? detail.stage
  const progress = STAGE_MAP[detail.stage]?.progress ?? 0
  const today = new Date().toISOString().slice(0, 10)

  const lines: string[] = [
    `# ${detail.name} — 项目进展与交付汇报`,
    ``,
    `- **项目编号**：\`${detail.code}\``,
    `- **汇报日期**：${today}`,
    `- **当前阶段**：${stageLabel}（总体进度约 ${progress}%）`,
    detail.clientOrg ? `- **客户/合作单位**：${detail.clientOrg}${detail.clientContact ? `（联系人：${detail.clientContact}）` : ''}` : '',
    detail.owner ? `- **项目负责人**：${detail.owner}` : '',
    detail.methodGoal ? `- **目标技术路线**：${detail.methodGoal}` : '',
    detail.targetIds.length ? `- **关联靶点**：${detail.targetIds.join(', ')}` : '',
    detail.geniusCode ? `- **Genius LIMS 编号**：\`${detail.geniusCode}\`${detail.geniusLastSyncedAt ? `（同步于 ${detail.geniusLastSyncedAt.slice(0, 16).replace('T', ' ')}）` : ''}` : '',
    detail.startDate || detail.dueDate ? `- **项目周期**：${detail.startDate || '—'} 至 ${detail.dueDate || '—'}` : '',
    ``,
  ].filter(v => v !== '')

  if (detail.summary) {
    lines.push(`## 一、项目背景与核心策略`, ``, detail.summary, ``)
  }

  if (detail.constructs.length > 0) {
    lines.push(
      `## 二、构建体设计与筛选矩阵（共 ${detail.constructs.length} 个）`,
      ``,
      `| 构建体 | 区间 / 突变 | 载体 / 标签 | 宿主 | 表达量 / 可溶性 | 当前状态 | 备注 |`,
      `| --- | --- | --- | --- | --- | --- | --- |`,
    )
    for (const c of detail.constructs) {
      const r = [c.range, c.mutation].filter(Boolean).join(' / ') || '—'
      const v = [c.vector, c.tag].filter(Boolean).join(' / ') || '—'
      const e = [c.expressionLevel, c.solubility].filter(Boolean).join(' / ') || '—'
      lines.push(`| ${c.name} | ${r} | ${v} | ${c.host || '—'} | ${e} | ${CONSTRUCT_STATUS_MAP[c.status] ?? c.status} | ${(c.notes || '—').replace(/\|/g, ' ')} |`)
    }
    lines.push(``)
  }

  if (detail.milestones.length > 0) {
    lines.push(`## 三、关键实验进展与技术复盘（共 ${detail.milestones.length} 条）`, ``)
    for (const m of detail.milestones) {
      const st = STAGE_MAP[m.stage]?.label ?? m.stage
      const ms = MSTATUS_LABEL[m.status] ?? m.status
      lines.push(`### ${m.recordedAt || ''} · [${st} · ${ms}] ${m.title}`)
      const pPairs = [
        m.params.constructRange ? `构建: ${m.params.constructRange}` : '',
        m.params.host ? `宿主: ${m.params.host}` : '',
        m.params.detergent ? `去垢剂: ${m.params.detergent}` : '',
        m.params.buffer ? `缓冲液: ${m.params.buffer}` : '',
        m.params.yieldMgPerL ? `产率: ${m.params.yieldMgPerL}` : '',
        m.params.gridType ? `载网: ${m.params.gridType}` : '',
        m.params.resolutionA ? `分辨率: ${m.params.resolutionA} Å` : '',
      ].filter(Boolean)
      if (pPairs.length) lines.push(`- **实验参数**：${pPairs.join(' | ')}`)
      if (m.notes) lines.push(`- **过程与结果**：${m.notes}`)
      if (m.lessonsLearned) lines.push(`- **风险复盘与优化建议**：${m.lessonsLearned}`)
      lines.push(``)
    }
  }

  if (detail.deliverables.length > 0) {
    lines.push(
      `## 四、交付物清单与验收状态`,
      ``,
      `| 类别 | 交付物名称 | 版本 | 状态 | 交付日期 | 说明 |`,
      `| --- | --- | --- | --- | --- | --- |`,
    )
    for (const d of detail.deliverables) {
      lines.push(`| ${KIND_LABEL[d.kind] ?? d.kind} | ${d.title} | ${d.version || 'v1.0'} | ${DSTATUS_LABEL[d.status] ?? d.status} | ${d.deliveredAt || '—'} | ${(d.notes || (d.fileRef?.startsWith('local-dir://') ? `本地目录: ${d.fileRef.slice('local-dir://'.length)}` : d.fileRef) || '—').replace(/\|/g, ' ')} |`)
    }
    lines.push(``)
  }

  return { code: detail.code, markdown: lines.join('\n') }
}

/** 解析单个项目的完整知识库上下文（供 KbAgent 锁定 projectId 问答使用） */
export async function resolveProjectKbContext(projectId: string) {
  const detail = await getProjectDetail(projectId)
  if (!detail) return null

  const linkedJobs = (await Promise.all(
    detail.jobIds.slice(0, 6).map(jid => resolveJobKbContext(jid).catch(() => null)),
  )).filter((x): x is JobKbContext => x !== null)

  const targetSet = new Set<string>(detail.targetIds)
  const pdbSet = new Set<string>()
  const pmidSet = new Set<string>()
  for (const j of linkedJobs) {
    if (j.targetId) targetSet.add(j.targetId)
    for (const p of j.pdbIds) pdbSet.add(p)
    for (const pm of j.pmids) pmidSet.add(pm)
  }

  return {
    project: detail,
    linkedJobs,
    targetIds: [...targetSet],
    pdbIds: [...pdbSet],
    pmids: [...pmidSet],
  }
}
