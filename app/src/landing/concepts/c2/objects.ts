import { BufferGeometry, Float32BufferAttribute, PlaneGeometry, Vector3 } from 'three'

// Seconds, then X / mark / depth. Start with a little history already on screen.
const samples = [
  [-2.2, -4.58, -.52, .22],
  [-1.6, -4.10, -.32, .30],
  [-1.2, -3.64, -.43, .39],
  [-.68, -3.24, .02, .49],
  [-.16, -2.85, -.19, .65],
  [.44, -2.49, .17, .83],
  [1.09, -2.18, .02, 1.08],
  [1.74, -1.98, .27, 1.34],
  [2.24, -1.70, -1.22, 1.42],
  [2.59, -1.28, .25, .70],
  [3.12, -.93, .09, -.24],
  [3.70, -.70, .65, -.40],
  [4.37, -.41, .33, -.48],
  [4.96, -.18, -.01, -.52],
  [5.50, .04, .15, -.59],
  [6.62, .73, -1.53, -.63],
  [7.04, 1.13, -1.37, -.62],
  [7.48, 1.57, -.90, -.54],
  [7.92, 1.83, -1.08, -.34],
  [8.31, 2.24, -.30, -.13],
  [8.63, 2.65, -.53, .08],
  [8.94, 3.05, .25, .23],
  [9.17, 3.36, .12, .42],
  [9.40, 3.94, .73, .76],
  [9.68, 4.44, .43, 1.04],
] as const

export const trigger = new Vector3(samples[15][1], samples[15][2], samples[15][3])
export const triggerTime = samples[15][0]
export const publicLevels = [-.59, -.9]

export function impactTime(level: number) {
  const [a, b] = [samples[7], samples[8]]
  return a[0] + (b[0] - a[0]) * ((level - a[2]) / (b[2] - a[2]))
}

export function headAt(t: number) {
  const next = samples.findIndex(([time]) => time > t)
  if (next === -1) return samples.length - 1
  const a = samples[next - 1][0], b = samples[next][0]
  return next - 1 + (t - a) / (b - a)
}

export function ribbonGeometry() {
  const points = samples.map(([, x, y, z]) => new Vector3(x, y, z))
  const normals = points.slice(1).map((b, i) => {
    const a = points[i]
    return new Vector3(a.y - b.y, b.x - a.x, 0).normalize()
  })
  // The octagonal cross-section provides a readable cut-metal face, a thin
  // bevel and a deeper, shadowed underside without a reflected environment.
  const section = [
    [-1, -.055], [-1, .042], [-.69, .081], [.69, .081],
    [1, .042], [1, -.055], [.69, -.081], [-.69, -.081],
  ]
  const finish = [.23, .47, .79, .99, .58, .22, .19, .13]
  const rings = points.map((p, i) => {
    const next = normals[Math.min(i, normals.length - 1)]
    const bisector = next.clone().add(normals[Math.max(0, i - 1)]).normalize()
    const miter = .039 / Math.max(.49, bisector.dot(next))
    return section.map(([w, d]) => p.clone().addScaledVector(bisector, w * miter).add(new Vector3(0, 0, d)))
  })
  const vertices: number[] = [], facet: number[] = [], index: number[] = []
  const push = (ring: number, side: number, value: number) => {
    vertices.push(...rings[ring][side].toArray())
    index.push(ring)
    facet.push(value)
  }
  for (let i = 0; i < rings.length - 1; i++) {
    for (let side = 0; side < section.length; side++) {
      const end = (side + 1) % section.length
      const value = finish[side] - .06 + .07 * Math.sin(i * 2.81 + side)
      push(i, side, value); push(i, end, value); push(i + 1, end, value)
      push(i, side, value); push(i + 1, end, value); push(i + 1, side, value)
    }
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(vertices, 3))
  g.setAttribute('aIndex', new Float32BufferAttribute(index, 1))
  g.setAttribute('aFacet', new Float32BufferAttribute(facet, 1))
  return g
}

export function veilPanel(start: number, end: number, mobile: boolean) {
  const g = new PlaneGeometry(1, 1, mobile ? 32 : 43, mobile ? 32 : 40)
  const uv = g.attributes.uv
  for (let i = 0; i < uv.count; i++) uv.setX(i, start + (end - start) * uv.getX(i))
  return g
}

export function plateGeometry(level: number, plate: number) {
  const vertices: number[] = [], uv: number[] = [], pivots: number[] = [], kicks: number[] = [], bary: number[] = []
  let seed = 6431 + plate * 23
  const rand = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
  const cols = 11, rows = 2
  const grid = Array.from({ length: rows + 1 }, (_, j) => Array.from({ length: cols + 1 }, (_, i) => [
    (i + (i === 0 || i === cols ? 0 : (rand() - .5) * .7)) / cols,
    (j + (j === 0 || j === rows ? 0 : (rand() - .5) * .7)) / rows,
  ]))
  function shard(...triangle: number[][]) {
    const pts = triangle.map(([u, v]) => [
      -2.91 + plate * .21 + 2.16 * u + .49 * v,
      level,
      .32 + v * (1.24 + plate * .06),
    ])
    const center = pts[0].map((_, i) => (pts[0][i] + pts[1][i] + pts[2][i]) / 3)
    const kick = [(center[0] + 1.4) * (.27 + .22 * rand()) + (rand() - .5) * .7,
      (rand() - .45) * 1.95, (rand() - .33) * 2.3]
    for (let i = 0; i < 3; i++) {
      vertices.push(...pts[i]); uv.push(...triangle[i]); pivots.push(...center); kicks.push(...kick)
      bary.push(Number(i === 0), Number(i === 1), Number(i === 2))
    }
  }
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const [a, b, c, d] = [grid[j][i], grid[j][i + 1], grid[j + 1][i], grid[j + 1][i + 1]]
    if ((i + j) % 2 === 0) { shard(a, b, d); shard(a, d, c) }
    else { shard(a, b, c); shard(b, d, c) }
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(vertices, 3))
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2))
  g.setAttribute('aPivot', new Float32BufferAttribute(pivots, 3))
  g.setAttribute('aKick', new Float32BufferAttribute(kicks, 3))
  g.setAttribute('aBary', new Float32BufferAttribute(bary, 3))
  return g
}
