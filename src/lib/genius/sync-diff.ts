/**
 * Genius LIMS 增量同步差异预检引擎（Dry-Run Diff）。
 *
 * 在不写入数据库的前提下，拉取远端 Genius 研发项目（ep:<id>）或实验服务单的最新数据，
 * 与本地项目当前状态进行逐字段、逐条目比对，输出：
 * - 字段级差异（待回填 fill / 阶段推进 advance / 本地冲突 conflict）
 * - 新增靶点 UniProt ID、构建体/样品、实验动态里程碑、交付物/报告清单
 */
import { STAGE_MAP } from '@/lib/projects/constants'
import { getProjectDetail } from '@/lib/projects/service'
import {
  fetchGeniusExperimentProjectBundle,
  fetchGeniusServiceBundle,
  type GeniusConnConfig,
  type GeniusServiceBundle,
} from './client'

export type GeniusSyncFieldKey =
  | 'stage'
  | 'owner'
  | 'clientOrg'
  | 'clientContact'
  | 'startDate'
  | 'dueDate'

export const ALLOWED_SYNC_FIELDS: ReadonlySet<GeniusSyncFieldKey> = new Set([
  'stage',
  'owner',
  'clientOrg',
  'clientContact',
  'startDate',
  'dueDate',
])

export interface GeniusFieldDiff {
  field: GeniusSyncFieldKey
  label: string
  localValue: string | null
  remoteValue: string | null
  localDisplay: string
  remoteDisplay: string
  kind: 'fill' | 'conflict' | 'advance'
  defaultApply: boolean
}

export interface GeniusNewConstructItem {
  name: string
  targetId?: string
  host?: string
  vector?: string
  source: string
}

export interface GeniusNewMilestoneItem {
  title: string
  stage: string
  owner?: string
  recordedAt?: string
  source: 'prep' | 'feed'
}

export interface GeniusNewDeliverableItem {
  title: string
  version: string
  status: string
  kind: string
  source: 'node' | 'report'
}

export interface GeniusSyncDiff {
  projectId: string
  projectCode: string
  projectName: string
  geniusCode: string
  bindingKind: 'experiment_project' | 'service'
  checkedAt: string
  fieldChanges: GeniusFieldDiff[]
  newTargets: string[]
  newConstructs: GeniusNewConstructItem[]
  newMilestones: GeniusNewMilestoneItem[]
  newDeliverables: GeniusNewDeliverableItem[]
  summary: {
    conflictCount: number
    fillCount: number
    advanceCount: number
    totalNewItems: number
    newReportCount: number
    hasChanges: boolean
  }
}

const FIELD_LABELS: Record<GeniusSyncFieldKey, string> = {
  stage: '项目阶段',
  owner: '负责人',
  clientOrg: '客户单位',
  clientContact: '客户联系人',
  startDate: '开始日期',
  dueDate: '计划交付日',
}

function normVal(v: string | null | undefined): string {
  return (v ?? '').trim()
}

export function compareTextField(
  field: Exclude<GeniusSyncFieldKey, 'stage'>,
  localRaw: string | null | undefined,
  remoteRaw: string | null | undefined,
): GeniusFieldDiff | null {
  const local = normVal(localRaw)
  const remote = normVal(remoteRaw)
  if (!remote || local === remote) return null
  const isFill = !local
  return {
    field,
    label: FIELD_LABELS[field],
    localValue: local || null,
    remoteValue: remote,
    localDisplay: local || '（空）',
    remoteDisplay: remote,
    kind: isFill ? 'fill' : 'conflict',
    defaultApply: isFill,
  }
}

export function compareStageField(localStage: string, remoteStage: string): GeniusFieldDiff | null {
  if (!remoteStage || localStage === remoteStage) return null
  const curProg = STAGE_MAP[localStage]?.progress ?? 0
  const nextProg = STAGE_MAP[remoteStage]?.progress ?? 0
  const isForwardAdvance =
    nextProg > curProg && localStage !== 'paused' && localStage !== 'delivered'
  return {
    field: 'stage',
    label: FIELD_LABELS.stage,
    localValue: localStage,
    remoteValue: remoteStage,
    localDisplay: STAGE_MAP[localStage]?.label || localStage,
    remoteDisplay: STAGE_MAP[remoteStage]?.label || remoteStage,
    kind: isForwardAdvance ? 'advance' : 'conflict',
    defaultApply: isForwardAdvance,
  }
}

