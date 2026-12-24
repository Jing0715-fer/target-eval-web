/**
 * GET /api/projects/microscope-roi
 *
 * 汇总全中心在研活跃项目的电镜机时沉没成本、剩余交付胜率、ROI 评分与止损/放行决策建议。
 * 支持 ?format=csv 下载脱敏 UTF-8 BOM 报表，以及可选单价参数 ?kriosRate=1.2&screeningRate=0.35。
 * 严禁查询或返回 clientOrg / clientContact / sharePasscode。
 */
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { ensureKbSchema } from '@/lib/kb/schema-init'
import { safeJson } from '@/lib/kb/chunk-utils'
import {
  classifyProjectBusinessType,
  parseBusinessScope,
  type MilestoneParams,
} from '@/lib/projects/constants'
import {
  classifyProteinFamily,
  type ProteinFamilyKey,
} from '@/lib/projects/center-playbook-matrix'
import { getCenterRoiConfig } from '@/lib/projects/center-settings'
import {
  buildMicroscopeRoiReport,
  microscopeRoiToCsv,
  type MicroscopeRoiConfig,
  type MicroscopeRoiProjectInput,
  type RoiMilestoneInput,
  type RoiOutcomeInput,
} from '@/lib/projects/microscope-roi-advisor'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function parseResolutionNumber(raw: string | null | undefined): number | null {
  if (!raw) return null
  const m = String(raw).match(/(\d+(?:\.\d+)?)/)
  if (!m) return null
  const v = Number(m[1])
  return Number.isFinite(v) && v > 0 && v < 50 ? v : null
}

function extractFailureTags(text: string | null | undefined): string[] {
  const s = (text ?? '').toLowerCase()
  if (!s) return []
  const tags: string[] = []
  if (/优势取向|preferred[_ ]orientation/.test(s)) tags.push('preferred_orientation')
  if (/聚集|aggregat/.test(s)) tags.push('aggregation')
  if (/降解|proteoly|断裂/.test(s)) tags.push('proteolysis')
  if (/包涵体|不可溶|insoluble/.test(s)) tags.push('insoluble')
  if (/无表达|低表达|no[_ ]expression/.test(s)) tags.push('no_expression')
  if (/冰层|ice[_ ]thickness|ice_issue/.test(s)) tags.push('ice_thickness')
  if (/柔性|flexibil/.test(s)) tags.push('flexibility')
  if (/解离|dissociat/.test(s)) tags.push('ligand_dissociation')
  if (/无颗粒|空网|no[_ ]particles/.test(s)) tags.push('no_particles')
  return tags
}

function pickEvalScore(
  summaryJson: string | null | undefined,
  methodGoal: string | null | undefined,
): number | null {
  if (!summaryJson) return null
  const sum = safeJson<Record<string, unknown> | null>(summaryJson, null)
  const scores =
    sum && typeof sum.scores === 'object'
      ? (sum.scores as Record<string, { score?: number }>)
      : null
  if (!scores) return null

  const goalLower = (methodGoal ?? '').toLowerCase()
  const cryoem =
    typeof scores.cryoem?.score === 'number' && Number.isFinite(scores.cryoem.score)
      ? scores.cryoem.score
      : null
  const xray =
    typeof scores.xray?.score === 'number' && Number.isFinite(scores.xray.score)
      ? scores.xray.score
      : null
  const overall =
    typeof scores.overall?.score === 'number' && Number.isFinite(scores.overall.score)
      ? scores.overall.score
      : null

  if (/cryo|冷冻|电镜/.test(goalLower) && cryoem !== null) return cryoem
  if (/x-ray|xray|晶体/.test(goalLower) && xray !== null) return xray
  return overall ?? cryoem ?? xray
}

function parsePositiveParam(raw: string | null, fallback: number, min: number, max: number): number {
  if (!raw) return fallback
  const v = Number(raw)
  if (!Number.isFinite(v)) return fallback
  return Math.max(min, Math.min(max, v))
}

