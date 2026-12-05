import { useLayoutEffect } from 'react'
import { ArrowRight, ArrowUpRight } from 'lucide-react'
import { Logo } from '../components/Logo'
import { ANALYTICS_DETAIL, ANALYTICS_NOTICE } from '../analytics'
import { isDevnet } from '../deployment'
import { useMarketList } from '../marketApi'
import { Hero, TerminalLink } from './Hero'
import { StopComparison } from './Diagrams'
import { MarketTable, type Quote } from './MarketSections'
import './landing.css'

const sample = { trigger: '$61.50', mark: '$61.40', fill: '$61.25', ciphertext: '0x9f3a…e12c', hash: '0x4b8d…73ae' }

const steps = [
  { title: 'Arm the stop', text: 'Your browser encrypts the trigger price and stop type. The GhostStop account stores the ciphertext.', fields: [['trigger (browser)', sample.trigger], ['↓ Encrypt', ''], ['ct_price', sample.ciphertext]] },
  { title: 'Check the mark', text: 'A keeper submits the oracle mark. Arcium MPC checks the position binding and evaluates the trigger in private.', fields: [['Long stop-loss', ''], ['mark', sample.mark], ['mark ≤ trigger', 'true']] },
  { title: 'Close and record', text: 'The keeper submits a reduce-only close within your slippage limit. A completed close writes a Proof account.', fields: [['trigger_price', sample.trigger], ['fired_mark', sample.mark], ['fill_price', sample.fill], ['ct_hash', sample.hash]] },
] as const

const account = [
  { state: 'Public', fields: [['armed_is_long', 'true'], ['Trader.base_lots', '2,000'], ['slippage_bps', '50'], ['last_check_mark', '$62.05']] },
  { state: 'Sealed', fields: [['ct_price', sample.ciphertext], ['ct_is_tp', '0x0d72…a614']] },
  { state: 'Revealed on fire', fields: [['revealed_price', '—'], ['revealed_is_tp', '—']] },
] as const

function LandingHeader() {
  return (
    <header className="sl-header">
      <div className="sl-wrap sl-nav-layout">
        <a className="sl-brand" href="/" aria-label="Shroud home"><Logo label={null} /></a>
        <nav aria-label="Landing navigation">
          <a href="#how-it-works">How it works</a>
          <a href="#markets">Markets</a>
          <a href="#transparency">Transparency</a>
        </nav>
        <TerminalLink />
      </div>
    </header>
  )
}

function StopTimeline() {
  return (
    <section id="how-it-works" className="sl-wrap sl-mechanics" aria-labelledby="how-title">
      <div className="sl-spread-head">
        <h2 id="how-title">How a private stop executes</h2>
        <p>Example · SOL long</p>
      </div>
      <ol className="sl-steps" role="list">
        {steps.map(({ title, text, fields }, index) => (
          <li key={title}>
            <div className="sl-step-heading"><span aria-hidden="true">{index + 1}</span><h3>{title}</h3></div>
            <p>{text}</p>
            <dl className="sl-artifact">
              {fields.map(([key, value]) => <div key={key} data-value={!!value}><dt>{key}</dt><dd>{value}</dd></div>)}
            </dl>
          </li>
        ))}
      </ol>
    </section>
  )
}

function Transparency() {
  return (
    <section id="transparency" className="sl-transparency" aria-labelledby="proof-title">
      <div className="sl-wrap sl-proof-layout">
        <div className="sl-proof-copy">
          <h2 id="proof-title">What can the chain see?</h2>
          <p>Position side, size and max slippage are public. Public check history can narrow the price range.</p>
          <p>The trigger is revealed when the stop fires, even if the close fails.</p>
          <a className="sl-text-link" href="#proofs">Explore proofs <ArrowRight size={16} aria-hidden="true" /></a>
        </div>
        <div className="sl-proof-record" role="group" aria-label="Example GhostStop account before fire">
          <div className="sl-record-top"><code>GhostStop</code><span>Example · armed</span></div>
          {account.map(({ state, fields }) => (
            <div key={state} className="sl-record-row">
              <span className="sl-state" data-state={state}>{state}</span>
              <dl>{fields.map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
            </div>
          ))}
        </div>
      </div>
    </section>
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

  useLayoutEffect(() => {
    // A landing anchor may already be in the URL before the lazy chunk mounts.
    const id = window.location.hash.slice(1)
    if (id) document.getElementById(id)?.scrollIntoView({ behavior: 'instant' })
    else window.scrollTo({ top: 0, behavior: 'instant' })
  }, [])

  return (
    <div className="shroud-landing">
      <a className="sl-skip" href="#landing-main" onClick={(event) => { event.preventDefault(); document.getElementById('landing-main')?.focus() }}>Skip to content</a>
      <LandingHeader />
      <main id="landing-main" tabIndex={-1}>
        <Hero quotes={quotes} />
        <StopTimeline />
        <section className="sl-compare-section" aria-labelledby="compare-title">
          <div className="sl-wrap">
            <h2 id="compare-title">Anatomy of a stop hunt</h2>
            <StopComparison />
          </div>
        </section>
        <section id="markets" className="sl-wrap sl-markets-section" aria-labelledby="markets-title">
          <div className="sl-spread-head">
            <h2 id="markets-title">Perp markets</h2>
            <p>Marks from Phoenix perps</p>
          </div>
          <MarketTable quotes={quotes} />
        </section>
        <Transparency />
        <section className="sl-final" aria-labelledby="final-title">
          <div className="sl-wrap sl-final-inner">
            <div>
              <h2 id="final-title">Try a stop on your next trade</h2>
              <p>Connect a devnet wallet to receive starter SOL for fees, then claim test dUSDC in the terminal.</p>
            </div>
            <TerminalLink>Get test funds and trade</TerminalLink>
          </div>
        </section>
      </main>
      <footer className="sl-footer">
        <div className="sl-wrap sl-footer-inner">
          <a className="sl-brand" href="/" aria-label="Shroud home"><Logo label={null} size={21} /></a>
          <nav aria-label="Footer navigation">
            <a href="#trade">Trade</a><a href="#leaderboard">Leaderboard</a><a href="#proofs">Proofs</a>
            <a href="https://github.com/argenestel/ghostline">GitHub <ArrowUpRight size={12} aria-hidden="true" /></a>
          </nav>
          {isDevnet && <details className="sl-analytics"><summary>{ANALYTICS_NOTICE}</summary><p>{ANALYTICS_DETAIL}</p></details>}
        </div>
      </footer>
    </div>
  )
}