function collectServiceBundleAdditions(
  bundle: GeniusServiceBundle,
  state: {
    existingMilestoneTitles: Set<string>
    existingMilestoneKeys: Set<string>
    existingDelivKeys: Set<string>
    existingConstructNames: Set<string>
  },
  out: {
    newConstructs: GeniusNewConstructItem[]
    newMilestones: GeniusNewMilestoneItem[]
    newDeliverables: GeniusNewDeliverableItem[]
  },
) {
  // 1) 样品准备里程碑
  if (bundle.preparationSummary) {
    const prepTitle = `[Genius] 样品准备与制样信息 (${bundle.code})`
    if (!state.existingMilestoneTitles.has(prepTitle)) {
      state.existingMilestoneTitles.add(prepTitle)
      out.newMilestones.push({
        title: prepTitle,
        stage: STAGE_MAP[bundle.suggestedStage]?.label || bundle.suggestedStage,
        owner: bundle.owner || 'Genius LIMS',
        source: 'prep',
      })
    }
  }

  // 2) 样品 → 构建体
  for (const sm of bundle.samples.slice(0, 8)) {
    const cname = sm.sampleName || sm.sampleCode
    if (!cname || state.existingConstructNames.has(cname.toLowerCase())) continue
    state.existingConstructNames.add(cname.toLowerCase())
    out.newConstructs.push({
      name: cname,
      source: `样品制备 (${bundle.code})`,
    })
  }

  // 3) 节点交付物
  for (const node of bundle.nodes) {
    for (const nd of node.deliverables) {
      const delivTitle = `[Genius 节点] ${nd.name}${bundle.code ? ` (${bundle.code})` : ''}`
      const key = `${delivTitle}|v1.0`
      if (state.existingDelivKeys.has(key)) continue
      state.existingDelivKeys.add(key)
      const stLower = nd.status.toLowerCase()
      const status = ['submitted', 'delivered', 'completed', 'approved'].includes(stLower)
        ? 'delivered'
        : stLower === 'working'
          ? 'ready'
          : 'planned'
      const kind = /报告|report/i.test(nd.name)
        ? 'final_report'
        : /载网|grid|数据|raw/i.test(nd.name)
          ? 'raw_em_data'
          : 'protein_qc'
      out.newDeliverables.push({
        title: delivTitle,
        version: 'v1.0',
        status,
        kind,
        source: 'node',
      })
    }
  }

  // 4) 实验动态 feeds
  for (const feed of bundle.feeds.slice(0, 15)) {
    const title = `[Genius] ${feed.message.slice(0, 64)}`
    const key = `${title}|${feed.createdAt || ''}`
    if (state.existingMilestoneKeys.has(key)) continue
    state.existingMilestoneKeys.add(key)
    out.newMilestones.push({
      title,
      stage: STAGE_MAP[bundle.suggestedStage]?.label || bundle.suggestedStage,
      owner: feed.actor || bundle.owner || 'Genius LIMS',
      recordedAt: feed.createdAt || undefined,
      source: 'feed',
    })
  }

  // 5) 交付报告
  for (const rep of bundle.reports.slice(0, 15)) {
    const delivTitle = `[Genius] ${rep.title}`
    const key = `${delivTitle}|${rep.version}`
    if (state.existingDelivKeys.has(key)) continue
    state.existingDelivKeys.add(key)
    const kind = /final|终版|结题/i.test(`${rep.reportType} ${rep.title}`)
      ? 'final_report'
      : /raw|原始/i.test(`${rep.reportType} ${rep.title}`)
        ? 'raw_em_data'
        : 'protein_qc'
    out.newDeliverables.push({
      title: delivTitle,
      version: rep.version,
      status: /deliver|complet/i.test(rep.status) ? 'delivered' : 'ready',
      kind,
      source: 'report',
    })
  }
}

