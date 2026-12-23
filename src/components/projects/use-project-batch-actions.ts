'use client'

import { useState } from 'react'
import { canDeleteProject, canManageShareLinks, type ProjectRole } from '@/lib/projects/role'
import type { ProjectSummary, ProjectViewMode } from './types'

export function useProjectBatchActions({
  role,
  actorName,
  filteredProjects,
  selectedId,
  viewMode,
  setViewMode,
  onClearSelectedProject,
  onReloadProjects,
  onReloadDetail,
  onNotice,
}: {
  role: ProjectRole
  actorName: string
  filteredProjects: ProjectSummary[]
  selectedId: string | null
  viewMode: ProjectViewMode
  setViewMode: (v: ProjectViewMode) => void
  onClearSelectedProject: () => void
  onReloadProjects: () => void
  onReloadDetail: (id: string) => void
  onNotice: (msg: string) => void
}) {
  const [batchMode, setBatchMode] = useState(false)
  const [batchSelectedIds, setBatchSelectedIds] = useState<Set<string>>(() => new Set())
  const [batchDeleting, setBatchDeleting] = useState(false)
  const [batchUpdating, setBatchUpdating] = useState(false)
  const [batchStage, setBatchStage] = useState('')
  const [batchOwner, setBatchOwner] = useState('')
  const [batchPriority, setBatchPriority] = useState('')
  const [deduping, setDeduping] = useState(false)

  function toggleBatchMode() {
    if (batchMode) {
      setBatchMode(false)
      setBatchSelectedIds(new Set())
      setBatchStage('')
      setBatchOwner('')
      setBatchPriority('')
      return
    }
    if (!canManageShareLinks(role)) {
      onNotice('当前角色无权批量操作项目，请在顶栏切换为「项目经理」或「管理员」角色')
      return
    }
    if (!selectedId && viewMode !== 'list') {
      setViewMode('list')
    }
    setBatchSelectedIds(new Set())
    setBatchStage('')
    setBatchOwner('')
    setBatchPriority('')
    setBatchMode(true)
  }

  function handleToggleBatchSelect(projectId: string) {
    setBatchSelectedIds(prev => {
      const next = new Set(prev)
      if (next.has(projectId)) next.delete(projectId)
      else next.add(projectId)
      return next
    })
  }

  function handleToggleBatchSelectAll() {
    const visibleIds = filteredProjects.map(p => p.id)
    const allSelected = visibleIds.length > 0 && visibleIds.every(id => batchSelectedIds.has(id))
    setBatchSelectedIds(allSelected ? new Set() : new Set(visibleIds))
  }

  async function handleBatchUpdateProjects() {
    if (batchUpdating) return
    if (!canManageShareLinks(role)) {
      onNotice('当前角色无权批量修改项目，请在顶栏切换为「项目经理」或「管理员」角色')
      return
    }
    const targetIds = filteredProjects.filter(p => batchSelectedIds.has(p.id)).map(p => p.id)
    if (targetIds.length === 0) {
      onNotice('请先勾选至少一个项目')
      return
    }
    const patch: { stage?: string; owner?: string; priority?: string } = {}
    if (batchStage) patch.stage = batchStage
    if (batchOwner.trim()) patch.owner = batchOwner.trim()
    if (batchPriority) patch.priority = batchPriority
    if (Object.keys(patch).length === 0) {
      onNotice('请至少选择要批量修改的阶段、负责人或优先级')
      return
    }
    setBatchUpdating(true)
    try {
      const res = await fetch('/api/projects/batch-update', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-project-role': role,
          'x-project-actor': encodeURIComponent(actorName),
        },
        body: JSON.stringify({ ids: targetIds, patch }),
      })
        .then(r => r.json())
        .catch(() => null)
      if (res?.ok) {
        onNotice(`已批量更新 ${res.updatedCount ?? targetIds.length} 个项目并同步知识库`)
        setBatchStage('')
        setBatchOwner('')
        setBatchPriority('')
        onReloadProjects()
        if (selectedId && targetIds.includes(selectedId)) {
          onReloadDetail(selectedId)
        }
      } else if (res?.error) {
        onNotice(res.error)
      } else {
        onNotice('批量修改请求失败，请稍后重试')
      }
    } finally {
      setBatchUpdating(false)
    }
  }

  async function handleBatchDeleteProjects() {
    if (batchDeleting) return
    if (!canDeleteProject(role)) {
      onNotice('当前角色无权批量删除项目，请在顶栏切换为「管理员」角色')
      return
    }
    const targetIds = filteredProjects.filter(p => batchSelectedIds.has(p.id)).map(p => p.id)
    if (targetIds.length === 0) return
    const previewNames = filteredProjects
      .filter(p => batchSelectedIds.has(p.id))
      .slice(0, 5)
      .map(p => `${p.geniusCode || p.code} ${p.name}`)
      .join('\n')
    const extra = targetIds.length > 5 ? `\n…等共 ${targetIds.length} 个项目` : ''
    if (
      !confirm(
        `确认永久删除选中的 ${targetIds.length} 个项目/线索及其全部构建体、实验记录与交付清单？\n\n${previewNames}${extra}`,
      )
    ) {
      return
    }
    setBatchDeleting(true)
    try {
      const res = await fetch('/api/projects/batch-delete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-project-role': role,
          'x-project-actor': encodeURIComponent(actorName),
        },
        body: JSON.stringify({ ids: targetIds }),
      })
        .then(r => r.json())
        .catch(() => null)
      if (res?.ok) {
        const deletedSet = new Set<string>(Array.isArray(res.deletedIds) ? res.deletedIds : targetIds)
        if (selectedId && deletedSet.has(selectedId)) {
          onClearSelectedProject()
        }
        setBatchSelectedIds(new Set())
        setBatchMode(false)
        onNotice(`已批量删除 ${res.deletedCount ?? deletedSet.size} 个项目并同步清理对应知识库切片`)
        onReloadProjects()
      } else if (res?.error) {
        onNotice(res.error)
      } else {
        onNotice('批量删除请求失败，请稍后重试')
      }
    } finally {
      setBatchDeleting(false)
    }
  }

  async function handleDedupeProjects() {
    if (deduping) return
    if (!canDeleteProject(role)) {
      onNotice('仅管理员角色可执行项目查重清理，请在顶栏切换为「管理员」角色')
      return
    }
    setDeduping(true)
    try {
      const res = await fetch('/api/projects/dedupe', {
        method: 'POST',
        headers: {
          'x-project-role': role,
          'x-project-actor': encodeURIComponent(actorName),
        },
      })
        .then(r => r.json())
        .catch(() => null)
      if (res?.ok) {
        const removed = Number(res.removedCount ?? 0)
        const groups = Number(res.duplicateGroups ?? 0)
        if (removed > 0) {
          const removedSet = new Set<string>(Array.isArray(res.removedIds) ? res.removedIds : [])
          if (selectedId && removedSet.has(selectedId)) {
            onClearSelectedProject()
          }
          onNotice(`查重清理完成：合并 ${groups} 组重复项目，清理 ${removed} 条冗余记录并同步更新知识库`)
          onReloadProjects()
        } else {
          onNotice('查重完成：当前项目列表无重复记录')
        }
      } else if (res?.error) {
        onNotice(res.error)
      } else {
        onNotice('查重清理请求失败，请稍后重试')
      }
    } finally {
      setDeduping(false)
    }
  }

  return {
    batchMode,
    batchSelectedIds,
    setBatchSelectedIds,
    batchDeleting,
    batchUpdating,
    batchStage,
    setBatchStage,
    batchOwner,
    setBatchOwner,
    batchPriority,
    setBatchPriority,
    deduping,
    toggleBatchMode,
    handleToggleBatchSelect,
    handleToggleBatchSelectAll,
    handleBatchUpdateProjects,
    handleBatchDeleteProjects,
    handleDedupeProjects,
  }
}
