'use client'

import { useCallback, useEffect, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  Check,
  CloudDownload,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  Globe,
  LoaderCircle,
  Printer,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { getLlmEngineOverride } from '@/components/eval/api'
import { LEAD_SOURCES, PRIORITY_OPTIONS, PROJECT_STAGES } from '@/lib/projects/constants'
import type {
  GeniusExperimentProjectSummary,
  GeniusLeadSummary,
} from '@/lib/genius/client'
import {
  mapGeniusExperimentToFormValues,
  mapGeniusLeadToFormValues,
  type GeniusPrefillFormValues,
} from '@/lib/genius/lead-prefill'

export interface ProjectFormValues {
  name: string
  clientOrg: string
  clientContact: string
  owner: string
  methodGoal: string
  priority: string
  stage: string
  targetIds: string
  startDate: string
  dueDate: string
  geniusCode: string
  summary: string
  bdOwner?: string
  leadSource?: string
  estimatedBudget?: string
  winProbability?: string
  nextFollowUpAt?: string
  leadNotes?: string
}

export function ProjectFormModal({
  open,
  mode,
  initial,
  submitting,
  onClose,
  onSubmit,
  onOpenGeniusConfig,
}: {
  open: boolean
  mode: 'create' | 'edit'
  initial?: Partial<ProjectFormValues>
  submitting: boolean
  onClose: () => void
  onSubmit: (values: ProjectFormValues) => Promise<void>
  onOpenGeniusConfig?: () => void
}) {
  const [name, setName] = useState('')
  const [clientOrg, setClientOrg] = useState('')
  const [clientContact, setClientContact] = useState('')
  const [owner, setOwner] = useState('')
  const [methodGoal, setMethodGoal] = useState('Cryo-EM')
  const [priority, setPriority] = useState('normal')
  const [stage, setStage] = useState('evaluating')
  const [targetIds, setTargetIds] = useState('')
  const [startDate, setStartDate] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [geniusCode, setGeniusCode] = useState('')
  const [summary, setSummary] = useState('')
  const [bdOwner, setBdOwner] = useState('')
  const [leadSource, setLeadSource] = useState('')
  const [estimatedBudget, setEstimatedBudget] = useState('')
  const [winProbability, setWinProbability] = useState('50')
  const [nextFollowUpAt, setNextFollowUpAt] = useState('')
  const [leadNotes, setLeadNotes] = useState('')

  // Genius 在线检索与一键预填状态
  const [geniusPickerOpen, setGeniusPickerOpen] = useState(false)
  const [geniusSource, setGeniusSource] = useState<'leads' | 'experiment_projects'>('leads')
  const [geniusQuery, setGeniusQuery] = useState('')
  const [geniusLoading, setGeniusLoading] = useState(false)
  const [geniusError, setGeniusError] = useState<string | null>(null)
  const [geniusNeedConfig, setGeniusNeedConfig] = useState(false)
  const [geniusLeads, setGeniusLeads] = useState<GeniusLeadSummary[]>([])
  const [geniusProjects, setGeniusProjects] = useState<GeniusExperimentProjectSummary[]>([])
  const [syncedFromLabel, setSyncedFromLabel] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setName(initial?.name ?? '')
    setClientOrg(initial?.clientOrg ?? '')
    setClientContact(initial?.clientContact ?? '')
    setOwner(initial?.owner ?? '')
    setMethodGoal(initial?.methodGoal ?? 'Cryo-EM')
    setPriority(initial?.priority ?? 'normal')
    setStage(initial?.stage ?? 'lead')
    setTargetIds(initial?.targetIds ?? '')
    setStartDate(initial?.startDate ?? new Date().toISOString().slice(0, 10))
    setDueDate(initial?.dueDate ?? '')
    setGeniusCode(initial?.geniusCode ?? '')
    setSummary(initial?.summary ?? '')
    setBdOwner(initial?.bdOwner ?? '')
    setLeadSource(initial?.leadSource ?? '')
    setEstimatedBudget(initial?.estimatedBudget ?? '')
    setWinProbability(initial?.winProbability ?? '50')
    setNextFollowUpAt(initial?.nextFollowUpAt ?? '')
    setLeadNotes(initial?.leadNotes ?? '')
    setGeniusPickerOpen(false)
    setGeniusSource('leads')
    setGeniusQuery('')
    setGeniusError(null)
    setGeniusNeedConfig(false)
    setSyncedFromLabel(null)
  }, [open, initial])

  const fetchGeniusRecords = useCallback(
    async (source: 'leads' | 'experiment_projects', queryText: string) => {
      setGeniusLoading(true)
      setGeniusError(null)
      setGeniusNeedConfig(false)
      try {
        const params = new URLSearchParams({
          type: source,
          page: '1',
          size: '20',
        })
        if (queryText.trim()) params.set('q', queryText.trim())
        const res = await fetch(`/api/genius/sync?${params.toString()}`)
        const data = await res.json()
        if (!res.ok || !data.ok) {
          if (data?.needConfig) setGeniusNeedConfig(true)
          setGeniusError(data?.error || '拉取 Genius 信息失败')
          if (source === 'leads') setGeniusLeads([])
          else setGeniusProjects([])
          return
        }
        if (source === 'leads') {
          setGeniusLeads(Array.isArray(data.items) ? data.items : [])
        } else {
          setGeniusProjects(Array.isArray(data.items) ? data.items : [])
        }
      } catch (e) {
        setGeniusError(e instanceof Error ? e.message : '网络异常，无法连接 Genius 接口')
      } finally {
        setGeniusLoading(false)
      }
    },
    [],
  )

  const applyPrefill = useCallback((mapped: GeniusPrefillFormValues, label: string) => {
    setName(mapped.name)
    setClientOrg(mapped.clientOrg)
    setClientContact(mapped.clientContact)
    if (mapped.owner) setOwner(mapped.owner)
    if (mapped.methodGoal) setMethodGoal(mapped.methodGoal)
    setPriority(mapped.priority)
    setStage(mapped.stage)
    setTargetIds(mapped.targetIds)
    if (mapped.startDate) setStartDate(mapped.startDate)
    if (mapped.dueDate) setDueDate(mapped.dueDate)
    if (mapped.geniusCode) setGeniusCode(mapped.geniusCode)
    setSummary(mapped.summary)
    setBdOwner(mapped.bdOwner)
    setLeadSource(mapped.leadSource)
    if (mapped.estimatedBudget) setEstimatedBudget(mapped.estimatedBudget)
    if (mapped.winProbability) setWinProbability(mapped.winProbability)
    if (mapped.nextFollowUpAt) setNextFollowUpAt(mapped.nextFollowUpAt)
    setLeadNotes(mapped.leadNotes)
    setSyncedFromLabel(label)
    setGeniusPickerOpen(false)
  }, [])

  const handleToggleGeniusPicker = () => {
    const nextOpen = !geniusPickerOpen
    setGeniusPickerOpen(nextOpen)
    if (nextOpen) {
      void fetchGeniusRecords(geniusSource, geniusQuery)
    }
  }

  if (!open) return null

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]">
      <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-xl border border-border bg-background p-5 shadow-2xl">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold">
              {mode === 'edit' ? '编辑项目 / 线索档案' : stage === 'lead' ? '新建意向线索' : '新建结构解析项目'}
            </h3>
            <p className="text-[11px] text-muted-foreground">
              {mode === 'edit'
                ? '修改保存后将自动同步更新知识库项目档案'
                : '从意向线索、靶点评估到实验执行与交付全生命周期追踪，并自动同步知识库'}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={handleToggleGeniusPicker}
              className={cn(
                'inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition-colors',
                geniusPickerOpen
                  ? 'border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300'
                  : 'border-border bg-background text-foreground hover:bg-accent',
              )}
            >
              <CloudDownload className="size-3.5" />
              从 Genius 同步信息
            </button>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>

        {syncedFromLabel && (
          <div className="mb-3 flex items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 text-[11px] text-emerald-700 dark:text-emerald-300">
            <div className="flex items-center gap-1.5 min-w-0">
              <Check className="size-3.5 shrink-0" />
              <span className="truncate">已从 Genius 同步并预填：{syncedFromLabel}（可继续微调后保存）</span>
            </div>
            <button
              type="button"
              onClick={() => setSyncedFromLabel(null)}
              className="shrink-0 text-emerald-700/70 hover:text-emerald-700 dark:text-emerald-300/70"
            >
              <X className="size-3" />
            </button>
          </div>
        )}

        {geniusPickerOpen && (
          <div className="mb-4 rounded-lg border border-sky-500/30 bg-sky-500/[0.04] p-3 text-xs">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-md border border-border bg-background p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => {
                    setGeniusSource('leads')
                    void fetchGeniusRecords('leads', geniusQuery)
                  }}
                  className={cn(
                    'rounded px-2 py-1 font-medium transition-colors',
                    geniusSource === 'leads'
                      ? 'bg-sky-600 text-white'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  CRM 意向线索
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setGeniusSource('experiment_projects')
                    void fetchGeniusRecords('experiment_projects', geniusQuery)
                  }}
                  className={cn(
                    'rounded px-2 py-1 font-medium transition-colors',
                    geniusSource === 'experiment_projects'
                      ? 'bg-sky-600 text-white'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  Genius 研发项目
                </button>
              </div>
              <button
                type="button"
                disabled={geniusLoading}
                onClick={() => void fetchGeniusRecords(geniusSource, geniusQuery)}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-background px-2 text-[11px] hover:bg-accent disabled:opacity-50"
              >
                <RefreshCw className={cn('size-3', geniusLoading && 'animate-spin')} />
                刷新
              </button>
            </div>

            <div className="mb-2.5 flex items-center gap-1.5">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <input
                  value={geniusQuery}
                  onChange={e => setGeniusQuery(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      void fetchGeniusRecords(geniusSource, geniusQuery)
                    }
                  }}
                  placeholder={
                    geniusSource === 'leads'
                      ? '搜索客户单位、联系人、UniProt 或服务类型…'
                      : '搜索项目编号、项目名称、客户或科学家…'
                  }
                  className="h-7 w-full rounded-md border border-border bg-background pl-7 pr-2 text-[11px] outline-none focus:ring-2 focus:ring-sky-500/30"
                />
              </div>
              <button
                type="button"
                disabled={geniusLoading}
                onClick={() => void fetchGeniusRecords(geniusSource, geniusQuery)}
                className="h-7 rounded-md bg-sky-600 px-2.5 text-[11px] font-medium text-white hover:bg-sky-700 disabled:opacity-50"
              >
                搜索
              </button>
            </div>

            {geniusError && (
              <div className="mb-2 flex items-center justify-between gap-2 rounded-md border border-rose-500/30 bg-rose-500/5 px-2.5 py-2 text-[11px] text-rose-700 dark:text-rose-300">
                <span>{geniusError}</span>
                {geniusNeedConfig && onOpenGeniusConfig && (
                  <button
                    type="button"
                    onClick={onOpenGeniusConfig}
                    className="shrink-0 rounded bg-rose-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-rose-700"
                  >
                    前往配置 Genius
                  </button>
                )}
              </div>
            )}

            <div className="max-h-56 space-y-1.5 overflow-y-auto pr-0.5">
              {geniusLoading ? (
                <div className="flex items-center justify-center gap-1.5 py-6 text-[11px] text-muted-foreground">
                  <LoaderCircle className="size-3.5 animate-spin" />
                  正在从 Genius 拉取{geniusSource === 'leads' ? ' CRM 意向线索' : '研发项目'}…
                </div>
              ) : geniusSource === 'leads' ? (
                geniusLeads.length === 0 ? (
                  <div className="py-5 text-center text-[11px] text-muted-foreground">
                    暂无匹配的 Genius CRM 意向线索
                  </div>
                ) : (
                  geniusLeads.map(lead => (
                    <div
                      key={lead.leadId}
                      className="flex items-start justify-between gap-2 rounded-md border border-border bg-background p-2 transition-colors hover:border-sky-500/40"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium text-foreground">
                            {lead.organization || '未命名客户'}
                          </span>
                          {lead.contactName && (
                            <span className="text-[11px] text-muted-foreground">
                              · {lead.contactName}
                            </span>
                          )}
                          {lead.statusName && (
                            <span
                              className={cn(
                                'rounded px-1.5 py-0.5 text-[10px] font-medium',
                                lead.isWon
                                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                  : 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
                              )}
                            >
                              {lead.statusName}
                            </span>
                          )}
                          {lead.hasEvalForm && (
                            <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-medium text-sky-700 dark:text-sky-300">
                              含 .docx 评估表
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
                          {lead.owners.length > 0 && <span>BD：{lead.owners.join('、')}</span>}
                          {lead.services.length > 0 && (
                            <span>· 服务：{lead.services.slice(0, 3).join(' / ')}</span>
                          )}
                          {lead.uniprots.length > 0 && (
                            <span className="font-mono text-sky-700 dark:text-sky-300">
                              · UniProt: {lead.uniprots.slice(0, 4).join(', ')}
                            </span>
                          )}
                        </div>
                        {(lead.feasibilityExcerpt || lead.remark) && (
                          <p className="line-clamp-2 text-[10px] text-muted-foreground">
                            {lead.feasibilityExcerpt || lead.remark}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          applyPrefill(
                            mapGeniusLeadToFormValues(lead, stage),
                            `${lead.organization || lead.leadId}${lead.uniprots[0] ? ` · ${lead.uniprots[0]}` : ''}`,
                          )
                        }
                        className="shrink-0 rounded-md bg-sky-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-sky-700"
                      >
                        一键填入
                      </button>
                    </div>
                  ))
                )
              ) : geniusProjects.length === 0 ? (
                <div className="py-5 text-center text-[11px] text-muted-foreground">
                  暂无匹配的 Genius 研发项目
                </div>
              ) : (
                geniusProjects.map(proj => (
                  <div
                    key={proj.id}
                    className="flex items-start justify-between gap-2 rounded-md border border-border bg-background p-2 transition-colors hover:border-sky-500/40"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-[10px] text-sky-700 dark:text-sky-300">
                          {proj.code}
                        </span>
                        <span className="font-medium text-foreground">{proj.name}</span>
                        {proj.status && (
                          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                            {proj.status}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
                        {proj.customerOrg && <span>客户：{proj.customerOrg}</span>}
                        {proj.scientistNames.length > 0 && (
                          <span>· 科学家：{proj.scientistNames.slice(0, 2).join('、')}</span>
                        )}
                        {proj.primaryTarget?.uniprotId && (
                          <span className="font-mono text-sky-700 dark:text-sky-300">
                            · UniProt: {proj.primaryTarget.uniprotId}
                          </span>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        applyPrefill(
                          mapGeniusExperimentToFormValues(proj, stage),
                          `${proj.code} · ${proj.name}`,
                        )
                      }
                      className="shrink-0 rounded-md bg-sky-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-sky-700"
                    >
                      一键填入
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        <form
          onSubmit={e => {
            e.preventDefault()
            if (!name.trim() || submitting) return
            void onSubmit({
              name,
              clientOrg,
              clientContact,
              owner,
              methodGoal,
              priority,
              stage,
              targetIds,
              startDate,
              dueDate,
              geniusCode,
              summary,
              bdOwner,
              leadSource,
              estimatedBudget,
              winProbability,
              nextFollowUpAt,
              leadNotes,
            })
          }}
          className="space-y-3 text-xs"
        >
          <div>
            <label className="mb-1 block font-medium">项目名称 *</label>
            <input
              value={name}
              onChange={e => setName(e.target.value)}
              required
              placeholder="如：EGFR 激酶域 Cryo-EM 复合物结构解析"
              className="h-8 w-full rounded-md border border-border bg-background px-2.5 outline-none focus:ring-2 focus:ring-ring/30"
            />
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block font-medium">客户 / 合作单位</label>
              <input
                value={clientOrg}
                onChange={e => setClientOrg(e.target.value)}
                placeholder="如：南方医科大学第三附属医院"
                className="h-8 w-full rounded-md border border-border bg-background px-2.5 outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium">客户联系人</label>
              <input
                value={clientContact}
                onChange={e => setClientContact(e.target.value)}
                placeholder="如：王老师"
                className="h-8 w-full rounded-md border border-border bg-background px-2.5 outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium">内部负责人</label>
              <input
                value={owner}
                onChange={e => setOwner(e.target.value)}
                placeholder="如：张博士"
                className="h-8 w-full rounded-md border border-border bg-background px-2.5 outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium">目标技术路线</label>
              <select
                value={methodGoal}
                onChange={e => setMethodGoal(e.target.value)}
                className="h-8 w-full rounded-md border border-border bg-background px-2 outline-none"
              >
                <option value="Cryo-EM">Cryo-EM（冷冻电镜）</option>
                <option value="X-ray">X-ray（晶体学）</option>
                <option value="Cryo-EM / X-ray">Cryo-EM / X-ray 双路线</option>
                <option value="NMR">NMR</option>
                <option value="Protein Production">仅蛋白表达纯化</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium">优先级</label>
              <select
                value={priority}
                onChange={e => setPriority(e.target.value)}
                className="h-8 w-full rounded-md border border-border bg-background px-2 outline-none"
              >
                {PRIORITY_OPTIONS.map(p => (
                  <option key={p.key} value={p.key}>{p.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium">当前阶段</label>
              <select
                value={stage}
                onChange={e => setStage(e.target.value)}
                className="h-8 w-full rounded-md border border-border bg-background px-2 outline-none"
              >
                {PROJECT_STAGES.map(s => (
                  <option key={s.key} value={s.key}>{s.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium">立项日期</label>
              <input
                type="date"
                value={startDate}
                onChange={e => setStartDate(e.target.value)}
                className="h-8 w-full rounded-md border border-border bg-background px-2.5 outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium">目标交付日期</label>
              <input
                type="date"
                value={dueDate}
                onChange={e => setDueDate(e.target.value)}
                className="h-8 w-full rounded-md border border-border bg-background px-2.5 outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block font-medium">关联靶点 UniProt ID（逗号分隔）</label>
              <input
                value={targetIds}
                onChange={e => setTargetIds(e.target.value)}
                placeholder="如：P00533, Q9Y6K9"
                className="h-8 w-full rounded-md border border-border bg-background px-2.5 font-mono outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium">Genius LIMS 编号（选填，便于自动对接）</label>
              <input
                value={geniusCode}
                onChange={e => setGeniusCode(e.target.value)}
                placeholder="如：GN-2026-018 或合同号"
                className="h-8 w-full rounded-md border border-border bg-background px-2.5 font-mono outline-none"
              />
            </div>
          </div>

          {/* 意向线索 / 商机跟进区块 */}
          {(stage === 'lead' || stage === 'evaluating' || bdOwner || estimatedBudget || leadSource || nextFollowUpAt) && (
            <div className="space-y-2.5 rounded-lg border border-amber-500/30 bg-amber-500/[0.04] p-3">
              <div className="flex items-center justify-between text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                <span>意向线索与商机跟进</span>
                <span className="font-mono text-[10px] font-normal text-muted-foreground">可随时一键发起评估或转立项</span>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-[11px] font-medium">BD / 跟进人</label>
                  <input
                    value={bdOwner}
                    onChange={e => setBdOwner(e.target.value)}
                    placeholder="如：林致远"
                    className="h-8 w-full rounded-md border border-border bg-background px-2 outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium">线索来源</label>
                  <select
                    value={leadSource}
                    onChange={e => setLeadSource(e.target.value)}
                    className="h-8 w-full rounded-md border border-border bg-background px-2 outline-none"
                  >
                    <option value="">请选择来源</option>
                    {LEAD_SOURCES.map(src => (
                      <option key={src} value={src}>{src}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium">预计预算 / 合同额</label>
                  <input
                    value={estimatedBudget}
                    onChange={e => setEstimatedBudget(e.target.value)}
                    placeholder="如：¥380,000"
                    className="h-8 w-full rounded-md border border-border bg-background px-2 font-mono outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium">意向概率 ({winProbability || 0}%)</label>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={Number(winProbability) || 0}
                    onChange={e => setWinProbability(e.target.value)}
                    className="mt-1.5 w-full accent-primary"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-[11px] font-medium">下次跟进日期</label>
                  <input
                    type="date"
                    value={nextFollowUpAt}
                    onChange={e => setNextFollowUpAt(e.target.value)}
                    className="h-8 w-full rounded-md border border-border bg-background px-2 outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium">线索需求纪要</label>
                <input
                  value={leadNotes}
                  onChange={e => setLeadNotes(e.target.value)}
                  placeholder="客户关注点、样品准备进度、竞争/报价备注…"
                  className="h-8 w-full rounded-md border border-border bg-background px-2.5 outline-none"
                />
              </div>
            </div>
          )}

          <div>
            <label className="mb-1 block font-medium">项目背景与交付目标</label>
            <textarea
              value={summary}
              onChange={e => setSummary(e.target.value)}
              rows={3}
              placeholder="简述目标复合物/配体、分辨率预期、关键风险及交付标准…"
              className="w-full rounded-md border border-border bg-background p-2.5 outline-none"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="h-8 rounded-lg border border-border px-3 text-xs font-medium text-muted-foreground hover:bg-accent"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
            >
              {submitting && <LoaderCircle className="size-3.5 animate-spin" />}
              {mode === 'edit' ? '保存修改并同步知识库' : '创建并同步知识库'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export function ProjectReportModal({
  open,
  projectId,
  projectCode,
  projectName,
  onClose,
  onPublished,
}: {
  open: boolean
  projectId: string | null
  projectCode: string
  projectName: string
  onClose: () => void
  onPublished?: () => void
}) {
  const [tabMode, setTabMode] = useState<'client_weekly' | 'internal' | 'diagnosis'>('client_weekly')
  const [rangeDays, setRangeDays] = useState<7 | 14 | 30 | 0>(7)
  const [sanitizeForClient, setSanitizeForClient] = useState(true)
  const [nextPlanNote, setNextPlanNote] = useState('')
  const [periodLabel, setPeriodLabel] = useState('')
  const [markdown, setMarkdown] = useState('')
  const [loading, setLoading] = useState(false)
  const [aiLoading, setAiLoading] = useState<'weekly' | 'diagnosis' | null>(null)
  const [publishing, setPublishing] = useState(false)
  const [publishedMsg, setPublishedMsg] = useState<string | null>(null)
  const [exportingHtml, setExportingHtml] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [viewRaw, setViewRaw] = useState(false)
  const [copied, setCopied] = useState(false)
  const [reportLabel, setReportLabel] = useState('客户进展周报（融合构建体 · 里程碑 · Genius 实况）')

  const fetchBaseReport = useCallback(
    async (mode: 'client_weekly' | 'internal', days: number, sanitize: boolean) => {
      if (!projectId) return
      setLoading(true)
      setError(null)
      setNotice(null)
      setPublishedMsg(null)
      try {
        const qs = mode === 'client_weekly'
          ? `?mode=client_weekly&rangeDays=${days}&sanitize=${sanitize ? '1' : '0'}`
          : ''
        const data = await fetch(`/api/projects/${encodeURIComponent(projectId)}/report${qs}`).then(r => r.json())
        if (data?.ok) {
          setMarkdown(data.markdown || '')
          setPeriodLabel(data.periodLabel || '')
          setReportLabel(
            mode === 'client_weekly'
              ? `客户进展周报 · ${data.periodLabel || (days > 0 ? `近 ${days} 天` : '全周期')}${sanitize ? '（已对外脱敏）' : '（含内部复盘）'}`
              : '完整内部结构化项目档案（实时生成）',
          )
        } else {
          setError(data?.error || '生成失败')
        }
      } catch {
        setError('网络请求异常')
      } finally {
        setLoading(false)
      }
    },
    [projectId],
  )

  useEffect(() => {
    if (!open || !projectId) return
    if (tabMode === 'diagnosis') return
    void fetchBaseReport(tabMode, rangeDays, sanitizeForClient)
  }, [open, projectId, tabMode, rangeDays, sanitizeForClient, fetchBaseReport])

  if (!open || !projectId) return null

  async function handleAiPolish(mode: 'weekly' | 'diagnosis') {
    if (!projectId || aiLoading) return
    setAiLoading(mode)
    setError(null)
    setNotice(null)
    setPublishedMsg(null)
    if (mode === 'diagnosis') setTabMode('diagnosis')
    else setTabMode('client_weekly')
    try {
      const llm = getLlmEngineOverride()
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          rangeDays,
          sanitizeForClient,
          nextPlanNote: nextPlanNote.trim() || undefined,
          llm,
        }),
      }).then(r => r.json())
      if (res?.ok && res.markdown) {
        setMarkdown(res.markdown)
        if (res.periodLabel) setPeriodLabel(res.periodLabel)
        if (res.notice) setNotice(res.notice)
        setReportLabel(
          mode === 'weekly'
            ? res.fallback
              ? '规则汇总 · 客户进展周报（AI 引擎暂不可用已自动回退）'
              : 'AI 润色 · 客户进展周报（可直接发送客户）'
            : 'AI 诊断 · 技术瓶颈与下步实验建议',
        )
      } else {
        setError(res?.error || 'AI 生成失败')
      }
    } catch {
      setError('AI 生成请求异常')
    } finally {
      setAiLoading(null)
    }
  }

  async function handlePublishDeliverable() {
    if (!projectId || !markdown || publishing) return
    setPublishing(true)
    setError(null)
    try {
      const today = new Date().toISOString().slice(0, 10)
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'publish_deliverable',
          title: `客户进展周报（${today}）`,
          periodLabel: periodLabel || today,
          markdown,
        }),
      }).then(r => r.json())
      if (res?.ok) {
        setPublishedMsg('已归档至交付物清单，客户分享门户将同步展示')
        onPublished?.()
      } else {
        setError(res?.error || '归档交付物失败')
      }
    } catch {
      setError('归档请求异常')
    } finally {
      setPublishing(false)
    }
  }

  async function handleExportHtml(mode: 'download' | 'preview') {
    if (!projectId || !markdown || exportingHtml) return
    setExportingHtml(true)
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'export_html',
          rangeDays,
          sanitizeForClient,
          periodLabel,
          markdown,
        }),
      })
      if (!res.ok) {
        setError(mode === 'preview' ? '打开 A4 打印预览失败' : '导出 HTML 简报失败')
        return
      }
      const html = await res.text()
      const blob = new Blob([html], { type: 'text/html;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      if (mode === 'preview') {
        window.open(url, '_blank', 'noopener,noreferrer')
        setTimeout(() => URL.revokeObjectURL(url), 60_000)
        return
      }
      const a = document.createElement('a')
      a.href = url
      a.download = `${projectCode}-客户进展周报-${new Date().toISOString().slice(0, 10)}.html`
      a.click()
      URL.revokeObjectURL(url)
    } catch {
      setError(mode === 'preview' ? '打开打印预览请求异常' : '导出 HTML 请求异常')
    } finally {
      setExportingHtml(false)
    }
  }

  async function handleCopy() {
    if (!markdown) return
    await navigator.clipboard.writeText(markdown).catch(() => undefined)
    setCopied(true)
    setTimeout(() => setCopied(false), 1800)
  }

  function handleDownloadMd() {
    if (!markdown) return
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${projectCode}_周报_${new Date().toISOString().slice(0, 10)}.md`
    a.click()
    URL.revokeObjectURL(url)
  }

  function handleDownloadDocx() {
    if (!projectId) return
    window.open(`/api/projects/${encodeURIComponent(projectId)}/report?format=docx`, '_blank')
  }

  return (
    <div className="print-modal-root fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[2px]">
      <div className="te-card relative flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden shadow-2xl dark:bg-[#11141c]">
        {/* 顶部标题与导出工具栏 */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/75 bg-white/95 px-5 pt-4 pb-3 dark:bg-[#151821]/95 print:hidden">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-[#3b5bdb]/[0.08] text-[#3b5bdb] ring-1 ring-[#3b5bdb]/15 dark:bg-[#5c7cfa]/15 dark:text-[#91a7ff] dark:ring-[#5c7cfa]/25">
                <FileText className="size-3.5" />
              </span>
              <h3 className="truncate text-[14.5px] font-semibold tracking-tight">{projectCode} · {projectName}</h3>
            </div>
            <p className="mt-1 text-[11px] text-muted-foreground">{reportLabel}</p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleAiPolish('weekly')}
              disabled={Boolean(aiLoading) || loading}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#18181b] px-3 text-[11.5px] font-medium text-white shadow-[0_1px_2px_rgba(0,0,0,0.18),inset_0_1px_0_rgba(255,255,255,0.12)] transition hover:bg-[#27272a] disabled:opacity-50 dark:bg-[#4c6ef5] dark:hover:bg-[#5c7cfa] dark:shadow-[0_1px_2px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.18)]"
            >
              {aiLoading === 'weekly' ? <LoaderCircle className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
              AI 润色周报
            </button>
            <button
              type="button"
              onClick={() => void handlePublishDeliverable()}
              disabled={publishing || loading || Boolean(aiLoading) || !markdown}
              title="将当前周报归档为项目交付物，并同步展示在客户分享门户"
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/[0.07] px-2.5 text-[11.5px] font-medium text-emerald-700 transition hover:bg-emerald-500/15 disabled:opacity-45 dark:text-emerald-300"
            >
              {publishing ? <LoaderCircle className="size-3 animate-spin" /> : <Send className="size-3" />}
              同步交付物
            </button>
            <button
              type="button"
              onClick={() => void handleExportHtml('download')}
              disabled={exportingHtml || loading || !markdown}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-indigo-500/35 bg-indigo-500/[0.07] px-2.5 text-[11.5px] font-medium text-indigo-700 transition hover:bg-indigo-500/15 disabled:opacity-45 dark:text-indigo-300"
            >
              {exportingHtml ? <LoaderCircle className="size-3 animate-spin" /> : <Globe className="size-3" />}
              导出 HTML
            </button>
            <button
              type="button"
              onClick={handleDownloadDocx}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200/90 bg-white px-2.5 text-[11.5px] font-medium text-foreground transition hover:bg-slate-50 dark:border-white/10 dark:bg-white/[0.05]"
            >
              <FileSpreadsheet className="size-3 text-indigo-600" />
              Word
            </button>
            <button
              type="button"
              onClick={handleDownloadMd}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200/90 bg-white px-2 text-[11.5px] font-medium text-foreground transition hover:bg-slate-50 dark:border-white/10 dark:bg-white/[0.05]"
            >
              <Download className="size-3" />
              .md
            </button>
            <button
              type="button"
              onClick={() => void handleExportHtml('preview')}
              disabled={exportingHtml || loading || !markdown}
              title="在新标签页打开 A4 排版简报，支持一键打印或另存为 PDF"
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200/90 bg-white px-2 text-[11.5px] font-medium text-muted-foreground transition hover:bg-slate-50 hover:text-foreground disabled:opacity-45 dark:border-white/10 dark:bg-white/[0.05]"
            >
              <Printer className="size-3" />
              A4 PDF
            </button>
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200/90 bg-white px-2 text-[11.5px] font-medium text-muted-foreground transition hover:bg-slate-50 hover:text-foreground dark:border-white/10 dark:bg-white/[0.05]"
            >
              {copied ? <Check className="size-3 text-emerald-600" /> : <Copy className="size-3" />}
              {copied ? '已复制' : '复制'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground transition hover:bg-slate-100 hover:text-foreground dark:hover:bg-white/10"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>

        {/* 二级配置栏：模式切换 + 时间窗口 + 脱敏开关 + 下周计划补充 */}
        <div className="flex flex-wrap items-center gap-2.5 border-b border-slate-200/75 bg-[#f4f6fb]/90 px-5 py-2.5 text-[11.5px] dark:border-white/[0.07] dark:bg-white/[0.02] print:hidden">
          <div className="inline-flex rounded-xl border border-slate-200/80 bg-white/90 p-0.5 dark:border-white/[0.08] dark:bg-white/[0.04]">
            <button
              type="button"
              onClick={() => setTabMode('client_weekly')}
              className={cn(
                'rounded-lg px-2.5 py-1 font-medium transition',
                tabMode === 'client_weekly'
                  ? 'bg-indigo-500/12 font-semibold text-indigo-700 dark:text-indigo-300'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              客户进展周报
            </button>
            <button
              type="button"
              onClick={() => setTabMode('internal')}
              className={cn(
                'rounded-lg px-2.5 py-1 font-medium transition',
                tabMode === 'internal'
                  ? 'bg-indigo-500/12 font-semibold text-indigo-700 dark:text-indigo-300'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              完整内部档案
            </button>
            <button
              type="button"
              disabled={Boolean(aiLoading) || loading}
              onClick={() => void handleAiPolish('diagnosis')}
              className={cn(
                'inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium transition',
                tabMode === 'diagnosis'
                  ? 'bg-amber-500/15 font-semibold text-amber-700 dark:text-amber-300'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <Stethoscope className="size-3" />
              AI 瓶颈诊断
            </button>
          </div>

          {tabMode === 'client_weekly' && (
            <>
              <div className="inline-flex items-center gap-1 rounded-xl border border-slate-200/80 bg-white/90 p-0.5 dark:border-white/[0.08] dark:bg-white/[0.04]">
                {([
                  [7, '近 7 天'],
                  [14, '近 14 天'],
                  [30, '近 30 天'],
                  [0, '全周期'],
                ] as const).map(([days, lbl]) => (
                  <button
                    key={days}
                    type="button"
                    onClick={() => setRangeDays(days)}
                    className={cn(
                      'rounded-lg px-2 py-1 text-[11px] font-medium transition',
                      rangeDays === days
                        ? 'bg-teal-500/14 font-semibold text-teal-700 dark:text-teal-300'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200/80 bg-white/90 px-2.5 py-1 text-[11px] font-medium text-foreground/85 select-none dark:border-white/[0.08] dark:bg-white/[0.04]">
                <input
                  type="checkbox"
                  checked={sanitizeForClient}
                  onChange={e => setSanitizeForClient(e.target.checked)}
                  className="size-3.5 accent-indigo-600"
                />
                <ShieldCheck className="size-3.5 text-emerald-600" />
                <span>对外脱敏</span>
              </label>

              <input
                value={nextPlanNote}
                onChange={e => setNextPlanNote(e.target.value)}
                placeholder="补充下周重点计划（可选，点击 AI 润色周报生效）…"
                className="h-7 min-w-[200px] flex-1 rounded-lg border border-slate-200/85 bg-white px-2.5 text-[11px] outline-none focus:border-indigo-500/50 focus:ring-2 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/[0.05]"
              />
            </>
          )}

          <button
            type="button"
            onClick={() => setViewRaw(v => !v)}
            className={cn(
              'ml-auto h-7 rounded-lg border px-2.5 text-[11px] font-medium transition',
              viewRaw
                ? 'border-indigo-500/40 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300'
                : 'border-slate-200/85 bg-white text-muted-foreground hover:text-foreground dark:border-white/10 dark:bg-white/[0.04]',
            )}
          >
            {viewRaw ? '预览排版' : 'Markdown 源码'}
          </button>
        </div>

        {/* 打印/PDF 专用纸面抬头 */}
        <div className="hidden items-end justify-between border-b border-[#d8dce3] pb-3 mb-4 print:flex">
          <div>
            <div className="font-mono text-[9.5px] font-semibold tracking-[0.1em] text-[#3b5bdb] uppercase">
              TargetEval · Project Report
            </div>
            <div className="mt-0.5 text-[16px] font-semibold tracking-tight text-[#111318]">
              {projectCode} · {projectName}
            </div>
            <div className="mt-0.5 text-[10.5px] text-[#4b5563]">{reportLabel}</div>
          </div>
          <div className="text-right font-mono text-[10px] tabular-nums text-[#6b7280]">
            导出日期 {new Date().toISOString().slice(0, 10)}
          </div>
        </div>

        {/* 正文预览区 */}
        <div className="eval-scroll flex-1 overflow-y-auto px-6 py-5 print:overflow-visible print:px-0 print:py-0">
          {error && (
            <div className="mb-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-700 dark:text-rose-300 print:hidden">
              {error}
            </div>
          )}
          {notice && (
            <div className="mb-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-800 dark:text-amber-300 print:hidden">
              {notice}
            </div>
          )}
          {publishedMsg && (
            <div className="mb-3 flex items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs font-medium text-emerald-700 dark:text-emerald-300 print:hidden">
              <Check className="size-3.5" />
              <span>{publishedMsg}</span>
            </div>
          )}
          {loading || aiLoading ? (
            <div className="flex items-center justify-center gap-2 py-20 text-xs text-muted-foreground">
              <LoaderCircle className="size-4 animate-spin text-primary" />
              {aiLoading ? '正在调用 LLM 基于构建体、里程碑与 Genius 实况润色汇报…' : '正在汇总项目构建体、里程碑与 Genius 实况…'}
            </div>
          ) : viewRaw ? (
            <pre className="whitespace-pre-wrap rounded-xl border border-border bg-muted/30 p-4 font-mono text-xs leading-relaxed">
              {markdown}
            </pre>
          ) : (
            <div className="prose prose-sm dark:prose-invert max-w-none prose-table:text-xs prose-th:px-2.5 prose-td:px-2.5">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{markdown}</ReactMarkdown>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
