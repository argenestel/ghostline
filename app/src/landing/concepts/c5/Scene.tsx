import { useEffect, useRef, useState } from 'react'
import './scene.css'

const assets = `${import.meta.env.BASE_URL}concepts/c5/`
const posterFor = (mobile: boolean) => `${assets}${mobile ? 'poster-mobile.jpg' : 'poster.webp'}`

function Poster({ mobile }: { mobile: boolean }) {
  return <img className="sl-hero-media" src={posterFor(mobile)} alt="" />
}

function Film({ mobile }: { mobile: boolean }) {
  const layer = useRef<HTMLDivElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const element = video.current
    const scene = layer.current
    if (!element || !scene) return
    const rect = scene.getBoundingClientRect()
    let visible = rect.bottom > 0 && rect.top < window.innerHeight
    let active = true
    const sync = () => {
      if (!visible || document.hidden) {
        element.pause()
      } else if (element.paused) {
        void element.play().catch((error: DOMException) => {
          if (!active || document.hidden || !visible) return
          if (error.name === 'NotAllowedError' || error.name === 'NotSupportedError') {
            setFailed(true)
          }
        })
      }
    }
    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      sync()
    })
    observer?.observe(scene)
    document.addEventListener('visibilitychange', sync)
    element.addEventListener('play', sync)
    sync()
    return () => {
      active = false
      observer?.disconnect()
      document.removeEventListener('visibilitychange', sync)
      element.removeEventListener('play', sync)
      element.pause()
    }
  }, [failed])

  return (
    <div className={`sl-scene${mobile ? ' c5-portrait' : ''}`} ref={layer} aria-hidden="true">
      {failed ? <Poster mobile={mobile} /> : (
        <video ref={video} className="sl-hero-media" autoPlay muted loop playsInline preload="metadata"
          poster={posterFor(mobile)} onError={() => setFailed(true)}>
          {!mobile && <source src={`${assets}film.webm`} type="video/webm" />}
          <source src={`${assets}${mobile ? 'film-mobile' : 'film'}.mp4`} type="video/mp4" onError={() => setFailed(true)} />
        </video>
      )}
    </div>
  )
}

export default function Scene({ mobile, still }: { mobile: boolean; still: boolean }) {
  if (still) return <div className={`sl-scene${mobile ? ' c5-portrait' : ''}`} aria-hidden="true"><Poster mobile={mobile} /></div>
  return <Film key={String(mobile)} mobile={mobile} />
}
