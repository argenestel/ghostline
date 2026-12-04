import { ease, HUNT, HIT, HIT_X, mix, priceX, PRIVATE, PUBLIC, traceTo, WICK_TIP, WICK_X } from './score'
import { type Beat, type Lens } from './weave'

const PAPER = '#0e0e0d'
const CYAN = '#71d9eb'
const CORAL = '#f2857f'
const VEIL = new Path2D('M4 20 7.7 7.3C8.3 5.2 10 4 12 4s3.7 1.2 4.3 3.3L20 20h-3l-3.3-11.4C13.4 7.6 12.8 7 12 7s-1.4.6-1.7 1.6L7 20H4ZM1 12h2.9l-.7 2.5H1V12Zm22 0h-2.9l.7 2.5H23V12Z')

function stroke(g: CanvasRenderingContext2D, color: string | CanvasGradient, weight: number, x0: number, y0: number, x1: number, y1: number) {
  g.strokeStyle = color
  g.lineWidth = weight
  g.beginPath()
  g.moveTo(x0, y0)
  g.lineTo(x1, y1)
  g.stroke()
}

export function aperture(g: CanvasRenderingContext2D, w: number, h: number, lens: Lens) {
  const x = lens.x * w, y = lens.y * h
  const rx = lens.rx * w, ry = lens.ry * h
  g.globalAlpha = lens.power
  g.lineWidth = .7
  // Broken engraved curves, rather than a crosshair, catch the light on the rim.
  for (const [a, b, inset, ink] of [
    [3.84, 4.83, 1.01, 'rgba(200,190,177,.36)'],
    [.26, 1.50, 1, 'rgba(200,190,177,.29)'],
    [4.0, 4.7, 1.045, 'rgba(200,190,177,.14)'],
    [.50, 1.23, .95, 'rgba(200,190,177,.13)'],
  ] as const) {
    g.strokeStyle = ink
    g.beginPath()
    g.ellipse(x, y, rx * inset, ry * inset, .075, a, b)
    g.stroke()
  }
  g.globalAlpha = 1
}

function stops(g: CanvasRenderingContext2D, w: number, h: number, lens: Lens, beat: Beat) {
  const edge = g.createLinearGradient(.12 * w, 0, .976 * w, 0)
  edge.addColorStop(0, 'rgba(242,133,127,0)')
  edge.addColorStop(.24, 'rgba(242,133,127,.67)')
  edge.addColorStop(.81, 'rgba(242,133,127,.64)')
  edge.addColorStop(1, 'rgba(242,133,127,0)')

  for (const [i, y] of PUBLIC.entries()) {
    const age = beat.t - HUNT - (.057 + .044 * i)
    const gap = ease(0, .73, age)
    g.globalAlpha = (1 - beat.reset) * (1 - .88 * ease(.35, 1.62, age))
    stroke(g, edge, .8, .12 * w, y * h, mix(WICK_X, .18, gap) * w, y * h)
    stroke(g, edge, .8, mix(WICK_X, .96, gap) * w, y * h, .976 * w, y * h)
    if (age > 0) {
      g.globalAlpha = (1 - beat.reset) * (.22 * ease(0, 1.5, age))
      stroke(g, CORAL, .75, (.277 + .041 * i) * w, y * h, (.336 + .049 * i) * w, y * h)
      stroke(g, CORAL, .75, (.916 - .024 * i) * w, y * h, (.948 - .016 * i) * w, y * h)
    }
    const cross = (y - lens.y) / lens.ry
    if (Math.abs(cross) < 1 && age < .68) {
      const spread = lens.rx * Math.sqrt(1 - cross * cross)
      const a = Math.max(.12, lens.x - spread), b = Math.min(.976, lens.x + spread)
      if (b > a) {
        const accent = g.createLinearGradient(a * w, 0, b * w, 0)
        accent.addColorStop(0, 'transparent')
        accent.addColorStop(.34, '#f69b8e')
        accent.addColorStop(.66, '#f69b8e')
        accent.addColorStop(1, 'transparent')
        g.globalAlpha = lens.power * (1 - ease(0, .68, age)) * (1 - beat.reset)
        const left = Math.min(b, mix(WICK_X, .18, gap))
        const right = Math.max(a, mix(WICK_X, .96, gap))
        if (left > a) stroke(g, accent, 1, a * w, y * h, left * w, y * h)
        if (right < b) stroke(g, accent, 1, right * w, y * h, b * w, y * h)
      }
    }
  }
  g.globalAlpha = 1
}

