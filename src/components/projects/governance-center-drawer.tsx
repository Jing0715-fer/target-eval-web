'use client'

import { useCallback, useEffect, useState } from 'react'
import { Database, KeyRound, Link2, ShieldCheck, X } from 'lucide-react'
import {
  PROJECT_ROLES,
  buildProjectAuthHeaders,
  getSessionAdminToken,
  readStoredProjectRole,
  setSessionAdminToken,
  type ProjectRole,
} from '@/lib/projects/role'
import type {
  ShareBatchRevokeMode,
  ShareGovernanceReport,
} from '@/lib/projects/share-governance'
import { cn } from '@/lib/utils'
import { GovernanceSharesTab } from './governance-shares-tab'
import { GovernanceBackupsTab, type BackupManifestItem } from './governance-backups-tab'
import { GovernanceSecurityTab } from './governance-security-tab'

type GovernanceTab = 'shares' | 'backups' | 'security'

interface BackupVerifyRes {
  name: string
  ok: boolean
  dbChecksumStatus: string
  sqliteHeaderValid: boolean
  issues: string[]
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

  const [shareReport, setShareReport] = useState<ShareGovernanceReport | null>(null)
  const [sharesLoading, setSharesLoading] = useState(false)
  const [sharesError, setSharesError] = useState<string | null>(null)
  const [sharesNotice, setSharesNotice] = useState<string | null>(null)
  const [revokingKey, setRevokingKey] = useState<string | null>(null)
  const [confirmBatchMode, setConfirmBatchMode] = useState<'cleanup_expired' | 'revoke_all_unprotected' | null>(null)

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
    setHasSessionToken(Boolean(getSessionAdminToken()))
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

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/35 backdrop-blur-[2px]">
      <div className="flex h-full w-full max-w-[580px] flex-col border-l border-black/[0.08] bg-white shadow-2xl dark:border-white/[0.1] dark:bg-[#11131a]">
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

        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          {tab === 'shares' && (
            <GovernanceSharesTab
              shareReport={shareReport}
              sharesLoading={sharesLoading}
              sharesError={sharesError}
              sharesNotice={sharesNotice}
              revokingKey={revokingKey}
              confirmBatchMode={confirmBatchMode}
              onSetConfirmBatchMode={setConfirmBatchMode}
              onLoadShares={() => void loadShares()}
              onRevokeShare={(mode, pid) => void handleRevokeShare(mode, pid)}
              onSelectProject={onSelectProject}
              onClose={onClose}
            />
          )}

          {tab === 'backups' && (
            <GovernanceBackupsTab
              backups={backups}
              backupsLoading={backupsLoading}
              backupsError={backupsError}
              backupsNotice={backupsNotice}
              includeRawLake={includeRawLake}
              creatingBackup={creatingBackup}
              verifyingName={verifyingName}
              downloadingName={downloadingName}
              onSetIncludeRawLake={setIncludeRawLake}
              onCreateBackup={() => void handleCreateBackup()}
              onLoadBackups={() => void loadBackups()}
              onVerifyBackup={name => void handleVerifyBackup(name)}
              onDownloadBackup={name => void handleDownloadBackup(name)}
            />
          )}

          {tab === 'security' && (
            <GovernanceSecurityTab
              role={role}
              adminPasscodeEnabled={adminPasscodeEnabled}
              tokenInput={tokenInput}
              hasSessionToken={hasSessionToken}
              securityMsg={securityMsg}
              onTokenInputChange={setTokenInput}
              onSaveSessionToken={handleSaveSessionToken}
              onClearSessionToken={handleClearSessionToken}
            />
          )}
        </div>
      </div>
    </div>
  )
}
