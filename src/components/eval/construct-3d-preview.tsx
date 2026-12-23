'use client'

import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Box, ExternalLink, LoaderCircle, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { ConstructProposal } from '@/lib/agent/construct-designer-agent'
import type { ConstructBiophysics, ConstructStructure3dMeta } from '@/lib/eval/construct-biophysics'

const MOLSTAR_JS = 'https://cdn.jsdelivr.net/npm/molstar@4.5.0/build/viewer/molstar.js'
const MOLSTAR_CSS = 'https://cdn.jsdelivr.net/npm/molstar@4.5.0/build/viewer/molstar.css'

let molstarLoadPromise: Promise<void> | null = null

function ensureMolstarLoaded(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve()
  const w = window as unknown as { molstar?: { Viewer?: unknown } }
  if (w.molstar?.Viewer) return Promise.resolve()
  if (!molstarLoadPromise) {
    molstarLoadPromise = new Promise<void>((resolve, reject) => {
      if (!document.querySelector(`link[href="${MOLSTAR_CSS}"]`)) {
        const link = document.createElement('link')
        link.rel = 'stylesheet'
        link.href = MOLSTAR_CSS
        document.head.appendChild(link)
      }
      const existing = document.querySelector(`script[src="${MOLSTAR_JS}"]`) as HTMLScriptElement | null
      if (existing) {
        existing.addEventListener('load', () => resolve(), { once: true })
        existing.addEventListener('error', () => reject(new Error('Mol* 脚本加载失败')), { once: true })
        return
      }
      const script = document.createElement('script')
      script.src = MOLSTAR_JS
      script.async = true
      script.onload = () => resolve()
      script.onerror = () => reject(new Error('无法加载 Mol* 3D 渲染引擎，请检查网络'))
      document.head.appendChild(script)
    }).catch(err => {
      molstarLoadPromise = null
      throw err
    })
  }
  return molstarLoadPromise
}

interface MolstarViewerHandle {
  loadStructureFromUrl: (url: string, format?: string, isBinary?: boolean) => Promise<void>
  dispose?: () => void
  plugin?: {
    managers?: {
      structure?: {
        hierarchy?: {
          current?: {
            structures?: Array<{
              cell?: { obj?: { data?: unknown } }
            }>
          }
        }
        selection?: {
          clear?: () => void
          fromLoci?: (mode: string, loci: unknown) => void
        }
        focus?: {
          setFromLoci?: (loci: unknown) => void
        }
      }
      camera?: {
        focusLoci?: (loci: unknown) => void
      }
    }
  }
}

export interface Construct3dPreviewProps {
  structure3d: ConstructStructure3dMeta
  constructs: ConstructProposal[]
  biophysicsList: Array<ConstructBiophysics | null>
  activeIndex: number
  onSelectIndex: (idx: number) => void
  onClose: () => void
}

/**
 * P5-1：构建体 3D 边界联动预览面板（基于 Mol* 4.5.0）。
 * 优先加载 AlphaFold DB mmCIF（与 UniProt 1-based 编号严格 1:1 对齐），无 AF 时回退最优 PDB。
 */