function price(g: CanvasRenderingContext2D, w: number, h: number, beat: Beat, compact: boolean) {
  const head = priceX(beat.t)
  const tip = traceTo(g, head, w, h)
  const ink = g.createLinearGradient(0, 0, w * (compact ? .27 : .39), 0)
  ink.addColorStop(0, 'rgba(237,229,213,0)')
  ink.addColorStop(.35, 'rgba(237,229,213,.26)')
  ink.addColorStop(1, '#f4e8d3')
  g.globalAlpha = (1 - beat.reset) * .7
  g.lineJoin = 'round'
  g.strokeStyle = PAPER
  g.lineWidth = 3.7
  g.stroke()
  g.globalAlpha = 1 - beat.reset
  g.strokeStyle = ink
  g.lineWidth = compact ? 1.6 : 1.42
  g.stroke()

  const fall = beat.t - HUNT
  if (fall > 0) {
    const reach = ease(0, .19, fall)
    const fresh = 1 - ease(.24, 1.8, fall)
    const x = WICK_X * w
    const y = mix(.421, WICK_TIP, reach) * h
    g.globalAlpha = (.41 + .59 * fresh) * (1 - beat.reset)
    stroke(g, PAPER, 3.5, x, .421 * h, x, y)
    stroke(g, fresh > .2 ? '#ff9e87' : '#c88e84', 1.15, x, .421 * h, x, y)
    stroke(g, CORAL, .9, x - 3, y, x + 3, y)
    for (const stop of PUBLIC) {
      if (y < stop * h) continue
      const radius = mix(1.8, 13, 1 - fresh)
      g.globalAlpha = fresh ** 2 * .75
      g.strokeStyle = CORAL
      g.lineWidth = .7
      g.beginPath()
      g.arc(x, stop * h, radius, 0, 2 * Math.PI)
      g.stroke()
    }
  }

  g.globalAlpha = (1 - beat.reset) * (1 - .8 * beat.seal * (1 - ease(HIT_X, HIT_X + .02, head)))
  g.fillStyle = '#f9ecd6'
  g.beginPath()
  g.arc(head * w, tip * h, 2.05, 0, 2 * Math.PI)
  g.fill()
  g.globalAlpha = 1
}

function proof(g: CanvasRenderingContext2D, w: number, h: number, beat: Beat, compact: boolean) {
  if (beat.seal <= 0) return
  const x = HIT_X * w, y = PRIVATE * h
  const unfurl = ease(HIT + .06, HIT + .68, beat.t)
  const left = mix(x - 1, .207 * w, unfurl), right = mix(x + 1, .987 * w, unfurl)
  const cyanRule = g.createLinearGradient(left, y, right, y)
  cyanRule.addColorStop(0, 'rgba(113,217,235,0)')
  cyanRule.addColorStop(.44, 'rgba(113,217,235,.77)')
  cyanRule.addColorStop(.8, '#b3f3fa')
  cyanRule.addColorStop(1, 'rgba(113,217,235,0)')
  g.globalAlpha = beat.seal * (1 - beat.reset)
  stroke(g, 'rgba(14,14,13,.78)', 3.2, left, y, right, y)
  stroke(g, cyanRule, compact ? 1.6 : 1.25, left, y, right, y)

  const float = ease(HIT + .20, HIT + .65, beat.t)
  const size = Math.min(compact ? 27 : 36, h * .115)
  const offset = mix(size * .6, size * 1.16, float)
  g.globalAlpha *= float
  g.fillStyle = '#c5f7fb'
  g.beginPath()
  g.arc(x, y, 2.45, 0, 2 * Math.PI)
  g.fill()
  stroke(g, 'rgba(113,217,235,.59)', .75, x, y + 4.5, x, y + offset - size / 2)
  g.save()
  g.translate(x, y + offset)
  g.scale(size / 32, size / 32)
  g.beginPath()
  g.moveTo(-10, -16)
  g.lineTo(10, -16)
  g.lineTo(16, -10)
  g.lineTo(16, 10)
  g.lineTo(10, 16)
  g.lineTo(-10, 16)
  g.lineTo(-16, 10)
  g.lineTo(-16, -10)
  g.closePath()
  g.fillStyle = '#132124'
  g.fill()
  g.strokeStyle = CYAN
  g.lineWidth = compact ? 1.35 : .9
  g.stroke()
  g.translate(-9, -9)
  g.scale(.75, .75)
  g.fillStyle = '#a0e9ee'
  g.fill(VEIL)
  g.restore()
  g.globalAlpha = 1
}

export function marks(g: CanvasRenderingContext2D, w: number, h: number, lens: Lens, beat: Beat, compact: boolean) {
  stops(g, w, h, lens, beat)
  price(g, w, h, beat, compact)
  proof(g, w, h, beat, compact)
}
