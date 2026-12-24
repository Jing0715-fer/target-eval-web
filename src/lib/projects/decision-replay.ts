/**
 * Phase 18 — Project Decision Replay（项目因果时间轴与一键决策回放）纯逻辑引擎
 *
 * 将分散在评估作业、构建体表、里程碑、湿实验回流（KbChunk）、LIMS 告警与交付物中的记录，
 * 自动串联为按时间排序的「预测 → 受阻 → 参数切换/救援 → 突破 → 交付」因果决策链，
 * 并生成 30 秒交接摘要与可一键脱敏导出的 Markdown 复盘文档。
 */
import type { MilestoneParams } from './constants'

export type ReplayNodeKind =
  | 'eval_prediction'
  | 'construct_decision'
  | 'lims_alert'
  | 'blocker'
  | 'rescue'
  | 'breakthrough'
  | 'delivery'

export interface ReplayParameterPivot {
  field: 'host' | 'detergent' | 'buffer' | 'gridType'
  fieldLabel: string
  from: string
  to: string
  atDate: string
  nodeId: string
}

export interface DecisionReplayNode {
  id: string
  date: string // YYYY-MM-DD
  sortKey: number
  kind: ReplayNodeKind
  kindLabel: string
  stage: string
  title: string
  summary: string
  details: string[]
  isTurningPoint: boolean
  pivots: string[]
  resolutionA: number | null
  owner: string | null
  source: 'eval_job' | 'construct' | 'milestone' | 'outcome' | 'lims' | 'deliverable'
}

export interface DecisionReplayInput {
  id: string
  code: string
  geniusCode?: string | null
  name: string
  stage: string
  owner?: string | null
  methodGoal?: string | null
  targetIds: string[]
  linkedJobs: Array<{
    id: string
    title: string | null
    uniprotId: string | null
    status: string
    createdAt: string
    overallScore?: number | null
    cryoemScore?: number | null
    xrayScore?: number | null
    overallRating?: string | null
  }>
  constructs: Array<{
    id: string
    name: string
    host: string | null
    vector: string | null
    mutation: string | null
    status: string
    expressionLevel: string | null
    solubility: string | null
    notes: string | null
    updatedAt?: string
    createdAt?: string
  }>
  milestones: Array<{
    id: string
    stage: string
    title: string
    status: string
    owner: string | null
    params: MilestoneParams
    notes: string | null
    lessonsLearned: string | null
    recordedAt: string | null
    createdAt?: string
  }>
  deliverables: Array<{
    id: string
    kind: string
    title: string
    version: string | null
    status: string
    notes: string | null
    deliveredAt: string | null
    createdAt?: string
  }>
  outcomeChunks?: Array<{
    id: string
    title: string
    content: string
    meta: Record<string, unknown>
    updatedAt: string
  }>
  limsAlerts?: Array<{
    id: string
    kind: string
    severity: string
    title: string
    detail?: string
    detectedAt?: string
  }>
}

export interface ProjectDecisionReplay {
  projectId: string
  projectCode: string
  projectName: string
  stage: string
  methodGoal: string | null
  targetIds: string[]
  generatedAt: string
  stats: {
    totalNodes: number
    turningPointsCount: number
    blockerCount: number
    rescueCount: number
    breakthroughCount: number
    pivotCount: number
    bestResolutionA: number | null
  }
  parameterPivots: ReplayParameterPivot[]
  handoverBrief: string
  nodes: DecisionReplayNode[]
}

const KIND_LABELS: Record<ReplayNodeKind, string> = {
  eval_prediction: '评估预测',
  construct_decision: '构建体决策',
  lims_alert: 'LIMS 预警',
  blocker: '阶段受阻',
  rescue: '救援 / 切换',
  breakthrough: '关键突破',
  delivery: '成果交付',
}

