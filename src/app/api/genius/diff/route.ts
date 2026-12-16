/**
 * GET /api/genius/diff?projectId=<id>
 * 在执行 Genius 增量同步前进行只读差异预检，返回字段冲突、待回填字段与新增条目清单。
 */
import { NextResponse } from 'next/server'
import { readGeniusCreds } from '@/lib/genius/creds'
import { computeGeniusSyncDiff } from '@/lib/genius/sync-diff'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(req: Request) {
  try {
    const creds = await readGeniusCreds()
    if (!creds) {
      return NextResponse.json(
        { ok: false, needConfig: true, error: '请先配置 Genius LIMS 连接凭据' },
        { status: 400 },
      )
    }
    const { searchParams } = new URL(req.url)
    const projectId = searchParams.get('projectId')?.trim() || ''
    if (!projectId) {
      return NextResponse.json({ ok: false, error: '缺少 projectId 参数' }, { status: 400 })
    }
    const diff = await computeGeniusSyncDiff(projectId, creds)
    return NextResponse.json({ ok: true, diff })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '拉取 Genius 同步差异失败' },
      { status: 500 },
    )
  }
}
