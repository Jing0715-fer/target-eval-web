'use client'

import type {
  ConstructProposal,
  SequenceTrackBundle,
} from '@/lib/agent/construct-designer-agent'

export interface SequenceConstructTrackProps {
  tracks: SequenceTrackBundle
  constructs: ConstructProposal[]
}

const METHOD_FILL: Record<ConstructProposal['targetMethod'], string> = {
  'Cryo-EM': '#7c3aed',
  'X-ray': '#059669',
  NMR: '#0284c7',
  General: '#64748b',
}

/**
 * P4-3：1D 序列域与构建体对齐轨道图（纯 SVG，零第三方图库依赖）。
 * 同轴对齐：序列标尺 → UniProt 特征（信号肽 / 跨膜螺旋 / 结构域 / 无序区 IDR / 糖基化）
 * → 已有高分辨 PDB 覆盖区间 → AI 候选构建体区间。
 */
export function SequenceConstructTrack({ tracks, constructs }: SequenceConstructTrackProps) {
  const seqLen = Math.max(20, tracks.seqLen)
  const width = 760
  const labelW = 132
  const padRight = 18
  const plotW = width - labelW - padRight

  const xOf = (aa: number) => {
    const clamped = Math.max(1, Math.min(seqLen, aa))
    return labelW + ((clamped - 1) / Math.max(1, seqLen - 1)) * plotW
  }
  const wOf = (start: number, end: number) => Math.max(4, xOf(end) - xOf(start))

  // 自动刻度（5–6 个均匀残基刻度）
  const step = Math.max(50, Math.ceil(seqLen / 6 / 50) * 50)
  const ticks: number[] = [1]
  for (let t = step; t < seqLen - step * 0.35; t += step) ticks.push(t)
  ticks.push(seqLen)

  const pdbs = tracks.pdbSpans.slice(0, 4)
  const rowH = 18
  const rulerY = 20
  const featY = 38
  const pdbBaseY = 66
  const pdbSectionH = pdbs.length > 0 ? pdbs.length * rowH + 8 : 0
  const constructBaseY = pdbBaseY + pdbSectionH + 6
  const totalH = constructBaseY + Math.max(1, constructs.length) * (rowH + 2) + 14

  const signals = tracks.features.filter(f => f.type === 'signal')
  const tms = tracks.features.filter(f => f.type === 'tm')
  const domains = tracks.features.filter(f => f.type === 'domain')
  const disorders = tracks.features.filter(f => f.type === 'disordered')
  const glycos = tracks.features.filter(f => f.type === 'glyco')

  return (
    <div className="space-y-2.5 rounded-xl border border-black/[0.07] bg-[#f8f9fb] p-3.5 dark:border-white/[0.07] dark:bg-[#0d0f15]">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span className="font-semibold tracking-tight text-foreground">
          1D 序列域与候选构建体边界对齐
          <span className="ml-1.5 font-mono text-[10.5px] font-normal tabular-nums text-muted-foreground">
            全长 {seqLen} aa
          </span>
        </span>
        <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-muted-foreground">
          {tracks.afGlobalPlddt != null && (
            <span className="rounded-md border border-[#3b5bdb]/25 bg-[#3b5bdb]/[0.07] px-1.5 py-0.5 tabular-nums text-[#3b5bdb] dark:border-[#748ffc]/30 dark:bg-[#4c6ef5]/[0.14] dark:text-[#91a7ff]">
              {tracks.afModelId ?? 'AlphaFold'} pLDDT {tracks.afGlobalPlddt.toFixed(1)}
              {tracks.afFracVeryHigh != null ? ` · ≥90占 ${Math.round(tracks.afFracVeryHigh * 100)}%` : ''}
            </span>
          )}
          <span className="inline-flex items-center gap-1">
            <span className="inline-block size-2 rounded-xs bg-amber-500" /> 信号肽
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block size-2 rounded-xs bg-violet-500" /> 跨膜区
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block size-2 rounded-xs bg-sky-500" /> 结构域
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block size-2 rounded-xs border border-dashed border-rose-500 bg-rose-500/20" /> 无序区(IDR)
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block size-2 rounded-xs bg-emerald-600" /> X-ray
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block size-2 rounded-xs bg-violet-600" /> Cryo-EM
          </span>
        </div>
      </div>

      <div className="overflow-x-auto rounded-lg border border-black/[0.05] bg-white px-2.5 py-2 dark:border-white/[0.05] dark:bg-[#151821]">
        <svg
          viewBox={`0 0 ${width} ${totalH}`}
          className="h-auto w-full min-w-[620px] select-none"
          role="img"
          aria-label={`全长 ${seqLen} 残基 1D 序列特征、PDB 覆盖与候选构建体边界对齐图`}
        >
          {/* 标尺线 */}
          <line x1={labelW} y1={rulerY} x2={width - padRight} y2={rulerY} stroke="currentColor" strokeOpacity={0.22} />
          {ticks.map(t => {
            const x = xOf(t)
            return (
              <g key={t}>
                <line x1={x} y1={rulerY - 4} x2={x} y2={totalH - 6} stroke="currentColor" strokeOpacity={0.07} />
                <text
                  x={x}
                  y={rulerY - 7}
                  textAnchor={t === 1 ? 'start' : t === seqLen ? 'end' : 'middle'}
                  className="fill-muted-foreground font-mono text-[9.5px]"
                >
                  {t}
                </text>
              </g>
            )
          })}

          {/* Track 1: UniProt 序列特征 + IDR */}
          <text x={labelW - 8} y={featY + 10} textAnchor="end" className="fill-muted-foreground text-[10px] font-medium">
            序列特征 / IDR
          </text>
          <rect
            x={labelW}
            y={featY + 3}
            width={plotW}
            height={8}
            rx={4}
            fill="currentColor"
            fillOpacity={0.08}
          />
          {domains.map((f, i) => (
            <rect
              key={`dom-${i}`}
              x={xOf(f.begin)}
              y={featY + 1}
              width={wOf(f.begin, f.end)}
              height={12}
              rx={2}
              fill="#0ea5e9"
              fillOpacity={0.35}
              stroke="#0284c7"
              strokeWidth={0.8}
            >
              <title>{`结构域 ${f.label}: ${f.begin}-${f.end} aa`}</title>
            </rect>
          ))}
          {disorders.map((f, i) => (
            <rect
              key={`idr-${i}`}
              x={xOf(f.begin)}
              y={featY + 1}
              width={wOf(f.begin, f.end)}
              height={12}
              rx={2}
              fill="#f43f5e"
              fillOpacity={0.22}
              stroke="#e11d48"
              strokeDasharray="3 2"
              strokeWidth={1}
            >
              <title>{`无序区(IDR) ${f.label}: ${f.begin}-${f.end} aa`}</title>
            </rect>
          ))}
          {signals.map((f, i) => (
            <rect
              key={`sp-${i}`}
              x={xOf(f.begin)}
              y={featY}
              width={wOf(f.begin, f.end)}
              height={14}
              rx={2}
              fill="#f59e0b"
            >
              <title>{`信号肽 ${f.label}: ${f.begin}-${f.end} aa`}</title>
            </rect>
          ))}
          {tms.map((f, i) => (
            <rect
              key={`tm-${i}`}
              x={xOf(f.begin)}
              y={featY}
              width={wOf(f.begin, f.end)}
              height={14}
              rx={2}
              fill="#8b5cf6"
            >
              <title>{`跨膜螺旋 ${f.label}: ${f.begin}-${f.end} aa`}</title>
            </rect>
          ))}
          {glycos.map((f, i) => (
            <circle key={`gly-${i}`} cx={xOf(f.begin)} cy={featY - 2} r={2.2} fill="#ec4899">
              <title>{`糖基化位点 ${f.label}: ${f.begin} aa`}</title>
            </circle>
          ))}

          {/* Track 2: 已有 PDB 覆盖 */}
          {pdbs.map((p, idx) => {
            const y = pdbBaseY + idx * rowH
            return (
              <g key={`pdb-${p.pdbId}-${idx}`}>
                <text x={labelW - 8} y={y + 10} textAnchor="end" className="fill-muted-foreground font-mono text-[9.5px]">
                  {p.pdbId} {p.resolution != null ? `${p.resolution.toFixed(1)}Å` : ''}
                </text>
                <rect
                  x={xOf(p.start)}
                  y={y + 2}
                  width={wOf(p.start, p.end)}
                  height={10}
                  rx={2}
                  fill="#14b8a6"
                  fillOpacity={0.55}
                >
                  <title>{`PDB ${p.pdbId} (${p.method}${p.resolution != null ? ` ${p.resolution}Å` : ''}): ${p.start}-${p.end} aa`}</title>
                </rect>
              </g>
            )
          })}

          {/* Track 3: AI 候选构建体区间 */}
          {constructs.map((c, idx) => {
            const y = constructBaseY + idx * (rowH + 2)
            const x = xOf(c.startAa)
            const w = wOf(c.startAa, c.endAa)
            const fill = METHOD_FILL[c.targetMethod] ?? '#64748b'
            const shortName = c.name.length > 18 ? `${c.name.slice(0, 17)}…` : c.name
            return (
              <g key={`con-${c.name}-${idx}`}>
                <text x={labelW - 8} y={y + 11} textAnchor="end" className="fill-foreground font-mono text-[9.5px] font-medium">
                  {shortName}
                </text>
                <rect x={x} y={y + 1} width={w} height={13} rx={3} fill={fill} fillOpacity={0.85}>
                  <title>{`${c.name} (${c.startAa}-${c.endAa} aa${c.expectedKda ? `, ~${c.expectedKda} kDa` : ''}) · ${c.targetMethod} / ${c.host}\n${c.rationale}`}</title>
                </rect>
                {w >= 58 && (
                  <text x={x + 5} y={y + 10.5} className="fill-white font-mono text-[8.5px]">
                    {c.startAa}-{c.endAa}
                  </text>
                )}
              </g>
            )
          })}
        </svg>
      </div>
    </div>
  )
}
