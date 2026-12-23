/**
 * 评估 → 项目构建体（ProjectConstruct）一键预填引擎（Phase 12）。
 *
 * 从项目关联的 TargetEval 评估作业（EvaluationJob）及知识库靶点（KbTarget / KbStructure）中，
 * 自动提取：
 * - 信号肽（Signal）与跨膜区（Transmembrane）边界（推导 ΔSP 全长、TM-Core、胞外域 ECD、胞内域 ICD）
 * - UniProt / AlphaFold 推荐结构域（Domain / afDomains）截短区间
 * - 历史高分辨率 PDB 验证过的表达区间（chainRanges）
 * - 基于历史 PDB 表达宿主频次与跨膜特征推导的优先表达宿主 + 推荐载体/标签组合
 */
import { db } from '@/lib/db'
import { isOwnedBy, type RequestOwner } from '@/lib/eval/request-guard'
import type { AfDomainRange, UniprotFeature } from '@/lib/eval/types'
import {
  extractLiteratureProtocols,
  summarizeAutoVectorDesign,
  type AutoVectorDesignSummary,
  type LiteraturePurificationProtocol,
} from '@/lib/eval/literature-protocol'
import { addProjectConstruct, addProjectMilestone, getProjectDetail, syncProjectToKb } from './service'
import { getTargetExperienceCalibration } from './retrospective'

export interface ConstructPurificationRecipe {
  sourcePmid?: string
  sourceTitle?: string
  cleavageSite?: string
  lysisBuffer?: string
  detergent?: string
  affinityStep?: string
  polishingSteps?: string
  finalConcentration?: string
  methodExcerpt?: string
}

export interface ProposedConstructItem {
  key: string
  name: string
  targetId: string
  range: string
  mutation?: string
  vector: string
  tag: string
  host: string
  sequence?: string
  rationale: string
  category: 'literature_method' | 'full_length' | 'tm_boundary' | 'domain' | 'pdb_validated'
  alreadyExists: boolean
  purification?: ConstructPurificationRecipe
}

export interface EvalConstructMatrixPreview {
  projectId: string
  sourceJobId: string | null
  sourceJobTitle: string | null
  targetId: string
  proteinName: string
  sequenceLength: number | null
  signalEnd: number | null
  tmCount: number
  tmSpan: string | null
  preferredHost: string
  backupHost: string
  hostReason: string
  autoVectorSummary?: AutoVectorDesignSummary
  literatureProtocols?: LiteraturePurificationProtocol[]
  proposals: ProposedConstructItem[]
}

function safeJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

interface HostPreset {
  host: string
  vector: string
  tag: string
}

export function normalizeHostLabel(raw: string): string | null {
  const s = raw.toLowerCase()
  if (/hek|293|expi293|homo sapiens|human/.test(s)) return 'HEK293F'
  if (/sf9|sf21|spodoptera|trichoplusia|hi5|high\s?five|baculovirus|insect/.test(s)) return 'Sf9'
  if (/coli|bl21|escherichia/.test(s)) return 'E. coli BL21(DE3)'
  if (/cho|cricetulus/.test(s)) return 'CHO'
  if (/pichia|komagataella|yeast|saccharomyces/.test(s)) return 'Pichia pastoris'
  return null
}

export function hostToPreset(host: string, isMembrane: boolean): HostPreset {
  if (host === 'HEK293F') {
    return {
      host: 'HEK293F',
      vector: isMembrane ? 'pEG BacMam' : 'pcDNA3.4',
      tag: isMembrane ? 'Twin-Strep-Flag' : 'His8-TEV',
    }
  }
  if (host === 'Sf9') {
    return {
      host: 'Sf9',
      vector: 'pFastBac1',
      tag: isMembrane ? 'Flag-His10' : 'His8-TEV',
    }
  }
  if (host === 'CHO') {
    return { host: 'CHO', vector: 'pcDNA3.4', tag: 'His8-Fc' }
  }
  if (host === 'Pichia pastoris') {
    return { host: 'Pichia pastoris', vector: 'pPICZα', tag: 'His6-Flag' }
  }
  return {
    host: 'E. coli BL21(DE3)',
    vector: 'pET-28a',
    tag: 'His6-SUMO',
  }
}

