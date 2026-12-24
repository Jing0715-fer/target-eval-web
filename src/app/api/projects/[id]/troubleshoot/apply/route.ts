/**
 * POST /api/projects/[id]/troubleshoot/apply
 * Phase 12B：一键救场落地闭环接口
 * - 写入「救场实验里程碑」
 * - 批量追加二轮救场构建体（自动按名称去重）
 * - 同步将关联的 Genius LIMS 增量风险告警标记为已阅
 * - 记录一条完整 ProjectActivity 审计日志并返回刷新后的 ProjectDetail
 */
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { ensureKbSchema } from '@/lib/kb/schema-init'
import {
  addProjectConstruct,
  addProjectMilestone,
  getProjectDetail,
  type ProjectGeniusMeta,
} from '@/lib/projects/service'
import {
  TROUBLESHOOT_SYMPTOMS,
  TroubleshootPlanSchema,
  type TroubleshootSymptom,
} from '@/lib/agent/troubleshoot-shared'
import {
  acknowledgeGeniusRiskAlerts,
  detectGeniusRiskAlerts,
  mergeGeniusRiskAlerts,
} from '@/lib/genius/risk-alerts'
import { buildRescueMilestonePayload } from '@/lib/projects/rescue-playbook'
import { recordAuditEvent } from '@/lib/projects/audit-log'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function parseSymptom(raw: unknown): TroubleshootSymptom {
  if (typeof raw === 'string' && (TROUBLESHOOT_SYMPTOMS as readonly string[]).includes(raw)) {
    return raw as TroubleshootSymptom
  }
  return 'general'
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await ensureKbSchema()
    const { id } = await ctx.params
    const detail = await getProjectDetail(id)
    if (!detail) {
      return NextResponse.json({ ok: false, error: '项目不存在' }, { status: 404 })
    }

    const body = (await req.json().catch(() => ({}))) as {
      symptom?: unknown
      plan?: unknown
      createMilestone?: unknown
      constructNames?: unknown
      ackAlerts?: unknown
      alertKeys?: unknown
    }

    const parsedPlan = TroubleshootPlanSchema.safeParse(body.plan)
    if (!parsedPlan.success) {
      return NextResponse.json(
        { ok: false, error: '救场方案数据不完整，无法落地' },
        { status: 400 },
      )
    }

    const symptom = parseSymptom(body.symptom)
    const plan = parsedPlan.data
    const createMilestone = body.createMilestone !== false
    const ackAlerts = body.ackAlerts === true

    const selectedNames = Array.isArray(body.constructNames)
      ? new Set(
          body.constructNames
            .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
            .map(x => x.trim().toLowerCase()),
        )
      : null

    const existingConstructNames = new Set(
      detail.constructs.map(c => c.name.trim().toLowerCase()),
    )

    let milestoneCreated = false
    if (createMilestone) {
      const milestonePayload = buildRescueMilestonePayload({
        symptom,
        plan,
        projectStage: detail.stage,
        owner: detail.owner,
      })
      await addProjectMilestone(id, milestonePayload)
      milestoneCreated = true
    }

    let constructsAdded = 0
    for (const c of plan.rescueConstructs) {
      const key = c.name.trim().toLowerCase()
      if (selectedNames && !selectedNames.has(key)) continue
      if (existingConstructNames.has(key)) continue

      await addProjectConstruct(id, {
        name: c.name,
        targetId: c.targetId || detail.targetIds[0],
        range: c.range,
        mutation: c.mutation,
        vector: c.vector,
        tag: c.tag,
        host: c.host,
        status: 'designing',
        notes: `[二轮救场] ${c.changeFromPrior}；依据：${c.rationale}`,
      })
      existingConstructNames.add(key)
      constructsAdded += 1
    }

    let alertsAcknowledged = 0
    if (ackAlerts) {
      const projRow = await db.project.findUnique({
        where: { id },
        select: { id: true, code: true, name: true, stage: true, dueDate: true, geniusMetaJson: true },
      })
      if (projRow) {
        let meta: ProjectGeniusMeta = {}
        if (projRow.geniusMetaJson) {
          try {
            meta = JSON.parse(projRow.geniusMetaJson) as ProjectGeniusMeta
          } catch {
            meta = {}
          }
        }
        const detected = detectGeniusRiskAlerts({
          id: projRow.id,
          code: projRow.code,
          name: projRow.name,
          stage: projRow.stage,
          dueDate: projRow.dueDate,
          geniusMeta: meta,
        })
        const { alerts: merged } = mergeGeniusRiskAlerts(meta.riskAlerts, detected)
        const unackedBefore = merged.filter(a => !a.acknowledgedAt).length

        const keys: string[] | 'all' =
          body.alertKeys === 'all'
            ? 'all'
            : Array.isArray(body.alertKeys) && body.alertKeys.length > 0
              ? body.alertKeys.map(k => String(k).trim()).filter(Boolean)
              : 'all'

        const updatedAlerts = acknowledgeGeniusRiskAlerts(merged, keys)
        const unackedAfter = updatedAlerts.filter(a => !a.acknowledgedAt).length
        alertsAcknowledged = Math.max(0, unackedBefore - unackedAfter)

        await db.project.update({
          where: { id },
          data: {
            geniusMetaJson: JSON.stringify({ ...meta, riskAlerts: updatedAlerts }),
          },
        })
      }
    }

    const summaryParts: string[] = []
    if (milestoneCreated) summaryParts.push('新增 1 条救场实验里程碑')
    if (constructsAdded > 0) summaryParts.push(`追加 ${constructsAdded} 个二轮救场构建体`)
    if (alertsAcknowledged > 0) summaryParts.push(`消警 ${alertsAcknowledged} 条 LIMS 风险告警`)

    if (summaryParts.length > 0) {
      await db.projectActivity.create({
        data: {
          projectId: id,
          action: 'milestone_added',
          detail: `一键落地救场诊断方案：${summaryParts.join('、')}`,
          actor: detail.owner || '救场诊断闭环',
        },
      }).catch(() => undefined)
      await recordAuditEvent({
        action: 'rescue_playbook.apply',
        resourceType: 'project',
        resourceId: id,
        actor: detail.owner || '救场诊断闭环',
        actorType: 'ui',
        summary: `项目 ${detail.geniusCode || detail.code} 一键落地救场方案：${summaryParts.join('、')}`,
        diff: {
          projectCode: detail.geniusCode || detail.code,
          symptom,
          milestoneCreated,
          constructsAdded,
          alertsAcknowledged,
        },
      })
    }

    const updatedProject = await getProjectDetail(id)
    return NextResponse.json({
      ok: true,
      applied: {
        milestoneCreated,
        constructsAdded,
        alertsAcknowledged,
      },
      project: updatedProject,
    })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '一键落地救场方案失败' },
      { status: 500 },
    )
  }
}
