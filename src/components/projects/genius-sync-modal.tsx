'use client'

import { useCallback, useEffect, useState } from 'react'
import dynamic from 'next/dynamic'
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CloudDownload,
  FlaskConical,
  KeyRound,
  Layers,
  LoaderCircle,
  RefreshCw,
  Search,
  Sparkles,
  Users,
  X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { type ProjectRole } from '@/lib/projects/role'
import type { PreviewFileTarget } from './genius-file-preview-modal'
import { GeniusSyncConfigTab } from './genius-sync-config-tab'
import { GeniusSyncExpProjectsTab } from './genius-sync-exp-projects-tab'
import { GeniusSyncServicesTab } from './genius-sync-services-tab'
import { GeniusSyncLeadsTab } from './genius-sync-leads-tab'

const GeniusFilePreviewModal = dynamic(() => import('./genius-file-preview-modal').then(m => m.GeniusFilePreviewModal), { ssr: false })
import type {
  GeniusConfigState,
  GeniusExperimentProjectItem,
  GeniusLeadAttachment,
  GeniusLeadItem,
  GeniusServiceItem,
  SyncTab,
} from './genius-sync-types'

export function GeniusSyncModal({
  open,
  activeProjectId,
  activeProjectLabel,
  role = 'admin',
  onClose,
  onSynced,
}: {
  open: boolean
  activeProjectId?: string | null
  activeProjectLabel?: string | null
  role?: ProjectRole
  onClose: () => void
  onSynced: (project: unknown, msg: string) => void
}) {
  const [tab, setTab] = useState<SyncTab>('experiment_projects')
  const [cfg, setCfg] = useState<GeniusConfigState>({ configured: false })
  const [baseUrl, setBaseUrl] = useState('')
  const [token, setToken] = useState('')
  const [cookie, setCookie] = useState('')
  const [cfgSaving, setCfgSaving] = useState(false)

  const [q, setQ] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [projectTypeFilter, setProjectTypeFilter] = useState('all')
  const [onlyEvalLeads, setOnlyEvalLeads] = useState(false)
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [pages, setPages] = useState(1)
  const [boundMap, setBoundMap] = useState<Record<string, string>>({})

  const [loadingList, setLoadingList] = useState(false)
  const [expProjects, setExpProjects] = useState<GeniusExperimentProjectItem[]>([])
  const [services, setServices] = useState<GeniusServiceItem[]>([])
  const [leads, setLeads] = useState<GeniusLeadItem[]>([])
  const [syncingId, setSyncingId] = useState<string | null>(null)
  const [batchSyncing, setBatchSyncing] = useState(false)
  const [previewKey, setPreviewKey] = useState<string | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewData, setPreviewData] = useState<Record<string, unknown> | null>(null)
  const [previewFile, setPreviewFile] = useState<PreviewFileTarget | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  async function handleTogglePreview(kind: 'experiment_project' | 'service', id: string, orderId = '') {
    const key = `${kind}:${id}`
    if (previewKey === key) {
      setPreviewKey(null)
      setPreviewData(null)
      return
    }
    setPreviewKey(key)
    setPreviewLoading(true)
    setPreviewData(null)
    try {
      const qs = new URLSearchParams({ kind, id })
      if (orderId) qs.set('orderId', orderId)
      const res = await fetch(`/api/genius/preview?${qs.toString()}`).then(r => r.json())
      if (res?.ok && res.preview) setPreviewData(res.preview as Record<string, unknown>)
    } catch {
      setPreviewData(null)
    } finally {
      setPreviewLoading(false)
    }
  }

  const loadConfig = useCallback(async () => {
    const res = await fetch('/api/genius/config').then(r => r.json()).catch(() => null)
    if (res?.ok) {
      setCfg(res)
      if (res.baseUrl) setBaseUrl(res.baseUrl)
      if (!res.configured) setTab('config')
    }
  }, [])

  const loadList = useCallback(async (
    targetTab: Exclude<SyncTab, 'config'>,
    opts: { keyword?: string; status?: string; projectType?: string; page?: number; fresh?: boolean } = {},
  ) => {
    setLoadingList(true)
    setMsg(null)
    try {
      const qs = new URLSearchParams({
        type: targetTab,
        page: String(opts.page ?? 1),
        size: '40',
      })
      if (opts.keyword?.trim()) qs.set('q', opts.keyword.trim())
      if (opts.status && opts.status !== 'all') qs.set('status', opts.status)
      if (opts.projectType && opts.projectType !== 'all') qs.set('projectType', opts.projectType)
      if (opts.fresh) qs.set('fresh', '1')

      const res = await fetch(`/api/genius/sync?${qs.toString()}`).then(r => r.json())
      if (res?.needConfig) {
        setTab('config')
        setMsg({ ok: false, text: '请先配置 Genius LIMS 站点地址与凭据' })
        return
      }
      if (!res?.ok) {
        setMsg({ ok: false, text: res?.error || '拉取失败' })
        return
      }
      setTotal(Number(res.total) || 0)
      setPage(Number(res.page) || 1)
      setPages(Number(res.pages) || 1)
      setBoundMap((res.boundMap ?? {}) as Record<string, string>)

      if (targetTab === 'experiment_projects') setExpProjects(res.items ?? [])
      else if (targetTab === 'leads') setLeads(res.items ?? [])
      else setServices(res.items ?? [])
    } catch {
      setMsg({ ok: false, text: '请求 Genius LIMS 接口异常' })
    } finally {
      setLoadingList(false)
    }
  }, [])

  useEffect(() => {
    if (!open) return
    setMsg(null)
    void loadConfig()
  }, [open, loadConfig])

  useEffect(() => {
    if (!open || !cfg.configured || tab === 'config') return
    void loadList(tab, { keyword: q, status: statusFilter, projectType: projectTypeFilter, page: 1 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, cfg.configured, tab, statusFilter, projectTypeFilter])

  if (!open) return null

  async function handleSaveConfig(e: React.FormEvent) {
    e.preventDefault()
    if (!baseUrl.trim() || cfgSaving) return
    setCfgSaving(true)
    setMsg(null)
    try {
      const res = await fetch('/api/genius/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-project-role': role },
        body: JSON.stringify({
          baseUrl: baseUrl.trim(),
          token: token.trim() || undefined,
          cookie: cookie.trim() || undefined,
        }),
      }).then(r => r.json())
      if (res?.ok) {
        setCfg(res)
        setToken('')
        setCookie('')
        const summary = [
          res.experimentProjectCount != null ? `研发项目 ${res.experimentProjectCount}` : '',
          res.serviceCount != null ? `实验服务 ${res.serviceCount}` : '',
          res.orderCount != null ? `合同订单 ${res.orderCount}` : '',
          res.leadCount != null ? `CRM 线索 ${res.leadCount}` : '',
        ].filter(Boolean).join(' · ')
        setMsg({
          ok: true,
          text: `连接成功：${res.profileName || 'Genius 用户'}${res.roleLabel ? `（${res.roleLabel}）` : ''}${summary ? ` — ${summary}` : ''}`,
        })
        setTab('experiment_projects')
      } else {
        setMsg({ ok: false, text: res?.error || '连接测试失败' })
      }
    } finally {
      setCfgSaving(false)
    }
  }

  async function handleClearConfig() {
    if (!confirm('确认清除服务端保存的 Genius LIMS 凭据？')) return
    const delRes = await fetch('/api/genius/config', {
      method: 'DELETE',
      headers: { 'x-project-role': role },
    }).then(r => r.json()).catch(() => null)
    if (!delRes?.ok) {
      setMsg({ ok: false, text: delRes?.error || '无权清除凭据' })
      return
    }
    setCfg({ configured: false })
    setExpProjects([])
    setServices([])
    setLeads([])
    setMsg({ ok: true, text: '已清除服务端 Genius 凭据' })
  }

  async function handleImportExpProject(ep: GeniusExperimentProjectItem, targetProjectId?: string) {
    if (syncingId || batchSyncing) return
    setSyncingId(ep.id)
    setMsg(null)
    try {
      const res = await fetch('/api/genius/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'import_experiment_project',
          experimentProjectId: ep.id,
          targetProjectId: targetProjectId || undefined,
        }),
      }).then(r => r.json())
      if (res?.ok && res.project) {
        const s = res.stats ?? {}
        const text = `已同步 Genius 研发项目「${ep.code} · ${ep.name}」：+${s.constructsAdded ?? 0} 个靶点构建体、+${s.milestonesAdded ?? 0} 条动态、+${s.deliverablesAdded ?? 0} 份交付物`
        onSynced(res.project, text)
        onClose()
      } else {
        setMsg({ ok: false, text: res?.error || '同步研发项目失败' })
      }
    } finally {
      setSyncingId(null)
    }
  }

  async function handleBatchSyncActive() {
    if (batchSyncing || syncingId) return
    setBatchSyncing(true)
    setMsg(null)
    try {
      const res = await fetch('/api/genius/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'batch_sync_experiment_projects', limit: 12 }),
      }).then(r => r.json())
      if (res?.ok) {
        const who = res.ownerName ? `（${res.ownerName}）` : ''
        const text = res.synced > 0
          ? `已同步我负责${who}的 ${res.synced} 个进行中项目（新发现 ${res.discovered ?? 0} 个 · +${res.totalConstructs ?? 0} 构建体 · +${res.totalMilestones ?? 0} 动态 · +${res.totalDeliverables ?? 0} 交付物）`
          : `未在 Genius 进行中项目中发现属于当前账号${who}负责的新项目`
        setMsg({ ok: true, text })
        if (res.project) onSynced(res.project, text)
        void loadList('experiment_projects', { keyword: q, status: statusFilter, projectType: projectTypeFilter, page })
      } else {
        setMsg({ ok: false, text: res?.error || '批量同步失败' })
      }
    } finally {
      setBatchSyncing(false)
    }
  }

  async function handleImportService(svc: GeniusServiceItem, targetProjectId?: string) {
    if (syncingId || batchSyncing) return
    setSyncingId(svc.serviceId)
    setMsg(null)
    try {
      const res = await fetch('/api/genius/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'import_service',
          service: svc,
          targetProjectId: targetProjectId || undefined,
        }),
      }).then(r => r.json())
      if (res?.ok && res.project) {
        const s = res.stats ?? {}
        const text = targetProjectId
          ? `已从 Genius 同步「${svc.code}」到当前项目：+${s.constructsAdded ?? 0} 样品、+${s.milestonesAdded ?? 0} 动态、+${s.deliverablesAdded ?? 0} 交付物`
          : `已同步 Genius 实验服务「${svc.code} · ${svc.name}」（+${s.constructsAdded ?? 0} 样品、+${s.milestonesAdded ?? 0} 动态、+${s.deliverablesAdded ?? 0} 交付物）`
        onSynced(res.project, text)
        onClose()
      } else {
        setMsg({ ok: false, text: res?.error || '同步失败' })
      }
    } finally {
      setSyncingId(null)
    }
  }

  async function handleImportLead(lead: GeniusLeadItem) {
    if (syncingId || batchSyncing) return
    setSyncingId(lead.leadId)
    setMsg(null)
    try {
      const res = await fetch('/api/genius/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'import_lead', lead }),
      }).then(r => r.json())
      if (res?.ok && res.project) {
        onSynced(res.project, `已从 Genius CRM 线索创建项目「${lead.organization || lead.contactName}」并自动同步知识库`)
        onClose()
      } else {
        setMsg({ ok: false, text: res?.error || '导入线索失败' })
      }
    } finally {
      setSyncingId(null)
    }
  }

  async function handleLeadEvalForm(lead: GeniusLeadItem, att: GeniusLeadAttachment) {
    if (syncingId || batchSyncing) return
    setSyncingId(`eval:${att.filePath}`)
    setMsg(null)
    try {
      const res = await fetch('/api/genius/lead-eval', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lead,
          filePath: att.filePath,
          fileName: att.fileName,
          autoStart: true,
        }),
      }).then(r => r.json())
      if (res?.ok && res.project) {
        const jobCount = Array.isArray(res.jobIds) ? res.jobIds.length : 0
        const parsed = res.parsed ?? {}
        onSynced(
          res.project,
          `已从 Genius 拉取评估表《${att.fileName}》（解析出 ${parsed.uniprots?.length ?? 0} 个 UniProt、${parsed.sequenceCount ?? 0} 条序列），已自动创建项目并入队 ${jobCount} 个靶点评估任务`,
        )
        onClose()
      } else {
        setMsg({ ok: false, text: res?.error || '拉取并解析评估表失败' })
      }
    } finally {
      setSyncingId(null)
    }
  }

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (tab === 'config') return
    void loadList(tab, { keyword: q, status: statusFilter, projectType: projectTypeFilter, page: 1, fresh: true })
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[3px]">
      <div className="relative flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border-0 bg-white shadow-[0_16px_48px_-12px_rgba(16,24,40,0.22),0_0_0_1px_rgba(16,24,40,0.08)] dark:bg-[#151821] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.07),0_20px_56px_-12px_rgba(0,0,0,0.75),0_0_0_1px_rgba(255,255,255,0.09)]">
        {/* 顶栏 */}
        <div className="flex items-center justify-between border-b border-border/75 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex size-8 items-center justify-center rounded-lg bg-[#3b5bdb]/[0.08] text-[#3b5bdb] ring-1 ring-[#3b5bdb]/15 dark:bg-[#5c7cfa]/15 dark:text-[#91a7ff] dark:ring-[#5c7cfa]/25">
              <CloudDownload className="size-4" />
            </span>
            <div>
              <h3 className="text-sm font-semibold tracking-tight text-foreground">从 Genius LIMS 同步项目与实验数据</h3>
              <p className="text-[11px] text-muted-foreground">
                直连 Genius 研发项目（含靶点/UniProt/载体/序列）、实验服务单（节点/样品/动态/报告）与全量 CRM 线索
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex size-7 items-center justify-center rounded-lg text-muted-foreground transition hover:bg-slate-100 hover:text-foreground dark:hover:bg-white/10"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* 子标签 */}
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200/75 bg-slate-50/60 px-5 py-2 dark:border-white/[0.08] dark:bg-white/[0.02]">
          <div className="inline-flex flex-wrap gap-0.5 rounded-lg border border-slate-200/80 bg-slate-100/75 p-0.5 dark:border-white/10 dark:bg-white/[0.04]">
            {([
              ['experiment_projects', '研发项目 (推荐)', FlaskConical],
              ['services', '实验服务单', Layers],
              ['leads', 'CRM 线索', Users],
              ['config', '连接配置', KeyRound],
            ] as const).map(([k, lbl, Icon]) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  setTab(k)
                  setPage(1)
                }}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs transition',
                  tab === k
                    ? 'bg-white font-semibold text-indigo-700 shadow-2xs ring-1 ring-indigo-500/15 dark:bg-white/15 dark:text-indigo-200'
                    : 'font-medium text-muted-foreground hover:text-foreground',
                )}
              >
                <Icon className="size-3.5" />
                {lbl}
              </button>
            ))}
          </div>
          {cfg.configured && (
            <span className="ml-auto inline-flex items-center gap-1 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="size-3.5" />
              {cfg.profileName ? `${cfg.profileName} · ` : ''}已连接 {cfg.baseUrl}
            </span>
          )}
        </div>

        {msg && (
          <div
            className={cn(
              'mx-5 mt-3 rounded-xl border px-3 py-2 text-xs',
              msg.ok
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300',
            )}
          >
            {msg.text}
          </div>
        )}

        {/* 内容区 */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {tab === 'config' ? (
            <GeniusSyncConfigTab
              cfg={cfg}
              baseUrl={baseUrl}
              token={token}
              cookie={cookie}
              cfgSaving={cfgSaving}
              onBaseUrlChange={setBaseUrl}
              onTokenChange={setToken}
              onCookieChange={setCookie}
              onSaveConfig={handleSaveConfig}
              onClearConfig={handleClearConfig}
            />
          ) : (
            <div className="space-y-3">
              {/* 搜索与过滤栏 */}
              <form onSubmit={handleSearchSubmit} className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[200px] flex-1">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                  <input
                    value={q}
                    onChange={e => setQ(e.target.value)}
                    placeholder={
                      tab === 'experiment_projects'
                        ? '服务端全量搜索：项目号 RP... / 靶点名 / UniProt / 客户单位…'
                        : tab === 'services'
                          ? '服务端全量搜索：合同号 / 服务编号 / 客户 / 冷冻制样…'
                          : '服务端全量搜索 1600+ 线索：客户单位 / 联系人 / 靶点…'
                    }
                    className="h-8 w-full rounded-lg border border-slate-200/85 bg-slate-50/50 pl-8 pr-2.5 text-xs outline-none transition focus:border-indigo-400/70 focus:bg-white focus:ring-2 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/[0.04]"
                  />
                </div>

                {tab === 'experiment_projects' && (
                  <select
                    value={projectTypeFilter}
                    onChange={e => setProjectTypeFilter(e.target.value)}
                    className="h-8 rounded-lg border border-slate-200/85 bg-slate-50/50 px-2 text-xs outline-none transition focus:border-indigo-400/70 focus:bg-white focus:ring-2 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/[0.04]"
                  >
                    <option value="all">全部类型</option>
                    <option value="protein">蛋白表达纯化</option>
                    <option value="electron_microscopy">冷冻电镜</option>
                  </select>
                )}

                {tab === 'services' && (
                  <select
                    value={statusFilter}
                    onChange={e => setStatusFilter(e.target.value)}
                    className="h-8 rounded-lg border border-slate-200/85 bg-slate-50/50 px-2 text-xs outline-none transition focus:border-indigo-400/70 focus:bg-white focus:ring-2 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/[0.04]"
                  >
                    <option value="all">全部状态</option>
                    <option value="working">进行中</option>
                    <option value="pending">待开始</option>
                    <option value="completed">已完成</option>
                    <option value="paused">已暂停</option>
                  </select>
                )}

                {tab === 'leads' && (
                  <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200/85 bg-slate-50/50 px-2.5 text-xs transition hover:bg-white dark:border-white/10 dark:bg-white/[0.04]">
                    <input
                      type="checkbox"
                      checked={onlyEvalLeads}
                      onChange={e => setOnlyEvalLeads(e.target.checked)}
                      className="size-3.5 accent-indigo-600"
                    />
                    仅看含评估表 / 待评估
                  </label>
                )}

                <button
                  type="submit"
                  disabled={loadingList}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200/85 bg-white px-2.5 text-xs font-medium transition hover:bg-slate-50 dark:border-white/10 dark:bg-white/[0.04] dark:hover:bg-white/10"
                >
                  <RefreshCw className={cn('size-3.5', loadingList && 'animate-spin')} />
                  检索
                </button>

                {tab === 'experiment_projects' && (
                  <button
                    type="button"
                    disabled={batchSyncing || loadingList}
                    onClick={handleBatchSyncActive}
                    className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#18181b] px-3 text-xs font-medium text-white shadow-[0_1px_2px_rgba(0,0,0,0.18),inset_0_1px_0_rgba(255,255,255,0.12)] transition hover:bg-[#27272a] disabled:opacity-50 dark:bg-[#4c6ef5] dark:hover:bg-[#5c7cfa] dark:shadow-[0_1px_2px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.18)]"
                  >
                    {batchSyncing ? <LoaderCircle className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
                    一键同步我负责的进行中项目
                  </button>
                )}
              </form>

              {/* 数据统计与分页条 */}
              <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                <span>
                  共匹配 <strong className="tabular-nums text-foreground">{total}</strong> 条记录（第 <span className="tabular-nums">{page} / {pages}</span> 页）
                </span>
                {pages > 1 && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={page <= 1 || loadingList}
                      onClick={() => void loadList(tab, { keyword: q, status: statusFilter, projectType: projectTypeFilter, page: page - 1 })}
                      className="inline-flex h-6 items-center rounded-md border border-slate-200/85 bg-white px-1.5 transition hover:bg-slate-50 disabled:opacity-40 dark:border-white/10 dark:bg-white/[0.04]"
                    >
                      <ChevronLeft className="size-3" />
                    </button>
                    <button
                      type="button"
                      disabled={page >= pages || loadingList}
                      onClick={() => void loadList(tab, { keyword: q, status: statusFilter, projectType: projectTypeFilter, page: page + 1 })}
                      className="inline-flex h-6 items-center rounded-md border border-slate-200/85 bg-white px-1.5 transition hover:bg-slate-50 disabled:opacity-40 dark:border-white/10 dark:bg-white/[0.04]"
                    >
                      <ChevronRight className="size-3" />
                    </button>
                  </div>
                )}
              </div>

              {loadingList ? (
                <div className="flex items-center justify-center py-12 text-xs text-muted-foreground">
                  <LoaderCircle className="mr-2 size-4 animate-spin text-indigo-500" />
                  正在从 Genius LIMS 拉取最新数据…
                </div>
              ) : tab === 'experiment_projects' ? (
                <GeniusSyncExpProjectsTab
                  expProjects={expProjects}
                  boundMap={boundMap}
                  activeProjectId={activeProjectId}
                  activeProjectLabel={activeProjectLabel}
                  syncingId={syncingId}
                  previewKey={previewKey}
                  previewLoading={previewLoading}
                  previewData={previewData}
                  onTogglePreview={id => void handleTogglePreview('experiment_project', id)}
                  onImportExpProject={(ep, targetId) => void handleImportExpProject(ep, targetId)}
                />
              ) : tab === 'services' ? (
                <GeniusSyncServicesTab
                  services={services}
                  boundMap={boundMap}
                  activeProjectId={activeProjectId}
                  syncingId={syncingId}
                  previewKey={previewKey}
                  previewLoading={previewLoading}
                  previewData={previewData}
                  onTogglePreview={(serviceId, orderId) => void handleTogglePreview('service', serviceId, orderId)}
                  onImportService={(svc, targetId) => void handleImportService(svc, targetId)}
                  onPreviewFile={setPreviewFile}
                />
              ) : (
                <GeniusSyncLeadsTab
                  leads={leads}
                  onlyEvalLeads={onlyEvalLeads}
                  syncingId={syncingId}
                  onLeadEvalForm={(lead, att) => void handleLeadEvalForm(lead, att)}
                  onImportLead={lead => void handleImportLead(lead)}
                />
              )}
            </div>
          )}
        </div>
      </div>

      {previewFile && (
        <GeniusFilePreviewModal file={previewFile} onClose={() => setPreviewFile(null)} />
      )}
    </div>
  )
}
