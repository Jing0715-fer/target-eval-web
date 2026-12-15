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
    <div className="min-h-dvh bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur print:hidden dark:border-slate-800 dark:bg-slate-900/95">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <span className="flex size-7 items-center justify-center rounded-lg bg-gradient-to-br from-[#6d74e0] via-[#5e6ad2] to-[#7a5ce4] text-xs font-bold text-white">
              T
            </span>
            <div>
              <div className="text-sm font-bold leading-tight">TargetEval · 客户项目进展门户</div>
              <div className="text-[10.5px] text-slate-500">只读加密分享视图</div>
            </div>
          </div>
          {project && (
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <Printer className="size-3.5" />
              打印 / 存为 PDF
            </button>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-24 text-sm text-slate-500">
            <LoaderCircle className="size-4 animate-spin text-indigo-600" />
            正在加载项目进展…
          </div>
        ) : requiresPasscode ? (
          <div className="mx-auto max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-4 flex items-center gap-2.5">
              <div className="flex size-9 items-center justify-center rounded-xl bg-indigo-500/10 text-indigo-600">
                <Lock className="size-4" />
              </div>
              <div>
                <h1 className="text-sm font-semibold">需要访问码以查看项目进展</h1>
                {meta && (
                  <p className="text-xs text-slate-500">{meta.code} · {meta.name}</p>
                )}
              </div>
            </div>
            {error && (
              <div className="mb-3 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
                {error}
              </div>
            )}
            <form onSubmit={e => void handleUnlock(e)} className="space-y-3">
              <div className="relative">
                <KeyRound className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="password"
                  value={passcode}
                  onChange={e => setPasscode(e.target.value)}
                  placeholder="请输入项目经理提供的访问码"
                  autoFocus
                  className="h-9 w-full rounded-lg border border-slate-300 bg-white pr-3 pl-9 text-xs outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <button
                type="submit"
                disabled={verifying || !passcode.trim()}
                className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-indigo-600 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {verifying && <LoaderCircle className="size-3.5 animate-spin" />}
                验证并查看进展
              </button>
            </form>
          </div>
        ) : error || !project ? (
          <div className="mx-auto max-w-md rounded-2xl border border-rose-200 bg-white p-6 text-center shadow-sm dark:border-rose-900/50 dark:bg-slate-900">
            <p className="text-sm font-semibold text-rose-600">{error || '无法加载项目'}</p>
            <p className="mt-1.5 text-xs text-slate-500">请核对分享链接是否完整，或联系项目经理重新生成。</p>
          </div>
        ) : (
          <div className="space-y-6">
            {/* 项目概览卡片 */}
            <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-indigo-500/10 px-2 py-0.5 font-mono text-xs font-semibold text-indigo-600 dark:text-indigo-300">
                      {project.code}
                    </span>
                    <span className="rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                      {project.stageLabel}
                    </span>
                    {project.methodGoal && (
                      <span className="rounded border border-slate-200 px-2 py-0.5 font-mono text-xs text-slate-600 dark:border-slate-700 dark:text-slate-300">
                        {project.methodGoal}
                      </span>
                    )}
                  </div>
                  <h1 className="mt-2 text-xl font-bold">{project.name}</h1>
                  <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                    {project.clientOrg && <span>合作单位：{project.clientOrg}</span>}
                    {project.startDate && <span>立项日期：{project.startDate}</span>}
                    {project.dueDate && <span>计划交付：{project.dueDate}</span>}
                    <span>最近更新：{project.updatedAt.slice(0, 10)}</span>
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-2xl font-bold text-indigo-600 tabular-nums">{project.progress}%</div>
                  <div className="text-[11px] text-slate-500">总体阶段进度</div>
                </div>
              </div>

              <div className="mt-4 h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-emerald-500 transition-all"
                  style={{ width: `${project.progress}%` }}
                />
              </div>

              {project.targetIds.length > 0 && (
                <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="text-slate-500">关联靶点：</span>
                  {project.targetIds.map(t => (
                    <span key={t} className="rounded bg-indigo-500/10 px-2 py-0.5 font-mono text-indigo-700 dark:text-indigo-300">
                      {t}
                    </span>
                  ))}
                </div>
              )}

              {project.summary && (
                <p className="mt-3 rounded-xl bg-slate-50 p-3.5 text-xs leading-relaxed text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
                  {project.summary}
                </p>
              )}
            </section>

            {/* 构建体矩阵 */}
            {project.constructs.length > 0 && (
              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
                <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
                  <FlaskConical className="size-4 text-indigo-600" />
                  构建体设计与筛选进展（{project.constructs.length}）
                </h2>
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-800/50">
                        <th className="px-3 py-2 font-medium">构建体</th>
                        <th className="px-3 py-2 font-medium">区间 / 突变</th>
                        <th className="px-3 py-2 font-medium">载体 / 标签</th>
                        <th className="px-3 py-2 font-medium">表达宿主</th>
                        <th className="px-3 py-2 font-medium">表达 / 可溶性</th>
                        <th className="px-3 py-2 font-medium">状态</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {project.constructs.map(c => (
                        <tr key={c.id}>
                          <td className="px-3 py-2 font-semibold">{c.name}</td>
                          <td className="px-3 py-2 font-mono">{[c.range, c.mutation].filter(Boolean).join(' / ') || '—'}</td>
                          <td className="px-3 py-2">{[c.vector, c.tag].filter(Boolean).join(' / ') || '—'}</td>
                          <td className="px-3 py-2">{c.host || '—'}</td>
                          <td className="px-3 py-2">{[c.expressionLevel, c.solubility].filter(Boolean).join(' / ') || '—'}</td>
                          <td className="px-3 py-2">
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium dark:bg-slate-800">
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
              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
                <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
                  <CheckCircle2 className="size-4 text-emerald-600" />
                  阶段实验进展与核心参数（{project.milestones.length}）
                </h2>
                <div className="space-y-3">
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
                      <div key={m.id} className="rounded-xl border border-slate-200/80 bg-slate-50/60 p-3.5 dark:border-slate-800 dark:bg-slate-800/30">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded bg-indigo-500/10 px-1.5 py-0.5 text-[10.5px] font-medium text-indigo-700 dark:text-indigo-300">
                            {STAGE_MAP[m.stage]?.label ?? m.stage}
                          </span>
                          <span className="text-xs font-semibold">{m.title}</span>
                          <span className="rounded bg-white px-1.5 py-0.5 text-[10.5px] text-slate-600 dark:bg-slate-900 dark:text-slate-300">
                            {MSTATUS_LABEL[m.status] ?? m.status}
                          </span>
                          {m.recordedAt && (
                            <span className="ml-auto font-mono text-[11px] text-slate-400">{m.recordedAt}</span>
                          )}
                        </div>
                        {paramList.length > 0 && (
                          <div className="mt-1.5 flex flex-wrap gap-1.5">
                            {paramList.map(p => (
                              <span key={p} className="rounded border border-slate-200 bg-white px-2 py-0.5 font-mono text-[10.5px] text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
                                {p}
                              </span>
                            ))}
                          </div>
                        )}
                        {m.notes && (
                          <p className="mt-2 whitespace-pre-line text-xs leading-relaxed text-slate-600 dark:text-slate-300">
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
              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
                <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
                  <ShieldCheck className="size-4 text-indigo-600" />
                  交付物清单与验收状态（{project.deliverables.length}）
                </h2>
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {project.deliverables.map(d => (
                    <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10.5px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                            {KIND_LABEL[d.kind] ?? d.kind}
                          </span>
                          <span className="font-semibold">{d.title}</span>
                          {d.version && <span className="font-mono text-[10.5px] text-slate-400">{d.version}</span>}
                        </div>
                        {d.notes && <p className="mt-0.5 text-[11.5px] text-slate-500">{d.notes}</p>}
                      </div>
                      <div className="flex items-center gap-2">
                        {d.deliveredAt && <span className="font-mono text-[11px] text-slate-400">{d.deliveredAt}</span>}
                        <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                          {DSTATUS_LABEL[d.status] ?? d.status}
                        </span>
                        {d.externalUrl && (
                          <a
                            href={d.externalUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700 hover:bg-indigo-100"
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
