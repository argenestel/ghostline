import { useEffect, useState } from 'react'
import { Link } from '@radix-ui/themes'
import { useShroud } from './hooks/useShroud'
import { LeaderboardView, ProofsView } from './pages/Board'
import { Header, MarketBar, Notices, views, type View } from './components/Header'
import { ChartPane } from './components/ChartPane'
import { MarketColumn } from './components/MarketColumn'
import { StatusBar } from './components/StatusBar'
import { Ticket } from './components/Ticket'
import { BottomTabs } from './components/BottomTabs'
import { useMarketStats } from './marketApi'

function getView(): View {
  return views.find((name) => `#${name.toLowerCase()}` === window.location.hash) ?? 'Trade'
}

export default function App() {
  const app = useShroud()
  const { data, error } = useMarketStats()
  const stats = error ? null : data
  const indexerOnline = error ? false : data ? true : null
  const [view, setView] = useState(getView)
  useEffect(() => {
    const onHash = () => {
      if (window.location.hash === '#main') return
      setView(getView())
      window.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  return (
    <div className="app">
      <Link className="skip-link" color="gray" href="#main">Skip to content</Link>
      <Header app={app} view={view} />
      {view === 'Trade' ? (
        <>
          <MarketBar app={app} stats={stats} indexerOnline={indexerOnline} />
          <Notices app={app} />
          <main id="main" tabIndex={-1} className="terminal">
            <ChartPane app={app} />
            <div className="desktop-book"><MarketColumn app={app} /></div>
            <Ticket app={app} />
            <BottomTabs app={app} />
          </main>
        </>
      ) : (
        <main id="main" tabIndex={-1} className="secondary-view">
          {view === 'Leaderboard' ? <LeaderboardView app={app} onOpenProofs={() => { window.location.hash = '#proofs' }} /> : <ProofsView app={app} />}
        </main>
      )}
      <StatusBar app={app} stats={stats} indexerOnline={indexerOnline} />
    </div>
  )
}
