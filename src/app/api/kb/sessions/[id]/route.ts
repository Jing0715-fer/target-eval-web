/**
 * GET    /api/kb/sessions/[id] — 读取单条知识库历史对话的完整消息记录
 * DELETE /api/kb/sessions/[id] — 删除单条知识库历史对话及其全部消息
 */
import { NextResponse } from 'next/server'
import { getOwner } from '@/lib/eval/request-guard'
import {
  deleteKbChatSession,
  getKbChatSessionWithMessages,
  renameKbChatSession,
} from '@/lib/kb/chat-history'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params
    const data = await getKbChatSessionWithMessages(id, getOwner(req))
    if (!data) {
      return NextResponse.json({ ok: false, error: '对话记录不存在或无权访问' }, { status: 404 })
    }
    return NextResponse.json({ ok: true, ...data })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '读取对话详情失败' },
      { status: 500 },
    )
  }
}

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params
    const body = (await req.json().catch(() => ({}))) as { title?: string }
    const title = typeof body.title === 'string' ? body.title.trim() : ''
    if (!title) {
      return NextResponse.json({ ok: false, error: '会话标题不能为空' }, { status: 400 })
    }
    const session = await renameKbChatSession(id, title, getOwner(req))
    if (!session) {
      return NextResponse.json({ ok: false, error: '对话记录不存在或无权修改' }, { status: 404 })
    }
    return NextResponse.json({ ok: true, session })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '重命名对话失败' },
      { status: 500 },
    )
  }
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params
    const ok = await deleteKbChatSession(id, getOwner(req))
    if (!ok) {
      return NextResponse.json({ ok: false, error: '对话记录不存在或无权删除' }, { status: 404 })
    }
    return NextResponse.json({ ok: true })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '删除对话记录失败' },
      { status: 500 },
    )
  }
}
