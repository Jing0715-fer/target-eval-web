/**
 * 项目执行与实验失败复盘闭环引擎（Phase 14 — Retrospective Loop）。
 *
 * 当项目流转至 `delivered`，或出现 `blocked` / `failed` 实验里程碑（或用户手动触发复盘）时：
 * 1. 自动对比前期靶点评估预测（综合评分、Cryo-EM/X-ray 分项分、预期路线）与项目实测结果
 *    （实际表达宿主、去垢剂、载网、实测分辨率、失败/阻塞原因与复盘教训）；
 * 2. 生成结构化复盘卡（`ProjectRetrospectiveCard`），幂等写入 `KbChunk`
 *    （`sourceType = "project_retrospective"`，引用锚点 `[复盘:PRJ-...]`）；
 * 3. 将经验权重增量回写至关联 `KbTarget.experienceWeightsJson`（宿主正/负权重、方法路线偏差、
 *    成功/失败去垢剂记录、平均实测分辨率与校准建议），用于后续靶点评估与构建体预填自动校准。
 */
import { db } from '@/lib/db'
import { isOwnedBy, type RequestOwner } from '@/lib/eval/request-guard'
import { upsertSingleKbChunk } from '@/lib/kb/chunk-utils'
import { ensureKbSchema } from '@/lib/kb/schema-init'
import { STAGE_MAP, type MilestoneParams } from './constants'

export type RetrospectiveTrigger = 'delivered' | 'blocked_or_failed_milestone' | 'manual'
export type RetrospectiveOutcome = 'success' | 'partial' | 'blocked' | 'failed'

export interface RetrospectiveDeviationItem {
  dimension: 'score' | 'host' | 'method' | 'detergent' | 'resolution'
  label: string
  predicted: string
  actual: string
  delta: number // -2 ~ +2，正值表示实测优于预测/验证成功，负值表示实测受阻/低于预期
  note: string
}

export interface ProjectRetrospectiveCard {
  projectId: string
  projectCode: string
  projectName: string
  stage: string
  trigger: RetrospectiveTrigger
  outcome: RetrospectiveOutcome
  targetIds: string[]
  predictedOverallScore: number | null
  predictedCryoemScore: number | null
  predictedXrayScore: number | null
  methodGoal: string | null
  actualHosts: string[]
  succeededHosts: string[]
  failedHosts: string[]
  actualDetergents: string[]
  failedDetergents: string[]
  bestResolutionA: number | null
  pitfalls: string[]
  deviations: RetrospectiveDeviationItem[]
  recommendedCalibration: string
  markdown: string
  generatedAt: string
}

export interface KbTargetExperienceWeights {
  updatedAt: string
  retrospectiveCount: number
  /** 宿主经验权重（范围 [-2, +2]，正值表示实测成功，负值表示受阻/失败） */
  hostWeights: Record<string, number>
  /** 技术路线经验权重（Cryo-EM / X-ray / NMR，范围 [-2, +2]） */
  methodWeights: Record<string, number>
  /** 实测成功的去垢剂/膜模拟体系出现频次 */
  detergentSuccess: Record<string, number>
  /** 实测失败或阻塞的去垢剂/体系出现频次 */
  detergentFailures: Record<string, number>
  /** 历史实测分辨率样本（Å） */
  resolutionSamplesA: number[]
  avgResolutionA: number | null
  /** 基于历史实测自动校准的优先宿主建议 */
  recommendedHostOverride: string | null
  /** 精简复盘校准摘要（用于评估报告与构建体矩阵预填提示） */
  calibrationNotes: string[]
  /** 最近参与校准的项目复盘记录（最多保留 8 条，按 projectId 幂等更新） */
  recentCards: Array<{
    projectId: string
    projectCode: string
    outcome: RetrospectiveOutcome
    bestResolutionA: number | null
    summary: string
    generatedAt: string
  }>
}

