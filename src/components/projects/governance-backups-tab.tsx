'use client'

import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react'
import { cn } from '@/lib/utils'

export interface BackupManifestItem {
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

export function GovernanceBackupsTab({
  backups,
  backupsLoading,
  backupsError,
  backupsNotice,
  includeRawLake,
  creatingBackup,
  verifyingName,
  downloadingName,
  onSetIncludeRawLake,
  onCreateBackup,
  onLoadBackups,
  onVerifyBackup,
  onDownloadBackup,
}: {
  backups: BackupManifestItem[]
  backupsLoading: boolean
  backupsError: string | null
  backupsNotice: string | null
  includeRawLake: boolean
  creatingBackup: boolean
  verifyingName: string | null
  downloadingName: string | null
  onSetIncludeRawLake: (v: boolean) => void
  onCreateBackup: () => void
  onLoadBackups: () => void
  onVerifyBackup: (name: string) => void
  onDownloadBackup: (name: string) => void
}) {
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-black/[0.07] bg-[#fafbfc] p-3 dark:border-white/[0.08] dark:bg-white/[0.03]">
        <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11.5px] text-[#374151] dark:text-[#d1d5db]">
          <input
            type="checkbox"
            checked={includeRawLake}
            onChange={e => onSetIncludeRawLake(e.target.checked)}
            className="size-3.5 rounded accent-[#3b5bdb]"
          />
          同时打包 Raw Lake 原始文件归档
        </label>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={creatingBackup}
            onClick={onCreateBackup}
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
            onClick={onLoadBackups}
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
                    onClick={() => onVerifyBackup(bk.name)}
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
                    onClick={() => onDownloadBackup(bk.name)}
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
  )
}
