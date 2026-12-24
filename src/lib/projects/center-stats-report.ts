/**
 * Phase 11A：电镜中心季度 / 年度交付统计报表与保密脱敏汇总引擎
 *
 * 核心统计口径与保密红线：
 * 1. 按实际完成/交付日期（deliveredAt）归属年度与季度（Q1–Q4），支持年度同比（如 2025 vs 2026）。
 * 2. 独立样品/结构各计 1 项；SPA 高分辨总量严格剔除 TOMO 与纯负染/初筛/表征任务。
 * 3. 团队交付统计同时输出「主责去重口径（Lead）」与「协同参与人次口径（Participant）」。
 * 4. 合作单位按类别脱敏聚合（制药企业/高校院所/医院临床/海外机构/内部自研），默认严禁将具体客户单位与具体靶点名称配对输出。
 */
import { renderClientWeeklyHtml } from './weekly-report'

export type CenterTrackKind = 'spa' | 'tomo' | 'screening_nsem' | 'other'

export type ClientOrgCategory =
  | 'pharma'
  | 'academic'
  | 'hospital'
  | 'overseas'
  | 'internal'
  | 'other'

export interface CenterStatsProjectInput {
  id: string
  code: string
  name: string
  stage: string
  clientOrg?: string | null
  owner?: string | null
  /** 协同参与人（数组或逗号/顿号/斜杠分隔字符串），用于参与人次口径 */
  coOwners?: string[] | string | null
  methodGoal?: string | null
  summary?: string | null
  startDate?: string | null
  deliveredAt?: string | null
  createdAt?: string | Date | null
  updatedAt?: string | Date | null
  /** 独立样品/结构数量，默认 1 */
  sampleCount?: number | null
  /** commercial | self_developed，未提供时自动根据 clientOrg 推断 */
  businessType?: string | null
  targetIds?: string[]
}

export interface CenterStatsHighlights {
  methodDevelopment?: string
  processOptimization?: string
  teamTraining?: string
}

export interface CenterStatsOptions {
  /** 统计年度，默认当前年份 */
  year?: number
  /** 0 表示全年，1–4 表示 Q1–Q4 */
  quarter?: 0 | 1 | 2 | 3 | 4
  /** 对比年度（默认 year - 1；传 null 关闭同比） */
  compareYear?: number | null
  /** 客户-靶点保密脱敏开关（默认 true，严禁输出客户与靶点一一对应关系） */
  maskClientTargetPairing?: boolean
  /** 自定义报告标题 */
  title?: string
  /** 第四部分：方法开发、流程优化与新人培训亮点 */
  highlights?: CenterStatsHighlights
}

export interface PeriodDeliverySummary {
  year: number
  quarter: 0 | 1 | 2 | 3 | 4
  totalDeliveredItems: number
  totalDeliveredProjects: number
  activePipelineProjects: number
  spaItems: number
  tomoItems: number
  screeningNsemItems: number
  otherItems: number
  externalItems: number
  internalItems: number
  avgCycleDays: number | null
}

export interface QuarterlyBreakdownRow {
  quarter: 1 | 2 | 3 | 4
  label: string
  totalItems: number
  spaItems: number
  tomoItems: number
  screeningNsemItems: number
  otherItems: number
  externalItems: number
  internalItems: number
  screeningClientCount: number
  totalClientCount: number
}

export interface ClientCategorySummary {
  category: ClientOrgCategory
  label: string
  orgCount: number
  projectCount: number
  itemCount: number
  representativeOrgs: string[]
  trackMix: {
    spa: number
    tomo: number
    screeningNsem: number
    other: number
  }
}

export interface OwnerDeliveryMetric {
  owner: string
  leadItems: number
  participantItems: number
  spaLeadItems: number
  compareLeadItems: number | null
  compareParticipantItems: number | null
}

export interface CenterStatsReportResult {
  title: string
  periodLabel: string
  year: number
  quarter: 0 | 1 | 2 | 3 | 4
  compareYear: number | null
  generatedAt: string
  maskClientTargetPairing: boolean
  overview: PeriodDeliverySummary
  compareOverview: PeriodDeliverySummary | null
  yoy: {
    totalDeltaPct: number | null
    spaDeltaPct: number | null
    screeningDeltaPct: number | null
  }
  quarterlyBreakdown: QuarterlyBreakdownRow[]
  clientCategories: ClientCategorySummary[]
  ownerMetrics: OwnerDeliveryMetric[]
  highlights: Required<CenterStatsHighlights>
  markdown: string
}