export interface RetrospectiveBuildInput {
  projectId: string
  projectCode: string
  projectName: string
  stage: string
  methodGoal: string | null
  targetIds: string[]
  trigger: RetrospectiveTrigger
  predicted?: {
    overallScore?: number | null
    cryoemScore?: number | null
    xrayScore?: number | null
  } | null
  constructs: Array<{
    name: string
    host: string | null
    status: string
    notes?: string | null
  }>
  milestones: Array<{
    stage: string
    title: string
    status: string
    params: MilestoneParams
    notes?: string | null
    lessonsLearned?: string | null
  }>
  generatedAt?: string
}

function clampWeight(n: number, min = -2, max = 2): number {
  return Math.round(Math.max(min, Math.min(max, n)) * 100) / 100
}

function parseResolutionNumber(raw: string | null | undefined): number | null {
  if (!raw) return null
  const m = String(raw).match(/(\d+(?:\.\d{1,2})?)/)
  if (!m) return null
  const num = Number(m[1])
  return Number.isFinite(num) && num >= 0.8 && num <= 25 ? num : null
}

export function normalizeRetroHost(raw: string | null | undefined): string | null {
  if (!raw) return null
  const s = raw.trim()
  if (!s) return null
  const lo = s.toLowerCase()
  if (lo.includes('expi293') || lo.includes('hek293') || lo.includes('mammalian')) return 'HEK293F / Expi293'
  if (lo.includes('sf9') || lo.includes('sf21') || lo.includes('hi5') || lo.includes('high five') || lo.includes('insect')) return 'Sf9 / High Five'
  if (lo.includes('coli') || lo.includes('bl21')) return 'E. coli BL21(DE3)'
  if (lo.includes('pichia') || lo.includes('yeast')) return 'Pichia pastoris'
  if (lo.includes('cho')) return 'CHO'
  return s
}