export async function GET(req: NextRequest) {
  try {
    await ensureKbSchema()

    const url = req.nextUrl
    const format = url.searchParams.get('format')
    const businessScope = parseBusinessScope(url.searchParams.get('businessType'))
    const savedSetting = await getCenterRoiConfig()
    const configOverrides: Partial<MicroscopeRoiConfig> = {
      ...savedSetting.config,
      kriosCostPerHourK: parsePositiveParam(
        url.searchParams.get('kriosRate'),
        savedSetting.config.kriosCostPerHourK,
        0.1,
        20,
      ),
      screeningCostPerHourK: parsePositiveParam(
        url.searchParams.get('screeningRate'),
        savedSetting.config.screeningCostPerHourK,
        0.05,
        10,
      ),
    }

    // clientOrg / geniusMetaJson 仅在服务端内存用于判定商业/自研分类，绝不输出到响应或 CSV
    const [projects, targets, outcomeChunks] = await Promise.all([
      db.project.findMany({
        select: {
          id: true,
          code: true,
          geniusCode: true,
          name: true,
          stage: true,
          priority: true,
          methodGoal: true,
          clientOrg: true,
          geniusMetaJson: true,
          targetIdsJson: true,
          jobIdsJson: true,
          dueDate: true,
          updatedAt: true,
          constructs: {
            select: {
              status: true,
            },
          },
          milestones: {
            orderBy: { createdAt: 'asc' },
            select: {
              id: true,
              stage: true,
              title: true,
              status: true,
              paramsJson: true,
              lessonsLearned: true,
              updatedAt: true,
            },
          },
        },
      }),
      db.kbTarget.findMany({
        select: {
          id: true,
          proteinName: true,
          functionText: true,
          subcellularJson: true,
        },
      }),
      db.kbChunk.findMany({
        where: { sourceType: 'project_outcome' },
        select: {
          metadataJson: true,
          content: true,
        },
      }),
    ])

    // 收集所有关联的 EvaluationJob ID 并批量读取评分摘要
    const allJobIds = new Set<string>()
    for (const p of projects) {
      const jobIds = safeJson<string[]>(p.jobIdsJson, [])
      for (const jid of jobIds) {
        if (typeof jid === 'string' && jid.trim()) allJobIds.add(jid.trim())
      }
    }

    const jobs =
      allJobIds.size > 0
        ? await db.evaluationJob.findMany({
            where: { id: { in: [...allJobIds] }, status: 'done' },
            select: { id: true, summary: true, createdAt: true },
            orderBy: { createdAt: 'desc' },
          })
        : []
    const jobMap = new Map(jobs.map(j => [j.id, j]))
    const targetMap = new Map(targets.map(t => [t.id, t]))

    // 将实测回流 KbChunk 按 projectId 聚合
    const outcomesByProject = new Map<string, RoiOutcomeInput[]>()
    for (const chunk of outcomeChunks) {
      const meta = safeJson<Record<string, unknown>>(chunk.metadataJson, {})
      if (meta.revoked === true) continue
      const pid = typeof meta.projectId === 'string' ? meta.projectId : null
      if (!pid) continue
      const verdictRaw = typeof meta.verdict === 'string' ? meta.verdict : ''
      const verdict: RoiOutcomeInput['verdict'] =
        verdictRaw === 'succeeded' || verdictRaw === 'partial' || verdictRaw === 'failed'
          ? verdictRaw
          : 'partial'
      const stage = typeof meta.stage === 'string' ? meta.stage : 'grid_screening'
      const gridVerdict = typeof meta.gridVerdict === 'string' ? meta.gridVerdict : null
      const bestResolutionA =
        typeof meta.bestResolutionA === 'number' && Number.isFinite(meta.bestResolutionA)
          ? meta.bestResolutionA
          : null
      const metaTags = Array.isArray(meta.failureTags)
        ? meta.failureTags.filter((x): x is string => typeof x === 'string')
        : []
      const textTags = extractFailureTags(chunk.content)
      const list = outcomesByProject.get(pid) ?? []
      list.push({
        stage,
        verdict,
        gridVerdict,
        bestResolutionA,
        failureTags: [...new Set([...metaTags, ...textTags])],
      })
      outcomesByProject.set(pid, list)
    }

    // 先按项目归类蛋白家族，并用已完结/已暂停项目统计中心各家族历史实测胜率
    const projectFamilyMap = new Map<string, ProteinFamilyKey>()
    const familyHistory = new Map<ProteinFamilyKey, { wins: number; total: number }>()

    for (const p of projects) {
      const targetIds = safeJson<string[]>(p.targetIdsJson, [])
      const linkedTargets = targetIds
        .map(tid => targetMap.get(tid))
        .filter((t): t is NonNullable<typeof t> => Boolean(t))

      const subcellular = linkedTargets.flatMap(t => safeJson<string[]>(t.subcellularJson, []))
      const family = classifyProteinFamily({
        proteinName: linkedTargets.map(t => t.proteinName).join(' ') || p.name,
        functionText: linkedTargets.map(t => t.functionText ?? '').join(' '),
        subcellular,
        projectName: p.name,
      })
      projectFamilyMap.set(p.id, family)

      if (p.stage === 'delivered' || p.stage === 'structure_solved') {
        const cur = familyHistory.get(family) ?? { wins: 0, total: 0 }
        cur.wins += 1
        cur.total += 1
        familyHistory.set(family, cur)
      } else if (p.stage === 'paused') {
        const hasFail =
          p.milestones.some(m => m.status === 'failed' || m.status === 'blocked') ||
          (outcomesByProject.get(p.id) ?? []).some(o => o.verdict === 'failed')
        if (hasFail) {
          const cur = familyHistory.get(family) ?? { wins: 0, total: 0 }
          cur.total += 1
          familyHistory.set(family, cur)
        }
      }
    }

    // 筛选在研活跃项目（排除已交付 delivered 与已暂停 paused）
    const activeInputs: MicroscopeRoiProjectInput[] = []
    let excludedCompletedCount = 0

    for (const p of projects) {
      const businessType = classifyProjectBusinessType({
        geniusMetaJson: p.geniusMetaJson,
        clientOrg: p.clientOrg,
      })
      if (businessScope !== 'all' && businessType !== businessScope) {
        continue
      }
      if (p.stage === 'delivered' || p.stage === 'paused') {
        excludedCompletedCount++
        continue
      }

      const family = projectFamilyMap.get(p.id) ?? 'soluble_other'
      const hist = familyHistory.get(family)
      const familyHistoricalWinRatePct =
        hist && hist.total > 0 ? Math.round((hist.wins / hist.total) * 1000) / 10 : null

      const jobIds = safeJson<string[]>(p.jobIdsJson, [])
      let evalScore: number | null = null
      for (const jid of jobIds) {
        const job = jobMap.get(jid)
        if (!job) continue
        const s = pickEvalScore(job.summary, p.methodGoal)
        if (s !== null) {
          evalScore = s
          break
        }
      }

      const milestones: RoiMilestoneInput[] = p.milestones.map(m => {
        const params = safeJson<MilestoneParams>(m.paramsJson, {})
        return {
          id: m.id,
          stage: m.stage,
          title: m.title,
          status: m.status,
          resolutionA: parseResolutionNumber(params.resolutionA),
          failureTags: extractFailureTags(`${m.title} ${m.lessonsLearned ?? ''}`),
          updatedAt: m.updatedAt.toISOString(),
        }
      })

      const droppedConstructCount = p.constructs.filter(c => c.status === 'dropped').length
      const activeConstructCount = p.constructs.length - droppedConstructCount

      activeInputs.push({
        projectId: p.id,
        projectCode: p.geniusCode?.trim() || p.code,
        projectName: p.name,
        stage: p.stage,
        priority: p.priority,
        businessType,
        methodGoal: p.methodGoal,
        family,
        evalScore,
        familyHistoricalWinRatePct,
        familySampleCount: hist?.total ?? 0,
        constructCount: p.constructs.length,
        droppedConstructCount,
        activeConstructCount,
        dueDate: p.dueDate,
        updatedAt: p.updatedAt.toISOString(),
        milestones,
        outcomes: outcomesByProject.get(p.id) ?? [],
      })
    }

    const report = buildMicroscopeRoiReport(activeInputs, {
      config: configOverrides,
      excludedCompletedCount,
    })

    if (format === 'csv') {
      const csv = microscopeRoiToCsv(report)
      return new NextResponse(csv, {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="microscope-roi-advisor-${new Date().toISOString().slice(0, 10)}.csv"`,
        },
      })
    }

    return NextResponse.json(report)
  } catch (err) {
    console.error('[GET /api/projects/microscope-roi] failed:', err)
    return NextResponse.json(
      { error: '计算电镜机时止损与 ROI 建议失败' },
      { status: 500 },
    )
  }
}
