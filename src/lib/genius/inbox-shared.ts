/**
 * Genius 未读动态收件箱（P6-1）前后端共享类型与纯函数工具。
 * 保持零服务端依赖，供客户端抽屉组件与 API Route 共同引用。
 */

export interface GeniusInboxMilestone {
  id: string
  title: string
  stage: string
  status: string
  recordedAt: string | null
  notes: string | null
  createdAt: string
}

export interface GeniusInboxDeliverable {
  id: string
  title: string
  kind: string
  status: string
  deliveredAt: string | null
  createdAt: string
}

export interface GeniusInboxProject {
  id: string
  code: string
  name: string
  stage: string
  priority: string
  clientOrg: string | null
  owner: string | null
  geniusCode: string | null
  geniusLastSyncedAt: string | null
  unreadChanges: number
  recentMilestones: GeniusInboxMilestone[]
  recentDeliverables: GeniusInboxDeliverable[]
}

export type GeniusInboxSignal = 'positive' | 'attention' | 'neutral'

export interface GeniusInboxAiItem {
  projectId: string
  headline: string
  signal: GeniusInboxSignal
  recommendedAction: string
  suggestStage?: string | null
}

export interface GeniusInboxDigest {
  mode: 'llm' | 'fallback'
  overview: string
  generatedAt: string
  items: GeniusInboxAiItem[]
}

const VALID_STAGE_KEYS = new Set([
  'lead',
  'evaluating',
  'contracted',
  'construct_design',
  'expression',
  'purification',
  'cryoem_grid',
  'data_collection',
  'structure_solved',
  'delivered',
  'paused',
])

const STAGE_ORDER = [
  'lead',
  'evaluating',
  'contracted',
  'construct_design',
  'expression',
  'purification',
  'cryoem_grid',
  'data_collection',
  'structure_solved',
  'delivered',
]

function inferSuggestedStage(p: GeniusInboxProject): string | null {
  const curIdx = STAGE_ORDER.indexOf(p.stage)
  if (curIdx === -1) return null
  const text = [
    ...p.recentMilestones.slice(0, 4).map(m => `${m.title} ${m.notes ?? ''}`),
    ...p.recentDeliverables.slice(0, 3).map(d => d.title),
  ].join(' ')

  let target: string | null = null
  if (/原子模型|建模完成|最终结构|结构解析完成/i.test(text)) {
    target = 'structure_solved'
  } else if (/冷冻数据收集|Krios|数据收集|密度图/i.test(text)) {
    target = 'data_collection'
  } else if (/冷冻制样|制样|负染|网格|筛选电镜|筛网/i.test(text)) {
    target = 'cryoem_grid'
  } else if (/纯化|SEC|凝胶过滤|亲和层析|柱层析/i.test(text)) {
    target = 'purification'
  } else if (/表达|诱导|细胞培养|转染|发酵/i.test(text)) {
    target = 'expression'
  }

  if (!target || !VALID_STAGE_KEYS.has(target)) return null
  const targetIdx = STAGE_ORDER.indexOf(target)
  return targetIdx > curIdx ? target : null
}

/**
 * 确定性规则兜底摘要：当 LLM 不可用或超时时，依据最新里程碑、交付报告与关键词生成即时可执行的中文摘要。
 */
export function buildFallbackInboxDigest(projects: GeniusInboxProject[]): GeniusInboxDigest {
  const items: GeniusInboxAiItem[] = projects.map(p => {
    const latestM = p.recentMilestones[0]
    const latestD = p.recentDeliverables[0]
    const combinedText = [
      ...p.recentMilestones.slice(0, 4).map(m => `${m.title} ${m.notes ?? ''}`),
      ...p.recentDeliverables.slice(0, 3).map(d => d.title),
    ].join(' ')

    const hasProblem =
      p.recentMilestones.some(m => m.status === 'failed' || m.status === 'blocked') ||
      /聚集|沉淀|降解|无表达|失败|异常|杂质|背景高|解离|未见颗粒/i.test(combinedText)

    const hasGoodProgress =
      /负染|制样|均一|颗粒清晰|高纯度|冷冻|Krios|通过|完成|交付/i.test(combinedText)

    const signal: GeniusInboxSignal = hasProblem
      ? 'attention'
      : hasGoodProgress
        ? 'positive'
        : 'neutral'

    const headline = latestM
      ? `最新节点「${latestM.title}」${latestD ? `，并同步了「${latestD.title}」` : ''}（累计 ${p.unreadChanges} 条未读变更）。`
      : latestD
        ? `同步了新报告「${latestD.title}」（累计 ${p.unreadChanges} 条未读变更）。`
        : `检测到 ${p.unreadChanges} 条 Genius 同步变更，请核对最新实验记录。`

    const suggestStage = inferSuggestedStage(p)
    const recommendedAction = hasProblem
      ? '检测到实验异常或阻塞关键词，建议立即查看报告详情并启动湿实验排障 Agent 制定二轮优化方案。'
      : suggestStage
        ? '实验节点已向前推进，建议核对报告后将项目阶段同步推进至下一环节。'
        : '建议快速审阅最新同步的检测报告与样品参数，确认后标为已读。'

    return {
      projectId: p.id,
      headline,
      signal,
      recommendedAction,
      suggestStage,
    }
  })

  const attentionCount = items.filter(i => i.signal === 'attention').length
  const totalUnread = projects.reduce((sum, p) => sum + p.unreadChanges, 0)
  const overview =
    projects.length === 0
      ? '当前没有待处理的 Genius 未读变更。'
      : `本次共汇总 ${projects.length} 个项目、${totalUnread} 条 Genius 未读同步变更${
          attentionCount > 0 ? `，其中 ${attentionCount} 个项目存在需重点关注的异常或阻塞信号` : '，整体实验推进平稳'
        }。`

  return {
    mode: 'fallback',
    overview,
    generatedAt: new Date().toISOString(),
    items,
  }
}
