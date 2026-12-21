/**
 * 项目管理模块共享类型、视觉常量与纯函数工具（Phase 13 模块化拆分）。
 */
import type { MilestoneParams, ProjectLeadMeta } from '@/lib/projects/constants'
import type { ProjectGeniusMeta } from '@/lib/projects/service'

export type ProjectViewMode = 'kanban' | 'list' | 'gantt' | 'workload' | 'analytics'
export type DetailTabKey = 'genius' | 'constructs' | 'milestones' | 'deliverables' | 'timeline'

export interface ProjectSummary {
  id: string
  code: string
  name: string
  clientOrg: string | null
  clientContact: string | null
  owner: string | null
  stage: string
  priority: string
  methodGoal: string | null
  targetIds: string[]
  jobIds: string[]
  sampleNames?: string[]
  latestActivitySummary?: string | null
  batchReportId: string | null
  summary: string | null
  startDate: string | null
  dueDate: string | null
  deliveredAt: string | null
  geniusServiceId?: string | null
  geniusOrderId?: string | null
  geniusCode?: string | null
  geniusMeta?: ProjectGeniusMeta | null
  leadMeta?: ProjectLeadMeta | null
  geniusLastSyncedAt?: string | null
  hasBlockedMilestone?: boolean
  latestMilestoneFailed?: boolean
  latestMilestoneAt?: string | null
  unreadChanges?: number
  shareToken?: string | null
  hasSharePasscode?: boolean
  shareExpiresAt?: string | null
  createdAt?: string
  updatedAt: string
  _count: { constructs: number; milestones: number; deliverables: number; activities: number }
}

export interface ProjectConstructRow {
  id: string
  name: string
  targetId: string | null
  range: string | null
  mutation: string | null
  vector: string | null
  tag: string | null
  host: string | null
  status: string
  expressionLevel: string | null
  solubility: string | null
  sequence?: string | null
  notes: string | null
}

export interface ProjectMilestoneRow {
  id: string
  stage: string
  title: string
  status: string
  owner: string | null
  params: MilestoneParams
  notes: string | null
  lessonsLearned: string | null
  recordedAt: string | null
}

export interface ProjectDeliverableRow {
  id: string
  kind: string
  title: string
  version: string | null
  status: string
  fileRef: string | null
  notes: string | null
  deliveredAt: string | null
}

export interface ProjectActivityRow {
  id: string
  action: string
  detail: string
  actor: string | null
  createdAt: string
}

export interface LinkedJobRow {
  id: string
  title: string | null
  uniprotId: string | null
  mode: string
  status: string
  createdAt: string
  proteinName?: string | null
  overallScore?: number | null
  overallRating?: string | null
  cryoemScore?: number | null
  xrayScore?: number | null
  directPdbCount?: number | null
  coverage?: string | null
}

export interface ProjectDetail extends ProjectSummary {
  constructs: ProjectConstructRow[]
  milestones: ProjectMilestoneRow[]
  deliverables: ProjectDeliverableRow[]
  activities: ProjectActivityRow[]
  linkedJobs: LinkedJobRow[]
}

export interface AvailableJobOption {
  id: string
  title: string
  uniprotId: string | null
  proteinName: string | null
  status: string
  createdAt: string
}

export const KANBAN_GROUPS = [
  { key: '意向线索', label: '意向线索 · 商机', stages: ['lead'], accent: 'border-amber-500/30 bg-amber-500/[0.04]' },
  { key: '评估立项', label: '评估与立项', stages: ['evaluating', 'contracted'], accent: 'border-indigo-500/30 bg-indigo-500/[0.04]' },
  { key: '实验执行', label: '构建 · 表达 · 纯化 · 解析', stages: ['construct_design', 'expression', 'purification', 'cryoem_grid', 'data_collection', 'structure_solved'], accent: 'border-teal-500/30 bg-teal-500/[0.04]' },
  { key: '结果交付', label: '已交付结题 / 暂停', stages: ['delivered', 'paused'], accent: 'border-emerald-500/30 bg-emerald-500/[0.04]' },
] as const

export const STAGE_BADGE: Record<string, string> = {
  lead: 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  evaluating: 'border-indigo-500/35 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300',
  contracted: 'border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-300',
  construct_design: 'border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-300',
  expression: 'border-cyan-500/30 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300',
  purification: 'border-teal-500/30 bg-teal-500/10 text-teal-700 dark:text-teal-300',
  cryoem_grid: 'border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300',
  data_collection: 'border-purple-500/30 bg-purple-500/10 text-purple-700 dark:text-purple-300',
  structure_solved: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  delivered: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  paused: 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300',
}

export const CONSTRUCT_CLS: Record<string, string> = {
  selected: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  dropped: 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300 line-through',
  screening: 'border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300',
  purifying: 'border-teal-500/30 bg-teal-500/10 text-teal-700 dark:text-teal-300',
  expressing: 'border-cyan-500/30 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300',
  cloning: 'border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-300',
  designing: 'border-border bg-muted/50 text-muted-foreground',
}

export const MSTATUS_CLS: Record<string, string> = {
  succeeded: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  failed: 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300',
  blocked: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  in_progress: 'border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-300',
  planned: 'border-border bg-muted/50 text-muted-foreground',
}

export function isProjectAllDelivered(p: Pick<ProjectSummary, 'stage' | 'deliveredAt' | 'geniusMeta'>): boolean {
  if (p.stage === 'delivered' || Boolean(p.deliveredAt)) return true
  const svcs = p.geniusMeta?.services ?? []
  if (svcs.length === 0) return false
  const allNodes = svcs.flatMap(s => s.nodes ?? [])
  if (allNodes.length > 0) {
    return allNodes.every(
      n => Boolean(n.actualDeliveredDate) || ['completed', 'done', 'delivered'].includes((n.status || '').toLowerCase()),
    )
  }
  return svcs.every(
    s => ['completed', 'done', 'delivered'].includes((s.status || '').toLowerCase()),
  )
}

export function isLinkableRef(ref: string | null | undefined): boolean {
  if (!ref) return false
  return ref.startsWith('/api/projects/') || ref.startsWith('/?') || ref.startsWith('/eval?') || /^https?:\/\//i.test(ref)
}
