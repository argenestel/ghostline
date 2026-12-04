import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ArrowRight } from 'lucide-react'
import { ConceptScene, ConceptSwitcher, conceptFromUrl } from './concepts'
import { MarketBar, type Quote } from './MarketSections'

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

export function TerminalLink({ children = 'Open terminal' }: { children?: string }) {
  return <a className="sl-button sl-primary" href="#trade">{children} <ArrowRight aria-hidden="true" size={16} /></a>
}

function HeroScene({ mobile, still, paused, onBlocked }: { mobile: boolean; still: boolean; paused: boolean; onBlocked: () => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const [failed, setFailed] = useState(false)
  const showVideo = !still && !failed
  const poster = mobile ? `${heroPath}-mobile-poster.jpg` : `${heroPath}-poster.jpg`

  useEffect(() => {
    const element = video.current
    if (!element) return
    const rect = element.getBoundingClientRect()
    let visible = rect.bottom > 0 && rect.top < window.innerHeight
    let active = true
    const sync = () => {
      if (paused || !visible || document.hidden) element.pause()
      else if (element.paused) void element.play().catch((error) => {
        if (active && visible && !document.hidden && error?.name === 'NotAllowedError') onBlocked()
      })
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      sync()
    }, { threshold: .01 })
    observer.observe(element)
    document.addEventListener('visibilitychange', sync)
    sync()
    return () => {
      active = false
      observer.disconnect()
      document.removeEventListener('visibilitychange', sync)
    }
  }, [onBlocked, paused, showVideo])

  return (
    <div className="sl-scene" aria-hidden="true">
      <picture>
        {!mobile && <source srcSet={`${heroPath}-poster.webp`} type="image/webp" />}
        <img className="sl-hero-media" src={poster} alt="" fetchPriority="high" />
      </picture>
      {showVideo && (
        <video ref={video} className="sl-hero-media" muted loop playsInline preload="metadata"
          poster={mobile ? poster : `${heroPath}-poster.webp`} onError={() => setFailed(true)}>
          {!mobile && <source src={`${heroPath}.webm`} type="video/webm" />}
          <source src={`${heroPath}${mobile ? '-mobile' : ''}.mp4`} type="video/mp4" onError={() => setFailed(true)} />
        </video>
      )}
    </div>
  )
}

export function Hero({ quotes }: { quotes: Map<string, Quote> }) {
  const mobile = useSyncExternalStore(subscribe, isMobile)
  const still = useSyncExternalStore(subscribe, posterOnly)
  const [paused, setPaused] = useState(false)
  const concept = conceptFromUrl()
  const pauseMotion = useCallback(() => setPaused(true), [])
  return (
    <section className="sl-hero" aria-labelledby="hero-title">
      <div className="sl-hero-stage">
        <div className="sl-hero-shade" />
        <div className="sl-wrap sl-hero-layout">
          <div className="sl-hero-copy">
            <h1 id="hero-title">Keep your stop<br /> out of sight</h1>
            <p className="sl-hero-deck">On Solana perps, a wick through a crowded stop level can flatten a good position before the market moves your way.</p>
            <TerminalLink />
          </div>
        </div>
        {concept && concept !== 1
          ? <ConceptScene key={`${concept}:${mobile}:${still || paused}`} id={concept} mobile={mobile} still={still || paused} />
          : <HeroScene key={`${mobile}:${still}`} mobile={mobile} still={still} paused={paused} onBlocked={pauseMotion} />}
      </div>
      <MarketBar quotes={quotes} motion={!still} paused={paused} onToggle={() => setPaused((value) => !value)} />
      {concept && <ConceptSwitcher active={concept} />}
    </section>
  )
}
