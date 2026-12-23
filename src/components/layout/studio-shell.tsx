'use client'

import { useEffect, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useTheme } from 'next-themes'
import {
  Database,
  FolderKanban,
  Github,
  Menu,
  MessageSquare,
  Microscope,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Sun,
  X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { APP_VERSION } from '@/lib/version'
import { CommandPalette } from './command-palette'

const GITHUB_REPO_URL = 'https://github.com/Jing0715-fer/target-eval-web'

export type StudioNavKey = 'projects' | 'eval' | 'kb'

export interface StudioShellProps {
  activeNav: StudioNavKey
  /** 顶部上下文栏标题（如「项目全周期工作台」「靶点结构解析可行性评估」） */
  pageTitle: string
  /** 可选副标题或状态胶囊 */
  pageMeta?: ReactNode
  /** 顶栏右侧操作区 */
  headerActions?: ReactNode
  /** 左侧主导航「项目工作台」角标（如线索/在研数） */
  projectBadge?: number
  /** 点击左侧「+ 新建意向线索」回调（缺省跳转 /?action=new-lead） */
  onQuickNewLead?: () => void
  /** 点击左侧「AI 知识助手」回调（缺省跳转 /kb） */
  onOpenKbAssistant?: () => void
  /** 右侧打开分栏抽屉（如知识库问答）时自动收起左侧导航，释放横向阅读空间 */
  forceCompact?: boolean
  children: ReactNode
}

const SIDEBAR_STORAGE_KEY = 'targeteval.sidebarCollapsed'

export function StudioShell({
  activeNav,
  pageTitle,
  pageMeta,
  headerActions,
  projectBadge,
  onQuickNewLead,
  onOpenKbAssistant,
  forceCompact = false,
  children,
}: StudioShellProps) {
  const router = useRouter()
  const { resolvedTheme, setTheme } = useTheme()
  const [collapsed, setCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [cmdOpen, setCmdOpen] = useState(false)

  useEffect(() => {
    try {
      if (window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === '1') {
        setCollapsed(true)
      }
    } catch { /* ignore storage errors */ }
  }, [])

  const toggleCollapsed = () => {
    setCollapsed(prev => {
      const next = !prev
      try {
        window.localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? '1' : '0')
      } catch { /* ignore */ }
      return next
    })
  }

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return
      const key = e.key.toLowerCase()
      if (key === 'k') {
        e.preventDefault()
        setCmdOpen(prev => !prev)
      } else if (key === 'b' && !forceCompact) {
        e.preventDefault()
        toggleCollapsed()
      } else if (e.key === '/') {
        e.preventDefault()
        if (onOpenKbAssistant) {
          onOpenKbAssistant()
        } else {
          router.push('/kb')
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [forceCompact, onOpenKbAssistant, router])

  const effectiveCollapsed = Boolean(forceCompact || collapsed)

  const navItems: Array<{
    key: StudioNavKey
    href: string
    label: string
    desc: string
    Icon: typeof FolderKanban
    badge?: number
  }> = [
    {
      key: 'projects',
      href: '/',
      label: '项目工作台',
      desc: '线索 · 评估 · 在研 · 交付',
      Icon: FolderKanban,
      badge: projectBadge,
    },
    {
      key: 'eval',
      href: '/eval',
      label: '靶点评估',
      desc: '可行性 · 文献纯化 · 载体',
      Icon: Microscope,
    },
    {
      key: 'kb',
      href: '/kb',
      label: '知识库与文献',
      desc: 'PDB · PMC · 复盘检索',
      Icon: Database,
    },
  ]

  function handleNewLead() {
    setMobileOpen(false)
    if (onQuickNewLead) {
      onQuickNewLead()
    } else {
      router.push('/?action=new-lead')
    }
  }

  function handleKbAssistant() {
    setMobileOpen(false)
    if (onOpenKbAssistant) {
      onOpenKbAssistant()
    } else {
      router.push('/kb')
    }
  }

  const sidebarContent = (isMobile = false) => {
    const compact = effectiveCollapsed && !isMobile
    return (
      <div className="flex h-full flex-col bg-[#f7f7f8] text-sidebar-foreground dark:bg-[#0e1015]">
        {/* 品牌头：Linear / macOS 精密顶栏 */}
        <div
          className={cn(
            'flex h-12 shrink-0 items-center px-3.5',
            compact ? 'justify-center px-2' : 'justify-between',
          )}
        >
          <Link href="/" className="group flex min-w-0 items-center gap-2.5 outline-none" onClick={() => setMobileOpen(false)}>
            <span className="flex size-6.5 shrink-0 items-center justify-center rounded-[7px] bg-[#18181b] font-mono text-[10px] font-bold tracking-tight text-white shadow-[0_1px_2px_rgba(0,0,0,0.2),inset_0_1px_0_rgba(255,255,255,0.18)] transition-transform duration-150 group-hover:scale-[1.03] dark:bg-gradient-to-b dark:from-zinc-100 dark:to-zinc-300 dark:text-[#09090b] dark:shadow-[0_1px_3px_rgba(0,0,0,0.5),inset_0_1px_0_rgba(255,255,255,0.8)]">
              TE
            </span>
            {!compact && (
              <span className="truncate text-[13.5px] font-semibold tracking-[-0.02em] text-[#09090b] dark:text-zinc-100">
                TargetEval
              </span>
            )}
          </Link>
          {isMobile && (
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-black/[0.05] hover:text-foreground"
            >
              <X className="size-4" />
            </button>
          )}
        </div>

        {/* 快捷新建 + 全局命令面板入口 */}
        <div className={cn('space-y-1.5 px-3 pt-1.5 pb-2.5', compact && 'px-2 pt-1.5')}>
          <button
            type="button"
            onClick={handleNewLead}
            title="新建意向线索"
            className={cn(
              'flex w-full items-center justify-center gap-1.5 rounded-lg bg-white text-[12px] font-medium text-[#18181b] shadow-[0_1px_2px_rgba(16,24,40,0.05),0_0_0_1px_rgba(16,24,40,0.08)] transition-all duration-150 hover:bg-[#fafafa] hover:shadow-[0_2px_4px_rgba(16,24,40,0.07),0_0_0_1px_rgba(16,24,40,0.12)] active:scale-[0.99] dark:bg-[#171a23] dark:text-zinc-100 dark:shadow-[0_1px_2px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.07),0_0_0_1px_rgba(255,255,255,0.08)] dark:hover:bg-[#1d212d] dark:hover:shadow-[0_2px_6px_rgba(0,0,0,0.5),inset_0_1px_0_rgba(255,255,255,0.1),0_0_0_1px_rgba(255,255,255,0.12)]',
              compact ? 'h-8 px-0' : 'h-8 px-2.5',
            )}
          >
            <Plus className="size-3.5 shrink-0 text-[#71717a] dark:text-zinc-400" />
            {!compact && <span className="whitespace-nowrap">新建意向线索</span>}
          </button>
          <button
            type="button"
            onClick={() => {
              setMobileOpen(false)
              setCmdOpen(true)
            }}
            title="快速跳转与搜索 (Ctrl+K)"
            className={cn(
              'flex w-full items-center gap-2 rounded-lg border border-black/[0.06] bg-black/[0.025] text-[12px] text-[#71717a] transition-colors hover:border-black/[0.1] hover:bg-black/[0.04] hover:text-[#18181b] dark:border-white/[0.07] dark:bg-white/[0.03] dark:text-zinc-400 dark:hover:border-white/[0.12] dark:hover:bg-white/[0.05] dark:hover:text-zinc-200',
              compact ? 'h-7.5 justify-center px-0' : 'h-7.5 px-2.5',
            )}
          >
            <Search className="size-3.5 shrink-0" />
            {!compact && <span className="flex-1 truncate text-left text-[11.5px]">快速跳转…</span>}
            {!compact && (
              <kbd className="rounded bg-white px-1 py-0.5 font-mono text-[9.5px] leading-none text-[#71717a] ring-1 ring-inset ring-black/[0.06] dark:bg-white/[0.07] dark:text-zinc-400 dark:ring-white/[0.08]">
                Ctrl+K
              </kbd>
            )}
          </button>
        </div>

        {/* 主导航：单行高密度 macOS / Linear 质感 */}
        <nav className="flex flex-1 flex-col overflow-y-auto px-2.5 py-1.5" aria-label="主工作区导航">
          <div className="space-y-0.5">
            {!compact && (
              <div className="px-2.5 pb-1.5 text-[10px] font-medium tracking-[0.07em] text-[#a1a1aa] uppercase dark:text-zinc-500">
                Workspace
              </div>
            )}
            {navItems.map(({ key, href, label, desc, Icon, badge }) => {
              const active = activeNav === key
              return (
                <Link
                  key={key}
                  href={href}
                  onClick={() => setMobileOpen(false)}
                  title={compact ? `${label} · ${desc}` : desc}
                  className={cn(
                    'group relative flex items-center gap-2 rounded-lg text-[13px] transition-all duration-100',
                    compact ? 'h-8 justify-center px-0' : 'h-8 px-2.5',
                    active
                      ? 'bg-white font-medium text-[#09090b] shadow-[0_1px_2px_rgba(16,24,40,0.06),0_0_0_1px_rgba(16,24,40,0.05)] dark:bg-[#181c26] dark:text-white dark:shadow-[0_1px_2px_rgba(0,0,0,0.4),inset_0_1px_0_rgba(255,255,255,0.06),0_0_0_1px_rgba(255,255,255,0.07)]'
                      : 'text-[#52525b] hover:bg-black/[0.04] hover:text-[#09090b] dark:text-zinc-400 dark:hover:bg-white/[0.045] dark:hover:text-zinc-100',
                  )}
                >
                  {active && !compact && (
                    <span
                      aria-hidden
                      className="absolute top-1.5 bottom-1.5 left-0 w-[2.5px] rounded-r-full bg-[#3b5bdb] dark:bg-[#5c7cfa]"
                    />
                  )}
                  <Icon
                    className={cn(
                      'size-3.5 shrink-0 transition-colors',
                      active
                        ? 'text-[#3b5bdb] dark:text-[#748ffc]'
                        : 'text-[#8e8e93] group-hover:text-[#3f3f46] dark:text-zinc-500 dark:group-hover:text-zinc-300',
                    )}
                  />
                  {!compact && (
                    <>
                      <span className="flex-1 truncate">{label}</span>
                      {typeof badge === 'number' && badge > 0 && (
                        <span
                          className={cn(
                            'shrink-0 rounded-md px-1.5 py-0.5 font-mono text-[10.5px] leading-none tabular-nums',
                            active
                              ? 'bg-[#f4f4f5] font-medium text-[#3f3f46] dark:bg-white/[0.08] dark:text-zinc-200'
                              : 'text-[#8e8e93] dark:text-zinc-500',
                          )}
                        >
                          {badge}
                        </span>
                      )}
                    </>
                  )}
                </Link>
              )
            })}
          </div>
        </nav>

        {/* 底部工具坞：精简双行结构（AI 助手胶囊 + 主题分段切换与工具图标） */}
        <div className={cn('shrink-0 space-y-2 border-t border-black/[0.06] p-2.5 dark:border-white/[0.06]', compact && 'px-1.5')}>
          <button
            type="button"
            onClick={handleKbAssistant}
            title="AI 知识库问答助手 (Ctrl+/)"
            className={cn(
              'group flex w-full items-center gap-2 rounded-lg bg-white text-[12px] font-medium text-[#27272a] shadow-[0_1px_2px_rgba(16,24,40,0.04),0_0_0_1px_rgba(16,24,40,0.06)] transition-all hover:bg-[#fafafa] hover:shadow-[0_2px_5px_rgba(16,24,40,0.07),0_0_0_1px_rgba(59,91,219,0.2)] dark:bg-[#161922] dark:text-zinc-200 dark:shadow-[0_1px_2px_rgba(0,0,0,0.4),inset_0_1px_0_rgba(255,255,255,0.06),0_0_0_1px_rgba(255,255,255,0.07)] dark:hover:bg-[#1c202c] dark:hover:shadow-[0_2px_8px_rgba(0,0,0,0.5),inset_0_1px_0_rgba(255,255,255,0.08),0_0_0_1px_rgba(92,124,250,0.3)]',
              compact ? 'h-8 justify-center' : 'h-8.5 px-2.5',
            )}
          >
            <MessageSquare className="size-3.5 shrink-0 text-[#3b5bdb] transition-transform duration-150 group-hover:scale-105 dark:text-[#748ffc]" />
            {!compact && <span className="flex-1 truncate text-left">AI 知识助手</span>}
            {!compact && (
              <kbd className="rounded bg-[#f4f5f7] px-1.5 py-0.5 font-mono text-[9.5px] leading-none text-[#71717a] ring-1 ring-inset ring-black/[0.05] dark:bg-white/[0.06] dark:text-zinc-400 dark:ring-white/[0.08]">
                Ctrl+/
              </kbd>
            )}
          </button>

          {compact ? (
            <div className="flex flex-col items-center gap-1 pt-0.5">
              <button
                type="button"
                onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
                title="切换深浅色主题"
                className="inline-flex size-7 items-center justify-center rounded-md text-[#71717a] transition-colors hover:bg-black/[0.04] hover:text-[#09090b] dark:text-zinc-400 dark:hover:bg-white/[0.06] dark:hover:text-zinc-100"
              >
                <Sun className="size-3.5 dark:hidden" />
                <Moon className="hidden size-3.5 dark:block" />
              </button>
              <a
                href={GITHUB_REPO_URL}
                target="_blank"
                rel="noopener noreferrer"
                title="GitHub 仓库"
                className="inline-flex size-7 items-center justify-center rounded-md text-[#71717a] transition-colors hover:bg-black/[0.04] hover:text-[#09090b] dark:text-zinc-400 dark:hover:bg-white/[0.06] dark:hover:text-zinc-100"
              >
                <Github className="size-3.5" />
              </a>
              {!isMobile && (
                <button
                  type="button"
                  onClick={toggleCollapsed}
                  disabled={forceCompact}
                  title={forceCompact ? '分栏问答展开期间已自动收起侧栏' : '展开侧栏 (Ctrl+B)'}
                  className={cn(
                    'inline-flex size-7 items-center justify-center rounded-md text-[#71717a] transition-colors hover:bg-black/[0.04] hover:text-[#09090b] dark:text-zinc-400 dark:hover:bg-white/[0.06] dark:hover:text-zinc-100',
                    forceCompact && 'cursor-not-allowed opacity-45',
                  )}
                >
                  <PanelLeftOpen className="size-3.5" />
                </button>
              )}
            </div>
          ) : (
            <div className="flex items-center justify-between gap-1.5 pt-0.5">
              {/* 浅色 / 深色精密分段开关 */}
              <div
                className="inline-flex items-center rounded-md bg-black/[0.045] p-0.5 ring-1 ring-inset ring-black/[0.04] dark:bg-white/[0.05] dark:ring-white/[0.06]"
                role="group"
                aria-label="主题切换"
              >
                <button
                  type="button"
                  onClick={() => setTheme('light')}
                  title="浅色模式"
                  className={cn(
                    'inline-flex size-6 items-center justify-center rounded-[5px] transition-all',
                    resolvedTheme !== 'dark'
                      ? 'bg-white text-[#09090b] shadow-[0_1px_2px_rgba(16,24,40,0.1)]'
                      : 'text-zinc-500 hover:text-zinc-300',
                  )}
                >
                  <Sun className="size-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setTheme('dark')}
                  title="深色模式"
                  className={cn(
                    'inline-flex size-6 items-center justify-center rounded-[5px] transition-all',
                    resolvedTheme === 'dark'
                      ? 'bg-[#222736] text-zinc-100 shadow-[0_1px_2px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.08)]'
                      : 'text-[#8e8e93] hover:text-[#3f3f46]',
                  )}
                >
                  <Moon className="size-3.5" />
                </button>
              </div>

              <div className="flex items-center gap-0.5">
                <a
                  href={GITHUB_REPO_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={`GitHub 仓库 · ${APP_VERSION}`}
                  className="inline-flex size-7 items-center justify-center rounded-md text-[#71717a] transition-colors hover:bg-black/[0.045] hover:text-[#09090b] dark:text-zinc-400 dark:hover:bg-white/[0.06] dark:hover:text-zinc-100"
                >
                  <Github className="size-3.5" />
                </a>
                {!isMobile && (
                  <button
                    type="button"
                    onClick={toggleCollapsed}
                    disabled={forceCompact}
                    title={forceCompact ? '分栏问答展开期间已自动收起侧栏' : '折叠侧栏 (Ctrl+B)'}
                    className={cn(
                      'inline-flex size-7 items-center justify-center rounded-md text-[#71717a] transition-colors hover:bg-black/[0.045] hover:text-[#09090b] dark:text-zinc-400 dark:hover:bg-white/[0.06] dark:hover:text-zinc-100',
                      forceCompact && 'cursor-not-allowed opacity-45',
                    )}
                  >
                    <PanelLeftClose className="size-3.5" />
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="flex min-h-dvh bg-[#fafafb] text-foreground dark:bg-[#0a0b0e] print:block print:min-h-0 print:bg-white">
      {/* 桌面端固定左侧导航栏：1px 极细半透明分割线 */}
      <aside
        className={cn(
          'sticky top-0 hidden h-dvh shrink-0 border-r border-black/[0.06] transition-[width] duration-150 dark:border-white/[0.07] md:block print:hidden',
          effectiveCollapsed ? 'w-[56px]' : 'w-[216px]',
        )}
      >
        {sidebarContent(false)}
      </aside>

      {/* 移动端抽屉导航 */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden print:hidden">
          <div className="fixed inset-0 bg-black/50 backdrop-blur-[2px]" onClick={() => setMobileOpen(false)} />
          <aside className="relative z-10 h-full w-[236px] border-r border-sidebar-border shadow-xl">
            {sidebarContent(true)}
          </aside>
        </div>
      )}

      {/* 右侧主内容列：温润微灰画布 / 深邃黑曜画布，启用 @container 响应分屏宽度 */}
      <div className="flex min-w-0 flex-1 flex-col bg-[#fafafb] @container dark:bg-[#0a0b0e] print:block print:bg-white">
        {/* 统一上下文顶栏：48px 精密通透顶栏 */}
        <header className="sticky top-0 z-30 flex h-12 shrink-0 items-center justify-between gap-2.5 border-b border-black/[0.06] bg-white/85 px-3.5 backdrop-blur-md dark:border-white/[0.07] dark:bg-[#0a0b0e]/85 sm:px-5 print:hidden">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="打开导航菜单"
              className="inline-flex size-7.5 shrink-0 items-center justify-center rounded-md border border-border text-muted-foreground hover:bg-accent hover:text-foreground md:hidden"
            >
              <Menu className="size-4" />
            </button>
            <h1 className="truncate text-[14px] font-semibold tracking-[-0.02em] text-[#09090b] dark:text-zinc-100">
              {pageTitle}
            </h1>
            {pageMeta && (
              <div className="hidden min-w-0 items-center gap-1.5 sm:flex">
                {pageMeta}
              </div>
            )}
          </div>

          {headerActions && (
            <div className="flex min-w-0 shrink-0 items-center gap-1">
              {headerActions}
            </div>
          )}
        </header>

        {/* 主体区域 */}
        <div className="flex min-w-0 flex-1 flex-col print:block">
          {children}
        </div>
      </div>

      <CommandPalette
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        onQuickNewLead={onQuickNewLead}
        onOpenKbAssistant={onOpenKbAssistant}
        onToggleSidebar={toggleCollapsed}
        canToggleSidebar={!forceCompact}
      />
    </div>
  )
}
