'use client'

import { useEffect, useState } from 'react'
import {
  Check,
  Clock,
  Copy,
  ExternalLink,
  Link2,
  LoaderCircle,
  Play,
  Share2,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react'
import { canManageShareLinks, type ProjectRole } from '@/lib/projects/role'

export function ProjectShareModal({
  open,
  projectId,
  projectCode,
  projectName,
  shareToken,
  hasSharePasscode,
  shareExpiresAt,
  role,
  actor,
  onClose,
  onUpdated,
}: {
  open: boolean
  projectId: string | null
  projectCode: string
  projectName: string
  shareToken: string | null | undefined
  hasSharePasscode?: boolean
  shareExpiresAt: string | null | undefined
  role: ProjectRole
  actor: string
  onClose: () => void
  onUpdated: (msg: string) => void
}) {
  const [passcode, setPasscode] = useState('')
  const [clearPasscode, setClearPasscode] = useState(false)
  const [expiresInDays, setExpiresInDays] = useState<number>(30)
  const [saving, setSaving] = useState(false)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [activeToken, setActiveToken] = useState<string | null>(shareToken ?? null)
  const [activeExpires, setActiveExpires] = useState<string | null>(shareExpiresAt ?? null)

  useEffect(() => {
    if (!open) return
    setActiveToken(shareToken ?? null)
    setActiveExpires(shareExpiresAt ?? null)
    setPasscode('')
    setClearPasscode(false)
    setError(null)
    setCopied(false)
  }, [open, shareToken, shareExpiresAt])

  if (!open || !projectId) return null

  const allowed = canManageShareLinks(role)
  const shareUrl = activeToken && typeof window !== 'undefined'
    ? `${window.location.origin}/share/project/${activeToken}`
    : activeToken
      ? `/share/project/${activeToken}`
      : ''

  async function handleEnable(regenerate = false) {
    if (!projectId || saving) return
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/share`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-project-role': role,
          'x-project-actor': encodeURIComponent(actor),
        },
        body: JSON.stringify({
          passcode: passcode.trim() || undefined,
          clearPasscode,
          expiresInDays: expiresInDays > 0 ? expiresInDays : null,
          regenerate,
        }),
      }).then(r => r.json())
      if (res?.ok) {
        setActiveToken(res.shareToken)
        setActiveExpires(res.shareExpiresAt)
        onUpdated('已更新客户只读分享链接')
      } else {
        setError(res?.error || '生成分享链接失败')
      }
    } catch {
      setError('网络请求异常')
    } finally {
      setSaving(false)
    }
  }

  async function handleRevoke() {
    if (!projectId || saving || !confirm('确认撤销该项目的客户分享链接？撤销后原链接将立即失效。')) return
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/share`, {
        method: 'DELETE',
        headers: {
          'x-project-role': role,
          'x-project-actor': encodeURIComponent(actor),
        },
      }).then(r => r.json())
      if (res?.ok) {
        setActiveToken(null)
        setActiveExpires(null)
        onUpdated('已撤销客户只读分享链接')
      } else {
        setError(res?.error || '撤销失败')
      }
    } finally {
      setSaving(false)
    }
  }

  async function handleCopy() {
    if (!shareUrl) return
    const text = passcode.trim()
      ? `项目进展只读门户（${projectCode} · ${projectName}）\n链接：${shareUrl}\n访问码：${passcode.trim()}`
      : shareUrl
    await navigator.clipboard.writeText(text).catch(() => undefined)
    setCopied(true)
    setTimeout(() => setCopied(false), 1800)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]">
      <div className="w-full max-w-lg rounded-xl border border-border bg-background p-5 shadow-2xl">
        <div className="mb-3.5 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Share2 className="size-4 text-primary" />
            <div>
              <h3 className="text-sm font-semibold">客户只读进展分享页</h3>
              <p className="text-[11px] text-muted-foreground">{projectCode} · {projectName}</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent">
            <X className="size-4" />
          </button>
        </div>

        <p className="mb-3 rounded-lg border border-border bg-muted/30 px-3 py-2 text-[11.5px] text-muted-foreground">
          客户打开链接后仅可查看脱敏后的项目阶段、构建体矩阵、里程碑参数与交付物验收状态；系统会自动隐藏内部踩坑复盘、操作日志与本地文件路径。
        </p>

        {!allowed && (
          <div className="mb-3 flex items-center gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
            <ShieldAlert className="size-4 shrink-0" />
            当前为「实验员」角色，仅项目经理或管理员可生成/撤销客户分享链接。
          </div>
        )}

        {error && (
          <div className="mb-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        <div className="space-y-3 text-xs">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block font-medium">
                {hasSharePasscode ? '访问码（已启用 · 留空保留原访问码）' : '访问码（选填，留空则免密访问）'}
              </label>
              <input
                value={passcode}
                onChange={e => { setPasscode(e.target.value); if (e.target.value) setClearPasscode(false) }}
                disabled={!allowed || clearPasscode}
                placeholder={hasSharePasscode ? '输入新访问码以替换，或留空保留原码' : '如：8820 或客户简称'}
                className="h-8 w-full rounded-md border border-border bg-background px-2.5 font-mono outline-none disabled:opacity-50"
              />
              {hasSharePasscode && allowed && (
                <label className="mt-1.5 inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={clearPasscode}
                    onChange={e => { setClearPasscode(e.target.checked); if (e.target.checked) setPasscode('') }}
                    className="size-3.5 accent-primary"
                  />
                  清除访问码（改为免密访问）
                </label>
              )}
            </div>
            <div>
              <label className="mb-1 block font-medium">链接有效期</label>
              <select
                value={expiresInDays}
                onChange={e => setExpiresInDays(Number(e.target.value))}
                disabled={!allowed}
                className="h-8 w-full rounded-md border border-border bg-background px-2 outline-none disabled:opacity-50"
              >
                <option value={7}>7 天</option>
                <option value={30}>30 天（推荐）</option>
                <option value={90}>90 天</option>
                <option value={0}>长期有效</option>
              </select>
            </div>
          </div>

          {activeToken && (
            <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/[0.06] p-3">
              <div className="mb-1.5 flex items-center justify-between text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                <span className="inline-flex items-center gap-1"><Link2 className="size-3" />分享链接已启用</span>
                {activeExpires && <span>有效期至 {activeExpires.slice(0, 10)}</span>}
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  readOnly
                  value={shareUrl}
                  className="h-7 flex-1 rounded border border-border bg-background px-2 font-mono text-[11px]"
                />
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  className="inline-flex h-7 items-center gap-1 rounded bg-primary px-2.5 text-[11px] font-medium text-primary-foreground hover:opacity-90"
                >
                  {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
                  {copied ? '已复制' : '复制'}
                </button>
                <a
                  href={`/share/project/${activeToken}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-7 items-center gap-1 rounded border border-border bg-background px-2 text-[11px] hover:bg-accent"
                >
                  预览
                  <ExternalLink className="size-3" />
                </a>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            {activeToken && allowed ? (
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleRevoke()}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-500/35 px-2.5 text-xs font-medium text-rose-600 hover:bg-rose-500/10"
              >
                <Trash2 className="size-3.5" />
                撤销链接
              </button>
            ) : <span />}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="h-8 rounded-lg border border-border px-3 text-xs text-muted-foreground hover:bg-accent"
              >
                关闭
              </button>
              {allowed && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleEnable(false)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3.5 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
                >
                  {saving && <LoaderCircle className="size-3.5 animate-spin" />}
                  {activeToken ? '保存分享设置' : '生成分享链接'}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

export function GeniusScheduleModal({
  open,
  role = 'admin',
  onClose,
  onSynced,
}: {
  open: boolean
  role?: ProjectRole
  onClose: () => void
  onSynced: (msg: string) => void
}) {
  const canEditSchedule = canManageShareLinks(role)
  const [enabled, setEnabled] = useState(false)
  const [intervalMinutes, setIntervalMinutes] = useState(60)
  const [autoDiscover, setAutoDiscover] = useState(true)
  const [personFiltersText, setPersonFiltersText] = useState('')
  const [staleDaysThreshold, setStaleDaysThreshold] = useState(7)
  const [lastRunAt, setLastRunAt] = useState<string | null>(null)
  const [lastSummary, setLastSummary] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setLoading(true)
    setError(null)
    fetch('/api/genius/schedule')
      .then(r => r.json())
      .then(data => {
        if (data?.ok && data.schedule) {
          setEnabled(Boolean(data.schedule.enabled))
          setIntervalMinutes(Number(data.schedule.intervalMinutes) || 60)
          setAutoDiscover(data.schedule.autoDiscover !== false)
          const filters: string[] = Array.isArray(data.schedule.personFilters) ? data.schedule.personFilters : []
          setPersonFiltersText(filters.length > 0 ? filters.join(', ') : (data.defaultPersonName || ''))
          setStaleDaysThreshold(Number(data.schedule.staleDaysThreshold) || 7)
          setLastRunAt(data.schedule.lastRunAt ?? null)
          setLastSummary(data.schedule.lastSummary ?? null)
        }
      })
      .catch(() => setError('读取定时配置失败'))
      .finally(() => setLoading(false))
  }, [open])

  if (!open) return null

  function parseFilters(): string[] {
    return personFiltersText
      .split(/[,，、;\n]+/)
      .map(s => s.trim())
      .filter(Boolean)
  }

  async function handleSave() {
    setSaving(true)
    setError(null)
    try {
      const personFilters = parseFilters()
      const res = await fetch('/api/genius/schedule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-project-role': role },
        body: JSON.stringify({ enabled, intervalMinutes, autoDiscover, personFilters, staleDaysThreshold }),
      }).then(r => r.json())
      if (res?.ok) {
        onSynced(
          enabled
            ? `已保存 Genius 自动同步策略（每 ${intervalMinutes} 分钟 · ${autoDiscover ? `按人员自动发现：${personFilters.join('、') || '当前登录人'}` : '仅增量刷新'} · 停滞阈值 ${staleDaysThreshold} 天）`
            : '已保存配置（后台定时同步已关闭）',
        )
        onClose()
      } else {
        setError(res?.error || '保存失败')
      }
    } finally {
      setSaving(false)
    }
  }

  async function handleRunNow() {
    setRunning(true)
    setError(null)
    try {
      const res = await fetch('/api/genius/schedule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'run_now' }),
      }).then(r => r.json())
      if (res?.ok && res.result) {
        setLastRunAt(res.schedule?.lastRunAt ?? new Date().toISOString())
        setLastSummary(res.result.summary)
        onSynced(`Genius 定时任务立即执行完成：${res.result.summary}`)
      } else {
        setError(res?.result?.summary || res?.error || '执行失败，请先确认已配置 Genius 凭据')
      }
    } finally {
      setRunning(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]">
      <div className="w-full max-w-md rounded-xl border border-border bg-background p-5 shadow-2xl">
        <div className="mb-3.5 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Clock className="size-4 text-primary" />
            <div>
              <h3 className="text-sm font-semibold">Genius LIMS 定时自动同步</h3>
              <p className="text-[11px] text-muted-foreground">后台轮询已绑定项目，自动深度解析新报告并标记未读变更</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent">
            <X className="size-4" />
          </button>
        </div>

        {error && (
          <div className="mb-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
            <LoaderCircle className="size-4 animate-spin" />
            加载配置中…
          </div>
        ) : (
          <div className="space-y-3.5 text-xs">
            <label className="flex cursor-pointer items-center justify-between rounded-lg border border-border bg-muted/30 px-3 py-2.5">
              <div>
                <div className="font-medium">启用后台自动增量同步</div>
                <div className="text-[11px] text-muted-foreground">检测到新实验动态/报告/阶段推进时自动显示红点徽标</div>
              </div>
              <input
                type="checkbox"
                checked={enabled}
                onChange={e => setEnabled(e.target.checked)}
                className="size-4 accent-primary"
              />
            </label>

            <label className="flex cursor-pointer items-center justify-between rounded-lg border border-border bg-muted/30 px-3 py-2.5">
              <div>
                <div className="font-medium">按人员自动发现并建项</div>
                <div className="text-[11px] text-muted-foreground">广义匹配研发项目创建人/科学家、服务单参与人/订单运营，自动拉入本地项目管理</div>
              </div>
              <input
                type="checkbox"
                checked={autoDiscover}
                onChange={e => setAutoDiscover(e.target.checked)}
                className="size-4 accent-primary"
              />
            </label>

            {autoDiscover && (
              <div>
                <label className="mb-1 block font-medium">人员过滤白名单（逗号/顿号分隔，留空默认当前登录人）</label>
                <input
                  value={personFiltersText}
                  onChange={e => setPersonFiltersText(e.target.value)}
                  placeholder="例如：李京, 王世甜, 何丹婵"
                  className="h-8 w-full rounded-md border border-border bg-background px-2.5 outline-none focus:border-primary"
                />
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="mb-1 block font-medium">轮询间隔</label>
                <select
                  value={intervalMinutes}
                  onChange={e => setIntervalMinutes(Number(e.target.value))}
                  className="h-8 w-full rounded-md border border-border bg-background px-2.5 outline-none"
                >
                  <option value={30}>每 30 分钟</option>
                  <option value={60}>每 1 小时（推荐）</option>
                  <option value={120}>每 2 小时</option>
                  <option value={360}>每 6 小时</option>
                  <option value={720}>每 12 小时</option>
                  <option value={1440}>每天一次</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block font-medium">停滞预警阈值</label>
                <select
                  value={staleDaysThreshold}
                  onChange={e => setStaleDaysThreshold(Number(e.target.value))}
                  className="h-8 w-full rounded-md border border-border bg-background px-2.5 outline-none"
                >
                  <option value={3}>超 3 天无进展</option>
                  <option value={7}>超 7 天无进展（推荐）</option>
                  <option value={14}>超 14 天无进展</option>
                  <option value={30}>超 30 天无进展</option>
                </select>
              </div>
            </div>

            {lastRunAt && (
              <div className="rounded-lg border border-border bg-muted/20 px-3 py-2 text-[11px] text-muted-foreground">
                <div>最近同步：{lastRunAt.slice(0, 16).replace('T', ' ')}</div>
                {lastSummary && <div className="mt-0.5 text-foreground">{lastSummary}</div>}
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pt-2">
              <button
                type="button"
                disabled={running}
                onClick={() => void handleRunNow()}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 text-xs font-medium text-emerald-700 hover:bg-emerald-500/20 disabled:opacity-50 dark:text-emerald-300"
              >
                {running ? <LoaderCircle className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}
                立即同步一次
              </button>
              <div className="flex items-center gap-2">
                <button type="button" onClick={onClose} className="h-8 rounded-lg border border-border px-3 text-xs text-muted-foreground hover:bg-accent">
                  取消
                </button>
                {canEditSchedule && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSave()}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3.5 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
                  >
                    {saving && <LoaderCircle className="size-3.5 animate-spin" />}
                    保存策略
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
