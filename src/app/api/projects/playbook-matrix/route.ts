/**
 * GET /api/projects/playbook-matrix
 *
 * 聚合电镜中心历史项目里程碑、实测回流（KbChunk）与构建体状态，
 * 输出脱敏的「蛋白家族 × 表达宿主 × 去垢剂」实测胜率热力图与推荐规则。
 */
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { ensureKbSchema } from '@/lib/kb/schema-init'
import { safeJson } from '@/lib/kb/chunk-utils'
import {
  classifyProjectBusinessType,
  parseBusinessScope,
  type MilestoneParams,
} from '@/lib/projects/constants'
import {
  PROTEIN_FAMILY_DEFS,
  buildCenterPlaybookMatrix,
  classifyProteinFamily,
  type MatrixViewMode,
  type PlaybookSampleInput,
  type ProteinFamilyKey,
  type SampleVerdict,
} from '@/lib/projects/center-playbook-matrix'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const VALID_MODES = new Set<MatrixViewMode>(['family_host', 'family_detergent', 'host_detergent'])
const VALID_FAMILIES = new Set<string>(PROTEIN_FAMILY_DEFS.map(d => d.key))

function milestoneStatusToVerdict(status: string): SampleVerdict | null {
  if (status === 'succeeded') return 'success'
  if (status === 'failed' || status === 'blocked') return 'failed'
  return null
}

function outcomeVerdictToSample(verdict: unknown): SampleVerdict | null {
  if (verdict === 'success') return 'success'
  if (verdict === 'partial') return 'partial'
  if (verdict === 'failed' || verdict === 'blocked') return 'failed'
  return null
}

function extractFailureTagsFromNotes(text: string | null | undefined): string[] {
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
  return tags
}

