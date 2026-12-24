'use client'

import { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowUpRight,
  BellRing,
  Check,
  CheckCheck,
  ChevronDown,
  LoaderCircle,
  Radio,
  RefreshCw,
} from 'lucide-react'
import {
  detectGeniusRiskAlerts,
  GENIUS_ALERT_KIND_LABEL,
  mergeGeniusRiskAlerts,
  type GeniusRiskScanProject,
} from '@/lib/genius/risk-alerts'
import type { GeniusRiskAlertKind, ProjectGeniusRiskAlert } from '@/lib/projects/service'
import { cn } from '@/lib/utils'

interface ScheduleSnapshot {
  enabled: boolean
  intervalMinutes: number
  lastRunAt: string | null
  lastSummary: string | null
}

interface FlatProjectAlert {
  projectId: string
  projectCode: string
  projectName: string
  alert: ProjectGeniusRiskAlert
}

const KIND_BADGE_CLS: Record<GeniusRiskAlertKind, string> = {
  lims_node_delayed: 'border-rose-500/35 bg-rose-500/[0.1] text-rose-700 dark:text-rose-300',
  lims_due_collision: 'border-red-500/40 bg-red-500/[0.12] text-red-700 dark:text-red-300',
  lims_anomaly_report: 'border-amber-500/40 bg-amber-500/[0.12] text-amber-800 dark:text-amber-300',
  lims_stalled_service: 'border-orange-500/35 bg-orange-500/[0.1] text-orange-700 dark:text-orange-300',
}

function fmtRelativeTime(iso: string | null | undefined): string {
  if (!iso) return '尚未巡检'
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return '刚刚'
  const diffMin = Math.max(0, Math.floor((Date.now() - ms) / 60_000))
  if (diffMin < 1) return '刚刚'
  if (diffMin < 60) return `${diffMin} 分钟前`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `${diffHr} 小时前`
  return `${Math.floor(diffHr / 24)} 天前`
}

export interface LimsRiskAlertBarProps {
  projects: GeniusRiskScanProject[]
  staleDaysThreshold?: number
  onSelectProject?: (id: string) => void
}

