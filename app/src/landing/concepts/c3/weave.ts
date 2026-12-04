import { clamp, ease, HUNT, HIT, mix, PRIVATE, PUBLIC, WICK_X } from './score'

export const GLYPHS = '0123456789ABCDEF·:'
const TILE = 24
export const MAX_COLS = 112
export const MAX_ROWS = 61
export const INKS = ['#beb8aa', '#68c9d6', '#f2857f']

// Bake the whole alphabet in three inks once. Nothing calls fillText in a frame.
export function makeAtlas() {
  const atlas = document.createElement('canvas')
  atlas.width = TILE * GLYPHS.length
  atlas.height = TILE * INKS.length
  const g = atlas.getContext('2d')
  if (!g) return null
  g.font = '500 21px monospace'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  INKS.forEach((color, row) => {
    g.fillStyle = color
    for (let i = 0; i < GLYPHS.length; i++) g.fillText(GLYPHS[i], (i + .5) * TILE, (row + .51) * TILE)
  })
  return atlas
}

export type Stamp = (code: number, ink: number, x: number, y: number, size: number, alpha: number) => void
export type Lens = { x: number; y: number; rx: number; ry: number; power: number }
export type Beat = { t: number; flow: number; reset: number; seal: number; still: boolean }

type Fiber = { seed: number; ink: number; alpha: number }
type Warp = { u: number; lift: number; fold: number; hem: number; side: number; cipher: number; drape: number; grain: number }

export function seed(i: number) {
  let n = Math.imul(i + 1, 0x45d9f3b)
  n = Math.imul(n ^ (n >>> 16), 0x45d9f3b)
  return (n ^ (n >>> 16)) >>> 0
}

export function blit(g: CanvasRenderingContext2D, atlas: HTMLCanvasElement, code: number, ink: number, x: number, y: number, size: number) {
  g.drawImage(atlas, (code % GLYPHS.length) * TILE, ink * TILE, TILE, TILE, x - size / 2, y - size / 2, size, size)
}

