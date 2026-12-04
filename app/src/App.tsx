import { useEffect, useState, useSyncExternalStore } from 'react'
import { Callout, Link } from '@radix-ui/themes'
import { useShroud } from './hooks/useShroud'
import { LeaderboardView, ProofsView } from './pages/Board'
import { Header, MarketBar, Notices } from './components/Header'
import { ChartPane } from './components/ChartPane'
import { MarketColumn } from './components/MarketColumn'
import { MarketInfo } from './components/MarketInfo'
import { StatusBar } from './components/StatusBar'
import { Ticket } from './components/Ticket'
import { BottomTabs } from './components/BottomTabs'
import { useMarketStats } from './marketApi'
import { proofRoute } from './proofRoute'
import { deploymentConfigured, isMainnet } from './config'
import { useMarket } from './markets'

const views = ['Trade', 'Leaderboard', 'Proofs'] as const

function getRoute() {
  const hash = window.location.hash
  const proof = proofRoute(hash)
  const view = proof ? 'Proofs' : hash === '#leaderboard' ? 'Leaderboard' : 'Trade'
  return { view, proof } as const
}

const marketColumnQuery = '(width < 1200px)'
function subscribeToMarketColumn(onChange: () => void) {
  const media = window.matchMedia(marketColumnQuery)
  media.addEventListener('change', onChange)
  return () => media.removeEventListener('change', onChange)
}
const isCompact = () => window.matchMedia(marketColumnQuery).matches

/** Remounts everything per market, so no state (venue accounts, stops, history, polls) crosses markets. */
export default function App() {
  const market = useMarket()
  return isMainnet ? <ReadOnlyTerminal key={market.symbol} /> : <Terminal key={market.symbol} />
}

function ReadOnlyTerminal() {
  const { data, error, markStatus } = useMarketStats()
  return (
    <div className="app">
      <SkipLink />
      <Header view="Trade" views={['Trade']} />
      <MarketBar stats={data} />
      <main id="main" tabIndex={-1} className="terminal mainnet-terminal">
        <ChartPane liveMark={data?.mark ?? 0} markStatus={markStatus} />
        <MarketInfo />
      </main>
      <footer className="status-bar" aria-label="Venue status">
        <span className="status-venue"><strong>Phoenix</strong><span>Solana mainnet</span></span>
        {error && <span role="status">Market stats offline</span>}
      </footer>
    </div>
  )
}

function SkipLink() {
  return <Link className="skip-link" color="gray" href="#main" onClick={(event) => { event.preventDefault(); document.getElementById('main')?.focus() }}>Skip to content</Link>
}

function Terminal() {
  const app = useShroud()
  const compact = useSyncExternalStore(subscribeToMarketColumn, isCompact)
  const { data, error } = useMarketStats()
  const stats = error ? null : data
  const indexerOnline = error ? false : data ? true : null
  const [{ view, proof }, setRoute] = useState(getRoute)
  useEffect(() => {
    const onHash = () => {
      if (window.location.hash === '#main') return
      setRoute(getRoute())
      window.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  return (
    <div className="app">
      <SkipLink />
      <Header app={app} view={view} views={views} />
      {!deploymentConfigured ? (
        <main id="main" tabIndex={-1} className="secondary-view">
          <Callout.Root color="amber"><Callout.Text>This deployment is not configured. Trading and market data are unavailable.</Callout.Text></Callout.Root>
        </main>
      ) : view === 'Trade' ? (
        <>
          <MarketBar app={app} stats={stats} indexerOnline={indexerOnline} />
          <Notices app={app} />
          <main id="main" tabIndex={-1} className="terminal">
            <ChartPane app={app} />
            {!compact && <div className="desktop-book"><MarketColumn app={app} /></div>}
            <Ticket app={app} />
            <BottomTabs app={app} compact={compact} />
          </main>
        </>
      ) : (
        <main id="main" tabIndex={-1} className="secondary-view">
          {view === 'Leaderboard' ? <LeaderboardView app={app} /> : <ProofsView app={app} route={proof} />}
        </main>
      )}
      <StatusBar app={app} stats={stats} indexerOnline={indexerOnline} />
    </div>
  )
}