export const CLIENT_CATEGORY_LABELS: Record<ClientOrgCategory, string> = {
  pharma: '制药与生物科技企业',
  academic: '高校与科研院所',
  hospital: '医院与临床机构',
  overseas: '海外合作机构',
  internal: '内部自研',
  other: '其他合作方',
}

export const TRACK_KIND_LABELS: Record<CenterTrackKind, string> = {
  spa: 'SPA 高分辨单颗粒',
  tomo: 'Cryo-ET / TOMO',
  screening_nsem: '表征 / 筛选 / 负染 (NS-EM)',
  other: '蛋白表达纯化 / X-ray / 其他',
}

const CLIENT_CATEGORY_ORDER: ClientOrgCategory[] = [
  'pharma',
  'academic',
  'hospital',
  'overseas',
  'internal',
  'other',
]

function parseYearQuarter(raw: string | Date | null | undefined): { year: number; quarter: 1 | 2 | 3 | 4; ts: number } | null {
  if (!raw) return null
  const d = raw instanceof Date ? raw : new Date(String(raw))
  const ts = d.getTime()
  if (!Number.isFinite(ts)) return null
  const year = d.getUTCFullYear()
  const month = d.getUTCMonth() + 1
  const quarter = (Math.floor((month - 1) / 3) + 1) as 1 | 2 | 3 | 4
  return { year, quarter, ts }
}

function splitPeople(raw: string | string[] | null | undefined): string[] {
  if (!raw) return []
  const items = Array.isArray(raw) ? raw : String(raw).split(/[,，、;；/|]+/)
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of items) {
    const clean = item.trim()
    if (!clean) continue
    const key = clean.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(clean)
  }
  return out
}

function normalizeSampleCount(raw: number | null | undefined): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 1
  return Math.max(1, Math.min(200, Math.floor(raw)))
}

/** 判定业务技术路线：SPA 高分辨总量严格排除 TOMO 与纯负染/初筛/表征 */
export function classifyCenterTrack(p: Pick<CenterStatsProjectInput, 'methodGoal' | 'name' | 'summary'>): CenterTrackKind {
  const method = (p.methodGoal ?? '').trim()
  const text = `${method} ${p.name ?? ''} ${p.summary ?? ''}`.toLowerCase()
  const methodLower = method.toLowerCase()

  if (/(cryo-?et|tomo|断层扫描|原位结构)/.test(text)) {
    return 'tomo'
  }

  const isNegativeOrScreening = /(负染|ns-?em|negative\s*stain|初筛|纯筛|制样筛选|冷冻筛选|表征|screening|characterization)/.test(methodLower || text)
  const isHighResSpa = /(高分辨|原子模型|结构解析|spa\s*解析|single\s*particle\s*reconstruction|cryo-?em\s*spa)/.test(methodLower)
  if (isNegativeOrScreening && !isHighResSpa) {
    return 'screening_nsem'
  }

  if (/(spa|单颗粒|cryo-?em|冷冻电镜|冷冻单颗粒|电镜结构)/.test(text)) {
    return 'spa'
  }

  return 'other'
}

/** 判定合作单位分类（用于脱敏聚合展示） */
export function classifyClientCategory(
  clientOrg: string | null | undefined,
  businessType?: string | null,
): ClientOrgCategory {
  const org = (clientOrg ?? '').trim()
  const lower = org.toLowerCase()

  if (
    businessType === 'self_developed' ||
    /(内部自研|内部研发|自研项目|中心自研|in-?house|self.?dev)/.test(lower)
  ) {
    return 'internal'
  }
  if (!org) return 'other'

  const hasCjk = /[\u4e00-\u9fff]/.test(org)
  if (
    /(海外|境外|美国|欧洲|德国|瑞士|英国|日本|新加坡|韩国|inc\.|corp\.|gmbh|therapeutics\s+inc|novartis|pfizer|roche|merck|lilly|amgen|abbvie|astrazeneca|sanofi|takeda|bayer|biogen|genentech|gsk)/.test(lower) ||
    (!hasCjk && /(university|institute|college|hospital|pharma|bio|labs?)/.test(lower))
  ) {
    return 'overseas'
  }

  if (/(医院|附院|附属.*医|医学中心|临床中心|肿瘤中心|疾控|hospital|clinic)/.test(lower)) {
    return 'hospital'
  }

  if (/(大学|学院|研究院|研究所|实验室|科学院|中科院|生科院|药物所|国家重点|清华|北大|复旦|交大|浙大|中科大|西湖)/.test(lower)) {
    return 'academic'
  }

  if (/(药业|制药|医药|生物|科技|基因|蛋白|医疗|健康|靶点|股份|有限|pharma|bio|med|tech)/.test(lower)) {
    return 'pharma'
  }

  return 'other'
}

