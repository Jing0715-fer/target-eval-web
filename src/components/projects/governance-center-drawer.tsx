'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Database,
  Download,
  KeyRound,
  Link2,
  LoaderCircle,
  Lock,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react'
import {
  PROJECT_ROLES,
  buildProjectAuthHeaders,
  canManageBackups,
  canManageCenterSettings,
  canManageShareLinks,
  canRevokeOutcomes,
  canViewAuditLogs,
  getSessionAdminToken,
  readStoredProjectRole,
  setSessionAdminToken,
  type ProjectRole,
} from '@/lib/projects/role'
import {
  SHARE_RISK_FLAG_LABELS,
  SHARE_STATUS_LABELS,
  type ShareBatchRevokeMode,
  type ShareGovernanceReport,
} from '@/lib/projects/share-governance'
import { cn } from '@/lib/utils'

type GovernanceTab = 'shares' | 'backups' | 'security'

interface BackupManifestItem {
  name: string
  createdAt: string
  dbFile: string
  dbBytes: number
  dbSha256?: string
  rawArchiveFile: string | null
  rawArchiveBytes: number
  lastVerifiedAt?: string
  lastVerifyOk?: boolean
}

interface BackupVerifyRes {
  name: string
  ok: boolean
  dbChecksumStatus: string
  sqliteHeaderValid: boolean
  issues: string[]
}

function formatTime(iso: string | undefined): string {
  if (!iso) return '—'
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts)) return iso
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB'
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

