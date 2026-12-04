import { useEffect, useRef } from 'react'
import type { createVeil } from './veil'
import './scene.css'

function animate(canvas: HTMLCanvasElement, veil: ReturnType<typeof createVeil>, mobile: boolean) {
  const layer = canvas.closest('.sl-scene') ?? canvas
  const bounds = layer.getBoundingClientRect()
  let visible = bounds.top < window.innerHeight && bounds.bottom > 0
  let lost = false, resized = true
  let raf = 0
  let elapsed = .96, last: number | undefined
  let quality = 1, slowFrames = 0
  let mx = 0, my = 0, px = 0, py = 0, engaged = false
  const running = () => visible && !document.hidden && !lost
  const sync = () => {
    if (running()) {
      if (!raf) raf = requestAnimationFrame(tick)
    } else {
      cancelAnimationFrame(raf)
      raf = 0
      last = undefined
      engaged = false
    }
  }
  function tick(now: number) {
    raf = 0
    if (!running()) return
    if (resized) {
      const { width, height } = canvas.getBoundingClientRect()
      if (width <= 0 || height <= 0) return
      veil.resize(width, height, quality)
      resized = false
    }
    if (last !== undefined) {
      const interval = now - last
      elapsed += Math.min(.25, interval / 1000)
      // Reduce fill rate on sustained load, not on a single long frame.
      slowFrames = interval > 27 ? slowFrames + 1 : Math.max(0, slowFrames - 2)
      if (slowFrames >= 9 && quality > .52) {
        quality = Math.max(.52, quality * .75)
        slowFrames = 0
        resized = true
      }
    }
    last = now
    px += ((engaged ? mx : 0) - px) * .042
    py += ((engaged ? my : 0) - py) * .042
    veil.draw(elapsed, px, py, engaged)
    if (canvas.dataset.ready === undefined) canvas.dataset.ready = ''
    raf = requestAnimationFrame(tick)
  }
  const size = new ResizeObserver(() => { resized = true; sync() })
  const intersection = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; sync() })
  const move = (event: PointerEvent) => {
    if (event.pointerType !== 'mouse' || !running()) return
    const { x, y, width, height } = canvas.getBoundingClientRect()
    mx = 2 * (event.clientX - x) / width - 1
    my = 1 - 2 * (event.clientY - y) / height
    engaged = Math.abs(mx) <= 1 && Math.abs(my) <= 1
  }
  const leave = () => { engaged = false }
  const contextLost = (event: Event) => {
    event.preventDefault()
    lost = true
    delete canvas.dataset.ready
    sync()
  }
  const contextRestored = () => { lost = false; resized = true; sync() }
  size.observe(canvas)
  intersection.observe(layer)
  document.addEventListener('visibilitychange', sync)
  canvas.addEventListener('webglcontextlost', contextLost)
  canvas.addEventListener('webglcontextrestored', contextRestored)
  if (!mobile) {
    window.addEventListener('pointermove', move, { passive: true })
    document.documentElement.addEventListener('pointerleave', leave)
    window.addEventListener('blur', leave)
  }
  sync()
  return () => {
    cancelAnimationFrame(raf)
    size.disconnect()
    intersection.disconnect()
    document.removeEventListener('visibilitychange', sync)
    canvas.removeEventListener('webglcontextlost', contextLost)
    canvas.removeEventListener('webglcontextrestored', contextRestored)
    window.removeEventListener('pointermove', move)
    document.documentElement.removeEventListener('pointerleave', leave)
    window.removeEventListener('blur', leave)
    delete canvas.dataset.ready
    veil.dispose()
  }
}

export default function Scene({ mobile, still }: { mobile: boolean; still: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = canvasRef.current
    if (still || !canvas) return
    let cancelled = false
    let stop: (() => void) | undefined
    void import('./veil').then(({ createVeil }) => {
      if (!cancelled) stop = animate(canvas, createVeil(canvas, mobile), mobile)
    }).catch(() => {
      // The poster stays visible without WebGL or if the renderer cannot load.
    })
    return () => { cancelled = true; stop?.() }
  }, [mobile, still])

  return (
    <div className={`c2-veil${mobile ? ' c2-veil--portrait' : ''}`} aria-hidden="true">
      <div className="c2-veil-stage">
        <img className="c2-veil-poster" src={`${import.meta.env.BASE_URL}concepts/c2/veil.webp`} alt="" draggable={false} />
        {!still && <canvas ref={canvasRef} />}
      </div>
    </div>
  )
}
