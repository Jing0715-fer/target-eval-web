/**
 * 多阶段 Agentic 靶点评估复核编排器（Phase A+B 核心引擎）。
 *
 * 将原有的「单次 llmChat 调分」升级为三阶段可验证 Agent 工作流：
 * 1. Triage & Skill 渐进加载：按膜蛋白、小分子量、复合物、成熟 X-ray 先例自动挂载领域技能；
 * 2. 多轮 Specialist Agent（基于 AgentLoop）：可主动调用知识库工具检索内部 Genius 实测报告、
 *    项目复盘卡与 PDB 先例，输出 Zod 严格校验的 [-2, +2] 整数增量（delta）提案；
 * 3. 独立 Critic Agent 自检与定向修订：核查事实一致性、防止绝对分误填或与内部复盘矛盾，
 *    Critic 失败时严格 fail-closed（绝不静默标通过），发现问题时触发最多 1 轮定向修订。
 */
import { z } from 'zod'
import type { FullScoreResult } from '@/lib/eval/score'
import {
  LLM_ADJUST_MAX,
  reviewScoresWithLlm,
  type ScoreReviewInput,
  type ScoreReviewOutcome,
  type ScoreReviewProposal,
} from '@/lib/eval/score-llm'
import { AgentLoop, extractJsonObject, generateStructured } from './runtime'
import { selectEvalSkills } from './skills/eval-skills'
import { loadDynamicRetrospectiveSkills } from './skills/retrospective-skills'
import { getKbTargetProfileTool, queryKbStructuresTool, searchInternalExperienceTool } from './tools/kb-tools'
import { createTargetEvidenceTools } from './tools/eval-tools'
import { createExternalEvidenceTools } from './tools/external-evidence-tools'
import { createRoleRoutedLlmFn, type RoleModelMap } from './model-router'
import type { AgentEvent, AgentLlmFn, AgentSkill, AgentTool, AgentTraceEntry } from './types'

/**
 * 严格校验相对规则基线的整数增量（delta ∈ [-2, +2]）。
 * 严禁静默钳制：若模型误填绝对分（如 5/8/9），直接拒绝并触发 Schema Repair 纠偏。
 */
const deltaField = (label: string) =>
  z
    .number()
    .int(`${label} 必须是整数增量（delta），不可为小数`)
    .min(-LLM_ADJUST_MAX, `${label} 必须是 -${LLM_ADJUST_MAX} 到 +${LLM_ADJUST_MAX} 的相对增量（delta），严禁填写绝对分`)
    .max(LLM_ADJUST_MAX, `${label} 必须是 -${LLM_ADJUST_MAX} 到 +${LLM_ADJUST_MAX} 的相对增量（delta），严禁填写绝对分`)

const ScoreProposalSchema = z.object({
  xray: deltaField('xray'),
  cryoem: deltaField('cryoem'),
  nmr: deltaField('nmr'),
  confidence: z.enum(['high', 'medium', 'low']).default('medium'),
  notes: z.object({
    xray: z.string().default('维持系统规则分'),
    cryoem: z.string().default('维持系统规则分'),
    nmr: z.string().default('维持系统规则分'),
    overall: z.string().default('综合复核完成'),
  }),
})

const CriticVerdictSchema = z.object({
  passed: z.boolean(),
  needsRevision: z.boolean().default(false),
  issues: z.array(z.string()).default([]),
  revisionInstruction: z.string().default(''),
})

export interface AgenticScoreReviewOutcome extends ScoreReviewOutcome {
  skillsLoaded: string[]
  toolTrace: AgentTraceEntry[]
  internalHitCount: number
  criticPassed: boolean
  criticIssues: string[]
  revised: boolean
}