export function GovernanceCenterDrawer({
  open,
  onClose,
  onSelectProject,
}: {
  open: boolean
  onClose: () => void
  onSelectProject?: (id: string) => void
}) {
  const [tab, setTab] = useState<GovernanceTab>('shares')
  const [role, setRole] = useState<ProjectRole>('admin')
  const [adminPasscodeEnabled, setAdminPasscodeEnabled] = useState(false)
  const [tokenInput, setTokenInput] = useState('')
  const [hasSessionToken, setHasSessionToken] = useState(false)
  const [securityMsg, setSecurityMsg] = useState<string | null>(null)

  // Shares state
  const [shareReport, setShareReport] = useState<ShareGovernanceReport | null>(null)
  const [sharesLoading, setSharesLoading] = useState(false)
  const [sharesError, setSharesError] = useState<string | null>(null)
  const [sharesNotice, setSharesNotice] = useState<string | null>(null)
  const [revokingKey, setRevokingKey] = useState<string | null>(null)
  const [confirmBatchMode, setConfirmBatchMode] = useState<'cleanup_expired' | 'revoke_all_unprotected' | null>(null)

  // Backups state
  const [backups, setBackups] = useState<BackupManifestItem[]>([])
  const [backupsLoading, setBackupsLoading] = useState(false)
  const [backupsError, setBackupsError] = useState<string | null>(null)
  const [backupsNotice, setBackupsNotice] = useState<string | null>(null)
  const [includeRawLake, setIncludeRawLake] = useState(true)
  const [creatingBackup, setCreatingBackup] = useState(false)
  const [verifyingName, setVerifyingName] = useState<string | null>(null)
  const [downloadingName, setDownloadingName] = useState<string | null>(null)

  const syncRoleState = useCallback(() => {
    setRole(readStoredProjectRole())
    const existing = getSessionAdminToken()
    setHasSessionToken(Boolean(existing))
  }, [])

  const loadShares = useCallback(async () => {
    setSharesLoading(true)
    setSharesError(null)
    try {
      const res = await fetch('/api/projects/shares', {
        cache: 'no-store',
        headers: buildProjectAuthHeaders(),
      })
      const json = (await res.json()) as ShareGovernanceReport & {
        ok?: boolean
        error?: string
        adminPasscodeEnabled?: boolean
      }
      if (!res.ok || !json.ok) {
        throw new Error(json.error || `HTTP ${res.status}`)
      }
      setShareReport({
        generatedAt: json.generatedAt,
        expiringWindowDays: json.expiringWindowDays,
        summary: json.summary,
        items: json.items,
      })
      if (typeof json.adminPasscodeEnabled === 'boolean') {
        setAdminPasscodeEnabled(json.adminPasscodeEnabled)
      }
    } catch (e) {
      setSharesError(e instanceof Error ? e.message : '加载外链治理清单失败')
    } finally {
      setSharesLoading(false)
    }
  }, [])

  const loadBackups = useCallback(async () => {
    setBackupsLoading(true)
    setBackupsError(null)
    try {
      const res = await fetch('/api/kb/backup', {
        cache: 'no-store',
        headers: buildProjectAuthHeaders(),
      })
      const json = (await res.json()) as {
        ok?: boolean
        items?: BackupManifestItem[]
        adminPasscodeEnabled?: boolean
        error?: string
      }
      if (!res.ok || !json.ok) {
        throw new Error(json.error || `HTTP ${res.status}`)
      }
      setBackups(json.items ?? [])
      if (typeof json.adminPasscodeEnabled === 'boolean') {
        setAdminPasscodeEnabled(json.adminPasscodeEnabled)
      }
    } catch (e) {
      setBackupsError(e instanceof Error ? e.message : '加载热备份快照列表失败')
    } finally {
      setBackupsLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!open) return
    syncRoleState()
    void loadShares()
    void loadBackups()
  }, [open, syncRoleState, loadShares, loadBackups])

  async function handleRevokeShare(mode: ShareBatchRevokeMode, projectId?: string) {
    const key = mode === 'revoke_one' ? (projectId ?? 'one') : mode
    setRevokingKey(key)
    setSharesError(null)
    setSharesNotice(null)
    try {
      const res = await fetch('/api/projects/shares', {
        method: 'POST',
        headers: buildProjectAuthHeaders({ json: true }),
        body: JSON.stringify({ mode, projectId }),
      })
      const json = (await res.json()) as {
        ok?: boolean
        error?: string
        revokedCount?: number
        report?: ShareGovernanceReport
      }
      if (!res.ok || !json.ok) {
        setSharesError(json.error || '外链吊销失败')
        return
      }
      if (json.report) setShareReport(json.report)
      setConfirmBatchMode(null)
      setSharesNotice(`已成功吊销 ${json.revokedCount ?? 0} 条客户分享外链并记入审计日志`)
    } catch {
      setSharesError('网络异常，外链吊销失败')
    } finally {
      setRevokingKey(null)
    }
  }

  async function handleCreateBackup() {
    setCreatingBackup(true)
    setBackupsError(null)
    setBackupsNotice(null)
    try {
      const res = await fetch('/api/kb/backup', {
        method: 'POST',
        headers: buildProjectAuthHeaders({ json: true }),
        body: JSON.stringify({ includeRawLake }),
      })
      const json = (await res.json()) as {
        ok?: boolean
        error?: string
        backup?: BackupManifestItem
      }
      if (!res.ok || !json.ok) {
        setBackupsError(json.error || '创建热备份失败')
        return
      }
      setBackupsNotice(`已创建热备份 ${json.backup?.name ?? ''} 并生成 SHA-256 指纹`)
      await loadBackups()
    } catch {
      setBackupsError('网络异常，创建热备份失败')
    } finally {
      setCreatingBackup(false)
    }
  }

  async function handleVerifyBackup(name: string) {
    setVerifyingName(name)
    setBackupsError(null)
    setBackupsNotice(null)
    try {
      const res = await fetch('/api/kb/backup/verify', {
        method: 'POST',
        headers: buildProjectAuthHeaders({ json: true }),
        body: JSON.stringify({ name }),
      })
      const json = (await res.json()) as {
        ok?: boolean
        error?: string
        result?: BackupVerifyRes
      }
      if (!res.ok || !json.ok || !json.result) {
        setBackupsError(json.error || '校验热备份失败')
        return
      }
      if (json.result.ok) {
        setBackupsNotice(`${name} 完整性校验通过（SQLite 头合法 · SHA-256 ${json.result.dbChecksumStatus}）`)
      } else {
        setBackupsError(`${name} 校验异常：${json.result.issues.join('；')}`)
      }
      await loadBackups()
    } catch {
      setBackupsError('网络异常，校验热备份失败')
    } finally {
      setVerifyingName(null)
    }
  }

  async function handleDownloadBackup(name: string) {
    setDownloadingName(name)
    setBackupsError(null)
    try {
      const res = await fetch(`/api/kb/backup?download=${encodeURIComponent(name)}&file=db`, {
        headers: buildProjectAuthHeaders(),
      })
      if (!res.ok) {
        const json = (await res.json().catch(() => ({}))) as { error?: string }
        setBackupsError(json.error || `下载失败（HTTP ${res.status}）`)
        return
      }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${name}_targeteval.db`
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
      setBackupsNotice(`已开始下载 ${name}_targeteval.db（已记录审计日志）`)
    } catch {
      setBackupsError('下载热备份快照失败')
    } finally {
      setDownloadingName(null)
    }
  }

  function handleSaveSessionToken() {
    const cleaned = tokenInput.trim()
    if (!cleaned) return
    setSessionAdminToken(cleaned)
    setTokenInput('')
    setHasSessionToken(true)
    setSecurityMsg('已将管理员口令写入当前标签页会话（关闭标签页自动销毁）')
  }

  function handleClearSessionToken() {
    setSessionAdminToken(null)
    setHasSessionToken(false)
    setSecurityMsg('已清除当前会话的管理员口令')
  }

  if (!open) return null

  const roleMeta = PROJECT_ROLES.find(r => r.key === role)
  const capabilityRows = [
    { label: '修改中心机时单价与停滞阈值', allowed: canManageCenterSettings(role) },
    { label: '创建 / 校验 / 下载 SQLite 热备份', allowed: canManageBackups(role) },
    { label: '管理与吊销客户只读分享外链', allowed: canManageShareLinks(role) },
    { label: '撤销实测回流并重算经验权重', allowed: canRevokeOutcomes(role) },
    { label: '查看中心不可篡改审计日志', allowed: canViewAuditLogs(role) },
  ]

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/35 backdrop-blur-[2px]">
      <div className="flex h-full w-full max-w-[580px] flex-col border-l border-black/[0.08] bg-white shadow-2xl dark:border-white/[0.1] dark:bg-[#11131a]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-black/[0.07] px-4 py-3 dark:border-white/[0.08]">
          <div className="flex items-center gap-2.5">
            <span className="flex size-7 items-center justify-center rounded-lg bg-emerald-500/12 text-emerald-600 dark:bg-emerald-500/20 dark:text-emerald-300">
              <ShieldCheck className="size-4" />
            </span>
            <div>
              <h3 className="text-[13.5px] font-semibold text-[#111318] dark:text-[#f3f4f6]">
                中心安全与治理
              </h3>
              <p className="text-[11px] text-[#7b8394] dark:text-[#868e9c]">
                外部分享外链治理 · SQLite 热备份 SHA-256 校验 · 角色与口令门禁
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex size-7 items-center justify-center rounded-md text-[#646b7a] hover:bg-black/[0.05] dark:text-[#98a0b0] dark:hover:bg-white/[0.07]"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* Sub-tabs */}
        <div className="flex items-center justify-between border-b border-black/[0.06] bg-[#fafbfc] px-4 py-2 dark:border-white/[0.07] dark:bg-white/[0.02]">
          <div className="inline-flex items-center gap-1 rounded-lg bg-black/[0.045] p-0.5 dark:bg-white/[0.06]">
            {(
              [
                { key: 'shares', label: '外链治理', icon: Link2, badge: shareReport?.summary.highRiskCount },
                { key: 'backups', label: '热备份与校验', icon: Database, badge: backups.length || undefined },
                { key: 'security', label: '权限与口令', icon: KeyRound },
              ] as Array<{ key: GovernanceTab; label: string; icon: typeof Link2; badge?: number }>
            ).map(t => {
              const Icon = t.icon
              const active = tab === t.key
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setTab(t.key)}
                  className={cn(
                    'inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[11.5px] font-medium transition',
                    active
                      ? 'bg-white text-[#111318] shadow-xs dark:bg-[#1e2230] dark:text-[#f8f9fb]'
                      : 'text-[#646b7a] hover:text-[#111318] dark:text-[#98a0b0] dark:hover:text-[#e5e7eb]',
                  )}
                >
                  <Icon className="size-3.5" />
                  {t.label}
                  {t.badge ? (
                    <span className="rounded-full bg-black/[0.06] px-1.5 py-0.2 font-mono text-[10px] dark:bg-white/[0.1]">
                      {t.badge}
                    </span>
                  ) : null}
                </button>
              )
            })}
          </div>
          <span className="rounded-md bg-black/[0.04] px-2 py-0.5 text-[11px] font-medium text-[#52525b] dark:bg-white/[0.06] dark:text-slate-300">
            当前：{roleMeta?.label ?? role}
          </span>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          {tab === 'shares' && (
            <>
              <div className="grid grid-cols-4 gap-2">
                {[
                  { label: '外链总数', value: shareReport?.summary.totalShares ?? 0, tone: 'text-[#111318] dark:text-white' },
                  { label: '高风险外链', value: shareReport?.summary.highRiskCount ?? 0, tone: 'text-rose-600 dark:text-rose-400' },
                  { label: '7天内到期', value: shareReport?.summary.expiringSoonCount ?? 0, tone: 'text-amber-600 dark:text-amber-400' },
                  { label: '已过期残留', value: shareReport?.summary.expiredCount ?? 0, tone: 'text-slate-600 dark:text-slate-300' },
                ].map(kpi => (
                  <div
                    key={kpi.label}
                    className="rounded-lg border border-black/[0.06] bg-[#fafbfc] p-2.5 dark:border-white/[0.08] dark:bg-white/[0.03]"
                  >
                    <div className="text-[10.5px] text-[#7b8394] dark:text-[#868e9c]">{kpi.label}</div>
                    <div className={cn('mt-0.5 font-mono text-[17px] font-semibold tabular-nums', kpi.tone)}>
                      {kpi.value}
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={revokingKey !== null || (shareReport?.summary.expiredCount ?? 0) === 0}
                    onClick={() => setConfirmBatchMode('cleanup_expired')}
                    className="inline-flex h-7 items-center gap-1 rounded-md border border-black/[0.09] bg-white px-2.5 text-[11px] font-medium text-[#374151] hover:bg-[#f4f5f8] disabled:opacity-45 dark:border-white/[0.1] dark:bg-white/[0.04] dark:text-[#d1d5db]"
                  >
                    <Trash2 className="size-3" />
                    清理已过期 ({shareReport?.summary.expiredCount ?? 0})
                  </button>
                  <button
                    type="button"
                    disabled={revokingKey !== null || (shareReport?.summary.unprotectedCount ?? 0) === 0}
                    onClick={() => setConfirmBatchMode('revoke_all_unprotected')}
                    className="inline-flex h-7 items-center gap-1 rounded-md border border-rose-500/30 bg-rose-500/[0.07] px-2.5 text-[11px] font-medium text-rose-700 hover:bg-rose-500/[0.14] disabled:opacity-45 dark:text-rose-300"
                  >
                    <AlertTriangle className="size-3" />
                    吊销无访问码 ({shareReport?.summary.unprotectedCount ?? 0})
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => void loadShares()}
                  className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] text-[#646b7a] hover:bg-black/[0.04] dark:text-[#98a0b0]"
                >
                  <RefreshCw className={cn('size-3', sharesLoading && 'animate-spin')} />
                  刷新
                </button>
              </div>

              {confirmBatchMode && (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/[0.08] px-3 py-2 text-[11.5px] text-amber-800 dark:text-amber-200">
                  <span>
                    {confirmBatchMode === 'cleanup_expired'
                      ? '确认批量清理全部已过期客户分享外链？'
                      : '确认批量吊销全部未设访问码的活跃客户外链？'}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleRevokeShare(confirmBatchMode)}
                      className="rounded-md bg-rose-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-rose-700"
                    >
                      确认执行
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmBatchMode(null)}
                      className="rounded-md px-2 py-1 text-[11px] text-[#52525b] hover:bg-black/[0.06] dark:text-slate-300"
                    >
                      取消
                    </button>
                  </div>
                </div>
              )}

              {sharesError && (
                <div className="rounded-lg border border-rose-500/25 bg-rose-500/[0.07] px-3 py-2 text-[11.5px] text-rose-700 dark:text-rose-300">
                  {sharesError}
                </div>
              )}
              {sharesNotice && (
                <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/[0.07] px-3 py-2 text-[11.5px] text-emerald-700 dark:text-emerald-300">
                  {sharesNotice}
                </div>
              )}

              {sharesLoading && !shareReport ? (
                <div className="flex items-center justify-center py-10 text-[12px] text-[#7b8394]">
                  <LoaderCircle className="mr-1.5 size-4 animate-spin" />
                  正在盘点全中心客户分享外链...
                </div>
              ) : (shareReport?.items.length ?? 0) === 0 ? (
                <div className="rounded-lg border border-dashed border-black/[0.09] px-4 py-8 text-center text-[12px] text-[#7b8394] dark:border-white/[0.1]">
                  当前中心没有开启对外客户分享链接的项目。
                </div>
              ) : (
                <div className="space-y-2">
                  {shareReport?.items.map(item => (
                    <div
                      key={item.projectId}
                      className="rounded-lg border border-black/[0.07] bg-white p-3 dark:border-white/[0.08] dark:bg-white/[0.02]"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-[11px] font-semibold text-[#3b5bdb] dark:text-[#91a7ff]">
                              {item.projectCode}
                            </span>
                            <span className="truncate text-[12.5px] font-medium text-[#111318] dark:text-[#f3f4f6]">
                              {item.projectName}
                            </span>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10.5px]">
                            <span
                              className={cn(
                                'rounded px-1.5 py-0.5 font-medium',
                                item.status === 'expired'
                                  ? 'bg-rose-500/12 text-rose-700 dark:text-rose-300'
                                  : item.status === 'expiring_soon'
                                    ? 'bg-amber-500/12 text-amber-700 dark:text-amber-300'
                                    : 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
                              )}
                            >
                              {SHARE_STATUS_LABELS[item.status]}
                            </span>
                            {item.hasPasscode && (
                              <span className="inline-flex items-center gap-0.5 rounded bg-sky-500/10 px-1.5 py-0.5 text-sky-700 dark:text-sky-300">
                                <Lock className="size-2.5" />
                                已设访问码
                              </span>
                            )}
                            {item.riskFlags.map(flag => (
                              <span
                                key={flag}
                                className="rounded bg-rose-500/10 px-1.5 py-0.5 font-medium text-rose-700 dark:text-rose-300"
                              >
                                {SHARE_RISK_FLAG_LABELS[flag]}
                              </span>
                            ))}
                            <span className="text-[#7b8394]">
                              {item.shareExpiresAt ? `到期 ${formatTime(item.shareExpiresAt)}` : '无到期限制'}
                            </span>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          {onSelectProject && (
                            <button
                              type="button"
                              onClick={() => {
                                onSelectProject(item.projectId)
                                onClose()
                              }}
                              title="跳转到项目详情"
                              className="inline-flex size-7 items-center justify-center rounded-md text-[#646b7a] hover:bg-black/[0.05] dark:text-[#98a0b0]"
                            >
                              <ArrowUpRight className="size-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={revokingKey !== null}
                            onClick={() => void handleRevokeShare('revoke_one', item.projectId)}
                            className="inline-flex h-7 items-center gap-1 rounded-md border border-rose-500/25 px-2 text-[11px] font-medium text-rose-600 hover:bg-rose-500/10 disabled:opacity-50 dark:text-rose-300"
                          >
                            {revokingKey === item.projectId ? (
                              <LoaderCircle className="size-3 animate-spin" />
                            ) : (
                              <Trash2 className="size-3" />
                            )}
                            吊销
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {tab === 'backups' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-black/[0.07] bg-[#fafbfc] p-3 dark:border-white/[0.08] dark:bg-white/[0.03]">
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11.5px] text-[#374151] dark:text-[#d1d5db]">
                  <input
                    type="checkbox"
                    checked={includeRawLake}
                    onChange={e => setIncludeRawLake(e.target.checked)}
                    className="size-3.5 rounded accent-[#3b5bdb]"
                  />
                  同时打包 Raw Lake 原始文件归档
                </label>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={creatingBackup}
                    onClick={() => void handleCreateBackup()}
                    className="inline-flex h-7.5 items-center gap-1.5 rounded-md bg-[#18181b] px-3 text-[11.5px] font-medium text-white hover:bg-[#27272a] disabled:opacity-50 dark:bg-[#4c6ef5] dark:hover:bg-[#3b5bdb]"
                  >
                    {creatingBackup ? (
                      <LoaderCircle className="size-3.5 animate-spin" />
                    ) : (
                      <Database className="size-3.5" />
                    )}
                    立即创建热备份
                  </button>
                  <button
                    type="button"
                    onClick={() => void loadBackups()}
                    className="inline-flex h-7.5 items-center rounded-md border border-black/[0.08] px-2 text-[11px] text-[#646b7a] hover:bg-black/[0.04] dark:border-white/[0.1]"
                  >
                    <RefreshCw className={cn('size-3.5', backupsLoading && 'animate-spin')} />
                  </button>
                </div>
              </div>

              {backupsError && (
                <div className="rounded-lg border border-rose-500/25 bg-rose-500/[0.07] px-3 py-2 text-[11.5px] text-rose-700 dark:text-rose-300">
                  {backupsError}
                </div>
              )}
              {backupsNotice && (
                <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/[0.07] px-3 py-2 text-[11.5px] text-emerald-700 dark:text-emerald-300">
                  {backupsNotice}
                </div>
              )}

              {backupsLoading && backups.length === 0 ? (
                <div className="flex items-center justify-center py-10 text-[12px] text-[#7b8394]">
                  <LoaderCircle className="mr-1.5 size-4 animate-spin" />
                  正在读取本地热备份快照...
                </div>
              ) : backups.length === 0 ? (
                <div className="rounded-lg border border-dashed border-black/[0.09] px-4 py-8 text-center text-[12px] text-[#7b8394] dark:border-white/[0.1]">
                  尚无本地 SQLite 热备份快照，点击上方按钮可一键生成事务一致快照。
                </div>
              ) : (
                <div className="space-y-2">
                  {backups.map(bk => (
                    <div
                      key={bk.name}
                      className="rounded-lg border border-black/[0.07] bg-white p-3 dark:border-white/[0.08] dark:bg-white/[0.02]"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-[12px] font-semibold text-[#111318] dark:text-[#f3f4f6]">
                              {bk.name}
                            </span>
                            {bk.lastVerifyOk === true && (
                              <span className="inline-flex items-center gap-0.5 rounded bg-emerald-500/12 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                                <CheckCircle2 className="size-2.5" />
                                校验通过
                              </span>
                            )}
                            {bk.lastVerifyOk === false && (
                              <span className="inline-flex items-center gap-0.5 rounded bg-rose-500/12 px-1.5 py-0.5 text-[10px] font-medium text-rose-700 dark:text-rose-300">
                                <AlertTriangle className="size-2.5" />
                                校验异常
                              </span>
                            )}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-[10.5px] text-[#7b8394]">
                            <span>{formatTime(bk.createdAt)}</span>
                            <span>DB {formatSize(bk.dbBytes)}</span>
                            {bk.rawArchiveFile && <span>Raw {formatSize(bk.rawArchiveBytes)}</span>}
                            {bk.dbSha256 && (
                              <span className="font-mono text-[10px] text-[#52525b] dark:text-slate-400">
                                sha256:{bk.dbSha256.slice(0, 12)}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            disabled={verifyingName !== null}
                            onClick={() => void handleVerifyBackup(bk.name)}
                            className="inline-flex h-7 items-center gap-1 rounded-md border border-black/[0.09] px-2 text-[11px] font-medium text-[#374151] hover:bg-[#f4f5f8] disabled:opacity-50 dark:border-white/[0.1] dark:text-[#d1d5db]"
                          >
                            {verifyingName === bk.name ? (
                              <LoaderCircle className="size-3 animate-spin" />
                            ) : (
                              <ShieldCheck className="size-3" />
                            )}
                            校验
                          </button>
                          <button
                            type="button"
                            disabled={downloadingName !== null}
                            onClick={() => void handleDownloadBackup(bk.name)}
                            className="inline-flex h-7 items-center gap-1 rounded-md border border-[#3b5bdb]/30 bg-[#3b5bdb]/[0.07] px-2 text-[11px] font-medium text-[#3b5bdb] hover:bg-[#3b5bdb]/[0.14] disabled:opacity-50 dark:text-[#91a7ff]"
                          >
                            {downloadingName === bk.name ? (
                              <LoaderCircle className="size-3 animate-spin" />
                            ) : (
                              <Download className="size-3" />
                            )}
                            下载 DB
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {tab === 'security' && (
            <div className="space-y-3">
              <div className="rounded-lg border border-black/[0.07] bg-[#fafbfc] p-3 dark:border-white/[0.08] dark:bg-white/[0.03]">
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-semibold text-[#111318] dark:text-[#f3f4f6]">
                    当前操作角色：{roleMeta?.label ?? role}
                  </span>
                  <span
                    className={cn(
                      'rounded px-2 py-0.5 text-[10.5px] font-medium',
                      adminPasscodeEnabled
                        ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                        : 'bg-amber-500/12 text-amber-700 dark:text-amber-300',
                    )}
                  >
                    {adminPasscodeEnabled ? '已启用管理员口令防伪造' : '未配置 CENTER_ADMIN_PASSCODE'}
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-[#7b8394]">
                  {roleMeta?.desc ?? '可在项目工作区顶栏切换操作角色。'}
                </p>

                <div className="mt-3 space-y-1.5 border-t border-black/[0.06] pt-2.5 dark:border-white/[0.07]">
                  {capabilityRows.map(cap => (
                    <div key={cap.label} className="flex items-center justify-between text-[11.5px]">
                      <span className="text-[#374151] dark:text-[#d1d5db]">{cap.label}</span>
                      <span
                        className={cn(
                          'font-medium',
                          cap.allowed
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-[#9ca3af] dark:text-[#6b7280]',
                        )}
                      >
                        {cap.allowed ? '允许' : '禁止'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-lg border border-black/[0.07] bg-white p-3 dark:border-white/[0.08] dark:bg-white/[0.02]">
                <div className="flex items-center justify-between">
                  <h4 className="text-[12px] font-semibold text-[#111318] dark:text-[#f3f4f6]">
                    会话级管理员口令解锁
                  </h4>
                  {hasSessionToken && (
                    <span className="rounded bg-emerald-500/12 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                      当前会话已解锁
                    </span>
                  )}
                </div>
                <p className="mt-1 text-[11px] text-[#7b8394]">
                  当服务端 `.env` 配置了 `CENTER_ADMIN_PASSCODE` 时，执行修改机时单价、批量吊销外链、创建或下载热备份前需在此输入口令。口令仅存于当前标签页 `sessionStorage`，关闭即销毁。
                </p>
                <div className="mt-2.5 flex items-center gap-2">
                  <input
                    type="password"
                    value={tokenInput}
                    onChange={e => setTokenInput(e.target.value)}
                    placeholder="输入中心管理员口令..."
                    className="h-8 flex-1 rounded-md border border-black/[0.1] bg-transparent px-2.5 text-[12px] outline-none focus:border-[#3b5bdb] dark:border-white/[0.12]"
                  />
                  <button
                    type="button"
                    disabled={!tokenInput.trim()}
                    onClick={handleSaveSessionToken}
                    className="inline-flex h-8 items-center rounded-md bg-[#18181b] px-3 text-[11.5px] font-medium text-white hover:bg-[#27272a] disabled:opacity-45 dark:bg-[#4c6ef5]"
                  >
                    解锁会话
                  </button>
                  {hasSessionToken && (
                    <button
                      type="button"
                      onClick={handleClearSessionToken}
                      className="inline-flex h-8 items-center rounded-md border border-black/[0.1] px-2.5 text-[11.5px] text-[#646b7a] hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#98a0b0]"
                    >
                      清除
                    </button>
                  )}
                </div>
                {securityMsg && (
                  <p className="mt-2 text-[11px] text-emerald-600 dark:text-emerald-400">{securityMsg}</p>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
