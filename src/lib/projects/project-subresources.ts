/**
 * 项目子资源 CRUD 模块：构建体（ProjectConstruct）、实验节点（ProjectMilestone）、交付物（ProjectDeliverable）。
 * 每次变更自动同步知识库，并在阻滞/失败里程碑时触发项目复盘。
 */
import { db } from '@/lib/db'
import { ensureKbSchema } from '@/lib/kb/schema-init'
import { syncProjectToKb } from './project-kb-sync'
import {
  CONSTRUCT_STATUS_MAP,
  DELIVERABLE_KINDS,
  DELIVERABLE_STATUSES,
  MILESTONE_STATUSES,
  STAGE_MAP,
  type MilestoneParams,
} from './constants'

const KIND_LABEL: Record<string, string> = Object.fromEntries(DELIVERABLE_KINDS.map(k => [k.key, k.label]))
const DSTATUS_LABEL: Record<string, string> = Object.fromEntries(DELIVERABLE_STATUSES.map(s => [s.key, s.label]))
const MSTATUS_LABEL: Record<string, string> = Object.fromEntries(MILESTONE_STATUSES.map(s => [s.key, s.label]))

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

export interface SubresourceWriteOptions {
  /** 批量导入/Genius 同步场景跳过单条写库后的重复 syncProjectToKb，由外层统一同步一次 */
  skipKbSync?: boolean
}

export async function addProjectConstruct(
  projectId: string,
  input: ConstructInput,
  opts?: SubresourceWriteOptions,
) {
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
  if (!opts?.skipKbSync) {
    await syncProjectToKb(projectId)
  }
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
  opts?: SubresourceWriteOptions,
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
  if (!opts?.skipKbSync) {
    await syncProjectToKb(projectId)
  }
  if (m.status === 'blocked' || m.status === 'failed') {
    const { runProjectRetrospective } = await import('./retrospective')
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
    const { runProjectRetrospective } = await import('./retrospective')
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
  opts?: SubresourceWriteOptions,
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
  if (!opts?.skipKbSync) {
    await syncProjectToKb(projectId)
  }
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
