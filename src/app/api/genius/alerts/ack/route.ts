/**
 * POST /api/genius/alerts/ack
 * 将指定项目的某条或全部 Genius LIMS 增量风险告警标记为已阅（持久化至 geniusMeta.riskAlerts）。
 */
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { ensureKbSchema } from '@/lib/kb/schema-init'
import type { ProjectGeniusMeta } from '@/lib/projects/service'
import {
  acknowledgeGeniusRiskAlerts,
  detectGeniusRiskAlerts,
  mergeGeniusRiskAlerts,
} from '@/lib/genius/risk-alerts'

export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  try {
    await ensureKbSchema()
    const body = (await req.json().catch(() => ({}))) as {
      projectId?: string
      alertKeys?: string[] | 'all'
      staleDaysThreshold?: number
    }
    const projectId = typeof body.projectId === 'string' ? body.projectId.trim() : ''
    if (!projectId) {
      return NextResponse.json({ ok: false, error: '缺少 projectId 参数' }, { status: 400 })
    }

    const project = await db.project.findUnique({
      where: { id: projectId },
      select: { id: true, code: true, name: true, stage: true, dueDate: true, geniusMetaJson: true },
    })
    if (!project) {
      return NextResponse.json({ ok: false, error: '项目不存在' }, { status: 404 })
    }

    let meta: ProjectGeniusMeta = {}
    if (project.geniusMetaJson) {
      try {
        meta = JSON.parse(project.geniusMetaJson) as ProjectGeniusMeta
      } catch {
        meta = {}
      }
    }

    // 先与当前实时检测结果合并，确保尚未跑过定时同步的项目也能立刻持久化已阅状态
    const detected = detectGeniusRiskAlerts(
      {
        id: project.id,
        code: project.code,
        name: project.name,
        stage: project.stage,
        dueDate: project.dueDate,
        geniusMeta: meta,
      },
      { staleDaysThreshold: body.staleDaysThreshold },
    )
    const { alerts: merged } = mergeGeniusRiskAlerts(meta.riskAlerts, detected)
    const keys: string[] | 'all' = body.alertKeys === 'all'
      ? 'all'
      : Array.isArray(body.alertKeys)
        ? body.alertKeys.map(k => String(k).trim()).filter(Boolean)
        : 'all'

    const updatedAlerts = acknowledgeGeniusRiskAlerts(merged, keys)
    const nextMeta: ProjectGeniusMeta = { ...meta, riskAlerts: updatedAlerts }

    await db.project.update({
      where: { id: project.id },
      data: { geniusMetaJson: JSON.stringify(nextMeta) },
    })

    const unacknowledgedCount = updatedAlerts.filter(a => !a.acknowledgedAt).length
    return NextResponse.json({
      ok: true,
      projectId: project.id,
      alerts: updatedAlerts,
      unacknowledgedCount,
    })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '标记风险告警已阅失败' },
      { status: 500 },
    )
  }
}
