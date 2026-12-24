/**
 * GET  /api/projects/[id]/report
 *   - 默认：完整内部结构化 Markdown 汇报
 *   - ?mode=client_weekly&rangeDays=7|14|30|0&sanitize=1|0：客户进展周报（融合构建体、里程碑与 Genius 实况）
 *   - ?format=html&mode=client_weekly&...：导出独立精排版 HTML 客户简报（可直接发客户或打印 PDF）
 *   - ?format=docx：导出客户版 Word 文档
 * POST /api/projects/[id]/report
 *   - action: 'publish_deliverable'：一键归档周报为项目交付物（同步展示在客户分享门户）
 *   - mode: 'weekly' | 'diagnosis'：AI 润色客户周报（失败自动回退规则版，不再 502 报错）或内部技术瓶颈诊断
 */
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { buildProjectMarkdownReport } from '@/lib/projects/service'
import { buildProjectDocxBuffer } from '@/lib/projects/docx-export'
import { buildClientWeeklyReport, renderClientWeeklyHtml } from '@/lib/projects/weekly-report'
import { runWithLlmOverride, sanitizeLlmOverride, unifiedLlmChat } from '@/lib/eval/llm-provider'
import { stripReasoning } from '@/lib/eval/llm'

export const dynamic = 'force-dynamic'
export const maxDuration = 90

