/**
 * POST /api/kb/chat
 * 知识库多轮问答接口（支持持久化会话 + 服务端自动接续多轮上下文 + JSON/SSE 双模式）：
 * - 传入 sessionId 时自动从 SQLite 读取该会话最近 10 条历史作为上下文，刷新或重开历史对话均可连续追问；
 * - 未传 sessionId 时自动创建新会话，并将本轮用户提问与助手回答（含引用/工具轨迹）持久化保存。
 */
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { runWithLlmOverride, sanitizeLlmOverride } from '@/lib/eval/llm-provider'
import { getOwner, type RequestOwner } from '@/lib/eval/request-guard'
import { askKnowledgeBase, type KbChatTurn, type KbSourceScope, type KbStreamEvent } from '@/lib/kb/agent'
import {
  appendKbChatMessage,
  createKbChatSession,
  getKbChatSessionWithMessages,
  getRecentSessionTurns,
  type KbChatScopeKind,
} from '@/lib/kb/chat-history'

function isRecordOwnedBy(ownerKey: string | null | undefined, owner: RequestOwner): boolean {
  if (!ownerKey) return true
  return ownerKey === owner.key || ownerKey === owner.ipKey
}

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function POST(req: Request) {
  try {
    const owner = getOwner(req)
    const body = await req.json() as {
      question?: string
      sessionId?: string
      scopeLabel?: string
      history?: KbChatTurn[]
      targetId?: string
      jobId?: string
      batchReportId?: string
      projectId?: string
      sourceScope?: KbSourceScope
      enableExternalTools?: boolean
      stream?: boolean
      llm?: unknown
    }
    const question = typeof body.question === 'string' ? body.question.trim() : ''
    if (!question) {
      return NextResponse.json({ ok: false, error: '请输入要查询的问题' }, { status: 400 })
    }

    const targetId = typeof body.targetId === 'string' && body.targetId.trim() ? body.targetId.trim() : undefined
    const jobId = typeof body.jobId === 'string' && body.jobId.trim() ? body.jobId.trim() : undefined
    const batchReportId = typeof body.batchReportId === 'string' && body.batchReportId.trim() ? body.batchReportId.trim() : undefined
    const projectId = typeof body.projectId === 'string' && body.projectId.trim() ? body.projectId.trim() : undefined
    const sourceScope: KbSourceScope =
      body.sourceScope === 'public_db' || body.sourceScope === 'internal_exp' || body.sourceScope === 'genius_report'
        ? body.sourceScope
        : 'all'
    const enableExternalTools = body.enableExternalTools !== false
    const llmOverride = sanitizeLlmOverride(body.llm)
    const wantStream = Boolean(body.stream) || (req.headers.get('accept') ?? '').includes('text/event-stream')

    // 0) 范围对象属主防越权校验（与项目/评估接口保持一致）
    if (jobId) {
      const job = await db.evaluationJob.findUnique({ where: { id: jobId }, select: { id: true, ownerKey: true } })
      if (!job) return NextResponse.json({ ok: false, error: '指定的评估任务不存在' }, { status: 404 })
      if (!isRecordOwnedBy(job.ownerKey, owner)) {
        return NextResponse.json({ ok: false, error: '无权访问该评估任务（仅创建者可见）' }, { status: 403 })
      }
    }
    if (batchReportId) {
      const br = await db.batchReport.findUnique({ where: { id: batchReportId }, select: { id: true, ownerKey: true } })
      if (!br) return NextResponse.json({ ok: false, error: '指定的合并报告不存在' }, { status: 404 })
      if (!isRecordOwnedBy(br.ownerKey, owner)) {
        return NextResponse.json({ ok: false, error: '无权访问该合并报告（仅创建者可见）' }, { status: 403 })
      }
    }
    if (projectId) {
      const prj = await db.project.findUnique({ where: { id: projectId }, select: { id: true } })
      if (!prj) return NextResponse.json({ ok: false, error: '指定的项目不存在' }, { status: 404 })
    }

    // 1) 解析或自动创建持久化会话
    const scopeKind: KbChatScopeKind = projectId
      ? 'project'
      : batchReportId
        ? 'batch'
        : jobId
          ? 'job'
          : targetId
            ? 'target'
            : 'global'
    const scopeId = projectId || batchReportId || jobId || targetId || null
    const scopeLabel = typeof body.scopeLabel === 'string' && body.scopeLabel.trim()
      ? body.scopeLabel.trim()
      : scopeId

    let activeSessionId: string
    let activeSessionTitle: string
    let dbHistory: KbChatTurn[] = []

    const requestedSessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : ''
    if (requestedSessionId) {
      const existing = await getKbChatSessionWithMessages(requestedSessionId, owner)
      if (existing) {
        activeSessionId = existing.session.id
        activeSessionTitle = existing.session.title
        dbHistory = await getRecentSessionTurns(existing.session.id, 24)
      } else {
        const created = await createKbChatSession({
          owner,
          title: question,
          scopeKind,
          scopeId,
          scopeLabel,
          sourceScope,
        })
        activeSessionId = created.id
        activeSessionTitle = created.title
      }
    } else {
      const created = await createKbChatSession({
        owner,
        title: question,
        scopeKind,
        scopeId,
        scopeLabel,
        sourceScope,
      })
      activeSessionId = created.id
      activeSessionTitle = created.title
    }

    const clientHistory: KbChatTurn[] = Array.isArray(body.history)
      ? body.history
          .filter(h => h && (h.role === 'user' || h.role === 'assistant') && typeof h.content === 'string')
          .slice(-24)
      : []
    const effectiveHistory = dbHistory.length > 0 ? dbHistory : clientHistory

    // 2) 先将本轮用户问题落库
    await appendKbChatMessage(activeSessionId, {
      role: 'user',
      content: question,
    })

    if (!wantStream) {
      try {
        const result = await runWithLlmOverride(llmOverride, () =>
          askKnowledgeBase({
            question,
            history: effectiveHistory,
            targetId,
            jobId,
            batchReportId,
            projectId,
            sourceScope,
            enableExternalTools,
            signal: req.signal,
          }),
        )
        await appendKbChatMessage(activeSessionId, {
          role: 'assistant',
          content: result.answer,
          citations: result.citations,
          toolTrace: result.toolTrace,
          engine: result.engine,
          durationMs: result.durationMs,
        }).catch(() => undefined)
        return NextResponse.json({
          ok: true,
          sessionId: activeSessionId,
          sessionTitle: activeSessionTitle,
          ...result,
        })
      } catch (err) {
        const msg = err instanceof Error ? err.message : '知识库问答失败'
        await appendKbChatMessage(activeSessionId, {
          role: 'assistant',
          content: `查询失败：${msg}`,
          error: true,
        }).catch(() => undefined)
        return NextResponse.json({ ok: false, sessionId: activeSessionId, error: msg }, { status: 500 })
      }
    }

    const encoder = new TextEncoder()
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const sendRaw = (payload: Record<string, unknown>) => {
          try {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`))
          } catch { /* stream closed */ }
        }
        // 首帧即回传 sessionId，确保前端立刻绑定会话
        sendRaw({ type: 'session', sessionId: activeSessionId, title: activeSessionTitle })

        const send = (ev: KbStreamEvent) => {
          if (ev.type === 'done') {
            sendRaw({
              type: 'done',
              sessionId: activeSessionId,
              sessionTitle: activeSessionTitle,
              result: ev.result,
            })
          } else {
            sendRaw(ev as unknown as Record<string, unknown>)
          }
        }
        const ping = setInterval(() => {
          try {
            controller.enqueue(encoder.encode(': ping\n\n'))
          } catch { /* ignore */ }
        }, 12_000)

        void runWithLlmOverride(llmOverride, () =>
          askKnowledgeBase({
            question,
            history: effectiveHistory,
            targetId,
            jobId,
            batchReportId,
            projectId,
            sourceScope,
            enableExternalTools,
            signal: req.signal,
            onEvent: send,
          }),
        )
          .then(async result => {
            await appendKbChatMessage(activeSessionId, {
              role: 'assistant',
              content: result.answer,
              citations: result.citations,
              toolTrace: result.toolTrace,
              engine: result.engine,
              durationMs: result.durationMs,
            }).catch(() => undefined)
          })
          .catch(async (e: unknown) => {
            if (req.signal.aborted) return
            const msg = e instanceof Error ? e.message : '知识库问答失败'
            if (msg === 'aborted') return
            await appendKbChatMessage(activeSessionId, {
              role: 'assistant',
              content: `查询失败：${msg}`,
              error: true,
            }).catch(() => undefined)
            sendRaw({
              type: 'error',
              message: msg,
            })
          })
          .finally(() => {
            clearInterval(ping)
            try { controller.close() } catch { /* ignore */ }
          })
      },
    })

    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      },
    })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '知识库问答失败' },
      { status: 500 },
    )
  }
}