export function makeWeave(w: number, h: number, compact: boolean) {
  const cell = compact ? 6.65 : 8.45
  const cols = Math.min(MAX_COLS, Math.max(26, Math.floor(w / cell)))
  const rows = Math.min(MAX_ROWS, Math.max(16, Math.floor(h / (cell * 1.33))))
  const size = Math.min(cell * 1.19, (w / cols) * 1.24)
  const fiber: Fiber[] = Array.from({ length: cols * rows }, (_, i) => {
    const key = seed(i)
    return { seed: key, ink: key % GLYPHS.length, alpha: .64 + (key % 256) * (.48 / 255) }
  })
  const fadeIn = compact ? .20 : .30
  const warp: Warp[] = Array.from({ length: cols }, (_, i) => {
    const u = (i + .5) / cols
    const lift = .056 * Math.sin(u * 8.1 + .8) + .014 * Math.sin(u * 20 - 1)
    return {
      u,
      lift,
      fold: Math.sin(u * 11 - 1.6),
      hem: .16 * (1 - u) ** 2 + .021 * Math.sin(u * 14),
      side: ease(.014, fadeIn, u) * (1 - ease(.86, 1.006, u)),
      cipher: Math.sin(u * 34 - 2) + .35 * Math.cos(u * 67),
      drape: Math.sin(u * Math.PI),
      grain: u * 10 + lift * 18,
    }
  })

  return (stamp: Stamp, lens: Lens, beat: Beat) => {
    const { t, flow, seal, still, reset } = beat
    const roll = Math.sin(flow * .43)
    const roll2 = Math.cos(flow * .43)
    const wake = ease(HUNT, HUNT + .37, t) * (1 - ease(HUNT + .65, HUNT + 1.6, t))
    for (let r = 0; r < rows; r++) {
      const v = (r + .5) / rows
      const loft = Math.sin(v * Math.PI)
      const sheer = .017 * Math.sin(v * 11 - 1.1)
      const thread = .062 + .033 * Math.sin(v * 22 + 1.2)
      const shift = .004 * (roll * Math.cos(v * 9) + roll2 * Math.sin(v * 9))
      const phase = -v * 11 + roll * .32
      // Two pale selvedges, separated by shadow, give the type its woven edge.
      const edge = Math.min(v, 1 - v)
      const fade = ease(0, .038, edge)
      const hemLight = (1 - ease(.011, .042, edge)) * .22
        + ease(.039, .065, edge) * (1 - ease(.074, .104, edge)) * .12
      for (let c = 0; c < cols; c++) {
        const { u, lift, fold, hem, side, cipher, drape, grain } = warp[c]
        const { ink, seed: key, alpha: fleck } = fiber[r * cols + c]
        const x = u + (sheer + shift + .014 * loft * fold) * drape
        let y = .067 + v * .829 + lift * (.32 + .68 * (1 - loft)) + hem * (1 - v) - .062 * (1 - u) * v
        y += .034 * loft * fold + .012 * loft * roll * (fold + .55)

        const d = Math.sin(grain + phase)
        const ribs = d * d * d * d * d * d
        const ridge = Math.abs(v - (.24 + .37 * u + .052 * fold))
        const spine = (1 - ease(.009, .105, ridge)) * .145
        let a = (.105 + thread + .22 * ribs + spine + hemLight) * (fade * .55 + .45) * side * fleck

        const dx = (x - lens.x) / lens.rx
        const dy = (y - lens.y) / lens.ry
        const cut = (1 - ease(.53, 1.06, dx * dx + dy * dy)) * lens.power
        const keyline = PRIVATE + .016 * cipher + .013 * roll * fold
        const seam = 1 - ease(.008, .063, Math.abs(y - keyline))
        const station = ease(.153, .48, x) * (1 - ease(.933, 1, x))
        const hidden = seam * station * (1 - seal)
        const open = seal * station * (1 - ease(.014, .071, Math.abs(y - PRIVATE)))
        const cyan = hidden > .17 + (key % 13) * .024 || (open > .09 && (key & 3) === 0)
        a *= 1 - cut * (.97 - .83 * hidden)
        let glyph = ink
        if (cyan) {
          a += hidden * (.071 + .23 * cut)
          y += (1 - seal) * hidden * (.010 + .016 * cut) * (fold + (key % 11 - 5) * .21)
          // The lens never removes this band; it raises its rate of substitution.
          if (!still) glyph = (ink + (Math.floor(flow * (cut > .1 ? 12 : 3) + key % 9) * (1 + key % 5))) % GLYPHS.length
        }
        y = mix(y, PRIVATE + (y - PRIVATE) * .13, open * .81)
        a = a * (1 - .65 * open) + .25 * open * (cyan ? 1 : 0)

        // Below the wick, the struck rows tear before their separate dust pass.
        if (wake > 0 && x > .26 && x < .804 && y > .475 && y < .659) {
          const tear = (1 - ease(.003, .032, Math.min(Math.abs(y - PUBLIC[0]), Math.abs(y - PUBLIC[1])))) * wake
          y += .014 * tear * (1.5 + (key % 9) * .18)
          a *= 1 - tear * .78
        }
        a = clamp(a * (1 - reset * .14))
        if (a >= .018) stamp(glyph, cyan ? 1 : 0, x * w, y * h, size, a)
      }
    }
  }
}

const DUST = Array.from({ length: 116 }, (_, i) => {
  const n = seed(i + 8701)
  return { n, u: (n % 1024) / 1023, v: ((n >>> 12) % 128) / 127, row: i % 2 }
})

export function dust(g: CanvasRenderingContext2D, atlas: HTMLCanvasElement, w: number, h: number, beat: Beat, glyphSize: number) {
  const age = beat.t - HUNT
  if (age < 0 || age > 2.6) return
  for (const { n, u, v, row } of DUST) {
    const from = mix(.225, .965, u)
    const life = (age - .12 - Math.abs(from - WICK_X) * 1.75 - row * .12) / mix(1.13, 1.8, v)
    if (life <= 0 || life >= 1) continue
    const drift = .034 * life * ((n % 5) - 2)
    const y = PUBLIC[row] + (.026 + .085 * v) * life + .014 * life * Math.sin(u * 31 + n % 31)
    g.globalAlpha = ease(0, .10, life) * (1 - ease(.24, 1, life)) * (.24 + .56 * v)
    blit(g, atlas, n + Math.floor(age * 4), 2, (from + drift) * w, y * h, glyphSize)
  }
  g.globalAlpha = 1
}

export function resolved(t: number) {
  return ease(HIT, HIT + .34, t) * (1 - ease(9.8, 11.05, t))
}
