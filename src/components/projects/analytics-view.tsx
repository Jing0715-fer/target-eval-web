'use client'

import { useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  Calculator,
  CheckCircle2,
  CloudDownload,
  Download,
  FileText,
  FlaskConical,
  Gauge,
  Grid3X3,
  History,
  Layers,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react'
import {
  PROJECT_STAGES,
  STAGE_MAP,
  classifyProjectBusinessType,
  type ProjectBusinessScope,
} from '@/lib/projects/constants'
import {
  computeProjectRisks,
  type ProjectRiskItem,
  type ProjectRiskKind,
  type RiskInputProject,
} from '@/lib/projects/risk'
import { AuditLogDrawer } from './audit-log-drawer'
import { BeamtimeQueuePanel } from './beamtime-queue-panel'
import { CalibrationDriftPanel } from './calibration-drift-panel'
import { CapacityGanttPanel } from './capacity-gantt-panel'
import { CenterPlaybookMatrix } from './center-playbook-matrix'
import { CenterReportModal } from './center-report-modal'
import { GovernanceCenterDrawer } from './governance-center-drawer'
import { LimsRiskAlertBar } from './lims-risk-alert-bar'
import { MicroscopeRoiPanel } from './microscope-roi-panel'
import { ProposalBudgetDrawer } from './proposal-budget-drawer'
import { cn } from '@/lib/utils'

export interface AnalyticsProjectItem extends RiskInputProject {
  id: string
  code: string
  name: string
  clientOrg: string | null
  owner: string | null
  methodGoal?: string | null
  priority?: string
  startDate: string | null
  deliveredAt: string | null
  geniusServiceId?: string | null
}

const RISK_META: Record<ProjectRiskKind, { label: string; color: string; bar: string }> = {
  overdue: { label: '已超期', color: 'text-red-600 dark:text-red-400', bar: 'bg-red-500/80' },
  blocked: { label: '实验阻塞/失败', color: 'text-rose-600 dark:text-rose-400', bar: 'bg-rose-500/80' },
  stale: { label: '长期停滞', color: 'text-amber-600 dark:text-amber-400', bar: 'bg-amber-500/80' },
  due_soon: { label: '7天内到期', color: 'text-orange-600 dark:text-orange-400', bar: 'bg-orange-500/80' },
  no_eval: { label: '待关联评估', color: 'text-blue-600 dark:text-blue-400', bar: 'bg-blue-500/75' },
}

const RISK_KINDS: ProjectRiskKind[] = ['overdue', 'blocked', 'stale', 'due_soon', 'no_eval']

function classifyMethod(methodGoal: string | null | undefined): string {
  const m = (methodGoal ?? '').trim()
  if (!m) return '未标明路线'
  const lower = m.toLowerCase()
  const hasCryo = /cryo|冷冻|电镜|spa|负染|ns-em/.test(lower)
  const hasXray = /x-ray|xray|晶体|crystal/.test(lower)
  if (hasCryo && hasXray) return 'Cryo-EM / X-ray 双路线'
  if (hasCryo) return 'Cryo-EM 冷冻电镜'
  if (hasXray) return 'X-ray 晶体学'
  if (/表达|纯化|蛋白|purif|express/.test(lower)) return '蛋白表达与纯化'
  return '其他结构路线'
}

export function AnalyticsView({
  projects,
  staleDaysThreshold = 7,
  onSelectProject,
  onFilterStage,
}: {
  projects: AnalyticsProjectItem[]
  staleDaysThreshold?: number
  onSelectProject?: (id: string) => void
  onFilterStage?: (stage: string) => void
}) {
  const [activeTab, setActiveTab] = useState<'overview' | 'playbook' | 'beamtime'>('overview')
  const [businessScope, setBusinessScope] = useState<ProjectBusinessScope>('all')
  const [riskFilter, setRiskFilter] = useState<'all' | ProjectRiskKind>('all')
  const [centerReportOpen, setCenterReportOpen] = useState(false)
  const [auditOpen, setAuditOpen] = useState(false)
  const [governanceOpen, setGovernanceOpen] = useState(false)
  const [budgetOpen, setBudgetOpen] = useState(false)

  const scopeCounts = useMemo(() => {
    let commercial = 0
    let selfDev = 0
    for (const p of projects) {
      if (classifyProjectBusinessType({ geniusMeta: p.geniusMeta, clientOrg: p.clientOrg }) === 'self_developed') {
        selfDev++
      } else {
        commercial++
      }
    }
    return { all: projects.length, commercial, selfDev }
  }, [projects])

  const scopedProjects = useMemo(() => {
    if (businessScope === 'all') return projects
    return projects.filter(
      p => classifyProjectBusinessType({ geniusMeta: p.geniusMeta, clientOrg: p.clientOrg }) === businessScope,
    )
  }, [projects, businessScope])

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
    const byOwner = new Map<string, { total: number; highRisk: number }>()
    const byClient = new Map<string, number>()
    const byRiskKind = new Map<ProjectRiskKind, number>(RISK_KINDS.map(k => [k, 0]))
    const byMethod = new Map<string, { total: number; active: number; delivered: number; days: number[] }>()
    const riskProjects: Array<{ project: AnalyticsProjectItem; risks: ProjectRiskItem[]; score: number }> = []

    for (const p of scopedProjects) {
      byStage.set(p.stage, (byStage.get(p.stage) ?? 0) + 1)

      let cycleDay: number | null = null
      if (p.stage === 'delivered') {
        deliveredCount++
        if (p.startDate && p.deliveredAt) {
          const d = Math.round((Date.parse(p.deliveredAt) - Date.parse(p.startDate)) / (24 * 60 * 60 * 1000))
          if (Number.isFinite(d) && d >= 0 && d < 1000) {
            deliveryDays.push(d)
            cycleDay = d
          }
        }
      } else if (p.stage !== 'paused') {
        activeCount++
      }

      if (p.geniusServiceId) geniusBoundCount++
      if (p.geniusMeta?.businessType === 'self_developed' || p.clientOrg === '内部自研') selfDevCount++
      else commercialCount++

      const risks = computeProjectRisks(p, staleDaysThreshold, now)
      const isHighRisk = risks.some(r => r.severity === 'high')
      if (isHighRisk) highRiskCount++

      for (const r of risks) {
        byRiskKind.set(r.kind, (byRiskKind.get(r.kind) ?? 0) + 1)
      }
      if (risks.length > 0) {
        const score = risks.reduce((acc, r) => acc + (r.severity === 'high' ? 10 : r.severity === 'medium' ? 4 : 1), 0)
        riskProjects.push({ project: p, risks, score })
      }

      const ownerKey = p.owner?.trim() || '未指派'
      const curOwner = byOwner.get(ownerKey) ?? { total: 0, highRisk: 0 }
      curOwner.total++
      if (isHighRisk) curOwner.highRisk++
      byOwner.set(ownerKey, curOwner)

      const clientKey = p.clientOrg?.trim() || '未填客户单位'
      byClient.set(clientKey, (byClient.get(clientKey) ?? 0) + 1)

      const methodKey = classifyMethod(p.methodGoal)
      const curMethod = byMethod.get(methodKey) ?? { total: 0, active: 0, delivered: 0, days: [] }
      curMethod.total++
      if (p.stage === 'delivered') curMethod.delivered++
      else if (p.stage !== 'paused') curMethod.active++
      if (cycleDay !== null) curMethod.days.push(cycleDay)
      byMethod.set(methodKey, curMethod)
    }

    riskProjects.sort((a, b) => b.score - a.score)

    const avgDeliveryDays = deliveryDays.length > 0
      ? Math.round(deliveryDays.reduce((a, b) => a + b, 0) / deliveryDays.length)
      : null

    const methodRows = [...byMethod.entries()]
      .map(([name, m]) => ({
        name,
        total: m.total,
        active: m.active,
        delivered: m.delivered,
        avgDays: m.days.length > 0 ? Math.round(m.days.reduce((a, b) => a + b, 0) / m.days.length) : null,
      }))
      .sort((a, b) => b.total - a.total)

    return {
      total: scopedProjects.length,
      activeCount,
      deliveredCount,
      highRiskCount,
      geniusBoundPct: scopedProjects.length ? Math.round((geniusBoundCount / scopedProjects.length) * 100) : 0,
      selfDevCount,
      commercialCount,
      avgDeliveryDays,
      byStage,
      byRiskKind,
      riskProjects,
      methodRows,
      topOwners: [...byOwner.entries()].sort((a, b) => b[1].total - a[1].total).slice(0, 8),
      topClients: [...byClient.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8),
    }
  }, [scopedProjects, staleDaysThreshold])

  const filteredWatchlist = useMemo(() => {
    const list = riskFilter === 'all'
      ? stats.riskProjects
      : stats.riskProjects.filter(item => item.risks.some(r => r.kind === riskFilter))
    return list.slice(0, 10)
  }, [riskFilter, stats.riskProjects])

  return (
    <div className="space-y-4">
      {/* 顶栏标题与导出 */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black/[0.06] pb-3.5 dark:border-white/[0.07]">
        <div className="flex items-center gap-2.5">
          <span className="flex size-7 items-center justify-center rounded-lg bg-[#3b5bdb]/[0.08] text-[#3b5bdb] dark:bg-[#5c7cfa]/15 dark:text-[#748ffc]">
            <BarChart3 className="size-4" />
          </span>
          <div>
            <h3 className="text-[13.5px] font-semibold tracking-[-0.01em] text-[#111318] dark:text-[#f3f4f6]">
              项目运营统计总览
            </h3>
            <p className="text-[11px] text-[#7b8394] dark:text-[#868e9c]">
              实时统计阶段分布、风险拆解、技术路线交付周期与负责人负荷
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setBudgetOpen(true)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-black/[0.09] bg-white px-2.5 text-[12px] font-medium text-[#374151] transition hover:bg-[#f4f5f8] dark:border-white/[0.1] dark:bg-white/[0.04] dark:text-[#d1d5db] dark:hover:bg-white/[0.08]"
          >
            <Calculator className="size-3.5" />
            报价测算
          </button>
          <button
            type="button"
            onClick={() => setGovernanceOpen(true)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/[0.07] px-2.5 text-[12px] font-medium text-emerald-700 transition hover:bg-emerald-500/[0.14] dark:border-emerald-500/35 dark:bg-emerald-500/15 dark:text-emerald-300 dark:hover:bg-emerald-500/25"
          >
            <ShieldCheck className="size-3.5" />
            安全与治理
          </button>
          <button
            type="button"
            onClick={() => setAuditOpen(true)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-black/[0.09] bg-white px-2.5 text-[12px] font-medium text-[#374151] transition hover:bg-[#f4f5f8] dark:border-white/[0.1] dark:bg-white/[0.04] dark:text-[#d1d5db] dark:hover:bg-white/[0.08]"
          >
            <History className="size-3.5" />
            审计日志
          </button>
          <button
            type="button"
            onClick={() => setCenterReportOpen(true)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#3b5bdb]/30 bg-[#3b5bdb]/[0.07] px-3 text-[12px] font-medium text-[#3b5bdb] transition hover:bg-[#3b5bdb]/[0.13] dark:border-[#5c7cfa]/35 dark:bg-[#5c7cfa]/15 dark:text-[#91a7ff] dark:hover:bg-[#5c7cfa]/25"
          >
            <FileText className="size-3.5" />
            季度 / 年度交付统计
          </button>
          <a
            href="/api/projects/export"
            download
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#18181b] px-3 text-[12px] font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_1px_2px_rgba(16,24,40,0.18)] transition hover:bg-[#27272a] dark:bg-[#4c6ef5] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_1px_3px_rgba(0,0,0,0.5)] dark:hover:bg-[#3b5bdb]"
          >
            <Download className="size-3.5" />
            导出 Excel 台账 (.xlsx)
          </a>
        </div>
      </div>

      {/* Phase 20A：三标签导航 + 商业合作 / 内部自研双视角切换 */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="inline-flex items-center gap-1 rounded-lg bg-[#f3f4f7] p-1 dark:bg-white/[0.05]">
          {(
            [
              { key: 'overview', label: '运营总览', icon: BarChart3 },
              { key: 'playbook', label: '胜率与校准', icon: Grid3X3 },
              { key: 'beamtime', label: '机时与止损', icon: Gauge },
            ] as const
          ).map(tab => {
            const Icon = tab.icon
            const isActive = activeTab === tab.key
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveTab(tab.key)}
                className={cn(
                  'inline-flex h-7 items-center gap-1.5 rounded-md px-3 text-[11.5px] font-medium transition',
                  isActive
                    ? 'bg-white text-[#111318] shadow-[0_1px_2px_rgba(16,24,40,0.08)] dark:bg-[#1e2230] dark:text-[#f8f9fb]'
                    : 'text-[#646b7a] hover:text-[#111318] dark:text-[#98a0b0] dark:hover:text-[#e5e7eb]',
                )}
              >
                <Icon className="size-3.5" />
                {tab.label}
              </button>
            )
          })}
        </div>

        <div className="inline-flex items-center gap-1 rounded-lg border border-black/[0.07] bg-white p-0.5 text-[11px] dark:border-white/[0.08] dark:bg-white/[0.03]">
          {(
            [
              { key: 'all', label: `全部 (${scopeCounts.all})` },
              { key: 'commercial', label: `商业合作 (${scopeCounts.commercial})` },
              { key: 'self_developed', label: `内部自研 (${scopeCounts.selfDev})` },
            ] as Array<{ key: ProjectBusinessScope; label: string }>
          ).map(opt => (
            <button
              key={opt.key}
              type="button"
              onClick={() => setBusinessScope(opt.key)}
              className={cn(
                'rounded-md px-2.5 py-1 font-medium transition',
                businessScope === opt.key
                  ? 'bg-[#18181b] text-white dark:bg-[#4c6ef5]'
                  : 'text-[#646b7a] hover:bg-black/[0.04] dark:text-[#98a0b0] dark:hover:bg-white/[0.06]',
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {activeTab === 'playbook' && (
        <div className="space-y-4">
          {/* Phase 15B：蛋白家族 × 表达宿主 × 去垢剂实测胜率热力图 */}
          <CenterPlaybookMatrix onSelectProject={onSelectProject} businessType={businessScope} />

          {/* Phase 17：评估预测 vs 实测误差校准仪 */}
          <CalibrationDriftPanel onSelectProject={onSelectProject} businessType={businessScope} />
        </div>
      )}

      {activeTab === 'beamtime' && (
        <div className="space-y-4">
          {/* Phase 19：电镜机时止损与资源投入顾问 */}
          <MicroscopeRoiPanel onSelectProject={onSelectProject} businessType={businessScope} />

          {/* Phase 22D：周级电镜机时档期队列与止损转派联动 */}
          <BeamtimeQueuePanel projects={scopedProjects} onSelectProject={onSelectProject} />
        </div>
      )}

      {activeTab === 'overview' && (
        <div className="space-y-4">
          {/* Phase 9C：Genius LIMS 巡检状态条与未读增量风险横幅 */}
          <LimsRiskAlertBar
            projects={scopedProjects}
            staleDaysThreshold={staleDaysThreshold}
            onSelectProject={onSelectProject}
          />

      {/* KPI 4格精密分段摘要条（Linear × Benchling） */}
      <div className="te-card grid grid-cols-2 divide-y divide-black/[0.055] overflow-hidden sm:grid-cols-4 sm:divide-x sm:divide-y-0 dark:divide-white/[0.06]">
        <div className="p-4">
          <div className="flex items-center justify-between text-[11px] font-medium text-[#646b7a] dark:text-[#98a0b0]">
            <span>进行中 / 总项目</span>
            <span className="flex size-6 items-center justify-center rounded-md bg-[#3b5bdb]/[0.08] text-[#3b5bdb] dark:bg-[#5c7cfa]/15 dark:text-[#748ffc]">
              <Layers className="size-3.5" />
            </span>
          </div>
          <div className="mt-2 font-mono text-[26px] leading-none font-semibold tracking-[-0.02em] text-[#111318] tabular-nums dark:text-[#f8f9fb]">
            {stats.activeCount}
            <span className="ml-1.5 text-[12px] font-normal text-[#8b92a2] dark:text-[#6f7785]">/ {stats.total}</span>
          </div>
          <div className="mt-2 text-[10.5px] text-[#8b92a2] dark:text-[#767f8f]">
            商业合作 {stats.commercialCount} · 内部自研 {stats.selfDevCount}
          </div>
        </div>

        <div className="p-4">
          <div className="flex items-center justify-between text-[11px] font-medium text-[#646b7a] dark:text-[#98a0b0]">
            <span>高风险预警</span>
            <span className="flex size-6 items-center justify-center rounded-md bg-rose-500/[0.09] text-rose-600 dark:bg-rose-500/15 dark:text-rose-400">
              <AlertTriangle className="size-3.5" />
            </span>
          </div>
          <div className="mt-2 font-mono text-[26px] leading-none font-semibold tracking-[-0.02em] text-rose-600 tabular-nums dark:text-rose-400">
            {stats.highRiskCount}
          </div>
          <div className="mt-2 text-[10.5px] text-[#8b92a2] dark:text-[#767f8f]">
            含超期、阻塞或停滞（共 {stats.riskProjects.length} 项待关注）
          </div>
        </div>

        <div className="p-4">
          <div className="flex items-center justify-between text-[11px] font-medium text-[#646b7a] dark:text-[#98a0b0]">
            <span>已交付 / 平均周期</span>
            <span className="flex size-6 items-center justify-center rounded-md bg-emerald-500/[0.09] text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400">
              <CheckCircle2 className="size-3.5" />
            </span>
          </div>
          <div className="mt-2 font-mono text-[26px] leading-none font-semibold tracking-[-0.02em] text-[#111318] tabular-nums dark:text-[#f8f9fb]">
            {stats.deliveredCount}
            <span className="ml-2 text-[12px] font-normal text-[#8b92a2] dark:text-[#6f7785]">
              {stats.avgDeliveryDays !== null ? `均 ${stats.avgDeliveryDays} 天` : '—'}
            </span>
          </div>
          <div className="mt-2 text-[10.5px] text-[#8b92a2] dark:text-[#767f8f]">
            按开始日至交付日计算
          </div>
        </div>

        <div className="p-4">
          <div className="flex items-center justify-between text-[11px] font-medium text-[#646b7a] dark:text-[#98a0b0]">
            <span>Genius 联动覆盖</span>
            <span className="flex size-6 items-center justify-center rounded-md bg-teal-500/[0.09] text-teal-600 dark:bg-teal-500/15 dark:text-teal-400">
              <CloudDownload className="size-3.5" />
            </span>
          </div>
          <div className="mt-2 font-mono text-[26px] leading-none font-semibold tracking-[-0.02em] text-[#111318] tabular-nums dark:text-[#f8f9fb]">
            {stats.geniusBoundPct}%
          </div>
          <div className="mt-2 text-[10.5px] text-[#8b92a2] dark:text-[#767f8f]">
            已绑定 Genius LIMS 自动同步
          </div>
        </div>
      </div>

      {/* Phase 9A：产能排期甘特图 & 周度资源负荷热力带 */}
      <CapacityGanttPanel
        projects={scopedProjects}
        staleDaysThreshold={staleDaysThreshold}
        onSelectProject={onSelectProject}
      />

      {/* 风险拆解 & 技术路线分析 */}
      <div className="grid gap-3.5 lg:grid-cols-2">
        {/* 五类风险分布 */}
        <div className="te-card p-4">
          <div className="mb-3 flex items-center justify-between">
            <h4 className="flex items-center gap-1.5 text-[12.5px] font-semibold tracking-[-0.01em] text-[#111318] dark:text-[#f3f4f6]">
              <ShieldAlert className="size-3.5 text-[#7b8394] dark:text-[#868e9c]" />
              运营风险分类拆解
            </h4>
            <span className="text-[10.5px] text-[#8b92a2] dark:text-[#6f7785]">点击类别筛选下方预警清单</span>
          </div>
          <div className="space-y-1">
            {RISK_KINDS.map(kind => {
              const count = stats.byRiskKind.get(kind) ?? 0
              const pct = stats.total ? Math.round((count / stats.total) * 100) : 0
              const meta = RISK_META[kind]
              const active = riskFilter === kind
              return (
                <button
                  key={kind}
                  type="button"
                  onClick={() => setRiskFilter(prev => (prev === kind ? 'all' : kind))}
                  className={cn(
                    'block w-full rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[#f6f7fa] dark:hover:bg-white/[0.035]',
                    active && 'bg-[#3b5bdb]/[0.06] ring-1 ring-[#3b5bdb]/30 dark:bg-[#5c7cfa]/12 dark:ring-[#5c7cfa]/35',
                  )}
                >
                  <div className="flex items-center justify-between text-[11.5px]">
                    <span className={cn('font-medium', meta.color)}>{meta.label}</span>
                    <span className="font-mono text-[11px] tabular-nums text-[#646b7a] dark:text-[#98a0b0]">
                      {count} 项 ({pct}%)
                    </span>
                  </div>
                  <div className="mt-1.5 h-[3px] overflow-hidden rounded-full bg-[#e8eaf0] dark:bg-white/[0.08]">
                    <div
                      className={cn('h-full rounded-full transition-all', meta.bar)}
                      style={{ width: `${count > 0 ? Math.max(4, pct) : 0}%` }}
                    />
                  </div>
                </button>
              )
            })}
          </div>
        </div>

        {/* 技术路线与交付周期 */}
        <div className="te-card p-4">
          <div className="mb-3 flex items-center justify-between">
            <h4 className="flex items-center gap-1.5 text-[12.5px] font-semibold tracking-[-0.01em] text-[#111318] dark:text-[#f3f4f6]">
              <FlaskConical className="size-3.5 text-[#7b8394] dark:text-[#868e9c]" />
              技术路线与交付周期分布
            </h4>
            <span className="text-[10.5px] text-[#8b92a2] dark:text-[#6f7785]">按目标方法自动归类</span>
          </div>
          {stats.methodRows.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted-foreground">暂无项目数据</p>
          ) : (
            <div className="space-y-3">
              {stats.methodRows.map(m => {
                const pct = stats.total ? Math.round((m.total / stats.total) * 100) : 0
                return (
                  <div key={m.name} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[11.5px]">
                      <span className="truncate font-medium text-[#111318] dark:text-[#e5e7eb]">{m.name}</span>
                      <div className="flex shrink-0 items-center gap-2 font-mono text-[10.5px] tabular-nums text-[#646b7a] dark:text-[#98a0b0]">
                        <span>进行 {m.active}</span>
                        <span className="text-emerald-600 dark:text-emerald-400">交付 {m.delivered}</span>
                        <span>{m.avgDays !== null ? `均 ${m.avgDays}天` : '—'}</span>
                      </div>
                    </div>
                    <div className="h-[3px] overflow-hidden rounded-full bg-[#e8eaf0] dark:bg-white/[0.08]">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-[#3b5bdb] to-[#4c6ef5] transition-all dark:from-[#5c7cfa] dark:to-[#748ffc]"
                        style={{ width: `${Math.max(5, pct)}%` }}
                      />
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>

      {/* 高风险 / 待关注项目下钻清单 */}
      {stats.riskProjects.length > 0 && (
        <div className="te-card p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <AlertTriangle className="size-3.5 text-rose-500 dark:text-rose-400" />
              <h4 className="text-[12.5px] font-semibold tracking-[-0.01em] text-[#111318] dark:text-[#f3f4f6]">
                重点关注项目清单（{riskFilter === 'all' ? '全部预警' : RISK_META[riskFilter].label} · Top {filteredWatchlist.length}）
              </h4>
            </div>
            {riskFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setRiskFilter('all')}
                className="text-[11px] font-medium text-[#3b5bdb] hover:underline dark:text-[#748ffc]"
              >
                显示全部预警
              </button>
            )}
          </div>
          {filteredWatchlist.length === 0 ? (
            <p className="py-4 text-center text-xs text-muted-foreground">当前筛选类别下无预警项目</p>
          ) : (
            <div className="overflow-x-auto rounded-lg ring-1 ring-black/[0.06] dark:ring-white/[0.07]">
              <table className="w-full text-left text-[11.5px]">
                <thead className="border-b border-black/[0.06] bg-[#f8f9fb] text-[10.5px] text-[#646b7a] dark:border-white/[0.07] dark:bg-[#11131a] dark:text-[#98a0b0]">
                  <tr>
                    <th className="px-3 py-2 font-medium">项目</th>
                    <th className="px-3 py-2 font-medium">当前阶段</th>
                    <th className="px-3 py-2 font-medium">负责人</th>
                    <th className="px-3 py-2 font-medium">风险项</th>
                    {onSelectProject && <th className="px-3 py-2 text-right font-medium">操作</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.045] dark:divide-white/[0.055]">
                  {filteredWatchlist.map(({ project: p, risks }) => (
                    <tr key={p.id} className="transition-colors hover:bg-[#f6f7fa] dark:hover:bg-white/[0.03]">
                      <td className="px-3 py-2.5">
                        <div className="font-medium text-[#111318] dark:text-[#f3f4f6]">{p.name}</div>
                        <div className="mt-0.5 font-mono text-[10px] text-[#8b92a2] dark:text-[#767f8f]">
                          {p.code}{p.clientOrg ? ` · ${p.clientOrg}` : ''}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <span className="rounded-md bg-[#f2f3f6] px-1.5 py-0.5 text-[10.5px] font-medium text-[#4b5563] ring-1 ring-black/[0.05] dark:bg-white/[0.06] dark:text-[#c9cfd9] dark:ring-white/[0.07]">
                          {STAGE_MAP[p.stage]?.label || p.stage}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-[#4b5563] dark:text-[#c9cfd9]">
                        {p.owner || '未指派'}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-wrap gap-1">
                          {risks.map((r, i) => (
                            <span
                              key={`${r.kind}-${i}`}
                              title={r.detail}
                              className={cn(
                                'rounded-md px-1.5 py-0.5 text-[10px] font-medium',
                                r.severity === 'high'
                                  ? 'bg-rose-500/[0.1] text-rose-700 dark:bg-rose-500/15 dark:text-rose-300'
                                  : r.severity === 'medium'
                                    ? 'bg-amber-500/[0.1] text-amber-700 dark:bg-amber-500/15 dark:text-amber-300'
                                    : 'bg-[#f2f3f6] text-[#4b5563] dark:bg-white/[0.08] dark:text-[#c9cfd9]',
                              )}
                            >
                              {r.label}
                            </span>
                          ))}
                        </div>
                      </td>
                      {onSelectProject && (
                        <td className="whitespace-nowrap px-3 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => onSelectProject(p.id)}
                            className="inline-flex items-center gap-0.5 rounded-md bg-white px-2 py-1 text-[10.5px] font-medium text-[#374151] ring-1 ring-black/[0.08] transition hover:bg-[#f4f5f7] dark:bg-white/[0.04] dark:text-[#d5dae3] dark:ring-white/[0.09] dark:hover:bg-white/[0.08]"
                          >
                            查看 <ArrowUpRight className="size-3" />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 三栏分布 */}
      <div className="grid gap-3.5 lg:grid-cols-3">
        {/* 阶段分布（支持点击下钻） */}
        <div className="te-card p-4">
          <div className="mb-3 flex items-center justify-between">
            <h4 className="text-[12.5px] font-semibold tracking-[-0.01em] text-[#111318] dark:text-[#f3f4f6]">
              各阶段项目分布
            </h4>
            {onFilterStage && <span className="text-[10.5px] text-[#8b92a2] dark:text-[#6f7785]">点击下钻</span>}
          </div>
          <div className="space-y-1.5">
            {PROJECT_STAGES.map(st => {
              const count = stats.byStage.get(st.key) ?? 0
              const pct = stats.total ? Math.round((count / stats.total) * 100) : 0
              return (
                <button
                  key={st.key}
                  type="button"
                  disabled={!onFilterStage || count === 0}
                  onClick={() => onFilterStage?.(st.key)}
                  className={cn(
                    'block w-full space-y-1.5 rounded-lg px-2 py-1.5 text-left transition-colors',
                    onFilterStage && count > 0
                      ? 'cursor-pointer hover:bg-[#f6f7fa] dark:hover:bg-white/[0.035]'
                      : 'cursor-default',
                  )}
                >
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-medium text-[#374151] dark:text-[#d5dae3]">{st.label}</span>
                    <span className="font-mono tabular-nums text-[#7b8394] dark:text-[#868e9c]">
                      {count} ({pct}%)
                    </span>
                  </div>
                  <div className="h-[3px] overflow-hidden rounded-full bg-[#e8eaf0] dark:bg-white/[0.08]">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#3b5bdb] to-[#4c6ef5] dark:from-[#5c7cfa] dark:to-[#748ffc]"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </button>
              )
            })}
          </div>
        </div>

        {/* 负责人 Top 8（含高风险标注） */}
        <div className="te-card p-4">
          <h4 className="mb-3 text-[12.5px] font-semibold tracking-[-0.01em] text-[#111318] dark:text-[#f3f4f6]">
            负责人负荷 Top 8
          </h4>
          <div className="space-y-2.5">
            {stats.topOwners.map(([name, info]) => {
              const pct = stats.total ? Math.round((info.total / stats.total) * 100) : 0
              return (
                <div key={name} className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="truncate font-medium text-[#374151] dark:text-[#d5dae3]">{name}</span>
                    <span className="flex shrink-0 items-center gap-1.5 font-mono tabular-nums text-[#7b8394] dark:text-[#868e9c]">
                      {info.highRisk > 0 && (
                        <span className="rounded-md bg-rose-500/[0.1] px-1.5 py-0.5 text-[9.5px] font-medium text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">
                          {info.highRisk} 高风险
                        </span>
                      )}
                      {info.total}
                    </span>
                  </div>
                  <div className="h-[3px] overflow-hidden rounded-full bg-[#e8eaf0] dark:bg-white/[0.08]">
                    <div
                      className="h-full rounded-full bg-emerald-600/85 dark:bg-emerald-400/85"
                      style={{ width: `${Math.max(6, pct)}%` }}
                    />
                  </div>
                </div>
              )
            })}
          </div>
        </div>

        {/* 客户单位 Top 8 */}
        <div className="te-card p-4">
          <h4 className="mb-3 text-[12.5px] font-semibold tracking-[-0.01em] text-[#111318] dark:text-[#f3f4f6]">
            客户 / 合作单位 Top 8
          </h4>
          <div className="space-y-2.5">
            {stats.topClients.map(([name, count]) => {
              const pct = stats.total ? Math.round((count / stats.total) * 100) : 0
              return (
                <div key={name} className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="truncate font-medium text-[#374151] dark:text-[#d5dae3]">{name}</span>
                    <span className="font-mono tabular-nums text-[#7b8394] dark:text-[#868e9c]">{count}</span>
                  </div>
                  <div className="h-[3px] overflow-hidden rounded-full bg-[#e8eaf0] dark:bg-white/[0.08]">
                    <div
                      className="h-full rounded-full bg-slate-600/80 dark:bg-slate-400/75"
                      style={{ width: `${Math.max(6, pct)}%` }}
                    />
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </div>
        </div>
      )}

      <CenterReportModal
        open={centerReportOpen}
        onClose={() => setCenterReportOpen(false)}
      />
      <AuditLogDrawer
        open={auditOpen}
        onClose={() => setAuditOpen(false)}
        onSelectProject={onSelectProject}
      />
      <GovernanceCenterDrawer
        open={governanceOpen}
        onClose={() => setGovernanceOpen(false)}
        onSelectProject={onSelectProject}
      />
      <ProposalBudgetDrawer
        open={budgetOpen}
        onClose={() => setBudgetOpen(false)}
      />
    </div>
  )
}