/** 纯函数：基于项目预测评分与实测构建体/里程碑生成结构化复盘卡 */
export function buildProjectRetrospective(input: RetrospectiveBuildInput): ProjectRetrospectiveCard {
  const generatedAt = input.generatedAt || new Date().toISOString()

  const succeededHosts = new Set<string>()
  const failedHosts = new Set<string>()
  const allHosts = new Set<string>()
  const actualDetergents = new Set<string>()
  const failedDetergents = new Set<string>()
  const pitfalls: string[] = []
  let bestResolutionA: number | null = null

  for (const c of input.constructs) {
    const h = normalizeRetroHost(c.host)
    if (!h) continue
    allHosts.add(h)
    if (c.status === 'selected' || c.status === 'purifying' || c.status === 'screening') {
      succeededHosts.add(h)
    } else if (c.status === 'dropped') {
      failedHosts.add(h)
    }
  }

  let failedCount = 0
  let blockedCount = 0
  let succeededCount = 0

  for (const m of input.milestones) {
    if (m.status === 'failed') failedCount++
    else if (m.status === 'blocked') blockedCount++
    else if (m.status === 'succeeded') succeededCount++

    const h = normalizeRetroHost(m.params?.host)
    if (h) {
      allHosts.add(h)
      if (m.status === 'succeeded') succeededHosts.add(h)
      if (m.status === 'failed' || m.status === 'blocked') failedHosts.add(h)
    }

    const det = m.params?.detergent?.trim()
    if (det) {
      actualDetergents.add(det)
      if (m.status === 'failed' || m.status === 'blocked') failedDetergents.add(det)
    }

    const resA = parseResolutionNumber(m.params?.resolutionA)
    if (resA !== null && (bestResolutionA === null || resA < bestResolutionA)) {
      bestResolutionA = resA
    }

    if (m.status === 'failed' || m.status === 'blocked') {
      const lesson = (m.lessonsLearned || m.notes || '').trim()
      const line = `[${STAGE_MAP[m.stage]?.short ?? m.stage}/${m.status}] ${m.title}${lesson ? `：${lesson.slice(0, 140)}` : ''}`
      if (pitfalls.length < 6) pitfalls.push(line)
    } else if (m.lessonsLearned?.trim() && pitfalls.length < 6) {
      pitfalls.push(`[复盘] ${m.title}：${m.lessonsLearned.trim().slice(0, 140)}`)
    }
  }

  // 判定整体复盘结论
  let outcome: RetrospectiveOutcome = 'partial'
  if (input.stage === 'delivered' || bestResolutionA !== null) {
    outcome = failedCount > 0 || blockedCount > 0 ? 'partial' : 'success'
  } else if (failedCount > 0) {
    outcome = 'failed'
  } else if (blockedCount > 0) {
    outcome = 'blocked'
  } else if (succeededCount > 0) {
    outcome = 'partial'
  }

  const predOverall = input.predicted?.overallScore ?? null
  const predCryo = input.predicted?.cryoemScore ?? null
  const predXray = input.predicted?.xrayScore ?? null

  const deviations: RetrospectiveDeviationItem[] = []

  // 1) 综合评分 vs 实测结果偏差
  if (predOverall !== null) {
    let delta = 0
    let note = '实测进展与评估评分基本一致'
    if (predOverall >= 7 && (outcome === 'failed' || outcome === 'blocked')) {
      delta = -1.0
      note = '高评估分靶点在实测中出现阻塞/失败，建议下调该类构建体乐观预期并重点核查表达/去垢剂风险'
    } else if (predOverall < 6 && outcome === 'success') {
      delta = 0.8
      note = '低/中等评估分靶点顺利交付，说明内部优化策略有效，可正向校准后续同类靶点信心'
    } else if (outcome === 'success') {
      delta = 0.4
      note = '高评估分靶点如期交付，验证了前期可行性判断'
    } else if (outcome === 'partial' && (failedCount > 0 || blockedCount > 0)) {
      delta = -0.3
      note = '项目阶段性推进但存在局部受阻，已将避坑参数沉淀入库'
    }
    deviations.push({
      dimension: 'score',
      label: '评估综合分 vs 执行结果',
      predicted: `${predOverall}/10`,
      actual: outcome === 'success' ? '顺利交付' : outcome === 'partial' ? '部分推进/有波折' : outcome === 'blocked' ? '阶段阻塞' : '实验失败',
      delta,
      note,
    })
  }

  // 2) 表达宿主偏差
  if (allHosts.size > 0) {
    const posHosts = [...succeededHosts].filter(h => !failedHosts.has(h))
    const pureFailed = [...failedHosts].filter(h => !succeededHosts.has(h))
    const hostDelta = posHosts.length > 0 ? 0.6 : pureFailed.length > 0 ? -0.6 : 0
    deviations.push({
      dimension: 'host',
      label: '表达宿主实测验证',
      predicted: predCryo != null && predXray != null
        ? (predCryo >= predXray ? '偏重真核/Cryo-EM 路线' : '偏重原核或真核结晶路线')
        : '常规宿主建议',
      actual: [
        posHosts.length ? `验证有效: ${posHosts.join(', ')}` : '',
        pureFailed.length ? `受阻/淘汰: ${pureFailed.join(', ')}` : '',
      ].filter(Boolean).join('；') || [...allHosts].join(', '),
      delta: hostDelta,
      note: pureFailed.length > 0
        ? `宿主 ${pureFailed.join('、')} 出现失败/淘汰，后续同靶点评估将降低其推荐权重`
        : `宿主 ${posHosts.join('、') || [...allHosts].join('、')} 实测表现稳定，后续评估优先推荐`,
    })
  }

  // 3) 去垢剂 / 缓冲体系实测
  if (actualDetergents.size > 0) {
    const okDets = [...actualDetergents].filter(d => !failedDetergents.has(d))
    const badDets = [...failedDetergents]
    deviations.push({
      dimension: 'detergent',
      label: '去垢剂 / 稳定化体系',
      predicted: '文献常规去垢剂筛选',
      actual: [
        okDets.length ? `有效: ${okDets.join(', ')}` : '',
        badDets.length ? `受阻: ${badDets.join(', ')}` : '',
      ].filter(Boolean).join('；'),
      delta: okDets.length > 0 && badDets.length === 0 ? 0.5 : badDets.length > 0 ? -0.5 : 0,
      note: badDets.length > 0
        ? `${badDets.join('、')} 体系下样本受阻，建议优先考虑 ${okDets[0] || 'LMNG/GDN 或 Nanodisc'} 替代`
        : `${okDets.join('、')} 稳定化效果已通过实测验证`,
    })
  }

  // 4) 分辨率实测
  if (bestResolutionA !== null) {
    const delta = bestResolutionA <= 3.2 ? 0.8 : bestResolutionA <= 4.0 ? 0.3 : -0.4
    deviations.push({
      dimension: 'resolution',
      label: '实测结构分辨率',
      predicted: input.methodGoal || 'Cryo-EM / X-ray',
      actual: `${bestResolutionA} Å`,
      delta,
      note: bestResolutionA <= 3.2
        ? '实测达到高分辨（≤3.2 Å），该路线与制样参数可作为同类靶点金标准模板'
        : bestResolutionA <= 4.0
          ? '实测达到中等可用分辨率（3.2–4.0 Å），具备进一步优化空间'
          : '实测分辨率偏低（>4.0 Å），需重点复盘颗粒取向优势与构象柔性',
    })
  }

  const calParts: string[] = []
  const bestHost = [...succeededHosts][0]
  if (bestHost) calParts.push(`优先表达宿主校准为 ${bestHost}`)
  if (failedHosts.size > 0 && !bestHost) calParts.push(`规避已受阻宿主 ${[...failedHosts].join('/')}`)
  if (actualDetergents.size > 0) {
    const okDet = [...actualDetergents].find(d => !failedDetergents.has(d))
    if (okDet) calParts.push(`优先去垢剂体系 ${okDet}`)
  }
  if (bestResolutionA !== null) calParts.push(`实测最优分辨率 ${bestResolutionA} Å`)
  if (pitfalls.length > 0) calParts.push(`需关注 ${pitfalls.length} 项历史阻塞/失败教训`)

  const recommendedCalibration = calParts.join('；') || '已记录项目执行基线，等待更多实验参数沉淀后持续校准'

  const mdLines = [
    `# 项目执行复盘卡 · ${input.projectCode} (${input.projectName})`,
    `- **触发条件**：${input.trigger === 'delivered' ? '项目交付结题' : input.trigger === 'blocked_or_failed_milestone' ? '里程碑阻塞/失败自动触发' : '手动刷新复盘'}`,
    `- **综合判定**：${outcome} · 当前阶段：${STAGE_MAP[input.stage]?.label ?? input.stage}`,
    input.targetIds.length ? `- **关联靶点**：${input.targetIds.join(', ')}` : '',
    predOverall !== null ? `- **评估预测**：综合 ${predOverall}/10（Cryo-EM ${predCryo ?? '—'} / X-ray ${predXray ?? '—'}）` : '',
    allHosts.size ? `- **实测宿主**：${[...allHosts].join(', ')}` : '',
    actualDetergents.size ? `- **实测去垢剂**：${[...actualDetergents].join(', ')}` : '',
    bestResolutionA !== null ? `- **实测最优分辨率**：${bestResolutionA} Å` : '',
    `- **校准建议**：${recommendedCalibration}`,
    '',
    '## 预测 vs 实测偏差明细',
    ...deviations.map(d => `- **${d.label}**：预测「${d.predicted}」 vs 实测「${d.actual}」（权重校准 ${d.delta >= 0 ? '+' : ''}${d.delta}）— ${d.note}`),
    ...(pitfalls.length > 0 ? ['', '## 关键阻塞与避坑复盘', ...pitfalls.map(p => `- ${p}`)] : []),
  ].filter(Boolean)

  return {
    projectId: input.projectId,
    projectCode: input.projectCode,
    projectName: input.projectName,
    stage: input.stage,
    trigger: input.trigger,
    outcome,
    targetIds: input.targetIds,
    predictedOverallScore: predOverall,
    predictedCryoemScore: predCryo,
    predictedXrayScore: predXray,
    methodGoal: input.methodGoal,
    actualHosts: [...allHosts],
    succeededHosts: [...succeededHosts],
    failedHosts: [...failedHosts],
    actualDetergents: [...actualDetergents],
    failedDetergents: [...failedDetergents],
    bestResolutionA,
    pitfalls,
    deviations,
    recommendedCalibration,
    markdown: mdLines.join('\n'),
    generatedAt,
  }
}

