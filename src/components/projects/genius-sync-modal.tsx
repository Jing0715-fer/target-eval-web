'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  CheckCircle2,
  CloudDownload,
  KeyRound,
  LoaderCircle,
  RefreshCw,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react'
import { cn } from '@/lib/utils'

interface GeniusConfigState {
  configured: boolean
  baseUrl?: string
  maskedToken?: string
  hasCookie?: boolean
  savedAt?: string
}

interface GeniusServiceItem {
  serviceId: string
  orderId: string
  code: string
  name: string
  status: string
  customer: string
  owner: string
  sampleCount: number
  updatedAt: string
  suggestedStage: string
}

interface GeniusLeadItem {
  leadId: string
  organization: string
  contactName: string
  statusName: string
  isWon: boolean
  services: string[]
  owners: string[]
  uniprots: string[]
  feasibilityCount: number
  feasibilityExcerpt: string
  updatedAt: string
}

export function GeniusSyncModal({
  open,
  activeProjectId,
  activeProjectLabel,
  onClose,
  onSynced,
}: {
  open: boolean
  activeProjectId?: string | null
  activeProjectLabel?: string | null
  onClose: () => void
  onSynced: (project: unknown, msg: string) => void
}) {
  const [tab, setTab] = useState<'services' | 'leads' | 'config'>('services')
  const [cfg, setCfg] = useState<GeniusConfigState>({ configured: false })
  const [baseUrl, setBaseUrl] = useState('')
  const [token, setToken] = useState('')
  const [cookie, setCookie] = useState('')
  const [cfgSaving, setCfgSaving] = useState(false)

  const [q, setQ] = useState('')
  const [loadingList, setLoadingList] = useState(false)
  const [services, setServices] = useState<GeniusServiceItem[]>([])
  const [leads, setLeads] = useState<GeniusLeadItem[]>([])
  const [syncingId, setSyncingId] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const loadConfig = useCallback(async () => {
    const res = await fetch('/api/genius/config').then(r => r.json()).catch(() => null)
    if (res?.ok) {
      setCfg(res)
      if (res.baseUrl) setBaseUrl(res.baseUrl)
      if (!res.configured) setTab('config')
    }
  }, [])

  const loadList = useCallback(async (type: 'services' | 'leads', keyword = '') => {
    setLoadingList(true)
    setMsg(null)
    try {
      const qs = new URLSearchParams({ type })
      if (keyword.trim()) qs.set('q', keyword.trim())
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
      if (type === 'leads') setLeads(res.items ?? [])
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
    void loadConfig().then(() => {
      /* list loads when tab is active and configured */
    })
  }, [open, loadConfig])

  useEffect(() => {
    if (!open || !cfg.configured) return
    if (tab === 'services' && services.length === 0) {
      void loadList('services', q)
    } else if (tab === 'leads' && leads.length === 0) {
      void loadList('leads', q)
    }
  }, [open, cfg.configured, tab, services.length, leads.length, loadList, q])

  if (!open) return null

  async function handleSaveConfig(e: React.FormEvent) {
    e.preventDefault()
    if (!baseUrl.trim() || cfgSaving) return
    setCfgSaving(true)
    setMsg(null)
    try {
      const res = await fetch('/api/genius/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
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
        setMsg({
          ok: true,
          text: `连接成功：${res.profileName || 'Genius 用户'}${res.serviceCount != null ? `（可访问约 ${res.serviceCount} 个服务项目）` : ''}，凭据已安全保存至服务端`,
        })
        setTab('services')
        void loadList('services', '')
      } else {
        setMsg({ ok: false, text: res?.error || '连接测试失败' })
      }
    } finally {
      setCfgSaving(false)
    }
  }

  async function handleClearConfig() {
    if (!confirm('确认清除服务端保存的 Genius LIMS 凭据？')) return
    await fetch('/api/genius/config', { method: 'DELETE' })
    setCfg({ configured: false })
    setServices([])
    setLeads([])
    setMsg({ ok: true, text: '已清除服务端 Genius 凭据' })
  }

  async function handleImportService(svc: GeniusServiceItem, targetProjectId?: string) {
    if (syncingId) return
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
          ? `已从 Genius 同步「${svc.code}」到当前项目：+${s.milestonesAdded ?? 0} 条实验动态、+${s.deliverablesAdded ?? 0} 份报告`
          : `已从 Genius 导入新项目「${svc.code} · ${svc.name}」（含 ${s.milestonesAdded ?? 0} 条动态、${s.deliverablesAdded ?? 0} 份报告）`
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
    if (syncingId) return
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

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]">
      <div className="flex max-h-[86vh] w-full max-w-3xl flex-col rounded-xl border border-border bg-background shadow-2xl">
        {/* 顶栏 */}
        <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
          <div className="flex items-center gap-2">
            <CloudDownload className="size-4 text-primary" />
            <div>
              <h3 className="text-sm font-semibold">从 Genius LIMS 拉取项目与实验数据</h3>
              <p className="text-[11px] text-muted-foreground">
                只读拉取 Genius 服务工作流、样品准备、实验动态与交付报告，以及 CRM 客户线索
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
        <div className="flex items-center gap-1 border-b border-border bg-muted/20 px-5 py-2">
          {([
            ['services', 'Genius 服务 / 项目', CloudDownload],
            ['leads', 'CRM 客户线索与评估', Users],
            ['config', cfg.configured ? '连接配置（已就绪）' : '连接配置（未配置）', KeyRound],
          ] as const).map(([k, lbl, Icon]) => (
            <button
              key={k}
              type="button"
              onClick={() => setTab(k)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition',
                tab === k ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-accent',
              )}
            >
              <Icon className="size-3.5" />
              {lbl}
            </button>
          ))}
        </div>

        {/* 提示栏 */}
        {msg && (
          <div className={cn(
            'mx-5 mt-3 rounded-lg border px-3 py-2 text-xs',
            msg.ok
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300',
          )}>
            {msg.text}
          </div>
        )}

        {/* 内容区 */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {tab === 'config' ? (
            <form onSubmit={handleSaveConfig} className="space-y-3 text-xs">
              <div className="rounded-lg border border-border bg-muted/20 p-3 text-[11px] leading-relaxed text-muted-foreground">
                参考 <code className="font-mono">genius-lims-panorama</code> 只读连接方式：凭据仅加密/限权（0600）存储在本地服务端
                <code className="mx-1 font-mono">db/genius-credentials.json</code>，绝不上传第三方或回传明文到浏览器。
              </div>
              {cfg.configured && (
                <div className="flex items-center justify-between rounded-lg border border-emerald-500/30 bg-emerald-500/[0.06] px-3 py-2">
                  <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 className="size-4" />
                    <span>
                      已配置：{cfg.baseUrl}
                      {cfg.maskedToken ? ` · Token ${cfg.maskedToken}` : ''}
                      {cfg.hasCookie ? ' · 含 Cookie' : ''}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleClearConfig()}
                    className="inline-flex items-center gap-1 rounded border border-rose-500/30 px-2 py-0.5 text-[11px] text-rose-600 hover:bg-rose-500/10"
                  >
                    <Trash2 className="size-3" />
                    清除凭据
                  </button>
                </div>
              )}
              <div>
                <label className="mb-1 block font-medium">Genius LIMS 站点地址（Base URL）*</label>
                <input
                  value={baseUrl}
                  onChange={e => setBaseUrl(e.target.value)}
                  required
                  placeholder="例如：https://genius.example.com"
                  className="h-8 w-full rounded-md border border-border bg-background px-2.5 font-mono outline-none focus:ring-2 focus:ring-ring/30"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium">Bearer Token（留空则沿用已保存 Token）</label>
                <input
                  type="password"
                  value={token}
                  onChange={e => setToken(e.target.value)}
                  placeholder="粘贴浏览器 DevTools 中的 Authorization Bearer Token"
                  className="h-8 w-full rounded-md border border-border bg-background px-2.5 font-mono outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium">Cookie（选填，若站点使用会话 Cookie 鉴权）</label>
                <input
                  type="password"
                  value={cookie}
                  onChange={e => setCookie(e.target.value)}
                  placeholder="例如：session=..."
                  className="h-8 w-full rounded-md border border-border bg-background px-2.5 font-mono outline-none"
                />
              </div>
              <div className="flex justify-end pt-1">
                <button
                  type="submit"
                  disabled={cfgSaving}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
                >
                  {cfgSaving && <LoaderCircle className="size-3.5 animate-spin" />}
                  测试连接并保存凭据
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                  <input
                    value={q}
                    onChange={e => setQ(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') void loadList(tab, q)
                    }}
                    placeholder={tab === 'services' ? '按编号、项目名、客户或负责人搜索 Genius 服务…' : '按单位、联系人、靶点或 UniProt 搜索 CRM 线索…'}
                    className="h-8 w-full rounded-lg border border-border bg-background pr-3 pl-8 text-xs outline-none"
                  />
                </div>
                <button
                  type="button"
                  disabled={loadingList}
                  onClick={() => void loadList(tab, q)}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-border px-3 text-xs font-medium hover:bg-accent disabled:opacity-50"
                >
                  <RefreshCw className={cn('size-3.5', loadingList && 'animate-spin')} />
                  拉取/刷新
                </button>
              </div>

              {activeProjectId && tab === 'services' && (
                <div className="rounded-lg border border-primary/25 bg-primary/[0.05] px-3 py-1.5 text-[11px] text-primary">
                  当前已打开项目「{activeProjectLabel}」：可直接点击「同步到当前项目」将 Genius 实验动态与交付报告合并进来，也可「导入为新项目」。
                </div>
              )}

              {loadingList ? (
                <div className="flex items-center justify-center gap-2 py-14 text-xs text-muted-foreground">
                  <LoaderCircle className="size-4 animate-spin text-primary" />
                  正在从 Genius LIMS 拉取最新列表…
                </div>
              ) : tab === 'services' ? (
                services.length === 0 ? (
                  <div className="py-10 text-center text-xs text-muted-foreground">暂无匹配的 Genius 服务项目</div>
                ) : (
                  <div className="space-y-2">
                    {services.map(s => (
                      <div key={s.serviceId} className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card p-3 text-xs">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[10.5px] text-primary">{s.code}</span>
                            <span className="font-semibold">{s.name}</span>
                            <span className="rounded border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground">{s.status}</span>
                          </div>
                          <div className="mt-1 flex flex-wrap gap-2 text-[11px] text-muted-foreground">
                            {s.customer && <span>客户: {s.customer}</span>}
                            {s.owner && <span>负责: {s.owner}</span>}
                            {s.sampleCount > 0 && <span>样品: {s.sampleCount}</span>}
                            {s.updatedAt && <span className="font-mono">{s.updatedAt.slice(0, 10)}</span>}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {activeProjectId && (
                            <button
                              type="button"
                              disabled={Boolean(syncingId)}
                              onClick={() => void handleImportService(s, activeProjectId)}
                              className="inline-flex h-7 items-center gap-1 rounded-md border border-primary/40 bg-primary/5 px-2.5 text-[11px] font-medium text-primary hover:bg-primary/15 disabled:opacity-50"
                            >
                              {syncingId === s.serviceId && <LoaderCircle className="size-3 animate-spin" />}
                              同步到当前项目
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={Boolean(syncingId)}
                            onClick={() => void handleImportService(s)}
                            className="inline-flex h-7 items-center gap-1 rounded-md bg-primary px-2.5 text-[11px] font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
                          >
                            {syncingId === s.serviceId && <LoaderCircle className="size-3 animate-spin" />}
                            导入为新项目
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )
              ) : leads.length === 0 ? (
                <div className="py-10 text-center text-xs text-muted-foreground">暂无匹配的 Genius CRM 线索</div>
              ) : (
                <div className="space-y-2">
                  {leads.map(l => (
                    <div key={l.leadId} className="flex flex-wrap items-start gap-2 rounded-lg border border-border bg-card p-3 text-xs">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold">{l.organization || '未填单位'}</span>
                          {l.contactName && <span className="text-muted-foreground">· {l.contactName}</span>}
                          <span className={cn(
                            'rounded border px-1.5 py-0.5 text-[10px]',
                            l.isWon ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'border-border text-muted-foreground',
                          )}>
                            {l.statusName}
                          </span>
                          {l.feasibilityCount > 0 && (
                            <span className="rounded bg-indigo-500/10 px-1.5 py-0.5 text-[10px] text-indigo-700 dark:text-indigo-300">
                              含 {l.feasibilityCount} 份评估记录
                            </span>
                          )}
                        </div>
                        {l.services.length > 0 && (
                          <div className="mt-1 text-[11px] text-muted-foreground">
                            意向服务：{l.services.join(' / ')}
                          </div>
                        )}
                        {l.uniprots.length > 0 && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {l.uniprots.map(u => (
                              <span key={u} className="rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[10px] text-primary">{u}</span>
                            ))}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        disabled={Boolean(syncingId)}
                        onClick={() => void handleImportLead(l)}
                        className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-primary px-2.5 text-[11px] font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
                      >
                        {syncingId === l.leadId && <LoaderCircle className="size-3 animate-spin" />}
                        转为项目
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
