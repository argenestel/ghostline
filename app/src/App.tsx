import { lazy, Suspense, useEffect, useState, useSyncExternalStore } from 'react'
import { Callout, Link, Spinner } from '@radix-ui/themes'
import { useShroud } from './hooks/useShroud'
import { ProofsView } from './pages/Board'
import { LeaderboardView } from './pages/Season'
import { TraderProfile } from './pages/Profile'
import { traderRoute } from './growth'
import { useAlerts } from './hooks/useAlerts'
import { ShareHost } from './components/ShareDialog'
import { FunnelView } from './pages/Funnel'
import { Header, MarketBar, Notices } from './components/Header'
import { ChartPane } from './components/ChartPane'
import { MarketColumn } from './components/MarketColumn'
import { StatusBar } from './components/StatusBar'
import { Ticket } from './components/Ticket'
import { BottomTabs } from './components/BottomTabs'
import { DegradedBanner } from './components/DegradedBanner'
import { useHealth, useMarketStats, type Degraded } from './marketApi'
import { proofRoute } from './proofRoute'
import { deploymentConfigured } from './config'
import { market, useMarket } from './markets'
import { useMobileLayout } from './hooks/useMobileLayout'
import { MobileHeader, MobileTabBar, MoreBack, MoreMenu, TicketSheet, TradeBar } from './components/Mobile'
import { mobileRoute } from './mobileRoute'
import { Positions } from './components/Positions'
import { PrivateStopDetails } from './components/PrivateStopDetails'
import { PublicRecords } from './components/PublicRecords'
import { StopBook } from './components/StopBook'
import { Trades } from './components/Trades'
import { TradeHistory } from './components/TradeHistory'

const DarkView = lazy(() => import('./components/dark/DarkView'))
const dark = <Suspense fallback={<Spinner />}><DarkView /></Suspense>

const views = ['Trade', 'Dark', 'Leaderboard', 'Proofs'] as const

function getRoute() {
  const hash = window.location.hash
  const proof = proofRoute(hash)
  const trader = traderRoute(hash)
  const view = hash === '#funnel' ? 'Funnel' : hash === '#dark' ? 'Dark' : proof ? 'Proofs' : hash === '#leaderboard' ? 'Leaderboard' : trader ? 'Trader' : 'Trade'
  return { view, proof, hash, trader } as const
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
  return <Terminal key={market.symbol} />
}

