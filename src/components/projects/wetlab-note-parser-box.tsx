'use client'

import { useState } from 'react'
import { ClipboardPaste, LoaderCircle, Sparkles, X } from 'lucide-react'
import type { WetlabNoteDraftPayload } from '@/lib/projects/wetlab-note-parser'

export function WetlabNoteParserBox({
  projectId,
  onParsed,
  onClose,
}: {
  projectId: string
  onParsed: (result: {
    draft: WetlabNoteDraftPayload
    parserMode: 'llm' | 'deterministic'
    matchedSignals: string[]
  }) => void
  onClose: () => void
}) {
  const [text, setText] = useState('')
  const [parsing, setParsing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleParse() {
    const trimmed = text.trim()
    if (trimmed.length < 6 || parsing) return
    setParsing(true)
    setError(null)
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/outcomes/parse-note`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: trimmed }),
      }).then(r => r.json())
      if (!res?.ok || !res.draft) {
        setError(res?.error || '解析实验记录失败')
        return
      }
      onParsed({
        draft: res.draft as WetlabNoteDraftPayload,
        parserMode: res.parserMode === 'llm' ? 'llm' : 'deterministic',
        matchedSignals: Array.isArray(res.matchedSignals) ? (res.matchedSignals as string[]) : [],
      })
      setText('')
    } catch {
      setError('网络请求异常，请稍后重试')
    } finally {
      setParsing(false)
    }
  }

  return (
    <div className="mt-3 rounded-lg border border-indigo-500/25 bg-indigo-500/[0.04] p-3 dark:border-indigo-400/25 dark:bg-indigo-500/[0.08]">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[12px] font-semibold text-foreground">
          <ClipboardPaste className="size-3.5 text-[#3b5bdb] dark:text-[#91a7ff]" />
          粘贴周报 / 微信实验记录一键解析填表
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="收起解析框"
          className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.08]"
        >
          <X className="size-3.5" />
        </button>
      </div>

      <textarea
        rows={3}
        value={text}
        onChange={e => setText(e.target.value)}
        placeholder="直接粘贴一段实验周报、纯化记录或电镜筛网微信反馈，例如：HEK293F 表达 TMC1-FL，0.002% LMNG 纯化纯度 92%，Quantifoil Au R1.2/1.3 冷冻筛网发现优势取向且边缘冰层过厚，建议换用 GDN 并添加氟化去垢剂重筛。"
        className="w-full rounded-md border border-border bg-white px-2.5 py-2 text-xs leading-relaxed text-foreground placeholder:text-muted-foreground/70 focus:border-[#3b5bdb] focus:outline-none dark:bg-[#0d0f15]"
      />

      {error && (
        <p className="mt-1.5 text-[11px] text-rose-600 dark:text-rose-400">{error}</p>
      )}

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <span className="text-[10.5px] text-muted-foreground">
          自动提取阶段、宿主、去垢剂、载网、分辨率、有效粒子数、失败标签与救援措施，回填下方表单供快速核对
        </span>
        <button
          type="button"
          disabled={parsing || text.trim().length < 6}
          onClick={() => void handleParse()}
          className="inline-flex h-7 items-center gap-1.5 rounded-md bg-[#3b5bdb] px-3 text-[11.5px] font-medium text-white transition hover:bg-[#364fc7] disabled:opacity-50 dark:bg-[#4c6ef5] dark:hover:bg-[#5c7cfa]"
        >
          {parsing ? <LoaderCircle className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
          {parsing ? '正在解析回填…' : '一键解析并回填表单'}
        </button>
      </div>
    </div>
  )
}
