/**
 * POST /api/genius/lead-eval
 * 从 Genius CRM 客户轨迹（意向列表）一键拉取客户上传的 .docx 评估表：
 * 1. 通过 Genius /api/files/preview/{filePath} 下载 .docx 附件
 * 2. 调用 TargetEval 原生 parseDocx() 解析出靶点 UniProt、蛋白序列、配体与研究目标
 * 3. 自动创建（或复用）本地 Project，并将提取的靶点/序列写入 ProjectConstruct
 * 4. 自动为解析出的靶点（最多 5 条）创建并入队 TargetEval 评估作业，实时挂载到该项目
 */
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { parseDocx } from '@/lib/eval/docx'
import { createJobSnapshot, enqueueJob, getJobSnapshot, makeReporter, markStatus, setJobRunning } from '@/lib/eval/job-manager'
import { runPipeline } from '@/lib/eval/pipeline'
import { getOwner } from '@/lib/eval/request-guard'
import { MAX_PDB_UNLIMITED, type EvaluationOptions } from '@/lib/eval/types'
import { downloadGeniusFile, type GeniusLeadSummary } from '@/lib/genius/client'
import { readGeniusCreds } from '@/lib/genius/creds'
import {
  addProjectConstruct,
  createProject,
  getProjectDetail,
  linkJobToProject,
  syncProjectToKb,
} from '@/lib/projects/service'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 600