function toIsoDate(raw: string | null | undefined, fallback = '1970-01-01'): string {
  if (!raw) return fallback
  const trimmed = raw.trim()
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return trimmed.slice(0, 10)
  const parsed = Date.parse(trimmed)
  if (Number.isFinite(parsed)) return new Date(parsed).toISOString().slice(0, 10)
  return fallback
}

function toSortKey(raw: string | null | undefined, tieBreaker: number): number {
  const iso = toIsoDate(raw, '')
  const ts = iso ? Date.parse(iso) : 0
  return (Number.isFinite(ts) ? ts : 0) + tieBreaker
}

function sanitizeClientText(text: string): string {
  return text
    .replace(/local-dir:\/\/[^\s)）]+/gi, '[内部目录已脱敏]')
    .replace(/[A-Za-z]:\\[^\s)）]+/g, '[内部路径已脱敏]')
    .replace(/\\\\[^\s)）]+/g, '[内部共享路径已脱敏]')
    .trim()
}

function parseResolution(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val) && val >= 0.8 && val <= 25) return val
  if (typeof val === 'string') {
    const n = Number.parseFloat(val)
    if (Number.isFinite(n) && n >= 0.8 && n <= 25) return n
  }
  return null
}

/**
 * 构建单个项目的因果决策回放时间轴与 30 秒交接摘要。
 */