/** 计算已绑定 Genius 项目与远端最新状态之间的增量差异（纯只读，不修改数据库） */
export async function computeGeniusSyncDiff(
  projectId: string,
  creds: GeniusConnConfig,
): Promise<GeniusSyncDiff> {
  const existing = await getProjectDetail(projectId)
  if (!existing) throw new Error('目标项目不存在')

  const rawServiceId = existing.geniusServiceId?.trim() || ''
  if (!rawServiceId) throw new Error('该项目尚未绑定 Genius LIMS 项目或服务')

  const state = {
    existingMilestoneTitles: new Set(existing.milestones.map(m => m.title)),
    existingMilestoneKeys: new Set(existing.milestones.map(m => `${m.title}|${m.recordedAt || ''}`)),
    existingDelivKeys: new Set(existing.deliverables.map(d => `${d.title}|${d.version || ''}`)),
    existingConstructNames: new Set(existing.constructs.map(c => c.name.trim().toLowerCase())),
  }
  const existingTargets = new Set(existing.targetIds.map(t => t.trim().toUpperCase()))

  const fieldChanges: GeniusFieldDiff[] = []
  const newTargets: string[] = []
  const newConstructs: GeniusNewConstructItem[] = []
  const newMilestones: GeniusNewMilestoneItem[] = []
  const newDeliverables: GeniusNewDeliverableItem[] = []

  let bindingKind: 'experiment_project' | 'service' = 'service'
  let geniusCode = existing.geniusCode || rawServiceId

  if (rawServiceId.startsWith('ep:')) {
    bindingKind = 'experiment_project'
    const epId = rawServiceId.slice(3)
    const epBundle = await fetchGeniusExperimentProjectBundle(creds, epId)
    geniusCode = epBundle.code || geniusCode

    // 靶点 & 构建体
    for (const t of epBundle.targets) {
      if (t.uniprotId && !existingTargets.has(t.uniprotId.toUpperCase())) {
        existingTargets.add(t.uniprotId.toUpperCase())
        newTargets.push(t.uniprotId.toUpperCase())
      }
      const cname = t.name || t.uniprotId
      if (cname && !state.existingConstructNames.has(cname.toLowerCase())) {
        state.existingConstructNames.add(cname.toLowerCase())
        newConstructs.push({
          name: cname,
          targetId: t.uniprotId || undefined,
          host: t.expressionSystem || undefined,
          vector: t.expressionVector || undefined,
          source: `研发项目靶点 (${epBundle.code})`,
        })
      }
    }

    for (const sb of epBundle.serviceBundles) {
      collectServiceBundleAdditions(sb, state, { newConstructs, newMilestones, newDeliverables })
    }

    const remoteOwner = epBundle.scientistNames[0] || epBundle.creatorName || null
    const remoteClientOrg = epBundle.customerOrg || (epBundle.businessType === 'self_developed' ? '内部自研' : null)
    const remoteClientContact = epBundle.customerName || null
    const allEpNodes = epBundle.serviceBundles.flatMap(sb => sb.nodes)
    const remoteStartDate = allEpNodes.map(n => n.plannedStartDate).filter(Boolean).sort()[0] || epBundle.startDate || null
    const remoteDueDate = allEpNodes.map(n => n.plannedDueDate).filter(Boolean).sort().reverse()[0] || epBundle.endDate || null

    for (const diff of [
      compareStageField(existing.stage, epBundle.suggestedStage),
      compareTextField('owner', existing.owner, remoteOwner),
      compareTextField('clientOrg', existing.clientOrg, remoteClientOrg),
      compareTextField('clientContact', existing.clientContact, remoteClientContact),
      compareTextField('startDate', existing.startDate, remoteStartDate),
      compareTextField('dueDate', existing.dueDate, remoteDueDate),
    ]) {
      if (diff) fieldChanges.push(diff)
    }
  } else {
    const orderId = existing.geniusOrderId?.trim() || ''
    const bundle = await fetchGeniusServiceBundle(creds, rawServiceId, orderId, {
      code: existing.geniusCode || undefined,
      name: existing.name,
      customer: existing.clientOrg || undefined,
      contactName: existing.clientContact || undefined,
      owner: existing.owner || undefined,
    })
    geniusCode = bundle.code || geniusCode

    collectServiceBundleAdditions(bundle, state, { newConstructs, newMilestones, newDeliverables })

    const remoteStartDate = bundle.nodes.map(n => n.plannedStartDate).filter(Boolean).sort()[0] || bundle.contract?.signDateStart || null
    const remoteDueDate = bundle.nodes.map(n => n.plannedDueDate).filter(Boolean).sort().reverse()[0] || null

    for (const diff of [
      compareStageField(existing.stage, bundle.suggestedStage),
      compareTextField('owner', existing.owner, bundle.owner),
      compareTextField('clientOrg', existing.clientOrg, bundle.customer),
      compareTextField('clientContact', existing.clientContact, bundle.contactName),
      compareTextField('startDate', existing.startDate, remoteStartDate),
      compareTextField('dueDate', existing.dueDate, remoteDueDate),
    ]) {
      if (diff) fieldChanges.push(diff)
    }
  }

  const conflictCount = fieldChanges.filter(f => f.kind === 'conflict').length
  const fillCount = fieldChanges.filter(f => f.kind === 'fill').length
  const advanceCount = fieldChanges.filter(f => f.kind === 'advance').length
  const totalNewItems =
    newTargets.length + newConstructs.length + newMilestones.length + newDeliverables.length
  const newReportCount = newDeliverables.filter(d => d.source === 'report').length

  return {
    projectId: existing.id,
    projectCode: existing.code,
    projectName: existing.name,
    geniusCode,
    bindingKind,
    checkedAt: new Date().toISOString(),
    fieldChanges,
    newTargets,
    newConstructs,
    newMilestones,
    newDeliverables,
    summary: {
      conflictCount,
      fillCount,
      advanceCount,
      totalNewItems,
      newReportCount,
      hasChanges: fieldChanges.length > 0 || totalNewItems > 0,
    },
  }
}
