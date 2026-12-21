import { z } from 'zod'
import { getKbTargetProfile, queryKbStructures, searchKbChunks } from '@/lib/kb/query'
import type { AgentTool } from '../types'

const SearchInternalExpSchema = z.object({
  query: z.string().min(1),
  targetId: z.string().optional(),
  limit: z.number().int().min(1).max(10).optional(),
})

/**
 * 内部实测经验检索工具：优先查询本实验室 Genius 交付报告与项目复盘卡。
 */
export const searchInternalExperienceTool: AgentTool<typeof SearchInternalExpSchema> = {
  name: 'search_internal_experience',
  label: '检索内部 Genius 实测与项目复盘',
  description:
    '检索本实验室 Genius 交付报告（去垢剂、载网、Blot 参数、表达宿主、实测分辨率）与历史项目失败/成功复盘卡。',
  parameters: SearchInternalExpSchema,
  parameterHint: '{"query":"靶点名或家族/去垢剂关键词","targetId":"可选UniProt","limit":6}',
  async execute(args) {
    const { items } = await searchKbChunks({
      query: args.query,
      targetId: args.targetId?.trim() ? args.targetId.trim().toUpperCase() : undefined,
      sourceTypes: ['genius_report', 'project_retrospective', 'eval_table'],
      limit: args.limit ?? 6,
    })
    if (items.length === 0) {
      return {
        text: '未在内部知识库中命中相关 Genius 实测报告或项目复盘记录。',
        hitCount: 0,
      }
    }
    const formatted = items
      .map(
        (h, idx) =>
          `${idx + 1}. ${h.citationAnchor} [${h.sourceType}] ${h.title}\n${h.content.slice(0, 500)}`,
      )
      .join('\n\n')
    return {
      text: `命中 ${items.length} 条内部实测/复盘记录：\n${formatted}`,
      hitCount: items.length,
    }
  },
}

const QueryKbStructuresSchema = z.object({
  targetId: z.string().optional(),
  method: z.string().optional(),
  maxResolution: z.number().optional(),
  hostOrganism: z.string().optional(),
  limit: z.number().int().min(1).max(15).optional(),
})

/**
 * 结构化 PDB 先例筛选工具（SQL 精确查询，零幻觉）。
 */
export const queryKbStructuresTool: AgentTool<typeof QueryKbStructuresSchema> = {
  name: 'query_kb_structures',
  label: '精确筛选知识库 PDB 结构',
  description: '按 UniProt、实验方法（xray/cryoem/nmr）、分辨率上限或表达宿主筛选知识库已收录 PDB 结构。',
  parameters: QueryKbStructuresSchema,
  parameterHint:
    '{"targetId":"可选UniProt","method":"xray|cryoem|nmr","maxResolution":3.5,"hostOrganism":"HEK/Sf9/coli","limit":10}',
  async execute(args) {
    const { totalMatched, items } = await queryKbStructures({
      targetId: args.targetId?.trim() ? args.targetId.trim().toUpperCase() : undefined,
      method: args.method,
      maxResolution: args.maxResolution,
      hostOrganism: args.hostOrganism,
      limit: args.limit ?? 10,
    })
    if (items.length === 0) {
      return { text: '未查询到符合条件的知识库 PDB 结构。', hitCount: 0 }
    }
    const lines = items.map(r => {
      const ligNames = r.ligands
        .slice(0, 4)
        .map(l => l.compId || l.name || '')
        .filter(Boolean)
        .join(', ')
      return `- ${r.citationAnchor} ${r.method ?? '—'} ${r.resolution != null ? `${r.resolution}Å` : '—'} | 宿主: ${r.hostOrganisms.join(', ') || '—'} | 配体: ${ligNames || '无'}`
    })
    return {
      text: `查询到 ${items.length} 个知识库 PDB 结构（总匹配 ${totalMatched} 个）：\n${lines.join('\n')}`,
      hitCount: items.length,
    }
  },
}

const GetTargetProfileSchema = z.object({
  query: z.string().min(1),
})

/**
 * 靶点知识库档案查询工具。
 */
export const getKbTargetProfileTool: AgentTool<typeof GetTargetProfileSchema> = {
  name: 'get_kb_target_profile',
  label: '读取知识库靶点档案',
  description: '读取知识库中已收录靶点的结构统计、功能与内部历史项目摘要。',
  parameters: GetTargetProfileSchema,
  parameterHint: '{"query":"UniProt ID 或基因名"}',
  async execute(args) {
    const profile = await getKbTargetProfile(args.query)
    if (!profile) {
      return { text: `知识库中暂未收录靶点：${args.query}`, hitCount: 0 }
    }
    return {
      text: JSON.stringify(
        {
          id: profile.id,
          uniprotId: profile.uniprotId,
          proteinName: profile.proteinName,
          organism: profile.organism,
          sequenceLength: profile.sequenceLength,
          counts: profile.counts,
        },
        null,
        2,
      ),
      hitCount: 1,
    }
  },
}