function parseRangeDays(raw: string | number | null | undefined): number {
  const n = Number(raw)
  if (n === 0 || n === 7 || n === 14 || n === 30) return n
  return 7
}

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params
    const url = new URL(req.url)
    const format = url.searchParams.get('format')?.toLowerCase()
    const mode = url.searchParams.get('mode')?.toLowerCase()
    const rangeDays = parseRangeDays(url.searchParams.get('rangeDays'))
    const sanitize = url.searchParams.get('sanitize') !== '0'
    const preview = url.searchParams.get('preview') === '1' || url.searchParams.get('preview') === 'true'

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

    if (format === 'md' || format === 'markdown') {
      const today = new Date().toISOString().slice(0, 10)
      if (mode === 'client_weekly') {
        const weekly = await buildClientWeeklyReport(id, { rangeDays, sanitizeForClient: sanitize })
        if (!weekly) {
          return NextResponse.json({ ok: false, error: '项目不存在' }, { status: 404 })
        }
        const filename = `${weekly.code}-客户进展周报-${today}.md`
        return new NextResponse(weekly.markdown, {
          status: 200,
          headers: {
            'Content-Type': 'text/markdown; charset=utf-8',
            'Content-Disposition': `attachment; filename="${encodeURIComponent(filename)}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
            'Cache-Control': 'no-store',
          },
        })
      }
      const rep = await buildProjectMarkdownReport(id)
      if (!rep) {
        return NextResponse.json({ ok: false, error: '项目不存在' }, { status: 404 })
      }
      const filename = `${rep.code}-项目进展报告-${today}.md`
      return new NextResponse(rep.markdown, {
        status: 200,
        headers: {
          'Content-Type': 'text/markdown; charset=utf-8',
          'Content-Disposition': `attachment; filename="${encodeURIComponent(filename)}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
          'Cache-Control': 'no-store',
        },
      })
    }

    if (format === 'html') {
      const weekly = await buildClientWeeklyReport(id, { rangeDays, sanitizeForClient: sanitize })
      if (!weekly) {
        return NextResponse.json({ ok: false, error: '项目不存在' }, { status: 404 })
      }
      const html = renderClientWeeklyHtml({
        code: weekly.code,
        name: weekly.name,
        clientOrg: weekly.clientOrg,
        periodLabel: weekly.periodLabel,
        stageLabel: weekly.stageLabel,
        progress: weekly.progress,
        markdown: weekly.markdown,
        stats: weekly.stats,
        sanitized: sanitize,
      })
      const filename = `${weekly.code}-客户进展周报-${new Date().toISOString().slice(0, 10)}.html`
      return new NextResponse(html, {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Disposition': `${preview ? 'inline' : 'attachment'}; filename="${encodeURIComponent(filename)}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
          'Cache-Control': 'no-store',
        },
      })
    }

    if (mode === 'client_weekly') {
      const weekly = await buildClientWeeklyReport(id, { rangeDays, sanitizeForClient: sanitize })
      if (!weekly) {
        return NextResponse.json({ ok: false, error: '项目不存在' }, { status: 404 })
      }
      return NextResponse.json({
        ok: true,
        code: weekly.code,
        mode: 'client_weekly',
        periodLabel: weekly.periodLabel,
        stageLabel: weekly.stageLabel,
        progress: weekly.progress,
        stats: weekly.stats,
        markdown: weekly.markdown,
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
    const body = (await req.json().catch(() => ({}))) as {
      action?: 'publish_deliverable' | 'export_html'
      mode?: 'weekly' | 'diagnosis'
      rangeDays?: number
      sanitizeForClient?: boolean
      nextPlanNote?: string
      title?: string
      markdown?: string
      periodLabel?: string
      llm?: unknown
    }

    // 导出自定义润色后的 HTML 客户简报
    if (body.action === 'export_html') {
      const weekly = await buildClientWeeklyReport(id, {
        rangeDays: parseRangeDays(body.rangeDays),
        sanitizeForClient: body.sanitizeForClient !== false,
        nextPlanNote: body.nextPlanNote,
      })
      if (!weekly) {
        return NextResponse.json({ ok: false, error: '项目不存在' }, { status: 404 })
      }
      const html = renderClientWeeklyHtml({
        code: weekly.code,
        name: weekly.name,
        clientOrg: weekly.clientOrg,
        periodLabel: body.periodLabel || weekly.periodLabel,
        stageLabel: weekly.stageLabel,
        progress: weekly.progress,
        markdown: body.markdown?.trim() || weekly.markdown,
        stats: weekly.stats,
        sanitized: body.sanitizeForClient !== false,
      })
      return new NextResponse(html, {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      })
    }

    // 一键保存周报为项目交付物（同步展示在客户分享门户）
    if (body.action === 'publish_deliverable') {
      const project = await db.project.findUnique({ where: { id }, select: { id: true, code: true, name: true } })
      if (!project) {
        return NextResponse.json({ ok: false, error: '项目不存在' }, { status: 404 })
      }
      const today = new Date().toISOString().slice(0, 10)
      const title = (body.title?.trim() || `客户进展周报（${today}）`).slice(0, 120)
      const notes = (body.markdown?.trim() || '').slice(0, 4000)

      const deliverable = await db.projectDeliverable.create({
        data: {
          projectId: id,
          kind: 'other',
          title,
          version: body.periodLabel?.slice(0, 40) || today,
          status: 'ready',
          deliveredAt: today,
          notes,
        },
      })

      await db.projectActivity.create({
        data: {
          projectId: id,
          action: 'deliverable_created',
          detail: `生成并归档客户进展周报「${title}」（已同步至交付物清单）`,
          actor: '项目工作台',
        },
      }).catch(() => undefined)

      return NextResponse.json({ ok: true, deliverable })
    }

    const mode = body.mode === 'diagnosis' ? 'diagnosis' : 'weekly'
    const llmOverride = sanitizeLlmOverride(body.llm)

    if (mode === 'weekly') {
      const weekly = await buildClientWeeklyReport(id, {
        rangeDays: parseRangeDays(body.rangeDays),
        sanitizeForClient: body.sanitizeForClient !== false,
        nextPlanNote: body.nextPlanNote,
      })
      if (!weekly) {
        return NextResponse.json({ ok: false, error: '项目不存在' }, { status: 404 })
      }

      const systemPrompt = [
        '你是结构生物学 CRO（冷冻电镜 / 蛋白表达纯化）资深项目经理。',
        '请将下方已融合构建体矩阵、实验里程碑与 Genius LIMS 实况的草稿，润色为一份可直接发送给客户的《项目进展周报》（简体中文 Markdown）：',
        '1. 结论先行，在开篇增加「本期一句话总结」；',
        '2. 语气专业、透明、积极克制，绝不暴露内部抱怨、本机路径或未脱敏的内部踩坑措辞；',
        '3. 保留清晰的结构化表格（构建体矩阵、LIMS 节点、交付物清单）与下阶段工作计划；',
        '4. 严禁编造原始档案中不存在的实验数值、分辨率或产率。',
      ].join('\n')

      const resp = await runWithLlmOverride(llmOverride, () =>
        unifiedLlmChat(
          {
            system: systemPrompt,
            user: `以下是项目 ${weekly.code} 的最新客户周报素材：\n\n${weekly.markdown.slice(0, 14_000)}`,
            temperature: 0.25,
            maxTokens: 3200,
          },
          req.signal,
        ),
      )

      if (!resp.ok || !resp.text.trim()) {
        // LLM 不可用时优雅回退到高质量规则版客户周报
        return NextResponse.json({
          ok: true,
          code: weekly.code,
          mode: 'weekly',
          fallback: true,
          periodLabel: weekly.periodLabel,
          markdown: weekly.markdown,
          notice: '当前 AI 引擎暂不可用，已自动输出规则汇总版客户周报',
        })
      }

      return NextResponse.json({
        ok: true,
        code: weekly.code,
        mode: 'weekly',
        fallback: false,
        periodLabel: weekly.periodLabel,
        markdown: stripReasoning(resp.text),
      })
    }

    // 内部瓶颈诊断模式（保留原能力）
    const rep = await buildProjectMarkdownReport(id)
    if (!rep) {
      return NextResponse.json({ ok: false, error: '项目不存在' }, { status: 404 })
    }

    const diagPrompt =
      '你是结构生物学（Cryo-EM / X-ray）资深项目总监。请基于下方项目的真实构建体矩阵、实验进展与踩坑记录，输出一份精炼、可落地的《项目技术瓶颈诊断与下步实验建议》（简体中文 Markdown）：包括 1) 核心瓶颈定位，2) 构建体/宿主/去垢剂/制样调整建议，3) 下一步 1–2 周最高优先级验证实验清单。严禁编造原始记录中不存在的数据。'

    const resp = await runWithLlmOverride(llmOverride, () =>
      unifiedLlmChat(
        {
          system: diagPrompt,
          user: `以下是项目 ${rep.code} 的最新原始结构化档案：\n\n${rep.markdown.slice(0, 14_000)}`,
          temperature: 0.25,
          maxTokens: 3000,
        },
        req.signal,
      ),
    )
    if (!resp.ok) {
      return NextResponse.json({ ok: false, error: resp.error || 'AI 诊断失败' }, { status: 502 })
    }

    return NextResponse.json({
      ok: true,
      code: rep.code,
      mode: 'diagnosis',
      markdown: stripReasoning(resp.text),
    })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : 'AI 报告生成失败' },
      { status: 500 },
    )
  }
}
