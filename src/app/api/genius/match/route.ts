/**
 * GET /api/genius/match?projectId=...
 * 基于项目客户单位、联系人、靶点词、负责人与编号，自动从 Genius LIMS 候选服务中打分推荐 Top 5。
 */
import { NextResponse } from 'next/server'
import { readGeniusCreds } from '@/lib/genius/creds'
import { searchGeniusServices } from '@/lib/genius/client'
import { matchGeniusServicesForProject } from '@/lib/genius/matcher'
import { getProjectDetail } from '@/lib/projects/service'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  try {
    const creds = await readGeniusCreds()
    if (!creds) {
      return NextResponse.json({ ok: false, needConfig: true, error: '尚未配置 Genius LIMS 连接凭据' }, { status: 400 })
    }
    const { searchParams } = new URL(req.url)
    const projectId = searchParams.get('projectId')?.trim()
    if (!projectId) {
      return NextResponse.json({ ok: false, error: '缺少 projectId' }, { status: 400 })
    }
    const project = await getProjectDetail(projectId)
    if (!project) {
      return NextResponse.json({ ok: false, error: '项目不存在' }, { status: 404 })
    }

    const services = await searchGeniusServices(creds, '')
    const candidates = matchGeniusServicesForProject(project, services)

    return NextResponse.json({
      ok: true,
      projectId,
      totalScanned: services.length,
      candidates,
    })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '自动匹配 Genius 项目失败' },
      { status: 500 },
    )
  }
}