export function sliceSeq(seq: string | null | undefined, start: number, end: number): string | undefined {
  if (!seq) return undefined
  const s = Math.max(1, start)
  const e = Math.min(seq.length, end)
  if (e - s + 1 < 15) return undefined
  return seq.slice(s - 1, e).toUpperCase()
}

export function parsePdbChainRange(raw: string | null | undefined): { start: number; end: number } | null {
  if (!raw) return null
  const m = raw.match(/(\d+)\s*-\s*(\d+)/)
  if (!m) return null
  const start = Number(m[1])
  const end = Number(m[2])
  if (!Number.isFinite(start) || !Number.isFinite(end) || end - start < 40) return null
  return { start, end }
}

/** 预览从项目关联的靶点评估结果 / 知识库靶点推导出的推荐构建体矩阵 */
export async function buildEvalConstructMatrix(
  projectId: string,
  jobId?: string,
  owner?: RequestOwner,
): Promise<EvalConstructMatrixPreview> {
  const project = await getProjectDetail(projectId, owner)
  if (!project) throw new Error('项目不存在')

  // 1) 选择来源 EvaluationJob（显式 jobId > 项目已关联的已完成评估 > 任意关联评估），严格过滤属主
  const explicitJobId = jobId?.trim() || ''
  const candidateJobIds = explicitJobId ? [explicitJobId] : project.jobIds
  const rawJobs = candidateJobIds.length > 0
    ? await db.evaluationJob.findMany({
        where: { id: { in: candidateJobIds } },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          title: true,
          status: true,
          uniprotId: true,
          summary: true,
          pdbs: true,
          ownerKey: true,
          ownerMask: true,
        },
      })
    : []
  const jobs = owner ? rawJobs.filter(j => isOwnedBy(j, owner)) : rawJobs
  if (explicitJobId && owner && jobs.length === 0) {
    throw new Error('指定的评估任务不存在或无权访问')
  }
  const bestJob = jobs.find(j => j.status === 'done') ?? jobs[0] ?? null

  const summary = safeJson<Record<string, unknown>>(bestJob?.summary, {})
  const jobPdbs = safeJson<Array<Record<string, unknown>>>(bestJob?.pdbs, [])

  const targetId = (
    bestJob?.uniprotId ||
    (typeof summary.uniprotId === 'string' ? summary.uniprotId : '') ||
    project.targetIds[0] ||
    project.constructs.find(c => c.targetId)?.targetId ||
    ''
  ).trim().toUpperCase()

  // 2) 从 KbTarget 读取完整特征（Signal / Transmembrane / Domain / 序列 / 关联 PDB 宿主）
  const kbTarget = targetId
    ? await db.kbTarget.findUnique({
        where: { id: targetId },
        include: {
          structures: {
            include: {
              structure: {
                select: {
                  pdbId: true,
                  method: true,
                  resolution: true,
                  hostOrganismsJson: true,
                },
              },
            },
            take: 40,
          },
        },
      })
    : null

  if (!bestJob && !kbTarget) {
    throw new Error('该项目尚未关联 TargetEval 评估报告，且靶点未入库知识库，请先发起或关联评估')
  }

  const proteinName =
    kbTarget?.proteinName ||
    (typeof summary.proteinName === 'string' && summary.proteinName) ||
    bestJob?.title ||
    targetId ||
    project.name

  const features = safeJson<UniprotFeature[]>(kbTarget?.featuresJson, [])
  const afDomains = Array.isArray(summary.afDomains) ? (summary.afDomains as AfDomainRange[]) : []
  const sequence = kbTarget?.sequence || null
  const seqLen =
    kbTarget?.sequenceLength ||
    sequence?.length ||
    (typeof summary.sequenceLength === 'number' ? summary.sequenceLength : null)

  // 3) 信号肽与跨膜区解析
  const signalFeat = features.find(f => /^signal/i.test(f.type))
  const signalEnd = signalFeat && signalFeat.end > 0 ? signalFeat.end : null
  const tmFeats = features
    .filter(f => /^transmembrane/i.test(f.type) && f.begin > 0 && f.end >= f.begin)
    .sort((a, b) => a.begin - b.begin)
  const isMembrane = tmFeats.length > 0
  const tmStart = tmFeats[0]?.begin ?? null
  const tmEnd = tmFeats[tmFeats.length - 1]?.end ?? null
  const tmSpan = tmStart && tmEnd ? `${tmStart}-${tmEnd}` : null
  const hasGlycosylation = features.some(f => /glycosylation/i.test(f.type))
  const isHumanOrMammalian = /homo sapiens|mus musculus|rattus/i.test(kbTarget?.organism ?? '')

  // 4) 统计历史 PDB 表达宿主频次，推导优先宿主 & 备选宿主
  const hostCounts = new Map<string, number>()
  const addHost = (raw: unknown) => {
    if (typeof raw !== 'string') return
    const norm = normalizeHostLabel(raw)
    if (norm) hostCounts.set(norm, (hostCounts.get(norm) ?? 0) + 1)
  }
  for (const p of jobPdbs) {
    if (Array.isArray(p.hostOrganisms)) {
      for (const h of p.hostOrganisms) addHost(h)
    }
  }
  for (const link of kbTarget?.structures ?? []) {
    const hosts = safeJson<string[]>(link.structure.hostOrganismsJson, [])
    for (const h of hosts) addHost(h)
  }

  const rankedHosts = [...hostCounts.entries()].sort((a, b) => b[1] - a[1])
  let preferredHost = ''
  let backupHost = ''
  let hostReason = ''

  if (rankedHosts.length > 0) {
    preferredHost = rankedHosts[0][0]
    backupHost = rankedHosts[1]?.[0] || (preferredHost === 'HEK293F' ? 'Sf9' : 'HEK293F')
    hostReason = `基于 ${rankedHosts.reduce((s, x) => s + x[1], 0)} 条历史 PDB 记录统计：${rankedHosts.slice(0, 3).map(([h, c]) => `${h}(${c})`).join(' > ')}`
  } else if (isMembrane || hasGlycosylation || signalEnd) {
    preferredHost = 'HEK293F'
    backupHost = 'Sf9'
    hostReason = isMembrane
      ? `检测到 ${tmFeats.length} 个跨膜螺旋，优先推荐哺乳动物 HEK293F 瞬转/BacMam 与 Sf9 昆虫细胞`
      : '含信号肽或糖基化修饰特征，优先推荐真核表达系统 HEK293F / Sf9'
  } else if (isHumanOrMammalian && (seqLen ?? 0) > 600) {
    preferredHost = 'Sf9'
    backupHost = 'HEK293F'
    hostReason = `真核大分子量蛋白（${seqLen} aa），推荐 Sf9 昆虫细胞与 HEK293F 并行筛选`
  } else {
    preferredHost = 'E. coli BL21(DE3)'
    backupHost = 'Sf9'
    hostReason = '无跨膜/分泌信号特征，优先尝试大肠杆菌 BL21(DE3) 表达，备选 Sf9'
  }

  // 4.5) 融合 KbTarget 历史复盘经验权重校准（Phase 14 Retrospective Loop）
  const expCal = await getTargetExperienceCalibration(targetId).catch(() => null)
  if (expCal?.recommendedHostOverride) {
    const calHost = normalizeHostLabel(expCal.recommendedHostOverride) || expCal.recommendedHostOverride
    if (calHost && calHost !== preferredHost) {
      backupHost = preferredHost || backupHost
      preferredHost = calHost
    }
    if (expCal.calibrationNotes.length > 0) {
      hostReason = `${hostReason}；【内部复盘校准】${expCal.calibrationNotes[0]}`
    }
  }

  const primaryPreset = hostToPreset(preferredHost, isMembrane)
  const solublePreset = hostToPreset(
    preferredHost === 'HEK293F' && !hasGlycosylation ? 'Sf9' : preferredHost,
    false,
  )

  // 5) 生成去重构建体矩阵
  const existingKeys = new Set(
    project.constructs.map(c => `${c.name.trim().toLowerCase()}|${(c.range ?? '').trim()}`),
  )
  const existingRanges = new Set(
    project.constructs.map(c => (c.range ?? '').trim()).filter(Boolean),
  )

  const shortPrefix = (targetId || proteinName.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 12) || 'Target')
  const proposals: ProposedConstructItem[] = []
  const seenRanges = new Set<string>()

  const pushProposal = (item: Omit<ProposedConstructItem, 'key' | 'alreadyExists'>) => {
    const cleanRange = item.range.trim()
    if (cleanRange && seenRanges.has(`${item.category}:${cleanRange}`)) return
    if (cleanRange) seenRanges.add(`${item.category}:${cleanRange}`)
    const alreadyExists =
      existingKeys.has(`${item.name.trim().toLowerCase()}|${cleanRange}`) ||
      (Boolean(cleanRange) && existingRanges.has(cleanRange))
    proposals.push({
      ...item,
      key: `${item.category}-${proposals.length + 1}`,
      alreadyExists,
    })
  }

  // 5.1 全长 / 去信号肽全长
  if (seqLen && seqLen > 0) {
    const flStart = signalEnd ? signalEnd + 1 : 1
    const rangeStr = `${flStart}-${seqLen}`
    pushProposal({
      name: signalEnd ? `${shortPrefix}_FL_dSP` : `${shortPrefix}_FL`,
      targetId,
      range: rangeStr,
      mutation: signalEnd ? `ΔSP(1-${signalEnd})` : undefined,
      vector: primaryPreset.vector,
      tag: primaryPreset.tag,
      host: primaryPreset.host,
      sequence: sliceSeq(sequence, flStart, seqLen),
      rationale: [
        signalEnd ? `去除 N 端信号肽（1-${signalEnd}）的成熟全长构建体` : `全长野生型构建体（1-${seqLen} aa）`,
        isMembrane ? `含 ${tmFeats.length} 次跨膜区（TM: ${tmSpan}），需搭配去垢剂/Nanodisc 增溶` : '',
      ].filter(Boolean).join('；'),
      category: 'full_length',
    })
  }

  // 5.2 跨膜区边界截短（TM-Core / 胞外域 ECD / 胞内域 ICD）
  if (isMembrane && tmStart && tmEnd && seqLen) {
    const coreStart = Math.max(signalEnd ? signalEnd + 1 : 1, tmStart - 25)
    const coreEnd = Math.min(seqLen, tmEnd + 25)
    if (coreStart > (signalEnd ? signalEnd + 1 : 1) + 25 || seqLen - coreEnd > 25) {
      pushProposal({
        name: `${shortPrefix}_TM_Core`,
        targetId,
        range: `${coreStart}-${coreEnd}`,
        mutation: 'N/C 端柔性无序区截短',
        vector: primaryPreset.vector,
        tag: primaryPreset.tag,
        host: primaryPreset.host,
        sequence: sliceSeq(sequence, coreStart, coreEnd),
        rationale: `围绕跨膜核心（TM: ${tmStart}-${tmEnd}）两端各保留 ~25 aa 侧翼，削减末端柔性以提升电镜均一性`,
        category: 'tm_boundary',
      })
    }

    const ecdStart = signalEnd ? signalEnd + 1 : 1
    const ecdEnd = tmStart - 1
    if (ecdEnd - ecdStart + 1 >= 80) {
      pushProposal({
        name: `${shortPrefix}_ECD`,
        targetId,
        range: `${ecdStart}-${ecdEnd}`,
        mutation: `去除跨膜区(${tmStart}-${seqLen})`,
        vector: solublePreset.vector,
        tag: solublePreset.tag,
        host: solublePreset.host,
        sequence: sliceSeq(sequence, ecdStart, ecdEnd),
        rationale: `跨膜区上游可溶性胞外域（${ecdEnd - ecdStart + 1} aa），适合无去垢剂可溶表达与晶体/配体筛选`,
        category: 'tm_boundary',
      })
    }

    const icdStart = tmEnd + 1
    const icdEnd = seqLen
    if (icdEnd - icdStart + 1 >= 80) {
      const icdPreset = hostToPreset(preferredHost === 'HEK293F' ? 'Sf9' : preferredHost, false)
      pushProposal({
        name: `${shortPrefix}_ICD`,
        targetId,
        range: `${icdStart}-${icdEnd}`,
        mutation: `保留跨膜后胞内域`,
        vector: icdPreset.vector,
        tag: icdPreset.tag,
        host: icdPreset.host,
        sequence: sliceSeq(sequence, icdStart, icdEnd),
        rationale: `跨膜区下游胞内域（${icdEnd - icdStart + 1} aa），可独立表达用于酶活或共晶解析`,
        category: 'tm_boundary',
      })
    }
  }

  // 5.3 结构域截短（UniProt Domain + AlphaFold afDomains）
  const domainCandidates: Array<{ name: string; start: number; end: number; src: string }> = []
  for (const f of features) {
    if (/^domain$/i.test(f.type) && f.end - f.begin + 1 >= 50) {
      domainCandidates.push({ name: f.description || 'Domain', start: f.begin, end: f.end, src: 'UniProt Domain' })
    }
  }
  for (const d of afDomains) {
    if (d.end - d.start + 1 >= 50) {
      const dup = domainCandidates.some(x => Math.abs(x.start - d.start) <= 10 && Math.abs(x.end - d.end) <= 10)
      if (!dup) {
        domainCandidates.push({ name: d.name || 'Domain', start: d.start, end: d.end, src: 'AlphaFold 结构域' })
      }
    }
  }

  for (const dom of domainCandidates.slice(0, 3)) {
    const cleanDom = dom.name.replace(/[^A-Za-z0-9\u4e00-\u9fa5_-]/g, '').slice(0, 18) || 'Dom'
    const overlapsTm = tmFeats.some(tm => tm.begin <= dom.end && tm.end >= dom.start)
    const preset = overlapsTm ? primaryPreset : solublePreset
    pushProposal({
      name: `${shortPrefix}_${cleanDom}`,
      targetId,
      range: `${dom.start}-${dom.end}`,
      vector: preset.vector,
      tag: preset.tag,
      host: preset.host,
      sequence: sliceSeq(sequence, dom.start, dom.end),
      rationale: `${dom.src}「${dom.name}」（${dom.end - dom.start + 1} aa）推荐截短域`,
      category: 'domain',
    })
  }

  // 5.4 高分辨率直接 PDB 已验证区间
  const directPdbLinks = (kbTarget?.structures ?? [])
    .filter(s => s.isDirect && s.chainRanges)
    .sort((a, b) => (a.structure.resolution ?? 99) - (b.structure.resolution ?? 99))
  for (const link of directPdbLinks.slice(0, 2)) {
    const parsed = parsePdbChainRange(link.chainRanges)
    if (!parsed) continue
    const rangeStr = `${parsed.start}-${parsed.end}`
    if (proposals.some(p => p.range === rangeStr)) continue
    const hosts = safeJson<string[]>(link.structure.hostOrganismsJson, [])
    const pdbHost = hosts.map(normalizeHostLabel).find(Boolean) || preferredHost
    const preset = hostToPreset(pdbHost, isMembrane)
    pushProposal({
      name: `${shortPrefix}_PDB_${link.structure.pdbId}`,
      targetId,
      range: rangeStr,
      vector: preset.vector,
      tag: preset.tag,
      host: preset.host,
      sequence: sliceSeq(sequence, parsed.start, parsed.end),
      rationale: `已解析结构 PDB ${link.structure.pdbId}（${link.structure.method || '结构'} ${link.structure.resolution ? `${link.structure.resolution}Å` : ''}）验证过的表达截短区间`,
      category: 'pdb_validated',
    })
  }

  // 5.5 文献 Methods 实测蛋白纯化与载体方案（支持人工勾选与按实际微调）
  const literatureProtocols = await extractLiteratureProtocols({
    targetId,
    maxProtocols: 5,
    maxLiveFetch: 3,
    timeoutMs: 8_000,
  }).catch(() => [])

  const autoVectorSummary = summarizeAutoVectorDesign(literatureProtocols, {
    isMembrane,
    fallbackHost: preferredHost,
  })

  for (const proto of literatureProtocols.slice(0, 4)) {
    const litHost = proto.host ? (normalizeHostLabel(proto.host) || proto.host) : preferredHost
    const litPreset = hostToPreset(litHost, Boolean(proto.detergent) || isMembrane)
    const rangeStr = proto.constructRange || (signalEnd && seqLen ? `${signalEnd + 1}-${seqLen}` : seqLen ? `1-${seqLen}` : 'FL')
    const parsedLitRange = proto.constructRange ? parsePdbChainRange(proto.constructRange) : null
    const tagWithCleavage = [proto.tags || litPreset.tag, proto.cleavageSite].filter(Boolean).join(' / ')
    pushProposal({
      name: `${shortPrefix}_PMID_${proto.pmid}`,
      targetId,
      range: rangeStr,
      mutation: proto.mutations,
      vector: proto.vector || litPreset.vector,
      tag: tagWithCleavage || litPreset.tag,
      host: litHost,
      sequence: parsedLitRange ? sliceSeq(sequence, parsedLitRange.start, parsedLitRange.end) : undefined,
      rationale: `文献 Methods 方案（PMID ${proto.pmid}${proto.year ? `, ${proto.year}` : ''}）：${[
        proto.host ? `宿主 ${proto.host}` : null,
        proto.vector ? `载体 ${proto.vector}` : null,
        proto.detergent ? `去垢剂 ${proto.detergent}` : null,
        proto.affinityStep,
        proto.secColumn ? `SEC ${proto.secColumn}` : null,
      ].filter(Boolean).join(' · ')}`,
      category: 'literature_method',
      purification: {
        sourcePmid: proto.pmid,
        sourceTitle: proto.title,
        cleavageSite: proto.cleavageSite,
        lysisBuffer: proto.lysisBuffer,
        detergent: proto.detergent,
        affinityStep: proto.affinityStep,
        polishingSteps: proto.polishingSteps,
        finalConcentration: proto.finalConcentration,
        methodExcerpt: proto.methodExcerpt,
      },
    })
  }

  // 兜底：若无任何序列长度/域信息，至少生成一个基于首选宿主的初始表达构建体
  if (proposals.length === 0) {
    pushProposal({
      name: `${shortPrefix}_Initial`,
      targetId,
      range: 'FL',
      vector: autoVectorSummary.recommendedVector || primaryPreset.vector,
      tag: [autoVectorSummary.recommendedTag || primaryPreset.tag, autoVectorSummary.recommendedCleavage].filter(Boolean).join(' / '),
      host: autoVectorSummary.recommendedHost || primaryPreset.host,
      rationale: `基于评估报告与自动载体设计总结（${autoVectorSummary.recommendedHost} + ${autoVectorSummary.recommendedVector}）生成的初始筛选构建体`,
      category: 'full_length',
      purification: {
        cleavageSite: autoVectorSummary.recommendedCleavage,
        detergent: autoVectorSummary.recommendedDetergent,
        affinityStep: autoVectorSummary.recommendedAffinity,
        polishingSteps: autoVectorSummary.recommendedPolishing,
      },
    })
  }

  return {
    projectId,
    sourceJobId: bestJob?.id ?? null,
    sourceJobTitle: bestJob?.title ?? null,
    targetId,
    proteinName,
    sequenceLength: seqLen,
    signalEnd,
    tmCount: tmFeats.length,
    tmSpan,
    preferredHost,
    backupHost,
    hostReason,
    autoVectorSummary,
    literatureProtocols,
    proposals,
  }
}

