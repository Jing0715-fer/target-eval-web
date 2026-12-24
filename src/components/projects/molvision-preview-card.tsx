'use client'

import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, ExternalLink, GitCompareArrows, ShieldCheck, Sparkles } from 'lucide-react'
import {
  buildMolvisionStudioUrl,
  createMolvisionIframeBridge,
  type MolvisionBridgeReceipt,
  type MolvisionDeliverableLink,
  type MolvisionIframeBridge,
} from '@/lib/projects/molvision-link'

interface MolvisionPreviewCardProps {
  title: string
  link: MolvisionDeliverableLink
  onSyncStatus?: (nextStatus: string, reason: string) => void
}

export function MolvisionPreviewCard({ title, link, onSyncStatus }: MolvisionPreviewCardProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const bridgeRef = useRef<MolvisionIframeBridge | null>(null)
  const [bridgeReady, setBridgeReady] = useState(false)
  const [receipts, setReceipts] = useState<MolvisionBridgeReceipt[]>([])

  useEffect(() => {
    const el = iframeRef.current
    if (!el) return
    setBridgeReady(false)
    const bridge = createMolvisionIframeBridge(el, link.origin, {
      onReady: () => setBridgeReady(true),
      onReceipt: (receipt) => {
        setReceipts((prev) => [receipt, ...prev].slice(0, 4))
      },
    })
    bridgeRef.current = bridge
    return () => {
      bridge.destroy()
      bridgeRef.current = null
    }
  }, [link.origin, link.embedCardUrl])

  const readOnlyReviewUrl = buildMolvisionStudioUrl(link.reviewUrl, { readOnly: true }) ?? link.reviewUrl

  return (
    <div className="mt-2.5 overflow-hidden rounded-lg border border-black/[0.08] bg-[#f8f9fb] dark:border-white/[0.1] dark:bg-[#0d0f15]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.06] bg-white/80 px-2.5 py-1.5 text-[11px] dark:border-white/[0.08] dark:bg-[#151821]">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1 font-medium text-[#111318] dark:text-[#f3f4f6]">
            MolVision 3D 卡片
          </span>
          <span
            className={
              bridgeReady
                ? 'inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300'
                : 'inline-flex items-center gap-1 rounded-full bg-black/[0.05] px-1.5 py-0.5 text-[10px] text-[#646b7a] dark:bg-white/[0.07] dark:text-[#98a0b0]'
            }
          >
            <span className={bridgeReady ? 'size-1.5 rounded-full bg-emerald-500' : 'size-1.5 rounded-full bg-slate-400'} />
            {bridgeReady ? 'Bridge v1 就绪' : '卡片预览中'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={!bridgeReady}
            onClick={() => bridgeRef.current?.runAutoQc('cryoem')}
            className="inline-flex items-center gap-1 rounded-md border border-[#3b5bdb]/30 bg-[#3b5bdb]/[0.07] px-2 py-0.5 text-[10.5px] font-medium text-[#3b5bdb] transition hover:bg-[#3b5bdb]/[0.14] disabled:opacity-45 dark:border-[#5c7cfa]/35 dark:bg-[#5c7cfa]/15 dark:text-[#91a7ff]"
          >
            <Sparkles className="size-3" />
            一键 Auto-QC
          </button>
          {link.hasHeadDiff && (
            <button
              type="button"
              disabled={!bridgeReady}
              onClick={() => bridgeRef.current?.runDiff({ swipe: true })}
              className="inline-flex items-center gap-1 rounded-md border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 text-[10.5px] font-medium text-indigo-700 transition hover:bg-indigo-500/20 disabled:opacity-45 dark:text-indigo-300"
            >
              <GitCompareArrows className="size-3" />
              卷帘 Diff
            </button>
          )}
          <a
            href={readOnlyReviewUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded-md border border-black/[0.08] bg-white px-2 py-0.5 text-[10.5px] font-medium text-[#374151] transition hover:bg-[#f2f3f6] dark:border-white/[0.1] dark:bg-white/[0.05] dark:text-[#d5dae3]"
          >
            <ShieldCheck className="size-3" />
            只读签收审阅
            <ExternalLink className="size-2.5" />
          </a>
        </div>
      </div>

      <iframe
        ref={iframeRef}
        src={link.embedCardUrl}
        title={`MolVision 3D 预览 - ${title}`}
        className="h-[340px] w-full border-0"
        loading="lazy"
        referrerPolicy="no-referrer"
        sandbox="allow-scripts allow-same-origin allow-downloads"
      />

      {receipts.length > 0 && (
        <div className="space-y-1 border-t border-black/[0.06] bg-white/75 px-2.5 py-2 text-[11px] dark:border-white/[0.08] dark:bg-[#12151e]">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-[#7b8394] dark:text-[#868e9c]">
            MolVision Bridge 回执
          </div>
          {receipts.map((r, idx) => (
            <div
              key={`${r.kind}-${idx}`}
              className="flex flex-wrap items-center justify-between gap-2 rounded bg-black/[0.03] px-2 py-1 dark:bg-white/[0.04]"
            >
              <span className="font-medium text-[#111318] dark:text-[#e5e7eb]">
                {r.summary}
                <span className="ml-2 font-mono text-[10px] text-[#7b8394]">{r.receivedAt}</span>
              </span>
              {r.kind === 'sign_off' && onSyncStatus && (
                <button
                  type="button"
                  onClick={() =>
                    onSyncStatus(
                      r.decision === 'approved' ? 'approved' : 'in_review',
                      `已根据 MolVision 签收回执同步状态：${r.summary}`,
                    )
                  }
                  className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300"
                >
                  <CheckCircle2 className="size-3" />
                  同步交付物状态
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
