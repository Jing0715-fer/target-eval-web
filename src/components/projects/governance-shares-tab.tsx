'use client'

import {
  AlertTriangle,
  ArrowUpRight,
  LoaderCircle,
  Lock,
  RefreshCw,
  Trash2,
} from 'lucide-react'
import {
  SHARE_RISK_FLAG_LABELS,
  SHARE_STATUS_LABELS,
  type ShareBatchRevokeMode,
  type ShareGovernanceReport,
} from '@/lib/projects/share-governance'
import { cn } from '@/lib/utils'

function formatTime(iso: string | undefined): string {
  if (!iso) return '—'
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts)) return iso
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function GovernanceSharesTab({
  shareReport,
  sharesLoading,
  sharesError,
  sharesNotice,
  revokingKey,
  confirmBatchMode,
  onSetConfirmBatchMode,
  onLoadShares,
  onRevokeShare,
  onSelectProject,
  onClose,
}: {
  shareReport: ShareGovernanceReport | null
  sharesLoading: boolean
  sharesError: string | null
  sharesNotice: string | null
  revokingKey: string | null
  confirmBatchMode: 'cleanup_expired' | 'revoke_all_unprotected' | null
  onSetConfirmBatchMode: (mode: 'cleanup_expired' | 'revoke_all_unprotected' | null) => void
  onLoadShares: () => void
  onRevokeShare: (mode: ShareBatchRevokeMode, projectId?: string) => void
  onSelectProject?: (id: string) => void
  onClose: () => void
}) {
  return (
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
            onClick={() => onSetConfirmBatchMode('cleanup_expired')}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-black/[0.09] bg-white px-2.5 text-[11px] font-medium text-[#374151] hover:bg-[#f4f5f8] disabled:opacity-45 dark:border-white/[0.1] dark:bg-white/[0.04] dark:text-[#d1d5db]"
          >
            <Trash2 className="size-3" />
            清理已过期 ({shareReport?.summary.expiredCount ?? 0})
          </button>
          <button
            type="button"
            disabled={revokingKey !== null || (shareReport?.summary.unprotectedCount ?? 0) === 0}
            onClick={() => onSetConfirmBatchMode('revoke_all_unprotected')}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-rose-500/30 bg-rose-500/[0.07] px-2.5 text-[11px] font-medium text-rose-700 hover:bg-rose-500/[0.14] disabled:opacity-45 dark:text-rose-300"
          >
            <AlertTriangle className="size-3" />
            吊销无访问码 ({shareReport?.summary.unprotectedCount ?? 0})
          </button>
        </div>
        <button
          type="button"
          onClick={onLoadShares}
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
              onClick={() => onRevokeShare(confirmBatchMode)}
              className="rounded-md bg-rose-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-rose-700"
            >
              确认执行
            </button>
            <button
              type="button"
              onClick={() => onSetConfirmBatchMode(null)}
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
                    onClick={() => onRevokeShare('revoke_one', item.projectId)}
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
  )
}
