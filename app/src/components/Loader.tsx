import { useEffect, useRef } from 'react'
import { STOP_RULE, VEIL } from './logoMark'

declare global {
  interface Window { __shroudScramble?: (el: HTMLElement | null) => () => void }
}

/** The full-screen loader. Same markup as the one in index.html (styles live there too), so the hand-off is seamless. */
export function Loader({ note = 'Unsealing your view' }: { note?: string }) {
  const word = useRef<HTMLDivElement>(null)
  useEffect(() => window.__shroudScramble?.(word.current), [])
  return (
    <div className="shroud-loader" role="status" aria-label="Loading Shroud">
      <div className="ld">
        <div className="ld-orb">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <defs><clipPath id="ld-clip-app"><path d={VEIL} /></clipPath></defs>
            <path className="ld-rule" fill="currentColor" d={STOP_RULE} />
            <g className="ld-veil">
              <path fill="currentColor" d={VEIL} />
              <g clipPath="url(#ld-clip-app)"><rect className="ld-shine" x="0" y="-2" width="5" height="28" fill="var(--l-seal)" opacity=".55" transform="skewX(-18)" /></g>
            </g>
          </svg>
        </div>
        <div className="ld-word" ref={word} aria-hidden="true">0x7c1ea9</div>
        <div className="ld-bar" aria-hidden="true" />
        <div className="ld-note">{note}</div>
      </div>
    </div>
  )
}