function calcDeltaPct(curr: number, prev: number): number | null {
  if (prev <= 0) return curr > 0 ? 100 : null
  return Math.round(((curr - prev) / prev) * 1000) / 10
}

function summarizePeriod(
  projects: CenterStatsProjectInput[],
  year: number,
  quarter: 0 | 1 | 2 | 3 | 4,
): {
  summary: PeriodDeliverySummary
  deliveredInPeriod: Array<{
    project: CenterStatsProjectInput
    track: CenterTrackKind
    category: ClientOrgCategory
    items: number
    quarter: 1 | 2 | 3 | 4
    leadOwner: string
    participants: string[]
    isInternal: boolean
  }>
} {
  let totalDeliveredItems = 0
  let totalDeliveredProjects = 0
  let activePipelineProjects = 0
  let spaItems = 0
  let tomoItems = 0
  let screeningNsemItems = 0
  let otherItems = 0
  let externalItems = 0
  let internalItems = 0
  const cycleDays: number[] = []

  const deliveredInPeriod: Array<{
    project: CenterStatsProjectInput
    track: CenterTrackKind
    category: ClientOrgCategory
    items: number
    quarter: 1 | 2 | 3 | 4
    leadOwner: string
    participants: string[]
    isInternal: boolean
  }> = []

  const periodEndMonth = quarter === 0 ? 12 : quarter * 3
  const periodEndTs = Date.UTC(year, periodEndMonth, 0, 23, 59, 59, 999)

  for (const p of projects) {
    const isDelivered = p.stage === 'delivered' || Boolean(p.deliveredAt)
    const deliveredDate = isDelivered ? parseYearQuarter(p.deliveredAt ?? p.updatedAt) : null

    if (isDelivered && deliveredDate) {
      if (deliveredDate.year !== year) continue
      if (quarter !== 0 && deliveredDate.quarter !== quarter) continue

      const items = normalizeSampleCount(p.sampleCount)
      const track = classifyCenterTrack(p)
      const category = classifyClientCategory(p.clientOrg, p.businessType)
      const isInternal = category === 'internal'

      totalDeliveredProjects += 1
      totalDeliveredItems += items
      if (track === 'spa') spaItems += items
      else if (track === 'tomo') tomoItems += items
      else if (track === 'screening_nsem') screeningNsemItems += items
      else otherItems += items

      if (isInternal) internalItems += items
      else externalItems += items

      if (p.startDate && p.deliveredAt) {
        const sTs = Date.parse(p.startDate)
        const dTs = Date.parse(p.deliveredAt)
        if (Number.isFinite(sTs) && Number.isFinite(dTs) && dTs >= sTs) {
          const days = Math.round((dTs - sTs) / (24 * 60 * 60 * 1000))
          if (days >= 0 && days < 1500) cycleDays.push(days)
        }
      }

      const ownerList = splitPeople(p.owner)
      const coOwnerList = splitPeople(p.coOwners)
      const leadOwner = ownerList[0] ?? '未指派'
      const participantSet = new Set<string>([leadOwner, ...ownerList, ...coOwnerList])
      deliveredInPeriod.push({
        project: p,
        track,
        category,
        items,
        quarter: deliveredDate.quarter,
        leadOwner,
        participants: [...participantSet],
        isInternal,
      })
    } else if (p.stage !== 'paused') {
      const startParsed = parseYearQuarter(p.startDate ?? p.createdAt)
      if (!startParsed || startParsed.ts <= periodEndTs) {
        activePipelineProjects += 1
      }
    }
  }

  const avgCycleDays =
    cycleDays.length > 0
      ? Math.round(cycleDays.reduce((a, b) => a + b, 0) / cycleDays.length)
      : null

  return {
    summary: {
      year,
      quarter,
      totalDeliveredItems,
      totalDeliveredProjects,
      activePipelineProjects,
      spaItems,
      tomoItems,
      screeningNsemItems,
      otherItems,
      externalItems,
      internalItems,
      avgCycleDays,
    },
    deliveredInPeriod,
  }
}

