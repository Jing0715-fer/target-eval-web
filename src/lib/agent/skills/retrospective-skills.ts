/**
 * P3-4 + P4-4：从历史项目复盘（ProjectMilestone.lessonsLearned + 实验参数）自动沉淀动态评估技能，
 * 并支持科学家通过人机共治审核台（置顶 / 屏蔽 / 修订教训文案）可控管理沉淀规则。
 *
 * 设计要点：
 * 1. 纯函数 `synthesizeRetrospectiveSkills` 可离线单测：按「置顶加权 > 同 UniProt / 靶点名 >
 *    膜蛋白去垢剂 / 复合物共表达 / 小分子量增重」匹配当前靶点，过滤已屏蔽（disabled）记录；
 * 2. 生成结构化 `AgentSkill`（ID 前缀 `retro-`），每条指令显式锚定 `[项目:CODE]`；
 * 3. 人机审核覆写持久化至 `db/cache/agent-skill-governance.json`（零 Prisma 迁移，原子写入）。
 */
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { db } from '@/lib/db'
import type { ScoreReviewInput } from '@/lib/eval/score-llm'
import type { AgentSkill } from '../types'

export interface RetrospectiveParams {
  constructRange?: string
  vector?: string
  host?: string
  buffer?: string
  detergent?: string
  yieldMgPerL?: number | string
  purityPct?: number | string
  gridType?: string
  resolutionA?: number | string
}

export interface RetrospectiveSourceRecord {
  milestoneId?: string
  projectCode: string
  projectName: string
  methodGoal?: string | null
  targetIds: string[]
  stage: string
  status: string
  title: string
  lessonsLearned?: string | null
  notes?: string | null
  params?: RetrospectiveParams | null
  /** P4-4 人机审核状态 */
  disabled?: boolean
  pinned?: boolean
  editedLesson?: string
}

export interface RetrospectiveSkillOverride {
  milestoneId: string
  disabled?: boolean
  pinned?: boolean
  editedLesson?: string
  updatedBy?: string
  updatedAt: string
}

const DEFAULT_GOVERNANCE_FILE = path.join(
  /* turbopackIgnore: true */ process.cwd(),
  'db',
  'cache',
  'agent-skill-governance.json',
)

const MEMBRANE_RE = /膜蛋白|跨膜|gpcr|ion\s*channel|离子通道|转运蛋白|transporter|ddm|lmng|gdn|chs|nanodisc|去垢剂|增溶|lcp/i
const COMPLEX_RE = /复合物|共表达|co-?express|亚基|异源|二聚|三聚|四聚|寡聚|fab|nanobody|纳米抗体|抗原/i
const SMALL_MW_RE = /小分子|增重|fab|nanobody|megabody|legobody|支架|scaffold|对齐困难|取向优势/i

function parseJsonArray(raw: string | null | undefined): string[] {
  if (!raw) return []
  try {
    const arr = JSON.parse(raw) as unknown
    return Array.isArray(arr) ? arr.map(v => String(v).trim()).filter(Boolean) : []
  } catch {
    return []
  }
}

function parseParams(raw: string | null | undefined): RetrospectiveParams | null {
  if (!raw) return null
  try {
    const obj = JSON.parse(raw) as unknown
    return obj && typeof obj === 'object' && !Array.isArray(obj) ? (obj as RetrospectiveParams) : null
  } catch {
    return null
  }
}

/** 读取本地人机审核覆写表（缺失或损坏时安全返回空映射） */
export async function loadSkillGovernanceMap(
  filePath = DEFAULT_GOVERNANCE_FILE,
): Promise<Record<string, RetrospectiveSkillOverride>> {
  try {
    const raw = await fs.readFile(/* turbopackIgnore: true */ filePath, 'utf-8')
    const parsed = JSON.parse(raw) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, RetrospectiveSkillOverride>
    }
    return {}
  } catch {
    return {}
  }
}

/** 保存单条复盘里程碑的置顶/屏蔽/修订教训文案 */
export async function saveSkillGovernanceOverride(
  patch: Omit<RetrospectiveSkillOverride, 'updatedAt'>,
  filePath = DEFAULT_GOVERNANCE_FILE,
): Promise<RetrospectiveSkillOverride> {
  const current = await loadSkillGovernanceMap(filePath)
  const prev = current[patch.milestoneId]
  const next: RetrospectiveSkillOverride = {
    milestoneId: patch.milestoneId,
    disabled: patch.disabled !== undefined ? patch.disabled : prev?.disabled ?? false,
    pinned: patch.pinned !== undefined ? patch.pinned : prev?.pinned ?? false,
    editedLesson:
      patch.editedLesson !== undefined
        ? patch.editedLesson.trim() || undefined
        : prev?.editedLesson,
    updatedBy: patch.updatedBy !== undefined ? patch.updatedBy : prev?.updatedBy,
    updatedAt: new Date().toISOString(),
  }
  current[patch.milestoneId] = next
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  await fs.writeFile(/* turbopackIgnore: true */ filePath, JSON.stringify(current, null, 2), 'utf-8')
  return next
}

