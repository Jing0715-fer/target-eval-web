/**
 * GET /api/projects?q=...&stage=...&priority=...
 * POST /api/projects（支持手动新建，或传 fromJobId / fromBatchReportId 一键由评估转立项）
 */
import { NextResponse } from 'next/server'
import { getOwner } from '@/lib/eval/request-guard'
import { createProject, listProjects, type CreateProjectInput } from '@/lib/projects/service'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url)
    const items = await listProjects({
      q: searchParams.get('q') ?? undefined,
      stage: searchParams.get('stage') ?? undefined,
      priority: searchParams.get('priority') ?? undefined,
    })
    return NextResponse.json({ ok: true, items })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '读取项目列表失败' },
      { status: 500 },
    )
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json() as CreateProjectInput
    const project = await createProject(body, getOwner(req))
    return NextResponse.json({ ok: true, project })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '创建项目失败' },
      { status: 400 },
    )
  }
}
