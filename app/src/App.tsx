import { useEffect, useState, useSyncExternalStore } from 'react'
import { Link } from '@radix-ui/themes'
import { useShroud } from './hooks/useShroud'
import { LeaderboardView, ProofsView } from './pages/Board'
import { Header, MarketBar, Notices } from './components/Header'
import { ChartPane } from './components/ChartPane'
import { MarketColumn } from './components/MarketColumn'
import { StatusBar } from './components/StatusBar'
import { Ticket } from './components/Ticket'
import { BottomTabs } from './components/BottomTabs'
import { useMarketStats } from './marketApi'

const views = ['Trade', 'Leaderboard', 'Proofs'] as const

function getRoute() {
  const [path, query] = window.location.hash.split('?')
  const view = views.find((name) => `#${name.toLowerCase()}` === path) ?? 'Trade'
  return { view, query }
}

const marketColumnQuery = '(width < 1200px)'
function subscribeToMarketColumn(onChange: () => void) {
  const media = window.matchMedia(marketColumnQuery)
  media.addEventListener('change', onChange)
  return () => media.removeEventListener('change', onChange)
}
const isCompact = () => window.matchMedia(marketColumnQuery).matches

export default function App() {
  const app = useShroud()
  const compact = useSyncExternalStore(subscribeToMarketColumn, isCompact)
  const { data, error } = useMarketStats()
  const stats = error ? null : data
  const indexerOnline = error ? false : data ? true : null
  const [{ view, query }, setRoute] = useState(getRoute)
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
      <Link className="skip-link" color="gray" href="#main">Skip to content</Link>
      <Header app={app} view={view} views={views} />
      {view === 'Trade' ? (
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
          {view === 'Leaderboard' ? <LeaderboardView app={app} /> : <ProofsView app={app} query={query} />}
        </main>
      )}
      <StatusBar app={app} stats={stats} indexerOnline={indexerOnline} />
    </div>
  )
}