export function buildProjectDecisionReplay(
  input: DecisionReplayInput,
  opts?: { generatedAt?: string },
): ProjectDecisionReplay {
  const generatedAt = opts?.generatedAt ?? new Date().toISOString()
  const projectCode = input.geniusCode || input.code
  const nodes: DecisionReplayNode[] = []
  let seq = 0

  // 1. 评估预测节点
  for (const job of input.linkedJobs) {
    if (job.status !== 'done') continue
    const scoreParts: string[] = []
    if (typeof job.overallScore === 'number') scoreParts.push(`综合 ${job.overallScore} 分`)
    if (typeof job.cryoemScore === 'number') scoreParts.push(`Cryo-EM ${job.cryoemScore} 分`)
    if (typeof job.xrayScore === 'number') scoreParts.push(`X-ray ${job.xrayScore} 分`)
    const summary =
      scoreParts.length > 0
        ? `立项可行性评估完成（${scoreParts.join(' · ')}）${job.overallRating ? `，评级：${job.overallRating}` : ''}`
        : `完成靶点可行性评估：${job.title || job.uniprotId || job.id}`

    nodes.push({
      id: `eval:${job.id}`,
      date: toIsoDate(job.createdAt),
      sortKey: toSortKey(job.createdAt, seq++),
      kind: 'eval_prediction',
      kindLabel: KIND_LABELS.eval_prediction,
      stage: 'evaluating',
      title: `靶点评估 · ${job.uniprotId || job.title || '立项预测'}`,
      summary,
      details: job.title ? [`评估对象：${job.title}`] : [],
      isTurningPoint: false,
      pivots: [],
      resolutionA: null,
      owner: null,
      source: 'eval_job',
    })
  }

  // 2. 构建体关键优选 / 淘汰决策节点
  for (const c of input.constructs) {
    if (!['preferred', 'validated', 'eliminated', 'failed'].includes(c.status)) continue
    const isRejected = c.status === 'eliminated' || c.status === 'failed'
    const tags = [c.host, c.vector, c.mutation].filter(Boolean)
    const detailLines: string[] = []
    if (tags.length > 0) detailLines.push(`条件：${tags.join(' · ')}`)
    if (c.expressionLevel || c.solubility) {
      detailLines.push(`表达/可溶性：${[c.expressionLevel, c.solubility].filter(Boolean).join(' / ')}`)
    }
    if (c.notes) detailLines.push(c.notes.trim().slice(0, 160))

    const refDate = c.updatedAt || c.createdAt || generatedAt
    nodes.push({
      id: `construct:${c.id}`,
      date: toIsoDate(refDate),
      sortKey: toSortKey(refDate, 100 + seq++),
      kind: isRejected ? 'blocker' : 'construct_decision',
      kindLabel: isRejected ? '构建体淘汰' : KIND_LABELS.construct_decision,
      stage: 'construct_design',
      title: `${isRejected ? '淘汰构建体' : '优选构建体'} · ${c.name}`,
      summary: isRejected
        ? `构建体 ${c.name} 因表达或稳定性不达标被淘汰`
        : `确立 ${c.name} 为优选推进构建体${c.host ? `（宿主 ${c.host}）` : ''}`,
      details: detailLines,
      isTurningPoint: isRejected || c.status === 'preferred',
      pivots: [],
      resolutionA: null,
      owner: null,
      source: 'construct',
    })
  }

  // 3. 里程碑节点（按时间排序后自动检测宿主/去垢剂/缓冲液/载网参数切换）
  const sortedMilestones = [...input.milestones].sort(
    (a, b) => toSortKey(a.recordedAt || a.createdAt, 0) - toSortKey(b.recordedAt || b.createdAt, 0),
  )

  const parameterPivots: ReplayParameterPivot[] = []
  const prevParamState: Partial<Record<'host' | 'detergent' | 'buffer' | 'gridType', string>> = {}
  const paramFieldLabels: Record<'host' | 'detergent' | 'buffer' | 'gridType', string> = {
    host: '表达宿主',
    detergent: '去垢剂/膜体系',
    buffer: '缓冲液',
    gridType: '载网型号',
  }

  let sawBlocker = false
  for (const m of sortedMilestones) {
    const mDate = toIsoDate(m.recordedAt || m.createdAt || generatedAt)
    const nodeId = `milestone:${m.id}`
    const params = m.params ?? {}
    const resA = parseResolution(params.resolutionA)
    const nodePivots: string[] = []

    for (const field of ['host', 'detergent', 'buffer', 'gridType'] as const) {
      const val = typeof params[field] === 'string' ? params[field]!.trim() : ''
      if (!val) continue
      const prev = prevParamState[field]
      if (prev && prev.toLowerCase() !== val.toLowerCase()) {
        const pivotText = `${paramFieldLabels[field]}：${prev} → ${val}`
        nodePivots.push(pivotText)
        parameterPivots.push({
          field,
          fieldLabel: paramFieldLabels[field],
          from: prev,
          to: val,
          atDate: mDate,
          nodeId,
        })
      }
      prevParamState[field] = val
    }

    const isFailed = m.status === 'failed' || m.status === 'blocked'
    const isSucceeded = m.status === 'succeeded'
    const hasRescueHint =
      nodePivots.length > 0 ||
      /救援|切换|更换|优化|调整|rescue|switch/i.test(`${m.title} ${m.lessonsLearned ?? ''} ${m.notes ?? ''}`)

    let kind: ReplayNodeKind = 'rescue'
    if (isFailed) {
      kind = 'blocker'
      sawBlocker = true
    } else if (isSucceeded && (resA !== null || m.stage === 'structure_solved' || m.stage === 'data_collection' || sawBlocker)) {
      kind = 'breakthrough'
    } else if (hasRescueHint) {
      kind = 'rescue'
    } else if (isSucceeded) {
      kind = 'breakthrough'
    }

    const details: string[] = []
    const paramSummary = [
      params.host ? `宿主 ${params.host}` : null,
      params.detergent ? `去垢剂 ${params.detergent}` : null,
      params.gridType ? `载网 ${params.gridType}` : null,
      typeof params.yieldMgPerL === 'number' ? `产率 ${params.yieldMgPerL} mg/L` : null,
      resA !== null ? `分辨率 ${resA} Å` : null,
    ].filter(Boolean)
    if (paramSummary.length > 0) details.push(`实验参数：${paramSummary.join(' · ')}`)
    if (m.lessonsLearned?.trim()) details.push(`复盘/应对：${m.lessonsLearned.trim().slice(0, 180)}`)
    else if (m.notes?.trim()) details.push(m.notes.trim().slice(0, 180))

    nodes.push({
      id: nodeId,
      date: mDate,
      sortKey: toSortKey(m.recordedAt || m.createdAt || generatedAt, 200 + seq++),
      kind,
      kindLabel: KIND_LABELS[kind],
      stage: m.stage,
      title: m.title,
      summary:
        nodePivots.length > 0
          ? `触发条件切换（${nodePivots.join('；')}）`
          : m.lessonsLearned?.trim().slice(0, 120) ||
            m.notes?.trim().slice(0, 120) ||
            `${m.title}（${m.status}）`,
      details,
      isTurningPoint: isFailed || nodePivots.length > 0 || kind === 'breakthrough',
      pivots: nodePivots,
      resolutionA: resA,
      owner: m.owner,
      source: 'milestone',
    })
  }

  // 4. LIMS 风险预警节点
  for (const alert of input.limsAlerts ?? []) {
    const aDate = toIsoDate(alert.detectedAt || generatedAt)
    nodes.push({
      id: `lims:${alert.id}`,
      date: aDate,
      sortKey: toSortKey(alert.detectedAt || generatedAt, 300 + seq++),
      kind: 'lims_alert',
      kindLabel: KIND_LABELS.lims_alert,
      stage: input.stage,
      title: alert.title,
      summary: alert.detail?.slice(0, 140) || alert.title,
      details: [],
      isTurningPoint: alert.severity === 'high',
      pivots: [],
      resolutionA: null,
      owner: null,
      source: 'lims',
    })
  }

  // 5. 工具链回推 / 湿实验回流节点（仅补充带 sourceSystem 或高价值分辨率记录，避免与里程碑重复）
  for (const c of input.outcomeChunks ?? []) {
    const src = typeof c.meta?.sourceSystem === 'string' ? c.meta.sourceSystem : null
    const resA = parseResolution(c.meta?.finalResolutionA)
    const verdict = typeof c.meta?.verdict === 'string' ? c.meta.verdict : null
    if (!src && resA === null) continue
    const kind: ReplayNodeKind =
      verdict === 'failed' || verdict === 'blocked' ? 'blocker' : 'breakthrough'
    nodes.push({
      id: `outcome:${c.id}`,
      date: toIsoDate(c.updatedAt),
      sortKey: toSortKey(c.updatedAt, 400 + seq++),
      kind,
      kindLabel: src ? `工具链回推(${src})` : KIND_LABELS[kind],
      stage: typeof c.meta?.stage === 'string' ? c.meta.stage : 'cryo_screen',
      title: c.title,
      summary: resA !== null ? `实测分辨率达到 ${resA} Å（${verdict ?? 'recorded'}）` : c.title,
      details: [],
      isTurningPoint: true,
      pivots: [],
      resolutionA: resA,
      owner: src ? `集成:${src}` : null,
      source: 'outcome',
    })
  }

  // 6. 交付节点
  for (const d of input.deliverables) {
    if (!['delivered', 'approved', 'final'].includes(d.status)) continue
    const dDate = toIsoDate(d.deliveredAt || d.createdAt || generatedAt)
    nodes.push({
      id: `deliverable:${d.id}`,
      date: dDate,
      sortKey: toSortKey(d.deliveredAt || d.createdAt || generatedAt, 500 + seq++),
      kind: 'delivery',
      kindLabel: KIND_LABELS.delivery,
      stage: 'delivered',
      title: `交付 · ${d.title}${d.version ? ` (${d.version})` : ''}`,
      summary: d.notes?.trim().slice(0, 140) || `完成关键交付物 ${d.title}`,
      details: [],
      isTurningPoint: true,
      pivots: [],
      resolutionA: null,
      owner: null,
      source: 'deliverable',
    })
  }

  nodes.sort((a, b) => a.sortKey - b.sortKey)

  const blockerCount = nodes.filter(n => n.kind === 'blocker' || n.kind === 'lims_alert').length
  const rescueCount = nodes.filter(n => n.kind === 'rescue').length
  const breakthroughCount = nodes.filter(n => n.kind === 'breakthrough').length
  const turningPointsCount = nodes.filter(n => n.isTurningPoint).length
  const allRes = nodes.map(n => n.resolutionA).filter((v): v is number => v !== null)
  const bestResolutionA = allRes.length > 0 ? Math.min(...allRes) : null

  const briefParts: string[] = [
    `项目 ${projectCode}（${input.name}）共沉淀 ${nodes.length} 个决策节点（${turningPointsCount} 个关键转折）。`,
  ]
  if (blockerCount > 0 || parameterPivots.length > 0) {
    const pivotPreview = parameterPivots
      .slice(0, 2)
      .map(p => `${p.fieldLabel} ${p.from} → ${p.to}`)
      .join('、')
    briefParts.push(
      `执行期间共经历 ${blockerCount} 次受阻/预警` +
        (pivotPreview ? `，关键条件切换包括：${pivotPreview}。` : '。'),
    )
  }
  if (bestResolutionA !== null) {
    briefParts.push(`目前已达最佳实测分辨率 ${bestResolutionA} Å。`)
  } else if (breakthroughCount > 0) {
    briefParts.push(`已取得 ${breakthroughCount} 项阶段突破，当前处于 ${input.stage} 阶段。`)
  }

  return {
    projectId: input.id,
    projectCode,
    projectName: input.name,
    stage: input.stage,
    methodGoal: input.methodGoal ?? null,
    targetIds: input.targetIds,
    generatedAt,
    stats: {
      totalNodes: nodes.length,
      turningPointsCount,
      blockerCount,
      rescueCount,
      breakthroughCount,
      pivotCount: parameterPivots.length,
      bestResolutionA,
    },
    parameterPivots,
    handoverBrief: briefParts.join(''),
    nodes,
  }
}

