import { z } from 'zod'
import type { ScoreReviewInput } from '@/lib/eval/score-llm'
import type { AgentTool } from '../types'

const InspectCurrentStructuresSchema = z.object({
  method: z.enum(['all', 'xray', 'cryoem', 'nmr']).optional(),
  maxResolution: z.number().positive().optional(),
  ligandQuery: z.string().optional(),
  limit: z.number().int().min(1).max(20).optional(),
})

const InspectHomologAndDomainsSchema = z.object({
  minIdentity: z.number().min(0).max(100).optional(),
  featureType: z.enum(['all', 'transmembrane', 'domain', 'disordered', 'signal']).optional(),
  limit: z.number().int().min(1).max(20).optional(),
})

/**
 * 基于当前评估上下文构造零延迟、零幻觉的结构生物学专有工具：
 * 1. inspect_current_structures：按方法/分辨率/配体关键词钻取当前靶点已收集的直接 PDB 条目；
 * 2. inspect_homolog_and_domains：钻取同源 BLAST 模板（序列一致性/覆盖残基数与占比/方法）与 UniProt 结构域/跨膜/无序区边界。
 */
export function createTargetEvidenceTools(input: ScoreReviewInput): AgentTool[] {
  const inspectCurrentStructuresTool: AgentTool<typeof InspectCurrentStructuresSchema> = {
    name: 'inspect_current_structures',
    label: '钻取当前靶点 PDB 明细',
    description:
      '按实验方法（xray/cryoem/nmr）、分辨率上限或配体关键词筛选当前靶点已解析的直接 PDB 条目（返回精确 PDB ID、分辨率、表达宿主、配体与链范围）。',
    parameters: InspectCurrentStructuresSchema,
    parameterHint: '{"method":"all|xray|cryoem|nmr","maxResolution":3.0,"ligandQuery":"可选配体名","limit":8}',
    async execute(args) {
      const method = args.method ?? 'all'
      const ligQ = args.ligandQuery?.trim().toLowerCase()
      const limit = args.limit ?? 8

      const filtered = input.directPdbs.filter(p => {
        if (method === 'xray' && !p.isXray) return false
        if (method === 'cryoem' && !p.isCryoem) return false
        if (method === 'nmr' && !p.isNmr) return false
        if (args.maxResolution != null && (p.resolution == null || p.resolution > args.maxResolution)) {
          return false
        }
        if (ligQ) {
          const hitLig = p.ligands.some(l => l.toLowerCase().includes(ligQ))
          const hitTitle = p.title.toLowerCase().includes(ligQ)
          if (!hitLig && !hitTitle) return false
        }
        return true
      })

      if (filtered.length === 0) {
        return {
          text: `当前靶点共 ${input.directPdbs.length} 个直接 PDB，未命中符合筛选条件的条目。`,
          hitCount: 0,
        }
      }

      const sorted = [...filtered].sort((a, b) => {
        const ra = a.resolution ?? 99
        const rb = b.resolution ?? 99
        return ra - rb
      })
      const top = sorted.slice(0, limit)
      const lines = top.map(p => {
        const resStr = p.resolution != null ? `${p.resolution.toFixed(2)}Å` : '—'
        const ligs = p.ligands.slice(0, 4).join(', ') || '无小分子配体'
        // 显式标注宿主缺失，避免模型凭空臆测“哺乳动物表达体系”等未收录信息
        const host = p.hostOrganisms?.length
          ? ` | 宿主: ${p.hostOrganisms.slice(0, 2).join('/')}`
          : ' | 宿主: 未收录（勿臆测表达体系）'
        const range = p.chainRanges ? ` | 区间: ${p.chainRanges}` : ''
        return `- ${p.pdbId} | ${p.method} | ${resStr}${host}${range} | 配体: ${ligs} | ${p.title.slice(0, 80)}`
      })

      return {
        text: `当前靶点命中 ${filtered.length} 个直接 PDB（按分辨率展示前 ${top.length} 个）：\n${lines.join('\n')}`,
        hitCount: filtered.length,
      }
    },
  }

  const inspectHomologAndDomainsTool: AgentTool<typeof InspectHomologAndDomainsSchema> = {
    name: 'inspect_homolog_and_domains',
    label: '核查同源模板与结构域边界',
    description:
      '查看当前靶点的 BLAST 同源结构模板（按序列一致性排序）以及 UniProt 跨膜螺旋、结构域、信号肽和内在无序区残基区间，用于判断截短构建或同源建模可行性。',
    parameters: InspectHomologAndDomainsSchema,
    parameterHint: '{"minIdentity":30,"featureType":"all|transmembrane|domain|disordered|signal","limit":10}',
    async execute(args) {
      const fType = args.featureType ?? 'all'
      const limit = args.limit ?? 10
      // 当调用方只指定了具体 featureType 而未指定 minIdentity 时，仅聚焦序列特征段，避免无关同源模板稀释计数
      const includeHomologs = fType === 'all' || args.minIdentity != null
      const minId = args.minIdentity ?? 0

      const hits = includeHomologs
        ? [...input.blastHits]
            .filter(b => b.identity >= minId)
            .sort((a, b) => b.identity - a.identity)
            .slice(0, limit)
        : []

      const matchedFeatures = input.features.filter(f => {
        if (fType === 'all') return true
        if (fType === 'transmembrane') return f.type === 'Transmembrane' || f.type === 'Intramembrane'
        if (fType === 'domain') return f.type === 'Domain' || f.type === 'Repeat'
        if (fType === 'disordered') {
          return f.type === 'Region' && /disorder|low complexity|flexible/i.test(f.description)
        }
        if (fType === 'signal') return f.type === 'Signal' || f.type === 'Propeptide'
        return true
      })

      const parts: string[] = []
      if (includeHomologs) {
        if (hits.length > 0) {
          parts.push(
            `【同源模板 Top ${hits.length}（总计 ${input.blastHits.length} 条）】\n` +
              hits
                .map(b => {
                  const resStr = b.resolution != null ? `${b.resolution.toFixed(2)}Å` : '—'
                  // N1 修复：upstream queryCoverage 存的是覆盖残基数（queryTo - queryFrom + 1），不是百分比
                  const covAa = Math.round(b.queryCoverage)
                  const covPct =
                    input.sequenceLength > 0
                      ? Math.min(100, Math.round((covAa / input.sequenceLength) * 100))
                      : null
                  const covStr =
                    covPct != null ? `覆盖 ${covAa} aa（约占全长 ${covPct}%）` : `覆盖 ${covAa} aa`
                  const rangeStr =
                    b.queryFrom != null && b.queryTo != null ? ` | 查询区间 ${b.queryFrom}-${b.queryTo}` : ''
                  return `- ${b.pdbId} | ${b.method} ${resStr} | Identity ${b.identity.toFixed(1)}% | ${covStr}${rangeStr} | E-value ${b.evalueRaw || b.evalue}`
                })
                .join('\n'),
          )
        } else {
          parts.push(`【同源模板】无满足 identity ≥ ${minId}% 的 BLAST 同源结构。`)
        }
      }

      if (matchedFeatures.length > 0) {
        const shown = matchedFeatures.slice(0, limit)
        parts.push(
          `【序列特征（命中 ${matchedFeatures.length} 条，展示前 ${shown.length} 条）】\n` +
            shown
              .map(f => `- [${f.type}] ${f.begin}-${f.end} aa: ${f.description || '—'}`)
              .join('\n'),
        )
      } else {
        parts.push(`【序列特征】未命中类型为 ${fType} 的 UniProt 注释特征。`)
      }

      return {
        text: parts.join('\n\n'),
        hitCount: includeHomologs ? hits.length + matchedFeatures.length : matchedFeatures.length,
        meta: {
          homologCount: hits.length,
          featureCount: matchedFeatures.length,
        },
      }
    },
  }

  return [inspectCurrentStructuresTool, inspectHomologAndDomainsTool]
}
