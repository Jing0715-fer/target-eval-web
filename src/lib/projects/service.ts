/**
 * 全生命周期项目管理服务与知识库双向闭环（Phase 4C）。
 *
 * - 支持手动创建项目，或从任意 EvaluationJob / BatchReport 一键转立项（自动带入客户/靶点/评估结论）
 * - 管理项目阶段流转、结构化实验进展记录（含成功条件与踩坑复盘）、交付物清单与操作时间线
 * - 每次创建/更新项目、实验节点或交付物后自动调用 syncProjectToKb()：
 *   把项目总览、实验参数/避坑复盘、交付说明同步切片写入 KbChunk（并刷新 FTS5），
 *   让项目执行经验无缝沉淀到团队知识库中，可供后续靶点评估与项目专属问答直接检索引用。
 */
import { db } from '@/lib/db'
import { ensureKbSchema } from '@/lib/kb/schema-init'
import { safeJson, upsertSingleKbChunk } from '@/lib/kb/chunk-utils'
import { resolveJobKbContext, type JobKbContext } from '@/lib/kb/job-context'
import {
  DELIVERABLE_KINDS,
  DELIVERABLE_STATUSES,
  MILESTONE_STATUSES,
  STAGE_MAP,
  type MilestoneParams,
} from './constants'

const KIND_LABEL: Record<string, string> = Object.fromEntries(DELIVERABLE_KINDS.map(k => [k.key, k.label]))
const DSTATUS_LABEL: Record<string, string> = Object.fromEntries(DELIVERABLE_STATUSES.map(s => [s.key, s.label]))
const MSTATUS_LABEL: Record<string, string> = Object.fromEntries(MILESTONE_STATUSES.map(s => [s.key, s.label]))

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

