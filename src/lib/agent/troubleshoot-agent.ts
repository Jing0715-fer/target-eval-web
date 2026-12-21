/**
 * P5-2：湿实验二轮迭代闭环 — Project Troubleshooting Agent（项目失败诊断与二轮构建体救场）。
 *
 * 读取项目现有构建体台账（失败/低表达/聚集记录）、受阻里程碑、关联评估作业的证据快照
 * （llm-ctx.json，若存在）以及人机共治的实验室复盘经验，输出：
 * 1. 根因诊断（likelyRootCauses）
 * 2. 免重新克隆的即时工艺调整建议（immediateProtocolFixes）
 * 3. 可直接一键追加进项目台账的二轮救场构建体（rescueConstructs），并受序列残基边界硬护栏校验。
 */
import type { ReportContext } from '@/lib/eval/report'
import { AgentLoop, generateStructured } from './runtime'
import { analyzeOrderedCoreAndDisorder, toScoreReviewInput } from './construct-designer-agent'
import { createTargetEvidenceTools } from './tools/eval-tools'
import { queryKbStructuresTool, searchInternalExperienceTool } from './tools/kb-tools'
import type { AgentEvent, AgentLlmFn, AgentTool, AgentTraceEntry } from './types'
import {
  RescueConstructSchema,
  SYMPTOM_LABELS,
  TROUBLESHOOT_SYMPTOMS,
  TroubleshootPlanSchema,
  type RescueConstruct,
  type TroubleshootPlan,
  type TroubleshootSymptom,
} from './troubleshoot-shared'

export { RescueConstructSchema, SYMPTOM_LABELS, TROUBLESHOOT_SYMPTOMS, TroubleshootPlanSchema }
export type { RescueConstruct, TroubleshootPlan, TroubleshootSymptom }

export interface PriorConstructSnapshot {
  name: string
  targetId?: string | null
  range?: string | null
  mutation?: string | null
  vector?: string | null
  tag?: string | null
  host?: string | null
  status: string
  expressionLevel?: string | null
  solubility?: string | null
  notes?: string | null
}

export interface PriorMilestoneSnapshot {
  stage: string
  title: string
  status: string
  notes?: string | null
  lessonsLearned?: string | null
}

export interface TroubleshootInput {
  projectCode: string
  projectName: string
  methodGoal?: string | null
  targetIds: string[]
  symptom: TroubleshootSymptom
  symptomDescription?: string
  constructs: PriorConstructSnapshot[]
  milestones?: PriorMilestoneSnapshot[]
  reportCtx?: ReportContext | null
  governedLessons?: string[]
}

export interface TroubleshootOptions {
  signal?: AbortSignal
  llmFn?: AgentLlmFn
  tools?: AgentTool[]
  maxSteps?: number
  onEvent?: (ev: AgentEvent) => void
}

export interface TroubleshootOutcome {
  ok: boolean
  plan: TroubleshootPlan
  usedFallback: boolean
  error?: string
  durationMs: number
  toolTrace: AgentTraceEntry[]
}

/** 解析类似 "22-540" 或 "22–540 aa" 的残基区间，无法解析返回 null */
export function parseResidueRange(rangeStr?: string | null): [number, number] | null {
  if (!rangeStr) return null
  const m = rangeStr.match(/(\d+)\s*[-–—~]\s*(\d+)/)
  if (!m) return null
  const a = Number(m[1])
  const b = Number(m[2])
  if (!Number.isFinite(a) || !Number.isFinite(b) || a < 1 || b <= a) return null
  return [a, b]
}

/**
 * 确定性二轮救场基线（同时作为 Agent 锚点与零失败兜底）。
 */
