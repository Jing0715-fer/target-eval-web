'use client'

import { use, useCallback, useEffect, useState } from 'react'
import {
  CheckCircle2,
  ExternalLink,
  FlaskConical,
  KeyRound,
  LoaderCircle,
  Lock,
  Printer,
  ShieldCheck,
} from 'lucide-react'
import {
  CONSTRUCT_STATUS_MAP,
  DELIVERABLE_KINDS,
  DELIVERABLE_STATUSES,
  MILESTONE_STATUSES,
  STAGE_MAP,
  type MilestoneParams,
} from '@/lib/projects/constants'

const KIND_LABEL: Record<string, string> = Object.fromEntries(DELIVERABLE_KINDS.map(k => [k.key, k.label]))
const DSTATUS_LABEL: Record<string, string> = Object.fromEntries(DELIVERABLE_STATUSES.map(s => [s.key, s.label]))
const MSTATUS_LABEL: Record<string, string> = Object.fromEntries(MILESTONE_STATUSES.map(s => [s.key, s.label]))

interface SharedProjectData {
  code: string
  name: string
  stage: string
  stageLabel: string
  progress: number
  clientOrg: string | null
  methodGoal: string | null
  targetIds: string[]
  summary: string | null
  startDate: string | null
  dueDate: string | null
  updatedAt: string
  constructs: Array<{
    id: string
    name: string
    range: string | null
    mutation: string | null
    vector: string | null
    tag: string | null
    host: string | null
    expressionLevel: string | null
    solubility: string | null
    status: string
  }>
  milestones: Array<{
    id: string
    stage: string
    title: string
    status: string
    params: MilestoneParams
    notes: string | null
    recordedAt: string | null
  }>
  deliverables: Array<{
    id: string
    kind: string
    title: string
    version: string | null
    status: string
    deliveredAt: string | null
    notes: string | null
    hasFile: boolean
    externalUrl: string | null
  }>
}