function escapeCell(s: string): string {
  return s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim()
}

function csvCell(v: string | number | null | undefined): string {
  const s = v == null ? '' : String(v)
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`
  return s
}

/** 生成电镜中心季度 / 年度交付统计报表（含保密脱敏聚合与双口径团队统计） */
export function buildCenterStatsReport(
  projects: CenterStatsProjectInput[],
  opts: CenterStatsOptions = {},
): CenterStatsReportResult {
  const now = new Date()
  const year = typeof opts.year === 'number' && Number.isFinite(opts.year)
    ? Math.floor(opts.year)
    : now.getFullYear()
  const quarter: 0 | 1 | 2 | 3 | 4 =
    opts.quarter === 1 || opts.quarter === 2 || opts.quarter === 3 || opts.quarter === 4
      ? opts.quarter
      : 0
  const compareYear = opts.compareYear === null
    ? null
    : typeof opts.compareYear === 'number' && Number.isFinite(opts.compareYear)
      ? Math.floor(opts.compareYear)
      : year - 1
  const maskClientTargetPairing = opts.maskClientTargetPairing !== false

  const periodLabel = quarter === 0 ? `${year} 年度` : `${year} 年 Q${quarter}`
  const title =
    opts.title?.trim() ||
    `电镜中心 ${periodLabel} 交付统计与脱敏汇总报告`

  const current = summarizePeriod(projects, year, quarter)
  const compare = compareYear !== null ? summarizePeriod(projects, compareYear, quarter) : null

  // 1) 按季度（Q1–Q4）汇总（即使单季度筛选，也保留当年 Q1–Q4 结构便于上下文参考）
  const fullYearForQuarters = quarter === 0 ? current : summarizePeriod(projects, year, 0)
  const quarterlyBreakdown: QuarterlyBreakdownRow[] = ([1, 2, 3, 4] as const).map(q => {
    const rows = fullYearForQuarters.deliveredInPeriod.filter(x => x.quarter === q)
    const screeningOrgs = new Set<string>()
    const totalOrgs = new Set<string>()
    let totalItems = 0
    let spaItems = 0
    let tomoItems = 0
    let screeningNsemItems = 0
    let otherItems = 0
    let externalItems = 0
    let internalItems = 0

    for (const r of rows) {
      totalItems += r.items
      if (r.track === 'spa') spaItems += r.items
      else if (r.track === 'tomo') tomoItems += r.items
      else if (r.track === 'screening_nsem') screeningNsemItems += r.items
      else otherItems += r.items

      if (r.isInternal) internalItems += r.items
      else externalItems += r.items

      const orgKey = (r.project.clientOrg ?? '').trim()
      if (orgKey) {
        totalOrgs.add(orgKey)
        if (r.track === 'screening_nsem') screeningOrgs.add(orgKey)
      }
    }

    return {
      quarter: q,
      label: `${year} Q${q}`,
      totalItems,
      spaItems,
      tomoItems,
      screeningNsemItems,
      otherItems,
      externalItems,
      internalItems,
      screeningClientCount: screeningOrgs.size,
      totalClientCount: totalOrgs.size,
    }
  })

  // 2) 合作单位分类脱敏聚合（不绑定任何靶点名称）
  const catMap = new Map<
    ClientOrgCategory,
    {
      orgs: Map<string, number>
      projectCount: number
      itemCount: number
      trackMix: { spa: number; tomo: number; screeningNsem: number; other: number }
    }
  >()

  for (const r of current.deliveredInPeriod) {
    let bucket = catMap.get(r.category)
    if (!bucket) {
      bucket = {
        orgs: new Map(),
        projectCount: 0,
        itemCount: 0,
        trackMix: { spa: 0, tomo: 0, screeningNsem: 0, other: 0 },
      }
      catMap.set(r.category, bucket)
    }
    bucket.projectCount += 1
    bucket.itemCount += r.items
    if (r.track === 'spa') bucket.trackMix.spa += r.items
    else if (r.track === 'tomo') bucket.trackMix.tomo += r.items
    else if (r.track === 'screening_nsem') bucket.trackMix.screeningNsem += r.items
    else bucket.trackMix.other += r.items

    const orgName = (r.project.clientOrg ?? '').trim()
    if (orgName) {
      bucket.orgs.set(orgName, (bucket.orgs.get(orgName) ?? 0) + r.items)
    }
  }

  const clientCategories: ClientCategorySummary[] = CLIENT_CATEGORY_ORDER
    .filter(cat => catMap.has(cat))
    .map(cat => {
      const b = catMap.get(cat)!
      const sortedOrgs = [...b.orgs.entries()]
        .sort((a, z) => z[1] - a[1] || a[0].localeCompare(z[0]))
        .map(([name]) => name)
      return {
        category: cat,
        label: CLIENT_CATEGORY_LABELS[cat],
        orgCount: b.orgs.size,
        projectCount: b.projectCount,
        itemCount: b.itemCount,
        representativeOrgs: sortedOrgs.slice(0, 8),
        trackMix: b.trackMix,
      }
    })

  // 3) 团队双口径统计：去重主责（Lead） vs 协同参与人次（Participant）
  const ownerMap = new Map<string, { lead: number; participant: number; spaLead: number }>()
  for (const r of current.deliveredInPeriod) {
    const leadEntry = ownerMap.get(r.leadOwner) ?? { lead: 0, participant: 0, spaLead: 0 }
    leadEntry.lead += r.items
    if (r.track === 'spa') leadEntry.spaLead += r.items
    ownerMap.set(r.leadOwner, leadEntry)

    for (const person of r.participants) {
      const pEntry = ownerMap.get(person) ?? { lead: 0, participant: 0, spaLead: 0 }
      pEntry.participant += r.items
      ownerMap.set(person, pEntry)
    }
  }

  const compareOwnerMap = new Map<string, { lead: number; participant: number }>()
  if (compare) {
    for (const r of compare.deliveredInPeriod) {
      const leadEntry = compareOwnerMap.get(r.leadOwner) ?? { lead: 0, participant: 0 }
      leadEntry.lead += r.items
      compareOwnerMap.set(r.leadOwner, leadEntry)

      for (const person of r.participants) {
        const pEntry = compareOwnerMap.get(person) ?? { lead: 0, participant: 0 }
        pEntry.participant += r.items
        compareOwnerMap.set(person, pEntry)
      }
    }
  }

  const allOwners = new Set<string>([...ownerMap.keys(), ...compareOwnerMap.keys()])
  const ownerMetrics: OwnerDeliveryMetric[] = [...allOwners]
    .map(owner => {
      const cur = ownerMap.get(owner) ?? { lead: 0, participant: 0, spaLead: 0 }
      const cmp = compareOwnerMap.get(owner)
      return {
        owner,
        leadItems: cur.lead,
        participantItems: cur.participant,
        spaLeadItems: cur.spaLead,
        compareLeadItems: compare ? (cmp?.lead ?? 0) : null,
        compareParticipantItems: compare ? (cmp?.participant ?? 0) : null,
      }
    })
    .sort((a, b) => b.leadItems - a.leadItems || b.participantItems - a.participantItems || a.owner.localeCompare(b.owner))

  const yoy = {
    totalDeltaPct: compare ? calcDeltaPct(current.summary.totalDeliveredItems, compare.summary.totalDeliveredItems) : null,
    spaDeltaPct: compare ? calcDeltaPct(current.summary.spaItems, compare.summary.spaItems) : null,
    screeningDeltaPct: compare
      ? calcDeltaPct(current.summary.screeningNsemItems, compare.summary.screeningNsemItems)
      : null,
  }

  const highlights: Required<CenterStatsHighlights> = {
    methodDevelopment: opts.highlights?.methodDevelopment?.trim() || '本期持续推进高难度膜蛋白/复合物冷冻制样优化与数据处理标准化脚本沉淀。',
    processOptimization: opts.highlights?.processOptimization?.trim() || '打通 Genius LIMS 增量风险巡检与项目一键交付包，缩短质检归档与客户汇报耗时。',
    teamTraining: opts.highlights?.teamTraining?.trim() || '常态化开展冷冻制样、负染筛查与结构解析 SOP 内部带教及复盘分享。',
  }

  // 4) 拼装标准四段式 Markdown 汇报
  const md: string[] = []
  md.push(`# ${title}`)
  md.push('')
  md.push(`- **统计周期**：${periodLabel}${compareYear !== null ? `（同比基期：${quarter === 0 ? `${compareYear} 年度` : `${compareYear} 年 Q${quarter}`}）` : ''}`)
  md.push(`- **统计口径**：按实际交付日期归属；独立样品/结构计 1 项；SPA 总量严格剔除 TOMO 与纯负染/筛选任务`)
  md.push(`- **保密合规**：${maskClientTargetPairing ? '已开启客户-靶点保密脱敏（合作单位仅按类别聚合展示，不关联具体靶点名称）' : '内部核对口径'}`)
  md.push('')

  // 第一部分：项目量与完成情况
  md.push('## 一、项目量与完成情况（SPA vs. TOMO / 对外 vs. 内部）')
  md.push('')
  const cmpLabel = compare ? `${compare.summary.year}${quarter === 0 ? '年' : ` Q${quarter}`}` : null
  if (compare && cmpLabel) {
    md.push(`| 指标维度 | ${periodLabel} | ${cmpLabel} | 同比变化 |`)
    md.push('| --- | ---: | ---: | ---: |')
    const fmtDelta = (d: number | null) => (d === null ? '—' : `${d >= 0 ? '+' : ''}${d}%`)
    md.push(`| 总交付项数（项目数） | ${current.summary.totalDeliveredItems} 项（${current.summary.totalDeliveredProjects} 个） | ${compare.summary.totalDeliveredItems} 项（${compare.summary.totalDeliveredProjects} 个） | ${fmtDelta(yoy.totalDeltaPct)} |`)
    md.push(`| SPA 高分辨交付（不含 TOMO/负染） | ${current.summary.spaItems} 项 | ${compare.summary.spaItems} 项 | ${fmtDelta(yoy.spaDeltaPct)} |`)
    md.push(`| Cryo-ET / TOMO 交付 | ${current.summary.tomoItems} 项 | ${compare.summary.tomoItems} 项 | ${fmtDelta(calcDeltaPct(current.summary.tomoItems, compare.summary.tomoItems))} |`)
    md.push(`| 表征 / 筛选 / 负染 (NS-EM) | ${current.summary.screeningNsemItems} 项 | ${compare.summary.screeningNsemItems} 项 | ${fmtDelta(yoy.screeningDeltaPct)} |`)
    md.push(`| 对外商业服务 vs. 内部自研 | 对外 ${current.summary.externalItems} / 内部 ${current.summary.internalItems} | 对外 ${compare.summary.externalItems} / 内部 ${compare.summary.internalItems} | — |`)
    md.push(`| 平均交付周期 / 当前在研管线 | ${current.summary.avgCycleDays != null ? `${current.summary.avgCycleDays} 天` : '—'} / 在研 ${current.summary.activePipelineProjects} 项 | ${compare.summary.avgCycleDays != null ? `${compare.summary.avgCycleDays} 天` : '—'} / — | — |`)
  } else {
    md.push(`| 指标维度 | ${periodLabel} |`)
    md.push('| --- | ---: |')
    md.push(`| 总交付项数（项目数） | ${current.summary.totalDeliveredItems} 项（${current.summary.totalDeliveredProjects} 个） |`)
    md.push(`| SPA 高分辨交付（不含 TOMO/负染） | ${current.summary.spaItems} 项 |`)
    md.push(`| Cryo-ET / TOMO 交付 | ${current.summary.tomoItems} 项 |`)
    md.push(`| 表征 / 筛选 / 负染 (NS-EM) | ${current.summary.screeningNsemItems} 项 |`)
    md.push(`| 对外商业服务 vs. 内部自研 | 对外 ${current.summary.externalItems} 项 / 内部 ${current.summary.internalItems} 项 |`)
    md.push(`| 平均交付周期 / 当前在研管线 | ${current.summary.avgCycleDays != null ? `${current.summary.avgCycleDays} 天` : '—'} / 在研 ${current.summary.activePipelineProjects} 项 |`)
  }
  md.push('')

  // 第二部分：代表性合作单位与项目类型（脱敏聚合）
  md.push('## 二、代表性合作单位与项目类型（保密脱敏聚合）')
  md.push('')
  if (maskClientTargetPairing) {
    md.push('> 保密说明：下表按合作单位属性聚合统计，**不展示具体客户单位与具体靶点名称的对应关系**。')
    md.push('')
  }
  if (clientCategories.length === 0) {
    md.push('本期暂无已交付项目的合作单位统计记录。')
  } else {
    md.push('| 合作单位类别 | 覆盖单位数 | 交付项数 | 路线分布 (SPA / TOMO / 负染筛选 / 其他) | 代表性合作单位（脱敏列示） |')
    md.push('| --- | ---: | ---: | --- | --- |')
    for (const c of clientCategories) {
      const mix = `SPA ${c.trackMix.spa} / TOMO ${c.trackMix.tomo} / 负染筛选 ${c.trackMix.screeningNsem} / 其他 ${c.trackMix.other}`
      const reps = c.representativeOrgs.length > 0 ? c.representativeOrgs.map(escapeCell).join('、') : '—'
      md.push(`| ${c.label} | ${c.orgCount} | ${c.itemCount} | ${mix} | ${reps} |`)
    }
  }
  md.push('')

  // 第三部分：表征 / 筛选 / 负染（NS-EM）按季度统计
  md.push(`## 三、表征、筛选与负染（NS-EM）季度统计（${year} 年）`)
  md.push('')
  md.push('| 季度 | 负染/筛选/表征项数 | 覆盖客户数 | SPA 高分辨项数 | TOMO 项数 | 季度交付合计 |')
  md.push('| --- | ---: | ---: | ---: | ---: | ---: |')
  for (const q of quarterlyBreakdown) {
    md.push(`| ${q.label} | ${q.screeningNsemItems} | ${q.screeningClientCount} | ${q.spaItems} | ${q.tomoItems} | ${q.totalItems} |`)
  }
  md.push('')

  // 第四部分：团队交付双口径统计 + 方法开发、流程优化与新人培训
  md.push('## 四、团队交付双口径与方法/流程/培训亮点')
  md.push('')
  if (ownerMetrics.length === 0) {
    md.push('本期暂无已交付负责人统计记录。')
  } else {
    const totalLeadSum = ownerMetrics.reduce((s, r) => s + r.leadItems, 0)
    const totalPartSum = ownerMetrics.reduce((s, r) => s + r.participantItems, 0)
    if (compare && cmpLabel) {
      md.push(`| 负责人 / 成员 | 本期主责（去重） | 本期参与人次 | 其中 SPA 主责 | ${cmpLabel} 主责 | ${cmpLabel} 参与人次 |`)
      md.push('| --- | ---: | ---: | ---: | ---: | ---: |')
      for (const o of ownerMetrics) {
        md.push(`| ${escapeCell(o.owner)} | ${o.leadItems} | ${o.participantItems} | ${o.spaLeadItems} | ${o.compareLeadItems ?? 0} | ${o.compareParticipantItems ?? 0} |`)
      }
      md.push(`| **合计** | **${totalLeadSum}** | **${totalPartSum}** | **${ownerMetrics.reduce((s, r) => s + r.spaLeadItems, 0)}** | **${ownerMetrics.reduce((s, r) => s + (r.compareLeadItems ?? 0), 0)}** | **${ownerMetrics.reduce((s, r) => s + (r.compareParticipantItems ?? 0), 0)}** |`)
    } else {
      md.push('| 负责人 / 成员 | 主责交付（去重） | 协同参与人次 | 其中 SPA 主责 |')
      md.push('| --- | ---: | ---: | ---: |')
      for (const o of ownerMetrics) {
        md.push(`| ${escapeCell(o.owner)} | ${o.leadItems} | ${o.participantItems} | ${o.spaLeadItems} |`)
      }
      md.push(`| **合计** | **${totalLeadSum}** | **${totalPartSum}** | **${ownerMetrics.reduce((s, r) => s + r.spaLeadItems, 0)}** |`)
    }
  }
  md.push('')
  md.push('### 方法开发、流程优化与新人培训')
  md.push(`- **方法开发**：${highlights.methodDevelopment}`)
  md.push(`- **流程优化**：${highlights.processOptimization}`)
  md.push(`- **新人培训**：${highlights.teamTraining}`)
  md.push('')

  return {
    title,
    periodLabel,
    year,
    quarter,
    compareYear,
    generatedAt: now.toISOString(),
    maskClientTargetPairing,
    overview: current.summary,
    compareOverview: compare ? compare.summary : null,
    yoy,
    quarterlyBreakdown,
    clientCategories,
    ownerMetrics,
    highlights,
    markdown: md.join('\n'),
  }
}

