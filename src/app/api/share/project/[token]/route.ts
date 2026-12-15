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
import { safeJson } from '@/lib/kb/chunk-utils'
import { STAGE_MAP, type MilestoneParams } from '@/lib/projects/constants'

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
  if (!row) {
    return { status: 404 as const, body: { ok: false, error: '分享链接无效或已被撤销' } }
  }
  if (row.shareExpiresAt && row.shareExpiresAt.getTime() < Date.now()) {
    return { status: 410 as const, body: { ok: false, error: '该分享链接已过期，请联系项目经理重新获取' } }
  }
  if (row.sharePasscode) {
    const clean = (providedPasscode ?? '').trim()
    if (!clean) {
      return {
        status: 200 as const,
        body: {
          ok: true,
          requiresPasscode: true,
          meta: { code: row.code, name: row.name, clientOrg: row.clientOrg },
        },
      }
    }
    if (clean !== row.sharePasscode) {
      return { status: 401 as const, body: { ok: false, requiresPasscode: true, error: '访问码不正确，请重试' } }
    }
  }

  return {
    status: 200 as const,
    body: {
      ok: true,
      requiresPasscode: false,
      project: {
        code: row.code,
        name: row.name,
        stage: row.stage,
        stageLabel: STAGE_MAP[row.stage]?.label ?? row.stage,
        progress: STAGE_MAP[row.stage]?.progress ?? 0,
        clientOrg: row.clientOrg,
        methodGoal: row.methodGoal,
        targetIds: safeJson<string[]>(row.targetIdsJson, []),
        summary: row.summary,
        startDate: row.startDate,
        dueDate: row.dueDate,
        updatedAt: row.updatedAt.toISOString(),
        constructs: row.constructs.map(c => ({
          id: c.id,
          name: c.name,
          range: c.range,
          mutation: c.mutation,
          vector: c.vector,
          tag: c.tag,
          host: c.host,
          expressionLevel: c.expressionLevel,
          solubility: c.solubility,
          status: c.status,
        })),
        milestones: row.milestones.map(m => ({
          id: m.id,
          stage: m.stage,
          title: m.title,
          status: m.status,
          params: safeJson<MilestoneParams>(m.paramsJson, {}),
          notes: m.notes,
          recordedAt: m.recordedAt,
        })),
        deliverables: row.deliverables.map(d => ({
          id: d.id,
          kind: d.kind,
          title: d.title,
          version: d.version,
          status: d.status,
          deliveredAt: d.deliveredAt,
          notes: d.notes,
          hasFile: Boolean(d.fileRef && !d.fileRef.startsWith('local-dir://')),
          externalUrl: d.fileRef && /^https?:\/\//i.test(d.fileRef) ? d.fileRef : null,
        })),
      },
    },
  }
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
