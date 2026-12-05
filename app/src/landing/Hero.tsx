import { lazy, Suspense, useState, useSyncExternalStore } from 'react'
import { ArrowRight } from 'lucide-react'
import { MarketBar, type Quote } from './MarketSections'
import { portraitQuery } from './hero/layout'
import './hero/hero.css'

const CiphertextField = lazy(() => import('./hero/Scene'))
const posters = `${import.meta.env.BASE_URL}hero/`
const motionQuery = '(prefers-reduced-motion: reduce)'
const connection = () => (navigator as Navigator & { connection?: EventTarget & { saveData?: boolean } }).connection
const posterOnly = () => window.matchMedia(motionQuery).matches || !!connection()?.saveData

function subscribe(onChange: () => void) {
  const query = window.matchMedia(motionQuery)
  const network = connection()
  query.addEventListener('change', onChange)
  network?.addEventListener('change', onChange)
  return () => {
    query.removeEventListener('change', onChange)
    network?.removeEventListener('change', onChange)
  }
}

export function TerminalLink({ children = 'Open terminal' }: { children?: string }) {
  return <a className="sl-button sl-primary" href="#trade">{children} <ArrowRight aria-hidden="true" size={16} /></a>
}

export function Hero({ quotes }: { quotes: Map<string, Quote> }) {
  const still = useSyncExternalStore(subscribe, posterOnly)
  const [paused, setPaused] = useState(false)
  const [motionAvailable, setMotionAvailable] = useState(false)
  return (
    <section className="sl-hero" aria-labelledby="hero-title">
      <div className="sl-hero-stage">
        <div className="sl-wrap sl-hero-layout">
          <div className="sl-hero-copy">
            <h1 id="hero-title">Keep your stop<br /> out of sight</h1>
            <p className="sl-hero-deck">On Solana perps, a wick through a crowded stop level can flatten a good position before the market moves your way.</p>
            <TerminalLink />
          </div>
        </div>
        <div className="sl-ciphertext-art" aria-hidden="true">
          <picture>
            <source media={portraitQuery} srcSet={`${posters}portrait-v2.webp`} />
            <img className="sl-ciphertext-poster" src={`${posters}wide-v2.webp`} alt="" fetchPriority="high" />
          </picture>
          {!still && <Suspense fallback={null}><CiphertextField paused={paused} onAvailabilityChange={setMotionAvailable} /></Suspense>}
        </div>
      </div>
      <MarketBar quotes={quotes} motion={!still && motionAvailable} paused={paused} onToggle={() => setPaused((value) => !value)} />
    </section>
  )
}
