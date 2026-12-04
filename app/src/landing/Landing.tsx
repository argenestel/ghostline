import { useLayoutEffect, useRef, useState } from 'react'
import { ArrowRight, ArrowUpRight, Eye, FileCheck2, LockKeyhole } from 'lucide-react'
import { Logo } from '../components/Logo'
import { Hero, LaunchLink } from './Hero'
import { StepDiagram, StopComparison } from './Diagrams'
import { MarketCards, MarketStrip, type Quote } from './MarketSections'
import { useMarketList } from '../marketApi'
import './landing.css'

const steps = [
  { number: 1, title: 'Encrypted in your browser', description: 'Set your stop level as usual. Your browser encrypts it before anything goes on-chain.' },
  { number: 2, title: 'Checked privately by MPC', description: 'Arcium’s multi-party computation compares the encrypted trigger with the oracle mark without exposing your level.' },
  { number: 3, title: 'Fires with a proof', description: 'A matching check reveals the trigger. When the stop closes the position, Shroud writes a public Proof account on Solana.' },
] as const

const visibility = [
  { icon: Eye, phase: 'Public when armed', title: 'Stop, owner and market', text: 'The stop account shows position side, max slippage, status and check history. The public Trader account shows position size, entry price and collateral.' },
  { icon: LockKeyhole, phase: 'Private until it fires', title: 'Trigger price and type', text: 'Public check history can narrow the price range. The trigger is revealed when the stop fires, even if the close fails.' },
  { icon: FileCheck2, phase: 'Public after execution', title: 'Fill and Proof account', text: 'The record includes the revealed trigger, fired mark, fill price and ciphertext hash.' },
] as const

function LandingHeader() {
  const [scrolled, setScrolled] = useState(() => window.scrollY > 16)
  useLayoutEffect(() => {
    const update = () => setScrolled(window.scrollY > 16)
    window.addEventListener('scroll', update, { passive: true })
    return () => window.removeEventListener('scroll', update)
  }, [])
  return (
    <header className="sl-header" data-scrolled={scrolled}>
      <div className="sl-wrap sl-nav-layout">
        <a className="sl-brand" href="/" aria-label="Shroud home"><Logo label={null} /></a>
        <nav aria-label="Landing navigation">
          <a href="#how-it-works">How it works</a>
          <a href="#markets">Markets</a>
          <a href="#transparency">Transparency</a>
        </nav>
        <LaunchLink />
      </div>
    </header>
  )
}

