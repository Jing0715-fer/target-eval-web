/**
 * 高清大气甘特图导出引擎（支持 2x Retina PNG 与矢量 SVG）。
 * 可选是否包含实际交付进度：
 * - includeProgress = true：双轨对比（预期周期 + 实际进度/按期绿/延期红 + 偏差天数）
 * - includeProgress = false：纯净计划排期图（适合对外发给客户或直接嵌入方案 PPT）
 */

export interface GanttExportRow {
  index: number
  label: string
  sublabel?: string
  plannedStart: string // YYYY-MM-DD
  plannedEnd: string   // YYYY-MM-DD
  actualStart?: string
  actualEnd?: string
  status: 'done' | 'delayed' | 'working' | 'pending'
  varianceLabel?: string // 如 "按期" / "提前 7天" / "延期 3天"
  progressPct?: number
}

export interface GanttExportOptions {
  title: string
  subtitle?: string
  rows: GanttExportRow[]
  includeProgress: boolean
}

const DAY_MS = 24 * 60 * 60 * 1000

function escXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function truncateText(s: string, maxChars: number): string {
  return s.length > maxChars ? `${s.slice(0, maxChars - 1)}…` : s
}

function toMs(ymd: string | undefined): number | null {
  if (!ymd) return null
  const t = Date.parse(ymd)
  return Number.isFinite(t) ? t : null
}

