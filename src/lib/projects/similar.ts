/**
 * 跨项目经验复用与历史相似项目避坑推荐引擎（Phase 7）。
 * 根据当前项目的靶点 UniProt ID、蛋白/基因核心词、技术路线、宿主与去垢剂，
 * 从历史项目中检索高相似度先例，提取「已验证成功条件」与「踩坑/淘汰经验」。
 */
import { db } from '@/lib/db'
import { ensureKbSchema } from '@/lib/kb/schema-init'
import { safeJson } from '@/lib/kb/chunk-utils'
import { STAGE_MAP, type MilestoneParams } from './constants'

export interface SimilarProjectInsight {
  id: string
  code: string
  name: string
  stage: string
  stageLabel: string
  similarityScore: number
  matchReasons: string[]
  winningConditions: string[]
  pitfalls: string[]
}

const STOP_WORDS = new Set([
  'CRYO', 'CRYO-EM', 'CRYOEM', 'XRAY', 'X-RAY', 'NMR', 'SPA', 'PROTEIN', 'COMPLEX',
  'STRUCTURE', 'PROJECT', 'TARGET', 'EVALUATION', 'GENIUS', 'V1', 'V2',
])

function extractTokens(text: string, targetIds: string[]): Set<string> {
  const out = new Set<string>(targetIds.map(t => t.toUpperCase()).filter(t => t.length >= 4))
  for (const m of text.matchAll(/\b[A-Za-z][A-Za-z0-9_-]{2,14}\b/g)) {
    const tok = m[0].toUpperCase()
    if (!STOP_WORDS.has(tok) && !/^\d+$/.test(tok)) out.add(tok)
  }
  return out
}

export async function findSimilarProjects(projectId: string): Promise<SimilarProjectInsight[]> {
  await ensureKbSchema()
  const [current, others] = await Promise.all([
    db.project.findUnique({
      where: { id: projectId },
      include: { constructs: true, milestones: true },
    }),
    db.project.findMany({
      where: { id: { not: projectId } },
      include: {
        constructs: { orderBy: { createdAt: 'desc' }, take: 20 },
        milestones: { orderBy: { createdAt: 'desc' }, take: 25 },
      },
      orderBy: { updatedAt: 'desc' },
      take: 60,
    }),
  ])
  if (!current) return []

  const curTargets = safeJson<string[]>(current.targetIdsJson, []).map(t => t.toUpperCase())
  const curTokens = extractTokens(`${current.name} ${current.summary ?? ''}`, curTargets)
  const curHosts = new Set<string>()
  for (const c of current.constructs) if (c.host) curHosts.add(c.host.toLowerCase())
  for (const m of current.milestones) {
    const p = safeJson<MilestoneParams>(m.paramsJson, {})
    if (p.host) curHosts.add(p.host.toLowerCase())
  }

  const scored: SimilarProjectInsight[] = []

  for (const o of others) {
    let score = 0
    const reasons: string[] = []
    const oTargets = safeJson<string[]>(o.targetIdsJson, []).map(t => t.toUpperCase())
    const oTokens = extractTokens(`${o.name} ${o.summary ?? ''}`, oTargets)

    // 1) 共同 UniProt 靶点 (+60)
    const sharedTargets = curTargets.filter(t => oTargets.includes(t))
    if (sharedTargets.length > 0) {
      score += 60
      reasons.push(`同靶点 ${sharedTargets.slice(0, 2).join(', ')}`)
    }

    // 2) 共同蛋白/基因词 (+35)
    const sharedTokens = [...curTokens].filter(t => !sharedTargets.includes(t) && oTokens.has(t))
    if (sharedTokens.length > 0) {
      score += Math.min(45, sharedTokens.length * 25)
      reasons.push(`相似蛋白词: ${sharedTokens.slice(0, 2).join(', ')}`)
    }

    // 3) 相同技术路线 (+15)
    if (current.methodGoal && o.methodGoal && current.methodGoal.toLowerCase() === o.methodGoal.toLowerCase()) {
      score += 15
      reasons.push(`同路线 ${o.methodGoal}`)
    }

    // 4) 相同表达宿主 (+15)
    const oHosts = new Set<string>()
    for (const c of o.constructs) if (c.host) oHosts.add(c.host.toLowerCase())
    for (const m of o.milestones) {
      const p = safeJson<MilestoneParams>(m.paramsJson, {})
      if (p.host) oHosts.add(p.host.toLowerCase())
    }
    const sharedHost = [...curHosts].find(h => oHosts.has(h))
    if (sharedHost) {
      score += 15
      reasons.push(`同宿主 ${sharedHost}`)
    }

    // 提取已验证成功条件与踩坑经验
    const winning: string[] = []
    const pitfalls: string[] = []

    for (const c of o.constructs) {
      if (c.status === 'selected') {
        const desc = [c.name, c.range, c.host, c.tag, c.expressionLevel].filter(Boolean).join(' · ')
        winning.push(`优选构建体：${desc}`)
      } else if (c.status === 'dropped' && c.notes) {
        pitfalls.push(`淘汰构建体 ${c.name}：${c.notes}`)
      }
    }

    for (const m of o.milestones) {
      const p = safeJson<MilestoneParams>(m.paramsJson, {})
      if (m.status === 'succeeded') {
        const cond = [
          p.host ? `宿主 ${p.host}` : '',
          p.detergent ? `去垢剂 ${p.detergent}` : '',
          p.buffer ? `缓冲液 ${p.buffer}` : '',
          p.gridType ? `载网 ${p.gridType}` : '',
          p.resolutionA ? `分辨率 ${p.resolutionA}Å` : '',
        ].filter(Boolean).join(' | ')
        if (cond && winning.length < 4) winning.push(`${m.title}（${cond}）`)
      }
      if (m.lessonsLearned) {
        pitfalls.push(`${m.title}：${m.lessonsLearned}`)
      } else if (m.status === 'failed' || m.status === 'blocked') {
        pitfalls.push(`[${m.status === 'failed' ? '失败' : '受阻'}] ${m.title}${m.notes ? ` — ${m.notes.slice(0, 100)}` : ''}`)
      }
    }

    // 只有至少有一项匹配信号且具备可复用经验/踩坑的项目才推荐
    if (score >= 15 && (winning.length > 0 || pitfalls.length > 0)) {
      scored.push({
        id: o.id,
        code: o.code,
        name: o.name,
        stage: o.stage,
        stageLabel: STAGE_MAP[o.stage]?.label ?? o.stage,
        similarityScore: score,
        matchReasons: reasons,
        winningConditions: winning.slice(0, 4),
        pitfalls: pitfalls.slice(0, 4),
      })
    }
  }

  scored.sort((a, b) => b.similarityScore - a.similarityScore)
  return scored.slice(0, 4)
}
