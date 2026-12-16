'use client'

import { useEffect, useState } from 'react'
import {
  BookOpenCheck,
  CheckCircle2,
  GitCompareArrows,
  Link2,
  LoaderCircle,
  RefreshCw,
  Sparkles,
  Unlink,
} from 'lucide-react'
import { GeniusDiffModal } from './genius-diff-modal'
import { cn } from '@/lib/utils'

interface GeniusServiceLite {
  serviceId: string
  orderId: string
  code: string
  name: string
  status: string
  customer: string
  owner: string
  updatedAt: string
}

interface MatchCandidate {
  service: GeniusServiceLite
  score: number
  confidence: 'high' | 'medium' | 'low'
  reasons: string[]
}

export function GeniusBindingBar({
  projectId,
  geniusServiceId,
  geniusCode,
  geniusLastSyncedAt,
  onProjectUpdated,
  onNeedConfig,
}: {
  projectId: string
  geniusServiceId: string | null | undefined
  geniusCode: string | null | undefined
  geniusLastSyncedAt: string | null | undefined
  onProjectUpdated: (project: unknown, msg: string) => void
  onNeedConfig: () => void
}) {
  const [minimalInput, setMinimalInput] = useState('')
  const [busy, setBusy] = useState<'bind' | 'match' | 'refresh' | 'unbind' | 'index_kb' | null>(null)
  const [candidates, setCandidates] = useState<MatchCandidate[]>([])
  const [fuzzyList, setFuzzyList] = useState<GeniusServiceLite[]>([])
  const [hint, setHint] = useState<string | null>(null)
  const [kbMsg, setKbMsg] = useState<string | null>(null)
  const [diffOpen, setDiffOpen] = useState(false)

  useEffect(() => {
    setMinimalInput('')
    setCandidates([])
    setFuzzyList([])
    setHint(null)
    setKbMsg(null)
    setDiffOpen(false)
  }, [projectId])

  async function handleIndexKb() {
    if (busy) return
    setBusy('index_kb')
    setHint(null)
    setKbMsg(null)
    try {
      const res = await fetch('/api/genius/index-kb', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId, fetchRemoteReports: true }),
      }).then(r => r.json())
      if (res?.ok && res.result) {
        const r = res.result
        setKbMsg(
          r.chunksUpserted > 0
            ? `已入库知识库 +${r.chunksUpserted} 条切块（制样/电镜 ${r.structuredChunks} · 报告 ${r.reportChunks} · 文档 ${r.fileChunks}），现可在 /kb 跨项目检索`
            : `知识库已是最新（已扫描 ${r.filesScanned} 份附件${r.skippedMissingCache > 0 ? `，其中 ${r.skippedMissingCache} 份需先预览缓存后再索引` : ''}）`,
        )
      } else {
        setHint(res?.error || '报告入库知识库失败')
      }
    } catch {
      setHint('报告入库知识库请求异常')
    } finally {
      setBusy(null)
    }
  }

  async function handleRefresh() {
    if (busy) return
    setBusy('refresh')
    setHint(null)
    try {
      const res = await fetch('/api/genius/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId }),
      }).then(r => r.json())
      if (res?.needConfig) {
        onNeedConfig()
        return
      }
      if (res?.ok && res.project) {
        const s = res.stats ?? {}
        onProjectUpdated(
          res.project,
          `Genius 增量刷新完成：+${s.milestonesAdded ?? 0} 条实验动态、+${s.deliverablesAdded ?? 0} 份交付报告`,
        )
      } else {
        setHint(res?.error || '刷新失败')
      }
    } catch {
      setHint('刷新请求异常')
    } finally {
      setBusy(null)
    }
  }

  async function handleUnbind() {
    if (busy || !confirm('确认解除该项目的 Genius LIMS 绑定？（已同步的实验与交付记录会保留）')) return
    setBusy('unbind')
    try {
      const res = await fetch(`/api/genius/bind?projectId=${encodeURIComponent(projectId)}`, {
        method: 'DELETE',
      }).then(r => r.json())
      if (res?.ok && res.project) {
        onProjectUpdated(res.project, '已解除 Genius LIMS 项目绑定')
      }
    } finally {
      setBusy(null)
    }
  }

  async function handleAutoMatch() {
    if (busy) return
    setBusy('match')
    setHint(null)
    setFuzzyList([])
    try {
      const res = await fetch(`/api/genius/match?projectId=${encodeURIComponent(projectId)}`).then(r => r.json())
      if (res?.needConfig) {
        onNeedConfig()
        return
      }
      if (!res?.ok) {
        setHint(res?.error || '自动识别失败')
        return
      }
      const list = (res.candidates ?? []) as MatchCandidate[]
      setCandidates(list)
      if (list.length === 0) {
        setHint(`已扫描 ${res.totalScanned ?? 0} 个 Genius 项目，暂未自动命中；请在左侧直接粘贴 Genius 编号或页面链接即可绑定。`)
      }
    } catch {
      setHint('自动识别请求异常')
    } finally {
      setBusy(null)
    }
  }

  async function handleBindMinimal(e: React.FormEvent) {
    e.preventDefault()
    if (!minimalInput.trim() || busy) return
    setBusy('bind')
    setHint(null)
    setCandidates([])
    setFuzzyList([])
    try {
      const res = await fetch('/api/genius/bind', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId, input: minimalInput.trim() }),
      }).then(r => r.json())
      if (res?.needConfig) {
        onNeedConfig()
        return
      }
      if (!res?.ok) {
        setHint(res?.error || '绑定失败')
        return
      }
      if (res.needsPick && Array.isArray(res.candidates)) {
        setFuzzyList(res.candidates)
        setHint(`命中 ${res.candidates.length} 个候选 Genius 项目，请点击下方对应项完成绑定：`)
        return
      }
      if (res.bound && res.project) {
        setMinimalInput('')
        const s = res.stats ?? {}
        onProjectUpdated(
          res.project,
          `已绑定 Genius LIMS 并首次同步：+${s.milestonesAdded ?? 0} 条动态、+${s.deliverablesAdded ?? 0} 份报告`,
        )
      }
    } catch {
      setHint('绑定请求异常')
    } finally {
      setBusy(null)
    }
  }

  async function handleBindSpecific(svc: GeniusServiceLite) {
    if (busy) return
    setBusy('bind')
    setHint(null)
    try {
      const res = await fetch('/api/genius/bind', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId,
          serviceId: svc.serviceId,
          orderId: svc.orderId,
          code: svc.code,
          name: svc.name,
          customer: svc.customer,
          owner: svc.owner,
          status: svc.status,
        }),
      }).then(r => r.json())
      if (res?.ok && res.project) {
        setCandidates([])
        setFuzzyList([])
        setMinimalInput('')
        const s = res.stats ?? {}
        onProjectUpdated(
          res.project,
          `已绑定 Genius「${svc.code}」并同步：+${s.milestonesAdded ?? 0} 条动态、+${s.deliverablesAdded ?? 0} 份报告`,
        )
      } else {
        setHint(res?.error || '绑定失败')
      }
    } finally {
      setBusy(null)
    }
  }

  if (geniusServiceId) {
    return (
      <div className="space-y-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/[0.06] px-3 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <CheckCircle2 className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <span className="font-medium text-emerald-800 dark:text-emerald-300">
            已对接 Genius LIMS
          </span>
          <span className="rounded bg-background/80 px-1.5 py-0.5 font-mono text-[10.5px] text-foreground">
            {geniusCode || geniusServiceId.slice(0, 12)}
          </span>
          {geniusLastSyncedAt && (
            <span className="font-mono text-[10.5px] text-muted-foreground">
              上次同步：{geniusLastSyncedAt.slice(0, 16).replace('T', ' ')}
            </span>
          )}
          <div className="ml-auto flex items-center gap-1.5">
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => void handleIndexKb()}
              title="将 Genius 制样/电镜参数及已缓存 PDF/DOCX/PPTX 交付文档索引入知识库"
              className="inline-flex h-6 items-center gap-1 rounded-md border border-border bg-background px-2 text-[11px] font-medium text-foreground hover:bg-accent disabled:opacity-50"
            >
              {busy === 'index_kb' ? <LoaderCircle className="size-3 animate-spin" /> : <BookOpenCheck className="size-3 text-primary" />}
              {busy === 'index_kb' ? '入库中…' : '报告入库 KB'}
            </button>
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => setDiffOpen(true)}
              className="inline-flex h-6 items-center gap-1 rounded-md border border-emerald-600/40 bg-background px-2 text-[11px] font-medium text-emerald-700 hover:bg-emerald-500/10 disabled:opacity-50 dark:text-emerald-300"
            >
              <GitCompareArrows className="size-3" />
              差异预检
            </button>
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => void handleRefresh()}
              className="inline-flex h-6 items-center gap-1 rounded-md bg-emerald-600 px-2 text-[11px] font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              <RefreshCw className={cn('size-3', busy === 'refresh' && 'animate-spin')} />
              {busy === 'refresh' ? '同步中…' : '一键刷新同步'}
            </button>
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => void handleUnbind()}
              title="解除 Genius 绑定"
              className="inline-flex size-6 items-center justify-center rounded-md border border-border bg-background text-muted-foreground hover:bg-rose-500/10 hover:text-rose-600"
            >
              <Unlink className="size-3" />
            </button>
          </div>
        </div>
        {kbMsg && <div className="text-[11px] text-emerald-700 dark:text-emerald-300">{kbMsg}</div>}
        {hint && <div className="text-[11px] text-rose-600 dark:text-rose-400">{hint}</div>}
        <GeniusDiffModal
          open={diffOpen}
          projectId={projectId}
          onClose={() => setDiffOpen(false)}
          onSynced={onProjectUpdated}
          onNeedConfig={onNeedConfig}
        />
      </div>
    )
  }

  return (
    <div className="space-y-2 rounded-lg border border-dashed border-primary/35 bg-primary/[0.03] px-3 py-2.5 text-xs">
      <form onSubmit={handleBindMinimal} className="flex flex-wrap items-center gap-1.5">
        <Link2 className="size-3.5 shrink-0 text-primary" />
        <span className="text-[11px] font-medium text-foreground">对接 Genius：</span>
        <input
          value={minimalInput}
          onChange={e => setMinimalInput(e.target.value)}
          placeholder="只需填一项：Genius 编号 / 合同号 / Service ID 或直接粘贴网页链接"
          className="h-7 min-w-[240px] flex-1 rounded-md border border-border bg-background px-2 font-mono text-[11px] outline-none focus:ring-2 focus:ring-ring/30"
        />
        <button
          type="submit"
          disabled={Boolean(busy) || !minimalInput.trim()}
          className="inline-flex h-7 items-center gap-1 rounded-md bg-primary px-2.5 text-[11px] font-medium text-primary-foreground hover:opacity-90 disabled:opacity-40"
        >
          {busy === 'bind' && <LoaderCircle className="size-3 animate-spin" />}
          绑定并同步
        </button>
        <button
          type="button"
          disabled={Boolean(busy)}
          onClick={() => void handleAutoMatch()}
          className="inline-flex h-7 items-center gap-1 rounded-md border border-primary/35 bg-background px-2.5 text-[11px] font-medium text-primary hover:bg-primary/10 disabled:opacity-50"
        >
          {busy === 'match' ? <LoaderCircle className="size-3 animate-spin" /> : <Sparkles className="size-3" />}
          智能识别候选
        </button>
      </form>

      {hint && <div className="text-[11px] text-muted-foreground">{hint}</div>}

      {candidates.length > 0 && (
        <div className="space-y-1.5 pt-1">
          <div className="text-[10.5px] font-medium text-muted-foreground">
            基于客户单位、联系人、靶点词与负责人自动识别出以下候选（点击即绑定并同步）：
          </div>
          {candidates.map(c => (
            <div key={c.service.serviceId} className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-background px-2.5 py-2 text-[11px]">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={cn(
                    'rounded px-1.5 py-0.5 text-[10px] font-semibold',
                    c.confidence === 'high'
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : c.confidence === 'medium'
                        ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                        : 'bg-muted text-muted-foreground',
                  )}>
                    {c.confidence === 'high' ? '高匹配' : c.confidence === 'medium' ? '中匹配' : '弱匹配'} ({c.score}分)
                  </span>
                  <span className="font-mono text-primary">{c.service.code}</span>
                  <span className="font-semibold text-foreground">{c.service.name}</span>
                </div>
                <div className="mt-1 flex flex-wrap gap-1 text-[10px] text-muted-foreground">
                  {c.reasons.map(r => (
                    <span key={r} className="rounded bg-primary/10 px-1.5 py-0.5 text-primary">{r}</span>
                  ))}
                  {c.service.customer && <span>客户: {c.service.customer}</span>}
                </div>
              </div>
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={() => void handleBindSpecific(c.service)}
                className="inline-flex h-6 shrink-0 items-center gap-1 rounded bg-primary px-2 text-[10.5px] font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
              >
                确认绑定并同步
              </button>
            </div>
          ))}
        </div>
      )}

      {fuzzyList.length > 0 && (
        <div className="space-y-1.5 pt-1">
          {fuzzyList.map(s => (
            <div key={s.serviceId} className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-background px-2.5 py-1.5 text-[11px]">
              <span className="font-mono text-primary">{s.code}</span>
              <span className="font-medium">{s.name}</span>
              {s.customer && <span className="text-muted-foreground">· {s.customer}</span>}
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={() => void handleBindSpecific(s)}
                className="ml-auto inline-flex h-6 items-center rounded bg-primary px-2 text-[10.5px] font-medium text-primary-foreground hover:opacity-90"
              >
                选择并绑定
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
