/**
 * Phase 20B — 中心自定义机时单价与停滞阈值 Schema（前后端安全复用，零 DB/Node 依赖）
 */
import { z } from 'zod'
import {
  DEFAULT_MICROSCOPE_ROI_CONFIG,
  type MicroscopeRoiConfig,
} from './microscope-roi-advisor'

export const CENTER_ROI_CONFIG_KEY = 'microscope_roi_config'

export const MicroscopeRoiConfigSchema = z.object({
  screeningHoursPerGridRound: z.number().finite().min(0.5).max(48),
  kriosHoursPerCollectionRound: z.number().finite().min(2).max(168),
  wetlabDaysPerAttempt: z.number().int().min(1).max(60),
  screeningCostPerHourK: z.number().finite().min(0.05).max(10),
  kriosCostPerHourK: z.number().finite().min(0.1).max(20),
  wetlabCostPerDayK: z.number().finite().min(0.05).max(20),
  staleDaysThreshold: z.number().int().min(3).max(120),
})

export type CenterRoiConfigParseResult =
  | { ok: true; data: MicroscopeRoiConfig }
  | { ok: false; error: string }

export function parseCenterRoiConfig(raw: unknown): CenterRoiConfigParseResult {
  const parsed = MicroscopeRoiConfigSchema.safeParse(raw)
  if (!parsed.success) {
    const msg = parsed.error.issues
      .map(i => `${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('；')
    return { ok: false, error: msg }
  }
  return { ok: true, data: parsed.data }
}

/** 将持久化 JSON 或部分配置安全合并到默认口径，异常字段自动回退默认值 */
export function normalizeCenterRoiConfig(raw: unknown): MicroscopeRoiConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_MICROSCOPE_ROI_CONFIG }
  }
  const merged = {
    ...DEFAULT_MICROSCOPE_ROI_CONFIG,
    ...(raw as Record<string, unknown>),
  }
  const parsed = MicroscopeRoiConfigSchema.safeParse(merged)
  return parsed.success ? parsed.data : { ...DEFAULT_MICROSCOPE_ROI_CONFIG }
}
