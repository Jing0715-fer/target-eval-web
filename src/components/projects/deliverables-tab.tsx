'use client'

import { useEffect, useRef, useState } from 'react'
import {
  Box,
  Copy,
  Download,
  ExternalLink,
  FileArchive,
  FileText,
  FolderOpen,
  LoaderCircle,
  Pencil,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react'
import { DELIVERABLE_KINDS, DELIVERABLE_STATUSES } from '@/lib/projects/constants'
import { parseMolvisionDeliverableLink } from '@/lib/projects/molvision-link'
import { MolvisionPreviewCard } from './molvision-preview-card'
import { cn } from '@/lib/utils'
import { DeliveryBundleModal } from './delivery-bundle-modal'
import { LocalDirBrowser } from './folder-browser'
import type { PreviewFileTarget } from './genius-file-preview-modal'
import { isLinkableRef, type ProjectDeliverableRow, type ProjectDetail } from './types'

export function DeliverablesTab({
  detail,
  autoOpenBundle,
  onDetailUpdated,
  onNotice,
  onPreviewFile,
}: {
  detail: ProjectDetail
  autoOpenBundle?: number
  onDetailUpdated: (proj: ProjectDetail, msg?: string) => void
  onNotice: (msg: string) => void
  onPreviewFile: (target: PreviewFileTarget) => void
}) {
  const [dFormOpen, setDFormOpen] = useState(false)
  const [bundleOpen, setBundleOpen] = useState(false)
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
  const [expandedMolvisionIds, setExpandedMolvisionIds] = useState<Record<string, boolean>>({})
  const [uploadingFile, setUploadingFile] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setDFormOpen(false)
    setBundleOpen(false)
    setEditingDeliverableId(null)
    setExpandedDirIds({})
    setExpandedMolvisionIds({})
    setDirVerifyMsg(null)
  }, [detail.id])

  useEffect(() => {
    if (autoOpenBundle && autoOpenBundle > 0) {
      setBundleOpen(true)
    }
  }, [autoOpenBundle])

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
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11.5px] text-[#7b8394] dark:text-[#868e9c]">
          支持直接上传质检 PDF/胶图/SEC/PPT/PDB/CIF/ZIP 附件（最大 30 MB），或一键打包完整项目交付包。
        </p>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => setBundleOpen(true)}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[#3b5bdb]/30 bg-[#3b5bdb]/[0.07] px-3 text-[12px] font-medium text-[#3b5bdb] transition hover:bg-[#3b5bdb]/[0.13] dark:border-[#5c7cfa]/35 dark:bg-[#5c7cfa]/15 dark:text-[#91a7ff] dark:hover:bg-[#5c7cfa]/25"
          >
            <FileArchive className="size-3.5" />
            一键打包交付
          </button>
          <button
            type="button"
            onClick={() => {
              if (dFormOpen) { setDFormOpen(false); resetDeliverableForm() }
              else { resetDeliverableForm(); setDFormOpen(true) }
            }}
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg bg-[#18181b] px-3 text-[12px] font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_1px_2px_rgba(16,24,40,0.18)] transition hover:bg-[#27272a] dark:bg-[#4c6ef5] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_1px_3px_rgba(0,0,0,0.5)] dark:hover:bg-[#3b5bdb]"
          >
            <Plus className="size-3.5" />
            {dFormOpen ? '收起表单' : '新增交付物'}
          </button>
        </div>
      </div>

      {dFormOpen && (
        <form onSubmit={handleSaveDeliverable} className="space-y-2.5 rounded-xl bg-[#f8f9fb] p-4 ring-1 ring-black/[0.06] dark:bg-[#0d0f15] dark:ring-white/[0.07]">
          <div className="text-[12.5px] font-semibold tracking-[-0.01em] text-[#111318] dark:text-[#f3f4f6]">
            {editingDeliverableId ? '编辑交付物' : '新增项目交付物'}
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
            <select value={dKind} onChange={e => setDKind(e.target.value)} className="h-8 rounded-lg bg-white px-2.5 text-[12px] text-[#111318] ring-1 ring-black/[0.08] outline-none focus:ring-2 focus:ring-[#3b5bdb]/35 dark:bg-[#151821] dark:text-[#f3f4f6] dark:ring-white/[0.09]">
              {DELIVERABLE_KINDS.map(k => <option key={k.key} value={k.key}>{k.label}</option>)}
            </select>
            <input value={dTitle} onChange={e => setDTitle(e.target.value)} required placeholder="交付物名称*" className="h-8 rounded-lg bg-white px-2.5 text-[12px] text-[#111318] ring-1 ring-black/[0.08] outline-none focus:ring-2 focus:ring-[#3b5bdb]/35 dark:bg-[#151821] dark:text-[#f3f4f6] dark:ring-white/[0.09] sm:col-span-2" />
            <select value={dStatus} onChange={e => setDStatus(e.target.value)} className="h-8 rounded-lg bg-white px-2.5 text-[12px] text-[#111318] ring-1 ring-black/[0.08] outline-none focus:ring-2 focus:ring-[#3b5bdb]/35 dark:bg-[#151821] dark:text-[#f3f4f6] dark:ring-white/[0.09]">
              {DELIVERABLE_STATUSES.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-[#7b8394] dark:text-[#868e9c]">文件来源：</span>
            <div className="inline-flex flex-wrap gap-0.5 rounded-lg bg-[#eceef2] p-0.5 ring-1 ring-black/[0.05] dark:bg-[#151821] dark:ring-white/[0.06]">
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
                    'rounded-md px-2 py-0.5 font-medium transition',
                    dSourceMode === mKey
                      ? 'bg-white font-semibold text-[#111318] shadow-[0_1px_2px_rgba(16,24,40,0.06)] dark:bg-[#1f2433] dark:text-[#f8f9fb]'
                      : 'text-[#646b7a] hover:text-[#111318] dark:text-[#868e9c] dark:hover:text-[#e5e7eb]',
                  )}
                >
                  {mLbl}
                </button>
              ))}
            </div>
          </div>
          {dSourceMode === 'local_dir' ? (
            <div className="space-y-1.5">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                <input value={dVersion} onChange={e => setDVersion(e.target.value)} placeholder="版本（如 v1.0）" className="h-8 rounded-lg bg-white px-2.5 text-[11.5px] text-[#111318] ring-1 ring-black/[0.08] outline-none focus:ring-2 focus:ring-[#3b5bdb]/35 dark:bg-[#151821] dark:text-[#f3f4f6] dark:ring-white/[0.09]" />
                <input
                  value={dLocalDirInput}
                  onChange={e => {
                    setDLocalDirInput(e.target.value)
                    setDFileRef(e.target.value.trim() ? `local-dir://${e.target.value.trim()}` : '')
                  }}
                  placeholder="输入服务器/本机绝对目录，如 /data/cryoem/PRJ-001 或 D:\Data\EGFR"
                  className="h-8 rounded-lg bg-white px-2.5 font-mono text-[11.5px] text-[#111318] ring-1 ring-black/[0.08] outline-none focus:ring-2 focus:ring-[#3b5bdb]/35 dark:bg-[#151821] dark:text-[#f3f4f6] dark:ring-white/[0.09] sm:col-span-2"
                />
                <button
                  type="button"
                  disabled={verifyingDir || !dLocalDirInput.trim()}
                  onClick={() => void handleVerifyLocalDir()}
                  className="inline-flex h-8 w-full items-center justify-center gap-1 rounded-lg bg-amber-500/[0.1] px-2 text-[11.5px] font-medium text-amber-800 ring-1 ring-amber-500/25 transition hover:bg-amber-500/[0.16] disabled:opacity-50 dark:bg-amber-500/12 dark:text-amber-300 dark:ring-amber-400/25"
                >
                  {verifyingDir ? <LoaderCircle className="size-3 animate-spin" /> : <FolderOpen className="size-3" />}
                  {verifyingDir ? '校验中…' : '校验文件夹'}
                </button>
              </div>
              {dirVerifyMsg && (
                <div className={cn(
                  'text-[11px] font-medium',
                  dirVerifyMsg.startsWith('路径有效') ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400',
                )}>
                  {dirVerifyMsg}
                </div>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
              <input value={dVersion} onChange={e => setDVersion(e.target.value)} placeholder="版本（如 v1.0）" className="h-8 rounded-lg bg-white px-2.5 text-[11.5px] text-[#111318] ring-1 ring-black/[0.08] outline-none focus:ring-2 focus:ring-[#3b5bdb]/35 dark:bg-[#151821] dark:text-[#f3f4f6] dark:ring-white/[0.09]" />
              <input value={dFileRef} onChange={e => setDFileRef(e.target.value)} placeholder={dSourceMode === 'upload' ? '点击右侧上传文件（最大 30 MB）' : '填写网盘链接、NAS 路径或 PDB 链接'} className="h-8 rounded-lg bg-white px-2.5 text-[11.5px] text-[#111318] ring-1 ring-black/[0.08] outline-none focus:ring-2 focus:ring-[#3b5bdb]/35 dark:bg-[#151821] dark:text-[#f3f4f6] dark:ring-white/[0.09] sm:col-span-2" />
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
                    className="inline-flex h-8 w-full items-center justify-center gap-1 rounded-lg bg-[#3b5bdb]/[0.09] px-2 text-[11.5px] font-medium text-[#3b5bdb] ring-1 ring-[#3b5bdb]/20 transition hover:bg-[#3b5bdb]/[0.15] disabled:opacity-50 dark:bg-[#5c7cfa]/15 dark:text-[#91a7ff] dark:ring-[#5c7cfa]/25"
                  >
                    {uploadingFile ? <LoaderCircle className="size-3 animate-spin" /> : <Upload className="size-3" />}
                    {uploadingFile ? '上传中…' : '上传附件'}
                  </button>
                </div>
              ) : (
                <div className="flex items-center text-[10.5px] text-[#7b8394] dark:text-[#868e9c]">支持 https:// 或内部路径</div>
              )}
            </div>
          )}
          <div className="flex items-center gap-2">
            <input value={dNotes} onChange={e => setDNotes(e.target.value)} placeholder="交付与验收说明（选填）" className="h-8 flex-1 rounded-lg bg-white px-2.5 text-[11.5px] text-[#111318] ring-1 ring-black/[0.08] outline-none focus:ring-2 focus:ring-[#3b5bdb]/35 dark:bg-[#151821] dark:text-[#f3f4f6] dark:ring-white/[0.09]" />
            <button type="button" onClick={() => { setDFormOpen(false); resetDeliverableForm() }} className="h-8 rounded-lg bg-white px-3 text-[12px] font-medium text-[#4b5563] ring-1 ring-black/[0.08] transition hover:bg-[#f2f3f6] dark:bg-white/[0.04] dark:text-[#b4bcc9] dark:ring-white/[0.08] dark:hover:bg-white/[0.08]">
              取消
            </button>
            <button type="submit" disabled={submitting} className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#18181b] px-3 text-[12px] font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_1px_2px_rgba(16,24,40,0.18)] transition hover:bg-[#27272a] disabled:opacity-50 dark:bg-[#4c6ef5] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_1px_3px_rgba(0,0,0,0.5)] dark:hover:bg-[#3b5bdb]">
              {editingDeliverableId ? '保存修改' : '添加交付物'}
            </button>
          </div>
        </form>
      )}

      <div className="space-y-2.5">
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
            <div key={d.id} className="overflow-hidden rounded-xl bg-white p-3.5 text-[12px] shadow-[0_1px_2px_rgba(16,24,40,0.04),0_2px_6px_-1px_rgba(16,24,40,0.03),0_0_0_1px_rgba(16,24,40,0.065)] transition dark:bg-[#151821] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.065),0_1px_3px_rgba(0,0,0,0.5),0_0_0_1px_rgba(255,255,255,0.075)]">
              <div className="flex flex-wrap items-start gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded-md bg-[#f2f3f6] px-2 py-0.5 text-[10.5px] font-medium text-[#374151] ring-1 ring-black/[0.05] dark:bg-white/[0.06] dark:text-[#d5dae3] dark:ring-white/[0.07]">
                      {DELIVERABLE_KINDS.find(k => k.key === d.kind)?.label ?? d.kind}
                    </span>
                    {isLocalDir && (
                      <span className="inline-flex items-center gap-0.5 rounded-md bg-amber-500/[0.1] px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">
                        <FolderOpen className="size-2.5" />
                        本地文件夹
                      </span>
                    )}
                    <span className="font-semibold text-[#111318] dark:text-[#f3f4f6]">{d.title}</span>
                    {d.version && <span className="font-mono text-[10.5px] text-[#7b8394] dark:text-[#868e9c]">{d.version}</span>}
                    {d.deliveredAt && <span className="font-mono text-[10px] tabular-nums text-[#8b92a2] dark:text-[#767f8f]">· {d.deliveredAt}</span>}
                  </div>
                  {(d.fileRef || d.notes) && (
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-[#646b7a] dark:text-[#98a0b0]">
                      {isLocalDir ? (
                        <>
                          <button
                            type="button"
                            onClick={() => setExpandedDirIds(prev => ({ ...prev, [d.id]: !prev[d.id] }))}
                            className="inline-flex items-center gap-1 rounded-md bg-amber-500/[0.09] px-2 py-0.5 text-[10.5px] font-medium text-amber-800 ring-1 ring-amber-500/25 transition hover:bg-amber-500/[0.15] dark:bg-amber-500/12 dark:text-amber-300 dark:ring-amber-400/25"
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
                            className="inline-flex items-center gap-0.5 rounded-md bg-white px-1.5 py-0.5 text-[10px] font-medium text-[#4b5563] ring-1 ring-black/[0.08] transition hover:bg-[#f2f3f6] hover:text-[#111318] dark:bg-white/[0.04] dark:text-[#b4bcc9] dark:ring-white/[0.08] dark:hover:bg-white/[0.08]"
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
                            className="inline-flex max-w-full items-center gap-1 rounded-md bg-[#3b5bdb]/[0.09] px-2 py-0.5 text-[10.5px] font-medium text-[#3b5bdb] transition hover:bg-[#3b5bdb]/[0.15] dark:bg-[#5c7cfa]/15 dark:text-[#91a7ff] dark:hover:bg-[#5c7cfa]/25"
                            title={`在线预览 ${geniusFileTarget.fileName}`}
                          >
                            <FileText className="size-3 shrink-0" />
                            <span className="max-w-[280px] truncate">{geniusFileTarget.fileName}</span>
                            <span className="shrink-0 opacity-75">· 预览</span>
                          </button>
                          <a
                            href={`/api/genius/file?path=${encodeURIComponent(geniusFileTarget.filePath)}&mode=download&name=${encodeURIComponent(geniusFileTarget.fileName)}`}
                            download={geniusFileTarget.fileName}
                            className="inline-flex items-center gap-0.5 text-[10.5px] text-[#646b7a] hover:text-[#3b5bdb] hover:underline dark:text-[#98a0b0] dark:hover:text-[#91a7ff]"
                          >
                            <Download className="size-3" />
                            下载
                          </a>
                        </>
                      ) : d.fileRef && parseMolvisionDeliverableLink(d.fileRef) ? (
                        (() => {
                          const mv = parseMolvisionDeliverableLink(d.fileRef)!
                          const mvOpen = Boolean(expandedMolvisionIds[d.id])
                          return (
                            <>
                              <button
                                type="button"
                                onClick={() => setExpandedMolvisionIds(prev => ({ ...prev, [d.id]: !prev[d.id] }))}
                                className="inline-flex items-center gap-1 rounded bg-[#3b5bdb]/[0.09] px-1.5 py-0.5 text-[10.5px] font-medium text-[#3b5bdb] transition hover:bg-[#3b5bdb]/[0.16] dark:bg-[#5c7cfa]/15 dark:text-[#91a7ff]"
                              >
                                <Box className="size-3" />
                                {mvOpen ? '收起 3D 卡片' : '3D 卡片预览'}
                              </button>
                              <a
                                href={mv.reviewUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-0.5 text-[10.5px] font-medium text-[#3b5bdb] hover:underline dark:text-[#748ffc]"
                              >
                                <ExternalLink className="size-3" />
                                打开 3D 审阅
                              </a>
                            </>
                          )
                        })()
                      ) : d.fileRef && isLinkableRef(d.fileRef) ? (
                        <a
                          href={d.fileRef}
                          target={d.fileRef.startsWith('/?') ? '_self' : '_blank'}
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-medium text-[#3b5bdb] hover:underline dark:text-[#748ffc]"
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
                  className="h-7 rounded-md bg-[#f6f7fa] px-2 text-[11px] font-medium text-[#374151] ring-1 ring-black/[0.07] outline-none dark:bg-white/[0.05] dark:text-[#d5dae3] dark:ring-white/[0.08]"
                >
                  {DELIVERABLE_STATUSES.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
                </select>
                <button type="button" onClick={() => startEditDeliverable(d)} title="编辑交付物" className="inline-flex size-7 items-center justify-center rounded-md bg-white text-[#7b8394] ring-1 ring-black/[0.08] transition hover:bg-[#f2f3f6] hover:text-[#111318] dark:bg-white/[0.04] dark:text-[#868e9c] dark:ring-white/[0.08] dark:hover:bg-white/[0.08] dark:hover:text-white">
                  <Pencil className="size-3" />
                </button>
                <button type="button" onClick={() => void handleDeleteDeliverable(d.id)} title="删除交付物" className="inline-flex size-7 items-center justify-center rounded-md bg-white text-[#7b8394] ring-1 ring-black/[0.08] transition hover:bg-rose-50 hover:text-rose-600 hover:ring-rose-500/25 dark:bg-white/[0.04] dark:text-[#868e9c] dark:ring-white/[0.08] dark:hover:bg-rose-500/15 dark:hover:text-rose-400">
                  <Trash2 className="size-3" />
                </button>
              </div>
              {isLocalDir && dirExpanded && (
                <LocalDirBrowser projectId={detail.id} rootPath={localDirPath} />
              )}
              {(() => {
                const mv = expandedMolvisionIds[d.id] ? parseMolvisionDeliverableLink(d.fileRef) : null
                if (!mv) return null
                return (
                  <MolvisionPreviewCard
                    title={d.title}
                    link={mv}
                    projectId={detail.id}
                    deliverableId={d.id}
                    deliverableVersion={d.version}
                    targetId={detail.targetIds[0]}
                    constructName={detail.constructs[0]?.name}
                    onSyncStatus={(nextStatus, reason) => {
                      void handleDeliverableStatus(d.id, nextStatus)
                      onNotice(reason)
                    }}
                    onOutcomeIngested={(res, summary) => {
                      if (res.project) onDetailUpdated(res.project)
                      onNotice(summary)
                    }}
                  />
                )
              })()}
            </div>
          )
        })}
        {detail.deliverables.length === 0 && (
          <div className="rounded-xl border border-dashed border-black/[0.1] bg-[#f8f9fb] py-10 text-center text-xs text-[#7b8394] dark:border-white/[0.1] dark:bg-[#0d0f15] dark:text-[#868e9c]">
            暂无交付物记录
          </div>
        )}
      </div>

      <DeliveryBundleModal
        open={bundleOpen}
        projectId={detail.id}
        projectName={detail.name}
        projectCode={detail.geniusCode || detail.code}
        onClose={() => setBundleOpen(false)}
        onBundled={msg => onNotice(msg)}
      />
    </div>
  )
}