/** 将项目的总览、实验进展（含踩坑复盘）与交付清单同步入库到 KbChunk */
export async function syncProjectToKb(projectId: string): Promise<{ chunksUpserted: number }> {
  await ensureKbSchema()
  const project = await db.project.findUnique({
    where: { id: projectId },
    include: {
      milestones: { orderBy: { createdAt: 'desc' } },
      deliverables: { orderBy: { createdAt: 'desc' } },
    },
  })
  if (!project) return { chunksUpserted: 0 }

  const targetIds = safeJson<string[]>(project.targetIdsJson, []).filter(Boolean)
  const jobIds = safeJson<string[]>(project.jobIdsJson, []).filter(Boolean)
  // 若关联的首个 targetId 存在于 KbTarget 表中则绑定外键，否则置 null 避免外键约束失败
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

  // 1) 项目总览 chunk
  const overviewLines = [
    `项目编号: ${project.code}`,
    `项目名称: ${project.name}`,
    `当前阶段: ${stageLabel}（优先级: ${project.priority}）`,
    project.clientOrg ? `客户/合作单位: ${project.clientOrg}${project.clientContact ? `（联系人: ${project.clientContact}）` : ''}` : '',
    project.owner ? `项目负责人: ${project.owner}` : '',
    project.methodGoal ? `目标技术路线: ${project.methodGoal}` : '',
    targetIds.length ? `关联靶点: ${targetIds.join(', ')}` : '',
    jobIds.length ? `关联评估作业: ${jobIds.join(', ')}` : '',
    project.startDate || project.dueDate ? `计划周期: ${project.startDate || '未定'} ~ ${project.dueDate || '未定'}` : '',
    project.deliveredAt ? `交付日期: ${project.deliveredAt}` : '',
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

  // 2) 实验进展与踩坑复盘 chunk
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

  // 3) 交付物清单 chunk
  if (project.deliverables.length > 0) {
    const dLines: string[] = [`项目 ${project.code}（${project.name}）交付物清单（共 ${project.deliverables.length} 项）：`]
    for (const d of project.deliverables) {
      const kLabel = KIND_LABEL[d.kind] ?? d.kind
      const sLabel = DSTATUS_LABEL[d.status] ?? d.status
      dLines.push(
        `- [${kLabel} · ${sLabel}] ${d.title}${d.version ? ` (${d.version})` : ''}${d.deliveredAt ? ` · 交付于 ${d.deliveredAt}` : ''}${d.fileRef ? ` · 路径/链接: ${d.fileRef}` : ''}${d.notes ? `\n  说明：${d.notes}` : ''}`,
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
      _count: { select: { milestones: true, deliverables: true, activities: true } },
    },
    take: 100,
  })

  return projects.map(p => ({
    ...p,
    targetIds: safeJson<string[]>(p.targetIdsJson, []),
    jobIds: safeJson<string[]>(p.jobIdsJson, []),
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  }))
}

export async function getProjectDetail(id: string) {
  await ensureKbSchema()
  const p = await db.project.findUnique({
    where: { id },
    include: {
      milestones: { orderBy: { createdAt: 'desc' } },
      deliverables: { orderBy: { createdAt: 'desc' } },
      activities: { orderBy: { createdAt: 'desc' }, take: 40 },
    },
  })
  if (!p) return null
  return {
    ...p,
    targetIds: safeJson<string[]>(p.targetIdsJson, []),
    jobIds: safeJson<string[]>(p.jobIdsJson, []),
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
  /** 一键从单靶点评估任务转立项 */
  fromJobId?: string
  /** 一键从合并评估报告转立项 */
  fromBatchReportId?: string
}

export async function createProject(input: CreateProjectInput) {
  await ensureKbSchema()

  let name = input.name?.trim() || ''
  const targetIds = new Set<string>((input.targetIds ?? []).map(x => x.trim().toUpperCase()).filter(Boolean))
  const jobIds = new Set<string>((input.jobIds ?? []).map(x => x.trim()).filter(Boolean))
  let batchReportId = input.batchReportId?.trim() || null
  let summary = input.summary?.trim() || ''
  let clientOrg = input.clientOrg?.trim() || null
  let clientContact = input.clientContact?.trim() || null
  let methodGoal = input.methodGoal?.trim() || null

  // 若从单评估任务一键转立项，自动提取标题、靶点、客户信息与评估摘要
  if (input.fromJobId?.trim()) {
    const job = await db.evaluationJob.findUnique({ where: { id: input.fromJobId.trim() } })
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
      // 尝试从常见命名格式 "单位-联系人-方法-..." 中提取客户单位和联系人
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

  // 若从合并评估报告一键转立项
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

  const code = await generateProjectCode()
  const today = new Date().toISOString().slice(0, 10)

  const project = await db.project.create({
    data: {
      code,
      name,
      clientOrg,
      clientContact,
      owner: input.owner?.trim() || null,
      stage: input.stage && STAGE_MAP[input.stage] ? input.stage : (input.fromJobId || input.fromBatchReportId ? 'contracted' : 'evaluating'),
      priority: input.priority || 'normal',
      methodGoal,
      targetIdsJson: JSON.stringify([...targetIds]),
      jobIdsJson: JSON.stringify([...jobIds]),
      batchReportId,
      summary: summary || null,
      startDate: input.startDate || today,
      dueDate: input.dueDate || null,
    },
  })

  // 自动创建初始活动日志与默认评估报告交付物（若由评估任务转化）
  await db.projectActivity.create({
    data: {
      projectId: project.id,
      action: 'created',
      detail: input.fromJobId
        ? `由评估任务 #${input.fromJobId.slice(0, 8)} 一键转立项创建（编号 ${code}）`
        : input.fromBatchReportId
          ? `由合并报告 #${input.fromBatchReportId.slice(0, 8)} 一键转立项创建（编号 ${code}）`
          : `新建项目 ${code} · ${name}`,
      actor: input.owner?.trim() || '系统',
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
        fileRef: input.fromJobId ? `job:${input.fromJobId}` : `batch:${input.fromBatchReportId}`,
        deliveredAt: today,
        notes: '立项前自动关联的评估报告交付物',
      },
    })
  }

  await syncProjectToKb(project.id)
  return getProjectDetail(project.id)
}

export async function updateProject(id: string, patch: Partial<CreateProjectInput> & { deliveredAt?: string | null }) {
  await ensureKbSchema()
  const prev = await db.project.findUnique({ where: { id } })
  if (!prev) return null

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
      ...(patch.jobIds !== undefined ? { jobIdsJson: JSON.stringify(patch.jobIds.map(x => x.trim()).filter(Boolean)) } : {}),
      ...(patch.summary !== undefined ? { summary: patch.summary?.trim() || null } : {}),
      ...(patch.startDate !== undefined ? { startDate: patch.startDate || null } : {}),
      ...(patch.dueDate !== undefined ? { dueDate: patch.dueDate || null } : {}),
      deliveredAt,
    },
  })

  if (nextStage !== prev.stage) {
    await db.projectActivity.create({
      data: {
        projectId: id,
        action: 'stage_changed',
        detail: `项目阶段变更：${STAGE_MAP[prev.stage]?.label ?? prev.stage} → ${STAGE_MAP[nextStage]?.label ?? nextStage}`,
        actor: patch.owner?.trim() || prev.owner || '成员',
      },
    })
  }

  await syncProjectToKb(id)
  return getProjectDetail(id)
}

export async function deleteProject(id: string): Promise<boolean> {
  await ensureKbSchema()
  const prev = await db.project.findUnique({ where: { id }, select: { id: true } })
  if (!prev) return false
  await db.project.delete({ where: { id } })
  // 同步清理该项目的知识库切块
  const chunkIds = [`project:${id}:overview`, `project:${id}:execution`, `project:${id}:delivery`]
  await db.kbChunk.deleteMany({ where: { id: { in: chunkIds } } }).catch(() => undefined)
  for (const cid of chunkIds) {
    await db.$executeRawUnsafe(`DELETE FROM "KbChunkFts" WHERE "chunkId" = ?`, cid).catch(() => undefined)
  }
  return true
}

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
  return m
}

export async function deleteProjectMilestone(projectId: string, milestoneId: string) {
  await ensureKbSchema()
  await db.projectMilestone.deleteMany({ where: { id: milestoneId, projectId } })
  await syncProjectToKb(projectId)
}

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

export async function updateProjectDeliverableStatus(projectId: string, deliverableId: string, status: string) {
  await ensureKbSchema()
  await db.projectDeliverable.updateMany({
    where: { id: deliverableId, projectId },
    data: {
      status,
      ...(status === 'delivered' || status === 'accepted' ? { deliveredAt: new Date().toISOString().slice(0, 10) } : {}),
    },
  })
  await syncProjectToKb(projectId)
}

export async function deleteProjectDeliverable(projectId: string, deliverableId: string) {
  await ensureKbSchema()
  await db.projectDeliverable.deleteMany({ where: { id: deliverableId, projectId } })
  await syncProjectToKb(projectId)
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
