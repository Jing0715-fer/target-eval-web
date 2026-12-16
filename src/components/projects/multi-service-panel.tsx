'use client'

import { useState } from 'react'
import { ChevronDown, ChevronRight, Layers, RefreshCw } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { ProjectGeniusServiceMeta } from '@/lib/projects/service'

export function MultiServicePanel({
  services,
  selectedCode,
  onSelectCode,
  onRefreshService,
  refreshingId,
}: {
  services: ProjectGeniusServiceMeta[]
  selectedCode: string | null
  onSelectCode: (code: string | null) => void
  onRefreshService?: (service: ProjectGeniusServiceMeta) => void
  refreshingId?: string | null
}) {
  const [expandedId, setExpandedId] = useState<string | null>(null)

  if (!services || services.length === 0) return null

  return (
    <div className="rounded-xl border border-border bg-card p-3.5">
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold">
          <Layers className="size-3.5 text-primary" />
          关联 Genius 实验服务单（{services.length}）
        </div>
        {selectedCode && (
          <button
            type="button"
            onClick={() => onSelectCode(null)}
            className="text-[11px] text-primary hover:underline"
          >
            显示全部服务记录
          </button>
        )}
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        {services.map(svc => {
          const active = selectedCode === svc.code
          const expanded = expandedId === svc.serviceId
          return (
            <div
              key={svc.serviceId}
              onClick={() => onSelectCode(active ? null : svc.code)}
              className={cn(
                'cursor-pointer rounded-lg border p-2.5 transition-colors',
                active
                  ? 'border-primary bg-primary/5'
                  : 'border-border bg-background/50 hover:border-primary/40',
                expanded && 'sm:col-span-2',
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-[10px] font-semibold text-primary">{svc.code}</span>
                    <span className="truncate text-xs font-medium">{svc.name}</span>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-2.5 gap-y-0.5 text-[10px] text-muted-foreground">
                    {svc.contractNo && <span>合同：{svc.contractNo}</span>}
                    {svc.category && <span>{svc.category}</span>}
                    <span>状态：{svc.status}</span>
                    <span>样品 {svc.sampleCount} · 步骤 {svc.nodeCount} · 报告 {svc.reportCount}</span>
                  </div>
                  {svc.sampleNames && svc.sampleNames.length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {svc.sampleNames.slice(0, 4).map(name => (
                        <span key={name} className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                          {name}
                        </span>
                      ))}
                      {svc.sampleCount > svc.sampleNames.length && (
                        <span className="text-[10px] text-muted-foreground">+{svc.sampleCount - svc.sampleNames.length}</span>
                      )}
                    </div>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={e => {
                      e.stopPropagation()
                      setExpandedId(expanded ? null : svc.serviceId)
                    }}
                    title="展开查看服务单完整信息"
                    className="inline-flex h-6 items-center gap-0.5 rounded border border-border px-1.5 text-[10px] text-muted-foreground hover:bg-accent hover:text-foreground"
                  >
                    {expanded ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
                    详情
                  </button>
                  {onRefreshService && (
                    <button
                      type="button"
                      disabled={refreshingId === svc.serviceId}
                      onClick={e => {
                        e.stopPropagation()
                        onRefreshService(svc)
                      }}
                      title="单独增量刷新此服务单"
                      className="inline-flex size-6 shrink-0 items-center justify-center rounded border border-border text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40"
                    >
                      <RefreshCw className={cn('size-3', refreshingId === svc.serviceId && 'animate-spin')} />
                    </button>
                  )}
                </div>
              </div>

              {/* 展开后的服务单详细信息 */}
              {expanded && (
                <div
                  className="mt-2.5 space-y-2 border-t border-border pt-2.5 text-[10.5px]"
                  onClick={e => e.stopPropagation()}
                >
                  <div className="grid gap-1.5 sm:grid-cols-2">
                    <div><span className="text-muted-foreground">服务 ID：</span><span className="font-mono">{svc.serviceId}</span></div>
                    {svc.orderId && <div><span className="text-muted-foreground">订单 ID：</span><span className="font-mono">{svc.orderId}</span></div>}
                    {svc.contract && (
                      <>
                        <div><span className="text-muted-foreground">合同金额：</span><span className="font-mono font-medium">{svc.contract.currency} {svc.contract.totalAmount}</span></div>
                        <div><span className="text-muted-foreground">签约日期：</span><span>{svc.contract.signDateStart || '—'}</span></div>
                        {svc.contract.salesName && <div><span className="text-muted-foreground">负责销售：</span><span>{svc.contract.salesName}</span></div>}
                        {svc.contract.operatorNames.length > 0 && <div><span className="text-muted-foreground">运营人员：</span><span>{svc.contract.operatorNames.join('、')}</span></div>}
                      </>
                    )}
                  </div>
                  {svc.nodes && svc.nodes.length > 0 && (
                    <div>
                      <div className="mb-1 font-medium text-foreground">步骤排期摘要：</div>
                      <div className="flex flex-wrap gap-1.5">
                        {svc.nodes.map((n, i) => (
                          <span key={n.id || i} className="rounded border border-border bg-card px-2 py-0.5 text-[10px]">
                            {i + 1}. {n.name} ({n.status})
                            {n.plannedDueDate ? ` · 预期 ${n.plannedDueDate}` : ''}
                            {n.actualDeliveredDate ? ` / 实际 ${n.actualDeliveredDate}` : ''}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  {svc.feeds && svc.feeds.length > 0 && (
                    <div className="text-muted-foreground">
                      最近动态：{svc.feeds[0].message}（{svc.feeds[0].actor || '系统'} · {svc.feeds[0].createdAt}）
                    </div>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
