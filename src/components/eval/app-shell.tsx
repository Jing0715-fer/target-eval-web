'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { useTheme } from 'next-themes'
import {
  ArrowLeft,
  Database,
  FolderKanban,
  Github,
  History,
  Moon,
  SlidersHorizontal,
  Sun,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { APP_VERSION } from '@/lib/version'

/** 项目 GitHub 仓库地址 */
const GITHUB_REPO_URL = 'https://github.com/Jing0715-fer/target-eval-web'

export function ThemeToggle({ className }: { className?: string }) {
  const { resolvedTheme, setTheme } = useTheme()
  return (
    <button
      type="button"
      aria-label="切换深浅色主题"
      onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
      className={cn(
        'inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-all duration-200 outline-none hover:bg-accent hover:text-foreground hover:shadow-sm active:scale-95 focus-visible:ring-[3px] focus-visible:ring-ring/30',
        className,
      )}
    >
      <Sun className="size-4 transition-transform duration-300 dark:hidden dark:rotate-90" />
      <Moon className="hidden size-4 rotate-0 transition-transform duration-300 dark:block dark:-rotate-12" />
    </button>
  )
}

/** 品牌字标（顶部栏共用）：渐变标记 + 600 字重紧凑字标 + 版本 mono 角标 */
export function BrandMark({
  onClick,
  canHome,
  compact = false,
}: {
  onClick?: () => void
  canHome?: boolean
  compact?: boolean
}) {
  return (
    <button
      type="button"
      onClick={() => canHome && onClick?.()}
      aria-label={canHome ? '返回首页，开始新的评估' : 'TargetEval 首页'}
      className={cn(
        'group flex min-w-0 items-center gap-2.5 rounded-lg py-1 pr-2 text-left outline-none transition-opacity focus-visible:ring-[3px] focus-visible:ring-ring/30',
        canHome && 'cursor-pointer',
      )}
    >
      <span
        aria-hidden
        className="header-icon-wrap flex size-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-[#6d74e0] via-[#5e6ad2] to-[#7a5ce4] text-[13px] font-bold text-white shadow-[0_2px_8px_rgb(94_106_210/0.35)] ring-1 ring-[#5e6ad2]/20"
      >
        <span className="header-icon-spin">T</span>
      </span>
      <span className="flex min-w-0 flex-col leading-none">
        <span className="flex items-baseline gap-1.5">
          <span className="header-text-gradient truncate text-[15px] font-bold tracking-[-0.015em]">
            TargetEval
          </span>
          <span className="hidden font-mono text-[9.5px] font-medium text-muted-foreground/55 md:inline" aria-hidden>
            {APP_VERSION}
          </span>
        </span>
        {!compact && (
          <span className="lin-eyebrow mt-1 hidden text-muted-foreground/80 lg:block">
            结构解析可行性
          </span>
        )}
      </span>
    </button>
  )
}

/** 三大工作区统一顶部应用栏（评估 / 项目管理 / 知识库共用） */
export function WorkspaceHeader({
  activeTab,
  actions,
  compactBrand = false,
}: {
  activeTab: 'eval' | 'projects' | 'kb'
  actions?: ReactNode
  compactBrand?: boolean
}) {
  return (
    <header className="header-gradient-border header-enhanced-bg sticky top-0 z-40 flex h-12 shrink-0 items-center gap-1.5 px-3 sm:h-14 sm:gap-2 sm:px-6 print:hidden">
      <Link href="/" aria-label="返回靶点评估首页" className="shrink-0">
        <BrandMark compact={compactBrand} />
      </Link>
      <span className="mx-1 hidden h-4 w-px bg-border sm:block" aria-hidden />
      <nav className="flex items-center gap-0.5" aria-label="主工作区导航">
        <Link
          href="/"
          className={cn(
            'inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs transition sm:px-2.5',
            activeTab === 'eval'
              ? 'bg-primary/10 font-semibold text-primary'
              : 'font-medium text-muted-foreground hover:bg-accent hover:text-foreground',
          )}
        >
          靶点评估
        </Link>
        <Link
          href="/projects"
          className={cn(
            'inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs transition sm:px-2.5',
            activeTab === 'projects'
              ? 'bg-primary/10 font-semibold text-primary'
              : 'font-medium text-muted-foreground hover:bg-accent hover:text-foreground',
          )}
        >
          <FolderKanban className="hidden size-3.5 sm:inline" aria-hidden />
          项目管理
        </Link>
        <Link
          href="/kb"
          className={cn(
            'inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs transition sm:px-2.5',
            activeTab === 'kb'
              ? 'bg-primary/10 font-semibold text-primary'
              : 'font-medium text-muted-foreground hover:bg-accent hover:text-foreground',
          )}
        >
          <Database className="hidden size-3.5 sm:inline" aria-hidden />
          知识库
        </Link>
      </nav>

      <div className="ml-auto flex items-center gap-1 sm:gap-1.5">
        {actions}
        <a
          href={GITHUB_REPO_URL}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="GitHub 仓库"
          title="GitHub 仓库"
          className="hidden size-8 items-center justify-center rounded-lg text-muted-foreground transition-all duration-200 hover:bg-accent hover:text-foreground hover:shadow-sm active:scale-95 sm:inline-flex"
        >
          <Github className="size-4" />
        </a>
        <ThemeToggle />
      </div>
    </header>
  )
}

/** 三大工作区统一首屏 Hero（Refined Studio 视觉语言） */
export function WorkspaceHero({
  eyebrow,
  eyebrowRight,
  titlePrefix,
  titleAccent,
  description,
  chips,
  compact = false,
  aside,
}: {
  eyebrow: string
  eyebrowRight: string
  titlePrefix: string
  titleAccent: string
  description: ReactNode
  chips: string[]
  compact?: boolean
  aside?: ReactNode
}) {
  return (
    <div className={cn('relative shrink-0', compact ? 'pb-1' : '')}>
      <div aria-hidden className="studio-ambient absolute -inset-x-8 -top-10 bottom-0 -z-10" />
      <div aria-hidden className="studio-grid absolute -inset-x-8 -top-10 bottom-0 -z-10" />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0 max-w-3xl xl:max-w-4xl">
          <div className="anim-fade-up flex items-center gap-2.5">
            <span className="lin-eyebrow rounded-md border border-primary/25 bg-primary/[0.05] px-1.5 py-0.5 text-primary">
              {eyebrow}
            </span>
            <span
              aria-hidden
              className="h-px w-10 bg-gradient-to-r from-primary/50 to-transparent"
            />
            <span className="lin-eyebrow text-muted-foreground/60">
              {eyebrowRight}
            </span>
          </div>
          <h1
            className={cn(
              'anim-fade-up font-semibold tracking-[-0.025em] text-foreground',
              compact
                ? 'mt-1.5 text-[20px] leading-[1.15] sm:text-[22px]'
                : 'mt-2.5 text-[26px] leading-[1.1] sm:text-[30px] xl:text-[34px]',
            )}
            style={{ animationDelay: '60ms' }}
          >
            {titlePrefix}
            <span className="text-gradient-brand">{titleAccent}</span>
          </h1>
          {!compact && (
            <>
              <p
                className="anim-fade-up mt-2 max-w-2xl text-[13px] leading-relaxed text-muted-foreground sm:text-[13.5px]"
                style={{ animationDelay: '120ms' }}
              >
                {description}
              </p>
              <div
                className="anim-fade-up mt-3.5 flex flex-wrap items-center gap-1.5"
                style={{ animationDelay: '180ms' }}
              >
                {chips.map((chip) => (
                  <span
                    key={chip}
                    className="rounded-md border border-border bg-card/80 px-2 py-0.5 text-[10.5px] font-medium text-muted-foreground shadow-[0_1px_2px_rgb(22_23_29/0.03)] dark:bg-card/60"
                  >
                    {chip}
                  </span>
                ))}
              </div>
            </>
          )}
        </div>
        {aside && <div className="shrink-0">{aside}</div>}
      </div>
    </div>
  )
}

export interface AppHeaderProps {
  onOpenHistory: () => void
  onHome: () => void
  canGoHome: boolean
  onOpenLlmConfig: () => void
  onOpenKb?: () => void
  engineIsBuiltin?: boolean
  isIdle: boolean
}

export function AppHeader({
  onOpenHistory,
  onHome,
  canGoHome,
  onOpenLlmConfig,
  onOpenKb,
  engineIsBuiltin = true,
  isIdle,
}: AppHeaderProps) {
  return (
    <header
      className="header-gradient-border header-enhanced-bg sticky top-0 z-40 flex h-12 shrink-0 items-center gap-1.5 px-3 sm:h-14 sm:gap-2 sm:px-6 print:hidden"
    >
      {canGoHome ? (
        <button
          type="button"
          onClick={onHome}
          aria-label="返回首页，开始新的评估"
          className="inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-all duration-200 hover:bg-accent hover:text-foreground active:scale-95"
        >
          <ArrowLeft className="size-4" />
        </button>
      ) : null}
      <BrandMark onClick={onHome} canHome={canGoHome} compact={!isIdle} />
      <span className="mx-1 hidden h-4 w-px bg-border md:block" aria-hidden />
      <nav className="hidden items-center gap-0.5 md:flex" aria-label="主工作区导航">
        <span className="rounded-lg bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary">
          靶点评估
        </span>
        <Link
          href="/projects"
          className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium text-muted-foreground transition hover:bg-accent hover:text-foreground"
        >
          <FolderKanban className="size-3.5" aria-hidden />
          项目管理
        </Link>
        <Link
          href="/kb"
          className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium text-muted-foreground transition hover:bg-accent hover:text-foreground"
        >
          <Database className="size-3.5" aria-hidden />
          知识库
        </Link>
      </nav>

      <div className="ml-auto flex items-center gap-0.5 sm:gap-1">
        {onOpenKb && (
          <button
            type="button"
            onClick={onOpenKb}
            aria-label="靶点知识库问答"
            title="靶点知识库问答"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-[12.5px] font-medium text-muted-foreground outline-none transition-all duration-200 hover:bg-accent hover:text-foreground active:scale-[0.97] focus-visible:ring-[3px] focus-visible:ring-ring/30 sm:px-2.5"
          >
            <Database className="size-4 shrink-0 text-primary/85" aria-hidden />
            <span className="hidden whitespace-nowrap sm:inline">知识库问答</span>
          </button>
        )}
        <button
          type="button"
          onClick={onOpenLlmConfig}
          aria-label="LLM 分析引擎配置"
          title="LLM 分析引擎配置"
          className={cn(
            'relative inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-[12.5px] font-medium text-muted-foreground outline-none transition-all duration-200 hover:bg-accent hover:text-foreground active:scale-[0.97] focus-visible:ring-[3px] focus-visible:ring-ring/30 sm:px-2.5',
            !engineIsBuiltin && 'text-foreground',
          )}
        >
          <SlidersHorizontal className="size-4 shrink-0" aria-hidden />
          <span className="hidden sm:inline">LLM 引擎</span>
          {!engineIsBuiltin && (
            <span
              className="absolute top-1 right-1 size-1.5 rounded-full bg-emerald-500 shadow-[0_0_6px_rgb(16_185_129/0.8)] sm:static sm:ml-1"
              aria-label="正在使用自定义 LLM 引擎"
            />
          )}
        </button>
        <button
          type="button"
          onClick={onOpenHistory}
          aria-label="历史评估"
          title="历史评估"
          className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-[12.5px] font-medium text-muted-foreground outline-none transition-all duration-200 hover:bg-accent hover:text-foreground active:scale-[0.97] focus-visible:ring-[3px] focus-visible:ring-ring/30 sm:px-2.5"
        >
          <History className="size-4 shrink-0" aria-hidden />
          <span className="hidden sm:inline">历史评估</span>
        </button>
        <a
          href={GITHUB_REPO_URL}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="GitHub 仓库"
          title="GitHub 仓库"
          className="inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-all duration-200 hover:bg-accent hover:text-foreground hover:shadow-sm active:scale-95"
        >
          <Github className="size-4" />
        </a>
        <ThemeToggle />
      </div>
    </header>
  )
}
