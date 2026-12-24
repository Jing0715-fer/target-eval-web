'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { CheckCircle2, ExternalLink, GitCompareArrows, LoaderCircle, RotateCw, ShieldCheck, Sparkles } from 'lucide-react'
import {
  buildMolvisionSignOffOutcomePayload,
  buildMolvisionStudioUrl,
  createMolvisionIframeBridge,
  type MolvisionAutoQcReceipt,
  type MolvisionBridgeReceipt,
  type MolvisionDeliverableLink,
  type MolvisionIframeBridge,
  type MolvisionQcRegime,
  type MolvisionSignOffReceipt,
} from '@/lib/projects/molvision-link'
import { buildProjectAuthHeaders } from '@/lib/projects/role'
import { invalidateSubpanelCachePrefix } from './detail-subpanel-cache'
import type { ProjectDetail } from './types'

interface MolvisionPreviewCardProps {
  title: string
  link: MolvisionDeliverableLink
  projectId?: string
  deliverableId?: string
  deliverableVersion?: string | null
  targetId?: string
  constructName?: string
  onSyncStatus?: (nextStatus: string, reason: string) => void
  onOutcomeIngested?: (
    res: { idempotentUpdate?: boolean; updatedTargets?: string[]; project?: ProjectDetail },
    summary: string,
  ) => void
}

type IngestState = 'ingesting' | 'synced' | 'idempotent' | 'error'