export async function GET(req: Request) {
  try {
    await ensureKbSchema()

    const url = new URL(req.url)
    const rawMode = url.searchParams.get('mode') ?? 'family_host'
    const mode: MatrixViewMode = VALID_MODES.has(rawMode as MatrixViewMode)
      ? (rawMode as MatrixViewMode)
      : 'family_host'

    const rawFamily = url.searchParams.get('family') ?? 'all'
    const familyFilter: ProteinFamilyKey | 'all' =
      rawFamily !== 'all' && VALID_FAMILIES.has(rawFamily)
        ? (rawFamily as ProteinFamilyKey)
        : 'all'

    const rawMin = Number(url.searchParams.get('minSamples') ?? '1')
    const minSamples = Number.isFinite(rawMin) && rawMin >= 1 ? Math.floor(rawMin) : 1
    const methodFilter = (url.searchParams.get('methodGoal') ?? '').trim().toLowerCase()
    const businessScope = parseBusinessScope(url.searchParams.get('businessType'))

    // clientOrg / geniusMetaJson 仅在服务端内存用于商业/自研筛选，绝不输出到响应
    const [projects, targets, outcomeChunks] = await Promise.all([
      db.project.findMany({
        select: {
          id: true,
          code: true,
          geniusCode: true,
          name: true,
          methodGoal: true,
          clientOrg: true,
          geniusMetaJson: true,
          targetIdsJson: true,
          milestones: {
            select: {
              id: true,
              stage: true,
              status: true,
              paramsJson: true,
              lessonsLearned: true,
              recordedAt: true,
            },
          },
          constructs: {
            select: {
              id: true,
              targetId: true,
              host: true,
              status: true,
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
          entityId: true,
          targetId: true,
          metadataJson: true,
          content: true,
          updatedAt: true,
        },
      }),
    ])

    const targetMap = new Map(
      targets.map(t => [
        t.id.toUpperCase(),
        {
          proteinName: t.proteinName,
          functionText: t.functionText,
          subcellular: safeJson<string[]>(t.subcellularJson, []),
        },
      ]),
    )

    const projectMap = new Map(projects.map(p => [p.id, p]))
    const samples: PlaybookSampleInput[] = []
    const dedupeKeys = new Set<string>()
    const projectsWithMilestoneSample = new Set<string>()

    for (const p of projects) {
      if (businessScope !== 'all') {
        const bType = classifyProjectBusinessType({
          geniusMetaJson: p.geniusMetaJson,
          clientOrg: p.clientOrg,
        })
        if (bType !== businessScope) continue
      }
      if (methodFilter && !(p.methodGoal ?? '').toLowerCase().includes(methodFilter)) {
        continue
      }

      const targetIds = safeJson<string[]>(p.targetIdsJson, [])
        .map(t => t.trim().toUpperCase())
        .filter(Boolean)
      const primaryTarget = targetIds.length > 0 ? targetMap.get(targetIds[0]) : undefined
      const family = classifyProteinFamily({
        proteinName: primaryTarget?.proteinName,
        functionText: primaryTarget?.functionText,
        subcellular: primaryTarget?.subcellular,
        projectName: p.name,
      })
      const displayCode = p.geniusCode || p.code

      for (const m of p.milestones) {
        const verdict = milestoneStatusToVerdict(m.status)
        if (!verdict) continue
        const params = safeJson<MilestoneParams>(m.paramsJson, {})
        const host = params.host?.trim() || null
        const detergent = params.detergent?.trim() || null
        if (!host && !detergent) continue

        const dKey = `${p.id}|${m.stage}|${(host ?? '').toLowerCase()}|${(detergent ?? '').toLowerCase()}|${verdict}`
        if (dedupeKeys.has(dKey)) continue
        dedupeKeys.add(dKey)
        projectsWithMilestoneSample.add(p.id)

        samples.push({
          projectId: p.id,
          projectCode: displayCode,
          projectName: p.name,
          targetId: targetIds[0] ?? null,
          family,
          stage: m.stage,
          verdict,
          host,
          detergent,
          yieldMgPerL: typeof params.yieldMgPerL === 'number' ? params.yieldMgPerL : null,
          resolutionA: typeof params.resolutionA === 'number' ? params.resolutionA : null,
          failureTags: extractFailureTagsFromNotes(m.lessonsLearned),
          source: 'milestone',
          recordedAt: m.recordedAt,
        })
      }
    }

    // 补充 project_outcome KbChunk 中可能尚未沉淀为里程碑的回流样本
    for (const chunk of outcomeChunks) {
      const p = projectMap.get(chunk.entityId)
      if (!p) continue
      if (businessScope !== 'all') {
        const bType = classifyProjectBusinessType({
          geniusMetaJson: p.geniusMetaJson,
          clientOrg: p.clientOrg,
        })
        if (bType !== businessScope) continue
      }
      if (methodFilter && !(p.methodGoal ?? '').toLowerCase().includes(methodFilter)) {
        continue
      }
      const meta = safeJson<Record<string, unknown>>(chunk.metadataJson, {})
      if (meta.revoked === true) continue
      const verdict = outcomeVerdictToSample(meta.verdict)
      if (!verdict) continue

      const stage = typeof meta.stage === 'string' ? meta.stage : 'cryo_screen'
      const hostMatch = /表达宿主[：:]\s*([^\n|]+)/.exec(chunk.content)
      const detMatch = /去垢剂[：:]\s*([^\n|]+)/.exec(chunk.content)
      const host = hostMatch?.[1]?.trim() || null
      const detergent = detMatch?.[1]?.trim() || null
      if (!host && !detergent) continue

      const dKey = `${p.id}|${stage}|${(host ?? '').toLowerCase()}|${(detergent ?? '').toLowerCase()}|${verdict}`
      if (dedupeKeys.has(dKey)) continue
      dedupeKeys.add(dKey)
      projectsWithMilestoneSample.add(p.id)

      const tid = chunk.targetId?.toUpperCase() ?? safeJson<string[]>(p.targetIdsJson, [])[0]?.toUpperCase() ?? null
      const tInfo = tid ? targetMap.get(tid) : undefined
      const family = classifyProteinFamily({
        proteinName: tInfo?.proteinName,
        functionText: tInfo?.functionText,
        subcellular: tInfo?.subcellular,
        projectName: p.name,
      })

      samples.push({
        projectId: p.id,
        projectCode: p.geniusCode || p.code,
        projectName: p.name,
        targetId: tid,
        family,
        stage,
        verdict,
        host,
        detergent,
        resolutionA: typeof meta.finalResolutionA === 'number' ? meta.finalResolutionA : null,
        failureTags: extractFailureTagsFromNotes(chunk.content),
        source: 'outcome',
        recordedAt: chunk.updatedAt.toISOString().slice(0, 10),
      })
    }

    // 对无里程碑/回流样本的项目，使用已决出优选/淘汰状态的构建体宿主做弱先验兜底
    for (const p of projects) {
      if (projectsWithMilestoneSample.has(p.id)) continue
      if (methodFilter && !(p.methodGoal ?? '').toLowerCase().includes(methodFilter)) {
        continue
      }
      const targetIds = safeJson<string[]>(p.targetIdsJson, [])
        .map(t => t.trim().toUpperCase())
        .filter(Boolean)
      const primaryTarget = targetIds.length > 0 ? targetMap.get(targetIds[0]) : undefined
      const family = classifyProteinFamily({
        proteinName: primaryTarget?.proteinName,
        functionText: primaryTarget?.functionText,
        subcellular: primaryTarget?.subcellular,
        projectName: p.name,
      })

      for (const c of p.constructs) {
        const host = c.host?.trim()
        if (!host) continue
        const verdict: SampleVerdict | null =
          c.status === 'preferred' || c.status === 'validated'
            ? 'success'
            : c.status === 'eliminated' || c.status === 'failed'
              ? 'failed'
              : null
        if (!verdict) continue

        const dKey = `${p.id}|construct|${host.toLowerCase()}||${verdict}`
        if (dedupeKeys.has(dKey)) continue
        dedupeKeys.add(dKey)

        samples.push({
          projectId: p.id,
          projectCode: p.geniusCode || p.code,
          projectName: p.name,
          targetId: c.targetId?.toUpperCase() ?? targetIds[0] ?? null,
          family,
          stage: 'construct_design',
          verdict,
          host,
          detergent: null,
          source: 'construct',
        })
      }
    }

    const result = buildCenterPlaybookMatrix(samples, {
      mode,
      familyFilter,
      minSamples,
    })

    return NextResponse.json({ ok: true, ...result })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : '生成中心实测胜率热力图失败' },
      { status: 500 },
    )
  }
}