function formatCompactLesson(r: RetrospectiveSourceRecord): string {
  const statusTag = r.pinned
    ? '置顶金标准'
    : r.status === 'failed' || r.status === 'blocked'
      ? '避坑/失败复盘'
      : r.status === 'succeeded'
        ? '成功突破'
        : '阶段记录'
  const paramBits: string[] = []
  if (r.params?.host) paramBits.push(`宿主 ${r.params.host}`)
  if (r.params?.detergent) paramBits.push(`去垢剂 ${r.params.detergent}`)
  if (r.params?.constructRange) paramBits.push(`构建体 ${r.params.constructRange}`)
  if (r.params?.yieldMgPerL != null && String(r.params.yieldMgPerL).trim()) {
    paramBits.push(`产量 ${r.params.yieldMgPerL} mg/L`)
  }
  if (r.params?.resolutionA != null && String(r.params.resolutionA).trim()) {
    paramBits.push(`分辨率 ${r.params.resolutionA} Å`)
  }
  const lessonBody = (
    r.editedLesson?.trim() ||
    r.lessonsLearned?.trim() ||
    r.notes?.trim() ||
    r.title
  )
    .replace(/\s+/g, ' ')
    .slice(0, 180)
  const paramSuffix = paramBits.length > 0 ? `（${paramBits.join('，')}）` : ''
  return `[项目:${r.projectCode}｜${statusTag}｜${r.stage}] ${lessonBody}${paramSuffix}`
}

/**
 * 纯函数：从历史复盘记录中按当前靶点特征合成 ≤ maxSkills 项动态评估技能。
 * 自动过滤 `disabled === true` 的记录，优先提升 `pinned === true` 的人工审核金标准。
 */
export function synthesizeRetrospectiveSkills(
  records: RetrospectiveSourceRecord[],
  input: ScoreReviewInput,
  maxSkills = 2,
): AgentSkill[] {
  if (!records.length || maxSkills <= 0) return []

  const uniprotUpper = input.uniprotId?.trim().toUpperCase() ?? ''
  const targetTokens = (input.targetName ?? '')
    .split(/[\s,/();-]+/)
    .map(t => t.trim().toLowerCase())
    .filter(t => t.length >= 3)

  const tmCount = input.features.filter(
    f => f.type === 'Transmembrane' || f.type === 'Intramembrane',
  ).length
  const isMembrane = tmCount > 0
  const effectiveLen = input.complexLengthAa ?? input.sequenceLength
  const isComplex =
    input.complexLengthAa != null ||
    input.oligomer?.category === 'homo-oligomer' ||
    input.oligomer?.category === 'hetero-complex' ||
    (input.interaction?.complexes.length ?? 0) > 0
  const isSmallMw = effectiveLen > 0 && effectiveLen < 650 && !isComplex

  interface ScoredRecord {
    rec: RetrospectiveSourceRecord
    score: number
    isDirect: boolean
    bucket: 'direct' | 'membrane' | 'complex' | 'small_mw' | 'general'
  }

  const scored: ScoredRecord[] = []

  for (const rec of records) {
    if (rec.disabled) continue

    const hasSubstance = Boolean(
      rec.editedLesson?.trim() ||
        rec.lessonsLearned?.trim() ||
        rec.params?.detergent ||
        rec.params?.host ||
        rec.params?.resolutionA != null,
    )
    if (!hasSubstance) continue

    const haystack = [
      rec.projectName,
      rec.title,
      rec.editedLesson ?? '',
      rec.lessonsLearned ?? '',
      rec.notes ?? '',
      rec.params?.detergent ?? '',
      rec.params?.host ?? '',
      rec.params?.buffer ?? '',
    ].join(' ')

    let score = 0
    let isDirect = false
    let bucket: ScoredRecord['bucket'] = 'general'

    if (uniprotUpper && rec.targetIds.some(t => t.trim().toUpperCase() === uniprotUpper)) {
      score += 12
      isDirect = true
      bucket = 'direct'
    } else if (
      targetTokens.length > 0 &&
      targetTokens.some(tok => haystack.toLowerCase().includes(tok))
    ) {
      score += 6
      isDirect = true
      bucket = 'direct'
    }

    if (isMembrane && MEMBRANE_RE.test(haystack)) {
      score += 5
      if (!isDirect) bucket = 'membrane'
    }
    if (isComplex && COMPLEX_RE.test(haystack)) {
      score += 4
      if (!isDirect && bucket === 'general') bucket = 'complex'
    }
    if (isSmallMw && SMALL_MW_RE.test(haystack)) {
      score += 4
      if (!isDirect && bucket === 'general') bucket = 'small_mw'
    }

    // 置顶金标准即使仅同类匹配也获得显著提权
    if (score > 0 || rec.pinned) {
      if (rec.pinned) score += 20
      if (rec.status === 'failed' || rec.status === 'blocked') score += 2
      else if (rec.status === 'succeeded') score += 1
      scored.push({ rec, score, isDirect, bucket })
    }
  }

  if (scored.length === 0) return []
  scored.sort((a, b) => b.score - a.score)

  const skills: AgentSkill[] = []

  const directItems = scored.filter(s => s.isDirect).slice(0, 4)
  if (directItems.length > 0) {
    skills.push({
      id: 'retro-direct-experience',
      name: '实验室同靶点历史复盘技能（动态沉淀）',
      description: `自动沉淀自 ${directItems.length} 条同靶点/关联项目的实测经验与避坑记录`,
      instructions: [
        '以下规则自动沉淀自本实验室历史项目复盘，复核评分与风险提示时必须优先对照，不得忽略已验证的失败教训：',
        ...directItems.map((it, i) => `${i + 1}. ${formatCompactLesson(it.rec)}`),
      ].join('\n'),
    })
  }

  if (skills.length >= maxSkills) return skills.slice(0, maxSkills)

  const classItems = scored.filter(s => !s.isDirect).slice(0, 4)
  if (classItems.length > 0) {
    const primaryBucket = classItems[0].bucket
    const bucketMeta: Record<
      Exclude<ScoredRecord['bucket'], 'direct'>,
      { id: string; name: string; label: string }
    > = {
      membrane: {
        id: 'retro-membrane-pitfalls',
        name: '实验室膜蛋白历史复盘技能（动态沉淀）',
        label: '膜蛋白增溶/表达/冷冻制样',
      },
      complex: {
        id: 'retro-complex-pitfalls',
        name: '实验室复合物历史复盘技能（动态沉淀）',
        label: '多亚基复合物共表达与稳定性',
      },
      small_mw: {
        id: 'retro-small-mw-pitfalls',
        name: '实验室小分子量靶点复盘技能（动态沉淀）',
        label: '小分子量 Cryo-EM 增重与取向优化',
      },
      general: {
        id: 'retro-lab-pitfalls',
        name: '实验室通用项目复盘技能（动态沉淀）',
        label: '同类结构解析项目',
      },
    }
    const meta = bucketMeta[primaryBucket === 'direct' ? 'general' : primaryBucket]
    skills.push({
      id: meta.id,
      name: meta.name,
      description: `自动沉淀自 ${classItems.length} 条实验室 ${meta.label} 历史复盘记录`,
      instructions: [
        `以下经验自动提炼自本实验室近期 ${meta.label} 项目复盘，请作为评分微调与工艺风险提示的参考先验（引用时保留 [项目:编号]）：`,
        ...classItems.map((it, i) => `${i + 1}. ${formatCompactLesson(it.rec)}`),
      ].join('\n'),
    })
  }

  return skills.slice(0, maxSkills)
}

