/**
 * POST /api/projects/[id]/constructs
 * PATCH /api/projects/[id]/constructs
 * DELETE /api/projects/[id]/constructs?constructId=...
 */
import { NextResponse } from 'next/server'
import {
  addProjectConstruct,
  deleteProjectConstruct,
  getProjectDetail,
  updateProjectConstruct,
  type ConstructInput,
} from '@/lib/projects/service'

export const dynamic = 'force-dynamic'

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params
    const body = await req.json() as Partial<ConstructInput>
    if (!body.name?.trim()) {
      return NextResponse.json({ ok: false, error: '请填写构建体名称' }, { status: 400 })
    }
    await addProjectConstruct(id, {
      name: body.name,
      targetId: body.targetId,
      range: body.range,
      mutation: body.mutation,
      vector: body.vector,
      tag: body.tag,
      host: body.host,
      status: body.status,
      expressionLevel: body.expressionLevel,
      solubility: body.solubility,
      notes: body.notes,
    })
    const project = await getProjectDetail(id)
    return NextResponse.json({ ok: true, project })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '新增构建体失败' },
      { status: 500 },
    )
  }
}

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params
    const body = await req.json() as Partial<ConstructInput> & { constructId?: string }
    if (!body.constructId?.trim()) {
      return NextResponse.json({ ok: false, error: '缺少 constructId' }, { status: 400 })
    }
    await updateProjectConstruct(id, body.constructId.trim(), {
      name: body.name,
      targetId: body.targetId,
      range: body.range,
      mutation: body.mutation,
      vector: body.vector,
      tag: body.tag,
      host: body.host,
      status: body.status,
      expressionLevel: body.expressionLevel,
      solubility: body.solubility,
      notes: body.notes,
    })
    const project = await getProjectDetail(id)
    return NextResponse.json({ ok: true, project })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '更新构建体失败' },
      { status: 500 },
    )
  }
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params
    const { searchParams } = new URL(req.url)
    const constructId = searchParams.get('constructId')?.trim()
    if (!constructId) {
      return NextResponse.json({ ok: false, error: '缺少 constructId' }, { status: 400 })
    }
    await deleteProjectConstruct(id, constructId)
    const project = await getProjectDetail(id)
    return NextResponse.json({ ok: true, project })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '删除构建体失败' },
      { status: 500 },
    )
  }
}
