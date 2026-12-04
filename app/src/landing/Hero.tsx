import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ArrowDown, ArrowUpRight, Pause, Play } from 'lucide-react'

const heroPath = '/hero/shroud-hero'
const mobileQuery = '(width < 768px), (orientation: portrait)'
const motionQuery = '(prefers-reduced-motion: reduce)'
const connection = () => (navigator as Navigator & { connection?: EventTarget & { saveData?: boolean } }).connection
const posterOnly = () => window.matchMedia(motionQuery).matches || !!connection()?.saveData
const isMobile = () => window.matchMedia(mobileQuery).matches

function subscribe(onChange: () => void) {
  const queries = [window.matchMedia(mobileQuery), window.matchMedia(motionQuery)]
  const network = connection()
  for (const query of queries) query.addEventListener('change', onChange)
  network?.addEventListener('change', onChange)
  return () => {
    for (const query of queries) query.removeEventListener('change', onChange)
    network?.removeEventListener('change', onChange)
  }
}

export function LaunchLink({ className = '' }: { className?: string }) {
  return <a className={`sl-button sl-primary ${className}`} href="#trade">Launch app <ArrowUpRight aria-hidden="true" size={16} /></a>
}

function Poster({ mobile }: { mobile: boolean }) {
  const [fallback, setFallback] = useState(false)
  const [missing, setMissing] = useState(false)
  if (missing) return null
  const src = mobile ? `${heroPath}-mobile-poster.jpg` : `${heroPath}-poster.${fallback ? 'jpg' : 'webp'}`
  return <img className="sl-hero-media" src={src} alt="" aria-hidden="true" onError={() => mobile || fallback ? setMissing(true) : setFallback(true)} />
}

function HeroScene({ mobile, still }: { mobile: boolean; still: boolean }) {
  const layer = useRef<HTMLDivElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const [paused, setPaused] = useState(false)
  const [showControl, setShowControl] = useState(false)
  const [failed, setFailed] = useState(false)
  const showVideo = !still && !failed

  useEffect(() => {
    const element = video.current
    if (!element || !layer.current) return
    const rect = layer.current.getBoundingClientRect()
    let visible = rect.bottom > 0 && rect.top < window.innerHeight
    let active = true
    const sync = () => {
      if (paused || !visible || document.hidden) element.pause()
      else if (element.paused) void element.play().catch((error) => {
        if (active && visible && !document.hidden && error?.name === 'NotAllowedError') {
          setPaused(true)
          setShowControl(true)
        }
      })
    }
    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(([entry]) => {
      visible = entry.intersectionRatio > 0
      sync()
    }, { threshold: .01 })
    const markReady = () => {
      if (element.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) setShowControl(true)
    }
    observer?.observe(layer.current)
    document.addEventListener('visibilitychange', sync)
    element.addEventListener('play', sync)
    element.addEventListener('loadeddata', markReady)
    element.addEventListener('playing', markReady)
    markReady()
    sync()
    return () => {
      active = false
      observer?.disconnect()
      document.removeEventListener('visibilitychange', sync)
      element.removeEventListener('play', sync)
      element.removeEventListener('loadeddata', markReady)
      element.removeEventListener('playing', markReady)
    }
  }, [paused, showVideo])

  return (
    <>
      <div className="sl-scene" ref={layer} aria-hidden="true">
        {showVideo ? (
          <video ref={video} className="sl-hero-media" aria-hidden="true" autoPlay muted loop playsInline preload="metadata"
            poster={mobile ? `${heroPath}-mobile-poster.jpg` : `${heroPath}-poster.webp`}
            onError={() => setFailed(true)}>
            {!mobile && <source src={`${heroPath}.webm`} type="video/webm" />}
            <source src={`${heroPath}${mobile ? '-mobile' : ''}.mp4`} type="video/mp4" onError={() => setFailed(true)} />
          </video>
        ) : <Poster mobile={mobile} />}
      </div>
      {showVideo && showControl && (
        <button className="sl-hero-pause" type="button" onClick={() => setPaused(!paused)} aria-label={paused ? 'Play background video' : 'Pause background video'}>
          {paused ? <Play size={15} aria-hidden="true" /> : <Pause size={15} aria-hidden="true" />}
        </button>
      )}
    </>
  )
}

export function Hero() {
  const mobile = useSyncExternalStore(subscribe, isMobile)
  const still = useSyncExternalStore(subscribe, posterOnly)
  return (
    <section className="sl-hero" aria-labelledby="hero-title">
      <svg className="sl-hero-fallback" viewBox="0 0 640 460" fill="none" aria-hidden="true">
        <path d="M0 92H640M0 184H640M0 276H640M0 368H640M128 0V460M256 0V460M384 0V460M512 0V460" opacity=".16" stroke="currentColor" />
        <path d="m0 230 48-18 36 17 22-4 30-34 48 12 28 42 44-16 25 18 16 73 25-91 43-22 21 20 35-41 33 17 32-21 34 15 42-60 36 5 42-30" stroke="currentColor" opacity=".46" />
        <path d="M0 276h245m107 0h288" stroke="var(--shroud-cyan)" strokeDasharray="4 7" />
        <path d="m258 291 14-52a24 24 0 0 1 46 0l14 52" stroke="var(--shroud-private)" strokeWidth="1.3" />
        <circle cx="297" cy="320" r="4" stroke="currentColor" />
      </svg>
      <div className="sl-hero-shade" />
      <div className="sl-wrap sl-hero-layout">
        <div className="sl-hero-parallax">
          <div className="sl-hero-copy">
            <p className="sl-eyebrow sl-hero-kicker"><span /> Perpetuals on Solana</p>
            <h1 id="hero-title">Stop-losses<br />nobody can see<span>.</span></h1>
            <p className="sl-hero-deck">Your browser encrypts the stop. Arcium checks it privately against the mark and reveals the trigger only when it fires. A successful close leaves an on‑chain proof.</p>
            <div className="sl-actions">
              <LaunchLink />
              <a className="sl-button sl-secondary" href="#how-it-works">How it works <ArrowDown size={15} aria-hidden="true" /></a>
            </div>
          </div>
        </div>
        <div className="sl-hero-meta">
          <span className="sl-status"><span />Live on Solana devnet</span>
          <span className="sl-eyebrow sl-hero-meta-note">dUSDC test funds only</span>
        </div>
      </div>
      <HeroScene key={`${mobile}:${still}`} mobile={mobile} still={still} />
    </section>
  )
}
