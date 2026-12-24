'use client'

import {
  PROJECT_ROLES,
  canManageBackups,
  canManageCenterSettings,
  canManageShareLinks,
  canRevokeOutcomes,
  canViewAuditLogs,
  type ProjectRole,
} from '@/lib/projects/role'
import { cn } from '@/lib/utils'

export function GovernanceSecurityTab({
  role,
  adminPasscodeEnabled,
  tokenInput,
  hasSessionToken,
  securityMsg,
  onTokenInputChange,
  onSaveSessionToken,
  onClearSessionToken,
}: {
  role: ProjectRole
  adminPasscodeEnabled: boolean
  tokenInput: string
  hasSessionToken: boolean
  securityMsg: string | null
  onTokenInputChange: (v: string) => void
  onSaveSessionToken: () => void
  onClearSessionToken: () => void
}) {
  const roleMeta = PROJECT_ROLES.find(r => r.key === role)
  const capabilityRows = [
    { label: '修改中心机时单价与停滞阈值', allowed: canManageCenterSettings(role) },
    { label: '创建 / 校验 / 下载 SQLite 热备份', allowed: canManageBackups(role) },
    { label: '管理与吊销客户只读分享外链', allowed: canManageShareLinks(role) },
    { label: '撤销实测回流并重算经验权重', allowed: canRevokeOutcomes(role) },
    { label: '查看中心不可篡改审计日志', allowed: canViewAuditLogs(role) },
  ]

  return (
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
            onChange={e => onTokenInputChange(e.target.value)}
            placeholder="输入中心管理员口令..."
            className="h-8 flex-1 rounded-md border border-black/[0.1] bg-transparent px-2.5 text-[12px] outline-none focus:border-[#3b5bdb] dark:border-white/[0.12]"
          />
          <button
            type="button"
            disabled={!tokenInput.trim()}
            onClick={onSaveSessionToken}
            className="inline-flex h-8 items-center rounded-md bg-[#18181b] px-3 text-[11.5px] font-medium text-white hover:bg-[#27272a] disabled:opacity-45 dark:bg-[#4c6ef5]"
          >
            解锁会话
          </button>
          {hasSessionToken && (
            <button
              type="button"
              onClick={onClearSessionToken}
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
  )
}
