/**
 * GET  /api/genius/sync?type=experiment_projects|services|leads&q=...&status=...&projectType=...&page=1
 *      浏览可拉取的 Genius 研发项目 / 实验服务单 / CRM 线索（全量服务端检索 + 分页 + 本地已同步标记）
 * POST /api/genius/sync
 *      - action=import_experiment_project：一键导入/增量同步单个 Genius 研发项目（含靶点构建体 + 关联实验）
 *      - action=batch_sync_experiment_projects：一键批量同步进行中的 Genius 研发项目（幂等去重）
 *      - action=import_service：一键导入/增量同步单个 Genius 实验服务单（幂等去重）
 *      - action=import_lead：从 CRM 线索创建评估项目
 */
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { readGeniusCreds } from '@/lib/genius/creds'
import {
  searchGeniusExperimentProjects,
  searchGeniusLeadsPaged,
  searchGeniusServicesPaged,
  type GeniusLeadSummary,
  type GeniusServiceSummary,
} from '@/lib/genius/client'
import {
  importOrSyncGeniusExperimentProject,
  syncBoundGeniusService,
} from '@/lib/genius/matcher'
import { createProject } from '@/lib/projects/service'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function GET(req: Request) {
  try {
    const creds = await readGeniusCreds()
    if (!creds) {
      return NextResponse.json({ ok: false, needConfig: true, error: '尚未配置 Genius LIMS 连接凭据' }, { status: 400 })
    }
    const { searchParams } = new URL(req.url)
    const rawType = searchParams.get('type') || 'experiment_projects'
    const type = rawType === 'leads' ? 'leads' : rawType === 'services' ? 'services' : 'experiment_projects'
    const q = searchParams.get('q')?.trim() || ''
    const status = searchParams.get('status')?.trim() || ''
    const projectType = searchParams.get('projectType')?.trim() || ''
    const page = Math.max(1, Number(searchParams.get('page') || 1) || 1)
    const size = Math.min(100, Math.max(10, Number(searchParams.get('size') || 50) || 50))

    // 查询本地已绑定的 geniusServiceId，前端可直接标出「已同步」状态
    const boundRows = await db.project.findMany({
      where: { geniusServiceId: { not: null } },
      select: { id: true, geniusServiceId: true, geniusCode: true },
    })
    const boundMap: Record<string, string> = {}
    for (const r of boundRows) {
      if (r.geniusServiceId) boundMap[r.geniusServiceId] = r.id
    }

    if (type === 'experiment_projects') {
      const res = await searchGeniusExperimentProjects(creds, { q, projectType, status, page, size })
      return NextResponse.json({ ok: true, type, ...res, boundMap })
    }
    if (type === 'leads') {
      const res = await searchGeniusLeadsPaged(creds, { q, page, size })
      return NextResponse.json({ ok: true, type, ...res, boundMap })
    }
    const res = await searchGeniusServicesPaged(creds, { q, status, page, size, maxPages: 1 })
    return NextResponse.json({ ok: true, type: 'services', ...res, boundMap })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '拉取 Genius 数据失败' },
      { status: 500 },
    )
  }
}

