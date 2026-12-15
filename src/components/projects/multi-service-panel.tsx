'use client'

import { Layers, RefreshCw } from 'lucide-react'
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
          return (
            <div
              key={svc.serviceId}
              onClick={() => onSelectCode(active ? null : svc.code)}
              className={cn(
                'cursor-pointer rounded-lg border p-2.5 transition-colors',
                active
                  ? 'border-primary bg-primary/5'
                  : 'border-border bg-background/50 hover:border-primary/40',
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-[10px] font-semibold text-primary">{svc.code}</span>
                    <span className="truncate text-xs font-medium">{svc.name}</span>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-2.5 gap-y-0.5 text-[10px] text-muted-foreground">
                    {svc.contractNo && <span>合同：{svc.contractNo}</span>}
                    {svc.category && <span>{svc.category}</span>}
                    <span>状态：{svc.status}</span>
                    <span>样品 {svc.sampleCount} · 节点 {svc.nodeCount} · 报告 {svc.reportCount}</span>
                  </div>
                </div>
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
          )
        })}
      </div>
    </div>
  )
}
