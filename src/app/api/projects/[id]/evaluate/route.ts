/**
 * POST /api/projects/[id]/evaluate
 * - action='auto_link'：按 UniProt / 构建体序列 SHA / 靶点词自动匹配挂载本地已完成评估任务
 * - 默认（触发新评估）：从项目靶点/构建体一键发起 TargetEval 评估（UniProt 或表达序列），
 *   创建 EvaluationJob 入队执行并立即挂载到该项目。
 */
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getOwner } from '@/lib/eval/request-guard'
import { createJobSnapshot, enqueueJob, getJobSnapshot, makeReporter, markStatus, setJobRunning } from '@/lib/eval/job-manager'
import { runPipeline } from '@/lib/eval/pipeline'
import { MAX_PDB_UNLIMITED, type EvaluationOptions, type InputMode } from '@/lib/eval/types'
import { autoLinkLocalEvalJobsForProject } from '@/lib/genius/matcher'
import { getProjectDetail, linkJobToProject, syncProjectToKb } from '@/lib/projects/service'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 600

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id: projectId } = await context.params
    const project = await getProjectDetail(projectId)
    if (!project) {
      return NextResponse.json({ ok: false, error: '项目不存在' }, { status: 404 })
    }

    const body = await req.json().catch(() => ({})) as {
      action?: 'auto_link' | 'start'
      constructId?: string
      uniprotId?: string
      sequence?: string
      label?: string
      goal?: string
    }

    if (body.action === 'auto_link') {
      const linked = await autoLinkLocalEvalJobsForProject(projectId)
      const updated = await getProjectDetail(projectId)
      return NextResponse.json({ ok: true, linked, project: updated })
    }

    let uniprot = body.uniprotId?.trim().toUpperCase() || ''
    let sequence = body.sequence?.replace(/\s+/g, '').toUpperCase() || ''
    let label = body.label?.trim() || ''

    if (body.constructId) {
      const c = project.constructs.find(x => x.id === body.constructId)
      if (c) {
        if (!uniprot && c.targetId) uniprot = c.targetId.trim().toUpperCase()
        if (!sequence && c.sequence) sequence = c.sequence.replace(/\s+/g, '').toUpperCase()
        if (!label) label = c.name
      }
    }
    if (!uniprot && !sequence && project.targetIds[0]) {
      uniprot = project.targetIds[0].trim().toUpperCase()
    }

    const mode: InputMode = uniprot && /^[A-Z0-9]{6,10}$/.test(uniprot) ? 'uniprot' : 'sequence'
    if (mode === 'uniprot' && !uniprot) {
      return NextResponse.json({ ok: false, error: '缺少有效的 UniProt ID 或表达序列，无法发起评估' }, { status: 400 })
    }
    if (mode === 'sequence' && sequence.length < 15) {
      return NextResponse.json({ ok: false, error: '该靶点无 UniProt ID 且序列长度不足 15 aa，无法发起评估' }, { status: 400 })
    }

    const owner = getOwner(req)
    const goal = (body.goal?.trim() || project.summary?.slice(0, 400) || `项目 ${project.code} (${project.name}) 靶点可行性评估`).slice(0, 2000)
    const options: EvaluationOptions = {
      skipBlast: false,
      forceBlast: false,
      maxPdb: MAX_PDB_UNLIMITED,
    }

    const job = await db.evaluationJob.create({
      data: {
        status: 'pending',
        mode,
        title: mode === 'uniprot' ? `UniProt ${uniprot}${label ? ` (${label})` : ''}` : (label || `序列评估 (${sequence.length} aa)`),
        uniprotId: mode === 'uniprot' ? uniprot : null,
        goal,
        options: JSON.stringify(options),
        ownerKey: owner.key,
        ownerMask: owner.mask,
      },
    })

    await linkJobToProject(projectId, job.id)

    createJobSnapshot(job.id)
    const { report, log } = makeReporter(job.id)

    enqueueJob(async () => {
      const snap = getJobSnapshot(job.id) ?? createJobSnapshot(job.id)
      if (snap.status === 'canceled') return
      setJobRunning(job.id)
      await db.evaluationJob.update({ where: { id: job.id }, data: { status: 'running', updatedAt: new Date() } }).catch(() => undefined)
      report('input', '开始评估…', 0)
      log(`项目 ${project.code} 触发评估：mode=${mode}${uniprot ? ` uniprot=${uniprot}` : ''}${sequence ? ` seqLen=${sequence.length}` : ''}`)
      try {
        await runPipeline(
          {
            jobId: job.id,
            mode,
            uniprot: mode === 'uniprot' ? uniprot : undefined,
            sequence: mode === 'sequence' ? sequence : undefined,
            sequenceHeader: label || undefined,
            goal,
            options,
          },
          { signal: snap.abort.signal, report, log },
        )
        markStatus(job.id, 'done')
        await db.evaluationJob.update({
          where: { id: job.id },
          data: { logs: JSON.stringify(snap.logs), updatedAt: new Date() },
        }).catch(() => undefined)
        await syncProjectToKb(projectId).catch(() => undefined)
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        const aborted = snap.abort.signal.aborted || /abort/i.test(msg)
        const status = aborted ? 'canceled' : 'error'
        markStatus(job.id, status)
        log(`作业${status === 'canceled' ? '已取消' : `失败：${msg}`}`, 'error')
        await db.evaluationJob.update({
          where: { id: job.id },
          data: {
            status,
            error: status === 'canceled' ? '用户取消' : msg.slice(0, 500),
            logs: JSON.stringify(snap.logs),
            updatedAt: new Date(),
          },
        }).catch(() => undefined)
      }
    })

    const updated = await getProjectDetail(projectId)
    return NextResponse.json({ ok: true, jobId: job.id, project: updated })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '发起项目靶点评估失败' },
      { status: 500 },
    )
  }
}
