/**
 * POST /api/jobs/[id]/steer — P3-4 运行中实时干预（Live Agent Steering）接口。
 *
 * 允许科学家在评估运行期间（pending / running）随时注入纠偏指令或补充假设，例如：
 * 「请按 HEK293F + LMNG 膜蛋白路线重点核查」「忽略低分辨率同源结构，关注 Fab 复合物可行性」。
 * - 若 Specialist Agent 正在执行，指令将立即送入 `AgentLoop.steer()` 并在下一轮生效；
 * - 若作业尚未进入 AI 复核阶段，指令将暂存于作业快照队列，待 Agent 启动后自动注入。
 */
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { db } from '@/lib/db'
import { pushJobSteering } from '@/lib/eval/job-manager'
import { getOwner, isOwnedBy, notFound } from '@/lib/eval/request-guard'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const SteerBodySchema = z.object({
  instruction: z
    .string()
    .trim()
    .min(2, '请输入至少 2 个字的干预指令')
    .max(500, '单条干预指令不超过 500 字'),
})

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const owner = getOwner(req)

    const job = await db.evaluationJob.findUnique({ where: { id } })
    if (!job || !isOwnedBy(job, owner)) return notFound()

    if (job.status !== 'pending' && job.status !== 'running') {
      return NextResponse.json(
        { ok: false, error: '仅排队或运行中的评估作业支持实时干预；已完成作业请使用「假设局部重评」' },
        { status: 400 },
      )
    }

    const rawBody = await req.json().catch(() => ({}))
    const parsed = SteerBodySchema.safeParse(rawBody)
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message ?? '干预指令格式无效' },
        { status: 400 },
      )
    }

    const result = pushJobSteering(id, parsed.data.instruction)
    if (!result.ok) {
      return NextResponse.json(
        { ok: false, error: result.reason ?? '当前作业快照不可用，可能已结束' },
        { status: 409 },
      )
    }

    return NextResponse.json({
      ok: true,
      deliveredImmediately: result.deliveredImmediately,
      queued: result.queued,
      instruction: parsed.data.instruction,
    })
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : '注入实时干预指令失败' },
      { status: 500 },
    )
  }
}
