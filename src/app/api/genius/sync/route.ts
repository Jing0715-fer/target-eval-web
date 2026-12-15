/**
 * GET  /api/genius/sync?type=services|leads&q=...（浏览可拉取的 Genius 服务/项目或 CRM 线索）
 * POST /api/genius/sync（一键导入为新项目并持久绑定，或同步到指定已有项目）
 */
import { NextResponse } from 'next/server'
import { readGeniusCreds } from '@/lib/genius/creds'
import {
  searchGeniusLeads,
  searchGeniusServices,
  type GeniusLeadSummary,
  type GeniusServiceSummary,
} from '@/lib/genius/client'
import { syncBoundGeniusService } from '@/lib/genius/matcher'
import { createProject } from '@/lib/projects/service'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(req: Request) {
  try {
    const creds = await readGeniusCreds()
    if (!creds) {
      return NextResponse.json({ ok: false, needConfig: true, error: '尚未配置 Genius LIMS 连接凭据' }, { status: 400 })
    }
    const { searchParams } = new URL(req.url)
    const type = searchParams.get('type') === 'leads' ? 'leads' : 'services'
    const q = searchParams.get('q')?.trim() || ''

    if (type === 'leads') {
      const items = await searchGeniusLeads(creds, q)
      return NextResponse.json({ ok: true, type: 'leads', items })
    }
    const items = await searchGeniusServices(creds, q)
    return NextResponse.json({ ok: true, type: 'services', items })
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
      action?: 'import_service' | 'import_lead'
      service?: Partial<GeniusServiceSummary> & { serviceId: string }
      lead?: GeniusLeadSummary
      targetProjectId?: string
    }

    if (body.action === 'import_lead' && body.lead) {
      const lead = body.lead
      const projectName = [
        lead.organization || lead.contactName || 'Genius 客户',
        lead.services[0] || '结构解析评估项目',
      ].join(' - ')

      const summaryLines = [
        `来源：Genius LIMS CRM 线索 (#${lead.leadId.slice(0, 8)} · 状态：${lead.statusName})`,
        lead.services.length ? `意向服务：${lead.services.join('、')}` : '',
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
        stats: { milestonesAdded: 0, deliverablesAdded: 0 },
      })
    }

    if (body.action === 'import_service' && body.service?.serviceId) {
      let projectId = body.targetProjectId?.trim() || ''
      if (!projectId) {
        const s = body.service
        const name = s.name || `Genius 项目 ${s.code || s.serviceId.slice(0, 8)}`
        const created = await createProject({
          name: `${name}${s.code && !name.includes(s.code) ? ` (${s.code})` : ''}`,
          clientOrg: s.customer || undefined,
          owner: s.owner || undefined,
          stage: s.suggestedStage || 'expression',
          methodGoal: /晶体|x-ray/i.test(name) ? 'X-ray' : 'Cryo-EM',
          geniusServiceId: s.serviceId,
          geniusOrderId: s.orderId || null,
          geniusCode: s.code || s.serviceId.slice(0, 8),
          summary: `来源：Genius LIMS 服务 ${s.code || s.serviceId}`,
        })
        if (!created) throw new Error('创建项目失败')
        projectId = created.id
      }

      const res = await syncBoundGeniusService(projectId, creds, {
        serviceId: body.service.serviceId,
        orderId: body.service.orderId,
        code: body.service.code,
        name: body.service.name,
        customer: body.service.customer,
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
