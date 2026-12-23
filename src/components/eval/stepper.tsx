'use client'

import { Check } from 'lucide-react'
import { cn } from '@/lib/utils'

const STEPS = [
  { label: '输入', num: '01' },
  { label: '数据收集', num: '02' },
  { label: '分析生成', num: '03' },
  { label: '报告', num: '04' },
]

/**
 * Refined Studio 流程指示器（v2.86）：编号节点 + 渐变填充连线；
 * 当前步光晕呼吸、完成步渐变打勾、连接线完成态 shimmer 流动
 * @param step 已完成的步骤数（0-4）。done 时传 4 表示全部完成。
 */
export function Stepper({ step, className }: { step: number; className?: string }) {
  return (
    <ol className={cn('flex items-center gap-1 sm:gap-1.5', className)} aria-label="评估流程步骤">
      {STEPS.map((s, i) => {
        const done = i < step
        const active = i === step
        return (
          <li
            key={s.label}
            className={cn(
              'flex min-w-0 items-center gap-1 sm:gap-1.5',
              i < STEPS.length - 1 ? 'flex-1' : 'shrink-0',
            )}
          >
            <span className="flex shrink-0 items-center gap-1.5">
              <span
                className={cn(
                  'relative flex size-5 shrink-0 items-center justify-center rounded-full border transition-all duration-300',
                  done
                    ? 'border-transparent bg-[#3b5bdb] text-white dark:bg-[#5c7cfa]'
                    : active
                      ? 'border-[#3b5bdb] bg-[#3b5bdb]/[0.08] text-[#3b5bdb] dark:border-[#748ffc] dark:bg-[#5c7cfa]/15 dark:text-[#748ffc]'
                      : 'border-black/[0.12] text-transparent dark:border-white/[0.14]',
                )}
                aria-hidden
              >
                {done ? (
                  <Check className="size-3" strokeWidth={3} />
                ) : active ? (
                  <span className="size-1.5 rounded-full bg-[#3b5bdb] dark:bg-[#748ffc]" />
                ) : null}
              </span>
              <span
                className={cn(
                  'text-[11.5px] font-medium whitespace-nowrap transition-colors duration-300',
                  done || active ? 'text-[#111318] dark:text-[#f3f4f6]' : 'text-[#8b92a2] dark:text-[#6f7785]',
                )}
              >
                {s.label}
              </span>
            </span>
            {i < STEPS.length - 1 && (
              <span
                aria-hidden
                className={cn(
                  'h-px min-w-1 flex-1 overflow-hidden rounded-full transition-colors duration-500',
                  done ? 'bg-[#3b5bdb]/50 dark:bg-[#5c7cfa]/55' : 'bg-black/[0.08] dark:bg-white/[0.09]',
                )}
              />
            )}
          </li>
        )
      })}
    </ol>
  )
}
