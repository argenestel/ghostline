import { useEffect, useLayoutEffect, useState } from 'react'
import { ArrowDown, ArrowRight, ArrowUpRight, EyeOff, KeyRound, Lock, ShieldCheck, Zap } from 'lucide-react'
import { Logo } from '../../components/Logo'
import { ANALYTICS_DETAIL, ANALYTICS_NOTICE } from '../../analytics'
import { isDevnet } from '../../deployment'
import { useMarketList } from '../../marketApi'
import { fmtPrice, MARKETS } from '../../markets'
import type { Quote } from '../MarketSections'
import './airy.css'

const art = `${import.meta.env.BASE_URL}airy/`

/** What a public perps account shows next to a Shroud account, field by field. */
const exposure = [
  ['Market', 'SOL-PERP'],
  ['Side and size', 'Long 2.0 SOL'],
  ['Entry', '$62.10'],
  ['Liquidation price', '$48.90'],
  ['Take-profit / stop', '$71.00 / $58.40'],
  ['Collateral and PnL', '$40.00 · +$3.12'],
] as const
const cipher = ['0x7c1e…a94b', '0x9f3a…e12c', '0x2d40…5b17', '0xe8c1…09fa', '0x4b8d…73ae', '0x61f9…c2d0']

const steps = [
  { n: 1, tag: 'Encrypt', img: 'card-encrypt', title: 'Sealed before it leaves your browser',
    text: 'Sign once to derive your viewing key. Market, side, size, take-profit and stop are encrypted on your device.' },
  { n: 2, tag: 'Compute', img: 'card-compute', title: 'Filled by MPC, never decrypted',
    text: 'Arcium nodes compute on the ciphertext: the fill at the oracle mark, margin, stops and liquidation, all in private.' },
  { n: 3, tag: 'Reveal', img: 'card-reveal', title: 'Only your key can read it',
    text: 'The chain stores ciphertext. Your viewing key opens the position in your browser, and nowhere else.' },
] as const

const toasts = [
  { icon: Zap, title: 'Long 2 SOL filled', text: 'Encrypted · settled in about 6 s', time: '9:04 AM' },
  { icon: Lock, title: 'Stop-loss armed', text: 'Only you can see the trigger', time: '9:04 AM' },
  { icon: ShieldCheck, title: 'Liquidation check passed', text: 'Every account checked, nothing revealed', time: '9:05 AM' },
] as const

const features = [
  { title: 'A position nobody\ncan read.', text: 'Market, side, size, entry and PnL live as ciphertext in your account.', demo: 'cipher' },
  { title: 'Stops nobody\ncan hunt.', text: 'Your stop-loss is encrypted too, so no one can push a wick toward it.', demo: 'stop' },
  { title: 'One click.\nNever a withdrawal.', text: 'A session key trades for you without popups, and it can never move funds out.', demo: 'session' },
  { title: 'Even the market\nstays hidden.', text: 'Every computation takes all eight marks; an encrypted index picks yours.', demo: 'markets' },
] as const

function useScrolled() {
  const [scrolled, setScrolled] = useState(false)
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 40)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])
  return scrolled
}

function Header() {
  const scrolled = useScrolled()
  return (
    <header className="ay-header" data-scrolled={scrolled}>
      <a className="ay-brand" href="/" aria-label="Shroud home"><Logo label={null} size={22} /></a>
      <nav aria-label="Landing navigation">
        <a href="#how-it-works">How it works</a>
        <a href="#transparency">What's hidden</a>
        <a href="#markets">Markets</a>
      </nav>
      <a className="ay-pill ay-pill-solid" href="#hidden">Open terminal <ArrowRight size={15} aria-hidden="true" /></a>
    </header>
  )
}