/** 批量将选中的（可经人工微调的）评估/文献构建体与纯化方案写入项目并同步知识库 */
export async function applyEvalConstructMatrix(
  projectId: string,
  items: Array<{
    name: string
    targetId?: string
    range?: string
    mutation?: string
    vector?: string
    tag?: string
    host?: string
    sequence?: string
    rationale?: string
    purification?: ConstructPurificationRecipe
  }>,
  opts?: { savePurificationPlan?: boolean },
): Promise<{ createdCount: number; skippedCount: number; milestoneCreated: boolean }> {
  const project = await getProjectDetail(projectId)
  if (!project) throw new Error('项目不存在')

  const existingKeys = new Set(
    project.constructs.map(c => `${c.name.trim().toLowerCase()}|${(c.range ?? '').trim()}`),
  )

  let createdCount = 0
  let skippedCount = 0
  const protocolSummaries: string[] = []
  let firstBuffer = ''
  let firstDetergent = ''

  for (const item of items) {
    const key = `${item.name.trim().toLowerCase()}|${(item.range ?? '').trim()}`
    if (!item.name.trim() || existingKeys.has(key)) {
      skippedCount++
      continue
    }
    const p = item.purification
    const purifLines = p
      ? [
          p.sourcePmid ? `参考来源：PMID ${p.sourcePmid}` : null,
          p.cleavageSite ? `酶切位点：${p.cleavageSite}` : null,
          p.lysisBuffer ? `裂解/缓冲液：${p.lysisBuffer}` : null,
          p.detergent ? `去垢剂：${p.detergent}` : null,
          p.affinityStep ? `亲和纯化：${p.affinityStep}` : null,
          p.polishingSteps ? `抛光/SEC：${p.polishingSteps}` : null,
          p.finalConcentration ? `目标终浓度：${p.finalConcentration}` : null,
        ].filter(Boolean)
      : []

    if (p?.lysisBuffer && !firstBuffer) firstBuffer = p.lysisBuffer
    if (p?.detergent && !firstDetergent) firstDetergent = p.detergent
    if (purifLines.length > 0) {
      protocolSummaries.push(`【${item.name.trim()}（${item.host || '未定宿主'} / ${item.vector || '未定载体'} / ${item.tag || '未定标签'}）】\n${purifLines.map(l => `- ${l}`).join('\n')}`)
    }

    const noteParts = [
      item.rationale ? `[TargetEval 方案选型] ${item.rationale}` : '[TargetEval 方案选型]',
      purifLines.length > 0 ? `纯化方案：${purifLines.join('；')}` : null,
    ].filter(Boolean)

    await addProjectConstruct(projectId, {
      name: item.name.trim(),
      targetId: item.targetId || undefined,
      range: item.range || undefined,
      mutation: item.mutation || undefined,
      vector: item.vector || undefined,
      tag: item.tag || undefined,
      host: item.host || undefined,
      status: 'designing',
      sequence: item.sequence || undefined,
      notes: noteParts.join('\n'),
    })
    existingKeys.add(key)
    createdCount++
  }

  let milestoneCreated = false
  if (opts?.savePurificationPlan !== false && protocolSummaries.length > 0) {
    await addProjectMilestone(projectId, {
      stage: 'purification',
      title: `选定蛋白表达纯化方案（基于文献 Methods 微调 · ${protocolSummaries.length} 套）`,
      status: 'in_progress',
      params: {
        ...(firstBuffer ? { buffer: firstBuffer.slice(0, 180) } : {}),
        ...(firstDetergent ? { detergent: firstDetergent.slice(0, 120) } : {}),
      },
      notes: protocolSummaries.join('\n\n'),
      recordedAt: new Date().toISOString().slice(0, 10),
    })
    milestoneCreated = true
  }

  if (createdCount > 0 || milestoneCreated) {
    await db.projectActivity.create({
      data: {
        projectId,
        action: 'eval_constructs_generated',
        detail: `从靶点评估与文献 Methods 方案选型写入 ${createdCount} 个构建体${milestoneCreated ? '并生成初始纯化方案记录' : ''}，已同步知识库`,
        actor: 'TargetEval 评估闭环',
      },
    })
    await syncProjectToKb(projectId).catch(() => undefined)
  }

  return { createdCount, skippedCount, milestoneCreated }
}
