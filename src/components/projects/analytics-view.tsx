'use client'

import { useMemo } from 'react'
import { AlertTriangle, BarChart3, CheckCircle2, CloudDownload, Download, Layers } from 'lucide-react'
import { PROJECT_STAGES } from '@/lib/projects/constants'
import { computeProjectRisks, type RiskInputProject } from '@/lib/projects/risk'

export interface AnalyticsProjectItem extends RiskInputProject {
  id: string
  code: string
  name: string
  clientOrg: string | null
  owner: string | null
  startDate: string | null
  deliveredAt: string | null
  geniusServiceId?: string | null
}

export function AnalyticsView({
  projects,
  staleDaysThreshold = 7,
}: {
  projects: AnalyticsProjectItem[]
  staleDaysThreshold?: number
}) {
  const stats = useMemo(() => {
    const now = Date.now()
    let activeCount = 0
    let deliveredCount = 0
    let highRiskCount = 0
    let geniusBoundCount = 0
    let selfDevCount = 0
    let commercialCount = 0
    const deliveryDays: number[] = []

    const byStage = new Map<string, number>()
    const byOwner = new Map<string, number>()
    const byClient = new Map<string, number>()

    for (const p of projects) {
      byStage.set(p.stage, (byStage.get(p.stage) ?? 0) + 1)
      if (p.stage === 'delivered') {
        deliveredCount++
        if (p.startDate && p.deliveredAt) {
          const d = Math.round((Date.parse(p.deliveredAt) - Date.parse(p.startDate)) / (24 * 60 * 60 * 1000))
          if (Number.isFinite(d) && d >= 0 && d < 1000) deliveryDays.push(d)
        }
      } else if (p.stage !== 'paused') {
        activeCount++
      }
      if (p.geniusServiceId) geniusBoundCount++
      if (p.geniusMeta?.businessType === 'self_developed' || p.clientOrg === '内部自研') selfDevCount++
      else commercialCount++

      const risks = computeProjectRisks(p, staleDaysThreshold, now)
      if (risks.some(r => r.severity === 'high')) highRiskCount++

      const ownerKey = p.owner?.trim() || '未指派'
      byOwner.set(ownerKey, (byOwner.get(ownerKey) ?? 0) + 1)
      const clientKey = p.clientOrg?.trim() || '未填客户单位'
      byClient.set(clientKey, (byClient.get(clientKey) ?? 0) + 1)
    }

    const avgDeliveryDays = deliveryDays.length > 0
      ? Math.round(deliveryDays.reduce((a, b) => a + b, 0) / deliveryDays.length)
      : null

    return {
      total: projects.length,
      activeCount,
      deliveredCount,
      highRiskCount,
      geniusBoundPct: projects.length ? Math.round((geniusBoundCount / projects.length) * 100) : 0,
      selfDevCount,
      commercialCount,
      avgDeliveryDays,
      byStage,
      topOwners: [...byOwner.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8),
      topClients: [...byClient.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8),
    }
  }, [projects, staleDaysThreshold])

  return (
    <div className="space-y-4">
      {/* 顶栏操作与导出 */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-4 py-3">
        <div className="flex items-center gap-2">
          <BarChart3 className="size-4 text-primary" />
          <div>
            <h3 className="text-xs font-semibold">项目运营统计总览</h3>
            <p className="text-[11px] text-muted-foreground">
              实时统计阶段分布、商业/自研占比、负责人负荷、客户分布与风险项，支持一键导出多 Sheet Excel 台账
            </p>
          </div>
        </div>
        <a
          href="/api/projects/export"
          download
          className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90"
        >
          <Download className="size-3.5" />
          导出 Excel 台账 (.xlsx)
        </a>
      </div>

      {/* KPI 卡片 */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-border bg-card p-3.5">
          <div className="flex items-center justify-between text-[11px] text-muted-foreground">
            <span>进行中 / 总项目</span>
            <Layers className="size-3.5 text-primary" />
          </div>
          <div className="mt-1.5 text-xl font-bold">
            {stats.activeCount} <span className="text-xs font-normal text-muted-foreground">/ {stats.total}</span>
          </div>
          <div className="mt-1 text-[10px] text-muted-foreground">
            商业合作 {stats.commercialCount} · 内部自研 {stats.selfDevCount}
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card p-3.5">
          <div className="flex items-center justify-between text-[11px] text-muted-foreground">
            <span>高风险预警</span>
            <AlertTriangle className="size-3.5 text-red-500" />
          </div>
          <div className="mt-1.5 text-xl font-bold text-red-600 dark:text-red-400">
            {stats.highRiskCount}
          </div>
          <div className="mt-1 text-[10px] text-muted-foreground">
            含超期、实验阻塞或严重停滞
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card p-3.5">
          <div className="flex items-center justify-between text-[11px] text-muted-foreground">
            <span>已交付 / 平均周期</span>
            <CheckCircle2 className="size-3.5 text-emerald-600" />
          </div>
          <div className="mt-1.5 text-xl font-bold text-emerald-600 dark:text-emerald-400">
            {stats.deliveredCount}
            <span className="ml-2 text-xs font-normal text-muted-foreground">
              {stats.avgDeliveryDays !== null ? `均 ${stats.avgDeliveryDays} 天` : '—'}
            </span>
          </div>
          <div className="mt-1 text-[10px] text-muted-foreground">
            按开始日至交付日计算
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card p-3.5">
          <div className="flex items-center justify-between text-[11px] text-muted-foreground">
            <span>Genius 联动覆盖</span>
            <CloudDownload className="size-3.5 text-primary" />
          </div>
          <div className="mt-1.5 text-xl font-bold">{stats.geniusBoundPct}%</div>
          <div className="mt-1 text-[10px] text-muted-foreground">
            已绑定 Genius LIMS 自动同步
          </div>
        </div>
      </div>

      {/* 三栏分布 */}
      <div className="grid gap-3 lg:grid-cols-3">
        {/* 阶段分布 */}
        <div className="rounded-xl border border-border bg-card p-4">
          <h4 className="mb-3 text-xs font-semibold">各阶段项目分布</h4>
          <div className="space-y-2">
            {PROJECT_STAGES.map(st => {
              const count = stats.byStage.get(st.key) ?? 0
              const pct = stats.total ? Math.round((count / stats.total) * 100) : 0
              return (
                <div key={st.key} className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span>{st.label}</span>
                    <span className="font-mono text-muted-foreground">{count} ({pct}%)</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                    <div className="h-full rounded-full bg-primary/70" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              )
            })}
          </div>
        </div>

        {/* 负责人 Top 8 */}
        <div className="rounded-xl border border-border bg-card p-4">
          <h4 className="mb-3 text-xs font-semibold">负责人项目数 Top 8</h4>
          <div className="space-y-2">
            {stats.topOwners.map(([name, count]) => {
              const pct = stats.total ? Math.round((count / stats.total) * 100) : 0
              return (
                <div key={name} className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="truncate">{name}</span>
                    <span className="font-mono text-muted-foreground">{count}</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                    <div className="h-full rounded-full bg-emerald-500/70" style={{ width: `${Math.max(6, pct)}%` }} />
                  </div>
                </div>
              )
            })}
          </div>
        </div>

        {/* 客户单位 Top 8 */}
        <div className="rounded-xl border border-border bg-card p-4">
          <h4 className="mb-3 text-xs font-semibold">客户 / 合作单位 Top 8</h4>
          <div className="space-y-2">
            {stats.topClients.map(([name, count]) => {
              const pct = stats.total ? Math.round((count / stats.total) * 100) : 0
              return (
                <div key={name} className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="truncate">{name}</span>
                    <span className="font-mono text-muted-foreground">{count}</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                    <div className="h-full rounded-full bg-blue-500/70" style={{ width: `${Math.max(6, pct)}%` }} />
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}
