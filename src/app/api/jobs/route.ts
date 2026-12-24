/**
 * GET /api/jobs — 最近评估作业列表（≤20 条，仅本人可见）
 * 公网加固：按创建者归属键（cookie/IP 哈希）过滤，他人记录不可见；
 * v1.14：批量评估产生的子作业不单独展示（合并报告已作为一条记录展示），
 *        通过反查当前用户所有 BatchReport.jobIds 排除；
 */
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { reapOrphanJobs } from '@/lib/eval/job-manager'
import { getOwner, ownerListFilter } from '@/lib/eval/request-guard'
import { ensurePinnedColumns } from '@/lib/eval/gatekeeper'
import { buildLinkedProjectsByJobId, type LinkedProjectBadge } from '@/lib/projects/linked-badges'
import type { JobSummary, JobStatus } from '@/lib/eval/types'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const globalForJobsReap = globalThis as unknown as { __lastOrphanReapAt?: number }

export async function GET(req: Request) {
  const owner = getOwner(req)
  await ensurePinnedColumns().catch(() => undefined)
  const now = Date.now()
  if (now - (globalForJobsReap.__lastOrphanReapAt ?? 0) > 60_000) {
    globalForJobsReap.__lastOrphanReapAt = now
    // 孤儿任务清扫异步后台执行，避免阻塞列表查询热路径
    void reapOrphanJobs().catch(() => undefined)
  }

  // 并行拉取合并报告 jobIds 与已关联项目映射，减少串行查询开销
  const [batchReports, projects] = await Promise.all([
    db.batchReport.findMany({
      where: ownerListFilter(owner),
      select: { jobIds: true },
    }),
    db.project.findMany({
      where: { jobIdsJson: { not: null } },
      select: { id: true, code: true, name: true, stage: true, jobIdsJson: true },
    }),
  ])
  const excludedJobIds = new Set<string>()
  for (const br of batchReports) {
    try {
      const ids = JSON.parse(br.jobIds) as string[]
      for (const jid of ids) excludedJobIds.add(jid)
    } catch { /* ignore */ }
  }

  const rows = await db.evaluationJob.findMany({
    where: {
      ...ownerListFilter(owner),
      ...(excludedJobIds.size > 0 ? { id: { notIn: [...excludedJobIds] } } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: 20,
    select: { id: true, status: true, title: true, uniprotId: true, summary: true, pinned: true, createdAt: true },
  })

  // P6-3：反查已关联这些评估任务的项目（双向联动徽标）
  const linkedByJobId: Map<string, LinkedProjectBadge[]> =
    rows.length > 0 ? buildLinkedProjectsByJobId(projects, rows.map(r => r.id)) : new Map()

  const list = rows.map(r => {
    let summary: JobSummary | null = null
    try { summary = r.summary ? (JSON.parse(r.summary) as JobSummary) : null } catch { /* ignore */ }
    // v2.31：聚合蛋白截短追加 nsp 标注（同名截短靶点列表可区分）
    const nspSuffix = summary?.uniprot?.nspLabel ? ` ${summary.uniprot.nspLabel}` : ''
    const linkedProjects = linkedByJobId.get(r.id) ?? []
    return {
      id: r.id,
      status: r.status as JobStatus,
      title: r.title ?? '未命名评估',
      uniprotId: r.uniprotId,
      proteinName: summary?.uniprot?.proteinName ? summary.uniprot.proteinName + nspSuffix : r.title ?? null,
      createdAt: r.createdAt.toISOString(),
      coverage: summary?.coverage ?? null,
      pdbCount: summary?.directPdbCount ?? null,
      overallScore: summary?.scores?.overall?.score ?? null,
      pinned: Boolean(r.pinned),
      linkedProjects,
    }
  })
  return NextResponse.json(list)
}
