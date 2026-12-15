/**
 * GET  /api/projects/[id]/report（一键生成结构化 Markdown 汇报，或 ?format=docx 导出客户版 Word 文档）
 * POST /api/projects/[id]/report（可选 LLM 润色：客户周报 weekly 或 内部瓶颈诊断 diagnosis）
 */
import { NextResponse } from 'next/server'
import { buildProjectMarkdownReport } from '@/lib/projects/service'
import { buildProjectDocxBuffer } from '@/lib/projects/docx-export'
import { runWithLlmOverride, sanitizeLlmOverride, unifiedLlmChat } from '@/lib/eval/llm-provider'
import { stripReasoning } from '@/lib/eval/llm'

export const dynamic = 'force-dynamic'
export const maxDuration = 90

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params
    const url = new URL(req.url)
    const format = url.searchParams.get('format')?.toLowerCase()

    if (format === 'docx') {
      const docx = await buildProjectDocxBuffer(id)
      if (!docx) {
        return NextResponse.json({ ok: false, error: '项目不存在' }, { status: 404 })
      }
      const filename = `${docx.code}-进展汇报.docx`
      return new NextResponse(new Uint8Array(docx.buffer), {
        status: 200,
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          'Content-Disposition': `attachment; filename="${encodeURIComponent(filename)}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
          'Cache-Control': 'no-store',
        },
      })
    }

    const rep = await buildProjectMarkdownReport(id)
    if (!rep) {
      return NextResponse.json({ ok: false, error: '项目不存在' }, { status: 404 })
    }
    return NextResponse.json({ ok: true, code: rep.code, markdown: rep.markdown })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '生成项目报告失败' },
      { status: 500 },
    )
  }
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params
    const body = await req.json().catch(() => ({})) as {
      mode?: 'weekly' | 'diagnosis'
      llm?: unknown
    }
    const rep = await buildProjectMarkdownReport(id)
    if (!rep) {
      return NextResponse.json({ ok: false, error: '项目不存在' }, { status: 404 })
    }

    const mode = body.mode === 'diagnosis' ? 'diagnosis' : 'weekly'
    const systemPrompt = mode === 'diagnosis'
      ? '你是结构生物学（Cryo-EM / X-ray）资深项目总监。请基于下方项目的真实构建体矩阵、实验进展与踩坑记录，输出一份精炼、可落地的《项目技术瓶颈诊断与下步实验建议》（简体中文 Markdown）：包括 1) 核心瓶颈定位，2) 构建体/宿主/去垢剂/制样调整建议，3) 下一步 1–2 周最高优先级验证实验清单。严禁编造原始记录中不存在的数据。'
      : '你是结构生物学 CRO 项目经理。请将下方项目原始记录润色为一份可直接发送给客户的《项目进展周报 / 阶段汇报》（简体中文 Markdown）：语气专业透明、结论先行，包含 1) 本期核心进展摘要，2) 构建体与实验关键参数表，3) 已完成与待验收交付物，4) 下阶段计划与需客户配合事项。严禁编造原始记录中不存在的数据。'

    const llmOverride = sanitizeLlmOverride(body.llm)
    const resp = await runWithLlmOverride(llmOverride, () =>
      unifiedLlmChat(
        {
          system: systemPrompt,
          user: `以下是项目 ${rep.code} 的最新原始结构化档案：\n\n${rep.markdown.slice(0, 14_000)}`,
          temperature: 0.25,
          maxTokens: 3000,
        },
        req.signal,
      ),
    )
    if (!resp.ok) {
      return NextResponse.json({ ok: false, error: resp.error || 'AI 润色失败' }, { status: 502 })
    }

    return NextResponse.json({
      ok: true,
      code: rep.code,
      mode,
      markdown: stripReasoning(resp.text),
    })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : 'AI 报告生成失败' },
      { status: 500 },
    )
  }
}
