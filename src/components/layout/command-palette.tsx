'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useTheme } from 'next-themes'
import {
  ArrowRight,
  CornerDownLeft,
  Database,
  FolderKanban,
  Loader2,
  MessageSquare,
  Microscope,
  Moon,
  PanelLeft,
  Plus,
  Search,
  Sun,
} from 'lucide-react'
import { cn } from '@/lib/utils'

interface ProjectLite {
  id: string
  code: string
  name: string
  stage?: string | null
  clientOrg?: string | null
  targetName?: string | null
}

interface KbTargetLite {
  id: string
  uniprotId?: string | null
  proteinName?: string | null
  geneName?: string | null
  organism?: string | null
}

export interface CommandPaletteProps {
  open: boolean
  onClose: () => void
  onQuickNewLead?: () => void
  onOpenKbAssistant?: () => void
  onToggleSidebar?: () => void
  canToggleSidebar?: boolean
}

interface PaletteItem {
  id: string
  group: '导航' | '快捷操作' | '项目' | '知识库靶点'
  title: string
  subtitle?: string
  badge?: string
  keywords: string
  icon: typeof FolderKanban
  run: () => void
}

export function CommandPalette({
  open,
  onClose,
  onQuickNewLead,
  onOpenKbAssistant,
  onToggleSidebar,
  canToggleSidebar = true,
}: CommandPaletteProps) {
  const router = useRouter()
  const { resolvedTheme, setTheme } = useTheme()
  const inputRef = useRef<HTMLInputElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)

  const [query, setQuery] = useState('')
  const [activeIdx, setActiveIdx] = useState(0)
  const [loadingRemote, setLoadingRemote] = useState(false)
  const [projects, setProjects] = useState<ProjectLite[]>([])
  const [targets, setTargets] = useState<KbTargetLite[]>([])
  const fetchedRef = useRef(false)

  // 打开时聚焦输入框，并按需懒加载项目与知识库靶点索引
  useEffect(() => {
    if (!open) return
    setQuery('')
    setActiveIdx(0)
    requestAnimationFrame(() => inputRef.current?.focus())

    if (fetchedRef.current) return
    fetchedRef.current = true
    let cancelled = false
    setLoadingRemote(true)

    Promise.all([
      fetch('/api/projects')
        .then(r => (r.ok ? r.json() : null))
        .then((d: { items?: ProjectLite[]; projects?: ProjectLite[] } | null) => {
          const list = Array.isArray(d?.items) ? d.items : Array.isArray(d?.projects) ? d.projects : []
          return list.slice(0, 60)
        })
        .catch(() => [] as ProjectLite[]),
      fetch('/api/kb/targets?limit=50')
        .then(r => (r.ok ? r.json() : null))
        .then((d: { items?: KbTargetLite[]; targets?: KbTargetLite[] } | null) => {
          const list = Array.isArray(d?.items) ? d.items : Array.isArray(d?.targets) ? d.targets : []
          return list.slice(0, 50)
        })
        .catch(() => [] as KbTargetLite[]),
    ])
      .then(([projList, targetList]) => {
        if (cancelled) return
        setProjects(projList)
        setTargets(targetList)
      })
      .finally(() => {
        if (!cancelled) setLoadingRemote(false)
      })

    return () => {
      cancelled = true
    }
  }, [open])

  const allItems = useMemo<PaletteItem[]>(() => {
    const nav: PaletteItem[] = [
      {
        id: 'nav-projects',
        group: '导航',
        title: '项目全周期工作台',
        subtitle: '线索 · 评估 · 在研 · 交付',
        badge: '/',
        keywords: 'projects workspace 项目 工作台 看板 甘特图',
        icon: FolderKanban,
        run: () => router.push('/'),
      },
      {
        id: 'nav-eval',
        group: '导航',
        title: '靶点结构解析可行性评估',
        subtitle: '单靶点 · 批量 · 高通量评估',
        badge: '/eval',
        keywords: 'eval target assessment 靶点 评估 uniprot pdb blast',
        icon: Microscope,
        run: () => router.push('/eval'),
      },
      {
        id: 'nav-kb',
        group: '导航',
        title: '知识库与文献中心',
        subtitle: 'PDB 结构统计 · 实验记录 · Raw Data Lake',
        badge: '/kb',
        keywords: 'kb knowledge base 知识库 文献 备份',
        icon: Database,
        run: () => router.push('/kb'),
      },
    ]

    const actions: PaletteItem[] = [
      {
        id: 'act-new-lead',
        group: '快捷操作',
        title: '新建意向线索 / 立项项目',
        subtitle: '快速创建客户线索或内部自研项目',
        keywords: 'new lead project 新建 线索 立项',
        icon: Plus,
        run: () => {
          if (onQuickNewLead) onQuickNewLead()
          else router.push('/?action=new-lead')
        },
      },
      {
        id: 'act-kb-chat',
        group: '快捷操作',
        title: '打开 AI 知识助手',
        subtitle: '跨项目与文献库实时问答',
        badge: 'Ctrl+/',
        keywords: 'ai chat assistant 助手 问答 知识库',
        icon: MessageSquare,
        run: () => {
          if (onOpenKbAssistant) onOpenKbAssistant()
          else router.push('/kb')
        },
      },
      {
        id: 'act-theme',
        group: '快捷操作',
        title: resolvedTheme === 'dark' ? '切换为浅色模式' : '切换为深色模式',
        subtitle: 'Linear Precision × Benchling 主题切换',
        keywords: 'theme dark light 主题 浅色 深色 暗色',
        icon: resolvedTheme === 'dark' ? Sun : Moon,
        run: () => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark'),
      },
    ]

    if (canToggleSidebar && onToggleSidebar) {
      actions.push({
        id: 'act-sidebar',
        group: '快捷操作',
        title: '折叠 / 展开左侧导航栏',
        subtitle: '释放更多横向工作区空间',
        badge: 'Ctrl+B',
        keywords: 'sidebar collapse expand 侧边栏 折叠 展开',
        icon: PanelLeft,
        run: () => onToggleSidebar(),
      })
    }

    const projItems: PaletteItem[] = projects.map(p => ({
      id: `proj-${p.id}`,
      group: '项目',
      title: p.name || p.code,
      subtitle: [p.code, p.clientOrg, p.targetName].filter(Boolean).join(' · '),
      badge: p.stage || undefined,
      keywords: `${p.code} ${p.name} ${p.clientOrg ?? ''} ${p.targetName ?? ''}`,
      icon: FolderKanban,
      run: () => router.push(`/?project=${encodeURIComponent(p.id)}`),
    }))

    const targetItems: PaletteItem[] = targets.map(t => {
      const code = t.uniprotId || t.id
      return {
        id: `kb-${t.id}`,
        group: '知识库靶点',
        title: t.proteinName || code,
        subtitle: [code, t.geneName, t.organism].filter(Boolean).join(' · '),
        badge: 'KB',
        keywords: `${code} ${t.proteinName ?? ''} ${t.geneName ?? ''} ${t.organism ?? ''}`,
        icon: Database,
        run: () => router.push(`/kb?q=${encodeURIComponent(code)}`),
      }
    })

    return [...nav, ...actions, ...projItems, ...targetItems]
  }, [
    router,
    resolvedTheme,
    setTheme,
    onQuickNewLead,
    onOpenKbAssistant,
    onToggleSidebar,
    canToggleSidebar,
    projects,
    targets,
  ])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) {
      // 无关键词时展示全部导航、快捷操作以及前 6 个项目
      const base = allItems.filter(i => i.group === '导航' || i.group === '快捷操作')
      const topProj = allItems.filter(i => i.group === '项目').slice(0, 6)
      return [...base, ...topProj]
    }
    const tokens = q.split(/\s+/).filter(Boolean)
    return allItems
      .filter(item => {
        const hay = `${item.title} ${item.subtitle ?? ''} ${item.keywords}`.toLowerCase()
        return tokens.every(tok => hay.includes(tok))
      })
      .slice(0, 24)
  }, [allItems, query])

  // 分组渲染索引映射
  const grouped = useMemo(() => {
    const order: PaletteItem['group'][] = ['导航', '快捷操作', '项目', '知识库靶点']
    const map = new Map<PaletteItem['group'], Array<{ item: PaletteItem; flatIndex: number }>>()
    filtered.forEach((item, idx) => {
      const arr = map.get(item.group) ?? []
      arr.push({ item, flatIndex: idx })
      map.set(item.group, arr)
    })
    return order
      .filter(g => (map.get(g)?.length ?? 0) > 0)
      .map(g => ({ group: g, entries: map.get(g)! }))
  }, [filtered])

  useEffect(() => {
    setActiveIdx(0)
  }, [query])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      } else if (e.key === 'ArrowDown') {
        e.preventDefault()
        setActiveIdx(prev => (filtered.length ? (prev + 1) % filtered.length : 0))
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        setActiveIdx(prev => (filtered.length ? (prev - 1 + filtered.length) % filtered.length : 0))
      } else if (e.key === 'Enter' && filtered[activeIdx]) {
        e.preventDefault()
        const target = filtered[activeIdx]
        onClose()
        target.run()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, filtered, activeIdx, onClose])

  useEffect(() => {
    if (!open || !listRef.current) return
    const activeEl = listRef.current.querySelector<HTMLElement>(`[data-cmd-idx="${activeIdx}"]`)
    activeEl?.scrollIntoView({ block: 'nearest' })
  }, [activeIdx, open])

  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/45 px-4 pt-[12vh] backdrop-blur-[3px] print:hidden"
      role="dialog"
      aria-modal="true"
      aria-label="全局命令面板"
      onClick={onClose}
    >
      <div
        className="te-card w-full max-w-xl overflow-hidden dark:bg-[#141720]"
        onClick={e => e.stopPropagation()}
      >
        {/* 顶部搜索输入栏 */}
        <div className="flex items-center gap-2.5 border-b border-black/[0.06] px-4 py-3 dark:border-white/[0.07]">
          <Search className="size-4 shrink-0 text-[#3b5bdb] dark:text-[#748ffc]" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="搜索页面、项目编号、客户、UniProt 靶点或快捷操作…"
            className="min-w-0 flex-1 bg-transparent text-[13.5px] text-foreground outline-none placeholder:text-muted-foreground/75"
          />
          {loadingRemote && <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" />}
          <kbd className="rounded bg-black/[0.05] px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground dark:bg-white/[0.07]">
            ESC
          </kbd>
        </div>

        {/* 结果列表 */}
        <div ref={listRef} className="eval-scroll max-h-[54vh] overflow-y-auto p-2">
          {grouped.length === 0 ? (
            <div className="py-10 text-center text-xs text-muted-foreground">
              未找到匹配「{query}」的页面、项目或靶点
            </div>
          ) : (
            <div className="space-y-2.5">
              {grouped.map(({ group, entries }) => (
                <div key={group}>
                  <div className="lin-eyebrow px-2.5 pb-1 text-muted-foreground/80">
                    {group}
                  </div>
                  <div className="space-y-0.5">
                    {entries.map(({ item, flatIndex }) => {
                      const active = flatIndex === activeIdx
                      const Icon = item.icon
                      return (
                        <button
                          key={item.id}
                          type="button"
                          data-cmd-idx={flatIndex}
                          onMouseEnter={() => setActiveIdx(flatIndex)}
                          onClick={() => {
                            onClose()
                            item.run()
                          }}
                          className={cn(
                            'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors',
                            active
                              ? 'bg-[#3b5bdb]/[0.08] text-[#111318] dark:bg-[#4c6ef5]/[0.16] dark:text-white'
                              : 'text-foreground/90 hover:bg-black/[0.03] dark:hover:bg-white/[0.04]',
                          )}
                        >
                          <span
                            className={cn(
                              'flex size-7 shrink-0 items-center justify-center rounded-md border',
                              active
                                ? 'border-[#3b5bdb]/25 bg-[#3b5bdb]/[0.1] text-[#3b5bdb] dark:border-[#748ffc]/30 dark:bg-[#4c6ef5]/25 dark:text-[#bac8ff]'
                                : 'border-black/[0.06] bg-[#f8f9fb] text-muted-foreground dark:border-white/[0.07] dark:bg-[#0d0f15]',
                            )}
                          >
                            <Icon className="size-3.5" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[12.5px] font-medium">{item.title}</div>
                            {item.subtitle && (
                              <div className="truncate text-[11px] text-muted-foreground">
                                {item.subtitle}
                              </div>
                            )}
                          </div>
                          {item.badge && (
                            <span className="shrink-0 rounded bg-black/[0.045] px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground dark:bg-white/[0.07]">
                              {item.badge}
                            </span>
                          )}
                          {active && (
                            <ArrowRight className="size-3.5 shrink-0 text-[#3b5bdb] dark:text-[#748ffc]" />
                          )}
                        </button>
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 底部快捷键提示栏 */}
        <div className="te-tray flex items-center justify-between border-t px-3.5 py-2 text-[10.5px] text-muted-foreground">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded bg-black/[0.05] px-1 py-0.5 font-mono text-[9.5px] dark:bg-white/[0.07]">↑↓</kbd>
              选择
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="inline-flex items-center rounded bg-black/[0.05] px-1 py-0.5 font-mono text-[9.5px] dark:bg-white/[0.07]">
                <CornerDownLeft className="size-2.5" />
              </kbd>
              打开
            </span>
          </div>
          <span className="font-mono text-[10px] text-muted-foreground/75">
            TargetEval Quick Command
          </span>
        </div>
      </div>
    </div>
  )
}
