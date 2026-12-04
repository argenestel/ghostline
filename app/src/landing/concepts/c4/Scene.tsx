import { useEffect, useId, useRef } from 'react'
import './paper.css'

const outer = 'M61 553 187 244C235 125 307 53 426 53s191 72 239 191l126 309Z'
const deck = 'M115 553 229 267C273 153 337 94 426 94s153 59 197 173l114 286Z'
const folds = [
  { d: deck, color: '#302d28', edge: '#61594e' },
  { d: 'M174 553 271 285C304 191 358 137 426 137s122 54 155 148l97 268Z', color: '#3c3730', edge: '#72685a' },
  { d: 'M234 553 313 304C340 219 378 182 426 182s86 37 113 122l79 249Z', color: '#494139', edge: '#877868' },
  { d: 'M291 553 352 323C371 253 396 225 426 225s55 28 74 98l61 230Z', color: '#302d29', edge: '#6a6053' },
  { d: 'M340 553 385 345C398 286 410 268 426 268s28 18 41 77l45 208Z', color: '#211f1b', edge: '#585146' },
]
const price = 'M30 366 81 358 117 370 163 345 203 352 230 339 254 355 272 470 295 366 330 350 360 371 391 362 421 389 440 431 456 443 477 495'
const mark = 'M4 20 7.7 7.3C8.3 5.2 10 4 12 4s3.7 1.2 4.3 3.3L20 20h-3l-3.3-11.4C13.4 7.6 12.8 7 12 7s-1.4.6-1.7 1.6L7 20H4ZM1 12h2.9l-.7 2.5H1V12Zm22 0h-2.9l.7 2.5H23V12Z'

