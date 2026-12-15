'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  ArrowUp,
  Download,
  Eye,
  File,
  Folder,
  LoaderCircle,
  RefreshCw,
} from 'lucide-react'

interface DirEntry {
  name: string
  relPath: string
  isDir: boolean
  size: number
  mtime: string
  ext: string
}

function fmtBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
}

const PREVIEWABLE_EXTS = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.svg', '.gif', '.txt', '.log', '.md', '.csv', '.json', '.star', '.pdb', '.cif'])

export function LocalDirBrowser({
  projectId,
  rootPath,
}: {
  projectId: string
  rootPath: string
}) {
  const [sub, setSub] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [entries, setEntries] = useState<DirEntry[]>([])
  const [totalCount, setTotalCount] = useState(0)
  const [truncated, setTruncated] = useState(false)

  const loadDir = useCallback(async (nextSub: string) => {
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams({ path: rootPath })
      if (nextSub) qs.set('sub', nextSub)
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/folder?${qs.toString()}`).then(r => r.json())
      if (res?.ok) {
        setEntries(res.entries ?? [])
        setTotalCount(res.totalCount ?? 0)
        setTruncated(Boolean(res.truncated))
        setSub(res.currentSub ?? '')
      } else {
        setError(res?.error || '读取本地文件夹失败')
      }
    } catch {
      setError('请求本地文件夹接口异常')
    } finally {
      setLoading(false)
    }
  }, [projectId, rootPath])

  useEffect(() => {
    void loadDir('')
  }, [loadDir])

  function goUp() {
    if (!sub) return
    const parts = sub.split('/').filter(Boolean)
    parts.pop()
    void loadDir(parts.join('/'))
  }

  function fileUrl(relPath: string, download: boolean): string {
    const qs = new URLSearchParams({ path: rootPath, file: relPath })
    if (download) qs.set('download', '1')
    return `/api/projects/${encodeURIComponent(projectId)}/folder?${qs.toString()}`
  }

  return (
    <div className="mt-2 rounded-lg border border-amber-500/30 bg-muted/20 p-2.5 text-[11px]">
      <div className="mb-2 flex flex-wrap items-center gap-1.5 border-b border-border/70 pb-1.5">
        <Folder className="size-3.5 shrink-0 text-amber-600" />
        <span className="truncate font-mono text-[10.5px] text-foreground/90" title={rootPath}>
          {rootPath}{sub ? `/${sub}` : ''}
        </span>
        <span className="text-[10px] text-muted-foreground">
          （共 {totalCount} 项{truncated ? '，仅显示前 200 项' : ''}）
        </span>
        <div className="ml-auto flex items-center gap-1">
          {sub && (
            <button
              type="button"
              onClick={goUp}
              className="inline-flex h-6 items-center gap-1 rounded border border-border bg-background px-1.5 text-[10.5px] hover:bg-accent"
            >
              <ArrowUp className="size-3" />
              上级
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadDir(sub)}
            className="inline-flex h-6 items-center gap-1 rounded border border-border bg-background px-1.5 text-[10.5px] hover:bg-accent"
          >
            <RefreshCw className="size-3" />
            刷新
          </button>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center gap-1.5 py-4 text-muted-foreground">
          <LoaderCircle className="size-3.5 animate-spin text-primary" />
          正在读取目录…
        </div>
      ) : error ? (
        <div className="rounded bg-rose-500/10 px-2.5 py-2 text-rose-700 dark:text-rose-300">
          {error}
        </div>
      ) : entries.length === 0 ? (
        <div className="py-4 text-center text-muted-foreground">该目录下暂无文件</div>
      ) : (
        <div className="max-h-60 divide-y divide-border/50 overflow-y-auto">
          {entries.map(item => (
            <div key={item.relPath} className="flex items-center gap-2 py-1.5">
              {item.isDir ? (
                <button
                  type="button"
                  onClick={() => void loadDir(item.relPath)}
                  className="flex min-w-0 flex-1 items-center gap-1.5 text-left font-medium text-foreground hover:text-primary"
                >
                  <Folder className="size-3.5 shrink-0 text-amber-500" />
                  <span className="truncate">{item.name}</span>
                </button>
              ) : (
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                  <File className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate text-foreground/90" title={item.name}>{item.name}</span>
                </div>
              )}
              {!item.isDir && (
                <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                  {fmtBytes(item.size)}
                </span>
              )}
              <span className="hidden shrink-0 font-mono text-[10px] text-muted-foreground sm:inline">
                {item.mtime}
              </span>
              {!item.isDir && (
                <div className="flex shrink-0 items-center gap-1">
                  {PREVIEWABLE_EXTS.has(item.ext) && (
                    <a
                      href={fileUrl(item.relPath, false)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-5 items-center gap-0.5 rounded border border-primary/30 bg-primary/5 px-1.5 text-[10px] text-primary hover:bg-primary/15"
                    >
                      <Eye className="size-2.5" />
                      预览
                    </a>
                  )}
                  <a
                    href={fileUrl(item.relPath, true)}
                    className="inline-flex h-5 items-center gap-0.5 rounded border border-border bg-background px-1.5 text-[10px] text-muted-foreground hover:bg-accent hover:text-foreground"
                  >
                    <Download className="size-2.5" />
                    下载
                  </a>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