export interface AgenticScoreReviewOptions {
  signal?: AbortSignal
  /** 上层用户取消信号（与单步超时信号区分，便于超时时软降级而用户取消时立即中止） */
  parentSignal?: AbortSignal
  /** 允许在单测或自定义场景注入 mock LLM 与工具 */
  llmFn?: AgentLlmFn
  tools?: AgentTool[]
  /** Specialist 最大轮次（默认 3） */
  maxSteps?: number
  /** 是否开启 Critic 校验（默认 true；低预算分段可关闭） */
  enableCritic?: boolean
  /** 是否允许按需调用外部证据补采工具（RCSB 实验详情 + PMC Methods，默认 true） */
  enableExternalTools?: boolean
  /** 是否从历史项目复盘自动沉淀并挂载动态技能（默认 true） */
  enableDynamicSkills?: boolean
  /** 允许外部/单测直接注入预生成的动态技能（跳过 DB 查询） */
  dynamicSkills?: AgentSkill[]
  /** 分角色模型路由覆写（例如为 critic / repair 指定轻量低延迟模型） */
  roleModels?: RoleModelMap
  /** Specialist Agent 就绪回调：传入 steer 函数供运行中实时干预，返回可选清理函数 */
  onAgentReady?: (steer: (instruction: string) => void) => (() => void) | void
  /** 科学家注入的额外假设（供局部重评使用） */
  userHypothesis?: string
  onEvent?: (ev: AgentEvent) => void
}

function buildCompactEvidenceDigest(input: ScoreReviewInput, scores: FullScoreResult): string {
  const pdbs = input.directPdbs
  const xrayCount = pdbs.filter(p => p.isXray).length
  const cryoemCount = pdbs.filter(p => p.isCryoem).length
  const nmrCount = pdbs.filter(p => p.isNmr).length
  const bestRes = pdbs.reduce<number | null>(
    (b, p) => (p.resolution != null && (b == null || p.resolution < b) ? p.resolution : b),
    null,
  )
  const tmCount = input.features.filter(
    f => f.type === 'Transmembrane' || f.type === 'Intramembrane',
  ).length

  return [
    `靶点：${input.targetName ?? '未命名'}${input.uniprotId ? ` (${input.uniprotId})` : ''}`,
    `序列长度：${input.sequenceLength} aa${input.complexLengthAa ? `（复合物交付总长 ${input.complexLengthAa} aa）` : ''} | 跨膜区：${tmCount} 段 | 结构覆盖率：${Math.round(input.coveragePercent)}%`,
    `直接 PDB：共 ${pdbs.length} 个（X-ray ${xrayCount} / Cryo-EM ${cryoemCount} / NMR ${nmrCount}，最优分辨率 ${bestRes != null ? `${bestRes} Å` : '无'}）`,
    `同源 BLAST 命中：${input.blastHits.length} 个 | 配体种类：${input.ligandCount ?? 0} | 文献数：${input.literatureCount ?? 0}`,
    input.gapText ? `未覆盖区间：${input.gapText}` : '',
    input.interactionBinarySummary ? `互作伙伴：${input.interactionBinarySummary}` : '',
    input.goal ? `客户目标（仅作语境，禁止为迎合目标虚增分数）：${input.goal}` : '',
    `规则基线评分：X-ray ${scores.xray.score}/10 (${scores.rationale.xray}) | Cryo-EM ${scores.cryoem.score}/10 (${scores.rationale.cryoem}) | NMR ${scores.nmr.score}/10 (${scores.rationale.nmr}) | 总体 ${scores.overall.score}/10`,
  ]
    .filter(Boolean)
    .join('\n')
}

