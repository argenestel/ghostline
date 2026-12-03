import { useShroud } from './hooks/useShroud'
import { Header, Notices } from './components/Header'
import { ChartPane } from './components/ChartPane'
import { StopBook } from './components/StopBook'
import { Ticket } from './components/Ticket'
import { BottomTabs } from './components/BottomTabs'
import { Leaderboard } from './pages/Leaderboard'
import { ProofDetail, Proofs } from './pages/Proofs'
import { useRoute } from './route'
import styles from './App.module.css'

export default function App() {
  const app = useShroud()
  const route = useRoute()

  return (
    <div className={styles.app}>
      <a className={styles.skipLink} href="#main" onClick={(event) => { event.preventDefault(); document.getElementById('main')?.focus() }}>Skip to content</a>
      <Header app={app} route={route} />
      <Notices app={app} />
      {route.page === 'trade' ? (
        <main id="main" tabIndex={-1} className={styles.terminal}>
          <div className={styles.chart}><ChartPane app={app} /></div>
          <div className={styles.book}><StopBook app={app} /></div>
          <div className={styles.ticket}><Ticket app={app} /></div>
          <div className={styles.bottom}><BottomTabs app={app} /></div>
        </main>
      ) : (
        <main id="main" tabIndex={-1} className={styles.pageMain}>
          {route.page === 'leaderboard' && <Leaderboard app={app} />}
          {route.page === 'proofs' && <Proofs app={app} trader={route.trader} />}
          {route.page === 'proof' && <ProofDetail key={route.index} app={app} index={route.index} />}
        </main>
      )}
      <footer className={styles.footer}>
        <span>Solana devnet · Phoenix-shaped venue · prices from Coinbase, Binance, Kraken</span>
        <span>{app.rpcErr ? 'Reconnecting' : app.slot ? `Slot ${app.slot.toLocaleString()}` : 'Connecting'}</span>
      </footer>
    </div>
  )
}
