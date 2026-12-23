'use client'

import { useEffect, useState } from 'react'
import {
  ArrowLeft,
  Box,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Eye,
  FileArchive,
  FileText,
  Folder,
  Image as ImageIcon,
  LoaderCircle,
  Presentation,
  Search,
  X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import type { PptxPositionedSlide, PptxSlideElement } from '@/lib/projects/pptx-layout'
import { MolstarViewer } from './molstar-viewer'

export interface PreviewFileTarget {
  fileName: string
  filePath: string
  fileExtension?: string
  fileSize?: number
}

interface ZipEntry {
  path: string
  name: string
  dir: boolean
  size: number
  ext: string
  previewable: boolean
}

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'bmp'])
const TEXT_EXTS = new Set(['docx', 'xlsx', 'xls', 'csv', 'txt', 'md', 'json', 'tsv', 'log'])
const MOL_EXTS = new Set(['pdb', 'ent', 'cif', 'mmcif', 'mrc', 'map', 'ccp4'])

/** 在真实 16:9 画布上按精准坐标与 Z-order 渲染单页 PPTX（支持母版背景、形状色块、旋转、合并单元格表格与等比字号） */
function PptxSlideCanvas({
  slide,
  aspectRatio,
}: {
  slide: PptxPositionedSlide
  aspectRatio: number
}) {
  const elements = slide.elements ?? []

  // 将 PowerPoint pt 字号换算为相对画布宽度的 cqw 单位（标准宽屏 13.33in = 960pt，普屏 10in = 720pt）
  const slideWidthPt = aspectRatio > 1.5 ? 960 : 720

  const renderElement = (el: PptxSlideElement, idx: number) => {
    const baseStyle: React.CSSProperties = {
      position: 'absolute',
      left: `${el.box.x}%`,
      top: `${el.box.y}%`,
      width: `${el.box.w}%`,
      height: `${el.box.h}%`,
      transform: 'rotation' in el && el.rotation ? `rotate(${el.rotation}deg)` : undefined,
      transformOrigin: 'center center',
    }

    if (el.kind === 'shape') {
      return (
        <div
          key={idx}
          style={{
            ...baseStyle,
            backgroundColor: el.bgColor || undefined,
            backgroundImage: el.bgGradient || undefined,
            border: el.borderColor ? `${el.borderWidthPx ?? 1}px solid ${el.borderColor}` : undefined,
            borderRadius: el.borderRadius || undefined,
          }}
        />
      )
    }

    if (el.kind === 'image') {
      return (
        <div key={idx} style={baseStyle} className="overflow-hidden">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={el.src}
            alt={`Slide ${slide.index} image ${idx + 1}`}
            className="h-full w-full object-fill"
          />
        </div>
      )
    }

    if (el.kind === 'table') {
      return (
        <div
          key={idx}
          style={baseStyle}
          className="overflow-hidden"
        >
          <table className="h-full w-full table-fixed border-collapse text-left text-slate-800" style={{ fontSize: 'clamp(8px, 1.08cqw, 14px)' }}>
            {el.colWidthsPct && el.colWidthsPct.length > 0 && (
              <colgroup>
                {el.colWidthsPct.map((w, ci) => (
                  <col key={ci} style={{ width: `${w}%` }} />
                ))}
              </colgroup>
            )}
            <tbody>
              {el.rows.map((row, ri) => (
                <tr key={ri}>
                  {row.map((cell, ci) => (
                    <td
                      key={ci}
                      colSpan={cell.colSpan > 1 ? cell.colSpan : undefined}
                      rowSpan={cell.rowSpan > 1 ? cell.rowSpan : undefined}
                      style={{
                        backgroundColor: cell.bgColor || (ri === 0 ? '#f1f5f9' : ri % 2 === 1 ? '#ffffff' : '#f8fafc'),
                        color: cell.textColor || '#1e293b',
                        fontWeight: cell.bold || ri === 0 ? 600 : 400,
                        textAlign: cell.align || 'left',
                      }}
                      className="break-words border border-slate-300/80 px-1.5 py-0.5 align-middle leading-snug"
                    >
                      {cell.paragraphs && cell.paragraphs.length > 0
                        ? cell.paragraphs.map((p, pi) => (
                            <div key={pi} style={{ textAlign: p.align || cell.align || 'left' }}>
                              {p.runs.map((r, rIdx) => (
                                <span
                                  key={rIdx}
                                  style={{
                                    fontWeight: r.bold ? 700 : undefined,
                                    fontStyle: r.italic ? 'italic' : undefined,
                                    color: r.color || undefined,
                                  }}
                                >
                                  {r.text === '\n' ? <br /> : r.text}
                                </span>
                              ))}
                            </div>
                          ))
                        : cell.text}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
    }

    // 文本框元素（支持垂直对齐、形状填充/渐变/边框、项目符号、斜体/下划线与等比字号）
    const justifyClass =
      el.vAlign === 'middle' ? 'justify-center'
        : el.vAlign === 'bottom' ? 'justify-end'
          : 'justify-start'

    return (
      <div
        key={idx}
        style={{
          ...baseStyle,
          backgroundColor: el.bgColor || 'transparent',
          backgroundImage: el.bgGradient || undefined,
          border: el.borderColor ? `${el.borderWidthPx ?? 1}px solid ${el.borderColor}` : undefined,
          borderRadius: el.borderRadius || undefined,
        }}
        className={cn('flex flex-col overflow-hidden px-1 py-0.5 leading-snug', justifyClass)}
      >
        {el.paragraphs.map((p, pi) => (
          <p
            key={pi}
            style={{ textAlign: p.align || 'left' }}
            className="mb-[0.25em] break-words last:mb-0"
          >
            {p.bullet && (
              <span
                className="mr-[0.35em]"
                style={{
                  fontSize: `clamp(8px, ${Number((((p.runs[0]?.fontSizePt ?? 13) / slideWidthPt) * 100).toFixed(3))}cqw, 38px)`,
                  color: p.runs[0]?.color || '#334155',
                }}
              >
                {p.bullet}
              </span>
            )}
            {p.runs.map((r, ri) => {
              if (r.text === '\n') return <br key={ri} />
              const pt = r.fontSizePt ?? 13
              const cqw = Number(((pt / slideWidthPt) * 100).toFixed(3))
              return (
                <span
                  key={ri}
                  style={{
                    fontSize: `clamp(8px, ${cqw}cqw, 42px)`,
                    fontWeight: r.bold ? 700 : 400,
                    fontStyle: r.italic ? 'italic' : undefined,
                    textDecoration: r.underline ? 'underline' : undefined,
                    color: r.color || '#1e293b',
                    fontFamily: r.fontFamily ? `"${r.fontFamily}", sans-serif` : undefined,
                  }}
                >
                  {r.text}
                </span>
              )
            })}
          </p>
        ))}
      </div>
    )
  }

  return (
    <div
      className="relative mx-auto w-full max-w-4xl overflow-hidden rounded-lg border border-slate-300/90 shadow-md"
      style={{
        aspectRatio: String(aspectRatio || 16 / 9),
        backgroundColor: slide.bgColor || '#ffffff',
        backgroundImage: slide.bgGradient || undefined,
        containerType: 'inline-size',
      }}
    >
      {slide.bgImage && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={slide.bgImage}
          alt=""
          className="pointer-events-none absolute inset-0 h-full w-full object-cover"
        />
      )}
      {elements.length > 0 ? (
        elements.map((el, idx) => renderElement(el, idx))
      ) : (
        <div className="relative flex h-full flex-col justify-center gap-2 p-8 text-slate-700">
          <h3 className="text-lg font-bold">{slide.title}</h3>
          {slide.texts.map((t, i) => (
            <p key={i} className="text-xs leading-relaxed">• {t}</p>
          ))}
        </div>
      )}
    </div>
  )
}

export function GeniusFilePreviewModal({
  file,
  onClose,
}: {
  file: PreviewFileTarget | null
  onClose: () => void
}) {
  const [loading, setLoading] = useState(false)
  const [textContent, setTextContent] = useState<string | null>(null)
  const [slides, setSlides] = useState<PptxPositionedSlide[]>([])
  const [slideAspectRatio, setSlideAspectRatio] = useState<number>(16 / 9)
  const [activeSlide, setActiveSlide] = useState(0)
  const [pptxPdfReady, setPptxPdfReady] = useState<boolean | null>(null)
  const [zipEntries, setZipEntries] = useState<ZipEntry[]>([])
  const [zipMeta, setZipMeta] = useState<{ totalFiles: number; cached?: boolean } | null>(null)
  const [zipQuery, setZipQuery] = useState('')
  const [activeZipEntry, setActiveZipEntry] = useState<ZipEntry | null>(null)
  const [error, setError] = useState<string | null>(null)

  const displayFileName = activeZipEntry ? activeZipEntry.name : (file?.fileName ?? '')
  const ext = (
    activeZipEntry
      ? activeZipEntry.ext
      : (file?.fileExtension || file?.fileName.split('.').pop() || '')
  ).toLowerCase()

  const isImage = IMAGE_EXTS.has(ext)
  const isPdf = ext === 'pdf'
  const isPptx = ext === 'pptx'
  const isZip = ext === 'zip' && !activeZipEntry
  const isMol3d = MOL_EXTS.has(ext)
  const isTextDoc = TEXT_EXTS.has(ext)

  // 构造当前文件（含 ZIP 内嵌套文件）的代理 URL
  const buildProxyUrl = (mode: string) => {
    if (!file) return ''
    if (activeZipEntry) {
      return `/api/genius/file?path=${encodeURIComponent(file.filePath)}&mode=zip_entry&entry=${encodeURIComponent(activeZipEntry.path)}&submode=${encodeURIComponent(mode)}&name=${encodeURIComponent(activeZipEntry.name)}`
    }
    return `/api/genius/file?path=${encodeURIComponent(file.filePath)}&mode=${encodeURIComponent(mode)}&name=${encodeURIComponent(file.fileName)}`
  }

  const inlineUrl = buildProxyUrl('inline')
  const downloadUrl = buildProxyUrl('download')
  const pptxPdfUrl = buildProxyUrl('pptx_pdf')

  // 切换顶层文件时重置 ZIP 子状态
  useEffect(() => {
    setActiveZipEntry(null)
    setZipEntries([])
    setZipMeta(null)
    setZipQuery('')
  }, [file?.filePath])

  // PPTX 键盘左右翻页支持
  useEffect(() => {
    if (!isPptx || slides.length === 0) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') setActiveSlide(i => Math.max(0, i - 1))
      if (e.key === 'ArrowRight') setActiveSlide(i => Math.min(slides.length - 1, i + 1))
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isPptx, slides.length])

  useEffect(() => {
    if (!file) return
    setError(null)
    setTextContent(null)
    setSlides([])
    setActiveSlide(0)
    setPptxPdfReady(null)

    if (isImage || isPdf || isMol3d) {
      setLoading(false)
      return
    }

    let active = true
    setLoading(true)

    // 1) ZIP 压缩包目录列表（服务端磁盘缓存 + 末尾 64KB Central Directory 秒读）
    if (isZip) {
      fetch(buildProxyUrl('zip'))
        .then(r => r.json())
        .then(res => {
          if (!active) return
          if (res?.ok && Array.isArray(res.entries)) {
            setZipEntries(res.entries as ZipEntry[])
            setZipMeta({ totalFiles: Number(res.totalFiles) || res.entries.length, cached: Boolean(res.cached) })
          } else {
            setError(res?.error || '无法读取 ZIP 文件列表')
          }
        })
        .catch(() => { if (active) setError('请求 ZIP 目录异常，请检查网络或直接下载原文件') })
        .finally(() => { if (active) setLoading(false) })
      return () => { active = false }
    }

    // 2) PPTX：快速检测是否有 LibreOffice PDF，否则立即渲染精准 16:9 坐标画布
    if (isPptx) {
      fetch(pptxPdfUrl, { method: 'GET' })
        .then(async res => {
          if (!active) return
          if (res.ok && (res.headers.get('content-type') || '').includes('application/pdf')) {
            setPptxPdfReady(true)
            return
          }
          setPptxPdfReady(false)
          const fb = await fetch(buildProxyUrl('pptx')).then(r => r.json()).catch(() => null)
          if (!active) return
          if (fb?.ok && Array.isArray(fb.slides)) {
            setSlides(fb.slides as PptxPositionedSlide[])
            if (typeof fb.aspectRatio === 'number' && fb.aspectRatio > 0.5) {
              setSlideAspectRatio(fb.aspectRatio)
            }
          } else {
            setError(fb?.error || 'PPTX 预览失败，请下载原文件查看')
          }
        })
        .catch(() => { if (active) setError('请求 PPTX 预览异常') })
        .finally(() => { if (active) setLoading(false) })
      return () => { active = false }
    }

    // 3) DOCX / XLSX / CSV / TXT
    if (isTextDoc) {
      fetch(buildProxyUrl('text'))
        .then(r => r.json())
        .then(res => {
          if (!active) return
          if (res?.ok && typeof res.text === 'string') setTextContent(res.text)
          else setError(res?.error || '文档预览提取失败')
        })
        .catch(() => { if (active) setError('请求文档预览异常') })
        .finally(() => { if (active) setLoading(false) })
      return () => { active = false }
    }

    setLoading(false)
    return () => { active = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file?.filePath, activeZipEntry?.path, ext])

  if (!file) return null

  const currentSlide = slides[activeSlide] ?? null
  const filteredZipEntries = zipQuery.trim()
    ? zipEntries.filter(e => e.path.toLowerCase().includes(zipQuery.trim().toLowerCase()))
    : zipEntries

  return (
    <div
      className="fixed inset-0 z-[75] flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="te-card flex h-[88vh] w-full max-w-6xl flex-col overflow-hidden shadow-2xl dark:bg-[#141720]"
        onClick={e => e.stopPropagation()}
      >
        {/* 顶栏 */}
        <div className="te-tray flex items-center justify-between gap-3 border-b border-border/70 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            {activeZipEntry && (
              <button
                type="button"
                onClick={() => setActiveZipEntry(null)}
                className="te-btn-secondary inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-[11px]"
              >
                <ArrowLeft className="size-3" />
                返回 ZIP 列表
              </button>
            )}
            {isImage
              ? <ImageIcon className="size-4 shrink-0 text-[#3b5bdb] dark:text-[#748ffc]" />
              : isPptx
                ? <Presentation className="size-4 shrink-0 text-orange-500" />
                : isZip
                  ? <FileArchive className="size-4 shrink-0 text-amber-600" />
                  : isMol3d
                    ? <Box className="size-4 shrink-0 text-sky-500" />
                    : <FileText className="size-4 shrink-0 text-[#3b5bdb] dark:text-[#748ffc]" />}
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold">{displayFileName}</div>
              <div className="text-[10.5px] tabular-nums text-muted-foreground">
                {ext.toUpperCase() || 'FILE'}
                {activeZipEntry
                  ? ` · 来自 ${file.fileName} (${Math.max(1, Math.round(activeZipEntry.size / 1024))} KB)`
                  : file.fileSize
                    ? ` · ${file.fileSize >= 1024 * 1024 ? `${(file.fileSize / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(file.fileSize / 1024))} KB`}`
                    : ''}
                {isPptx && pptxPdfReady === true && ' · 已转为高保真 PDF'}
                {isPptx && pptxPdfReady === false && slides.length > 0 && ` · 精准 16:9 排版画布（共 ${slides.length} 页）`}
                {isZip && zipMeta && ` · 共 ${zipMeta.totalFiles} 个文件${zipMeta.cached ? ' · 本地缓存秒开' : ''}`}
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {(isPdf || isImage || (isPptx && pptxPdfReady)) && (
              <a
                href={isPptx ? pptxPdfUrl : inlineUrl}
                target="_blank"
                rel="noreferrer"
                className="te-btn-secondary inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-[11px]"
              >
                <ExternalLink className="size-3" />
                新窗口打开
              </a>
            )}
            <a
              href={downloadUrl}
              download={displayFileName}
              className="te-btn-primary inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-[11px] font-medium"
            >
              <Download className="size-3" />
              下载原文件
            </a>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted/80 hover:text-foreground"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>

        {/* 预览主体 */}
        <div className="eval-scroll min-h-0 flex-1 overflow-auto bg-[#f6f7f9] p-3 dark:bg-[#0b0d12]">
          {isMol3d ? (
            <MolstarViewer fileUrl={inlineUrl} fileName={displayFileName} ext={ext} />
          ) : isImage ? (
            <div className="flex h-full items-center justify-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={inlineUrl} alt={displayFileName} className="max-h-full max-w-full rounded-lg object-contain shadow-md" />
            </div>
          ) : isPdf ? (
            <iframe src={inlineUrl} title={displayFileName} className="h-full w-full rounded-lg border border-border bg-white" />
          ) : isPptx ? (
            loading ? (
              <div className="flex h-full flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
                <LoaderCircle className="size-5 animate-spin text-primary" />
                <span>正在解析 PPTX 幻灯片版式与图表坐标…</span>
              </div>
            ) : pptxPdfReady ? (
              <iframe src={pptxPdfUrl} title={displayFileName} className="h-full w-full rounded-lg border border-border bg-white" />
            ) : error ? (
              <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-xs text-destructive">{error}</div>
            ) : slides.length > 0 ? (
              <div className="grid h-full gap-3 md:grid-cols-[200px_1fr]">
                {/* 左侧页面导航栏 */}
                <div className="space-y-1.5 overflow-y-auto rounded-lg border border-border bg-card p-2">
                  {slides.map((sl, i) => (
                    <button
                      key={sl.index}
                      type="button"
                      onClick={() => setActiveSlide(i)}
                      className={cn(
                        'flex w-full items-start gap-2 rounded-md border px-2 py-1.5 text-left text-[11px] transition',
                        activeSlide === i ? 'border-primary bg-primary/10 text-primary' : 'border-transparent hover:bg-accent/50',
                      )}
                    >
                      <span className="mt-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded bg-muted font-mono text-[9.5px] text-foreground">
                        {sl.index}
                      </span>
                      <span className="line-clamp-2 leading-snug">{sl.title}</span>
                    </button>
                  ))}
                </div>

                {/* 右侧精准 16:9 画布 */}
                {currentSlide && (
                  <div className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-border bg-slate-100/70 shadow-xs dark:bg-slate-900/50">
                    <div className="flex items-center justify-between border-b border-border bg-card px-4 py-2 text-xs">
                      <span className="truncate font-semibold">
                        第 {currentSlide.index} / {slides.length} 页 · {currentSlide.title}
                      </span>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="hidden text-[10px] text-muted-foreground sm:inline">支持键盘 ← / → 翻页</span>
                        <button
                          type="button"
                          disabled={activeSlide <= 0}
                          onClick={() => setActiveSlide(i => Math.max(0, i - 1))}
                          className="inline-flex size-6 items-center justify-center rounded border border-border hover:bg-accent disabled:opacity-35"
                        >
                          <ChevronLeft className="size-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={activeSlide >= slides.length - 1}
                          onClick={() => setActiveSlide(i => Math.min(slides.length - 1, i + 1))}
                          className="inline-flex size-6 items-center justify-center rounded border border-border hover:bg-accent disabled:opacity-35"
                        >
                          <ChevronRight className="size-3.5" />
                        </button>
                      </div>
                    </div>
                    <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-4">
                      <PptxSlideCanvas slide={currentSlide} aspectRatio={slideAspectRatio} />
                    </div>
                  </div>
                )}
              </div>
            ) : null
          ) : isZip ? (
            loading ? (
              <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-xs text-muted-foreground">
                <LoaderCircle className="size-5 animate-spin text-primary" />
                <span>正在极速读取 ZIP 压缩包目录结构…</span>
                <span className="text-[10.5px] text-muted-foreground/80">
                  大压缩包首次预览会流式缓存至本地磁盘，后续打开与预览包内文件均为毫秒级
                </span>
              </div>
            ) : error ? (
              <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-xs text-destructive">{error}</div>
            ) : (
              <div className="flex h-full flex-col gap-2.5">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                  <input
                    value={zipQuery}
                    onChange={e => setZipQuery(e.target.value)}
                    placeholder="按文件名或路径筛选压缩包内部文件（支持直接预览包内 PDF / 图片 / PPTX / PDB / MRC）…"
                    className="h-8 w-full rounded-md border border-border bg-background pl-8 pr-3 text-xs outline-none focus:border-primary"
                  />
                </div>
                <div className="min-h-0 flex-1 overflow-auto rounded-lg border border-border bg-card">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 border-b border-border bg-muted/50 text-[11px] text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2 font-medium">文件路径</th>
                        <th className="w-20 px-3 py-2 font-medium">类型</th>
                        <th className="w-24 px-3 py-2 font-medium">大小</th>
                        <th className="w-36 px-3 py-2 text-right font-medium">操作</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70">
                      {filteredZipEntries.map(en => (
                        <tr key={en.path} className="hover:bg-accent/35">
                          <td className="px-3 py-1.5 font-mono text-[11px]">
                            <span className="inline-flex items-center gap-1.5">
                              {en.dir
                                ? <Folder className="size-3.5 text-amber-500" />
                                : MOL_EXTS.has(en.ext)
                                  ? <Box className="size-3.5 text-sky-500" />
                                  : <FileText className="size-3.5 text-muted-foreground" />}
                              <span className={en.dir ? 'font-medium text-foreground' : 'text-foreground/90'}>{en.path}</span>
                            </span>
                          </td>
                          <td className="px-3 py-1.5 text-[10.5px] uppercase text-muted-foreground">
                            {en.dir ? '目录' : en.ext || '—'}
                          </td>
                          <td className="px-3 py-1.5 font-mono text-[10.5px] text-muted-foreground">
                            {en.dir ? '—' : en.size >= 1024 * 1024 ? `${(en.size / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(en.size / 1024))} KB`}
                          </td>
                          <td className="px-3 py-1.5 text-right">
                            {!en.dir && (
                              <div className="inline-flex items-center gap-1.5">
                                {en.previewable && (
                                  <button
                                    type="button"
                                    onClick={() => setActiveZipEntry(en)}
                                    className="inline-flex h-6 items-center gap-1 rounded border border-primary/35 bg-primary/10 px-2 text-[10.5px] font-medium text-primary hover:bg-primary/20"
                                  >
                                    <Eye className="size-3" />
                                    {MOL_EXTS.has(en.ext) ? '3D预览' : '预览'}
                                  </button>
                                )}
                                <a
                                  href={`/api/genius/file?path=${encodeURIComponent(file.filePath)}&mode=zip_entry&entry=${encodeURIComponent(en.path)}&submode=download&name=${encodeURIComponent(en.name)}`}
                                  download={en.name}
                                  className="inline-flex h-6 items-center gap-0.5 rounded border border-border px-2 text-[10.5px] text-muted-foreground hover:bg-accent hover:text-foreground"
                                >
                                  <Download className="size-3" />
                                </a>
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )
          ) : isTextDoc ? (
            loading ? (
              <div className="flex h-full items-center justify-center gap-2 text-xs text-muted-foreground">
                <LoaderCircle className="size-4 animate-spin text-primary" />
                正在解析文档内容…
              </div>
            ) : error ? (
              <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-xs text-destructive">{error}</div>
            ) : (
              <pre className="whitespace-pre-wrap break-words rounded-lg border border-border bg-card p-4 font-sans text-xs leading-relaxed text-foreground">
                {textContent || '（文档内容为空）'}
              </pre>
            )
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-xs text-muted-foreground">
              <FileText className="size-10 text-muted-foreground/50" />
              <p>该文件格式（.{ext || '未知'}）暂不支持在线直接渲染，请点击右上角「下载原文件」查看。</p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
