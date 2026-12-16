'use client'

import { useEffect, useRef, useState } from 'react'
import { Box, LoaderCircle, Zap } from 'lucide-react'

declare global {
  interface Window {
    molstar?: {
      Viewer: {
        create: (
          element: HTMLElement,
          options?: Record<string, unknown>,
        ) => Promise<{
          loadStructureFromUrl: (url: string, format?: string, isBinary?: boolean) => Promise<void>
          loadVolumeFromUrl: (
            info: { url: string; format: string; isBinary?: boolean },
            isovalues: Array<{ type: 'relative' | 'absolute'; value: number; color: number; alpha?: number }>,
          ) => Promise<void>
          dispose?: () => void
        }>
      }
    }
  }
}

const MOLSTAR_JS = 'https://cdn.jsdelivr.net/npm/molstar@4.5.0/build/viewer/molstar.js'
const MOLSTAR_CSS = 'https://cdn.jsdelivr.net/npm/molstar@4.5.0/build/viewer/molstar.css'

let molstarLoader: Promise<void> | null = null

function loadMolstarAssets(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve()
  if (window.molstar?.Viewer) return Promise.resolve()
  if (!molstarLoader) {
    molstarLoader = new Promise<void>((resolve, reject) => {
      if (!document.querySelector(`link[href="${MOLSTAR_CSS}"]`)) {
        const link = document.createElement('link')
        link.rel = 'stylesheet'
        link.href = MOLSTAR_CSS
        document.head.appendChild(link)
      }
      const existingScript = document.querySelector(`script[src="${MOLSTAR_JS}"]`) as HTMLScriptElement | null
      if (existingScript) {
        existingScript.addEventListener('load', () => resolve(), { once: true })
        existingScript.addEventListener('error', () => reject(new Error('Mol* 脚本加载失败')), { once: true })
        return
      }
      const script = document.createElement('script')
      script.src = MOLSTAR_JS
      script.async = true
      script.onload = () => resolve()
      script.onerror = () => reject(new Error('无法加载 Mol* 3D 渲染引擎，请检查网络连接'))
      document.head.appendChild(script)
    }).catch(err => {
      molstarLoader = null
      throw err
    })
  }
  return molstarLoader
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return ''
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

interface MrcCompressionInfo {
  dimsLabel: string
  origBytes: number
  newBytes: number
}

export function MolstarViewer({
  fileUrl,
  fileName,
  ext,
}: {
  fileUrl: string
  fileName: string
  ext: string
}) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [loadingTip, setLoadingTip] = useState<string>('')
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [mrcInfo, setMrcInfo] = useState<MrcCompressionInfo | null>(null)

  const lowerExt = ext.toLowerCase()
  const isVolume = ['mrc', 'map', 'ccp4'].includes(lowerExt)

  useEffect(() => {
    let disposed = false
    let viewerInstance: { dispose?: () => void } | null = null
    let objectUrl: string | null = null

    async function init() {
      setStatus('loading')
      setErrorMsg(null)
      setMrcInfo(null)
      setLoadingTip(
        isVolume
          ? '正在服务端降采样压缩 Cryo-EM 密度图至 ≤128³ 轮廓模式，加快 3D 预览…'
          : '正在加载 Mol* 3D 引擎并解析原子坐标…',
      )

      try {
        // 并行加载 Mol* 静态资源与（若是密度图）服务端降采样 MRC 二进制流
        const volumeFetchPromise = isVolume
          ? fetch(fileUrl).then(async res => {
              if (!res.ok) {
                const errJson = await res.json().catch(() => null)
                throw new Error(errJson?.error || `密度图加载失败 (HTTP ${res.status})`)
              }
              const dsHeader = res.headers.get('X-Mrc-Downsampled')
              const origBytes = Number(res.headers.get('X-Mrc-Orig-Bytes') || '0')
              const newBytes = Number(res.headers.get('X-Mrc-New-Bytes') || '0')
              const blob = await res.blob()
              return { blob, dsHeader, origBytes, newBytes }
            })
          : Promise.resolve(null)

        const [, volData] = await Promise.all([loadMolstarAssets(), volumeFetchPromise])
        if (disposed || !containerRef.current || !window.molstar?.Viewer) return

        setLoadingTip(isVolume ? '正在渲染 3D 等值面轮廓…' : '正在渲染蛋白 3D 结构…')

        containerRef.current.innerHTML = ''
        const viewer = await window.molstar.Viewer.create(containerRef.current, {
          layoutIsExpanded: false,
          layoutShowControls: true,
          layoutShowRemoteState: false,
          layoutShowSequence: !isVolume,
          layoutShowLog: false,
          layoutShowLeftPanel: false,
          viewportShowExpand: true,
          viewportShowSelectionMode: false,
          viewportShowAnimation: false,
        })
        viewerInstance = viewer
        if (disposed) {
          viewer.dispose?.()
          return
        }

        if (isVolume && volData) {
          if (volData.dsHeader) {
            setMrcInfo({
              dimsLabel: volData.dsHeader.replace('->', ' → '),
              origBytes: volData.origBytes,
              newBytes: volData.newBytes,
            })
          }
          objectUrl = URL.createObjectURL(volData.blob)
          await viewer.loadVolumeFromUrl(
            { url: objectUrl, format: 'ccp4', isBinary: true },
            [{ type: 'relative', value: 1.5, color: 0x3b82f6, alpha: 0.65 }],
          )
        } else {
          const fmt = lowerExt === 'cif' || lowerExt === 'mmcif' ? 'mmcif' : 'pdb'
          await viewer.loadStructureFromUrl(fileUrl, fmt, false)
        }

        if (!disposed) setStatus('ready')
      } catch (e) {
        if (!disposed) {
          setStatus('error')
          setErrorMsg(e instanceof Error ? e.message : 'Mol* 3D 模型加载失败')
        }
      }
    }

    void init()
    return () => {
      disposed = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
      try { viewerInstance?.dispose?.() } catch { /* ignore */ }
    }
  }, [fileUrl, lowerExt, isVolume])

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden rounded-lg border border-border bg-black/95">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-slate-900/90 px-3 py-1.5 text-[11px] text-slate-200">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <Box className="size-3.5 text-sky-400" />
            Mol* 3D {isVolume ? '电镜密度图 (MRC/MAP)' : '蛋白原子结构 (PDB/mmCIF)'} · {fileName}
          </span>
          {mrcInfo && (
            <span
              className="inline-flex items-center gap-1 rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300"
              title="服务端已自动降采样压缩以加速 3D 轮廓预览；需要全分辨率原始密度图请点击右上角「下载原文件」"
            >
              <Zap className="size-2.5" />
              快速轮廓模式：{mrcInfo.dimsLabel}
              {mrcInfo.origBytes > 0 && mrcInfo.newBytes > 0
                ? ` (${formatBytes(mrcInfo.origBytes)} → ${formatBytes(mrcInfo.newBytes)})`
                : ''}
            </span>
          )}
        </div>
        <span className="text-[10px] text-slate-400">
          左键旋转 · 滚轮缩放 · 右键平移{isVolume ? ' · 右侧可调等值面阈值' : ''}
        </span>
      </div>

      <div className="relative min-h-0 flex-1">
        <div ref={containerRef} className="h-full w-full" />

        {status === 'loading' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-950/85 px-6 text-center text-xs text-slate-200">
            <LoaderCircle className="size-5 animate-spin text-sky-400" />
            <span>{loadingTip || '正在加载 Mol* 3D 渲染引擎…'}</span>
          </div>
        )}

        {status === 'error' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-950/90 p-6 text-center text-xs text-rose-300">
            <p className="font-semibold">3D 预览加载失败</p>
            <p className="max-w-md text-[11px] text-slate-300">{errorMsg}</p>
            <p className="text-[10.5px] text-slate-400">可点击右上角「下载原文件」使用 ChimeraX / PyMOL 打开完整精度文件。</p>
          </div>
        )}
      </div>
    </div>
  )
}
