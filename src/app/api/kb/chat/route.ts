/**
 * POST /api/kb/chat
 * 知识库多轮问答接口（支持普通 JSON 与 SSE 流式进度推送两种模式）：
 * - 默认返回 JSON；当 body.stream === true 或 Accept 含 text/event-stream 时返回 SSE 流，
 *   实时推送 planning / retrieving / tool / synthesizing / done 事件。
 * - 自动复用前端通过 LlmConfigPanel 选择的 LLM 引擎覆盖（body.llm）。
 */
import { NextResponse } from 'next/server'
import { runWithLlmOverride, sanitizeLlmOverride } from '@/lib/eval/llm-provider'
import { askKnowledgeBase, type KbChatTurn, type KbSourceScope, type KbStreamEvent } from '@/lib/kb/agent'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function POST(req: Request) {
  try {
    const body = await req.json() as {
      question?: string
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
    const history: KbChatTurn[] = Array.isArray(body.history)
      ? body.history
          .filter(h => h && (h.role === 'user' || h.role === 'assistant') && typeof h.content === 'string')
          .slice(-6)
      : []
    const targetId = typeof body.targetId === 'string' && body.targetId.trim() ? body.targetId.trim() : undefined
    const jobId = typeof body.jobId === 'string' && body.jobId.trim() ? body.jobId.trim() : undefined
    const batchReportId = typeof body.batchReportId === 'string' && body.batchReportId.trim() ? body.batchReportId.trim() : undefined
    const projectId = typeof body.projectId === 'string' && body.projectId.trim() ? body.projectId.trim() : undefined
    const sourceScope: KbSourceScope = body.sourceScope === 'public_db' || body.sourceScope === 'internal_exp' || body.sourceScope === 'genius_report' ? body.sourceScope : 'all'
    const enableExternalTools = body.enableExternalTools !== false
    const llmOverride = sanitizeLlmOverride(body.llm)
    const wantStream = Boolean(body.stream) || (req.headers.get('accept') ?? '').includes('text/event-stream')

    if (!wantStream) {
      const result = await runWithLlmOverride(llmOverride, () =>
        askKnowledgeBase({
          question,
          history,
          targetId,
          jobId,
          batchReportId,
          projectId,
          sourceScope,
          enableExternalTools,
          signal: req.signal,
        }),
      )
      return NextResponse.json({ ok: true, ...result })
    }

    const encoder = new TextEncoder()
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const send = (ev: KbStreamEvent) => {
          try {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(ev)}\n\n`))
          } catch { /* stream closed */ }
        }
        const ping = setInterval(() => {
          try {
            controller.enqueue(encoder.encode(': ping\n\n'))
          } catch { /* ignore */ }
        }, 12_000)

        void runWithLlmOverride(llmOverride, () =>
          askKnowledgeBase({
            question,
            history,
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
          .catch((e: unknown) => {
            send({
              type: 'error',
              message: e instanceof Error ? e.message : '知识库问答失败',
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
