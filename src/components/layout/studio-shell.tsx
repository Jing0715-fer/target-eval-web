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
  // 默认采用极窄 52px 图标导航条，释放大屏多列看板横向空间；用户手动展开后记住偏好
  const [collapsed, setCollapsed] = useState(true)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [cmdOpen, setCmdOpen] = useState(false)

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(SIDEBAR_STORAGE_KEY)
      if (saved === '0') {
        setCollapsed(false)
      } else if (saved === '1') {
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
      <div className="flex h-full flex-col bg-[#0c1222] text-slate-200 dark:bg-[#05080f]">
        {/* 品牌头：深靛蓝极窄导航锚点（展开态右上角直接提供折叠按钮） */}
        <div
          className={cn(
            'flex h-11.5 shrink-0 items-center px-3',
            compact ? 'justify-center px-1.5' : 'justify-between',
          )}
        >
          <Link href="/" className="group flex min-w-0 items-center gap-2.5 outline-none" onClick={() => setMobileOpen(false)}>
            <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-[#6366f1] to-[#3b5bdb] font-mono text-[10.5px] font-bold tracking-tight text-white shadow-[0_2px_10px_rgba(79,70,229,0.45),inset_0_1px_0_rgba(255,255,255,0.28)] transition-transform duration-150 group-hover:scale-[1.04]">
              TE
            </span>
            {!compact && (
              <span className="truncate text-[13.5px] font-semibold tracking-[-0.02em] text-white">
                TargetEval
              </span>
            )}
          </Link>
          {!isMobile && !compact && (
            <button
              type="button"
              onClick={toggleCollapsed}
              disabled={forceCompact}
              title="收起侧栏 (Ctrl+B)"
              className={cn(
                'inline-flex size-7 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-white/[0.08] hover:text-white',
                forceCompact && 'cursor-not-allowed opacity-45',
              )}
            >
              <PanelLeftClose className="size-3.5" />
            </button>
          )}
          {isMobile && (
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="inline-flex size-7 items-center justify-center rounded-md text-slate-400 hover:bg-white/[0.08] hover:text-white"
            >
              <X className="size-4" />
            </button>
          )}
        </div>

        {/* 快捷新建 + 全局命令面板入口 */}
        <div className={cn('space-y-1.5 px-3 pt-1 pb-2.5', compact && 'px-1.5 pt-1')}>
          <button
            type="button"
            onClick={handleNewLead}
            title="新建意向线索"
            className={cn(
              'flex w-full items-center justify-center gap-1.5 rounded-lg bg-white/[0.08] text-[12px] font-medium text-slate-100 ring-1 ring-inset ring-white/[0.1] transition-all duration-150 hover:bg-white/[0.14] hover:text-white active:scale-[0.98]',
              compact ? 'h-8 px-0' : 'h-8 px-2.5',
            )}
          >
            <Plus className="size-3.5 shrink-0 text-indigo-300" />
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
              'flex w-full items-center gap-2 rounded-lg border border-white/[0.08] bg-white/[0.03] text-[12px] text-slate-400 transition-colors hover:border-white/[0.14] hover:bg-white/[0.07] hover:text-slate-100',
              compact ? 'h-8 justify-center px-0' : 'h-7.5 px-2.5',
            )}
          >
            <Search className="size-3.5 shrink-0" />
            {!compact && <span className="flex-1 truncate text-left text-[11.5px]">快速跳转…</span>}
            {!compact && (
              <kbd className="rounded bg-white/[0.08] px-1 py-0.5 font-mono text-[9.5px] leading-none text-slate-300 ring-1 ring-inset ring-white/[0.1]">
                Ctrl+K
              </kbd>
            )}
          </button>
        </div>

        {/* 主导航：深色极窄图标条 / 展开态清单 */}
        <nav className={cn('flex flex-1 flex-col overflow-y-auto py-1.5', compact ? 'px-1.5' : 'px-2.5')} aria-label="主工作区导航">
          <div className="space-y-1">
            {!compact && (
              <div className="px-2.5 pb-1.5 text-[10px] font-medium tracking-[0.08em] text-slate-500 uppercase">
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
                    'group relative flex items-center gap-2 rounded-lg text-[13px] transition-all duration-150',
                    compact ? 'h-8.5 justify-center px-0' : 'h-8.5 px-2.5',
                    active
                      ? 'bg-[#3b5bdb]/25 font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] ring-1 ring-inset ring-[#6366f1]/45'
                      : 'text-slate-400 hover:bg-white/[0.07] hover:text-slate-100',
                  )}
                >
                  {active && (
                    <span
                      aria-hidden
                      className="absolute top-1.5 bottom-1.5 left-0 w-[2.5px] rounded-r-full bg-[#818cf8] shadow-[0_0_8px_rgba(129,140,248,0.8)]"
                    />
                  )}
                  <Icon
                    className={cn(
                      'size-4 shrink-0 transition-colors',
                      active
                        ? 'text-[#a5b4fc]'
                        : 'text-slate-400 group-hover:text-slate-100',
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
                              ? 'bg-[#6366f1]/30 font-medium text-indigo-100'
                              : 'text-slate-400',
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

        {/* 底部工具坞：发光态 AI 助手入口 + 浅/深主题切换与展开开关 */}
        <div className={cn('shrink-0 space-y-2 border-t border-white/[0.08] p-2.5', compact && 'px-1.5')}>
          <button
            type="button"
            onClick={handleKbAssistant}
            title="AI 知识库问答助手 (Ctrl+/)"
            className={cn(
              'group flex w-full items-center gap-2 rounded-lg bg-gradient-to-br from-[#6366f1]/90 to-[#4f46e5]/90 text-[12px] font-medium text-white shadow-[0_2px_12px_rgba(99,102,241,0.45),inset_0_1px_0_rgba(255,255,255,0.28)] ring-1 ring-inset ring-indigo-300/30 transition-all hover:brightness-110 active:scale-[0.98]',
              compact ? 'h-8.5 justify-center' : 'h-8.5 px-2.5',
            )}
          >
            <MessageSquare className="size-4 shrink-0 text-white transition-transform duration-150 group-hover:scale-105" />
            {!compact && <span className="flex-1 truncate text-left">AI 知识助手</span>}
            {!compact && (
              <kbd className="rounded bg-black/20 px-1.5 py-0.5 font-mono text-[9.5px] leading-none text-indigo-100 ring-1 ring-inset ring-white/15">
                Ctrl+/
              </kbd>
            )}
          </button>

          {compact ? (
            <div className="flex flex-col items-center gap-1 pt-0.5">
              <button
                type="button"
                onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
                title="切换浅色 / 实验室深色大屏主题"
                className="inline-flex size-7.5 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-white/[0.08] hover:text-white"
              >
                <Sun className="size-3.5 dark:hidden" />
                <Moon className="hidden size-3.5 dark:block" />
              </button>
              <a
                href={GITHUB_REPO_URL}
                target="_blank"
                rel="noopener noreferrer"
                title="GitHub 仓库"
                className="inline-flex size-7.5 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-white/[0.08] hover:text-white"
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
                    'inline-flex size-7.5 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-white/[0.08] hover:text-white',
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
                className="inline-flex items-center rounded-md bg-white/[0.06] p-0.5 ring-1 ring-inset ring-white/[0.08]"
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
                      ? 'bg-white text-[#0f172a] shadow-xs'
                      : 'text-slate-400 hover:text-slate-200',
                  )}
                >
                  <Sun className="size-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setTheme('dark')}
                  title="实验室深色大屏模式"
                  className={cn(
                    'inline-flex size-6 items-center justify-center rounded-[5px] transition-all',
                    resolvedTheme === 'dark'
                      ? 'bg-[#3b5bdb] text-white shadow-xs'
                      : 'text-slate-400 hover:text-slate-200',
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
                  className="inline-flex size-7 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-white/[0.08] hover:text-white"
                >
                  <Github className="size-3.5" />
                </a>
                {!isMobile && (
                  <button
                    type="button"
                    onClick={toggleCollapsed}
                    disabled={forceCompact}
                    title={forceCompact ? '分栏问答展开期间已自动收起侧栏' : '折叠为极窄图标栏 (Ctrl+B)'}
                    className={cn(
                      'inline-flex size-7 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-white/[0.08] hover:text-white',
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
    <div className="flex min-h-dvh bg-[#f4f6fa] text-foreground dark:bg-[#0f1626] print:block print:min-h-0 print:bg-white">
      {/* 桌面端固定左侧深色极窄导航栏 */}
      <aside
        className={cn(
          'sticky top-0 z-35 hidden h-dvh shrink-0 border-r border-slate-900/15 transition-[width] duration-150 dark:border-indigo-300/[0.12] dark:shadow-[4px_0_24px_rgba(0,0,0,0.45)] md:block print:hidden',
          effectiveCollapsed ? 'w-[52px]' : 'w-[212px]',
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

      {/* 右侧主内容列：冷灰蓝画布 / 实验室深空午夜蓝画布 + 靛青氛围光晕 */}
      <div className="studio-ambient flex min-w-0 flex-1 flex-col bg-[#f4f6fa] @container dark:bg-[#0f1626] print:block print:bg-white">
        {/* 统一上下文顶栏：46px 精密通透顶栏（左上角显性侧栏展开/收起按钮） */}
        <header className="sticky top-0 z-30 flex h-11.5 shrink-0 items-center justify-between gap-2.5 border-b border-slate-900/[0.06] bg-white/85 px-3.5 backdrop-blur-md dark:border-slate-300/[0.09] dark:bg-[#0c1220]/90 sm:px-5 print:hidden">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="打开导航菜单"
              className="inline-flex size-7.5 shrink-0 items-center justify-center rounded-md border border-border text-muted-foreground hover:bg-accent hover:text-foreground md:hidden"
            >
              <Menu className="size-4" />
            </button>
            <button
              type="button"
              onClick={toggleCollapsed}
              disabled={forceCompact}
              aria-label={effectiveCollapsed ? '展开左侧导航栏' : '收起左侧导航栏'}
              title={forceCompact ? '分栏问答展开期间已自动收起侧栏' : effectiveCollapsed ? '展开左侧导航栏 (Ctrl+B)' : '收起左侧导航栏 (Ctrl+B)'}
              className={cn(
                'hidden size-7 shrink-0 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-900/[0.05] hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/[0.08] dark:hover:text-white md:inline-flex',
                forceCompact && 'cursor-not-allowed opacity-40',
              )}
            >
              {effectiveCollapsed ? <PanelLeftOpen className="size-4" /> : <PanelLeftClose className="size-4" />}
            </button>
            {effectiveCollapsed && (
              <span className="hidden items-center gap-1.5 text-[13.5px] font-semibold tracking-[-0.02em] text-slate-900 dark:text-slate-100 md:inline-flex">
                <span>TargetEval</span>
                <span className="text-slate-300 dark:text-slate-600">›</span>
              </span>
            )}
            <h1 className="truncate text-[13.5px] font-semibold tracking-[-0.02em] text-slate-900 dark:text-slate-100">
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