/**
 * 导出项目决策回放 Markdown（支持 clientSafe 客户脱敏版，自动隐藏内部负责人与内网路径）。
 */
export function decisionReplayToMarkdown(
  replay: ProjectDecisionReplay,
  opts?: { clientSafe?: boolean },
): string {
  const clientSafe = Boolean(opts?.clientSafe)
  const lines: string[] = [
    `# 项目决策回放 · ${replay.projectCode}（${replay.projectName}）`,
    '',
    `- **版本模式**：${clientSafe ? '客户脱敏版' : '内部交接版'}`,
    `- **技术路线**：${replay.methodGoal || '未标明'} | **当前阶段**：${replay.stage}`,
    ...(replay.targetIds.length > 0 ? [`- **关联靶点**：${replay.targetIds.join(', ')}`] : []),
    `- **30 秒交接摘要**：${clientSafe ? sanitizeClientText(replay.handoverBrief) : replay.handoverBrief}`,
    '',
  ]

  if (replay.parameterPivots.length > 0) {
    lines.push('## 关键实验条件切换', '')
    for (const p of replay.parameterPivots) {
      lines.push(`- \`${p.atDate}\` **${p.fieldLabel}**：${p.from} → ${p.to}`)
    }
    lines.push('')
  }

  lines.push('## 因果决策时间轴', '')
  for (const n of replay.nodes) {
    const ownerSuffix = !clientSafe && n.owner ? ` · 负责：${n.owner}` : ''
    const resSuffix = n.resolutionA !== null ? ` · **${n.resolutionA} Å**` : ''
    const summaryText = clientSafe ? sanitizeClientText(n.summary) : n.summary
    lines.push(`- **${n.date}** [${n.kindLabel}] **${n.title}**${resSuffix}${ownerSuffix}`)
    lines.push(`  - ${summaryText}`)
    for (const d of n.details) {
      lines.push(`  - ${clientSafe ? sanitizeClientText(d) : d}`)
    }
  }

  return lines.join('\n')
}
