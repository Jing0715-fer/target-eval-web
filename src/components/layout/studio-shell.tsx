'use client'

import { useState, type ReactNode } from 'react'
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
  Sparkles,
  Sun,
  X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { APP_VERSION } from '@/lib/version'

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
  children: ReactNode
}

export function StudioShell({
  activeNav,
  pageTitle,
  pageMeta,
  headerActions,
  projectBadge,
  onQuickNewLead,
  onOpenKbAssistant,
  children,
}: StudioShellProps) {
  const router = useRouter()
  const { resolvedTheme, setTheme } = useTheme()
  const [collapsed, setCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)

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
    const compact = collapsed && !isMobile
    return (
      <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
        {/* 品牌头 */}
        <div className={cn('flex h-14 shrink-0 items-center border-b border-sidebar-border px-3', compact ? 'justify-center' : 'justify-between')}>
          <Link href="/" className="group flex min-w-0 items-center gap-2.5 outline-none" onClick={() => setMobileOpen(false)}>
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-[#4f46e5] via-[#4338ca] to-[#0d9488] text-xs font-bold text-white shadow-sm ring-1 ring-primary/20 transition-transform group-hover:scale-[1.03]">
              TE
            </span>
            {!compact && (
              <span className="flex min-w-0 flex-col leading-none">
                <span className="truncate text-[14px] font-bold tracking-tight text-foreground">
                  TargetEval Studio
                </span>
                <span className="mt-1 font-mono text-[9.5px] uppercase tracking-wider text-muted-foreground">
                  Precision Biotech CRO
                </span>
              </span>
            )}
          </Link>
          {isMobile && (
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <X className="size-4" />
            </button>
          )}
        </div>

        {/* 主 CTA：新建意向线索 */}
        <div className={cn('px-3 pt-3.5 pb-2', compact && 'px-2')}>
          <button
            type="button"
            onClick={handleNewLead}
            title="新建意向线索"
            className={cn(
              'flex w-full items-center justify-center gap-1.5 rounded-lg bg-primary text-xs font-medium text-primary-foreground shadow-xs transition hover:bg-primary/90 active:scale-[0.99]',
              compact ? 'h-9 px-0' : 'h-9 px-3',
            )}
          >
            <Plus className="size-4 shrink-0" />
            {!compact && <span className="whitespace-nowrap">新建意向线索</span>}
          </button>
        </div>

        {/* 主导航 */}
        <nav className="flex-1 space-y-1 overflow-y-auto px-2.5 py-2" aria-label="主工作区导航">
          {!compact && (
            <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/75">
              工作区
            </div>
          )}
          {navItems.map(({ key, href, label, desc, Icon, badge }) => {
            const active = activeNav === key
            return (
              <Link
                key={key}
                href={href}
                onClick={() => setMobileOpen(false)}
                title={compact ? `${label} · ${desc}` : undefined}
                className={cn(
                  'group flex items-center gap-2.5 rounded-lg transition-all',
                  compact ? 'justify-center px-0 py-2.5' : 'px-2.5 py-2',
                  active
                    ? 'bg-primary/10 text-primary shadow-[inset_0_0_0_1px_rgb(79_70_229/0.16)]'
                    : 'text-muted-foreground hover:bg-muted/70 hover:text-foreground',
                )}
              >
                <Icon className={cn('size-4 shrink-0', active ? 'text-primary' : 'text-muted-foreground group-hover:text-foreground')} />
                {!compact && (
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className={cn('truncate text-[13px]', active ? 'font-semibold' : 'font-medium')}>
                        {label}
                      </span>
                      {typeof badge === 'number' && badge > 0 && (
                        <span className={cn(
                          'shrink-0 rounded-full px-1.5 py-0.5 font-mono text-[10px] leading-none tabular-nums',
                          active ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground',
                        )}>
                          {badge}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 truncate text-[10px] text-muted-foreground/80">
                      {desc}
                    </div>
                  </div>
                )}
              </Link>
            )
          })}

          {!compact && (
            <div className="pt-3">
              <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/75">
                快捷入口
              </div>
              <Link
                href="/eval"
                onClick={() => setMobileOpen(false)}
                className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-muted-foreground transition hover:bg-muted/70 hover:text-foreground"
              >
                <Sparkles className="size-3.5 shrink-0 text-[#0d9488]" />
                <span className="truncate">发起新靶点评估</span>
              </Link>
            </div>
          )}
        </nav>

        {/* 底部工具坞 */}
        <div className={cn('shrink-0 space-y-1 border-t border-sidebar-border p-2.5', compact && 'px-2')}>
          <button
            type="button"
            onClick={handleKbAssistant}
            title="AI 知识库问答助手"
            className={cn(
              'flex w-full items-center gap-2 rounded-lg text-xs font-medium text-muted-foreground transition hover:bg-muted/70 hover:text-foreground',
              compact ? 'justify-center py-2' : 'px-2.5 py-1.5',
            )}
          >
            <MessageSquare className="size-4 shrink-0 text-[#0d9488]" />
            {!compact && <span className="truncate">AI 知识助手</span>}
          </button>

          <div className={cn('flex items-center', compact ? 'flex-col gap-1' : 'justify-between gap-1 px-1')}>
            <button
              type="button"
              onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
              title="切换深浅色主题"
              className={cn(
                'inline-flex items-center gap-1.5 rounded-lg text-xs text-muted-foreground transition hover:bg-muted/70 hover:text-foreground',
                compact ? 'size-8 justify-center' : 'h-8 px-2',
              )}
            >
              <Sun className="size-3.5 dark:hidden" />
              <Moon className="hidden size-3.5 dark:block" />
              {!compact && <span>主题</span>}
            </button>

            <a
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              title="GitHub 仓库"
              className="inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground transition hover:bg-muted/70 hover:text-foreground"
            >
              <Github className="size-3.5" />
            </a>

            {!isMobile && (
              <button
                type="button"
                onClick={() => setCollapsed(c => !c)}
                title={compact ? '展开侧栏' : '折叠侧栏'}
                className="inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground transition hover:bg-muted/70 hover:text-foreground"
              >
                {compact ? <PanelLeftOpen className="size-3.5" /> : <PanelLeftClose className="size-3.5" />}
              </button>
            )}
          </div>

          {!compact && (
            <div className="px-2 pt-0.5 font-mono text-[10px] text-muted-foreground/60">
              {APP_VERSION} · Studio v3
            </div>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="flex min-h-dvh bg-background text-foreground">
      {/* 桌面端固定左侧导航栏 */}
      <aside
        className={cn(
          'sticky top-0 hidden h-dvh shrink-0 border-r border-sidebar-border transition-[width] duration-200 md:block print:hidden',
          collapsed ? 'w-[64px]' : 'w-[224px]',
        )}
      >
        {sidebarContent(false)}
      </aside>

      {/* 移动端抽屉导航 */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden print:hidden">
          <div className="fixed inset-0 bg-black/45 backdrop-blur-[2px]" onClick={() => setMobileOpen(false)} />
          <aside className="relative z-10 h-full w-[248px] border-r border-sidebar-border shadow-2xl">
            {sidebarContent(true)}
          </aside>
        </div>
      )}

      {/* 右侧主内容列 */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* 统一上下文顶栏 */}
        <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border bg-card/90 px-4 backdrop-blur-md sm:px-6 print:hidden">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="打开导航菜单"
              className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-border text-muted-foreground hover:bg-accent hover:text-foreground md:hidden"
            >
              <Menu className="size-4" />
            </button>
            <h1 className="truncate text-[15px] font-semibold tracking-tight text-foreground">
              {pageTitle}
            </h1>
            {pageMeta && (
              <div className="hidden min-w-0 items-center gap-1.5 sm:flex">
                {pageMeta}
              </div>
            )}
          </div>

          {headerActions && (
            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
              {headerActions}
            </div>
          )}
        </header>

        {/* 主体区域 */}
        <div className="flex min-w-0 flex-1 flex-col">
          {children}
        </div>
      </div>
    </div>
  )
}