/** 纯函数：将单次项目复盘卡合并回写至 KbTarget 经验权重（有界限幅 [-2, +2]，支持同项目幂等覆盖） */
export function mergeTargetExperienceWeights(
  prev: KbTargetExperienceWeights | null | undefined,
  card: ProjectRetrospectiveCard,
): KbTargetExperienceWeights {
  const base: KbTargetExperienceWeights = prev
    ? {
        ...prev,
        hostWeights: { ...(prev.hostWeights ?? {}) },
        methodWeights: { ...(prev.methodWeights ?? {}) },
        detergentSuccess: { ...(prev.detergentSuccess ?? {}) },
        detergentFailures: { ...(prev.detergentFailures ?? {}) },
        resolutionSamplesA: [...(prev.resolutionSamplesA ?? [])],
        calibrationNotes: [...(prev.calibrationNotes ?? [])],
        recentCards: [...(prev.recentCards ?? [])],
      }
    : {
        updatedAt: card.generatedAt,
        retrospectiveCount: 0,
        hostWeights: {},
        methodWeights: {},
        detergentSuccess: {},
        detergentFailures: {},
        resolutionSamplesA: [],
        avgResolutionA: null,
        recommendedHostOverride: null,
        calibrationNotes: [],
        recentCards: [],
      }

  const alreadyRecorded = base.recentCards.some(c => c.projectId === card.projectId)

  // 仅在首次纳入该项目时累加计数，重复刷新同一项目则覆盖摘要并微调权重避免无限放大
  if (!alreadyRecorded) {
    base.retrospectiveCount += 1

    for (const h of card.succeededHosts) {
      base.hostWeights[h] = clampWeight((base.hostWeights[h] ?? 0) + 0.6)
    }
    for (const h of card.failedHosts) {
      if (!card.succeededHosts.includes(h)) {
        base.hostWeights[h] = clampWeight((base.hostWeights[h] ?? 0) - 0.5)
      }
    }

    const methodKey = card.methodGoal?.toLowerCase().includes('x-ray') || card.methodGoal?.toLowerCase().includes('xray')
      ? 'X-ray'
      : card.methodGoal?.toLowerCase().includes('nmr')
        ? 'NMR'
        : 'Cryo-EM'
    const methodDelta = card.outcome === 'success' ? 0.5 : card.outcome === 'failed' ? -0.5 : card.outcome === 'blocked' ? -0.3 : 0.1
    base.methodWeights[methodKey] = clampWeight((base.methodWeights[methodKey] ?? 0) + methodDelta)

    for (const d of card.actualDetergents) {
      if (card.failedDetergents.includes(d)) {
        base.detergentFailures[d] = (base.detergentFailures[d] ?? 0) + 1
      } else {
        base.detergentSuccess[d] = (base.detergentSuccess[d] ?? 0) + 1
      }
    }

    if (card.bestResolutionA !== null) {
      base.resolutionSamplesA = [...base.resolutionSamplesA, card.bestResolutionA].slice(-12)
    }
  } else if (card.bestResolutionA !== null && !base.resolutionSamplesA.includes(card.bestResolutionA)) {
    base.resolutionSamplesA = [...base.resolutionSamplesA, card.bestResolutionA].slice(-12)
  }

  if (base.resolutionSamplesA.length > 0) {
    const sum = base.resolutionSamplesA.reduce((a, b) => a + b, 0)
    base.avgResolutionA = Math.round((sum / base.resolutionSamplesA.length) * 100) / 100
  }

  // 计算最优校准宿主（正权重最高者）
  const sortedHosts = Object.entries(base.hostWeights).sort((a, b) => b[1] - a[1])
  base.recommendedHostOverride = sortedHosts.length > 0 && sortedHosts[0][1] >= 0.4 ? sortedHosts[0][0] : null

  // 更新最近复盘卡列表（按 projectId 去重）
  const nextEntry = {
    projectId: card.projectId,
    projectCode: card.projectCode,
    outcome: card.outcome,
    bestResolutionA: card.bestResolutionA,
    summary: card.recommendedCalibration,
    generatedAt: card.generatedAt,
  }
  base.recentCards = [nextEntry, ...base.recentCards.filter(c => c.projectId !== card.projectId)].slice(0, 8)

  // 生成简洁校准摘要供后续评估/构建体预填引用
  const notes: string[] = []
  if (base.recommendedHostOverride) {
    notes.push(`历史实测优先宿主：${base.recommendedHostOverride}（经验权重 +${base.hostWeights[base.recommendedHostOverride]}）`)
  }
  const weakHosts = Object.entries(base.hostWeights).filter(([, w]) => w <= -0.4).map(([h, w]) => `${h}(${w})`)
  if (weakHosts.length > 0) {
    notes.push(`历史受阻宿主警示：${weakHosts.join('、')}`)
  }
  const topDets = Object.entries(base.detergentSuccess).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([d]) => d)
  if (topDets.length > 0) {
    notes.push(`实测验证去垢剂：${topDets.join('、')}`)
  }
  if (base.avgResolutionA !== null) {
    notes.push(`内部实测平均分辨率：${base.avgResolutionA} Å（${base.resolutionSamplesA.length} 次记录）`)
  }
  base.calibrationNotes = notes
  base.updatedAt = card.generatedAt
  return base
}

function safeJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

/** 读取指定靶点的复盘经验权重校准信息（供评估流程与构建体预填调用；使用原生 SQL 兼容未重新生成 Prisma Client 的运行环境） */
export async function getTargetExperienceCalibration(targetId: string | null | undefined): Promise<KbTargetExperienceWeights | null> {
  if (!targetId?.trim()) return null
  await ensureKbSchema()
  const key = targetId.trim().toUpperCase()
  const rows = await db.$queryRawUnsafe<Array<{ experienceWeightsJson: string | null }>>(
    `SELECT "experienceWeightsJson" FROM "KbTarget" WHERE "id" = ? LIMIT 1`,
    key,
  )
  return safeJson<KbTargetExperienceWeights | null>(rows[0]?.experienceWeightsJson, null)
}

/** 执行单个项目的复盘生成、知识库入库与 KbTarget 经验权重回写 */
export async function runProjectRetrospective(
  projectId: string,
  trigger: RetrospectiveTrigger = 'manual',
  owner?: RequestOwner,
): Promise<{
  card: ProjectRetrospectiveCard
  targetsUpdated: number
  chunkUpserted: boolean
}> {
  await ensureKbSchema()
  const p = await db.project.findUnique({
    where: { id: projectId },
    include: {
      constructs: true,
      milestones: { orderBy: { createdAt: 'desc' } },
    },
  })
  if (!p) throw new Error('项目不存在')

  const targetIds = safeJson<string[]>(p.targetIdsJson, [])
  const jobIds = safeJson<string[]>(p.jobIdsJson, [])

  // 读取首个关联评估任务的评分作为预测基线（传入 owner 时做属主过滤）
  let predicted: RetrospectiveBuildInput['predicted'] = null
  if (jobIds.length > 0) {
    const rawJobs = await db.evaluationJob.findMany({
      where: { id: { in: jobIds } },
      select: { id: true, status: true, summary: true, ownerKey: true, ownerMask: true },
      orderBy: { createdAt: 'desc' },
    })
    const jobs = owner ? rawJobs.filter(j => isOwnedBy(j, owner)) : rawJobs
    const doneJob = jobs.find(j => j.status === 'done' && j.summary) ?? jobs[0]
    if (doneJob?.summary) {
      const sum = safeJson<Record<string, unknown>>(doneJob.summary, {})
      const scores = (sum.scores ?? {}) as Record<string, Record<string, unknown>>
      predicted = {
        overallScore: typeof scores.overall?.score === 'number' ? scores.overall.score : null,
        cryoemScore: typeof scores.cryoem?.score === 'number' ? scores.cryoem.score : null,
        xrayScore: typeof scores.xray?.score === 'number' ? scores.xray.score : null,
      }
    }
  }

  const card = buildProjectRetrospective({
    projectId: p.id,
    projectCode: p.code,
    projectName: p.name,
    stage: p.stage,
    methodGoal: p.methodGoal,
    targetIds,
    trigger,
    predicted,
    constructs: p.constructs.map(c => ({
      name: c.name,
      host: c.host,
      status: c.status,
      notes: c.notes,
    })),
    milestones: p.milestones.map(m => ({
      stage: m.stage,
      title: m.title,
      status: m.status,
      params: safeJson<MilestoneParams>(m.paramsJson, {}),
      notes: m.notes,
      lessonsLearned: m.lessonsLearned,
    })),
  })

  // 1) 回写关联 KbTarget 经验权重
  let targetsUpdated = 0
  let primaryTargetId: string | null = null
  for (const tidRaw of targetIds) {
    const tid = tidRaw.trim().toUpperCase()
    if (!tid) continue
    const existingRows = await db.$queryRawUnsafe<Array<{ id: string; experienceWeightsJson: string | null }>>(
      `SELECT "id", "experienceWeightsJson" FROM "KbTarget" WHERE "id" = ? LIMIT 1`,
      tid,
    )
    const existing = existingRows[0]
    if (!existing) continue
    if (!primaryTargetId) primaryTargetId = existing.id
    const prevWeights = safeJson<KbTargetExperienceWeights | null>(existing.experienceWeightsJson, null)
    const nextWeights = mergeTargetExperienceWeights(prevWeights, card)
    await db.$executeRawUnsafe(
      `UPDATE "KbTarget" SET "experienceWeightsJson" = ?, "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = ?`,
      JSON.stringify(nextWeights),
      existing.id,
    )
    targetsUpdated++
  }

  // 2) 幂等写入 KbChunk（sourceType = "project_retrospective"）供知识库问答检索
  const chunkUpserted = await upsertSingleKbChunk({
    id: `project:${p.id}:retrospective`,
    targetId: primaryTargetId,
    entityType: 'project_note',
    entityId: p.id,
    sourceType: 'project_retrospective',
    section: 'retrospective',
    citationAnchor: `[复盘:${p.code}]`,
    title: `${p.code} · 项目复盘偏差卡（${card.outcome}）`,
    content: card.markdown,
    metadata: {
      projectId: p.id,
      projectCode: p.code,
      outcome: card.outcome,
      trigger: card.trigger,
      bestResolutionA: card.bestResolutionA,
      targetIds,
    },
  })

  // 3) 写入项目动态审计日志
  await db.projectActivity.create({
    data: {
      projectId: p.id,
      action: 'retrospective_generated',
      detail: `已生成项目复盘卡（${card.outcome}）：${card.recommendedCalibration}${targetsUpdated > 0 ? `；已回写 ${targetsUpdated} 个 KbTarget 经验权重` : ''}`,
      actor: 'Retrospective Loop',
    },
  })

  return { card, targetsUpdated, chunkUpserted }
}