/** 生成美观清晰大气的矢量甘特图 SVG 字符串 */
export function buildGanttSvg(opts: GanttExportOptions): { svg: string; width: number; height: number } {
  const now = Date.now()
  const parsed = opts.rows
    .map(r => {
      const pStart = toMs(r.plannedStart)
      const pEnd = toMs(r.plannedEnd)
      if (pStart === null || pEnd === null) return null
      const aStart = toMs(r.actualStart) ?? pStart
      const aEnd = toMs(r.actualEnd)
      return {
        row: r,
        pStart,
        pEnd: Math.max(pStart + DAY_MS, pEnd),
        aStart,
        aEnd,
      }
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)

  const width = 1280
  const padX = 40
  const leftColW = 330
  const chartX = padX + leftColW
  const chartW = width - chartX - padX
  const headerH = 104
  const axisH = 34
  const rowH = opts.includeProgress ? 64 : 50
  const footerH = 44
  const height = headerH + axisH + Math.max(1, parsed.length) * rowH + footerH

  const allCompleted = parsed.length > 0 && parsed.every(p => Boolean(p.aEnd) || p.row.status === 'done')
  const showToday = opts.includeProgress && !allCompleted

  const allMs = parsed.flatMap(p => [
    p.pStart,
    p.pEnd,
    ...(opts.includeProgress ? [p.aStart, ...(p.aEnd ? [p.aEnd] : [])] : []),
  ])
  const rawMin = allMs.length
    ? (showToday ? Math.min(...allMs, now - 2 * DAY_MS) : Math.min(...allMs))
    : now - 7 * DAY_MS
  const rawMax = allMs.length
    ? (showToday ? Math.max(...allMs, now + 7 * DAY_MS) : Math.max(...allMs))
    : now + 21 * DAY_MS
  const padMs = Math.max(2 * DAY_MS, Math.round((rawMax - rawMin) * 0.07))
  const minMs = rawMin - padMs
  const maxMs = rawMax + padMs
  const spanMs = Math.max(7 * DAY_MS, maxMs - minMs)

  const xOf = (ms: number) => chartX + Math.max(0, Math.min(chartW, ((ms - minMs) / spanMs) * chartW))

  // 时间轴刻度（7 等分）
  const tickCount = 6
  const ticksSvg: string[] = []
  const gridSvg: string[] = []
  const chartTop = headerH + axisH
  const chartBottom = chartTop + Math.max(1, parsed.length) * rowH

  for (let i = 0; i <= tickCount; i++) {
    const ms = minMs + (spanMs * i) / tickCount
    const x = chartX + (chartW * i) / tickCount
    const d = new Date(ms)
    const lbl = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    ticksSvg.push(
      `<text x="${x.toFixed(1)}" y="${headerH + 22}" text-anchor="${i === 0 ? 'start' : i === tickCount ? 'end' : 'middle'}" font-size="11.5" font-weight="500" fill="#64748b" font-family="ui-monospace, SFMono-Regular, Menlo, monospace">${lbl}</text>`,
    )
    gridSvg.push(
      `<line x1="${x.toFixed(1)}" y1="${chartTop}" x2="${x.toFixed(1)}" y2="${chartBottom}" stroke="#e2e8f0" stroke-width="1" stroke-dasharray="${i === 0 || i === tickCount ? '' : '3 4'}" />`,
    )
  }

  // 仅在“含交付进度且存在未完成步骤”时绘制今日竖向红线
  const todayX = xOf(now)
  const todayLineSvg = showToday && now >= minMs && now <= maxMs
    ? `
    <line x1="${todayX.toFixed(1)}" y1="${chartTop - 4}" x2="${todayX.toFixed(1)}" y2="${chartBottom + 4}" stroke="#ef4444" stroke-width="1.5" stroke-dasharray="4 3" />
    <rect x="${(todayX - 20).toFixed(1)}" y="${chartTop - 22}" width="40" height="16" rx="8" fill="#ef4444" />
    <text x="${todayX.toFixed(1)}" y="${chartTop - 10.5}" text-anchor="middle" font-size="9.5" font-weight="600" fill="#ffffff">今日</text>
  `
    : ''

  // 行内容
  const rowsSvg: string[] = []
  parsed.forEach((item, idx) => {
    const y = chartTop + idx * rowH
    const { row, pStart, pEnd, aStart, aEnd } = item
    const bgFill = idx % 2 === 0 ? '#ffffff' : '#f8fafc'
    const pX = xOf(pStart)
    const pW = Math.max(12, xOf(pEnd) - pX)

    // 左侧编号徽标 + 标题 + 副标题
    const titleY = y + (opts.includeProgress ? 26 : 22)
    const subY = y + (opts.includeProgress ? 45 : 39)
    const subLine = [row.sublabel, `${row.plannedStart.slice(5)} ~ ${row.plannedEnd.slice(5)}`].filter(Boolean).join(' · ')

    // 预期周期条
    const pBarY = opts.includeProgress ? y + 11 : y + 14
    const pBarH = opts.includeProgress ? 18 : 22
    const plannedBarFill = opts.includeProgress ? 'url(#plannedGrad)' : 'url(#cleanPlanGrad)'
    const plannedBarText = `${row.plannedEnd.slice(5)}`

    let actualBarSvg = ''
    if (opts.includeProgress) {
      const actualEndMs = aEnd ?? (row.status === 'working' ? Math.max(aStart + DAY_MS, now) : null)
      if (actualEndMs) {
        const aX = xOf(aStart)
        const aW = Math.max(12, xOf(Math.max(aStart + DAY_MS, actualEndMs)) - aX)
        const aBarY = y + 35
        const aBarH = 18
        const fill =
          row.status === 'delayed'
            ? '#f43f5e'
            : row.status === 'done'
              ? '#10b981'
              : '#4f46e5'
        const badgeText = row.varianceLabel
          ? `${row.actualEnd ? row.actualEnd.slice(5) : '进行中'} · ${row.varianceLabel}`
          : row.actualEnd
            ? `实际 ${row.actualEnd.slice(5)}`
            : row.progressPct != null
              ? `进行中 ${row.progressPct}%`
              : '进行中'
        actualBarSvg = `
          <rect x="${aX.toFixed(1)}" y="${aBarY}" width="${aW.toFixed(1)}" height="${aBarH}" rx="5" fill="${fill}" />
          <text x="${(aX + aW + 8).toFixed(1)}" y="${aBarY + 12.5}" font-size="10.5" font-weight="600" fill="${fill}">${escXml(badgeText)}</text>
        `
      } else {
        const statusTxt = row.status === 'delayed' ? '已逾期未启动' : '待启动'
        const statusColor = row.status === 'delayed' ? '#e11d48' : '#94a3b8'
        actualBarSvg = `
          <text x="${pX.toFixed(1)}" y="${y + 47}" font-size="10.5" fill="${statusColor}">${statusTxt}</text>
        `
      }
    }

    rowsSvg.push(`
      <rect x="${padX}" y="${y}" width="${width - padX * 2}" height="${rowH}" fill="${bgFill}" />
      <line x1="${padX}" y1="${y + rowH}" x2="${width - padX}" y2="${y + rowH}" stroke="#e2e8f0" stroke-width="1" />
      <circle cx="${padX + 16}" cy="${titleY - 4}" r="10" fill="#eef2ff" />
      <text x="${padX + 16}" y="${titleY}" text-anchor="middle" font-size="10.5" font-weight="700" fill="#4338ca" font-family="ui-monospace, monospace">${row.index}</text>
      <text x="${padX + 34}" y="${titleY}" font-size="13" font-weight="600" fill="#0f172a">${escXml(truncateText(row.label, 22))}</text>
      <text x="${padX + 34}" y="${subY}" font-size="10.5" fill="#64748b">${escXml(truncateText(subLine, 34))}</text>
      <rect x="${pX.toFixed(1)}" y="${pBarY}" width="${pW.toFixed(1)}" height="${pBarH}" rx="5" fill="${plannedBarFill}" stroke="${opts.includeProgress ? '#93c5fd' : '#4338ca'}" stroke-width="1" />
      ${pW >= 54 ? `<text x="${(pX + 8).toFixed(1)}" y="${pBarY + pBarH / 2 + 4}" font-size="10.5" font-weight="600" fill="${opts.includeProgress ? '#1d4ed8' : '#ffffff'}">${escXml(plannedBarText)}</text>` : ''}
      ${actualBarSvg}
    `)
  })

  // 图例
  const legendItems = opts.includeProgress
    ? [
        { color: '#dbeafe', stroke: '#60a5fa', label: '预期计划周期' },
        { color: '#10b981', stroke: '#10b981', label: '按期 / 提前交付' },
        { color: '#f43f5e', stroke: '#f43f5e', label: '延期交付' },
        { color: '#4f46e5', stroke: '#4f46e5', label: '进行中' },
      ]
    : [
        { color: '#4f46e5', stroke: '#4338ca', label: '合同计划排期' },
      ]

  let lx = width - padX
  const legendSvg = [...legendItems].reverse().map(it => {
    const itemW = it.label.length * 11 + 30
    lx -= itemW
    return `
      <rect x="${lx}" y="46" width="14" height="10" rx="3" fill="${it.color}" stroke="${it.stroke}" stroke-width="1" />
      <text x="${lx + 20}" y="55" font-size="11.5" font-weight="500" fill="#475569">${it.label}</text>
    `
  }).join('')

  const exportDate = new Date().toISOString().slice(0, 10)
  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', 'Segoe UI', sans-serif">
  <defs>
    <linearGradient id="plannedGrad" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#dbeafe" />
      <stop offset="100%" stop-color="#bfdbfe" />
    </linearGradient>
    <linearGradient id="cleanPlanGrad" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#4f46e5" />
      <stop offset="100%" stop-color="#3b82f6" />
    </linearGradient>
  </defs>

  <!-- 背景 -->
  <rect width="${width}" height="${height}" fill="#ffffff" rx="12" />
  <rect x="0" y="0" width="${width}" height="6" fill="url(#cleanPlanGrad)" />

  <!-- 标题区 -->
  <text x="${padX}" y="44" font-size="20" font-weight="700" fill="#0f172a">${escXml(opts.title)}</text>
  <text x="${padX}" y="68" font-size="12" fill="#64748b">${escXml(opts.subtitle || (opts.includeProgress ? '计划排期与实际交付进度对比图' : '项目计划排期甘特图'))}</text>
  ${legendSvg}
  <line x1="${padX}" y1="${headerH - 8}" x2="${width - padX}" y2="${headerH - 8}" stroke="#cbd5e1" stroke-width="1" />

  <!-- 表头与时间轴 -->
  <rect x="${padX}" y="${headerH}" width="${width - padX * 2}" height="${axisH}" fill="#f1f5f9" rx="6" />
  <text x="${padX + 14}" y="${headerH + 22}" font-size="12" font-weight="600" fill="#334155">阶段 / 任务步骤</text>
  ${ticksSvg.join('\n  ')}

  <!-- 网格线、数据行与今日标线 -->
  ${rowsSvg.join('\n  ')}
  ${gridSvg.join('\n  ')}
  ${todayLineSvg}

  <!-- 页脚 -->
  <text x="${padX}" y="${height - 16}" font-size="10.5" fill="#94a3b8">TargetEval · 结构生物学项目排期甘特图 · 导出日期 ${exportDate}（${opts.includeProgress ? '含实际交付进度' : '仅计划排期'}）</text>
</svg>`

  return { svg, width, height }
}

/** 触发下载 SVG 文件 */
export function downloadGanttSvg(opts: GanttExportOptions, filenameBase: string): void {
  const { svg } = buildGanttSvg(opts)
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${filenameBase}.svg`
  a.click()
  URL.revokeObjectURL(url)
}

/** 渲染为 2x Retina 高清 PNG 并下载 */
export async function downloadGanttPng(opts: GanttExportOptions, filenameBase: string): Promise<void> {
  const { svg, width, height } = buildGanttSvg(opts)
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  try {
    const img = new Image()
    img.decoding = 'async'
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error('SVG 渲染失败'))
      img.src = url
    })
    const scale = 2
    const canvas = document.createElement('canvas')
    canvas.width = width * scale
    canvas.height = height * scale
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('浏览器不支持 Canvas 导出')
    ctx.scale(scale, scale)
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, width, height)
    ctx.drawImage(img, 0, 0, width, height)

    const pngBlob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png', 1))
    if (!pngBlob) throw new Error('生成 PNG 失败')
    const pngUrl = URL.createObjectURL(pngBlob)
    const a = document.createElement('a')
    a.href = pngUrl
    a.download = `${filenameBase}.png`
    a.click()
    URL.revokeObjectURL(pngUrl)
  } finally {
    URL.revokeObjectURL(url)
  }
}
