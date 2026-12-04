import { useEffect, useRef, useState } from 'react'
import { Activity, Pause, Play } from 'lucide-react'
import { fmtPrice, MARKETS, type Kind, type Market } from '../markets'

const categories: Record<Kind, string> = { crypto: 'Crypto', stock: 'Stock', etf: 'ETF', commodity: 'Commodity', fx: 'FX' }

export type Quote = { mark: number; change: number | null }

function QuoteData({ market, quote }: { market: Market; quote: Quote }) {
  const price = fmtPrice(quote.mark, market)
  const change = quote.change
  return (
    <span className="sl-quote">
      <span className="sl-quote-price" key={price}>{price}</span>
      {change !== null && (
        <span className="sl-quote-change" data-tone={change > 0 ? 'up' : change < 0 ? 'down' : 'flat'}>
          {change < 0 ? '−' : change > 0 ? '+' : ''}{(Math.abs(change) * 100).toFixed(2)}% <span>24h</span>
        </span>
      )}
    </span>
  )
}

export function MarketStrip({ quotes }: { quotes: Map<string, Quote> }) {
  const markets = MARKETS.filter(({ symbol }) => quotes.has(symbol))
  const active = markets.length > 0
  const ticker = useRef<HTMLElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const [paused, setPaused] = useState(false)
  const [inView, setInView] = useState(false)
  const [overflows, setOverflows] = useState(false)
  useEffect(() => {
    if (!ticker.current || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting))
    observer.observe(ticker.current)
    return () => observer.disconnect()
  }, [active])
  useEffect(() => {
    const container = viewport.current
    const items = list.current
    if (!container || !items) return
    const measure = () => setOverflows(items.offsetWidth > container.clientWidth)
    const observer = new ResizeObserver(measure)
    measure()
    observer.observe(container)
    observer.observe(items)
    return () => observer.disconnect()
  }, [active])
  if (!active) return null

  const items = markets.map((market) => {
    const quote = quotes.get(market.symbol)
    return quote && <li key={market.symbol}><b>{market.ticker}</b><QuoteData market={market} quote={quote} /></li>
  })
  return (
    <section className="sl-ticker" ref={ticker} data-paused={paused || !overflows} data-in-view={inView} aria-label="Market marks">
      <span className="sl-ticker-tag sl-eyebrow" aria-hidden="true"><Activity size={15} /> <span>Market marks</span></span>
      <div className="sl-ticker-viewport" ref={viewport} tabIndex={overflows ? 0 : undefined} aria-label="Scrollable market marks" role="group">
        <div className="sl-ticker-track">
          <ul ref={list}>{items}</ul>
          {overflows && <ul aria-hidden="true">{items}</ul>}
        </div>
      </div>
      {overflows && (
        <button type="button" className="sl-ticker-control" onClick={() => setPaused(!paused)} aria-label={paused ? 'Play market ticker' : 'Pause market ticker'}>
          {paused ? <Play size={15} aria-hidden="true" /> : <Pause size={15} aria-hidden="true" />}
        </button>
      )}
    </section>
  )
}

export function MarketCards({ quotes }: { quotes: Map<string, Quote> }) {
  return (
    <ul className="sl-market-grid" aria-label="Devnet perpetuals markets">
      {MARKETS.map((market, index) => {
        const quote = quotes.get(market.symbol)
        return (
          <li key={market.symbol} className="sl-market-card" data-reveal data-delay={index % 4}>
            <a className="sl-market-link" href={`/?market=${market.ticker}#trade`} aria-label={`Trade ${market.label}`}>
              <span className="sl-eyebrow">{categories[market.kind]}</span>
              <h3>{market.ticker}<span>-PERP</span></h3>
              <p>{market.name}</p>
              {quote && <QuoteData market={market} quote={quote} />}
            </a>
          </li>
        )
      })}
    </ul>
  )
}