export function buildDeterministicRescuePlan(input: TroubleshootInput): TroubleshootPlan {
  const targetId = input.targetIds[0] || input.constructs[0]?.targetId || input.projectCode
  const failedOrWeak = input.constructs.filter(
    c =>
      c.status === 'failed' ||
      c.status === 'dropped' ||
      /低|无|包涵体|聚集|沉淀|fail|low|poor|insol/i.test(`${c.expressionLevel ?? ''} ${c.solubility ?? ''} ${c.notes ?? ''}`),
  )
  const latestConstruct = failedOrWeak[0] ?? input.constructs[0]
  const priorHost = latestConstruct?.host || 'E. coli BL21(DE3)'
  const isPriorEcoli = /e\.?\s*coli|大肠杆菌|原核/i.test(priorHost)
  const isMembrane =
    Boolean(input.reportCtx?.uniprot?.features?.some(f => f.type === 'Transmembrane')) ||
    /膜|GPCR|通道|转运|DDM|LMNG|membrane/i.test(
      `${input.projectName} ${input.symptomDescription ?? ''} ${latestConstruct?.notes ?? ''}`,
    )

  // 结合评估快照的 pLDDT / IDR 分析（如有）推导收缩后的安全核心区间
  let seqLen = 0
  let coreRangeStr = latestConstruct?.range || 'FL-ΔIDR'
  if (input.reportCtx) {
    const ordered = analyzeOrderedCoreAndDisorder(input.reportCtx)
    seqLen = ordered.seqLen
    if (ordered.recommendedCoreRange) {
      coreRangeStr = `${ordered.recommendedCoreRange[0]}-${ordered.recommendedCoreRange[1]}`
    } else if (seqLen > 40) {
      const priorSpan = parseResidueRange(latestConstruct?.range)
      if (priorSpan) {
        const shrink = Math.min(15, Math.floor((priorSpan[1] - priorSpan[0]) * 0.08))
        coreRangeStr = `${Math.max(1, priorSpan[0] + shrink)}-${Math.min(seqLen, priorSpan[1] - shrink)}`
      } else {
        coreRangeStr = `1-${seqLen}`
      }
    }
  }

  const symptomLabel = SYMPTOM_LABELS[input.symptom]
  const priorSummary = latestConstruct
    ? `前期构建体「${latestConstruct.name}」（${latestConstruct.range || '区间未标注'}，${priorHost}）`
    : '前期首轮构建体'

  const rescueConstructs: RescueConstruct[] = []
  const immediateProtocolFixes: string[] = []
  const likelyRootCauses: TroubleshootPlan['likelyRootCauses'] = []

  if (input.symptom === 'low_expression' || input.symptom === 'insoluble') {
    likelyRootCauses.push(
      {
        cause: isPriorEcoli ? '原核宿主缺乏真核折叠伴侣或二硫键/糖基化修饰' : 'N/C 端柔性无序区或信号肽处理不当导致表达折损',
        evidence: `${priorSummary}出现${symptomLabel}${input.symptomDescription ? `：${input.symptomDescription.slice(0, 80)}` : ''}`,
        confidence: 'high',
      },
      {
        cause: '融合助溶标签或截短边界未避开疏水暴露面',
        evidence: `现有 ${input.constructs.length} 个构建体尚未覆盖真核/助溶双轨对照`,
        confidence: 'medium',
      },
    )
    immediateProtocolFixes.push(
      isPriorEcoli
        ? '诱导条件降温至 16 °C、0.1–0.2 mM IPTG 过夜诱导，并在裂解缓冲液补加 10% 甘油 + 0.5 M NaCl 或 50 mM L-Arg/L-Glu'
        : '哺乳动物/昆虫细胞转染后 12–16 h 降温至 30–32 °C 并添加 5–10 mM 丁酸钠（Sodium Butyrate）提升产量',
      '全细胞裂解后做 GFP-FSEC 或抗标签 Western 区分「无表达」与「不可溶沉淀」',
    )
    rescueConstructs.push(
      {
        name: `${targetId}-R2-Core-MBP`,
        targetId,
        range: coreRangeStr,
        vector: isPriorEcoli ? 'pET28a-MBP-TEV' : 'pEG BacMam',
        tag: isPriorEcoli ? 'N-His8-MBP-TEV' : 'N-Flag-MBP-3C',
        host: isPriorEcoli ? 'E. coli BL21(DE3)' : 'HEK293F',
        changeFromPrior: `收缩至有序核心区间 (${coreRangeStr}) 并引入大分子助溶标签 MBP`,
        rationale: '切除终端柔性 IDR 降低降解与错折叠，借助 MBP 显著提升可溶表达比例并方便 FSEC 评估单分散性。',
      },
      {
        name: `${targetId}-R2-EukRescue`,
        targetId,
        range: coreRangeStr,
        vector: isMembrane ? 'pEG BacMam' : 'pFastBac1',
        tag: 'C-3C-GFP-TwinStrep',
        host: isPriorEcoli ? 'HEK293F' : 'Sf9 / High Five',
        changeFromPrior: `跨宿主切换（${priorHost} → ${isPriorEcoli ? 'HEK293F' : 'Sf9 / High Five'}）并加 C 端 GFP 荧光监测`,
        rationale: '通过真核折叠机制解决原核包涵体/低表达瓶颈，C-GFP 支持微量裂解液 FSEC 快速筛查单分散峰。',
      },
    )
  } else if (input.symptom === 'aggregation' || input.symptom === 'degradation') {
    likelyRootCauses.push(
      {
        cause: '末端无序环区（IDR）或游离半胱氨酸引发非特异聚集/蛋白酶切',
        evidence: `${priorSummary}表现为${symptomLabel}`,
        confidence: 'high',
      },
      {
        cause: isMembrane ? '去垢剂胶束稳定性不足或缺少胆固醇类稳定剂（CHS）' : '缓冲液 pH 接近理论 pI 或缺少底物/配体稳定构象',
        evidence: `纯化体系未锁定构象或未避开等电点沉淀区`,
        confidence: 'medium',
      },
    )
    immediateProtocolFixes.push(
      isMembrane
        ? '提取与 SEC 体系由 DDM 切换为 0.002% LMNG + 0.0002% CHS 或 0.05% GDN，并全程维持 1–2 mM TCEP'
        : '缓冲液 pH 调整至远离理论 pI 至少 1.5 个单位，补加 2 mM TCEP、5–10% 甘油及 100–200 μM 已知配体/抑制剂',
      '裂解与亲和洗脱全程加入无 EDTA 蛋白酶抑制剂混合物，并在 4 °C 下 24 h 内完成 SEC 精纯',
    )
    rescueConstructs.push(
      {
        name: `${targetId}-R2-ΔIDR-Tight`,
        targetId,
        range: coreRangeStr,
        vector: latestConstruct?.vector || 'pEG BacMam',
        tag: 'C-3C-TwinStrep',
        host: latestConstruct?.host || 'HEK293F',
        changeFromPrior: `紧缩截短边界至 ${coreRangeStr}，切除易聚集/易降解末端无序区`,
        rationale: '去除高 B-factor / 低 pLDDT 末端柔性区与潜在蛋白酶切位点，改善 SEC 对称性与热稳定性（Tm）。',
      },
      {
        name: `${targetId}-R2-Thermostab`,
        targetId,
        range: coreRangeStr,
        mutation: '表面暴露游离 Cys→Ser / 活性失活锁构象突变（需结合序列复核）',
        vector: latestConstruct?.vector || 'pEG BacMam',
        tag: 'N-Flag-3C / C-TwinStrep',
        host: latestConstruct?.host || 'HEK293F',
        changeFromPrior: '引入构象锁定或去聚集点突变并更换高纯度双亲和标签',
        rationale: '减少分子间二硫键交联或催化周转导致的构象异质性，提升单分散峰比例。',
      },
    )
  } else if (input.symptom === 'preferred_orientation' || input.symptom === 'low_resolution') {
    likelyRootCauses.push(
      {
        cause: '气液界面吸附导致颗粒优势取向或局部柔性域拖累三维重构分辨率',
        evidence: `${priorSummary}出现${symptomLabel}`,
        confidence: 'high',
      },
      {
        cause: '颗粒分子量偏小或缺乏特征刚性结构域导致对齐精度受限',
        evidence: `需通过 Fab/Nanobody 增大表观分子量或裁剪柔性环`,
        confidence: 'medium',
      },
    )
    immediateProtocolFixes.push(
      '制样前加入 0.05%–0.1% fluorinated fos-choline-8 (FFC-8) 或 0.02% CHAPSO 改善气液界面取向分布',
      '尝试氧化石墨烯（GO）支撑膜载网，或采用 30°–40° 倾转采集补齐缺失锥（Missing Cone）',
      '引入已知高亲和力配体/抗体 Fab/纳米抗体共孵育锁定单一构象态',
    )
    rescueConstructs.push(
      {
        name: `${targetId}-R2-RigidCore`,
        targetId,
        range: coreRangeStr,
        vector: latestConstruct?.vector || 'pEG BacMam',
        tag: 'C-3C-TwinStrep',
        host: latestConstruct?.host || 'HEK293F',
        changeFromPrior: `裁剪柔性外围至刚性核心 ${coreRangeStr}，减少二维分类模糊`,
        rationale: '降低局部构象摆动对全局对齐的干扰，提升高分辨率局部精修上限。',
      },
      {
        name: `${targetId}-R2-BRIL-Fiducial`,
        targetId,
        range: coreRangeStr,
        vector: latestConstruct?.vector || 'pEG BacMam',
        tag: 'N-BRIL (或 C-ALFAtag 配合 NbALFA)',
        host: latestConstruct?.host || 'HEK293F',
        changeFromPrior: '引入刚性融合标记（BRIL/ALFA-tag）以配合抗 BRIL Fab 或纳米抗体打破对称/取向优势',
        rationale: '增加非对称结构特征并改变表面电荷分布，同时缓解气液界面优势取向与小颗粒对齐困难。',
      },
    )
  } else {
    likelyRootCauses.push({
      cause: '首轮构建体边界与宿主/缓冲体系尚未匹配靶点折叠特征',
      evidence: `${priorSummary}需要结合评估结构域与实验现象进行二轮优化`,
      confidence: 'medium',
    })
    immediateProtocolFixes.push(
      '先以微量 FSEC / nanoDSF（热变性 Tm）并行筛选 4–6 种缓冲液 pH 与稳定剂组合',
      '核对 SDS-PAGE 还原/非还原泳道，排查二硫键错配或蛋白酶降解',
    )
    rescueConstructs.push({
      name: `${targetId}-R2-CoreOpt`,
      targetId,
      range: coreRangeStr,
      vector: isPriorEcoli ? 'pEG BacMam' : 'pFastBac1',
      tag: 'C-3C-GFP-His8',
      host: isPriorEcoli ? 'HEK293F' : 'Sf9',
      changeFromPrior: `切换备选表达宿主并收敛至核心区间 ${coreRangeStr}`,
      rationale: '以核心有序域 + 荧光 FSEC 标签快速验证二轮可溶表达与单分散性。',
    })
  }

  return {
    diagnosisSummary: `针对「${input.projectName}」当前出现的${symptomLabel}，综合前期 ${input.constructs.length} 个构建体记录，优先建议在保留核心折叠区间（${coreRangeStr}）的基础上并行推进即时缓冲/制样优化与二轮救场构建体迭代。`,
    likelyRootCauses,
    immediateProtocolFixes,
    rescueConstructs,
    referencedLessons: (input.governedLessons ?? []).slice(0, 3),
  }
}