export default function Landing() {
  const { rows, error } = useMarketList(true)
  const quotes = new Map<string, Quote>()
  for (const row of (error ? null : rows) ?? []) {
    if (!row?.listed || typeof row.mark !== 'number' || row.mark <= 0 || !Number.isFinite(row.mark)) continue
    const change = row.change24h
    quotes.set(row.symbol, { mark: row.mark, change: change != null && Number.isFinite(change) ? change : null })
  }
  const root = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    // A landing anchor may already be in the URL before the lazy chunk mounts.
    const id = window.location.hash.slice(1)
    if (id) document.getElementById(id)?.scrollIntoView({ behavior: 'instant' })
    else window.scrollTo({ top: 0, behavior: 'instant' })

    if (!root.current || typeof IntersectionObserver === 'undefined') return
    const elements = root.current.querySelectorAll<HTMLElement>('[data-reveal]')
    const observer = new IntersectionObserver((entries) => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting) continue
        target.setAttribute('data-reveal', 'visible')
        observer.unobserve(target)
      }
    }, { threshold: 0.12 })
    for (const element of elements) {
      element.dataset.reveal = 'pending'
      observer.observe(element)
    }
    return () => {
      observer.disconnect()
      for (const element of elements) delete element.dataset.reveal
    }
  }, [])

  return (
    <div className="shroud-landing" ref={root}>
      <a className="sl-skip" href="#landing-main" onClick={(event) => { event.preventDefault(); document.getElementById('landing-main')?.focus() }}>Skip to content</a>
      <LandingHeader />
      <main id="landing-main" tabIndex={-1}>
        <Hero />
        <MarketStrip quotes={quotes} />

        <section id="how-it-works" className="sl-wrap sl-section" aria-labelledby="how-title">
          <div className="sl-section-head" data-reveal>
            <p className="sl-eyebrow sl-chapter"><span>01</span> / How it works</p>
            <h2 id="how-title">From stop to proof.</h2>
            <p>A private stop closes a position like a public stop. The difference is who can see your trigger before it fires.</p>
          </div>
          <ol className="sl-steps">
            {steps.map(({ number, title, description }) => (
              <li key={number} data-reveal data-delay={number - 1}>
                <StepDiagram step={number} />
                <div className="sl-step-copy">
                  <span className="sl-eyebrow">Step 0{number}</span>
                  <h3>{title}</h3>
                  <p>{description}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section className="sl-section sl-section-divided" aria-labelledby="compare-title">
          <div className="sl-wrap">
            <div className="sl-section-head" data-reveal>
              <p className="sl-eyebrow sl-chapter"><span>02</span> / Public vs. private</p>
              <h2 id="compare-title">Hide the level, not the trade.</h2>
              <p>A visible stop gives others a price to target. An encrypted one doesn’t disclose its exact level.</p>
            </div>
            <StopComparison />
            <p className="sl-chart-note" data-reveal>Illustration only. A private stop can still fire if a checked mark crosses its trigger.</p>
          </div>
        </section>

        <section id="markets" className="sl-section sl-section-divided" aria-labelledby="markets-title">
          <div className="sl-wrap">
            <div className="sl-section-head" data-reveal>
              <p className="sl-eyebrow sl-chapter"><span>03</span> / Markets</p>
              <h2 id="markets-title">Eight devnet markets.</h2>
              <p>Crypto, stocks, an ETF, gold and FX. All markets use Phoenix perps marks and trade with dUSDC test funds.</p>
            </div>
            <MarketCards quotes={quotes} />
          </div>
        </section>

        <section id="transparency" className="sl-section sl-section-divided" aria-labelledby="proof-title">
          <div className="sl-wrap sl-proof-layout">
            <div className="sl-section-head" data-reveal>
              <p className="sl-eyebrow sl-chapter"><span>04</span> / Transparency</p>
              <h2 id="proof-title">Private trigger.<br />Public execution.</h2>
              <p>Solana records the stop’s lifecycle. After a successful close, anyone can inspect the fill and its on-chain proof.</p>
              <a className="sl-button sl-secondary" href="#proofs">Explore proofs <ArrowRight size={16} aria-hidden="true" /></a>
            </div>
            <div className="sl-proof-record" data-reveal data-delay={1}>
              <div className="sl-record-top sl-eyebrow"><span><FileCheck2 size={16} aria-hidden="true" /> Stop visibility</span><span>Solana devnet</span></div>
              <dl>
                {visibility.map(({ icon: Icon, phase, title, text }) => (
                  <div className="sl-record-row" key={phase}>
                    <dt><Icon size={20} aria-hidden="true" /><span className="sl-eyebrow">{phase}</span><strong>{title}</strong></dt>
                    <dd>{text}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
        </section>

        <section className="sl-final" aria-labelledby="final-title">
          <div className="sl-wrap sl-final-inner" data-reveal>
            <div>
              <p className="sl-eyebrow sl-chapter"><span>05</span> / Trade on devnet</p>
              <h2 id="final-title">Set your first private stop.</h2>
              <p>Get devnet SOL for fees from <a href="https://faucet.solana.com">faucet.solana.com</a>, then claim dUSDC from the in-app faucet to trade with test funds.</p>
            </div>
            <LaunchLink />
          </div>
        </section>
      </main>
      <footer className="sl-footer">
        <div className="sl-wrap sl-footer-inner" data-reveal>
          <a className="sl-brand" href="/" aria-label="Shroud home"><Logo label={null} size={21} /></a>
          <nav aria-label="Footer navigation">
            <a href="#trade">Trade</a><a href="#leaderboard">Leaderboard</a><a href="#proofs">Proofs</a>
            <a href="https://github.com/argenestel/ghostline">GitHub <ArrowUpRight size={12} aria-hidden="true" /></a>
          </nav>
          <p>Devnet: test funds only, no real value.</p>
        </div>
      </footer>
    </div>
  )
}
