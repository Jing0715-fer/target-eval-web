/**
 * GET /api/projects/workload（按负责人聚合在手项目负载、本周到期与逾期预警）
 */
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { ensureKbSchema } from '@/lib/kb/schema-init'
import { STAGE_MAP } from '@/lib/projects/constants'

export const dynamic = 'force-dynamic'

interface OwnerWorkloadItem {
  owner: string
  totalCount: number
  activeCount: number
  deliveredCount: number
  overdueCount: number
  highPriorityCount: number
  blockedMilestones: number
  unreadChanges: number
  projects: Array<{
    id: string
    code: string
    name: string
    stage: string
    stageLabel: string
    priority: string
    dueDate: string | null
    overdue: boolean
    dueWithin7Days: boolean
  }>
}

export async function GET() {
  try {
    await ensureKbSchema()
    const rows = await db.project.findMany({
      select: {
        id: true,
        code: true,
        name: true,
        owner: true,
        stage: true,
        priority: true,
        dueDate: true,
        deliveredAt: true,
        unreadChanges: true,
        milestones: { select: { status: true } },
      },
      orderBy: [{ updatedAt: 'desc' }],
    })

    const todayStr = new Date().toISOString().slice(0, 10)
    const in7DaysStr = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10)

    const byOwner = new Map<string, OwnerWorkloadItem>()
    const urgentProjects: Array<{
      id: string
      code: string
      name: string
      owner: string
      stage: string
      stageLabel: string
      dueDate: string
      overdue: boolean
    }> = []

    for (const r of rows) {
      const ownerName = r.owner?.trim() || '未指派'
      const isDone = r.stage === 'delivered' || r.stage === 'paused' || Boolean(r.deliveredAt)
      const overdue = Boolean(!isDone && r.dueDate && r.dueDate < todayStr)
      const dueWithin7Days = Boolean(!isDone && r.dueDate && r.dueDate >= todayStr && r.dueDate <= in7DaysStr)
      const blockedCount = r.milestones.filter(m => m.status === 'blocked' || m.status === 'failed').length

      let bucket = byOwner.get(ownerName)
      if (!bucket) {
        bucket = {
          owner: ownerName,
          totalCount: 0,
          activeCount: 0,
          deliveredCount: 0,
          overdueCount: 0,
          highPriorityCount: 0,
          blockedMilestones: 0,
          unreadChanges: 0,
          projects: [],
        }
        byOwner.set(ownerName, bucket)
      }

      bucket.totalCount++
      if (r.stage === 'delivered') bucket.deliveredCount++
      else if (r.stage !== 'paused') bucket.activeCount++
      if (overdue) bucket.overdueCount++
      if (!isDone && (r.priority === 'urgent' || r.priority === 'high')) bucket.highPriorityCount++
      bucket.blockedMilestones += blockedCount
      bucket.unreadChanges += r.unreadChanges ?? 0
      bucket.projects.push({
        id: r.id,
        code: r.code,
        name: r.name,
        stage: r.stage,
        stageLabel: STAGE_MAP[r.stage]?.label ?? r.stage,
        priority: r.priority,
        dueDate: r.dueDate,
        overdue,
        dueWithin7Days,
      })

      if ((overdue || dueWithin7Days) && r.dueDate) {
        urgentProjects.push({
          id: r.id,
          code: r.code,
          name: r.name,
          owner: ownerName,
          stage: r.stage,
          stageLabel: STAGE_MAP[r.stage]?.label ?? r.stage,
          dueDate: r.dueDate,
          overdue,
        })
      }
    }

    const owners = [...byOwner.values()].sort((a, b) => {
      if (b.overdueCount !== a.overdueCount) return b.overdueCount - a.overdueCount
      if (b.activeCount !== a.activeCount) return b.activeCount - a.activeCount
      return a.owner.localeCompare(b.owner)
    })

    urgentProjects.sort((a, b) => a.dueDate.localeCompare(b.dueDate))

    return NextResponse.json({
      ok: true,
      owners,
      urgentProjects,
      generatedAt: new Date().toISOString(),
    })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '统计工作负载失败' },
      { status: 500 },
    )
  }
}
