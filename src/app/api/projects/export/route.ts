/**
 * GET /api/projects/export — 导出多 Sheet 项目运营汇总 Excel 台账 (.xlsx)
 * 包含：项目总表 / 靶点与构建体 / 实验动态与参数 / 交付物台账
 */
import * as XLSX from 'xlsx'
import { db } from '@/lib/db'
import { ensureKbSchema } from '@/lib/kb/schema-init'
import { readGeniusSchedule } from '@/lib/genius/scheduler'
import { CONSTRUCT_STATUS_MAP, STAGE_MAP } from '@/lib/projects/constants'
import { computeProjectRisks } from '@/lib/projects/risk'
import type { ProjectGeniusMeta } from '@/lib/projects/service'

export const dynamic = 'force-dynamic'

function safeJson<T>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback
  try { return JSON.parse(s) as T } catch { return fallback }
}

export async function GET() {
  try {
    await ensureKbSchema()
    const [schedule, projects] = await Promise.all([
      readGeniusSchedule(),
      db.project.findMany({
        orderBy: { updatedAt: 'desc' },
        include: {
          constructs: { orderBy: { createdAt: 'desc' } },
          milestones: { orderBy: { createdAt: 'desc' } },
          deliverables: { orderBy: { createdAt: 'desc' } },
        },
        take: 200,
      }),
    ])

    const summaryRows: Array<Record<string, string | number>> = []
    const constructRows: Array<Record<string, string | number>> = []
    const milestoneRows: Array<Record<string, string | number>> = []
    const deliverableRows: Array<Record<string, string | number>> = []

    for (const p of projects) {
      const targetIds = safeJson<string[]>(p.targetIdsJson, [])
      const jobIds = safeJson<string[]>(p.jobIdsJson, [])
      const geniusMeta = safeJson<ProjectGeniusMeta | null>(p.geniusMetaJson, null)
      const risks = computeProjectRisks(
        {
          stage: p.stage,
          dueDate: p.dueDate,
          updatedAt: p.updatedAt.toISOString(),
          targetIds,
          jobIds,
          hasBlockedMilestone: p.milestones.some(m => m.status === 'blocked'),
          latestMilestoneFailed: p.milestones[0]?.status === 'failed',
          latestMilestoneAt: p.milestones[0]?.recordedAt || p.milestones[0]?.createdAt?.toISOString() || null,
          geniusMeta,
          _count: { constructs: p.constructs.length, milestones: p.milestones.length },
        },
        schedule.staleDaysThreshold,
      )

      summaryRows.push({
        项目编号: p.code,
        项目名称: p.name,
        Genius编号: p.geniusCode || '',
        业务类型: geniusMeta?.businessType === 'self_developed' ? '内部自研' : geniusMeta?.businessType ? '商业合作' : '',
        当前阶段: STAGE_MAP[p.stage]?.label ?? p.stage,
        风险预警: risks.map(r => r.label).join('；') || '正常',
        客户单位: p.clientOrg || '',
        联系人: p.clientContact || '',
        负责人: p.owner || '',
        目标方法: p.methodGoal || '',
        靶点UniProt: targetIds.join(', '),
        构建体数: p.constructs.length,
        关联服务数: geniusMeta?.services?.length ?? (p.geniusServiceId ? 1 : 0),
        关联评估数: jobIds.length,
        实验动态数: p.milestones.length,
        交付物数: p.deliverables.length,
        开始日期: p.startDate || '',
        计划交付日: p.dueDate || '',
        实际交付日: p.deliveredAt || '',
        更新时间: p.updatedAt.toISOString().slice(0, 10),
      })

      for (const c of p.constructs) {
        constructRows.push({
          项目编号: p.code,
          项目名称: p.name,
          构建体名: c.name,
          UniProt: c.targetId || '',
          表达宿主: c.host || '',
          表达载体: c.vector || '',
          标签: c.tag || '',
          状态: CONSTRUCT_STATUS_MAP[c.status] ?? c.status,
          序列长度aa: c.sequence ? c.sequence.length : 0,
          表达量: c.expressionLevel || '',
          备注: c.notes || '',
        })
      }

      for (const m of p.milestones) {
        const params = safeJson<Record<string, string | undefined>>(m.paramsJson, {})
        milestoneRows.push({
          项目编号: p.code,
          阶段: STAGE_MAP[m.stage]?.label ?? m.stage,
          标题: m.title,
          状态: m.status,
          操作人: m.owner || '',
          宿主: params.host || '',
          缓冲液: params.buffer || '',
          去垢剂: params.detergent || '',
          载网: params.gridType || '',
          分辨率A: params.resolutionA || '',
          浓度产率: params.yieldMgPerL || '',
          记录日期: m.recordedAt || m.createdAt.toISOString().slice(0, 10),
          详情: (m.notes || '').slice(0, 300),
        })
      }

      for (const d of p.deliverables) {
        deliverableRows.push({
          项目编号: p.code,
          项目名称: p.name,
          交付物标题: d.title,
          类型: d.kind,
          版本: d.version || 'v1.0',
          状态: d.status,
          交付日期: d.deliveredAt || '',
          备注: d.notes || '',
        })
      }
    }

    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows.length ? summaryRows : [{ 提示: '暂无项目数据' }]), '项目总表')
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(constructRows.length ? constructRows : [{ 提示: '暂无构建体数据' }]), '靶点与构建体')
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(milestoneRows.length ? milestoneRows : [{ 提示: '暂无实验动态' }]), '实验动态与参数')
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(deliverableRows.length ? deliverableRows : [{ 提示: '暂无交付物' }]), '交付物台账')

    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '')
    return new Response(new Uint8Array(buf), {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="targeteval_projects_${stamp}.xlsx"`,
        'Cache-Control': 'no-store',
      },
    })
  } catch (e) {
    return new Response(JSON.stringify({ ok: false, error: e instanceof Error ? e.message : '导出失败' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    })
  }
}
