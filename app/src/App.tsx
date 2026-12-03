import { useGhostline } from './hooks/useGhostline'
import { Header, Notices } from './components/Header'
import { ChartPane } from './components/ChartPane'
import { StopBook } from './components/StopBook'
import { Ticket } from './components/Ticket'
import { BottomTabs } from './components/BottomTabs'
import { Toaster } from '@/components/ui/sonner'

export default function App() {
  const app = useGhostline()
  return <div className="app">
    <a className="skip-link" href="#main">Skip to trading</a>
    <Header app={app} />
    <Notices app={app} />
    <main id="main" className="terminal">
      <ChartPane app={app} />
      <StopBook app={app} />
      <Ticket app={app} />
      <BottomTabs app={app} />
    </main>
    <footer className="terminal-footer"><span>Mock venue. Real devnet transactions.</span><span>{app.rpcErr ? 'Reconnecting to devnet' : app.slot ? `Solana devnet, slot ${app.slot.toLocaleString()}` : 'Connecting to Solana devnet'}</span></footer>
    <Toaster theme="dark" position="bottom-right" richColors closeButton mobileOffset={{ bottom: 'calc(106px + env(safe-area-inset-bottom))' }} />
  </div>
}
