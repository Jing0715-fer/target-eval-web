/**
 * P5-2：湿实验故障诊断与二轮救场共享常量、Zod Schema 与类型（纯客户端安全，零 Node/服务端依赖）。
 */
import { z } from 'zod'

export const TROUBLESHOOT_SYMPTOMS = [
  'low_expression',
  'aggregation',
  'insoluble',
  'preferred_orientation',
  'low_resolution',
  'degradation',
  'general',
] as const

export type TroubleshootSymptom = (typeof TROUBLESHOOT_SYMPTOMS)[number]

export const SYMPTOM_LABELS: Record<TroubleshootSymptom, string> = {
  low_expression: '表达量低 / 无表达',
  aggregation: 'SEC 聚集 / 空体积',
  insoluble: '包涵体 / 不可溶',
  preferred_orientation: 'Cryo-EM 取向优势',
  low_resolution: '分辨率卡壳 / 构象柔性',
  degradation: '蛋白降解 / 断裂',
  general: '综合故障排查',
}

export const RescueConstructSchema = z.object({
  name: z.string().min(2).max(80),
  targetId: z.string().max(40).optional(),
  range: z.string().min(2).max(40),
  mutation: z.string().max(120).optional(),
  vector: z.string().min(2).max(60),
  tag: z.string().min(1).max(80),
  host: z.string().min(2).max(60),
  changeFromPrior: z.string().min(4).max(200),
  rationale: z.string().min(6).max(360),
})

export const TroubleshootPlanSchema = z.object({
  diagnosisSummary: z.string().min(10).max(600),
  likelyRootCauses: z
    .array(
      z.object({
        cause: z.string().min(4).max(160),
        evidence: z.string().min(4).max(260),
        confidence: z.enum(['high', 'medium', 'low']),
      }),
    )
    .min(1)
    .max(4),
  immediateProtocolFixes: z.array(z.string().min(4).max(240)).min(1).max(5),
  rescueConstructs: z.array(RescueConstructSchema).min(1).max(4),
  referencedLessons: z.array(z.string()).max(6).default([]),
})

export type RescueConstruct = z.infer<typeof RescueConstructSchema>
export type TroubleshootPlan = z.infer<typeof TroubleshootPlanSchema>
