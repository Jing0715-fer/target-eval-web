'use client'

import { useCallback, useEffect, useState } from 'react'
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
  Trash2,
  Users,
  X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { type ProjectRole } from '@/lib/projects/role'
import { GeniusFilePreviewModal, type PreviewFileTarget } from './genius-file-preview-modal'

interface GeniusConfigState {
  configured: boolean
  baseUrl?: string
  maskedToken?: string
  hasCookie?: boolean
  savedAt?: string
  profileName?: string
  roleLabel?: string
  experimentProjectCount?: number
  serviceCount?: number
  orderCount?: number
  leadCount?: number
}

interface GeniusExperimentProjectItem {
  id: string
  code: string
  name: string
  projectType: string
  businessType: string
  status: string
  customerOrg: string
  customerName: string
  creatorName: string
  scientistNames: string[]
  startDate: string
  endDate: string
  progressPercent: number
  experimentCount: number
  targetCount: number
  targetResolutionA: number | null
  primaryTarget: {
    name: string
    uniprotId: string
    proteinType: string
    expressionSystem: string
    expressionVector: string
  } | null
  updatedAt: string
  suggestedStage: string
}

interface GeniusServiceItem {
  serviceId: string
  orderId: string
  code: string
  contractNo: string
  name: string
  category: string
  status: string
  customer: string
  contactName: string
  owner: string
  sampleCount: number
  samples?: Array<{
    sampleCode: string
    sampleName: string
    sampleType: string
    concentration: string
    molecularWeight: string
    bufferComposition: string
  }>
  nodeCount: number
  experimentProjectCode: string
  experimentProjectName: string
  updatedAt: string
  suggestedStage: string
}

interface GeniusLeadAttachment {
  id: string
  fileName: string
  filePath: string
  fileSize: number
  fileExtension: string
  source: 'lead' | 'feasibility'
  isEvalForm: boolean
  uploadedAt: string
}

interface GeniusLeadItem {
  leadId: string
  organization: string
  contactName: string
  statusCode: string
  statusName: string
  isWon: boolean
  services: string[]
  owners: string[]
  uniprots: string[]
  feasibilityCount: number
  feasibilityExcerpt: string
  remark: string
  attachments: GeniusLeadAttachment[]
  hasEvalForm: boolean
  updatedAt: string
}