/** 将中心季度/年度交付统计报表渲染为 Linear × Benchling A4 打印就绪 HTML */
export function renderCenterStatsHtml(report: CenterStatsReportResult): string {
  const deltaHint =
    report.yoy.totalDeltaPct !== null
      ? `同比 ${report.yoy.totalDeltaPct >= 0 ? '+' : ''}${report.yoy.totalDeltaPct}%`
      : `对外 ${report.overview.externalItems} / 内部 ${report.overview.internalItems}`

  return renderClientWeeklyHtml({
    code: `CENTER-${report.year}${report.quarter ? `-Q${report.quarter}` : ''}`,
    name: report.title,
    clientOrg: report.maskClientTargetPairing ? '电镜中心 · 客户-靶点脱敏汇总' : '电镜中心 · 内部核对版',
    periodLabel: report.periodLabel,
    stageLabel: `已交付 ${report.overview.totalDeliveredItems} 项`,
    progress: report.overview.totalDeliveredItems > 0 ? 100 : 0,
    markdown: report.markdown,
    documentSubtitle: '电镜中心季度 / 年度交付统计汇报',
    sanitized: report.maskClientTargetPairing,
    showPrintToolbar: true,
    stats: {
      customKpis: [
        {
          label: '本期总交付项数',
          value: `${report.overview.totalDeliveredItems}`,
          hint: deltaHint,
        },
        {
          label: 'SPA 高分辨交付',
          value: `${report.overview.spaItems}`,
          hint: `不含 TOMO (${report.overview.tomoItems}) 与负染`,
        },
        {
          label: '表征 / 筛选 / 负染',
          value: `${report.overview.screeningNsemItems}`,
          hint: `独立统计口径`,
        },
        {
          label: '平均交付周期',
          value: report.overview.avgCycleDays != null ? `${report.overview.avgCycleDays} 天` : '—',
          hint: `在研管线 ${report.overview.activePipelineProjects} 项`,
        },
      ],
    },
  })
}