export function MolvisionPreviewCard({
  title,
  link,
  projectId,
  deliverableId,
  deliverableVersion,
  targetId,
  constructName,
  onSyncStatus,
  onOutcomeIngested,
}: MolvisionPreviewCardProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const bridgeRef = useRef<MolvisionIframeBridge | null>(null)
  const latestAutoQcRef = useRef<MolvisionAutoQcReceipt | null>(null)
  const resolutionRef = useRef<number | undefined>(link.resolutionA)
  const ingestedRunIdsRef = useRef<Set<string>>(new Set())
  const onOutcomeIngestedRef = useRef(onOutcomeIngested)
  onOutcomeIngestedRef.current = onOutcomeIngested

  const [bridgeReady, setBridgeReady] = useState(false)
  const [capabilities, setCapabilities] = useState<readonly string[]>([])
  const [resolutionInput, setResolutionInput] = useState<string>(
    link.resolutionA != null ? String(link.resolutionA) : '',
  )
  const [regime, setRegime] = useState<MolvisionQcRegime>(link.regime ?? 'auto')
  const [receipts, setReceipts] = useState<MolvisionBridgeReceipt[]>([])
  const [ingestStates, setIngestStates] = useState<Record<string, IngestState>>({})

  useEffect(() => {
    setResolutionInput(link.resolutionA != null ? String(link.resolutionA) : '')
    setRegime(link.regime ?? 'auto')
  }, [link.resolutionA, link.regime])

  const parsedResolutionA = (() => {
    const n = Number(resolutionInput.trim())
    return resolutionInput.trim() !== '' && Number.isFinite(n) && n > 0 && n <= 20 ? n : undefined
  })()
  resolutionRef.current = parsedResolutionA

  const ingestSignOffOutcome = useCallback(
    async (receipt: MolvisionSignOffReceipt, forceRetry = false) => {
      if (!projectId || !deliverableId) return
      const payload = buildMolvisionSignOffOutcomePayload({
        deliverableId,
        deliverableTitle: title,
        deliverableVersion,
        signOff: receipt,
        latestAutoQc: latestAutoQcRef.current,
        fallbackResolutionA: resolutionRef.current,
        targetId,
        constructName,
      })
      const runId = payload.externalRunId
      if (!forceRetry && ingestedRunIdsRef.current.has(runId)) {
        setIngestStates(prev => ({ ...prev, [runId]: 'idempotent' }))
        return
      }
      ingestedRunIdsRef.current.add(runId)
      setIngestStates(prev => ({ ...prev, [runId]: 'ingesting' }))

      try {
        const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/outcomes`, {
          method: 'POST',
          headers: buildProjectAuthHeaders({ json: true }),
          body: JSON.stringify(payload),
        }).then(r => r.json())
        if (!res?.ok) {
          ingestedRunIdsRef.current.delete(runId)
          setIngestStates(prev => ({ ...prev, [runId]: 'error' }))
          return
        }
        invalidateSubpanelCachePrefix(`outcomes:${projectId}:`)
        setIngestStates(prev => ({
          ...prev,
          [runId]: res.idempotentUpdate ? 'idempotent' : 'synced',
        }))
        onOutcomeIngestedRef.current?.(
          res,
          res.idempotentUpdate
            ? `MolVision 签收回执已幂等更新 TargetOutcome（${receipt.summary}）`
            : `MolVision 签收回执已自动回流 TargetOutcome（${receipt.summary}）`,
        )
      } catch {
        ingestedRunIdsRef.current.delete(runId)
        setIngestStates(prev => ({ ...prev, [runId]: 'error' }))
      }
    },
    [projectId, deliverableId, title, deliverableVersion, targetId, constructName],
  )

  useEffect(() => {
    const el = iframeRef.current
    if (!el) return
    setBridgeReady(false)
    setCapabilities([])
    const bridge = createMolvisionIframeBridge(el, link.origin, {
      onReady: (caps) => {
        setBridgeReady(true)
        setCapabilities(caps)
      },
      onReceipt: (receipt) => {
        if (receipt.kind === 'auto_qc') {
          latestAutoQcRef.current = receipt
        }
        setReceipts((prev) => [receipt, ...prev].slice(0, 4))
        if (receipt.kind === 'sign_off') {
          void ingestSignOffOutcome(receipt)
        }
      },
    })
    bridgeRef.current = bridge
    return () => {
      bridge.destroy()
      bridgeRef.current = null
    }
  }, [link.origin, link.embedCardUrl, ingestSignOffOutcome])

  const supportsAdaptiveCalibration = capabilities.includes('adaptive-calibration')
  const supportsSwipeDiff = capabilities.length === 0 || capabilities.includes('swipe-diff')

  const readOnlyReviewUrl =
    buildMolvisionStudioUrl(link.reviewUrl, {
      readOnly: true,
      resolutionA: parsedResolutionA,
      regime: regime !== 'auto' ? regime : undefined,
    }) ?? link.reviewUrl

  return (
    <div className="mt-2.5 overflow-hidden rounded-lg border border-black/[0.08] bg-[#f8f9fb] dark:border-white/[0.1] dark:bg-[#0d0f15]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.06] bg-white/80 px-2.5 py-1.5 text-[11px] dark:border-white/[0.08] dark:bg-[#151821]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 font-medium text-[#111318] dark:text-[#f3f4f6]">
            MolVision 3D 卡片
          </span>
          <span
            title={
              bridgeReady && capabilities.length > 0
                ? `已握手能力: ${capabilities.join(', ')}`
                : undefined
            }
            className={
              bridgeReady
                ? 'inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300'
                : 'inline-flex items-center gap-1 rounded-full bg-black/[0.05] px-1.5 py-0.5 text-[10px] text-[#646b7a] dark:bg-white/[0.07] dark:text-[#98a0b0]'
            }
          >
            <span className={bridgeReady ? 'size-1.5 rounded-full bg-emerald-500' : 'size-1.5 rounded-full bg-slate-400'} />
            {bridgeReady
              ? capabilities.length > 0
                ? `Bridge v1 · ${capabilities.length} 项能力`
                : 'Bridge v1 就绪'
              : '卡片预览中'}
          </span>
          {bridgeReady && supportsAdaptiveCalibration && (
            <span className="inline-flex items-center rounded-full bg-sky-500/12 px-1.5 py-0.5 text-[10px] font-medium text-sky-700 dark:text-sky-300">
              自适应校准
            </span>
          )}
          {projectId && deliverableId && (
            <span
              title="收到 MolVision REVIEW_SIGNED_OFF 签收回执后将自动幂等回流 TargetOutcome"
              className="inline-flex items-center rounded-full bg-violet-500/10 px-1.5 py-0.5 text-[10px] font-medium text-violet-700 dark:text-violet-300"
            >
              签收自动回流
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <label className="inline-flex items-center gap-1 rounded-md border border-black/[0.08] bg-white px-1.5 py-0.5 text-[10px] text-[#4b5563] dark:border-white/[0.1] dark:bg-white/[0.04] dark:text-[#cbd5e1]">
            <span className="opacity-70">Å</span>
            <input
              type="number"
              min="1.0"
              max="12.0"
              step="0.1"
              value={resolutionInput}
              onChange={(e) => setResolutionInput(e.target.value)}
              placeholder="3.5"
              aria-label="分辨率 (Å)"
              className="w-10 bg-transparent text-right font-mono text-[10.5px] text-[#111318] outline-none dark:text-[#f3f4f6]"
            />
          </label>
          <select
            value={regime}
            onChange={(e) => setRegime(e.target.value as MolvisionQcRegime)}
            aria-label="蛋白体系工况"
            className="rounded-md border border-black/[0.08] bg-white px-1.5 py-0.5 text-[10px] text-[#374151] outline-none dark:border-white/[0.1] dark:bg-[#1a1f2e] dark:text-[#d5dae3]"
          >
            <option value="auto">Auto 工况</option>
            <option value="soluble">水溶蛋白</option>
            <option value="membrane">膜蛋白</option>
          </select>
          <button
            type="button"
            disabled={!bridgeReady}
            onClick={() =>
              bridgeRef.current?.runAutoQc('cryoem', {
                resolutionA: parsedResolutionA,
                regime,
              })
            }
            className="inline-flex items-center gap-1 rounded-md border border-[#3b5bdb]/30 bg-[#3b5bdb]/[0.07] px-2 py-0.5 text-[10.5px] font-medium text-[#3b5bdb] transition hover:bg-[#3b5bdb]/[0.14] disabled:opacity-45 dark:border-[#5c7cfa]/35 dark:bg-[#5c7cfa]/15 dark:text-[#91a7ff]"
          >
            <Sparkles className="size-3" />
            一键 Auto-QC
          </button>
          {link.hasHeadDiff && supportsSwipeDiff && (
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
          {receipts.map((r, idx) => {
            const signOffRunId =
              r.kind === 'sign_off' && deliverableId
                ? buildMolvisionSignOffOutcomePayload({
                    deliverableId,
                    deliverableTitle: title,
                    deliverableVersion,
                    signOff: r,
                    latestAutoQc: latestAutoQcRef.current,
                    fallbackResolutionA: parsedResolutionA,
                    targetId,
                    constructName,
                  }).externalRunId
                : null
            const ingestState = signOffRunId ? ingestStates[signOffRunId] : undefined

            return (
              <div
                key={`${r.kind}-${idx}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded bg-black/[0.03] px-2 py-1 dark:bg-white/[0.04]"
              >
                <span className="font-medium text-[#111318] dark:text-[#e5e7eb]">
                  {r.summary}
                  {r.kind === 'auto_qc' && r.oodWarningsCount ? (
                    <span className="ml-1.5 rounded bg-amber-500/15 px-1 py-0.5 text-[10px] font-normal text-amber-700 dark:text-amber-300">
                      OOD ×{r.oodWarningsCount}
                    </span>
                  ) : null}
                  <span className="ml-2 font-mono text-[10px] text-[#7b8394]">{r.receivedAt}</span>
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {r.kind === 'sign_off' && ingestState === 'ingesting' && (
                    <span className="inline-flex items-center gap-1 rounded bg-violet-500/12 px-1.5 py-0.5 text-[10px] font-medium text-violet-700 dark:text-violet-300">
                      <LoaderCircle className="size-3 animate-spin" />
                      正在回流 TargetOutcome…
                    </span>
                  )}
                  {r.kind === 'sign_off' && (ingestState === 'synced' || ingestState === 'idempotent') && (
                    <span className="inline-flex items-center gap-1 rounded bg-emerald-500/12 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                      <CheckCircle2 className="size-3" />
                      {ingestState === 'idempotent' ? 'TargetOutcome 幂等已同步' : '已自动回流 TargetOutcome'}
                    </span>
                  )}
                  {r.kind === 'sign_off' && ingestState === 'error' && (
                    <button
                      type="button"
                      onClick={() => void ingestSignOffOutcome(r, true)}
                      className="inline-flex items-center gap-1 rounded bg-rose-500/12 px-1.5 py-0.5 text-[10px] font-medium text-rose-700 hover:bg-rose-500/20 dark:text-rose-300"
                    >
                      <RotateCw className="size-3" />
                      回流失败 · 重试
                    </button>
                  )}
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
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