const SPECIALIST_SYSTEM = `你是 TargetEval 的资深结构生物学评审专家 Agent（CRO 评审视角）。
你的职责是在「规则基线评分」之上，结合主动检索到的内部 Genius 实测/项目复盘与知识库 PDB 先例，输出精准的专家复核提案。

【最关键字段语义（严禁违反）】：
- xray、cryoem、nmr 必须是**相对规则基线分的整数增量（delta）**，取值严格限定为 -2、-1、0、1、2！
- **严禁填写绝对分！** 例如：规则基线 X-ray 为 8/10，若你认为应维持 8 分必须填 "xray": 0（绝不能填 8）；若认为应从 6 分下调至 5 分必须填 "xray": -1（绝不能填 5）；若认为应从 6 分上调至 7 分必须填 "xray": 1。
- 证据不足以支持调分时填 0；不得为迎合客户目标虚增分数。

工作原则：
1. 若靶点有 UniProt ID、名称或跨膜/膜蛋白/复合物特征，可先调用 1 次 search_internal_experience 检索本实验室 Genius 实测报告与历史复盘卡，必要时再调用 query_kb_structures 核对宿主/分辨率先例。
2. 严禁编造证据中不存在的 PDB ID、分辨率、去垢剂或内部项目记录；若未命中内部经验，直接基于给定规则证据判断即可。
3. 最终输出必须是一个合法 JSON 对象（不要包裹 markdown 代码块）：
{"xray":0,"cryoem":0,"nmr":0,"confidence":"high|medium|low","notes":{"xray":"一句话理由","cryoem":"一句话理由","nmr":"一句话理由","overall":"综合复核结论"}}`

const CRITIC_SYSTEM = `你是独立的靶点评估质检专家（Critic Agent）。请严格审查【专家复核提案】是否存在以下问题：
1. 增量口径错误：提案中的 xray/cryoem/nmr 是相对规则基线的整数增量（delta，范围 -2..+2），若 notes 写“维持原分”但对应 delta 不为 0，或 notes 写“下调”但 delta 为正，必须驳回；
2. 事实幻觉：引用了给定证据与工具返回中完全不存在的 PDB ID、分辨率、宿主或内部项目结论；
3. 内部经验冲突：工具返回中已有本实验室 Genius 实测失败/聚集复盘，但专家却盲目上调该路线分数或完全忽略风险；
4. 迎合偏置：明显为了迎合客户目标而在缺乏结构先例支持时上调分数。

只输出合法 JSON：
{"passed":true,"needsRevision":false,"issues":[],"revisionInstruction":""}
注：只有存在明确事实冲突、增量口径矛盾或逻辑矛盾时才将 passed 设为 false、needsRevision 设为 true，并给出简明 revisionInstruction；微小措辞差异请放行（passed=true）。`

