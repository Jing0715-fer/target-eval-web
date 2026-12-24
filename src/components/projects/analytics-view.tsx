'use client'

import { useMemo, useState } from 'react'
import {
  BarChart3,
  Calculator,
  Download,
  FileText,
  Gauge,
  Grid3X3,
  History,
  ShieldCheck,
} from 'lucide-react'
import {
  classifyProjectBusinessType,
  type ProjectBusinessScope,
} from '@/lib/projects/constants'
import type { RiskInputProject } from '@/lib/projects/risk'
import { cn } from '@/lib/utils'
import { AnalyticsOverviewTab } from './analytics-overview-tab'
import { AuditLogDrawer } from './audit-log-drawer'
import { BeamtimeQueuePanel } from './beamtime-queue-panel'
import { CalibrationDriftPanel } from './calibration-drift-panel'
import { CenterPlaybookMatrix } from './center-playbook-matrix'
import { CenterReportModal } from './center-report-modal'
import { GovernanceCenterDrawer } from './governance-center-drawer'
import { MicroscopeRoiPanel } from './microscope-roi-panel'
import { ProposalBudgetDrawer } from './proposal-budget-drawer'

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
        <AnalyticsOverviewTab
          projects={scopedProjects}
          staleDaysThreshold={staleDaysThreshold}
          onSelectProject={onSelectProject}
          onFilterStage={onFilterStage}
        />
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
