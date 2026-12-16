/**
 * GET /api/genius/preview?kind=experiment_project|service&id=<id>&orderId=<oid>
 * 供同步弹窗在导入前展开预览完整靶点、样品表、实验节点状态与交付报告清单。
 */
import { NextResponse } from 'next/server'
import { fetchGeniusExperimentProjectBundle, fetchGeniusServiceBundle } from '@/lib/genius/client'
import { readGeniusCreds } from '@/lib/genius/creds'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  try {
    const creds = await readGeniusCreds()
    if (!creds) {
      return NextResponse.json({ ok: false, needConfig: true, error: '尚未配置 Genius 凭据' }, { status: 400 })
    }
    const { searchParams } = new URL(req.url)
    const kind = searchParams.get('kind') === 'service' ? 'service' : 'experiment_project'
    const id = searchParams.get('id')?.trim() || ''
    const orderId = searchParams.get('orderId')?.trim() || ''
    if (!id) {
      return NextResponse.json({ ok: false, error: '缺少 id 参数' }, { status: 400 })
    }

    if (kind === 'experiment_project') {
      const bundle = await fetchGeniusExperimentProjectBundle(creds, id, { maxServices: 4 })
      return NextResponse.json({
        ok: true,
        kind,
        preview: {
          code: bundle.code,
          name: bundle.name,
          notes: bundle.notes,
          targets: bundle.targets.map(t => ({
            name: t.name,
            uniprotId: t.uniprotId,
            proteinType: t.proteinType,
            expressionSystem: t.expressionSystem,
            expressionVector: t.expressionVector,
            seqLength: t.expressionSequence.length,
          })),
          services: bundle.serviceBundles.map(sb => ({
            serviceId: sb.serviceId,
            code: sb.code,
            name: sb.name,
            status: sb.status,
            samples: sb.samples.slice(0, 8),
            nodes: sb.nodes.map(n => ({
              name: n.name,
              status: n.status,
              deliverables: n.deliverables.map(d => `${d.name}(${d.status})`),
            })),
            reports: sb.reports.map(r => ({ id: r.id, title: r.title, version: r.version, status: r.status })),
          })),
        },
      })
    }

    const sb = await fetchGeniusServiceBundle(creds, id, orderId)
    return NextResponse.json({
      ok: true,
      kind,
      preview: {
        serviceId: sb.serviceId,
        orderId: sb.orderId,
        code: sb.code,
        name: sb.name,
        category: sb.category,
        status: sb.status,
        contractNo: sb.contractNo,
        contract: sb.contract,
        customer: sb.customer,
        contactName: sb.contactName,
        owner: sb.owner,
        workflowStageLabel: sb.workflowStageLabel,
        progressPct: sb.progressPct,
        samples: sb.samples.slice(0, 15),
        nodes: sb.nodes.map(n => ({
          id: n.id,
          name: n.name,
          status: n.status,
          cycleDescription: n.cycleDescription,
          plannedStartDate: n.plannedStartDate,
          plannedDueDate: n.plannedDueDate,
          actualDeliveredDate: n.actualDeliveredDate,
          deliverables: n.deliverables.map(d => ({
            id: d.id,
            name: d.name,
            status: d.status,
            attachments: d.attachments,
          })),
        })),
        molecularSieveRecords: sb.molecularSieveRecords.slice(0, 5),
        cryoReports: sb.cryoReports.slice(0, 5),
        reports: sb.reports.map(r => ({ id: r.id, title: r.title, version: r.version, status: r.status, deliveredAt: r.deliveredAt })),
        feeds: sb.feeds.slice(0, 8),
      },
    })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '拉取预览详情失败' },
      { status: 500 },
    )
  }
}