/** 导出 UTF-8 BOM CSV 汇总台账（严格遵守客户-靶点不配对原则） */
export function renderCenterStatsCsv(report: CenterStatsReportResult): string {
  const lines: string[] = []

  lines.push(['模块', '维度/类别', '交付项数', 'SPA高分辨', 'TOMO', '负染筛选表征', '其他/备注'].map(csvCell).join(','))

  // 1. 季度拆解
  for (const q of report.quarterlyBreakdown) {
    lines.push([
      '季度交付统计',
      q.label,
      q.totalItems,
      q.spaItems,
      q.tomoItems,
      q.screeningNsemItems,
      `负染覆盖客户 ${q.screeningClientCount} 家 / 总客户 ${q.totalClientCount} 家`,
    ].map(csvCell).join(','))
  }

  // 2. 合作单位脱敏分类
  for (const c of report.clientCategories) {
    lines.push([
      '合作单位分类(脱敏)',
      c.label,
      c.itemCount,
      c.trackMix.spa,
      c.trackMix.tomo,
      c.trackMix.screeningNsem,
      `覆盖单位 ${c.orgCount} 家${c.representativeOrgs.length > 0 ? `：${c.representativeOrgs.join('、')}` : ''}`,
    ].map(csvCell).join(','))
  }

  // 3. 团队双口径统计
  for (const o of report.ownerMetrics) {
    lines.push([
      '团队交付双口径',
      o.owner,
      o.leadItems,
      o.spaLeadItems,
      0,
      0,
      `参与人次 ${o.participantItems}${o.compareLeadItems !== null ? ` / 基期主责 ${o.compareLeadItems} / 基期参与 ${o.compareParticipantItems ?? 0}` : ''}`,
    ].map(csvCell).join(','))
  }

  return '\uFEFF' + lines.join('\r\n') + '\r\n'
}
