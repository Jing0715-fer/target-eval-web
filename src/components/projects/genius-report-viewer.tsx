'use client'

import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, FileText, Image as ImageIcon, LoaderCircle, X, ZoomIn } from 'lucide-react'
import type { NormalizedGeniusReport } from '@/lib/genius/report-normalize'
import { getSubpanelCache, setSubpanelCache } from './detail-subpanel-cache'

export function GeniusReportViewer({ reportId }: { reportId: string }) {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [report, setReport] = useState<NormalizedGeniusReport | null>(null)
  const [lightbox, setLightbox] = useState<{
    images: Array<{ caption: string; fileName: string; proxyUrl: string }>
    index: number
  } | null>(null)

  useEffect(() => {
    const cacheKey = `genius-report:${reportId}`
    const cached = getSubpanelCache<NormalizedGeniusReport>(cacheKey, 5 * 60_000)
    if (cached) {
      setReport(cached.data)
      setLoading(false)
      setError(null)
      if (cached.fresh) return
    } else {
      setLoading(true)
      setError(null)
    }
    const ac = new AbortController()
    fetch(`/api/genius/report?id=${encodeURIComponent(reportId)}`, { signal: ac.signal })
      .then(r => r.json())
      .then(res => {
        if (ac.signal.aborted) return
        if (res?.ok && res.report) {
          const rep = res.report as NormalizedGeniusReport
          setSubpanelCache(cacheKey, rep)
          setReport(rep)
        } else if (!cached) {
          setError(res?.error || '无法加载报告详情')
        }
      })
      .catch(() => {
        if (!ac.signal.aborted && !cached) setError('请求报告详情异常')
      })
      .finally(() => {
        if (!ac.signal.aborted) setLoading(false)
      })
    return () => ac.abort()
  }, [reportId])

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-4 text-xs text-muted-foreground">
        <LoaderCircle className="size-3.5 animate-spin text-primary" />
        正在从 Genius LIMS 实时拉取结构化报告内容…
      </div>
    )
  }

  if (error || !report) {
    return (
      <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
        {error || '暂无报告详情'}
      </div>
    )
  }

  return (
    <div className="mt-2.5 space-y-3 border-t border-black/[0.06] pt-3 text-xs dark:border-white/[0.06]">
      {/* 报告元信息 */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
        <span className="inline-flex items-center gap-1 font-medium text-foreground">
          <FileText className="size-3.5 text-[#3b5bdb] dark:text-[#748ffc]" />
          {report.title} ({report.version})
        </span>
        {report.author && <span>作者：{report.author}</span>}
        {report.reportType && <span>类型：{report.reportType}</span>}
        <span>状态：{report.status}</span>
        {report.updatedAt && <span className="font-mono tabular-nums">更新：{report.updatedAt}</span>}
      </div>

      {/* 1. 样品信息表 */}
      {report.samples.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold">样品信息表（{report.samples.length}）</div>
          <div className="te-card overflow-x-auto rounded-lg">
            <table className="w-full text-left text-[11px]">
              <thead className="te-tray border-b text-muted-foreground">
                <tr>
                  <th className="px-2.5 py-1.5 font-medium">样品名</th>
                  <th className="px-2.5 py-1.5 font-medium">类型</th>
                  <th className="px-2.5 py-1.5 font-medium">浓度</th>
                  <th className="px-2.5 py-1.5 font-medium">体积</th>
                  <th className="px-2.5 py-1.5 font-medium">缓冲液</th>
                  <th className="px-2.5 py-1.5 font-medium">保存条件</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.05]">
                {report.samples.map((s, i) => (
                  <tr key={i} className="transition-colors hover:bg-black/[0.015] dark:hover:bg-white/[0.02]">
                    <td className="px-2.5 py-1.5 font-medium text-[#3b5bdb] dark:text-[#748ffc]">{s.name}</td>
                    <td className="px-2.5 py-1.5">{s.type || '—'}</td>
                    <td className="px-2.5 py-1.5 font-mono tabular-nums">{s.concentration || '—'}</td>
                    <td className="px-2.5 py-1.5 font-mono tabular-nums">{s.volume || '—'}</td>
                    <td className="px-2.5 py-1.5">{s.buffer || '—'}</td>
                    <td className="px-2.5 py-1.5">{s.storageCondition || s.shippingCondition || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 2. 冷冻制样参数表 */}
      {report.cryoPrep && (
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-[11px] font-semibold">
            <span>冷冻制样条件</span>
            {report.cryoPrep.gridType && (
              <span className="te-badge-cobalt rounded-md px-1.5 py-0.5 font-normal">
                载网：{report.cryoPrep.gridType}
              </span>
            )}
          </div>
          {report.cryoPrep.samples.length > 0 && (
            <div className="te-card overflow-x-auto rounded-lg">
              <table className="w-full text-left text-[11px]">
                <thead className="te-tray border-b text-muted-foreground">
                  <tr>
                    <th className="px-2.5 py-1.5 font-medium">制样名</th>
                    <th className="px-2.5 py-1.5 font-medium">载网类型</th>
                    <th className="px-2.5 py-1.5 font-medium">浓度</th>
                    <th className="px-2.5 py-1.5 font-medium">上样量(μL)</th>
                    <th className="px-2.5 py-1.5 font-medium">Blot(s)</th>
                    <th className="px-2.5 py-1.5 font-medium">Force</th>
                    <th className="px-2.5 py-1.5 font-medium">Wait(s)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.05]">
                  {report.cryoPrep.samples.map((s, i) => (
                    <tr key={i} className="transition-colors hover:bg-black/[0.015] dark:hover:bg-white/[0.02]">
                      <td className="px-2.5 py-1.5 font-medium">{s.name || '—'}</td>
                      <td className="px-2.5 py-1.5">{s.type || '—'}</td>
                      <td className="px-2.5 py-1.5 font-mono tabular-nums">{s.concentration || '—'}</td>
                      <td className="px-2.5 py-1.5 font-mono tabular-nums">{s.singleSampleVolume || '—'}</td>
                      <td className="px-2.5 py-1.5 font-mono tabular-nums">{s.blotTime || '—'}</td>
                      <td className="px-2.5 py-1.5 font-mono tabular-nums">{s.blotForce || '—'}</td>
                      <td className="px-2.5 py-1.5 font-mono tabular-nums">{s.waitTime || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 3. 电镜表征指标与图片画廊 */}
      {report.cryoChar && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span className="font-semibold">电镜表征与显微图像</span>
            {report.cryoChar.emEquipment && (
              <span className="rounded bg-muted px-1.5 py-0.5">设备：{report.cryoChar.emEquipment}</span>
            )}
            {report.cryoChar.magnification && (
              <span className="text-muted-foreground">{report.cryoChar.magnification}</span>
            )}
          </div>
          {report.cryoChar.imageGroups.map((grp, gi) => (
            <div key={gi} className="space-y-1.5">
              <div className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
                <ImageIcon className="size-3" />
                {grp.title}（{grp.images.length} 张）
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
                {grp.images.map((img, ii) => (
                  <button
                    key={ii}
                    type="button"
                    onClick={() => setLightbox({ images: grp.images, index: ii })}
                    className="group relative overflow-hidden rounded-lg border border-border bg-black/5 text-left transition hover:border-primary"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={img.proxyUrl}
                      alt={img.caption || img.fileName}
                      loading="lazy"
                      className="h-28 w-full object-cover transition group-hover:scale-[1.03]"
                    />
                    <div className="flex items-center justify-between gap-1 bg-background/90 px-2 py-1 text-[10px]">
                      <span className="truncate">{img.caption || img.fileName || '电镜图'}</span>
                      <ZoomIn className="size-3 shrink-0 text-muted-foreground group-hover:text-primary" />
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* 4. 数据处理与结论 */}
      {report.dataProcessing.length > 0 && (
        <div className="flex flex-wrap gap-2 text-[11px]">
          {report.dataProcessing.map((dp, i) => (
            <span key={i} className="rounded bg-muted px-2 py-0.5">
              {dp.label}：<strong>{dp.value}</strong>
            </span>
          ))}
        </div>
      )}

      {report.conclusion && (
        <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/[0.06] px-3 py-2 text-[11px] leading-relaxed">
          <span className="font-semibold text-emerald-700 dark:text-emerald-400">报告结论：</span>
          {report.conclusion}
        </div>
      )}

      {/* 全屏图片灯箱 */}
      {lightbox && (
        <div
          className="fixed inset-0 z-[70] flex flex-col items-center justify-center bg-black/85 p-4 backdrop-blur-xs"
          onClick={() => setLightbox(null)}
        >
          <div className="relative flex max-h-[85vh] max-w-5xl flex-col items-center" onClick={e => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setLightbox(null)}
              className="absolute -right-2 -top-10 inline-flex size-8 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
            >
              <X className="size-4" />
            </button>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={lightbox.images[lightbox.index].proxyUrl}
              alt={lightbox.images[lightbox.index].caption || lightbox.images[lightbox.index].fileName}
              className="max-h-[78vh] max-w-full rounded-lg object-contain shadow-2xl"
            />
            <div className="mt-3 flex items-center gap-4 text-xs text-white/90">
              {lightbox.images.length > 1 && (
                <button
                  type="button"
                  onClick={() => setLightbox(lb => lb ? { ...lb, index: (lb.index - 1 + lb.images.length) % lb.images.length } : null)}
                  className="inline-flex size-7 items-center justify-center rounded-full bg-white/15 hover:bg-white/25"
                >
                  <ChevronLeft className="size-4" />
                </button>
              )}
              <span>
                {lightbox.images[lightbox.index].caption || lightbox.images[lightbox.index].fileName}
                {lightbox.images.length > 1 ? ` (${lightbox.index + 1} / ${lightbox.images.length})` : ''}
              </span>
              {lightbox.images.length > 1 && (
                <button
                  type="button"
                  onClick={() => setLightbox(lb => lb ? { ...lb, index: (lb.index + 1) % lb.images.length } : null)}
                  className="inline-flex size-7 items-center justify-center rounded-full bg-white/15 hover:bg-white/25"
                >
                  <ChevronRight className="size-4" />
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