export async function POST(req: Request) {
  try {
    const creds = await readGeniusCreds()
    if (!creds) {
      return NextResponse.json({ ok: false, needConfig: true, error: '尚未配置 Genius LIMS 连接凭据' }, { status: 400 })
    }

    const body = await req.json() as {
      lead?: GeniusLeadSummary
      filePath?: string
      fileName?: string
      autoStart?: boolean
    }

    const lead = body.lead
    const filePath = body.filePath?.trim() || lead?.attachments.find(a => a.fileExtension === 'docx')?.filePath || ''
    const fileName = body.fileName?.trim() || lead?.attachments.find(a => a.filePath === filePath)?.fileName || 'genius-eval.docx'
    if (!filePath) {
      return NextResponse.json({ ok: false, error: '该意向线索未找到可解析的 .docx 评估表附件' }, { status: 400 })
    }

    // 1. 下载并解析评估表
    const buffer = await downloadGeniusFile(creds, filePath)
    const { uploadId, parsed } = await parseDocx(buffer)

    // 2. 提取待评估靶点队列（优先 UniProt，其次序列；合计最多 5 条防一次触发过多任务）
    const targetsToEval: Array<{ mode: 'uniprot' | 'sequence'; uniprot?: string; sequence?: string; label: string }> = []
    const seenUniprots = new Set<string>()
    for (const u of [...(parsed.uniprotIds || []), ...(lead?.uniprots || [])]) {
      const uid = u.trim().toUpperCase()
      if (!uid || seenUniprots.has(uid)) continue
      seenUniprots.add(uid)
      targetsToEval.push({ mode: 'uniprot', uniprot: uid, label: uid })
      if (targetsToEval.length >= 5) break
    }
    for (const seqObj of parsed.sequences || []) {
      if (targetsToEval.length >= 5) break
      if (seqObj.role === 'antibody') continue
      targetsToEval.push({
        mode: 'sequence',
        sequence: seqObj.seq,
        label: seqObj.header || `序列 ${targetsToEval.length + 1} (${seqObj.length} aa)`,
      })
    }

    // 3. 创建或复用本地项目（用 lead:<leadId> 幂等去重）
    const leadKey = lead?.leadId ? `lead:${lead.leadId}` : null
    let projectId = leadKey
      ? (await db.project.findFirst({ where: { geniusServiceId: leadKey }, select: { id: true } }))?.id || ''
      : ''

    const parsedGoal = (parsed.goalHints || []).join('；') || parsed.docTextSummary?.slice(0, 300) || ''
    const goalText = [
      parsedGoal,
      lead?.remark ? `CRM备注：${lead.remark}` : '',
    ].filter(Boolean).join('\n').slice(0, 1800)

    if (!projectId) {
      const projName = [
        lead?.organization || lead?.contactName || 'Genius 意向客户',
        parsed.uniprotIds[0] || lead?.services?.[0] || fileName.replace(/\.docx$/i, '').slice(0, 28),
      ].join(' - ')
      const created = await createProject({
        name: projName,
        clientOrg: lead?.organization || undefined,
        clientContact: lead?.contactName || undefined,
        owner: lead?.owners?.[0] || undefined,
        stage: lead?.isWon ? 'contracted' : 'evaluating',
        methodGoal: /晶体|x-ray/i.test(`${goalText} ${(lead?.services || []).join(' ')}`) ? 'X-ray' : 'Cryo-EM',
        targetIds: [...seenUniprots],
        geniusServiceId: leadKey,
        geniusCode: lead?.leadId ? `LEAD-${lead.leadId.slice(0, 6).toUpperCase()}` : null,
        summary: [
          `来源：Genius CRM 客户轨迹评估表（${fileName}）`,
          lead?.statusName ? `线索状态：${lead.statusName}` : '',
          goalText ? `评估目标：${goalText.slice(0, 500)}` : '',
        ].filter(Boolean).join('\n'),
      })
      if (!created) throw new Error('创建本地评估项目失败')
      projectId = created.id
    }

    // 4. 将评估表中提取的序列/靶点同步为构建体条目（幂等去重）
    const detail = await getProjectDetail(projectId)
    const existingConstructs = new Set((detail?.constructs ?? []).map(c => c.name.trim().toLowerCase()))
    for (const t of targetsToEval) {
      if (existingConstructs.has(t.label.toLowerCase())) continue
      await addProjectConstruct(projectId, {
        name: t.label,
        targetId: t.uniprot || undefined,
        sequence: t.sequence || undefined,
        status: 'designing',
        notes: `自动提取自 Genius 评估表《${fileName}》`,
      })
      existingConstructs.add(t.label.toLowerCase())
    }

    // 5. 自动入队发起 TargetEval 靶点评估并挂入该项目
    const owner = getOwner(req)
    const jobIds: string[] = []
    const options: EvaluationOptions = {
      skipBlast: false,
      forceBlast: false,
      maxPdb: MAX_PDB_UNLIMITED,
    }

    if (body.autoStart !== false) {
      for (const t of targetsToEval) {
        const job = await db.evaluationJob.create({
          data: {
            status: 'pending',
            mode: t.mode,
            title: t.mode === 'uniprot' ? `UniProt ${t.uniprot}` : t.label,
            uniprotId: t.uniprot || null,
            goal: goalText || `Genius 评估表《${fileName}》`,
            options: JSON.stringify(options),
            ownerKey: owner.key,
            ownerMask: owner.mask,
          },
        })
        await linkJobToProject(projectId, job.id)
        jobIds.push(job.id)

        createJobSnapshot(job.id)
        const { report, log } = makeReporter(job.id)
        enqueueJob(async () => {
          const snap = getJobSnapshot(job.id) ?? createJobSnapshot(job.id)
          if (snap.status === 'canceled') return
          setJobRunning(job.id)
          await db.evaluationJob.update({ where: { id: job.id }, data: { status: 'running', updatedAt: new Date() } }).catch(() => undefined)
          report('input', '开始评估…', 0)
          log(`Genius CRM 评估表触发：file=${fileName} mode=${t.mode}`)
          try {
            await runPipeline(
              {
                jobId: job.id,
                mode: t.mode,
                uniprot: t.uniprot,
                sequence: t.sequence,
                sequenceHeader: t.label,
                uploadId,
                goal: goalText || undefined,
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
      }
    }

    const updatedProject = await getProjectDetail(projectId)
    return NextResponse.json({
      ok: true,
      project: updatedProject,
      jobIds,
      parsed: {
        fileName,
        goal: parsedGoal,
        uniprots: [...seenUniprots],
        sequenceCount: parsed.sequences?.length ?? 0,
        geneCount: parsed.genes?.length ?? 0,
      },
    })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '拉取并解析 Genius 评估表失败' },
      { status: 500 },
    )
  }
}