/** 校验二轮救场构建体的残基区间是否越界（当存在评估序列时强制执行硬护栏） */
function validateRescueBounds(plan: TroubleshootPlan, seqLen: number): string | null {
  if (seqLen <= 0) return null
  for (const c of plan.rescueConstructs) {
    const parsed = parseResidueRange(c.range)
    if (parsed && (parsed[0] < 1 || parsed[1] > seqLen)) {
      return `二轮构建体「${c.name}」残基区间 ${parsed[0]}-${parsed[1]} 超出序列全长 1-${seqLen} aa`
    }
  }
  return null
}

/**
 * 执行项目故障诊断与二轮救场 Agent。
 */
export async function runProjectTroubleshootAgent(
  input: TroubleshootInput,
  opts: TroubleshootOptions = {},
): Promise<TroubleshootOutcome> {
  const start = Date.now()
  const baseline = buildDeterministicRescuePlan(input)
  const seqLen = input.reportCtx?.sequence?.length ?? 0

  const tools: AgentTool[] = opts.tools ?? [
    searchInternalExperienceTool,
    queryKbStructuresTool,
    ...(input.reportCtx ? createTargetEvidenceTools(toScoreReviewInput(input.reportCtx)) : []),
  ]

  const priorConstructLines =
    input.constructs.length > 0
      ? input.constructs
          .slice(0, 10)
          .map(
            (c, i) =>
              `${i + 1}. ${c.name} | 区间:${c.range || '未填'} | 宿主:${c.host || '未填'} | 载体:${c.vector || '未填'} | 标签:${c.tag || '未填'} | 状态:${c.status} | 表达:${c.expressionLevel || '—'} | 溶解度:${c.solubility || '—'} | 备注:${c.notes || '—'}`,
          )
          .join('\n')
      : '（当前项目尚无历史构建体记录）'

  const milestoneLines = (input.milestones ?? [])
    .filter(m => m.status === 'failed' || m.status === 'blocked' || m.lessonsLearned)
    .slice(0, 6)
    .map(m => `- [${m.stage}/${m.status}] ${m.title}：${m.lessonsLearned || m.notes || ''}`)
    .join('\n')

  const lessonLines = (input.governedLessons ?? []).slice(0, 5).join('\n- ')

  const systemPrompt = [
    '你是资深结构生物学湿实验故障诊断与蛋白工程专家（Project Troubleshooting Agent）。',
    '任务：基于项目已失败/受阻的构建体台账、故障现象、实验室复盘经验及（如有）靶点序列结构证据，输出根因诊断、即时工艺补救方案与 2–4 个可落地的二轮救场构建体。',
    '硬性护栏：',
    seqLen > 0
      ? `1. 若给出数字残基区间（如 "25-380"），必须严格位于 1-${seqLen} aa 内，绝不允许编造越界残基号。`
      : '1. 遵循项目已有构建体命名与区间风格，不编造不存在的结构域编号。',
    '2. 二轮构建体必须明确相对首轮的具体改动（changeFromPrior），避免重复已失败的配置。',
    '3. 可按需调用工具检索内部历史复盘或靶点 PDB/结构域细节后再作答。',
  ].join('\n')

  const userPrompt = [
    `项目：${input.projectCode} · ${input.projectName}（目标方法：${input.methodGoal || '未指定'}，靶点：${input.targetIds.join(', ') || '未指定'}）`,
    `当前故障类型：${SYMPTOM_LABELS[input.symptom]}`,
    input.symptomDescription ? `实验人员观察描述：${input.symptomDescription}` : '',
    `\n现有构建体台账：\n${priorConstructLines}`,
    milestoneLines ? `\n受阻里程碑与记录：\n${milestoneLines}` : '',
    lessonLines ? `\n已审核的实验室复盘经验：\n- ${lessonLines}` : '',
    `\n确定性基线参考（可在此基础上结合工具证据进一步优化）：\n${JSON.stringify(baseline)}`,
  ]
    .filter(Boolean)
    .join('\n')

  let toolTrace: AgentTraceEntry[] = []

  try {
    const loop = new AgentLoop({
      name: 'project_troubleshoot',
      systemPrompt,
      tools,
      maxSteps: opts.maxSteps ?? 4,
      llmFn: opts.llmFn,
      onEvent: opts.onEvent,
    })

    const loopRes = await loop.run(userPrompt, opts.signal)
    toolTrace = loopRes.trace

    if (opts.signal?.aborted) {
      return {
        ok: false,
        plan: baseline,
        usedFallback: true,
        error: '请求已取消',
        durationMs: Date.now() - start,
        toolTrace,
      }
    }

    const structured = await generateStructured({
      schema: TroubleshootPlanSchema,
      system: `${systemPrompt}\n请严格按 JSON Schema 输出最终故障诊断与二轮救场方案。`,
      user: `基于以下分析结果与工具取证，生成严格符合 Schema 的最终 JSON：\n\n${(loopRes.text || userPrompt).slice(0, 6000)}`,
      llmFn: opts.llmFn,
      signal: opts.signal,
      maxTokens: 3072,
      maxRepairs: 1,
    })

    if (!structured.ok || !structured.data) {
      return {
        ok: false,
        plan: baseline,
        usedFallback: true,
        error: structured.error || '二轮救场方案结构化解析失败，已安全降级为确定性基线',
        durationMs: Date.now() - start,
        toolTrace,
      }
    }

    const boundErr = validateRescueBounds(structured.data, seqLen)
    if (boundErr) {
      return {
        ok: false,
        plan: baseline,
        usedFallback: true,
        error: boundErr,
        durationMs: Date.now() - start,
        toolTrace,
      }
    }

    return {
      ok: true,
      plan: structured.data,
      usedFallback: false,
      durationMs: Date.now() - start,
      toolTrace,
    }
  } catch (err) {
    return {
      ok: false,
      plan: baseline,
      usedFallback: true,
      error: err instanceof Error ? err.message : '故障诊断执行异常，已安全降级为确定性基线',
      durationMs: Date.now() - start,
      toolTrace,
    }
  }
}
