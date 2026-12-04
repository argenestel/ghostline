import { useEffect, useRef } from 'react'
import { aperture, marks } from './engrave'
import { makeGlyphs } from './glyphs'
import { ease, LOOP, mix, STILL } from './score'
import { blit, dust, makeAtlas, makeWeave, resolved, type Lens, type Stamp } from './weave'
import './scene.css'

export default function Scene({ mobile, still }: { mobile: boolean; still: boolean }) {
  const surface = useRef<HTMLCanvasElement>(null)
  const fallback = useRef<HTMLImageElement>(null)

  useEffect(() => {
    const canvas = surface.current, poster = fallback.current
    if (!canvas || !poster) return
    poster.hidden = true
    canvas.style.visibility = ''
    const showPoster = () => {
      const portrait = window.matchMedia('(orientation: portrait)').matches
      poster.src = `/concepts/c3/${portrait ? 'portrait' : 'wide'}.webp`
      poster.hidden = false
      canvas.style.visibility = 'hidden'
    }
    const g = canvas.getContext('2d')
    const atlas = makeAtlas()
    if (!g || !atlas) {
      showPoster()
      return
    }
    // The live atlas is one GPU batch. The static frame uses the same layout
    // directly on the 2D canvas without allocating a WebGL context.
    const gpuCanvas = still ? null : document.createElement('canvas')
    const gl = gpuCanvas?.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' })
    const glyphs = gl ? makeGlyphs(gl, atlas) : null
    const release = () => gl?.getExtension('WEBGL_lose_context')?.loseContext()
    if (gpuCanvas && !glyphs) {
      release()
      showPoster()
      return
    }
    if (gpuCanvas) {
      gpuCanvas.className = 'sl-ciphertext-field'
      canvas.before(gpuCanvas)
    }
    const stamp: Stamp = glyphs?.stamp ?? ((code, ink, x, y, size, alpha) => {
      g.globalAlpha = alpha
      blit(g, atlas, code, ink, x, y, size)
    })
    const layer = canvas.closest('.sl-scene') ?? canvas
    const pointer = { x: 0, y: 0, active: false }
    const lens: Lens = { x: .59, y: .53, rx: .17, ry: .22, power: .76 }
    let w = 0, h = 0, ratio = 0, raf = 0, last = 0, elapsed = 0
    let compact = false, inView = false, lost = false
    let bounds = canvas.getBoundingClientRect()
    let weave: ReturnType<typeof makeWeave>

    const render = (dt: number) => {
      const t = still ? STILL : elapsed % LOOP
      const reset = ease(11.66, LOOP, t) + (still ? 0 : 1 - ease(0, .62, t))
      const idleX = still ? .635 : .54 + .205 * Math.sin(elapsed * .49 - .74)
      const idleY = still ? .54 : .553 + .158 * Math.sin(elapsed * .64 - .9)
      const px = (pointer.x - bounds.left) / w, py = (pointer.y - bounds.top) / h
      const near = pointer.active && px > -.10 && px < 1.10 && py > -.13 && py < 1.12
      const follow = dt ? 1 - Math.exp(-dt * 9.5) : 1
      lens.x = mix(lens.x, near ? px : idleX, follow)
      lens.y = mix(lens.y, near ? py : idleY, follow)
      lens.power = mix(lens.power, near ? .98 : .73, follow)
      const r = Math.min(w * .20, h * (compact ? .24 : .215))
      lens.rx = r / w
      lens.ry = r * 1.04 / h
      const beat = { t, flow: still ? t : elapsed, reset, seal: resolved(t), still }

      g.clearRect(0, 0, w, h)
      if (still) {
        g.fillStyle = '#0e0e0d'
        g.fillRect(0, 0, w, h)
      }
      weave(stamp, lens, beat)
      glyphs?.draw()
      g.globalAlpha = 1
      aperture(g, w, h, lens)
      dust(g, atlas, w, h, beat, compact ? 8.2 : 10.3)
      marks(g, w, h, lens, beat, compact)
    }

    const fit = () => {
      bounds = canvas.getBoundingClientRect()
      const width = Math.round(bounds.width), height = Math.round(bounds.height)
      const dpr = Math.min(window.devicePixelRatio || 1, mobile ? 1.25 : 1.5)
      if (!width || !height || (width === w && height === h && dpr === ratio)) return
      w = width; h = height; ratio = dpr
      compact = w < 525
      canvas.width = Math.round(w * ratio)
      canvas.height = Math.round(h * ratio)
      g.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0)
      if (gpuCanvas) {
        gpuCanvas.width = canvas.width
        gpuCanvas.height = canvas.height
        glyphs?.fit(w, h, ratio)
      }
      weave = makeWeave(w, h, compact)
      if (!lost && !document.hidden && (still || inView)) render(0)
    }

    const tick = (now: number) => {
      raf = 0
      if (lost || !inView || document.hidden || !w || !h) return
      const dt = last ? (now - last) / 1000 : 0
      last = now
      elapsed += dt
      render(dt)
      raf = requestAnimationFrame(tick)
    }
    const sync = () => {
      if (lost || !inView || document.hidden || still) {
        cancelAnimationFrame(raf)
        raf = 0
        last = 0
      } else if (!raf && w && h) {
        raf = requestAnimationFrame(tick)
      }
    }
    const move = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return
      bounds = canvas.getBoundingClientRect()
      pointer.x = event.clientX
      pointer.y = event.clientY
      pointer.active = true
    }
    const leave = () => { pointer.active = false }
    const onLost = () => {
      lost = true
      gpuCanvas?.remove()
      showPoster()
      sync()
    }
    const resized = () => { fit(); sync() }
    const visibility = () => {
      if (still && !document.hidden && !lost && w && h) render(0)
      sync()
    }
    const intersection = layer.getBoundingClientRect()
    inView = intersection.bottom > 0 && intersection.top < window.innerHeight
    const sizes = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resized) : null
    sizes?.observe(canvas)
    const visibilityObserver = !still && typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver(([entry]) => { inView = entry.isIntersecting; if (!inView) leave(); sync() })
      : null
    visibilityObserver?.observe(layer)
    if (!still) {
      window.addEventListener('pointermove', move, { passive: true })
      window.addEventListener('pointerout', windowLeave, { passive: true })
      window.addEventListener('blur', leave)
    }
    function windowLeave(event: PointerEvent) { if (!event.relatedTarget) leave() }
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('resize', resized, { passive: true })
    canvas.addEventListener('contextlost', onLost)
    gpuCanvas?.addEventListener('webglcontextlost', onLost)
    resized()

    return () => {
      cancelAnimationFrame(raf)
      sizes?.disconnect()
      visibilityObserver?.disconnect()
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerout', windowLeave)
      window.removeEventListener('blur', leave)
      window.removeEventListener('resize', resized)
      document.removeEventListener('visibilitychange', visibility)
      canvas.removeEventListener('contextlost', onLost)
      gpuCanvas?.removeEventListener('webglcontextlost', onLost)
      glyphs?.dispose()
      release()
      gpuCanvas?.remove()
      atlas.width = atlas.height = 1
      canvas.width = canvas.height = 1
    }
  }, [mobile, still])

  return (
    <div className="sl-ciphertext" aria-hidden="true">
      <div className="sl-ciphertext-art">
        <img ref={fallback} className="sl-ciphertext-poster" alt="" hidden />
        <canvas ref={surface} className="sl-ciphertext-canvas" />
      </div>
    </div>
  )
}