/** 列出所有候选项目复盘记录并合并人机审核状态（供 P4-4 审核台 UI 展示） */
export async function listGovernedRetrospectiveRecords(opts?: {
  maxRecords?: number
  governanceFilePath?: string
}): Promise<RetrospectiveSourceRecord[]> {
  try {
    const [milestones, govMap] = await Promise.all([
      db.projectMilestone.findMany({
        where: {
          OR: [
            { lessonsLearned: { not: null } },
            { status: { in: ['failed', 'blocked', 'succeeded'] } },
          ],
        },
        orderBy: { updatedAt: 'desc' },
        take: opts?.maxRecords ?? 80,
        select: {
          id: true,
          stage: true,
          status: true,
          title: true,
          paramsJson: true,
          notes: true,
          lessonsLearned: true,
          project: {
            select: {
              code: true,
              name: true,
              methodGoal: true,
              targetIdsJson: true,
            },
          },
        },
      }),
      loadSkillGovernanceMap(opts?.governanceFilePath),
    ])

    return milestones
      .map(m => {
        const gov = govMap[m.id]
        return {
          milestoneId: m.id,
          projectCode: m.project.code,
          projectName: m.project.name,
          methodGoal: m.project.methodGoal,
          targetIds: parseJsonArray(m.project.targetIdsJson),
          stage: m.stage,
          status: m.status,
          title: m.title,
          lessonsLearned: m.lessonsLearned,
          notes: m.notes,
          params: parseParams(m.paramsJson),
          disabled: gov?.disabled ?? false,
          pinned: gov?.pinned ?? false,
          editedLesson: gov?.editedLesson,
        }
      })
      .filter(
        r =>
          Boolean(
            r.editedLesson?.trim() ||
              r.lessonsLearned?.trim() ||
              r.params?.detergent ||
              r.params?.host ||
              r.params?.resolutionA != null,
          ),
      )
  } catch {
    return []
  }
}

/**
 * 从数据库读取近期项目里程碑复盘（自动合并置顶/屏蔽/修订文案），并针对当前靶点动态合成评估技能。
 */
export async function loadDynamicRetrospectiveSkills(
  input: ScoreReviewInput,
  opts?: { maxSkills?: number; maxRecords?: number; governanceFilePath?: string },
): Promise<AgentSkill[]> {
  const records = await listGovernedRetrospectiveRecords({
    maxRecords: opts?.maxRecords ?? 80,
    governanceFilePath: opts?.governanceFilePath,
  })
  return synthesizeRetrospectiveSkills(records, input, opts?.maxSkills ?? 2)
}
