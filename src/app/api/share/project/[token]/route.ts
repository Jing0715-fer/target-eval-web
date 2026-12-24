/**
 * 公开只读客户进展分享 API（Phase 7）：
 * GET  /api/share/project/[token]（校验链接有效性与访问码状态；若无访问码直接返回脱敏进展）
 * POST /api/share/project/[token]（提交 { passcode } 验证并返回脱敏客户视图数据）
 *
 * 脱敏策略：自动剔除内部踩坑记录（lessonsLearned）、操作日志（activities）、本地目录路径（local-dir://）
 * 与 Genius 内部服务 ID，仅展示客户可见的项目概览、构建体进展、里程碑参数与交付物验收清单。
 */
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { ensureKbSchema } from '@/lib/kb/schema-init'
import { evaluateSharedProjectAccess } from '@/lib/projects/project-share-security'

export const dynamic = 'force-dynamic'

async function resolveSharedProject(token: string, providedPasscode?: string) {
  await ensureKbSchema()
  const row = await db.project.findFirst({
    where: { shareToken: token },
    include: {
      constructs: { orderBy: { createdAt: 'desc' } },
      milestones: { orderBy: [{ recordedAt: 'desc' }, { createdAt: 'desc' }] },
      deliverables: { orderBy: { createdAt: 'desc' } },
    },
  })
  return evaluateSharedProjectAccess(row, providedPasscode)
}

export async function GET(req: Request, ctx: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await ctx.params
    const url = new URL(req.url)
    const passcode = url.searchParams.get('passcode') ?? undefined
    const res = await resolveSharedProject(token, passcode)
    return NextResponse.json(res.body, { status: res.status })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '加载客户分享页失败' },
      { status: 500 },
    )
  }
}

export async function POST(req: Request, ctx: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await ctx.params
    const body = await req.json().catch(() => ({})) as { passcode?: string }
    const res = await resolveSharedProject(token, body.passcode)
    return NextResponse.json(res.body, { status: res.status })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '验证访问码失败' },
      { status: 500 },
    )
  }
}