export default function SharedProjectPortalPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [requiresPasscode, setRequiresPasscode] = useState(false)
  const [meta, setMeta] = useState<{ code: string; name: string; clientOrg: string | null } | null>(null)
  const [passcode, setPasscode] = useState('')
  const [verifying, setVerifying] = useState(false)
  const [project, setProject] = useState<SharedProjectData | null>(null)

  const loadInitial = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/share/project/${encodeURIComponent(token)}`).then(r => r.json())
      if (!res?.ok) {
        setError(res?.error || '分享链接无效或已过期')
        return
      }
      if (res.requiresPasscode) {
        setRequiresPasscode(true)
        setMeta(res.meta ?? null)
      } else if (res.project) {
        setRequiresPasscode(false)
        setProject(res.project)
      }
    } catch {
      setError('加载项目进展失败，请稍后重试')
    } finally {
      setLoading(false)
    }
  }, [token])

  useEffect(() => {
    void loadInitial()
  }, [loadInitial])

  async function handleUnlock(e: React.FormEvent) {
    e.preventDefault()
    if (!passcode.trim() || verifying) return
    setVerifying(true)
    setError(null)
    try {
      const res = await fetch(`/api/share/project/${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: passcode.trim() }),
      }).then(r => r.json())
      if (res?.ok && res.project) {
        setRequiresPasscode(false)
        setProject(res.project)
      } else {
        setError(res?.error || '访问码不正确')
      }
    } catch {
      setError('验证请求异常')
    } finally {
      setVerifying(false)
    }
  }

  return (
    <div className="min-h-dvh bg-[#fafafb] text-foreground dark:bg-[#0a0b0e] dark:text-[#f4f5f7] print:min-h-0 print:bg-white print:text-[#111318]">
      <header className="sticky top-0 z-20 border-b border-black/[0.06] bg-white/90 backdrop-blur-md print:hidden dark:border-white/[0.07] dark:bg-[#0e1015]/90">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <span className="flex size-7 items-center justify-center rounded-lg bg-[#18181b] font-mono text-[11px] font-bold tracking-tight text-white shadow-[0_1px_2px_rgba(0,0,0,0.18),inset_0_1px_0_rgba(255,255,255,0.14)] dark:bg-[#4c6ef5] dark:shadow-[0_1px_2px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.2)]">
              TE
            </span>
            <div>
              <div className="text-[13.5px] font-semibold leading-tight tracking-tight text-foreground">
                TargetEval · 客户项目进展门户
              </div>
              <div className="text-[10.5px] text-muted-foreground">只读加密分享视图</div>
            </div>
          </div>
          {project && (
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-white px-3 text-xs font-medium text-foreground shadow-[0_1px_2px_rgba(16,24,40,0.05),0_0_0_1px_rgba(16,24,40,0.09)] transition hover:bg-[#f8f9fb] dark:bg-[#151821] dark:text-[#e4e7ec] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_1px_2px_rgba(0,0,0,0.45),0_0_0_1px_rgba(255,255,255,0.09)] dark:hover:bg-[#1a1e29]"
            >
              <Printer className="size-3.5 text-muted-foreground" />
              打印 / 存为 PDF
            </button>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6 print:max-w-none print:px-0 print:py-0">
        {project && (
          <div className="mb-4 hidden items-end justify-between border-b border-[#d8dce3] pb-3 print:flex">
            <div>
              <div className="font-mono text-[9.5px] font-semibold tracking-[0.1em] text-[#3b5bdb] uppercase">
                TargetEval · Client Progress Portal
              </div>
              <div className="mt-0.5 text-[16px] font-semibold tracking-tight text-[#111318]">
                {project.code} · {project.name}
              </div>
            </div>
            <div className="text-right font-mono text-[10px] tabular-nums text-[#6b7280]">
              导出日期 {new Date().toISOString().slice(0, 10)}
            </div>
          </div>
        )}
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-24 text-sm text-muted-foreground">
            <LoaderCircle className="size-4 animate-spin text-[#3b5bdb] dark:text-[#748ffc]" />
            正在加载项目进展…
          </div>
        ) : requiresPasscode ? (
          <div className="mx-auto max-w-md rounded-xl border-0 bg-white p-6 shadow-[0_1px_2px_rgba(16,24,40,0.04),0_4px_12px_-2px_rgba(16,24,40,0.05),0_0_0_1px_rgba(16,24,40,0.065)] dark:bg-[#151821] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.065),0_4px_16px_rgba(0,0,0,0.55),0_0_0_1px_rgba(255,255,255,0.08)]">
            <div className="mb-4 flex items-center gap-2.5">
              <div className="flex size-9 items-center justify-center rounded-lg bg-[#3b5bdb]/[0.08] text-[#3b5bdb] ring-1 ring-[#3b5bdb]/15 dark:bg-[#5c7cfa]/15 dark:text-[#91a7ff] dark:ring-[#5c7cfa]/25">
                <Lock className="size-4" />
              </div>
              <div>
                <h1 className="text-sm font-semibold text-foreground">需要访问码以查看项目进展</h1>
                {meta && (
                  <p className="font-mono text-xs text-muted-foreground">{meta.code} · {meta.name}</p>
                )}
              </div>
            </div>
            {error && (
              <div className="mb-3 rounded-lg border border-rose-500/25 bg-rose-500/[0.07] px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                {error}
              </div>
            )}
            <form onSubmit={e => void handleUnlock(e)} className="space-y-3">
              <div className="relative">
                <KeyRound className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground/70" />
                <input
                  type="password"
                  value={passcode}
                  onChange={e => setPasscode(e.target.value)}
                  placeholder="请输入项目经理提供的访问码"
                  autoFocus
                  className="h-9 w-full rounded-lg border border-border bg-background pr-3 pl-9 text-xs outline-none transition focus:border-[#3b5bdb] focus:ring-2 focus:ring-[#3b5bdb]/15 dark:bg-[#0d0f15] dark:focus:border-[#5c7cfa] dark:focus:ring-[#5c7cfa]/20"
                />
              </div>
              <button
                type="submit"
                disabled={verifying || !passcode.trim()}
                className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-[#18181b] text-xs font-medium text-white shadow-[0_1px_2px_rgba(0,0,0,0.18),inset_0_1px_0_rgba(255,255,255,0.12)] transition hover:bg-[#27272a] disabled:opacity-50 dark:bg-[#4c6ef5] dark:hover:bg-[#5c7cfa] dark:shadow-[0_1px_2px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.18)]"
              >
                {verifying && <LoaderCircle className="size-3.5 animate-spin" />}
                验证并查看进展
              </button>
            </form>
          </div>
        ) : error || !project ? (
          <div className="mx-auto max-w-md rounded-xl border-0 bg-white p-6 text-center shadow-[0_1px_2px_rgba(16,24,40,0.04),0_0_0_1px_rgba(244,63,94,0.22)] dark:bg-[#151821] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_1px_3px_rgba(0,0,0,0.55),0_0_0_1px_rgba(244,63,94,0.3)]">
            <p className="text-sm font-semibold text-rose-600 dark:text-rose-400">{error || '无法加载项目'}</p>
            <p className="mt-1.5 text-xs text-muted-foreground">请核对分享链接是否完整，或联系项目经理重新生成。</p>
          </div>
        ) : (
          <div className="space-y-5">
            {/* 项目概览卡片 */}
            <section className="rounded-xl border-0 bg-white p-6 shadow-[0_1px_2px_rgba(16,24,40,0.04),0_2px_6px_-1px_rgba(16,24,40,0.03),0_0_0_1px_rgba(16,24,40,0.065)] dark:bg-[#151821] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.065),0_1px_3px_rgba(0,0,0,0.55),0_0_0_1px_rgba(255,255,255,0.075)]">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-[#3b5bdb]/[0.08] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#3b5bdb] ring-1 ring-[#3b5bdb]/15 dark:bg-[#5c7cfa]/15 dark:text-[#91a7ff] dark:ring-[#5c7cfa]/25">
                      {project.code}
                    </span>
                    <span className="rounded-md bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 ring-1 ring-emerald-500/20 dark:text-emerald-300">
                      {project.stageLabel}
                    </span>
                    {project.methodGoal && (
                      <span className="rounded-md bg-[#f2f3f6] px-2 py-0.5 font-mono text-[11px] text-foreground/80 dark:bg-[#0d0f15] dark:text-[#c7ccd6] dark:ring-1 dark:ring-white/[0.06]">
                        {project.methodGoal}
                      </span>
                    )}
                  </div>
                  <h1 className="mt-2.5 text-xl font-semibold tracking-tight text-foreground">{project.name}</h1>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    {project.clientOrg && <span>合作单位：{project.clientOrg}</span>}
                    {project.startDate && <span className="font-mono tabular-nums">立项：{project.startDate}</span>}
                    {project.dueDate && <span className="font-mono tabular-nums">计划交付：{project.dueDate}</span>}
                    <span className="font-mono tabular-nums">更新：{project.updatedAt.slice(0, 10)}</span>
                  </div>
                </div>
                <div className="text-right">
                  <div className="font-mono text-2xl font-semibold tabular-nums text-[#3b5bdb] dark:text-[#748ffc]">
                    {project.progress}%
                  </div>
                  <div className="text-[11px] text-muted-foreground">总体阶段进度</div>
                </div>
              </div>

              <div className="mt-4 h-1.5 w-full overflow-hidden rounded-full bg-[#e6e8ec] dark:bg-white/[0.08]">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#3b5bdb] to-[#4c6ef5] transition-all dark:from-[#5c7cfa] dark:to-[#748ffc]"
                  style={{ width: `${project.progress}%` }}
                />
              </div>

              {project.targetIds.length > 0 && (
                <div className="mt-3.5 flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="text-muted-foreground">关联靶点：</span>
                  {project.targetIds.map(t => (
                    <span
                      key={t}
                      className="rounded-md bg-[#f2f3f6] px-2 py-0.5 font-mono text-[11px] font-medium text-foreground/85 dark:bg-[#0d0f15] dark:text-[#d0d5dd] dark:ring-1 dark:ring-white/[0.06]"
                    >
                      {t}
                    </span>
                  ))}
                </div>
              )}

              {project.summary && (
                <p className="mt-3.5 rounded-lg bg-[#f8f9fb] p-3.5 text-xs leading-relaxed text-muted-foreground ring-1 ring-black/[0.045] dark:bg-[#0d0f15] dark:text-[#c7ccd6] dark:ring-white/[0.06]">
                  {project.summary}
                </p>
              )}
            </section>

            {/* 构建体矩阵 */}
            {project.constructs.length > 0 && (
              <section className="overflow-hidden rounded-xl border-0 bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04),0_2px_6px_-1px_rgba(16,24,40,0.03),0_0_0_1px_rgba(16,24,40,0.065)] dark:bg-[#151821] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.065),0_1px_3px_rgba(0,0,0,0.55),0_0_0_1px_rgba(255,255,255,0.075)]">
                <div className="flex items-center justify-between border-b border-border/70 px-5 py-3.5">
                  <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                    <FlaskConical className="size-4 text-[#3b5bdb] dark:text-[#748ffc]" />
                    构建体设计与筛选进展
                  </h2>
                  <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                    {project.constructs.length} 个构建体
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-border/70 bg-[#f8f9fb] text-[11px] text-muted-foreground dark:bg-[#0d0f15]">
                        <th className="px-4 py-2.5 font-medium">构建体</th>
                        <th className="px-4 py-2.5 font-medium">区间 / 突变</th>
                        <th className="px-4 py-2.5 font-medium">载体 / 标签</th>
                        <th className="px-4 py-2.5 font-medium">表达宿主</th>
                        <th className="px-4 py-2.5 font-medium">表达 / 可溶性</th>
                        <th className="px-4 py-2.5 font-medium">状态</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {project.constructs.map(c => (
                        <tr key={c.id} className="transition-colors hover:bg-muted/25">
                          <td className="px-4 py-2.5 font-semibold text-foreground">{c.name}</td>
                          <td className="px-4 py-2.5 font-mono text-[11.5px] text-foreground/85">
                            {[c.range, c.mutation].filter(Boolean).join(' / ') || '—'}
                          </td>
                          <td className="px-4 py-2.5 text-foreground/85">
                            {[c.vector, c.tag].filter(Boolean).join(' / ') || '—'}
                          </td>
                          <td className="px-4 py-2.5 text-foreground/85">{c.host || '—'}</td>
                          <td className="px-4 py-2.5 text-foreground/85">
                            {[c.expressionLevel, c.solubility].filter(Boolean).join(' / ') || '—'}
                          </td>
                          <td className="px-4 py-2.5">
                            <span className="rounded-md bg-[#f2f3f6] px-2 py-0.5 text-[11px] font-medium text-foreground/85 dark:bg-[#0d0f15] dark:text-[#d0d5dd] dark:ring-1 dark:ring-white/[0.06]">
                              {CONSTRUCT_STATUS_MAP[c.status] ?? c.status}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {/* 关键实验进展 */}
            {project.milestones.length > 0 && (
              <section className="rounded-xl border-0 bg-white p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04),0_2px_6px_-1px_rgba(16,24,40,0.03),0_0_0_1px_rgba(16,24,40,0.065)] dark:bg-[#151821] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.065),0_1px_3px_rgba(0,0,0,0.55),0_0_0_1px_rgba(255,255,255,0.075)]">
                <div className="mb-3.5 flex items-center justify-between">
                  <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                    <CheckCircle2 className="size-4 text-emerald-600 dark:text-emerald-400" />
                    阶段实验进展与核心参数
                  </h2>
                  <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                    {project.milestones.length} 条记录
                  </span>
                </div>
                <div className="space-y-2.5">
                  {project.milestones.map(m => {
                    const paramList = [
                      m.params.constructRange ? `构建: ${m.params.constructRange}` : '',
                      m.params.host ? `宿主: ${m.params.host}` : '',
                      m.params.detergent ? `去垢剂: ${m.params.detergent}` : '',
                      m.params.buffer ? `缓冲液: ${m.params.buffer}` : '',
                      m.params.yieldMgPerL ? `产率/浓度: ${m.params.yieldMgPerL}` : '',
                      m.params.gridType ? `载网: ${m.params.gridType}` : '',
                      m.params.resolutionA ? `分辨率: ${m.params.resolutionA} Å` : '',
                    ].filter(Boolean)
                    return (
                      <div
                        key={m.id}
                        className="rounded-lg bg-[#f8f9fb] p-3.5 ring-1 ring-black/[0.045] dark:bg-[#0d0f15] dark:ring-white/[0.06]"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-md bg-[#3b5bdb]/[0.08] px-1.5 py-0.5 text-[10.5px] font-medium text-[#3b5bdb] dark:bg-[#5c7cfa]/15 dark:text-[#91a7ff]">
                            {STAGE_MAP[m.stage]?.label ?? m.stage}
                          </span>
                          <span className="text-xs font-semibold text-foreground">{m.title}</span>
                          <span className="rounded-md bg-white px-1.5 py-0.5 text-[10.5px] text-muted-foreground ring-1 ring-black/[0.05] dark:bg-[#151821] dark:ring-white/[0.07]">
                            {MSTATUS_LABEL[m.status] ?? m.status}
                          </span>
                          {m.recordedAt && (
                            <span className="ml-auto font-mono text-[11px] tabular-nums text-muted-foreground">
                              {m.recordedAt}
                            </span>
                          )}
                        </div>
                        {paramList.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {paramList.map(p => (
                              <span
                                key={p}
                                className="rounded-md bg-white px-2 py-0.5 font-mono text-[10.5px] text-foreground/80 ring-1 ring-black/[0.055] dark:bg-[#151821] dark:text-[#d0d5dd] dark:ring-white/[0.08]"
                              >
                                {p}
                              </span>
                            ))}
                          </div>
                        )}
                        {m.notes && (
                          <p className="mt-2 whitespace-pre-line text-xs leading-relaxed text-muted-foreground">
                            {m.notes}
                          </p>
                        )}
                      </div>
                    )
                  })}
                </div>
              </section>
            )}

            {/* 交付物验收清单 */}
            {project.deliverables.length > 0 && (
              <section className="rounded-xl border-0 bg-white p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04),0_2px_6px_-1px_rgba(16,24,40,0.03),0_0_0_1px_rgba(16,24,40,0.065)] dark:bg-[#151821] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.065),0_1px_3px_rgba(0,0,0,0.55),0_0_0_1px_rgba(255,255,255,0.075)]">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                    <ShieldCheck className="size-4 text-[#3b5bdb] dark:text-[#748ffc]" />
                    交付物清单与验收状态
                  </h2>
                  <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                    {project.deliverables.length} 项交付物
                  </span>
                </div>
                <div className="divide-y divide-border/60">
                  {project.deliverables.map(d => (
                    <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-xs first:pt-1 last:pb-0">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded-md bg-[#f2f3f6] px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground dark:bg-[#0d0f15] dark:ring-1 dark:ring-white/[0.06]">
                            {KIND_LABEL[d.kind] ?? d.kind}
                          </span>
                          <span className="font-semibold text-foreground">{d.title}</span>
                          {d.version && <span className="font-mono text-[10.5px] text-muted-foreground">{d.version}</span>}
                        </div>
                        {d.notes && <p className="mt-0.5 text-[11.5px] text-muted-foreground">{d.notes}</p>}
                      </div>
                      <div className="flex items-center gap-2">
                        {d.deliveredAt && (
                          <span className="font-mono text-[11px] tabular-nums text-muted-foreground">{d.deliveredAt}</span>
                        )}
                        <span className="rounded-md bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 ring-1 ring-emerald-500/20 dark:text-emerald-300">
                          {DSTATUS_LABEL[d.status] ?? d.status}
                        </span>
                        {d.externalUrl && (
                          <a
                            href={d.externalUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded-md bg-[#3b5bdb]/[0.08] px-2 py-0.5 text-[11px] font-medium text-[#3b5bdb] ring-1 ring-[#3b5bdb]/20 transition hover:bg-[#3b5bdb]/15 dark:bg-[#5c7cfa]/15 dark:text-[#91a7ff] dark:ring-[#5c7cfa]/30 dark:hover:bg-[#5c7cfa]/25"
                          >
                            查看
                            <ExternalLink className="size-3" />
                          </a>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </main>
    </div>
  )
}