function Hero() {
  return (
    <section className="ay-hero" aria-labelledby="hero-title">
      <picture className="ay-hero-art">
        <source media="(max-aspect-ratio: 4/5)" srcSet={`${art}hero-portrait.webp`} />
        <img src={`${art}hero-wide.webp`} alt="" fetchPriority="high" />
      </picture>
      <div className="ay-hero-copy">
        <h1 id="hero-title">Trade perps on Solana.<br />Keep your position to yourself.</h1>
        <p>Your market, side, size and stops stay encrypted, even while they trade.</p>
        <div className="ay-hero-actions">
          <a className="ay-pill ay-pill-light" href="#hidden"><EyeOff size={15} aria-hidden="true" />Trade hidden <ArrowRight size={15} aria-hidden="true" /></a>
          <a className="ay-pill ay-pill-glass" href="#how-it-works">How it works</a>
        </div>
      </div>
      <ol className="ay-toasts" aria-label="Example activity">
        {toasts.map(({ icon: Icon, title, text, time }, i) => (
          <li key={title} style={{ animationDelay: `${0.6 + i * 1.1}s` }}>
            <span className="ay-toast-icon"><Icon size={15} aria-hidden="true" /></span>
            <span className="ay-toast-body"><b>{title}</b><span>{text}</span></span>
            <time>{time}</time>
          </li>
        ))}
      </ol>
      <a className="ay-live" href="#markets"><span className="ay-dot" aria-hidden="true" />Live on Solana devnet · 8 markets <ArrowDown size={14} aria-hidden="true" /></a>
    </section>
  )
}