function Terminal() {
  const app = useShroud()
  useAlerts(app)
  const compact = useSyncExternalStore(subscribeToMarketColumn, isCompact)
  const { data, error } = useMarketStats()
  const { data: health } = useHealth(deploymentConfigured)
  const degraded = health?.degraded ?? []
  const symbol = market().symbol
  const affected = (component: Degraded['component']) => degraded.some((item) => item.component === component && (!item.market || item.market === symbol))
  const feedDegraded = affected('feed')
  const stats = error ? null : data
  // Stats come from the API whenever it answers; a slow backfill only marks the indexer status as catching up.
  const indexerOnline = error ? false : data ? true : null
  const indexerHealthy = affected('indexer') ? false : indexerOnline
  const [{ view, proof, hash, trader }, setRoute] = useState(getRoute)
  const mobile = useMobileLayout()
  const [sheet, setSheet] = useState(false)
  // Phone styles also reach dialogs and popovers, which render outside the app root.
  useEffect(() => {
    document.body.classList.toggle('m-layout', mobile)
    return () => document.body.classList.remove('m-layout')
  }, [mobile])
  useEffect(() => {
    const onHash = () => {
      if (window.location.hash === '#main') return
      setRoute(getRoute())
      setSheet(false)
      window.scrollTo(0, 0)
      document.querySelector('.m-view')?.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  if (mobile && deploymentConfigured && view !== 'Funnel') {
    const { tab, panel } = mobileRoute(hash, view)
    const wallet = app.owner?.toBase58()
    const panels = {
      history: <TradeHistory key={wallet} wallet={wallet} />, trades: <Trades />, book: <StopBook app={app} />,
      stop: <PrivateStopDetails app={app} />, public: <PublicRecords app={app} />,
    }
    const trading = view === 'Trade' && (tab === 'chart' || tab === 'positions')
    return (
      <div className="m-app" data-tab={tab}>
        <Link className="skip-link" color="gray" href="#main" onClick={(event) => { event.preventDefault(); document.getElementById('main')?.focus() }}>Skip to content</Link>
        <MobileHeader app={app} stats={stats} indexerOnline={indexerOnline} pageHeading={view === 'Trade'} />
        {view === 'Trade' && <DegradedBanner app={app} problems={degraded} indexerOffline={error} />}
        <Notices app={app} />
        <main id="main" tabIndex={-1} className="m-view" data-tab={tab}>
          {view === 'Dark' ? <><MoreBack title="Dark" /><div className="m-page">{dark}</div></>
            : view === 'Leaderboard' ? <><MoreBack title="Leaderboard" /><div className="m-page"><LeaderboardView app={app} /></div></>
            : view === 'Trader' && trader ? <><MoreBack title="Trader" /><div className="m-page"><TraderProfile key={trader} app={app} wallet={trader} /></div></>
            : view === 'Proofs' ? <>{proof?.kind === 'list' && <MoreBack title="Proofs" />}<div className="m-page"><ProofsView app={app} route={proof} /></div></>
            : tab === 'chart' ? <><ChartPane app={app} feedDegraded={feedDegraded} /><MarketBar app={app} stats={stats} indexerOnline={indexerOnline} heading={false} /></>
            : tab === 'trade' ? <Ticket app={app} />
            : tab === 'positions' ? <div className="m-positions"><Positions app={app} />{(app.live || app.stop) && <PrivateStopDetails app={app} />}</div>
            : panel ? <><MoreBack title="" panel={panel} /><div className={`m-panel m-panel-${panel}`}>{panels[panel]}</div></>
            : <MoreMenu />}
        </main>
        {trading && <TradeBar app={app} onTrade={(side) => {
          app.setSide(side)
          // Account setup has its own full-screen flow: show it in the Trade view rather than inside a sheet.
          if (app.onboarding.needed || app.onboarding.openMarket) window.location.hash = '#trade/ticket'
          else setSheet(true)
        }} />}
        <MobileTabBar tab={tab} positions={app.positions.length} />
        {trading && <TicketSheet app={app} open={sheet} onOpenChange={setSheet} />}
        <ShareHost />
      </div>
    )
  }

  return (
    <div className="app">
      <Link className="skip-link" color="gray" href="#main" onClick={(event) => { event.preventDefault(); document.getElementById('main')?.focus() }}>Skip to content</Link>
      <Header app={app} view={view} views={views} />
      {deploymentConfigured && view === 'Trade' && <DegradedBanner app={app} problems={degraded} indexerOffline={error} />}
      {view === 'Funnel' ? <main id="main" tabIndex={-1} className="secondary-view"><FunnelView /></main> : !deploymentConfigured ? (
        <main id="main" tabIndex={-1} className="secondary-view">
          <Callout.Root color="amber"><Callout.Text>This deployment is not configured. Trading and market data are unavailable.</Callout.Text></Callout.Root>
        </main>
      ) : view === 'Trade' ? (
        <>
          <MarketBar app={app} stats={stats} indexerOnline={indexerOnline} />
          <Notices app={app} />
          <main id="main" tabIndex={-1} className="terminal" data-active-position={!!app.positions.length || app.live || undefined}>
            <ChartPane app={app} feedDegraded={feedDegraded} />
            {!compact && <div className="desktop-book"><MarketColumn app={app} /></div>}
            <Ticket app={app} />
            <BottomTabs app={app} compact={compact} />
          </main>
        </>
      ) : (
        <main id="main" tabIndex={-1} className="secondary-view">
          {view === 'Dark' ? dark : view === 'Leaderboard' ? <LeaderboardView app={app} /> : view === 'Trader' && trader ? <TraderProfile key={trader} app={app} wallet={trader} /> : <ProofsView app={app} route={proof} />}
        </main>
      )}
      <ShareHost />
      <StatusBar app={app} stats={stats} indexerOnline={indexerHealthy} feedDegraded={feedDegraded} keeperDegraded={affected('keeper')} />
    </div>
  )
}