/** 仅读取（不写入）项目的复盘预览与关联靶点经验权重 */
export async function getProjectRetrospectiveSnapshot(projectId: string, owner?: RequestOwner) {
  await ensureKbSchema()
  const p = await db.project.findUnique({
    where: { id: projectId },
    include: {
      constructs: true,
      milestones: { orderBy: { createdAt: 'desc' } },
    },
  })
  if (!p) return null

  const targetIds = safeJson<string[]>(p.targetIdsJson, [])
  const jobIds = safeJson<string[]>(p.jobIdsJson, [])
  const normalizedTargets = [...new Set(targetIds.map(t => t.trim().toUpperCase()).filter(Boolean))]

  const [rawJobs, calibrationRows] = await Promise.all([
    jobIds.length > 0
      ? db.evaluationJob.findMany({
          where: { id: { in: jobIds } },
          select: { id: true, status: true, summary: true, ownerKey: true, ownerMask: true },
          orderBy: { createdAt: 'desc' },
        })
      : Promise.resolve([]),
    normalizedTargets.length > 0
      ? db.$queryRawUnsafe<Array<{ id: string; experienceWeightsJson: string | null }>>(
          `SELECT "id", "experienceWeightsJson" FROM "KbTarget" WHERE "id" IN (${normalizedTargets.map(() => '?').join(',')})`,
          ...normalizedTargets,
        )
      : Promise.resolve([] as Array<{ id: string; experienceWeightsJson: string | null }>),
  ])

  let predicted: RetrospectiveBuildInput['predicted'] = null
  if (rawJobs.length > 0) {
    const jobs = owner ? rawJobs.filter(j => isOwnedBy(j, owner)) : rawJobs
    const doneJob = jobs.find(j => j.status === 'done' && j.summary) ?? jobs[0]
    if (doneJob?.summary) {
      const sum = safeJson<Record<string, unknown>>(doneJob.summary, {})
      const scores = (sum.scores ?? {}) as Record<string, Record<string, unknown>>
      predicted = {
        overallScore: typeof scores.overall?.score === 'number' ? scores.overall.score : null,
        cryoemScore: typeof scores.cryoem?.score === 'number' ? scores.cryoem.score : null,
        xrayScore: typeof scores.xray?.score === 'number' ? scores.xray.score : null,
      }
    }
  }

  const card = buildProjectRetrospective({
    projectId: p.id,
    projectCode: p.code,
    projectName: p.name,
    stage: p.stage,
    methodGoal: p.methodGoal,
    targetIds,
    trigger: p.stage === 'delivered' ? 'delivered' : 'manual',
    predicted,
    constructs: p.constructs.map(c => ({
      name: c.name,
      host: c.host,
      status: c.status,
      notes: c.notes,
    })),
    milestones: p.milestones.map(m => ({
      stage: m.stage,
      title: m.title,
      status: m.status,
      params: safeJson<MilestoneParams>(m.paramsJson, {}),
      notes: m.notes,
      lessonsLearned: m.lessonsLearned,
    })),
  })

  const calMap = new Map<string, KbTargetExperienceWeights | null>(
    calibrationRows.map(r => [
      r.id.toUpperCase(),
      safeJson<KbTargetExperienceWeights | null>(r.experienceWeightsJson, null),
    ]),
  )
  const targetCalibrations: Array<{ targetId: string; weights: KbTargetExperienceWeights }> = []
  for (const tid of normalizedTargets) {
    const w = calMap.get(tid)
    if (w) targetCalibrations.push({ targetId: tid, weights: w })
  }

  return { card, targetCalibrations }
}
