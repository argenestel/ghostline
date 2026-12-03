import { useShroud } from './hooks/useShroud'
import { Header, Notices } from './components/Header'
import { ChartPane } from './components/ChartPane'
import { StopBook } from './components/StopBook'
import { Ticket } from './components/Ticket'
import { BottomTabs } from './components/BottomTabs'
import styles from './App.module.css'

export default function App() {
  const app = useShroud()

  return (
    <div className={styles.app}>
      <a className={styles.skipLink} href="#main">Skip to trading</a>
      <Header app={app} />
      <Notices app={app} />
      <main id="main" className={styles.terminal}>
        <div className={styles.chart}><ChartPane app={app} /></div>
        <div className={styles.book}><StopBook app={app} /></div>
        <div className={styles.ticket}><Ticket app={app} /></div>
        <div className={styles.bottom}><BottomTabs app={app} /></div>
      </main>
      <footer className={styles.footer}>
        <span>Mock venue · Solana devnet</span>
        <span>{app.rpcErr ? 'Reconnecting' : app.slot ? `Slot ${app.slot.toLocaleString()}` : 'Connecting'}</span>
      </footer>
    </div>
  )
}