export async function POST(req: Request) {
  try {
    const creds = await readGeniusCreds()
    if (!creds) {
      return NextResponse.json({ ok: false, needConfig: true, error: '尚未配置 Genius LIMS 连接凭据' }, { status: 400 })
    }

    const body = await req.json() as {
      action?: 'import_experiment_project' | 'batch_sync_experiment_projects' | 'import_service' | 'import_lead'
      experimentProjectId?: string
      experimentProjectIds?: string[]
      limit?: number
      service?: Partial<GeniusServiceSummary> & { serviceId: string }
      lead?: GeniusLeadSummary
      targetProjectId?: string
    }

    // 1) 一键导入/增量同步单个 Genius 研发项目
    if (body.action === 'import_experiment_project' && body.experimentProjectId?.trim()) {
      const res = await importOrSyncGeniusExperimentProject(
        creds,
        body.experimentProjectId.trim(),
        body.targetProjectId?.trim() || undefined,
      )
      return NextResponse.json({ ok: true, ...res })
    }

    // 2) 一键批量自动同步进行中的 Genius 研发项目（幂等去重）
    if (body.action === 'batch_sync_experiment_projects') {
      let ids = Array.isArray(body.experimentProjectIds)
        ? body.experimentProjectIds.map(s => s.trim()).filter(Boolean)
        : []
      if (ids.length === 0) {
        const limit = Math.min(20, Math.max(1, Number(body.limit ?? 12) || 12))
        const listed = await searchGeniusExperimentProjects(creds, { status: 'active', page: 1, size: limit })
        ids = listed.items.map(i => i.id)
      }
      let synced = 0
      let totalConstructs = 0
      let totalMilestones = 0
      let totalDeliverables = 0
      const errors: string[] = []
      let lastProject: unknown = null

      for (const epId of ids.slice(0, 20)) {
        try {
          const r = await importOrSyncGeniusExperimentProject(creds, epId)
          synced++
          totalConstructs += r.stats.constructsAdded
          totalMilestones += r.stats.milestonesAdded
          totalDeliverables += r.stats.deliverablesAdded
          lastProject = r.project
        } catch (e) {
          errors.push(`${epId.slice(0, 8)}: ${e instanceof Error ? e.message : '失败'}`)
        }
      }
      return NextResponse.json({
        ok: true,
        totalTargeted: ids.length,
        synced,
        totalConstructs,
        totalMilestones,
        totalDeliverables,
        errors,
        project: lastProject,
      })
    }

    // 3) 从 CRM 线索导入
    if (body.action === 'import_lead' && body.lead) {
      const lead = body.lead
      const projectName = [
        lead.organization || lead.contactName || 'Genius 客户',
        lead.services[0] || '结构解析评估项目',
      ].join(' - ')

      const summaryLines = [
        `来源：Genius LIMS CRM 线索 (#${lead.leadId.slice(0, 8)} · 状态：${lead.statusName})`,
        lead.services.length ? `意向服务：${lead.services.join('、')}` : '',
        lead.remark ? `备注：${lead.remark}` : '',
        lead.feasibilityExcerpt ? `\n【上游可行性评估摘录】\n${lead.feasibilityExcerpt}` : '',
      ].filter(Boolean).join('\n')

      const project = await createProject({
        name: projectName,
        clientOrg: lead.organization || undefined,
        clientContact: lead.contactName || undefined,
        owner: lead.owners[0] || undefined,
        stage: lead.isWon ? 'contracted' : 'evaluating',
        methodGoal: /冷冻|cryo|电镜|负染/i.test(lead.services.join(' ')) ? 'Cryo-EM' : 'Cryo-EM / X-ray',
        targetIds: lead.uniprots,
        summary: summaryLines,
      })

      return NextResponse.json({
        ok: true,
        project,
        stats: { milestonesAdded: 0, deliverablesAdded: 0, constructsAdded: 0 },
      })
    }

    // 4) 从实验服务单导入（幂等去重：已绑定的服务直接增量刷新）
    if (body.action === 'import_service' && body.service?.serviceId) {
      let projectId = body.targetProjectId?.trim() || ''
      if (!projectId) {
        const dup = await db.project.findFirst({
          where: { geniusServiceId: body.service.serviceId },
          select: { id: true },
        })
        if (dup) {
          projectId = dup.id
        } else {
          const s = body.service
          const baseName = s.experimentProjectName || s.name || `Genius 服务 ${s.code || s.serviceId.slice(0, 8)}`
          const created = await createProject({
            name: `${baseName}${s.code && !baseName.includes(s.code) ? ` (${s.code})` : ''}`,
            clientOrg: s.customer || undefined,
            clientContact: s.contactName || undefined,
            owner: s.owner || undefined,
            stage: s.suggestedStage || 'expression',
            methodGoal: /晶体|x-ray/i.test(baseName) ? 'X-ray' : 'Cryo-EM',
            geniusServiceId: s.serviceId,
            geniusOrderId: s.orderId || null,
            geniusCode: s.code || s.serviceId.slice(0, 8),
            summary: [
              `来源：Genius LIMS 实验服务 ${s.code || s.serviceId}`,
              s.contractNo ? `合同号：${s.contractNo}` : '',
              s.category ? `服务分类：${s.category}` : '',
            ].filter(Boolean).join(' · '),
          })
          if (!created) throw new Error('创建项目失败')
          projectId = created.id
        }
      }

      const res = await syncBoundGeniusService(projectId, creds, {
        serviceId: body.service.serviceId,
        orderId: body.service.orderId,
        code: body.service.code,
        name: body.service.name,
        customer: body.service.customer,
        contactName: body.service.contactName,
        owner: body.service.owner,
        status: body.service.status,
      })

      return NextResponse.json({ ok: true, ...res })
    }

    return NextResponse.json({ ok: false, error: '无效的同步操作参数' }, { status: 400 })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '同步 Genius 数据失败' },
      { status: 500 },
    )
  }
}
