/**
 * 评估历史（单靶点 EvaluationJob / 合并报告 BatchReport）↔ 项目台账（Project）
 * 双向联动徽标的纯函数映射工具（零 DB / 服务端依赖，供 API Route 与单元测试复用）。
 */

export interface LinkedProjectBadge {
  id: string
  code: string
  name: string
  stage: string
}

export interface ProjectJobLinkRow extends LinkedProjectBadge {
  jobIdsJson: string | null
}

export interface ProjectBatchLinkRow extends LinkedProjectBadge {
  batchReportId: string | null
}

function appendUniqueBadge(
  map: Map<string, LinkedProjectBadge[]>,
  key: string,
  badge: LinkedProjectBadge,
): void {
  const arr = map.get(key) ?? []
  if (!arr.some(item => item.id === badge.id)) {
    arr.push(badge)
  }
  map.set(key, arr)
}

function parseJobIdsJson(raw: string | null | undefined): string[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((x): x is string => typeof x === 'string')
      .map(x => x.trim())
      .filter(Boolean)
  } catch {
    return []
  }
}

/**
 * 基于 Project.jobIdsJson 反查每个 jobId 关联的项目徽标列表（自动去重并容错畸形 JSON）。
 */
export function buildLinkedProjectsByJobId(
  projects: ProjectJobLinkRow[],
  targetJobIds: Iterable<string>,
): Map<string, LinkedProjectBadge[]> {
  const map = new Map<string, LinkedProjectBadge[]>()
  const jobIdSet = new Set(targetJobIds)
  if (jobIdSet.size === 0 || projects.length === 0) return map

  for (const p of projects) {
    const jids = parseJobIdsJson(p.jobIdsJson)
    if (jids.length === 0) continue
    const badge: LinkedProjectBadge = {
      id: p.id,
      code: p.code,
      name: p.name,
      stage: p.stage,
    }
    for (const jid of jids) {
      if (!jobIdSet.has(jid)) continue
      appendUniqueBadge(map, jid, badge)
    }
  }
  return map
}

/**
 * 基于 Project.batchReportId 反查每个合并报告关联的项目徽标列表（自动去重）。
 */
export function buildLinkedProjectsByBatchId(
  projects: ProjectBatchLinkRow[],
  targetBatchIds?: Iterable<string>,
): Map<string, LinkedProjectBadge[]> {
  const map = new Map<string, LinkedProjectBadge[]>()
  if (projects.length === 0) return map
  const filterSet = targetBatchIds ? new Set(targetBatchIds) : null
  if (filterSet && filterSet.size === 0) return map

  for (const p of projects) {
    const bid = p.batchReportId?.trim()
    if (!bid) continue
    if (filterSet && !filterSet.has(bid)) continue
    appendUniqueBadge(map, bid, {
      id: p.id,
      code: p.code,
      name: p.name,
      stage: p.stage,
    })
  }
  return map
}