function Exposure() {
  return (
    <section id="transparency" className="ay-section" aria-labelledby="exposure-title">
      <div className="ay-intro">
        <h2 id="exposure-title">Anyone can read a perps account.<br />No one can read yours.</h2>
        <p>On a public venue your size, stops and liquidation price are an open book, so traders get hunted. Shroud stores the same account as ciphertext.</p>
      </div>
      <div className="ay-frame">
        <div className="ay-account" data-kind="public">
          <header><span>Public perps account</span><em>readable by anyone</em></header>
          <dl>{exposure.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        </div>
        <div className="ay-account" data-kind="shroud">
          <header><span><Lock size={13} aria-hidden="true" /> Shroud account</span><em>readable by your key only</em></header>
          <dl>{exposure.map(([k], i) => <div key={k}><dt>{k}</dt><dd>{cipher[i]}</dd></div>)}</dl>
        </div>
      </div>
      <div className="ay-notes">
        <p><b>Stays public —</b> your wallet, deposit and withdrawal amounts, and that you sent an order.</p>
        <p><b>Never public —</b> the market, side, size, price, stops or PnL.</p>
        <p><b>Trust —</b> privacy holds as long as one Arcium MPC node is honest. Devnet, test funds only.</p>
      </div>
    </section>
  )
}

function Steps() {
  const [active, setActive] = useState(0)
  return (
    <section id="how-it-works" className="ay-section" aria-labelledby="how-title">
      <div className="ay-intro">
        <h2 id="how-title">From order to fill,<br />without ever decrypting.</h2>
        <p>An order lands in about two and a half seconds. MPC computes for a few more, and a verified callback writes the new encrypted state.</p>
      </div>
      <div className="ay-steps" role="tablist" aria-label="How a hidden trade works">
        {steps.map((s, i) => (
          <button key={s.tag} type="button" role="tab" aria-selected={active === i} className="ay-step" data-active={active === i}
            onClick={() => setActive(i)} onMouseEnter={() => setActive(i)} style={{ backgroundImage: `url(${art}${s.img}.webp)` }}>
            <span className="ay-step-tag"><span>{s.n}</span>{s.tag}</span>
            <span className="ay-step-card"><b>{s.title}</b><span>{s.text}</span></span>
          </button>
        ))}
      </div>
    </section>
  )
}

function Demo({ kind }: { kind: (typeof features)[number]['demo'] }) {
  if (kind === 'cipher') return (
    <div className="ay-demo"><div className="ay-row"><span>Position</span><code>0x9f3a…e12c</code></div><div className="ay-row"><span>PnL</span><code>0x61f9…c2d0</code></div><div className="ay-row ay-mine"><span>Your view</span><b>Long 2.0 SOL · +$3.12</b></div></div>
  )
  if (kind === 'stop') return (
    <div className="ay-demo ay-chart" aria-hidden="true">
      <svg viewBox="0 0 240 90" preserveAspectRatio="none"><path d="M0 60 L20 52 L40 58 L60 40 L80 46 L100 30 L120 38 L140 24 L160 34 L180 20 L200 28 L240 14" /><line x1="0" x2="240" y1="74" y2="74" /></svg>
      <span className="ay-stop-label"><Lock size={11} /> Stop · only you</span>
    </div>
  )
  if (kind === 'session') return (
    <div className="ay-demo"><div className="ay-row"><span>One-click trading</span><span className="ay-switch" data-on="true" /></div><div className="ay-row"><span>Trade</span><b className="ay-ok">allowed</b></div><div className="ay-row"><span>Withdraw</span><b className="ay-no">never</b></div></div>
  )
  return (
    <div className="ay-demo ay-chips">{MARKETS.slice(0, 8).map((m) => <span key={m.symbol}>{m.ticker}</span>)}<span className="ay-chip-index"><Lock size={11} aria-hidden="true" /> index 0x2d…</span></div>
  )
}

function Features() {
  return (
    <section id="private-stops" className="ay-section" aria-labelledby="features-title">
      <div className="ay-intro">
        <h2 id="features-title">Everything a trader runs on,<br />sealed.</h2>
      </div>
      <div className="ay-features">
        {features.map((f) => (
          <article key={f.demo} className="ay-feature">
            <Demo kind={f.demo} />
            <h3>{f.title}</h3>
            <p>{f.text}</p>
          </article>
        ))}
      </div>
    </section>
  )
}

function Markets({ quotes }: { quotes: Map<string, Quote> }) {
  return (
    <section id="markets" className="ay-section" aria-labelledby="markets-title">
      <div className="ay-intro">
        <h2 id="markets-title">Markets trading right now</h2>
        <p>Marks from Phoenix perps. Pick one and every order you send stays sealed.</p>
      </div>
      <div className="ay-markets">
        {MARKETS.map((m) => {
          const q = quotes.get(m.symbol)
          const ch = q?.change
          return (
            <a key={m.symbol} className="ay-market" href={`/?market=${encodeURIComponent(m.ticker)}#trade`} aria-label={`Trade ${m.label}`}>
              <span className="ay-market-name"><b>{m.ticker}</b><span>{m.name}</span></span>
              <span className="ay-market-mark">{q ? fmtPrice(q.mark, m) : '—'}</span>
              <span className="ay-market-change" data-tone={ch == null ? 'flat' : ch > 0 ? 'up' : ch < 0 ? 'down' : 'flat'}>
                {ch == null ? '—' : `${ch < 0 ? '−' : ch > 0 ? '+' : ''}${(Math.abs(ch) * 100).toFixed(2)}%`}
              </span>
            </a>
          )
        })}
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
    const id = window.location.hash.slice(1)
    if (id) document.getElementById(id)?.scrollIntoView({ behavior: 'instant' })
    else window.scrollTo({ top: 0, behavior: 'instant' })
  }, [])

  return (
    <div className="airy-landing">
      <a className="ay-skip" href="#landing-main">Skip to content</a>
      <Header />
      <main id="landing-main" tabIndex={-1}>
        <Hero />
        <Exposure />
        <Steps />
        <Features />
        <Markets quotes={quotes} />
        <section className="ay-final" aria-labelledby="final-title" style={{ backgroundImage: `url(${art}final-wide.webp)` }}>
          <div className="ay-final-copy">
            <h2 id="final-title">Open your first hidden position</h2>
            <p>Connect a devnet wallet for starter SOL, claim test dUSDC, and trade. Test funds only.</p>
            <a className="ay-pill ay-pill-solid" href="#hidden"><KeyRound size={15} aria-hidden="true" />Get test funds and trade <ArrowRight size={15} aria-hidden="true" /></a>
          </div>
        </section>
      </main>
      <footer className="ay-footer">
        <a className="ay-brand" href="/" aria-label="Shroud home"><Logo label={null} size={20} /></a>
        <nav aria-label="Footer navigation">
          <a href="#trade">Trade</a><a href="#leaderboard">Leaderboard</a><a href="#proofs">Proofs</a>
          <a href="https://github.com/argenestel/ghostline">GitHub <ArrowUpRight size={12} aria-hidden="true" /></a>
        </nav>
        {isDevnet && <details className="ay-analytics"><summary>{ANALYTICS_NOTICE}</summary><p>{ANALYTICS_DETAIL}</p></details>}
      </footer>
    </div>
  )
}
