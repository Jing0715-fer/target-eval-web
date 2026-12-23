'use client'

import type { FormEvent } from 'react'
import { LoaderCircle, Trash2 } from 'lucide-react'
import type { GeniusConfigState } from './genius-sync-types'

export function GeniusSyncConfigTab({
  cfg,
  baseUrl,
  token,
  cookie,
  cfgSaving,
  onBaseUrlChange,
  onTokenChange,
  onCookieChange,
  onSaveConfig,
  onClearConfig,
}: {
  cfg: GeniusConfigState
  baseUrl: string
  token: string
  cookie: string
  cfgSaving: boolean
  onBaseUrlChange: (v: string) => void
  onTokenChange: (v: string) => void
  onCookieChange: (v: string) => void
  onSaveConfig: (e: FormEvent) => void
  onClearConfig: () => void
}) {
  return (
    <form
      onSubmit={onSaveConfig}
      className="space-y-3 rounded-xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-white/[0.08] dark:bg-white/[0.02]"
    >
      <div>
        <label className="text-[11px] font-medium text-foreground">Genius LIMS 站点地址 (Base URL) *</label>
        <input
          value={baseUrl}
          onChange={e => onBaseUrlChange(e.target.value)}
          placeholder="例如：https://genius.shuimubio.com"
          className="mt-1 h-8 w-full rounded-lg border border-slate-200/85 bg-slate-50/50 px-2.5 text-xs outline-none transition focus:border-indigo-400/70 focus:bg-white focus:ring-2 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/[0.04]"
          required
        />
      </div>
      <div>
        <label className="text-[11px] font-medium text-foreground">
          Bearer Token（JWT）
          {cfg.maskedToken && (
            <span className="ml-2 font-normal text-muted-foreground">当前已保存：{cfg.maskedToken}（留空保持不变）</span>
          )}
        </label>
        <input
          type="password"
          value={token}
          onChange={e => onTokenChange(e.target.value)}
          placeholder="粘贴 Genius 请求头中的 Authorization Bearer Token（不含 Bearer 前缀）"
          className="mt-1 h-8 w-full rounded-lg border border-slate-200/85 bg-slate-50/50 px-2.5 text-xs outline-none transition focus:border-indigo-400/70 focus:bg-white focus:ring-2 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/[0.04]"
        />
      </div>
      <div>
        <label className="text-[11px] font-medium text-foreground">
          或 Session Cookie（可选）
          {cfg.hasCookie && <span className="ml-2 font-normal text-muted-foreground">已保存 Cookie</span>}
        </label>
        <input
          type="password"
          value={cookie}
          onChange={e => onCookieChange(e.target.value)}
          placeholder="若站点使用 Cookie 会话鉴权可粘贴于此"
          className="mt-1 h-8 w-full rounded-lg border border-slate-200/85 bg-slate-50/50 px-2.5 text-xs outline-none transition focus:border-indigo-400/70 focus:bg-white focus:ring-2 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/[0.04]"
        />
      </div>
      <p className="rounded-lg border border-slate-200/70 bg-slate-50/70 px-3 py-2 text-[11px] leading-relaxed text-muted-foreground dark:border-white/[0.08] dark:bg-white/[0.03]">
        凭据仅保存于服务端本地 <code className="font-mono text-foreground/80">db/genius-credentials.json</code>（已加入 .gitignore），且所有接口为严格只读 GET 请求，不会修改 Genius LIMS 任何生产数据。
      </p>
      <div className="flex items-center justify-between pt-2">
        {cfg.configured ? (
          <button
            type="button"
            onClick={onClearConfig}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-500/30 px-2.5 text-xs font-medium text-rose-600 transition hover:bg-rose-500/10"
          >
            <Trash2 className="size-3.5" />
            清除凭据
          </button>
        ) : <span />}
        <button
          type="submit"
          disabled={cfgSaving || !baseUrl.trim()}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#18181b] px-3.5 text-xs font-medium text-white shadow-[0_1px_2px_rgba(0,0,0,0.18),inset_0_1px_0_rgba(255,255,255,0.12)] transition hover:bg-[#27272a] disabled:opacity-50 dark:bg-[#4c6ef5] dark:hover:bg-[#5c7cfa] dark:shadow-[0_1px_2px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.18)]"
        >
          {cfgSaving && <LoaderCircle className="size-3.5 animate-spin" />}
          测试连接并保存
        </button>
      </div>
    </form>
  )
}
