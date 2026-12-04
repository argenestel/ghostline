import { useId } from 'react'

export function StepDiagram({ step }: { step: 1 | 2 | 3 }) {
  const grid = useId()
  return (
    <svg className="sl-step-diagram" viewBox="0 0 320 134" fill="none" aria-hidden="true">
      <defs><pattern id={grid} width="20" height="20" patternUnits="userSpaceOnUse"><circle cx="10" cy="10" r="1" fill="#47443f" /></pattern></defs>
      <rect width="320" height="134" fill={`url(#${grid})`} opacity=".65" />
      <g className="sl-step-art">
        <path d="M26 67h268" stroke="#605c54" strokeDasharray="3 5" />
        {step === 1 && <>
          <rect x="118" y="35" width="84" height="64" rx="8" fill="#191918" stroke="#66635d" />
          <path d="M118 51h84m-76-8h3m4 0h3m4 0h3" stroke="#88847d" strokeLinecap="round" />
          <g className="sl-diagram-signal">
            <path d="m139 76 21-14 21 14-21 14-21-14Z" fill="#14262a" stroke="var(--shroud-cyan)" />
            <path d="m155 76 4 3 6-6" stroke="var(--shroud-private)" strokeWidth="1.4" />
            <path d="M213 59h10m-10 8h18m-18 8h10" stroke="var(--shroud-private)" />
          </g>
        </>}
        {step === 2 && <>
          <path d="m160 28 45 64h-90l45-64Z" fill="#151818" stroke="#555b5a" />
          <path d="m115 92 45-25 45 25m-45-25V28" stroke="var(--shroud-cyan)" strokeDasharray="3 4" />
          <path d="m160 57 10 10-10 10-10-10 10-10Z" fill="#17333a" stroke="var(--shroud-private)" />
          <g className="sl-diagram-signal" fill="#14262a" stroke="var(--shroud-private)">
            <circle cx="160" cy="28" r="7" /><circle cx="115" cy="92" r="7" /><circle cx="205" cy="92" r="7" />
          </g>
        </>}
        {step === 3 && <>
          <path d="M139 30h34l14 14v60h-48a5 5 0 0 1-5-5V35a5 5 0 0 1 5-5Z" fill="#191918" stroke="#77736a" />
          <path d="M173 30v14h14m-43-1h16m-16 10h33m-33 39h20" stroke="#66635d" />
          <g className="sl-diagram-signal">
            <circle cx="174" cy="72" r="14" fill="#14262a" stroke="var(--shroud-cyan)" />
            <path d="m168 72 4 4 8-9" stroke="var(--shroud-private)" strokeWidth="1.6" />
          </g>
        </>}
      </g>
    </svg>
  )
}

function StopChart({ encrypted }: { encrypted: boolean }) {
  const grid = useId()
  const veil = useId()
  const level = encrypted ? 132 : 101
  const hitX = encrypted ? 374 : 201
  return (
    <svg className="sl-stop-chart" viewBox="0 0 480 176" fill="none" aria-hidden="true">
      <defs>
        <pattern id={grid} width="40" height="32" patternUnits="userSpaceOnUse"><path d="M0 32V0h40" stroke="#33322f" /></pattern>
        <pattern id={veil} width="8" height="8" patternUnits="userSpaceOnUse"><path d="M-2 6 6-2m-2 10 6-6" stroke="#4ccce6" opacity=".34" /></pattern>
      </defs>
      <rect x="0" y="0" width="480" height="176" fill={`url(#${grid})`} />
      {encrypted && <>
        <rect y="117" width="480" height="27" fill="#142629" />
        <rect y="117" width="480" height="27" fill={`url(#${veil})`} />
      </>}
      <path className={encrypted ? 'sl-chart-revealed' : undefined} d={`M0 ${level}H480`} stroke="currentColor" opacity=".82" strokeDasharray="4 5" />
      <path d="M0 65 26 63 51 70 73 55 96 58 117 40 138 46 160 39 181 58 192 55 202 112 213 56 231 49 254 64 274 66 292 82 311 74 327 91 345 95 359 116 368 113 378 143 401 137 420 153 440 147 460 151 480 145" stroke="#cecbc4" opacity=".78" strokeWidth="1.5" strokeLinejoin="round" />
      <path className="sl-chart-head" d="M0 0v176" stroke="currentColor" />
      <g className={`sl-chart-hit ${encrypted ? 'sl-chart-hit-late' : ''}`}>
        <circle cx={hitX} cy={level} r="12" fill="currentColor" fillOpacity=".15" />
        <circle cx={hitX} cy={level} r="4" fill="currentColor" />
      </g>
    </svg>
  )
}

export function StopComparison() {
  return (
    <div className="sl-comparison" data-reveal>
      <figure className="sl-chart-card sl-chart-public">
        <div className="sl-chart-top"><h3>Public stop</h3><span className="sl-eyebrow">Level visible</span></div>
        <StopChart encrypted={false} />
        <figcaption>The first wick crosses the visible level and trips the stop.</figcaption>
      </figure>
      <figure className="sl-chart-card sl-chart-private">
        <div className="sl-chart-top"><h3>Shroud stop</h3><span className="sl-eyebrow">Level encrypted</span></div>
        <StopChart encrypted />
        <figcaption>The first wick misses the hidden level. The stop fires when a later mark reaches it.</figcaption>
      </figure>
    </div>
  )
}