type SyncTab = 'experiment_projects' | 'services' | 'leads' | 'config'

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
    opts: { keyword?: string; status?: string; projectType?: string; page?: number } = {},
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
    void loadList(tab, { keyword: q, status: statusFilter, projectType: projectTypeFilter, page: 1 })
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]">
      <div className="flex max-h-[88vh] w-full max-w-4xl flex-col rounded-xl border border-border bg-background shadow-2xl">
        {/* 顶栏 */}
        <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
          <div className="flex items-center gap-2">
            <CloudDownload className="size-4 text-primary" />
            <div>
              <h3 className="text-sm font-semibold">从 Genius LIMS 同步项目与实验数据</h3>
              <p className="text-[11px] text-muted-foreground">
                直连 Genius 研发项目（含靶点/UniProt/载体/序列）、实验服务单（节点/样品/动态/报告）与全量 CRM 线索
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* 子标签 */}
        <div className="flex flex-wrap items-center gap-1 border-b border-border bg-muted/20 px-5 py-2">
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
                'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                tab === k ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-accent',
              )}
            >
              <Icon className="size-3.5" />
              {lbl}
            </button>
          ))}
          {cfg.configured && (
            <span className="ml-auto inline-flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="size-3.5" />
              {cfg.profileName ? `${cfg.profileName} · ` : ''}已连接 {cfg.baseUrl}
            </span>
          )}
        </div>

        {msg && (
          <div
            className={cn(
              'mx-5 mt-3 rounded-lg border px-3 py-2 text-xs',
              msg.ok
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                : 'border-destructive/30 bg-destructive/10 text-destructive',
            )}
          >
            {msg.text}
          </div>
        )}

        {/* 内容区 */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {tab === 'config' ? (
            <form onSubmit={handleSaveConfig} className="space-y-3">
              <div>
                <label className="text-[11px] font-medium">Genius LIMS 站点地址 (Base URL) *</label>
                <input
                  value={baseUrl}
                  onChange={e => setBaseUrl(e.target.value)}
                  placeholder="例如：https://genius.shuimubio.com"
                  className="mt-1 h-8 w-full rounded-md border border-border bg-background px-2.5 text-xs outline-none focus:border-primary"
                  required
                />
              </div>
              <div>
                <label className="text-[11px] font-medium">
                  Bearer Token（JWT）
                  {cfg.maskedToken && (
                    <span className="ml-2 font-normal text-muted-foreground">当前已保存：{cfg.maskedToken}（留空保持不变）</span>
                  )}
                </label>
                <input
                  type="password"
                  value={token}
                  onChange={e => setToken(e.target.value)}
                  placeholder="粘贴 Genius 请求头中的 Authorization Bearer Token（不含 Bearer 前缀）"
                  className="mt-1 h-8 w-full rounded-md border border-border bg-background px-2.5 text-xs outline-none focus:border-primary"
                />
              </div>
              <div>
                <label className="text-[11px] font-medium">
                  或 Session Cookie（可选）
                  {cfg.hasCookie && <span className="ml-2 font-normal text-muted-foreground">已保存 Cookie</span>}
                </label>
                <input
                  type="password"
                  value={cookie}
                  onChange={e => setCookie(e.target.value)}
                  placeholder="若站点使用 Cookie 会话鉴权可粘贴于此"
                  className="mt-1 h-8 w-full rounded-md border border-border bg-background px-2.5 text-xs outline-none focus:border-primary"
                />
              </div>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                凭据仅保存于服务端本地 <code className="font-mono">db/genius-credentials.json</code>（已加入 .gitignore），且所有接口为严格只读 GET 请求，不会修改 Genius LIMS 任何生产数据。
              </p>
              <div className="flex items-center justify-between pt-2">
                {cfg.configured ? (
                  <button
                    type="button"
                    onClick={handleClearConfig}
                    className="inline-flex h-8 items-center gap-1 rounded-md border border-destructive/30 px-2.5 text-xs text-destructive hover:bg-destructive/10"
                  >
                    <Trash2 className="size-3.5" />
                    清除凭据
                  </button>
                ) : <span />}
                <button
                  type="submit"
                  disabled={cfgSaving || !baseUrl.trim()}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                >
                  {cfgSaving && <LoaderCircle className="size-3.5 animate-spin" />}
                  测试连接并保存
                </button>
              </div>
            </form>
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
                    className="h-8 w-full rounded-md border border-border bg-background pl-8 pr-2.5 text-xs outline-none focus:border-primary"
                  />
                </div>

                {tab === 'experiment_projects' && (
                  <select
                    value={projectTypeFilter}
                    onChange={e => setProjectTypeFilter(e.target.value)}
                    className="h-8 rounded-md border border-border bg-background px-2 text-xs outline-none"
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
                    className="h-8 rounded-md border border-border bg-background px-2 text-xs outline-none"
                  >
                    <option value="all">全部状态</option>
                    <option value="working">进行中</option>
                    <option value="pending">待开始</option>
                    <option value="completed">已完成</option>
                    <option value="paused">已暂停</option>
                  </select>
                )}

                {tab === 'leads' && (
                  <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-xs">
                    <input
                      type="checkbox"
                      checked={onlyEvalLeads}
                      onChange={e => setOnlyEvalLeads(e.target.checked)}
                      className="size-3.5 accent-primary"
                    />
                    仅看含评估表 / 待评估
                  </label>
                )}

                <button
                  type="submit"
                  disabled={loadingList}
                  className="inline-flex h-8 items-center gap-1 rounded-md border border-border px-2.5 text-xs hover:bg-accent"
                >
                  <RefreshCw className={cn('size-3.5', loadingList && 'animate-spin')} />
                  检索
                </button>

                {tab === 'experiment_projects' && (
                  <button
                    type="button"
                    disabled={batchSyncing || loadingList}
                    onClick={handleBatchSyncActive}
                    className="inline-flex h-8 items-center gap-1 rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                  >
                    {batchSyncing ? <LoaderCircle className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
                    一键同步我负责的进行中项目
                  </button>
                )}
              </form>

              {/* 数据统计与分页条 */}
              <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                <span>
                  共匹配 <strong className="text-foreground">{total}</strong> 条记录（第 {page} / {pages} 页）
                </span>
                {pages > 1 && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={page <= 1 || loadingList}
                      onClick={() => void loadList(tab, { keyword: q, status: statusFilter, projectType: projectTypeFilter, page: page - 1 })}
                      className="inline-flex h-6 items-center rounded border border-border px-1.5 hover:bg-accent disabled:opacity-40"
                    >
                      <ChevronLeft className="size-3" />
                    </button>
                    <button
                      type="button"
                      disabled={page >= pages || loadingList}
                      onClick={() => void loadList(tab, { keyword: q, status: statusFilter, projectType: projectTypeFilter, page: page + 1 })}
                      className="inline-flex h-6 items-center rounded border border-border px-1.5 hover:bg-accent disabled:opacity-40"
                    >
                      <ChevronRight className="size-3" />
                    </button>
                  </div>
                )}
              </div>

              {loadingList ? (
                <div className="flex items-center justify-center py-12 text-xs text-muted-foreground">
                  <LoaderCircle className="mr-2 size-4 animate-spin" />
                  正在从 Genius LIMS 拉取最新数据…
                </div>
              ) : tab === 'experiment_projects' ? (
                expProjects.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-border py-10 text-center text-xs text-muted-foreground">
                    未找到匹配的 Genius 研发项目
                  </div>
                ) : (
                  <div className="space-y-2">
                    {expProjects.map(ep => {
                      const isBound = Boolean(boundMap[`ep:${ep.id}`])
                      return (
                        <div key={ep.id} className="rounded-lg border border-border bg-card p-3">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-mono text-[10px] font-semibold text-primary">{ep.code}</span>
                                <span className="text-xs font-semibold">{ep.name}</span>
                                <span className="rounded bg-muted px-1.5 py-0.5 text-[10px]">
                                  {ep.projectType === 'protein' ? '蛋白' : ep.projectType === 'electron_microscopy' ? '电镜' : ep.projectType}
                                </span>
                                <span className="rounded bg-muted px-1.5 py-0.5 text-[10px]">
                                  {ep.businessType === 'self_developed' ? '内部自研' : '商业合作'}
                                </span>
                                {isBound && (
                                  <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-400">
                                    已同步
                                  </span>
                                )}
                              </div>
                              <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
                                {ep.customerOrg && <span>客户：{ep.customerOrg}{ep.customerName ? ` (${ep.customerName})` : ''}</span>}
                                {(ep.scientistNames.length > 0 || ep.creatorName) && (
                                  <span>负责：{ep.scientistNames.join('、') || ep.creatorName}</span>
                                )}
                                <span>进度：{ep.progressPercent}%</span>
                                <span>关联实验：{ep.experimentCount}</span>
                                {ep.startDate && <span>周期：{ep.startDate} ~ {ep.endDate || '—'}</span>}
                              </div>
                              {ep.primaryTarget && (
                                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px]">
                                  <span className="rounded border border-primary/25 bg-primary/10 px-1.5 py-0.5 font-medium text-primary">
                                    靶点：{ep.primaryTarget.name}
                                    {ep.primaryTarget.uniprotId ? ` (${ep.primaryTarget.uniprotId})` : ''}
                                  </span>
                                  {ep.primaryTarget.proteinType && (
                                    <span className="rounded bg-muted px-1.5 py-0.5">{ep.primaryTarget.proteinType}</span>
                                  )}
                                  {ep.primaryTarget.expressionSystem && (
                                    <span className="rounded bg-muted px-1.5 py-0.5">{ep.primaryTarget.expressionSystem}</span>
                                  )}
                                  {ep.primaryTarget.expressionVector && (
                                    <span className="rounded bg-muted px-1.5 py-0.5 font-mono">{ep.primaryTarget.expressionVector}</span>
                                  )}
                                </div>
                              )}
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => void handleTogglePreview('experiment_project', ep.id)}
                                className="inline-flex h-7 items-center gap-1 rounded-md border border-border px-2 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
                              >
                                {previewKey === `experiment_project:${ep.id}` ? '收起预览' : '预览详情'}
                              </button>
                              {activeProjectId && (
                                <button
                                  type="button"
                                  disabled={Boolean(syncingId)}
                                  onClick={() => handleImportExpProject(ep, activeProjectId)}
                                  className="inline-flex h-7 items-center gap-1 rounded-md border border-border px-2 text-[11px] hover:bg-accent disabled:opacity-50"
                                  title={`绑定并同步到当前项目：${activeProjectLabel || ''}`}
                                >
                                  {syncingId === ep.id && <LoaderCircle className="size-3 animate-spin" />}
                                  同步到当前项目
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={Boolean(syncingId)}
                                onClick={() => handleImportExpProject(ep)}
                                className="inline-flex h-7 items-center gap-1 rounded-md bg-primary px-2.5 text-[11px] font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                              >
                                {syncingId === ep.id && <LoaderCircle className="size-3 animate-spin" />}
                                {isBound ? '增量更新' : '导入项目'}
                              </button>
                            </div>
                          </div>
                          {previewKey === `experiment_project:${ep.id}` && (
                            <div className="mt-2.5 rounded-lg border border-border bg-muted/25 p-2.5 text-[11px]">
                              {previewLoading ? (
                                <div className="flex items-center gap-1.5 text-muted-foreground">
                                  <LoaderCircle className="size-3 animate-spin" />
                                  正在拉取完整靶点、样品与关联实验预览…
                                </div>
                              ) : previewData ? (
                                <div className="space-y-1.5">
                                  {Array.isArray(previewData.targets) && previewData.targets.length > 0 && (
                                    <div>
                                      <span className="font-semibold">靶点构建信息：</span>
                                      {(previewData.targets as Array<{ name: string; uniprotId: string; expressionSystem: string; expressionVector: string; seqLength: number }>).map((t, ti) => (
                                        <span key={ti} className="mr-2 inline-block rounded bg-background px-1.5 py-0.5 font-mono text-[10px]">
                                          {t.name}{t.uniprotId ? ` (${t.uniprotId})` : ''} · {t.expressionSystem || '—'}/{t.expressionVector || '—'}{t.seqLength > 0 ? ` · ${t.seqLength}aa` : ''}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                  {Array.isArray(previewData.services) && previewData.services.length > 0 ? (
                                    <div className="space-y-1">
                                      <div className="font-semibold">关联实验服务（{previewData.services.length}）：</div>
                                      {(previewData.services as Array<{ code: string; name: string; status: string; samples: Array<{ sampleName: string }>; reports: Array<{ title: string }> }>).map((sv, si) => (
                                        <div key={si} className="rounded bg-background/80 px-2 py-1 text-[10.5px]">
                                          <span className="font-mono text-primary">{sv.code}</span> {sv.name} ({sv.status})
                                          {sv.samples.length > 0 && <span className="ml-2 text-muted-foreground">样品：{sv.samples.map(x => x.sampleName).join(', ')}</span>}
                                          {sv.reports.length > 0 && <span className="ml-2 text-emerald-700 dark:text-emerald-400">报告：{sv.reports.length} 份</span>}
                                        </div>
                                      ))}
                                    </div>
                                  ) : (
                                    <div className="text-muted-foreground">该项目下暂无关联实验服务单。</div>
                                  )}
                                </div>
                              ) : (
                                <div className="text-muted-foreground">暂无预览详情</div>
                              )}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )
              ) : tab === 'services' ? (
                services.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-border py-10 text-center text-xs text-muted-foreground">
                    未找到匹配的 Genius 实验服务单
                  </div>
                ) : (
                  <div className="space-y-2">
                    {services.map(s => {
                      const isBound = Boolean(boundMap[s.serviceId])
                      return (
                        <div key={s.serviceId} className="rounded-lg border border-border bg-card p-3">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-mono text-[10px] font-semibold text-primary">{s.code}</span>
                                <span className="text-xs font-semibold">{s.name}</span>
                                {s.category && <span className="rounded bg-muted px-1.5 py-0.5 text-[10px]">{s.category}</span>}
                                <span className="rounded bg-muted px-1.5 py-0.5 text-[10px]">{s.status}</span>
                                {isBound && (
                                  <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-400">
                                    已同步
                                  </span>
                                )}
                              </div>
                              <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
                                {s.customer && <span>客户：{s.customer}{s.contactName && s.contactName !== s.customer ? ` (${s.contactName})` : ''}</span>}
                                {s.owner && <span>负责：{s.owner}</span>}
                                {s.experimentProjectCode && <span className="font-mono">研发项目：{s.experimentProjectCode}</span>}
                                {s.sampleCount > 0 && <span>样品：{s.sampleCount}</span>}
                                {s.nodeCount > 0 && <span>节点：{s.nodeCount}</span>}
                                {s.updatedAt && <span>更新：{s.updatedAt.slice(0, 10)}</span>}
                              </div>
                              {s.samples && s.samples.length > 0 && (
                                <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[10px]">
                                  <span className="text-muted-foreground">样品：</span>
                                  {s.samples.slice(0, 5).map(sm => {
                                    const meta = [sm.sampleType, sm.molecularWeight, sm.concentration].filter(Boolean).join(' · ')
                                    const tip = [
                                      sm.sampleName,
                                      sm.sampleCode ? `编号: ${sm.sampleCode}` : '',
                                      sm.sampleType ? `类型: ${sm.sampleType}` : '',
                                      sm.molecularWeight ? `MW: ${sm.molecularWeight}` : '',
                                      sm.concentration ? `浓度: ${sm.concentration}` : '',
                                      sm.bufferComposition ? `缓冲液: ${sm.bufferComposition}` : '',
                                    ].filter(Boolean).join('\n')
                                    return (
                                      <span
                                        key={sm.sampleCode || sm.sampleName}
                                        title={tip}
                                        className="rounded border border-primary/25 bg-primary/5 px-1.5 py-0.5 text-foreground"
                                      >
                                        <strong className="font-medium text-primary">{sm.sampleName}</strong>
                                        {meta ? <span className="ml-1 text-muted-foreground">({meta})</span> : null}
                                      </span>
                                    )
                                  })}
                                  {s.samples.length > 5 && (
                                    <span className="text-muted-foreground">等 {s.sampleCount} 个样品</span>
                                  )}
                                </div>
                              )}
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => void handleTogglePreview('service', s.serviceId, s.orderId)}
                                className="inline-flex h-7 items-center gap-1 rounded-md border border-border px-2 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
                              >
                                {previewKey === `service:${s.serviceId}` ? '收起预览' : '预览详情'}
                              </button>
                              {activeProjectId && (
                                <button
                                  type="button"
                                  disabled={Boolean(syncingId)}
                                  onClick={() => handleImportService(s, activeProjectId)}
                                  className="inline-flex h-7 items-center gap-1 rounded-md border border-border px-2 text-[11px] hover:bg-accent disabled:opacity-50"
                                >
                                  {syncingId === s.serviceId && <LoaderCircle className="size-3 animate-spin" />}
                                  同步到当前项目
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={Boolean(syncingId)}
                                onClick={() => handleImportService(s)}
                                className="inline-flex h-7 items-center gap-1 rounded-md bg-primary px-2.5 text-[11px] font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                              >
                                {syncingId === s.serviceId && <LoaderCircle className="size-3 animate-spin" />}
                                {isBound ? '增量更新' : '导入新项目'}
                              </button>
                            </div>
                          </div>
                          {previewKey === `service:${s.serviceId}` && (
                            <div className="mt-2.5 rounded-lg border border-border bg-muted/25 p-3 text-[11px]">
                              {previewLoading ? (
                                <div className="flex items-center gap-1.5 text-muted-foreground">
                                  <LoaderCircle className="size-3 animate-spin" />
                                  正在拉取合同、样品明细、步骤交付物与动态详情…
                                </div>
                              ) : previewData ? (
                                <div className="space-y-2.5">
                                  {/* 合同与基础信息 */}
                                  {Boolean(previewData.contract) && (() => {
                                    const ct = previewData.contract as { contractNo: string; totalAmount: string; currency: string; companyName: string; signDateStart: string; salesName: string }
                                    return (
                                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-border bg-background/80 px-2.5 py-1.5 text-[10.5px]">
                                        <span className="font-semibold text-primary">合同 {ct.contractNo}</span>
                                        {ct.totalAmount && <span className="font-mono text-emerald-700 dark:text-emerald-400">{ct.currency} {Number(ct.totalAmount).toLocaleString()}</span>}
                                        {ct.signDateStart && <span className="text-muted-foreground">签署：{ct.signDateStart}</span>}
                                        {ct.salesName && <span className="text-muted-foreground">销售：{ct.salesName}</span>}
                                        {ct.companyName && <span className="text-muted-foreground">{ct.companyName}</span>}
                                      </div>
                                    )
                                  })()}

                                  {/* 完整样品明细表 */}
                                  {Array.isArray(previewData.samples) && previewData.samples.length > 0 && (
                                    <div>
                                      <div className="mb-1 font-semibold">样品明细（{previewData.samples.length}）：</div>
                                      <div className="overflow-x-auto rounded border border-border bg-background">
                                        <table className="w-full text-left text-[10px]">
                                          <thead className="bg-muted/40 text-muted-foreground">
                                            <tr>
                                              <th className="px-2 py-1 font-medium">样品名 / 编号</th>
                                              <th className="px-2 py-1 font-medium">类型</th>
                                              <th className="px-2 py-1 font-medium">MW</th>
                                              <th className="px-2 py-1 font-medium">浓度 / 体积</th>
                                              <th className="px-2 py-1 font-medium">缓冲液</th>
                                              <th className="px-2 py-1 font-medium">保存条件</th>
                                            </tr>
                                          </thead>
                                          <tbody className="divide-y divide-border">
                                            {(previewData.samples as Array<{ sampleCode: string; sampleName: string; sampleType: string; molecularWeight: string; concentration: string; volume: string; bufferComposition: string; preFreezeStorage: string }>).map((sm, si) => (
                                              <tr key={si}>
                                                <td className="px-2 py-1">
                                                  <span className="font-medium text-primary">{sm.sampleName}</span>
                                                  {sm.sampleCode && <span className="ml-1 font-mono text-[9px] text-muted-foreground">{sm.sampleCode}</span>}
                                                </td>
                                                <td className="px-2 py-1">{sm.sampleType || '—'}</td>
                                                <td className="px-2 py-1 font-mono">{sm.molecularWeight || '—'}</td>
                                                <td className="px-2 py-1">{[sm.concentration, sm.volume].filter(Boolean).join(' / ') || '—'}</td>
                                                <td className="px-2 py-1">{sm.bufferComposition || '—'}</td>
                                                <td className="px-2 py-1">{sm.preFreezeStorage || '—'}</td>
                                              </tr>
                                            ))}
                                          </tbody>
                                        </table>
                                      </div>
                                    </div>
                                  )}

                                  {/* 实验步骤与可预览附件 */}
                                  {Array.isArray(previewData.nodes) && previewData.nodes.length > 0 && (
                                    <div className="space-y-1">
                                      <div className="font-semibold">实验步骤与交付物（{previewData.nodes.length}）：</div>
                                      {(previewData.nodes as Array<{ name: string; status: string; plannedDueDate?: string; actualDeliveredDate?: string; deliverables: Array<{ name: string; status: string; attachments?: PreviewFileTarget[] }> }>).map((n, ni) => (
                                        <div key={ni} className="rounded border border-border bg-background/80 px-2.5 py-1.5 text-[10.5px]">
                                          <div className="flex flex-wrap items-center justify-between gap-2">
                                            <span className="font-medium">{ni + 1}. {n.name} ({n.status})</span>
                                            <span className="text-[10px] text-muted-foreground">
                                              {n.plannedDueDate ? `预期 ${n.plannedDueDate}` : ''}
                                              {n.actualDeliveredDate ? ` · 实际 ${n.actualDeliveredDate}` : ''}
                                            </span>
                                          </div>
                                          {n.deliverables.length > 0 && (
                                            <div className="mt-1 flex flex-wrap gap-1.5">
                                              {n.deliverables.map((d, di) => (
                                                <span key={di} className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-[10px]">
                                                  {d.name} ({d.status})
                                                  {(d.attachments ?? []).map((att, ai) => (
                                                    <button
                                                      key={ai}
                                                      type="button"
                                                      onClick={() => setPreviewFile(att)}
                                                      className="ml-1 font-medium text-primary underline"
                                                    >
                                                      预览:{att.fileName.slice(0, 18)}
                                                    </button>
                                                  ))}
                                                </span>
                                              ))}
                                            </div>
                                          )}
                                        </div>
                                      ))}
                                    </div>
                                  )}

                                  {/* 交付报告与最新动态 */}
                                  {Array.isArray(previewData.reports) && previewData.reports.length > 0 && (
                                    <div>
                                      <span className="font-semibold">结题/表征报告：</span>
                                      {(previewData.reports as Array<{ title: string; version: string; status: string }>).map((r, ri) => (
                                        <span key={ri} className="mr-1.5 inline-block rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-700 dark:text-emerald-400">
                                          {r.title} {r.version} ({r.status})
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                  {Array.isArray(previewData.feeds) && previewData.feeds.length > 0 && (
                                    <div className="text-[10.5px] text-muted-foreground">
                                      最新动态：{(previewData.feeds as Array<{ message: string; actor: string; createdAt: string }>)[0].message}（{(previewData.feeds as Array<{ actor: string }>)[0].actor || '系统'} · {(previewData.feeds as Array<{ createdAt: string }>)[0].createdAt}）
                                    </div>
                                  )}
                                </div>
                              ) : (
                                <div className="text-muted-foreground">暂无更多预览信息</div>
                              )}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )
              ) : leads.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border py-10 text-center text-xs text-muted-foreground">
                  未找到匹配的 CRM 线索
                </div>
              ) : (
                <div className="space-y-2">
                  {(onlyEvalLeads
                    ? leads.filter(l => l.hasEvalForm || /evaluation|new_active|deep_solution|await_online/i.test(l.statusCode))
                    : leads
                  ).map(l => {
                    const docxAtts = (l.attachments || []).filter(a => a.fileExtension === 'docx')
                    return (
                      <div key={l.leadId} className="rounded-lg border border-border bg-card p-3">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-xs font-semibold">{l.organization || l.contactName || '未命名客户'}</span>
                              {l.contactName && <span className="text-[11px] text-muted-foreground">· {l.contactName}</span>}
                              <span className={cn(
                                'rounded px-1.5 py-0.5 text-[10px]',
                                l.isWon
                                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                                  : l.hasEvalForm
                                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                    : 'bg-muted',
                              )}>
                                {l.statusName}
                              </span>
                              {l.uniprots.map(u => (
                                <span key={u} className="rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[10px] text-primary">
                                  {u}
                                </span>
                              ))}
                            </div>
                            {l.services.length > 0 && (
                              <p className="mt-1 text-[11px] text-muted-foreground">意向服务：{l.services.join('、')}</p>
                            )}
                            {l.remark && (
                              <p className="mt-1 text-[11px] text-foreground/80">备注：{l.remark}</p>
                            )}
                            {l.feasibilityExcerpt && (
                              <p className="mt-1 line-clamp-2 text-[11px] text-muted-foreground">{l.feasibilityExcerpt}</p>
                            )}
                            {docxAtts.length > 0 && (
                              <div className="mt-2 flex flex-wrap gap-1.5">
                                {docxAtts.map(att => (
                                  <button
                                    key={att.filePath}
                                    type="button"
                                    disabled={Boolean(syncingId)}
                                    onClick={() => handleLeadEvalForm(l, att)}
                                    className="inline-flex h-6 items-center gap-1 rounded-md border border-primary/40 bg-primary/10 px-2 text-[10.5px] font-medium text-primary hover:bg-primary/20 disabled:opacity-50"
                                    title={`从 Genius 拉取《${att.fileName}》自动解析并开始靶点评估`}
                                  >
                                    {syncingId === `eval:${att.filePath}`
                                      ? <LoaderCircle className="size-3 animate-spin" />
                                      : <Sparkles className="size-3" />}
                                    拉取评估表并开始评估：{att.fileName.slice(0, 32)}{att.fileName.length > 32 ? '…' : ''}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                          <button
                            type="button"
                            disabled={Boolean(syncingId)}
                            onClick={() => handleImportLead(l)}
                            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-border px-2.5 text-[11px] font-medium hover:bg-accent disabled:opacity-50"
                          >
                            {syncingId === l.leadId && <LoaderCircle className="size-3 animate-spin" />}
                            仅导入项目
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <GeniusFilePreviewModal file={previewFile} onClose={() => setPreviewFile(null)} />
    </div>
  )
}