export function Construct3dPreview({
  structure3d,
  constructs,
  biophysicsList,
  activeIndex,
  onSelectIndex,
  onClose,
}: Construct3dPreviewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const viewerRef = useRef<MolstarViewerHandle | null>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const activeConstruct = constructs[activeIndex] ?? constructs[0]
  const activeBio = biophysicsList[activeIndex] ?? null

  useEffect(() => {
    let disposed = false

    async function init() {
      setStatus('loading')
      setErrorMsg(null)
      try {
        await ensureMolstarLoaded()
        if (disposed || !containerRef.current) return
        const w = window as unknown as {
          molstar?: {
            Viewer?: {
              create: (el: HTMLElement, opts?: Record<string, unknown>) => Promise<MolstarViewerHandle>
            }
          }
        }
        if (!w.molstar?.Viewer) {
          throw new Error('Mol* Viewer 初始化不可用')
        }
        containerRef.current.innerHTML = ''
        const viewer = await w.molstar.Viewer.create(containerRef.current, {
          layoutIsExpanded: false,
          layoutShowControls: false,
          layoutShowRemoteState: false,
          layoutShowSequence: true,
          layoutShowLog: false,
          layoutShowLeftPanel: false,
          viewportShowExpand: true,
          viewportShowSelectionMode: false,
          viewportShowAnimation: false,
        })
        if (disposed) {
          viewer.dispose?.()
          return
        }
        viewerRef.current = viewer
        await viewer.loadStructureFromUrl(structure3d.url, structure3d.format, false)
        if (!disposed) setStatus('ready')
      } catch (e) {
        if (!disposed) {
          setStatus('error')
          setErrorMsg(e instanceof Error ? e.message : '3D 结构加载失败')
        }
      }
    }

    void init()
    return () => {
      disposed = true
      try {
        viewerRef.current?.dispose?.()
      } catch {
        /* ignore */
      }
      viewerRef.current = null
    }
  }, [structure3d.url, structure3d.format])

  // 当用户切换构建体时，尝试在 Mol* 中高亮并聚焦对应残基区间 [startAa, endAa]
  useEffect(() => {
    if (status !== 'ready' || !activeConstruct || !viewerRef.current) return
    try {
      const w = window as unknown as {
        molstar?: {
          MolScriptBuilder?: {
            struct: {
              generator: {
                atomGroups: (params: Record<string, unknown>) => unknown
              }
            }
            core: {
              logic: { and: (exprs: unknown[]) => unknown }
              rel: { gre: (a: unknown[]) => unknown; lte: (a: unknown[]) => unknown }
            }
          }
          Script?: {
            getStructureSelection: (
              fn: (Q: unknown) => unknown,
              structure: unknown,
            ) => { loci?: unknown }
          }
          StructureSelection?: {
            toLociWithSourceUnits: (sel: unknown) => unknown
          }
        }
      }
      const plugin = viewerRef.current.plugin
      const structure = plugin?.managers?.structure?.hierarchy?.current?.structures?.[0]?.cell?.obj?.data
      const Script = w.molstar?.Script
      const StructureSelection = w.molstar?.StructureSelection
      if (!plugin || !structure || !Script || !StructureSelection) return

      const sel = Script.getStructureSelection(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (Q: any) =>
          Q.struct.generator.atomGroups({
            'residue-test': Q.core.logic.and([
              Q.core.rel.gre([Q.struct.atomProperty.macromolecular.label_seq_id(), activeConstruct.startAa]),
              Q.core.rel.lte([Q.struct.atomProperty.macromolecular.label_seq_id(), activeConstruct.endAa]),
            ]),
          }),
        structure,
      )
      const loci = StructureSelection.toLociWithSourceUnits(sel)
      plugin.managers?.structure?.selection?.clear?.()
      plugin.managers?.structure?.selection?.fromLoci?.('set', loci)
      plugin.managers?.camera?.focusLoci?.(loci)
    } catch {
      // Mol* 版本差异或 PDB 编号偏移时静默降级，不影响 3D 基础查看
    }
  }, [status, activeConstruct])

  return (
    <div className="overflow-hidden rounded-xl border-0 bg-[#0d0f15] text-slate-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_4px_16px_rgba(0,0,0,0.24),0_0_0_1px_rgba(255,255,255,0.08)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_4px_20px_rgba(0,0,0,0.6),0_0_0_1px_rgba(255,255,255,0.08)]">
      {/* 顶栏：结构来源 + 构建体切换 */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] bg-[#12151e] px-3.5 py-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 font-semibold tracking-tight text-slate-100">
            <Box className="size-3.5 text-[#748ffc]" />
            3D 构建体边界校验 · {structure3d.label}
          </span>
          <a
            href={structure3d.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded-md border border-white/[0.1] bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10px] text-slate-300 transition-colors hover:border-white/[0.18] hover:bg-white/[0.09] hover:text-white"
          >
            mmCIF
            <ExternalLink className="size-2.5 opacity-75" />
          </a>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10.5px] text-slate-400 transition-colors hover:bg-white/[0.08] hover:text-white"
        >
          <X className="size-3" />
          关闭 3D
        </button>
      </div>

      {/* 构建体切换条 + 当前构建体理化摘要 */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-white/[0.06] bg-[#0a0c10] px-3.5 py-2">
        {constructs.map((c, idx) => (
          <button
            key={`${c.name}-${idx}`}
            type="button"
            onClick={() => onSelectIndex(idx)}
            className={cn(
              'rounded-md border px-2 py-0.5 font-mono text-[10.5px] transition-all',
              idx === activeIndex
                ? 'border-[#5c7cfa]/60 bg-[#4c6ef5]/20 text-[#bac8ff] shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]'
                : 'border-white/[0.08] bg-white/[0.04] text-slate-300 hover:border-white/[0.16] hover:bg-white/[0.08] hover:text-white',
            )}
          >
            {c.name} ({c.startAa}–{c.endAa})
          </button>
        ))}
        {activeConstruct && activeBio && (
          <span className="ml-auto rounded-md bg-white/[0.04] px-2 py-0.5 font-mono text-[10px] tabular-nums text-slate-300">
            {activeBio.lengthAa} aa · {activeBio.mwKda.toFixed(1)} kDa · pI {activeBio.theoreticalPi.toFixed(2)} · GRAVY{' '}
            {activeBio.gravy.toFixed(2)}
          </span>
        )}
      </div>

      {activeBio && activeBio.boundaryWarnings.length > 0 && (
        <div className="flex items-start gap-1.5 border-b border-amber-500/25 bg-amber-500/[0.09] px-3.5 py-2 text-[10.5px] text-amber-200">
          <AlertTriangle className="mt-0.5 size-3 shrink-0 text-amber-300" />
          <span>{activeBio.boundaryWarnings.join('；')}</span>
        </div>
      )}

      {/* Mol* 3D 画布 */}
      <div className="relative h-[340px] w-full bg-[#0a0c10]">
        <div ref={containerRef} className="h-full w-full" />

        {status === 'loading' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#0a0c10]/85 text-xs text-slate-200">
            <LoaderCircle className="size-5 animate-spin text-[#748ffc]" />
            <span>正在加载 {structure3d.label} 3D 结构…</span>
          </div>
        )}

        {status === 'error' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-[#0a0c10]/90 p-4 text-center text-xs text-rose-300">
            <p className="font-semibold">3D 结构加载失败</p>
            <p className="max-w-md text-[11px] text-slate-300">{errorMsg}</p>
          </div>
        )}
      </div>
    </div>
  )
}
