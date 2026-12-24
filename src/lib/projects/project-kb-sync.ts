/**
 * 项目 → 知识库（KbChunk）双向同步模块。
 * 将项目总览、构建体矩阵、实验进展与交付清单同步入库，供 KbAgent 检索。
 */
import { db } from '@/lib/db'
import { ensureKbSchema } from '@/lib/kb/schema-init'
import { safeJson, upsertSingleKbChunk } from '@/lib/kb/chunk-utils'
import { readProjectLeadMeta } from './lead-meta'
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

/** 将项目的总览、构建体矩阵、实验进展（含踩坑复盘）与交付清单同步入库到 KbChunk */
export async function syncProjectToKb(projectId: string): Promise<{ chunksUpserted: number }> {
  await ensureKbSchema()
  const [project, leadMeta] = await Promise.all([
    db.project.findUnique({
      where: { id: projectId },
      include: {
        constructs: { orderBy: { createdAt: 'desc' } },
        milestones: { orderBy: { createdAt: 'desc' } },
        deliverables: { orderBy: { createdAt: 'desc' } },
      },
    }),
    readProjectLeadMeta(projectId),
  ])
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
