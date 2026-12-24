'use client'

import { RotateCcw, Save } from 'lucide-react'
import type { MicroscopeRoiConfig } from '@/lib/projects/microscope-roi-advisor'

const CONFIG_FIELDS: Array<{ key: keyof MicroscopeRoiConfig; label: string; step: number }> = [
  { key: 'kriosCostPerHourK', label: '300kV Krios 单价 (千元/h)', step: 0.1 },
  { key: 'kriosHoursPerCollectionRound', label: 'Krios 单轮机时 (h)', step: 1 },
  { key: 'screeningCostPerHourK', label: '200kV 筛网单价 (千元/h)', step: 0.05 },
  { key: 'screeningHoursPerGridRound', label: '筛网单轮机时 (h)', step: 0.5 },
  { key: 'wetlabCostPerDayK', label: '湿实验日成本 (千元/天)', step: 0.1 },
  { key: 'wetlabDaysPerAttempt', label: '上游单轮周期 (天)', step: 1 },
  { key: 'staleDaysThreshold', label: '停滞预警阈值 (天)', step: 1 },
]

export function MicroscopeRoiSettings({
  draftConfig,
  savingConfig,
  configMsg,
  onChangeField,
  onReset,
  onSave,
}: {
  draftConfig: MicroscopeRoiConfig
  savingConfig: boolean
  configMsg: string | null
  onChangeField: (key: keyof MicroscopeRoiConfig, value: number) => void
  onReset: () => void
  onSave: () => void
}) {
  return (
    <div className="rounded-lg border border-[#3b5bdb]/20 bg-[#f8faff] p-3.5 dark:border-[#5c7cfa]/25 dark:bg-[#5c7cfa]/[0.06]">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-[12px] font-semibold text-[#111318] dark:text-[#f3f4f6]">
            中心机时单价与止损口径设置（持久化生效）
          </div>
          <div className="text-[10.5px] text-[#646b7a] dark:text-[#98a0b0]">
            调整本中心真实 300kV Krios / 200kV 筛网 / 湿实验成本与停滞阈值，保存后实时重算全中心 ROI 与可挽回成本
          </div>
        </div>
        {configMsg && (
          <span className="rounded bg-[#3b5bdb]/12 px-2 py-0.5 text-[10.5px] font-medium text-[#3b5bdb] dark:text-[#91a7ff]">
            {configMsg}
          </span>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {CONFIG_FIELDS.map(field => (
          <label key={field.key} className="block space-y-1">
            <span className="block text-[10.5px] text-[#525866] dark:text-[#a8b0be]">
              {field.label}
            </span>
            <input
              type="number"
              step={field.step}
              value={draftConfig[field.key]}
              onChange={e => {
                const val = Number(e.target.value)
                onChangeField(field.key, Number.isFinite(val) ? val : 0)
              }}
              className="h-7 w-full rounded-md border border-black/[0.1] bg-white px-2 font-mono text-[11.5px] text-[#111318] focus:border-[#3b5bdb] focus:outline-none dark:border-white/[0.12] dark:bg-[#11131a] dark:text-[#f3f4f6]"
            />
          </label>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          disabled={savingConfig}
          onClick={onReset}
          className="inline-flex h-7 items-center gap-1 rounded-md border border-black/[0.09] bg-white px-2.5 text-[11px] font-medium text-[#525866] transition hover:bg-[#f4f5f8] disabled:opacity-50 dark:border-white/[0.1] dark:bg-white/[0.04] dark:text-[#c7ccd6]"
        >
          <RotateCcw className="size-3" />
          恢复默认
        </button>
        <button
          type="button"
          disabled={savingConfig}
          onClick={onSave}
          className="inline-flex h-7 items-center gap-1 rounded-md bg-[#18181b] px-3 text-[11px] font-medium text-white transition hover:bg-[#27272a] disabled:opacity-50 dark:bg-[#4c6ef5] dark:hover:bg-[#3b5bdb]"
        >
          <Save className="size-3" />
          {savingConfig ? '保存中...' : '保存并重算'}
        </button>
      </div>
    </div>
  )
}
