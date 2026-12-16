'use client'

import { useEffect, useRef, useState } from 'react'
import {
  Copy,
  Download,
  ExternalLink,
  FileText,
  FolderOpen,
  LoaderCircle,
  Pencil,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react'
import { DELIVERABLE_KINDS, DELIVERABLE_STATUSES } from '@/lib/projects/constants'
import { cn } from '@/lib/utils'
import { LocalDirBrowser } from './folder-browser'
import type { PreviewFileTarget } from './genius-file-preview-modal'
import { isLinkableRef, type ProjectDeliverableRow, type ProjectDetail } from './types'

export function DeliverablesTab({
  detail,
  onDetailUpdated,
  onNotice,
  onPreviewFile,
}: {
  detail: ProjectDetail
  onDetailUpdated: (proj: ProjectDetail, msg?: string) => void
  onNotice: (msg: string) => void
  onPreviewFile: (target: PreviewFileTarget) => void
}) {
  const [dFormOpen, setDFormOpen] = useState(false)
  const [editingDeliverableId, setEditingDeliverableId] = useState<string | null>(null)
  const [dKind, setDKind] = useState('protein_qc')
  const [dTitle, setDTitle] = useState('')
  const [dVersion, setDVersion] = useState('v1.0')
  const [dStatus, setDStatus] = useState('ready')
  const [dFileRef, setDFileRef] = useState('')
  const [dNotes, setDNotes] = useState('')
  const [dSourceMode, setDSourceMode] = useState<'upload' | 'local_dir' | 'link'>('upload')
  const [dLocalDirInput, setDLocalDirInput] = useState('')
  const [verifyingDir, setVerifyingDir] = useState(false)
  const [dirVerifyMsg, setDirVerifyMsg] = useState<string | null>(null)
  const [expandedDirIds, setExpandedDirIds] = useState<Record<string, boolean>>({})
  const [uploadingFile, setUploadingFile] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setDFormOpen(false)
    setEditingDeliverableId(null)
    setExpandedDirIds({})
    setDirVerifyMsg(null)
  }, [detail.id])

  function resetDeliverableForm() {
    setEditingDeliverableId(null)
    setDKind('protein_qc')
    setDTitle('')
    setDVersion('v1.0')
    setDStatus('ready')
    setDFileRef('')
    setDNotes('')
    setDSourceMode('upload')
    setDLocalDirInput('')
    setDirVerifyMsg(null)
  }

  function startEditDeliverable(d: ProjectDeliverableRow) {
    setEditingDeliverableId(d.id)
    setDKind(d.kind)
    setDTitle(d.title)
    setDVersion(d.version ?? 'v1.0')
    setDStatus(d.status)
    setDFileRef(d.fileRef ?? '')
    setDNotes(d.notes ?? '')
    if (d.fileRef?.startsWith('local-dir://')) {
      setDSourceMode('local_dir')
      setDLocalDirInput(d.fileRef.slice('local-dir://'.length))
    } else if (d.fileRef?.startsWith('/api/projects/')) {
      setDSourceMode('upload')
      setDLocalDirInput('')
    } else {
      setDSourceMode('link')
      setDLocalDirInput('')
    }
    setDirVerifyMsg(null)
    setDFormOpen(true)
  }

  async function handleVerifyLocalDir() {
    if (!dLocalDirInput.trim() || verifyingDir) return
    setVerifyingDir(true)
    setDirVerifyMsg(null)
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}/folder`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: dLocalDirInput.trim() }),
      }).then(r => r.json())
      if (res?.ok && res.fileRef) {
        setDFileRef(res.fileRef)
        setDLocalDirInput(res.resolvedPath)
        if (!dTitle.trim()) {
          const base = String(res.resolvedPath).split(/[/\\]/).filter(Boolean).pop() || '本地交付目录'
          setDTitle(`${base}（本地文件夹）`)
        }
        setDirVerifyMsg(`路径有效：含 ${res.fileCount} 个文件、${res.dirCount} 个子目录`)
      } else {
        setDirVerifyMsg(`校验失败：${res?.error || '无法读取该目录'}`)
      }
    } catch {
      setDirVerifyMsg('校验请求失败')
    } finally {
      setVerifyingDir(false)
    }
  }

  async function handleUploadFile(file: File) {
    if (uploadingFile) return
    setUploadingFile(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}/files`, {
        method: 'POST',
        body: fd,
      }).then(r => r.json())
      if (res?.ok && res.fileUrl) {
        setDFileRef(res.fileUrl)
        if (!dTitle.trim()) {
          setDTitle(res.fileName.replace(/\.[^.]+$/, ''))
        }
        onNotice(`附件「${res.fileName}」上传成功，请点击保存交付物`)
      } else {
        onNotice(res?.error || '附件上传失败')
      }
    } catch {
      onNotice('附件上传请求失败')
    } finally {
      setUploadingFile(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  async function handleSaveDeliverable(e: React.FormEvent) {
    e.preventDefault()
    if (!dTitle.trim() || submitting) return
    setSubmitting(true)
    try {
      const payload = {
        ...(editingDeliverableId ? { deliverableId: editingDeliverableId } : {}),
        kind: dKind,
        title: dTitle,
        version: dVersion,
        status: dStatus,
        fileRef: dSourceMode === 'local_dir' && dLocalDirInput.trim() && !dFileRef.startsWith('local-dir://')
          ? `local-dir://${dLocalDirInput.trim()}`
          : dFileRef,
        notes: dNotes,
      }
      const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}/deliverables`, {
        method: editingDeliverableId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }).then(r => r.json())
      if (res?.ok && res.project) {
        const isEdit = Boolean(editingDeliverableId)
        resetDeliverableForm()
        setDFormOpen(false)
        onDetailUpdated(
          res.project as ProjectDetail,
          isEdit ? '交付物已更新并同步知识库' : '已新增项目交付物并同步至知识库',
        )
      }
    } finally {
      setSubmitting(false)
    }
  }

  async function handleDeliverableStatus(deliverableId: string, status: string) {
    const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}/deliverables`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deliverableId, status }),
    }).then(r => r.json()).catch(() => null)
    if (res?.ok && res.project) {
      onDetailUpdated(res.project as ProjectDetail)
    }
  }

  async function handleDeleteDeliverable(deliverableId: string) {
    if (!confirm('确认删除该交付物记录？')) return
    const res = await fetch(`/api/projects/${encodeURIComponent(detail.id)}/deliverables?deliverableId=${encodeURIComponent(deliverableId)}`, {
      method: 'DELETE',
    }).then(r => r.json()).catch(() => null)
    if (res?.ok && res.project) {
      onDetailUpdated(res.project as ProjectDetail, '已删除交付物并同步知识库')
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-[11px] text-muted-foreground">
          支持直接上传质检 PDF/胶图/SEC/PPT/PDB/CIF/ZIP 附件（最大 30 MB），或填写网盘与路径链接。
        </p>
        <button
          type="button"
          onClick={() => {
            if (dFormOpen) { setDFormOpen(false); resetDeliverableForm() }
            else { resetDeliverableForm(); setDFormOpen(true) }
          }}
          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground hover:opacity-90"
        >
          <Plus className="size-3.5" />
          {dFormOpen ? '收起表单' : '新增交付物'}
        </button>
      </div>

      {dFormOpen && (
        <form onSubmit={handleSaveDeliverable} className="space-y-2 rounded-xl border border-primary/25 bg-muted/20 p-3">
          <div className="text-xs font-semibold">
            {editingDeliverableId ? '编辑交付物' : '新增项目交付物'}
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
            <select value={dKind} onChange={e => setDKind(e.target.value)} className="h-8 rounded-md border border-border bg-background px-2 text-xs">
              {DELIVERABLE_KINDS.map(k => <option key={k.key} value={k.key}>{k.label}</option>)}
            </select>
            <input value={dTitle} onChange={e => setDTitle(e.target.value)} required placeholder="交付物名称*" className="h-8 rounded-md border border-border bg-background px-2 text-xs sm:col-span-2" />
            <select value={dStatus} onChange={e => setDStatus(e.target.value)} className="h-8 rounded-md border border-border bg-background px-2 text-xs">
              {DELIVERABLE_STATUSES.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-muted-foreground">文件来源：</span>
            {([
              ['upload', '上传附件'],
              ['local_dir', '绑定本地文件夹'],
              ['link', '外部链接 / 路径'],
            ] as const).map(([mKey, mLbl]) => (
              <button
                key={mKey}
                type="button"
                onClick={() => { setDSourceMode(mKey); setDirVerifyMsg(null) }}
                className={cn(
                  'rounded border px-2 py-0.5 font-medium transition',
                  dSourceMode === mKey
                    ? 'border-primary bg-primary/10 text-primary'
                    : 'border-border bg-background text-muted-foreground hover:text-foreground',
                )}
              >
                {mLbl}
              </button>
            ))}
          </div>
          {dSourceMode === 'local_dir' ? (
            <div className="space-y-1.5">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                <input value={dVersion} onChange={e => setDVersion(e.target.value)} placeholder="版本（如 v1.0）" className="h-7 rounded-md border border-border bg-background px-2 text-[11px]" />
                <input
                  value={dLocalDirInput}
                  onChange={e => {
                    setDLocalDirInput(e.target.value)
                    setDFileRef(e.target.value.trim() ? `local-dir://${e.target.value.trim()}` : '')
                  }}
                  placeholder="输入服务器/本机绝对目录，如 /data/cryoem/PRJ-001 或 D:\Data\EGFR"
                  className="h-7 rounded-md border border-border bg-background px-2 font-mono text-[11px] sm:col-span-2"
                />
                <button
                  type="button"
                  disabled={verifyingDir || !dLocalDirInput.trim()}
                  onClick={() => void handleVerifyLocalDir()}
                  className="inline-flex h-7 w-full items-center justify-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 text-[11px] font-medium text-amber-700 hover:bg-amber-500/20 disabled:opacity-50 dark:text-amber-300"
                >
                  {verifyingDir ? <LoaderCircle className="size-3 animate-spin" /> : <FolderOpen className="size-3" />}
                  {verifyingDir ? '校验中…' : '校验文件夹'}
                </button>
              </div>
              {dirVerifyMsg && (
                <div className={cn(
                  'text-[11px]',
                  dirVerifyMsg.startsWith('路径有效') ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400',
                )}>
                  {dirVerifyMsg}
                </div>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
              <input value={dVersion} onChange={e => setDVersion(e.target.value)} placeholder="版本（如 v1.0）" className="h-7 rounded-md border border-border bg-background px-2 text-[11px]" />
              <input value={dFileRef} onChange={e => setDFileRef(e.target.value)} placeholder={dSourceMode === 'upload' ? '点击右侧上传文件（最大 30 MB）' : '填写网盘链接、NAS 路径或 PDB 链接'} className="h-7 rounded-md border border-border bg-background px-2 text-[11px] sm:col-span-2" />
              {dSourceMode === 'upload' ? (
                <div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    className="hidden"
                    onChange={e => {
                      const f = e.target.files?.[0]
                      if (f) void handleUploadFile(f)
                    }}
                  />
                  <button
                    type="button"
                    disabled={uploadingFile}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex h-7 w-full items-center justify-center gap-1 rounded-md border border-primary/40 bg-primary/5 px-2 text-[11px] font-medium text-primary hover:bg-primary/15 disabled:opacity-50"
                  >
                    {uploadingFile ? <LoaderCircle className="size-3 animate-spin" /> : <Upload className="size-3" />}
                    {uploadingFile ? '上传中…' : '上传附件'}
                  </button>
                </div>
              ) : (
                <div className="flex items-center text-[10.5px] text-muted-foreground">支持 https:// 或内部路径</div>
              )}
            </div>
          )}
          <div className="flex items-center gap-2">
            <input value={dNotes} onChange={e => setDNotes(e.target.value)} placeholder="交付与验收说明（选填）" className="h-7 flex-1 rounded-md border border-border bg-background px-2 text-[11px]" />
            <button type="button" onClick={() => { setDFormOpen(false); resetDeliverableForm() }} className="h-7 rounded-md border border-border px-2.5 text-xs text-muted-foreground hover:bg-accent">
              取消
            </button>
            <button type="submit" disabled={submitting} className="inline-flex h-7 items-center gap-1 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50">
              {editingDeliverableId ? '保存修改' : '添加交付物'}
            </button>
          </div>
        </form>
      )}

      <div className="space-y-2">
        {detail.deliverables.map(d => {
          const isLocalDir = Boolean(d.fileRef?.startsWith('local-dir://'))
          const localDirPath = isLocalDir ? d.fileRef!.slice('local-dir://'.length) : ''
          const dirExpanded = Boolean(expandedDirIds[d.id])
          let geniusFileTarget: PreviewFileTarget | null = null
          if (d.fileRef?.startsWith('/api/genius/file?')) {
            try {
              const u = new URL(d.fileRef, 'http://localhost')
              const fp = u.searchParams.get('path') || ''
              const fn = u.searchParams.get('name') || fp.split('/').pop() || '附件'
              if (fp) {
                geniusFileTarget = {
                  fileName: fn,
                  filePath: fp,
                  fileExtension: fn.split('.').pop()?.toLowerCase(),
                }
              }
            } catch { /* ignore */ }
          }
          return (
            <div key={d.id} className="overflow-hidden rounded-lg border border-border bg-background p-3 text-xs">
              <div className="flex flex-wrap items-start gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded bg-muted px-1.5 py-0.5 text-[10.5px]">
                      {DELIVERABLE_KINDS.find(k => k.key === d.kind)?.label ?? d.kind}
                    </span>
                    {isLocalDir && (
                      <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                        <FolderOpen className="size-2.5" />
                        本地文件夹
                      </span>
                    )}
                    <span className="font-semibold">{d.title}</span>
                    {d.version && <span className="font-mono text-[10.5px] text-muted-foreground">{d.version}</span>}
                    {d.deliveredAt && <span className="font-mono text-[10px] text-muted-foreground">· {d.deliveredAt}</span>}
                  </div>
                  {(d.fileRef || d.notes) && (
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                      {isLocalDir ? (
                        <>
                          <button
                            type="button"
                            onClick={() => setExpandedDirIds(prev => ({ ...prev, [d.id]: !prev[d.id] }))}
                            className="inline-flex items-center gap-1 rounded border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-[10.5px] font-medium text-amber-700 hover:bg-amber-500/20 dark:text-amber-300"
                          >
                            <FolderOpen className="size-3" />
                            {dirExpanded ? '收起文件浏览' : '浏览文件夹内容'}
                          </button>
                          <span className="max-w-[260px] truncate font-mono text-[10.5px]" title={localDirPath}>
                            {localDirPath}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard.writeText(localDirPath).catch(() => undefined)
                              onNotice(`已复制本地文件夹路径：${localDirPath}`)
                            }}
                            title="复制本地路径"
                            className="inline-flex items-center gap-0.5 rounded border border-border px-1.5 py-0.5 text-[10px] hover:bg-accent hover:text-foreground"
                          >
                            <Copy className="size-2.5" />
                            复制
                          </button>
                        </>
                      ) : geniusFileTarget ? (
                        <>
                          <button
                            type="button"
                            onClick={() => onPreviewFile(geniusFileTarget!)}
                            className="inline-flex max-w-full items-center gap-1 rounded-md border border-primary/35 bg-primary/8 px-2 py-0.5 text-[10.5px] font-medium text-primary hover:bg-primary/15"
                            title={`在线预览 ${geniusFileTarget.fileName}`}
                          >
                            <FileText className="size-3 shrink-0" />
                            <span className="max-w-[280px] truncate">{geniusFileTarget.fileName}</span>
                            <span className="shrink-0 opacity-75">· 预览</span>
                          </button>
                          <a
                            href={`/api/genius/file?path=${encodeURIComponent(geniusFileTarget.filePath)}&mode=download&name=${encodeURIComponent(geniusFileTarget.fileName)}`}
                            download={geniusFileTarget.fileName}
                            className="inline-flex items-center gap-0.5 text-[10.5px] text-muted-foreground hover:text-foreground hover:underline"
                          >
                            <Download className="size-3" />
                            下载
                          </a>
                        </>
                      ) : d.fileRef && isLinkableRef(d.fileRef) ? (
                        <a
                          href={d.fileRef}
                          target={d.fileRef.startsWith('/?') ? '_self' : '_blank'}
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                        >
                          {d.fileRef.startsWith('/api/projects/') ? <Download className="size-3" /> : <ExternalLink className="size-3" />}
                          {d.fileRef.startsWith('/api/projects/') ? '预览 / 下载附件' : d.fileRef.startsWith('/?') ? '打开关联评估报告' : '打开外链'}
                        </a>
                      ) : d.fileRef ? (
                        <span className="max-w-full break-all font-mono text-[10.5px]">{d.fileRef}</span>
                      ) : null}
                      {d.notes && <span className="break-words">{d.notes}</span>}
                    </div>
                  )}
                </div>
                <select
                  value={d.status}
                  onChange={e => void handleDeliverableStatus(d.id, e.target.value)}
                  className="h-7 rounded-md border border-border bg-muted/40 px-2 text-[11px] font-medium outline-none"
                >
                  {DELIVERABLE_STATUSES.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
                </select>
                <button type="button" onClick={() => startEditDeliverable(d)} title="编辑交付物" className="inline-flex size-7 items-center justify-center rounded border border-border text-muted-foreground hover:bg-accent hover:text-foreground">
                  <Pencil className="size-3" />
                </button>
                <button type="button" onClick={() => void handleDeleteDeliverable(d.id)} title="删除交付物" className="inline-flex size-7 items-center justify-center rounded border border-border text-muted-foreground hover:bg-rose-500/10 hover:text-rose-600">
                  <Trash2 className="size-3" />
                </button>
              </div>
              {isLocalDir && dirExpanded && (
                <LocalDirBrowser projectId={detail.id} rootPath={localDirPath} />
              )}
            </div>
          )
        })}
        {detail.deliverables.length === 0 && (
          <div className="rounded-lg border border-dashed border-border py-8 text-center text-xs text-muted-foreground">
            暂无交付物记录
          </div>
        )}
      </div>
    </div>
  )
}
