/**
 * GET  /api/kb/sessions — 列出当前用户的知识库历史对话会话（支持按 scopeKind/scopeId 筛选）
 * POST /api/kb/sessions — 新建一条知识库对话会话
 */
import { NextResponse } from 'next/server'
import { getOwner } from '@/lib/eval/request-guard'
import {
  createKbChatSession,
  listKbChatSessions,
  type KbChatScopeKind,
} from '@/lib/kb/chat-history'
import type { KbSourceScope } from '@/lib/kb/agent'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function parseScopeKind(raw?: string | null): KbChatScopeKind | undefined {
  if (raw === 'global' || raw === 'target' || raw === 'job' || raw === 'batch' || raw === 'project') {
    return raw
  }
  return undefined
}

export async function GET(req: Request) {
  try {
    const owner = getOwner(req)
    const { searchParams } = new URL(req.url)
    const scopeKind = parseScopeKind(searchParams.get('scopeKind'))
    const scopeId = searchParams.get('scopeId')?.trim() || undefined
    const query = searchParams.get('q')?.trim() || undefined
    const limit = Number(searchParams.get('limit') || '30')
    const sessions = await listKbChatSessions(owner, {
      scopeKind,
      scopeId,
      query,
      limit: Number.isFinite(limit) ? limit : 30,
    })
    return NextResponse.json({ ok: true, sessions })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '读取知识库对话历史失败' },
      { status: 500 },
    )
  }
}

export async function POST(req: Request) {
  try {
    const owner = getOwner(req)
    const body = (await req.json().catch(() => ({}))) as {
      title?: string
      scopeKind?: string
      scopeId?: string | null
      scopeLabel?: string | null
      sourceScope?: string
    }
    const sourceScope: KbSourceScope =
      body.sourceScope === 'public_db' || body.sourceScope === 'internal_exp' || body.sourceScope === 'genius_report'
        ? body.sourceScope
        : 'all'
    const session = await createKbChatSession({
      owner,
      title: body.title,
      scopeKind: parseScopeKind(body.scopeKind) ?? 'global',
      scopeId: body.scopeId ?? null,
      scopeLabel: body.scopeLabel ?? null,
      sourceScope,
    })
    return NextResponse.json({ ok: true, session })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '新建知识库对话失败' },
      { status: 500 },
    )
  }
}