export function LimsRiskAlertBar({
  projects,
  staleDaysThreshold = 7,
  onSelectProject,
}: LimsRiskAlertBarProps) {
  const [schedule, setSchedule] = useState<ScheduleSnapshot | null>(null)
  const [runningSync, setRunningSync] = useState(false)
  const [syncNotice, setSyncNotice] = useState<string | null>(null)
  const [ackedLocal, setAckedLocal] = useState<Record<string, boolean>>({})
  const [ackingKey, setAckingKey] = useState<string | null>(null)
  const [expanded, setExpanded] = useState(true)

  useEffect(() => {
    let active = true
    fetch('/api/genius/schedule')
      .then(r => r.json())
      .then((json: { ok?: boolean; schedule?: ScheduleSnapshot }) => {
        if (active && json?.ok && json.schedule) {
          setSchedule(json.schedule)
        }
      })
      .catch(() => undefined)
    return () => { active = false }
  }, [])

  const activeAlerts = useMemo<FlatProjectAlert[]>(() => {
    const list: FlatProjectAlert[] = []
    for (const p of projects) {
      const detected = detectGeniusRiskAlerts(p, { staleDaysThreshold })
      const { alerts } = mergeGeniusRiskAlerts(p.geniusMeta?.riskAlerts, detected)
      for (const a of alerts) {
        const compositeKey = `${p.id}:${a.alertKey}`
        if (a.acknowledgedAt || ackedLocal[compositeKey]) continue
        list.push({
          projectId: p.id,
          projectCode: p.code,
          projectName: p.name,
          alert: a,
        })
      }
    }
    list.sort((a, b) => {
      if (a.alert.severity !== b.alert.severity) return a.alert.severity === 'high' ? -1 : 1
      return a.projectCode.localeCompare(b.projectCode)
    })
    return list
  }, [projects, staleDaysThreshold, ackedLocal])

  async function handleRunNow() {
    if (runningSync) return
    setRunningSync(true)
    setSyncNotice(null)
    try {
      const res = await fetch('/api/genius/schedule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'run_now' }),
      })
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean
        result?: { summary?: string }
        schedule?: ScheduleSnapshot
        error?: string
      }
      if (json.schedule) setSchedule(json.schedule)
      setSyncNotice(json.ok ? (json.result?.summary || '已完成 LIMS 增量巡检') : (json.error || '未配置 Genius LIMS 凭据'))
    } catch {
      setSyncNotice('巡检请求失败，请检查网络连接')
    } finally {
      setRunningSync(false)
    }
  }

  async function handleAck(projectId: string, alertKey: string) {
    const compositeKey = `${projectId}:${alertKey}`
    setAckingKey(compositeKey)
    setAckedLocal(prev => ({ ...prev, [compositeKey]: true }))
    try {
      await fetch('/api/genius/alerts/ack', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId, alertKeys: [alertKey], staleDaysThreshold }),
      })
    } catch {
      /* 乐观更新保留 */
    } finally {
      setAckingKey(null)
    }
  }

  async function handleAckAll() {
    if (activeAlerts.length === 0) return
    const byProject = new Map<string, string[]>()
    const nextLocal: Record<string, boolean> = {}
    for (const item of activeAlerts) {
      const arr = byProject.get(item.projectId) ?? []
      arr.push(item.alert.alertKey)
      byProject.set(item.projectId, arr)
      nextLocal[`${item.projectId}:${item.alert.alertKey}`] = true
    }
    setAckedLocal(prev => ({ ...prev, ...nextLocal }))
    await Promise.all(
      [...byProject.entries()].map(([projectId, alertKeys]) =>
        fetch('/api/genius/alerts/ack', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ projectId, alertKeys, staleDaysThreshold }),
        }).catch(() => undefined),
      ),
    )
  }

  const highCount = activeAlerts.filter(a => a.alert.severity === 'high').length

  return (
    <div className="te-card overflow-hidden print:hidden">
      {/* 巡检状态顶条 */}
      <div className="te-tray flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-[11.5px]">
          <span
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-medium',
              schedule?.enabled
                ? 'bg-emerald-500/[0.1] text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                : 'bg-black/[0.045] text-muted-foreground dark:bg-white/[0.06]',
            )}
          >
            <Radio className={cn('size-3', schedule?.enabled && 'animate-pulse')} />
            LIMS 自动巡检{schedule?.enabled ? ` · 每 ${schedule.intervalMinutes} 分钟` : ' · 手动模式'}
          </span>
          <span className="font-mono text-[10.5px] tabular-nums text-muted-foreground">
            上次巡检：{fmtRelativeTime(schedule?.lastRunAt)}
          </span>
          {activeAlerts.length > 0 ? (
            <button
              type="button"
              onClick={() => setExpanded(v => !v)}
              className="inline-flex items-center gap-1 rounded-md border border-rose-500/35 bg-rose-500/[0.1] px-2 py-0.5 font-mono text-[10.5px] font-semibold tabular-nums text-rose-700 transition hover:bg-rose-500/[0.16] dark:text-rose-300"
            >
              <BellRing className="size-3" />
              {activeAlerts.length} 条未读 LIMS 预警{highCount > 0 ? `（${highCount} 高危）` : ''}
              <ChevronDown className={cn('size-3 transition-transform', expanded && 'rotate-180')} />
            </button>
          ) : (
            <span className="inline-flex items-center gap-1 font-mono text-[10.5px] text-emerald-700 dark:text-emerald-400">
              <Check className="size-3" />
              无未读 LIMS 增量风险
            </span>
          )}
          {syncNotice && (
            <span className="truncate text-[11px] text-[#3b5bdb] dark:text-[#91a7ff]" title={syncNotice}>
              {syncNotice}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {activeAlerts.length > 1 && (
            <button
              type="button"
              onClick={() => void handleAckAll()}
              className="te-btn-secondary inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-medium text-muted-foreground hover:text-foreground"
            >
              <CheckCheck className="size-3" />
              全部已阅
            </button>
          )}
          <button
            type="button"
            disabled={runningSync}
            onClick={() => void handleRunNow()}
            className="te-btn-secondary inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[11px] font-medium text-foreground disabled:opacity-50"
          >
            {runningSync ? <LoaderCircle className="size-3 animate-spin" /> : <RefreshCw className="size-3" />}
            {runningSync ? '巡检中…' : '立即巡检'}
          </button>
        </div>
      </div>

      {/* 未读增量风险明细列表 */}
      {expanded && activeAlerts.length > 0 && (
        <div className="divide-y divide-black/[0.05] border-t border-black/[0.06] dark:divide-white/[0.05] dark:border-white/[0.06]">
          {activeAlerts.slice(0, 6).map(({ projectId, projectCode, projectName, alert }) => {
            const compositeKey = `${projectId}:${alert.alertKey}`
            return (
              <div
                key={compositeKey}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-xs transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.025]"
              >
                <div className="flex min-w-0 flex-1 items-start gap-2">
                  <AlertTriangle
                    className={cn(
                      'mt-0.5 size-3.5 shrink-0',
                      alert.severity === 'high' ? 'text-rose-500' : 'text-amber-500',
                    )}
                  />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={cn(
                          'rounded border px-1.5 py-0.5 font-mono text-[9.5px] font-semibold',
                          KIND_BADGE_CLS[alert.kind],
                        )}
                      >
                        {GENIUS_ALERT_KIND_LABEL[alert.kind]}
                      </span>
                      <span className="font-mono text-[11px] font-semibold text-foreground">
                        {projectCode}
                      </span>
                      <span className="truncate font-medium text-foreground/90">
                        {projectName}
                      </span>
                      <span className="text-muted-foreground">·</span>
                      <span className="font-medium text-foreground">{alert.title}</span>
                    </div>
                    <p className="mt-0.5 truncate text-[11px] text-muted-foreground" title={alert.detail}>
                      {alert.detail}
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {onSelectProject && (
                    <button
                      type="button"
                      onClick={() => onSelectProject(projectId)}
                      className="inline-flex h-6.5 items-center gap-1 rounded-md border border-[#3b5bdb]/25 bg-[#3b5bdb]/[0.06] px-2 text-[10.5px] font-medium text-[#3b5bdb] transition hover:bg-[#3b5bdb]/[0.12] dark:border-[#748ffc]/30 dark:bg-[#4c6ef5]/[0.14] dark:text-[#91a7ff]"
                    >
                      查看项目
                      <ArrowUpRight className="size-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={ackingKey === compositeKey}
                    onClick={() => void handleAck(projectId, alert.alertKey)}
                    className="inline-flex h-6.5 items-center gap-1 rounded-md border border-border px-2 text-[10.5px] font-medium text-muted-foreground transition hover:bg-muted hover:text-foreground"
                  >
                    <Check className="size-3" />
                    已阅
                  </button>
                </div>
              </div>
            )
          })}
          {activeAlerts.length > 6 && (
            <div className="px-4 py-1.5 text-center font-mono text-[10.5px] text-muted-foreground">
              其余 {activeAlerts.length - 6} 条预警请在项目详情或收件箱中查看
            </div>
          )}
        </div>
      )}
    </div>
  )
}