function parseProposalFromText(raw: string): ScoreReviewProposal | null {
  const jsonText = extractJsonObject(raw)
  if (!jsonText) return null
  try {
    const parsed = ScoreProposalSchema.safeParse(JSON.parse(jsonText))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

/** 轻量确定性口径自检：检查“维持/不变”文案与非零 delta 是否直接矛盾 */
function findNoteDeltaContradictions(proposal: ScoreReviewProposal): string[] {
  const issues: string[] = []
  const checks: Array<{ key: 'xray' | 'cryoem' | 'nmr'; label: string }> = [
    { key: 'xray', label: 'X-ray' },
    { key: 'cryoem', label: 'Cryo-EM' },
    { key: 'nmr', label: 'NMR' },
  ]
  for (const { key, label } of checks) {
    const delta = proposal[key]
    const note = proposal.notes[key] ?? ''
    if (delta !== 0 && /维持|保持原分|不做调整|无需调整|维持基线/.test(note) && !/上调|下调|降至|升至|\+|-/.test(note)) {
      issues.push(`${label} 增量 delta=${delta}，但理由写明维持原分`)
    }
    if (delta > 0 && /下调|降低|扣分|降至/.test(note) && !/上调|提升|加分/.test(note)) {
      issues.push(`${label} 增量 delta=+${delta} 为正，但理由描述为下调`)
    }
    if (delta < 0 && /上调|提高|加分|升至/.test(note) && !/下调|降低|扣分/.test(note)) {
      issues.push(`${label} 增量 delta=${delta} 为负，但理由描述为上调`)
    }
  }
  return issues
}

/**
 * 多阶段 Agentic 评估复核入口（带严格 delta 校验、fail-closed Critic 及软降级兜底）。
 */
export async function runAgenticScoreReview(
  input: ScoreReviewInput,
  ruleScores: FullScoreResult,
  opts: AgenticScoreReviewOptions = {},
): Promise<AgenticScoreReviewOutcome> {
  const t0 = Date.now()
  const staticSkills = selectEvalSkills(input)
  const dynamicSkills =
    opts.dynamicSkills ??
    (opts.enableDynamicSkills !== false ? await loadDynamicRetrospectiveSkills(input) : [])
  const seenSkillIds = new Set<string>()
  const skills: AgentSkill[] = []
  for (const sk of [...staticSkills, ...dynamicSkills]) {
    if (!seenSkillIds.has(sk.id)) {
      seenSkillIds.add(sk.id)
      skills.push(sk)
    }
  }
  const skillsLoaded = skills.map(s => s.id)
  const tools = opts.tools ?? [
    searchInternalExperienceTool,
    queryKbStructuresTool,
    getKbTargetProfileTool,
    ...createTargetEvidenceTools(input),
    ...(opts.enableExternalTools !== false ? createExternalEvidenceTools({ maxCallsPerRun: 2 }) : []),
  ]
  const digest = buildCompactEvidenceDigest(input, ruleScores)

  const userPrompt = [
    '请对以下靶点执行多维度专家复核，并在需要时先检索本实验室内部 Genius 实测/复盘经验：',
    digest,
    opts.userHypothesis ? `\n【科学家补充假设（请重点评估此条件下的可行性变化）】\n${opts.userHypothesis}` : '',
  ]
    .filter(Boolean)
    .join('\n\n')

  const specialistLlm = createRoleRoutedLlmFn('specialist', opts.llmFn, opts.roleModels)
  const criticLlm = createRoleRoutedLlmFn('critic', opts.llmFn, opts.roleModels)
  const repairLlm = createRoleRoutedLlmFn('repair', opts.llmFn, opts.roleModels)

  try {
    opts.onEvent?.({
      type: 'status',
      phase: 'specialist',
      message: `已加载 ${skillsLoaded.length} 项领域技能，启动专家 Agent 检索内部经验与复核评分…`,
    })

    const specialist = new AgentLoop({
      name: 'target_eval_specialist',
      systemPrompt: SPECIALIST_SYSTEM,
      tools,
      skills,
      maxSteps: opts.maxSteps ?? 3,
      temperature: 0.15,
      maxTokens: 4096,
      llmFn: specialistLlm,
      onEvent: opts.onEvent,
    })

    const detachSteer = opts.onAgentReady?.(instruction => {
      specialist.steer(instruction)
      opts.onEvent?.({
        type: 'status',
        phase: 'steer',
        message: `已注入实时干预指令：${instruction.slice(0, 80)}`,
      })
    })
    let specialistRun: Awaited<ReturnType<AgentLoop['run']>>
    try {
      specialistRun = await specialist.run(userPrompt, opts.signal)
    } finally {
      detachSteer?.()
    }
    if (!specialistRun.ok) {
      throw new Error(specialistRun.error || 'Specialist Agent 执行失败')
    }

    const toolTrace = [...specialistRun.trace]
    const internalHitCount = toolTrace
      .filter(t => t.kind === 'tool' && t.name === 'search_internal_experience')
      .reduce((sum, t) => sum + (t.hitCount ?? 0), 0)

    let proposal = parseProposalFromText(specialistRun.text)
    if (!proposal) {
      // 若最终文本格式不规范或误填绝对分（超出 [-2, +2]），使用 Zod Schema Repair 纠偏
      const repaired = await generateStructured({
        schema: ScoreProposalSchema,
        system:
          '请将给定的专家评估文本严格转换为合法的评分复核 JSON。注意：xray、cryoem、nmr 必须是相对规则基线分的整数增量（delta，范围 -2 到 +2），严禁填写绝对分！维持原分填 0，从 6 降到 5 填 -1，从 6 升到 7 填 1。',
        user: `规则基线：X-ray ${ruleScores.xray.score}/10、Cryo-EM ${ruleScores.cryoem.score}/10、NMR ${ruleScores.nmr.score}/10\n原始输出：\n${specialistRun.text.slice(0, 2500)}`,
        llmFn: repairLlm,
        signal: opts.signal,
        maxTokens: 2560,
        maxRepairs: 1,
      })
      if (repaired.ok && repaired.data) {
        proposal = repaired.data
      }
    }

    if (!proposal) {
      throw new Error('Specialist Agent 未产出合法的 [-2, +2] 评分增量 JSON')
    }

    let criticPassed = opts.enableCritic === false
    let criticIssues: string[] = []
    let revised = false

    // 阶段 3：独立 Critic 质检与最多 1 轮定向修订（fail-closed：失败绝不伪报通过）
    if (opts.enableCritic !== false && !opts.signal?.aborted) {
      opts.onEvent?.({
        type: 'status',
        phase: 'critic',
        message: '启动 Critic Agent 核查事实锚点与增量口径一致性…',
      })

      const toolEvidenceSummary = specialistRun.messages
        .filter(m => m.role === 'tool')
        .map(m => `[${m.toolName}]\n${m.content.slice(0, 1500)}`)
        .join('\n\n')

      const criticRes = await generateStructured({
        schema: CriticVerdictSchema,
        system: CRITIC_SYSTEM,
        user: [
          '【基础证据摘要】',
          digest,
          toolEvidenceSummary ? `\n【本轮工具检索到的内部/先例证据】\n${toolEvidenceSummary}` : '',
          `\n【专家复核提案（xray/cryoem/nmr 均为相对规则基线的 delta 增量）】\n${JSON.stringify(proposal, null, 2)}`,
        ].join('\n'),
        llmFn: criticLlm,
        signal: opts.signal,
        temperature: 0.1,
        // N3 修复：推理模型在 2048 token 下易耗尽思考预算，默认提升至 4096 避免二次翻倍重试
        maxTokens: 4096,
        maxRepairs: 1,
      })

      if (opts.parentSignal?.aborted) {
        throw new Error('用户已取消复核')
      }

      if (criticRes.ok && criticRes.data) {
        criticPassed = criticRes.data.passed
        criticIssues = criticRes.data.issues
        opts.onEvent?.({
          type: 'critic',
          passed: criticPassed,
          issues: criticIssues,
        })
        toolTrace.push({
          step: specialistRun.steps + 1,
          kind: 'critic',
          name: 'critic_verifier',
          summary: criticPassed
            ? 'Critic 校验通过'
            : `发现 ${criticIssues.length} 项问题：${criticIssues.slice(0, 2).join('；')}`,
          durationMs: criticRes.durationMs,
        })

        if (!criticPassed && criticRes.data.needsRevision && !opts.signal?.aborted) {
          const revRes = await generateStructured({
            schema: ScoreProposalSchema,
            system: SPECIALIST_SYSTEM,
            user: [
              userPrompt,
              toolEvidenceSummary ? `\n【已检索到的工具证据】\n${toolEvidenceSummary}` : '',
              `\n【上一版提案（注意 xray/cryoem/nmr 必须是相对规则基线 ${ruleScores.xray.score}/${ruleScores.cryoem.score}/${ruleScores.nmr.score} 的整数增量 -2..+2，维持原分填 0！）】\n${JSON.stringify(proposal)}`,
              `\n【Critic 质检驳回意见（请严格按此修正）】\n问题：${criticIssues.join('；')}\n修订要求：${criticRes.data.revisionInstruction || '修正与证据矛盾之处，维持原分的维度 delta 必须填 0'}`,
            ].join('\n'),
            llmFn: repairLlm,
            signal: opts.signal,
            temperature: 0.1,
            maxTokens: 3072,
            maxRepairs: 1,
          })

          if (revRes.ok && revRes.data) {
            const postIssues = findNoteDeltaContradictions(revRes.data)
            if (postIssues.length === 0) {
              proposal = revRes.data
              revised = true
              toolTrace.push({
                step: specialistRun.steps + 2,
                kind: 'revision',
                name: 'specialist_revision',
                summary: '已根据 Critic 意见完成定向修订并通过增量口径复核',
                durationMs: revRes.durationMs,
              })
            } else {
              // 若修订后仍存在明显文案-增量矛盾，强制归零矛盾维度防止错误调分
              const safeProposal: ScoreReviewProposal = {
                ...revRes.data,
                xray: postIssues.some(i => i.startsWith('X-ray')) ? 0 : revRes.data.xray,
                cryoem: postIssues.some(i => i.startsWith('Cryo-EM')) ? 0 : revRes.data.cryoem,
                nmr: postIssues.some(i => i.startsWith('NMR')) ? 0 : revRes.data.nmr,
              }
              proposal = safeProposal
              revised = true
              criticIssues = [...criticIssues, ...postIssues.map(p => `修订后自检归零：${p}`)]
              toolTrace.push({
                step: specialistRun.steps + 2,
                kind: 'revision',
                name: 'specialist_revision_guard',
                summary: `修订后检测到 ${postIssues.length} 处口径矛盾，已安全归零对应维度`,
                durationMs: revRes.durationMs,
              })
            }
          }
        }
      } else {
        // P1-1 修复：Critic 失败时严格 fail-closed，记录失败轨迹，绝不伪报通过
        criticPassed = false
        const reason = criticRes.error || 'Critic 调用返回空或解析失败'
        criticIssues = [`Critic 质检未完成（${reason}），本次结果未经独立复核`]
        opts.onEvent?.({
          type: 'critic',
          passed: false,
          issues: criticIssues,
        })
        toolTrace.push({
          step: specialistRun.steps + 1,
          kind: 'critic',
          name: 'critic_verifier',
          summary: `Critic 质检失败：${reason}`,
          durationMs: criticRes.durationMs,
        })
      }
    }

    // 最终确定性口径兜底（即便 Critic 未开启或失败，也拦住明显自相矛盾的增量）
    const finalContradictions = findNoteDeltaContradictions(proposal)
    if (finalContradictions.length > 0) {
      proposal = {
        ...proposal,
        xray: finalContradictions.some(i => i.startsWith('X-ray')) ? 0 : proposal.xray,
        cryoem: finalContradictions.some(i => i.startsWith('Cryo-EM')) ? 0 : proposal.cryoem,
        nmr: finalContradictions.some(i => i.startsWith('NMR')) ? 0 : proposal.nmr,
      }
      criticIssues = [...criticIssues, ...finalContradictions.map(c => `口径守卫归零：${c}`)]
    }

    return {
      ok: true,
      proposal,
      durationMs: Date.now() - t0,
      raw: specialistRun.text.slice(0, 1200),
      skillsLoaded,
      toolTrace,
      internalHitCount,
      criticPassed,
      criticIssues,
      revised,
    }
  } catch (err) {
    // 软降级：仅当用户未主动取消（parentSignal 未中止）且未注入 mock llmFn 时，降级回单次 reviewScoresWithLlm
    const userCanceled = Boolean(opts.parentSignal?.aborted)
    if (!opts.llmFn && !userCanceled) {
      const rescueSignal = opts.parentSignal
        ? AbortSignal.any([opts.parentSignal, AbortSignal.timeout(15_000)])
        : AbortSignal.timeout(15_000)
      const fallback = await reviewScoresWithLlm(input, ruleScores, rescueSignal)
      return {
        ...fallback,
        skillsLoaded,
        toolTrace: [],
        internalHitCount: 0,
        criticPassed: false,
        criticIssues: [`Agent 复核已降级为单次复核：${err instanceof Error ? err.message : String(err)}`],
        revised: false,
      }
    }
    return {
      ok: false,
      proposal: null,
      error: err instanceof Error ? err.message : 'Agentic 评估复核失败',
      durationMs: Date.now() - t0,
      skillsLoaded,
      toolTrace: [],
      internalHitCount: 0,
      criticPassed: false,
      criticIssues: [],
      revised: false,
    }
  }
}
