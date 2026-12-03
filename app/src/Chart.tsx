import { useEffect, useRef, useState } from 'react'

export type Level = { price: number; label: string; short: string; kind: 'public' | 'private' | 'exposed' | 'muted' }
export type Band = { top: number; bottom: number; label: string } | null
export type Point = { slot: number; price: number }
export type Mark = { price: number; fired: boolean }

/** Price chart: mark path, horizontal levels, an optional inference band and check marks. Pure SVG, sized to its box. */
export function Chart({ history, levels, band, checks }: { history: Point[]; levels: Level[]; band: Band; checks: Mark[] }) {
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  useEffect(() => {
    if (!box.current) return
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }))
    ro.observe(box.current)
    return () => ro.disconnect()
  }, [])

  const { w: W, h: H } = size
  const prices = [...history.map((p) => p.price), ...levels.map((l) => l.price), ...(band ? [band.top, band.bottom] : [])].filter((p) => p > 0)
  let lo = Math.min(...prices), hi = Math.max(...prices)
  if (!isFinite(lo)) { lo = 100; hi = 200 }
  const padv = Math.max((hi - lo) * 0.08, hi * 0.004)
  lo -= padv; hi += padv
  const sm = W < 520, pr = sm ? 50 : 64
  const x = (i: number) => 8 + (W - pr - 8) * (history.length > 1 ? i / (history.length - 1) : 1)
  const y = (p: number) => 12 + (H - 24) * (hi - p) / (hi - lo)
  const step = niceStep((hi - lo) / 5)
  const ticks: number[] = []
  for (let t = Math.ceil(lo / step) * step; t <= hi; t += step) ticks.push(t)
  const col = (k: Level['kind']) => (k === 'public' ? 'var(--mute)' : k === 'private' ? 'var(--ghost)' : k === 'exposed' ? 'var(--coral)' : 'var(--line)')
  const pts = history.map((h, i) => `${x(i).toFixed(1)},${y(h.price).toFixed(1)}`).join(' ')
  const last = history[history.length - 1]

  return (
    <div className="fig" ref={box}>
      {W > 0 && (
        <svg role="img" aria-label="Mark price with stop levels">
          {ticks.map((t) => (
            <g key={t}>
              <line x1={0} x2={W - pr} y1={y(t)} y2={y(t)} stroke="var(--line)" opacity={0.5} />
              <text x={W - 4} y={y(t) + 4} textAnchor="end" fontSize={12} fill="var(--mute)">{'$' + (t / 1e6).toFixed(step < 1e6 ? 2 : 0)}</text>
            </g>
          ))}
          {band && (
            <g>
              <rect x={0} y={y(band.top)} width={W - pr} height={Math.max(0, y(band.bottom) - y(band.top))} fill="var(--ghost)" opacity={0.12} />
              <text x={(W - pr) / 2} y={(y(band.top) + y(band.bottom)) / 2 + 5} textAnchor="middle" fontSize={sm ? 12.5 : 14} fill="var(--ink)">{band.label}</text>
            </g>
          )}
          {levels.map((l, i) => (
            <g key={i}>
              <line x1={0} x2={W - pr} y1={y(l.price)} y2={y(l.price)} stroke={col(l.kind)} strokeWidth={1.6} strokeDasharray={l.kind === 'private' ? '7 6' : undefined} />
              <text x={8} y={y(l.price) - 7} fontSize={13} fill={col(l.kind)}>{sm ? l.short : l.label}</text>
            </g>
          ))}
          <polyline points={pts} fill="none" stroke="var(--ink)" strokeWidth={2} strokeLinejoin="round" />
          {checks.map((c, i) => (
            <line key={i} x1={W - pr - 4} x2={W - pr + 2} y1={y(c.price)} y2={y(c.price)} stroke={c.fired ? 'var(--coral)' : 'var(--ink)'} strokeWidth={2} />
          ))}
          {last && <circle cx={x(history.length - 1)} cy={y(last.price)} r={5} fill="var(--ink)" />}
        </svg>
      )}
    </div>
  )
}

function niceStep(raw: number) {
  const p = Math.pow(10, Math.floor(Math.log10(raw)))
  const n = raw / p
  return (n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10) * p
}