export default function Scene({ mobile, still }: { mobile: boolean; still: boolean }) {
  const layer = useRef<HTMLDivElement>(null)
  const uid = useId()
  const id = (name: string) => `${uid}-${name}`
  const url = (name: string) => `url(#${id(name)})`

  useEffect(() => {
    const element = layer.current
    if (!element || still) return
    const bounds = element.getBoundingClientRect()
    let visible = bounds.bottom > 0 && bounds.top < window.innerHeight && bounds.right > 0 && bounds.left < window.innerWidth
    const sync = () => element.toggleAttribute('data-running', visible && !document.hidden)
    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      sync()
    })
    observer?.observe(element)
    document.addEventListener('visibilitychange', sync)
    sync()
    return () => {
      observer?.disconnect()
      document.removeEventListener('visibilitychange', sync)
      element.removeAttribute('data-running')
    }
  }, [still])

  return (
    <div className="c4-paper" ref={layer} data-mobile={mobile || undefined} data-loop={!still || undefined} aria-hidden="true">
      <svg className="c4-sheet" viewBox="0 0 820 644" fill="none" focusable="false">
        <defs>
          <pattern id={id('grain')} width="112" height="112" patternUnits="userSpaceOnUse">
            <image href={`${import.meta.env.BASE_URL}concepts/c4/paper-grain.svg`} width="112" height="112" />
          </pattern>
          <clipPath id={id('deck')}><path d={deck} /></clipPath>
          <clipPath id={id('left')}><rect width="426" height="556" /></clipPath>
          <clipPath id={id('right')}><rect x="426" width="394" height="556" /></clipPath>
          <g id={id('drapes')}>
            {folds.map(({ d, color, edge }, index) => (
              <g key={color}>
                {index > 0 && <path d={d} transform="translate(10 8)" fill="#13120f" opacity=".72" />}
                <path d={d} fill={`var(--c4-fold-${index}, ${color})`} stroke={edge} strokeWidth=".9" />
              </g>
            ))}
            <path d={deck} fill={url('grain')} opacity=".16" />
          </g>
        </defs>

        {/* Print-register marks and the separate foot rule echo the silhouette of the logomark. */}
        <g stroke="#a39682" strokeWidth="1">
          <path d="M205 148v-15h15m-23 22h11m-5-5v11M638 127h15v15M748 325v14h14m-8-7h14" opacity=".51" />
          <path d="M359 30h50m8 0h17m8 0h4" opacity=".35" />
          <path d="M39 570h311m147 0h291m-744-4-7 8m469-8-7 8m271-8-7 8m15-8-7 8m15-8-7 8" opacity=".56" />
        </g>
        <path d="M59 570h61m580 0h50" stroke="#bb6e65" strokeWidth="1.3" />

        <path d={outer} transform="translate(9 10)" fill="#080807" />
        <path d={outer} fill="var(--c4-mat, #24211e)" stroke="#61554a" strokeWidth="1.15" />
        <path d="M61 553 187 244C235 125 307 53 426 53c69 0 122 24 164 66" stroke="#8b7865" opacity=".49" />
        <path d={outer} fill={url('grain')} opacity=".18" />
        <path d="m737 553-27-69 81 69Zm-676 0 55-38-15 38Z" fill="#54463b" />
        <path d="m61 553 55-38m594-31 81 69" stroke="#a88870" opacity=".3" />
        <path d={deck} fill="#151411" />
        <g clipPath={url('deck')}>
          <path d="M371 175V553m11 0V198m101 45v310m-13-276v276" stroke="#746959" opacity=".23" />
          <g className="c4-impression">
            <path d="M346 445h200v108H346Z" fill="var(--c4-pocket, #173436)" />
            <path d="m346 445 200 1v10l-200 26Z" fill="#101e1d" />
            <path d="M357 485v7m6-11v11m6-8v8m6-13v13m6-8v8m6-10v10" stroke="#8aa6a2" strokeWidth="1" opacity=".56" />
            <path d="M346 504h200v49H346Z" fill="var(--c4-pocket-foot, #1d4446)" />
            <path d="M346 445h200v108H346Z" fill={url('grain')} opacity=".19" />
            <path className="c4-stop" d="M335 495h211" pathLength="100" stroke="#70d8e0" strokeWidth="var(--c4-stop-weight, 2.5px)" />
            <g transform="translate(511 522)">
              <g className="c4-seal">
                <path d="m-11-21 21 0 11 10v21L11 21h-21l-11-10v-21Z" fill="#09191a" transform="translate(2 3)" />
                <path d="m-11-21 21 0 11 10v21L11 21h-21l-11-10v-21Z" fill="var(--c4-stamp-stock, #a0e1df)" />
                <path d="m-9-17 17 0 9 8v17l-9 9h-17l-8-9V-8Z" stroke="#235b60" strokeWidth=".8" />
                <path d={mark} transform="translate(-12 -13)" fill="#112f31" />
              </g>
            </g>
          </g>
          <g className="c4-curtain c4-curtain-left">
            <g clipPath={url('left')}>
              <use href={`#${id('drapes')}`} />
              <path d="M421 95h5v459h-5Z" fill="#161411" opacity=".52" />
              <path d="M421 95v459" stroke="#81705d" opacity=".54" />
            </g>
          </g>
          <g className="c4-curtain c4-curtain-right">
            <g clipPath={url('right')}>
              <use href={`#${id('drapes')}`} />
              <path d={deck} fill="#080909" opacity=".14" />
              <path d="M426 95h5v459h-5Z" fill="#171613" />
              <path d="M431 95v459" stroke="#92816a" opacity=".39" />
            </g>
          </g>
        </g>
        <path d="M61 553h730" stroke="#726453" strokeWidth="1" opacity=".64" />

        {/* Two exposed stop levels are sheared into separate pieces by the first dip. */}
        <g className="c4-public" fill="var(--c4-coral, #cf7970)">
          <path d="M78 410h184l.5 3H78Zm49 28h139l.6 2H127Z" />
          <g className="c4-cut">
            <path d="M262 410h96v3h-95.5Zm4 28h72v2h-71.4Z" />
            <path d="M354 407h4v9h-4Zm-19 29h3v6h-3Z" />
          </g>
          <path d="M78 405v13m49 17v8" stroke="var(--c4-coral, #cf7970)" opacity=".75" />
        </g>
        <path className="c4-sliver" d="m262 402 5 5 5 63-9-32Z" fill="#ed9987" />
        <g className="c4-ink">
          <path className="c4-price" d={price} pathLength="100" stroke="var(--c4-chalk, #ded7c9)" strokeWidth="var(--c4-price-weight, 3.1px)" strokeLinejoin="miter" />
          <path className="c4-hit" d="m477 489 6 6-6 6-6-6Z" fill="#bcf0ec" stroke="#1d4446" strokeWidth="1.35" />
        </g>
      </svg>
    </div>
  )
}
