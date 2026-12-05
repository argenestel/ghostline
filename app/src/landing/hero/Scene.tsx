import { useEffect, useRef } from 'react'
import { aperture, makeEngraving } from './engrave'
import { makeGlyphs } from './glyphs'
import { portraitQuery } from './layout'
import { ease, HIT, HUNT, LOOP, mix, priceX, RESET, traceY } from './score'
import { dust, makeAtlas, makeWeave, type Lens } from './weave'

export default function CiphertextField({ paused }: { paused: boolean }) {
  const surface = useRef<HTMLCanvasElement>(null)
  const setPlaying = useRef<((playing: boolean) => void) | null>(null)

  useEffect(() => {
    const canvas = surface.current
    const art = canvas?.parentElement
    const stage = art?.parentElement
    if (!canvas || !art || !stage) return

    // The poster sits underneath both canvases and is never removed, even on context loss.
    const g = canvas.getContext('2d')
    const gpu = document.createElement('canvas')
    const gl = gpu.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' })
    const release = () => gl?.getExtension('WEBGL_lose_context')?.loseContext()
    const atlas = gl && g ? makeAtlas() : null
    const glyphs = gl && atlas ? makeGlyphs(gl, atlas) : null
    if (!g || !atlas || !glyphs) {
      release()
      return
    }
    gpu.className = 'sl-ciphertext-field'
    canvas.before(gpu)

    const portrait = window.matchMedia(portraitQuery)
    const pointer = { x: 0, y: 0, active: false }
    const lens: Lens = { x: .59, y: .42, rx: .17, ry: .22, power: .76 }
    let bounds = art.getBoundingClientRect()
    let w = 0, h = 0, ratio = 0, raf = 0, elapsed = 0
    let last: number | null = null
    let inView = bounds.bottom > 0 && bounds.top < window.innerHeight
    let compact = false, lost = false, playing = false, needsFit = true, live = false
    let drawMarks: ReturnType<typeof makeEngraving>

    const fit = () => {
      bounds = art.getBoundingClientRect()
      const width = Math.round(bounds.width), height = Math.round(bounds.height)
      if (!width || !height) return false
      const dpr = Math.min(window.devicePixelRatio || 1, portrait.matches ? 1.25 : 1.5)
      const small = width < 525 && portrait.matches
      if (width === w && height === h && dpr === ratio && small === compact) return false
      w = width; h = height; ratio = dpr; compact = small
      canvas.width = gpu.width = Math.round(w * ratio)
      canvas.height = gpu.height = Math.round(h * ratio)
      g.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0)
      const { cells, size } = makeWeave(w, h, compact)
      glyphs.fit(cells, size, ratio)
      drawMarks = makeEngraving(g, w, h, compact)
      return true
    }

    const render = (dt: number) => {
      const t = elapsed % LOOP
      const head = priceX(t)
      const driftX = head - .065 + .052 * Math.sin(elapsed * .94)
      const driftY = traceY(driftX) + .060 + .065 * Math.sin(elapsed * .81)
      const px = (pointer.x - bounds.left) / w, py = (pointer.y - bounds.top) / h
      const near = pointer.active && px > -.06 && px < 1.06 && py > -.08 && py < 1.08
      const follow = live ? 1 - Math.exp(-dt * 8.5) : 1
      lens.x = mix(lens.x, near ? px : driftX, follow)
      lens.y = mix(lens.y, near ? py : driftY, follow)
      lens.power = mix(lens.power, near ? .98 : .82, follow)
      const r = Math.min(w * .20, h * .26)
      lens.rx = r / w
      lens.ry = r * 1.04 / h
      const fadeIn = elapsed >= LOOP ? 1 - ease(0, .24, t) : 0
      const beat = { t, flow: elapsed, reset: ease(RESET, LOOP, t) + fadeIn,
        seal: ease(HIT, HIT + .30, t), wake: ease(HUNT, HUNT + .23, t) * (1 - ease(HUNT + .28, HUNT + 1.3, t)) }

      glyphs.draw(lens, beat)
      g.clearRect(0, 0, w, h)
      aperture(g, w, h, lens)
      dust(g, atlas, w, h, t - HUNT)
      drawMarks(beat, head)
      if (!live) {
        art.dataset.live = ''
        live = true
      }
    }

    const tick = (now: number) => {
      raf = 0
      if (lost || !inView || document.hidden) return
      const refit = needsFit && fit()
      needsFit = false
      if (!w || !h) return
      const dt = playing && last !== null ? Math.min(.1, (now - last) / 1000) : 0
      last = playing ? now : null
      elapsed += dt
      if (playing || (refit && live)) render(dt)
      if (playing) raf = requestAnimationFrame(tick)
    }
    const sync = () => {
      if (lost || !inView || document.hidden || (!playing && !needsFit)) {
        cancelAnimationFrame(raf)
        raf = 0
        last = null
      } else if (!raf) {
        raf = requestAnimationFrame(tick)
      }
    }
    setPlaying.current = (value) => { playing = value; sync() }

    const point = (x: number, y: number) => {
      bounds = art.getBoundingClientRect()
      pointer.x = x
      pointer.y = y
      pointer.active = true
    }
    const move = (event: PointerEvent) => {
      if (event.pointerType !== 'touch') point(event.clientX, event.clientY)
    }
    const touch = (event: TouchEvent) => {
      const finger = event.touches[0]
      if (finger) point(finger.clientX, finger.clientY)
    }
    const leave = () => { pointer.active = false }
    const windowLeave = (event: PointerEvent) => { if (!event.relatedTarget) leave() }
    const onLost = () => {
      lost = true
      delete art.dataset.live
      sync()
    }
    const resized = () => { needsFit = true; sync() }
    const sizes = new ResizeObserver(resized)
    sizes.observe(art)
    const visibility = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting
      if (!inView) leave()
      sync()
    })
    visibility.observe(art)
    stage.addEventListener('pointermove', move, { passive: true })
    stage.addEventListener('pointerleave', leave)
    stage.addEventListener('touchstart', touch, { passive: true })
    stage.addEventListener('touchmove', touch, { passive: true })
    stage.addEventListener('touchend', leave)
    stage.addEventListener('touchcancel', leave)
    window.addEventListener('pointerout', windowLeave, { passive: true })
    window.addEventListener('blur', leave)
    window.addEventListener('resize', resized, { passive: true })
    document.addEventListener('visibilitychange', sync)
    canvas.addEventListener('contextlost', onLost)
    gpu.addEventListener('webglcontextlost', onLost)

    return () => {
      setPlaying.current = null
      delete art.dataset.live
      cancelAnimationFrame(raf)
      sizes.disconnect()
      visibility.disconnect()
      stage.removeEventListener('pointermove', move)
      stage.removeEventListener('pointerleave', leave)
      stage.removeEventListener('touchstart', touch)
      stage.removeEventListener('touchmove', touch)
      stage.removeEventListener('touchend', leave)
      stage.removeEventListener('touchcancel', leave)
      window.removeEventListener('pointerout', windowLeave)
      window.removeEventListener('blur', leave)
      window.removeEventListener('resize', resized)
      document.removeEventListener('visibilitychange', sync)
      canvas.removeEventListener('contextlost', onLost)
      gpu.removeEventListener('webglcontextlost', onLost)
      glyphs.dispose()
      release()
      gpu.remove()
      atlas.width = atlas.height = canvas.width = canvas.height = 1
    }
  }, [])

  useEffect(() => { setPlaying.current?.(!paused) }, [paused])

  return <canvas ref={surface} className="sl-ciphertext-canvas" />
}
