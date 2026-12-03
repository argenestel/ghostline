import { useWalletModal } from '@solana/wallet-adapter-react-ui'
import { ChevronDown } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { explorerAddr, MARKET_SYMBOL, sol, usd } from '../config'
import { short } from '../format'
import type { Ghostline } from '../hooks/useGhostline'

export function Header({ app }: { app: Ghostline }) {
  const { setVisible } = useWalletModal()
  const first = app.history[0]?.price
  const change = first && app.mark ? (app.mark / first - 1) * 100 : null

  return (
    <header className="market-header">
      <a className="wordmark hover:text-ghost" href="#main" aria-label="Ghostline trading terminal">Ghostline</a>
      <div className="market-identity">
        <h1 className="market-symbol">{MARKET_SYMBOL}</h1>
        <div className="market-price">
          <strong>{app.mark ? usd(app.mark) : '—'}</strong>
          {change !== null && (
            <span className={change > 0 ? 'long' : change < 0 ? 'short' : 'sub'} title="Change since the first mark in history">
              {change < 0 ? '−' : '+'}{Math.abs(change).toFixed(2)}%
            </span>
          )}
        </div>
      </div>
      <dl className="market-stats">
        <div><dt>Spread</dt><dd>{app.market ? `${(app.market.halfSpreadBps * 2 / 100).toFixed(2)}%` : '—'}</dd></div>
        <div><dt>Open interest</dt><dd>{app.scanned.traders ? `${sol(app.oi)} SOL` : '—'}</dd></div>
        <div><dt>Max leverage</dt><dd>10x</dd></div>
        <div><dt>Ghost Stops live</dt><dd className={app.liveGhosts ? 'ghost' : ''}>{app.scanned.ghosts ? app.liveGhosts : '—'}</dd></div>
        <div><dt>Public stops</dt><dd className={app.liveNatives ? 'short' : ''}>{app.scanned.natives ? app.liveNatives : '—'}</dd></div>
      </dl>
      <div className="header-actions">
        <Badge variant="outline" className="text-muted-foreground">Devnet</Badge>
        {app.mode === 'wallet' ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" aria-label="Wallet actions">
                {app.wallet?.adapter.icon && <img className="size-4 rounded-xs" src={app.wallet.adapter.icon} alt="" />}
                {short(app.owner)}
                {app.balance !== null && <span className="hidden text-muted-foreground min-[1200px]:inline">{app.balance.toFixed(3)} SOL</span>}
                <ChevronDown aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              <DropdownMenuLabel className="wrap-anywhere text-xs text-muted-foreground">{app.owner.toBase58()}</DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => void app.copyAddress()}>Copy address</DropdownMenuItem>
              <DropdownMenuItem asChild>
                <a href={explorerAddr(app.owner.toBase58())} target="_blank" rel="noreferrer">View on Explorer</a>
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!!app.busy} onSelect={() => void app.airdropOwner()}>Get 1 devnet SOL</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void app.disconnect().catch(() => {})}>Disconnect</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <Button variant="outline" size="sm" onClick={() => setVisible(true)} disabled={app.connecting}>
            {app.connecting ? 'Connecting…' : 'Connect wallet'}
          </Button>
        )}
      </div>
    </header>
  )
}

export function Notices({ app }: { app: Ghostline }) {
  const lowBalance = app.balance !== null && app.balance < 0.02 ? app.balance : null
  if (!app.rpcErr && app.market !== null && app.configured !== false && lowBalance === null) return null

  return (
    <div className="notices" aria-live="polite">
      {app.rpcErr && <p>Devnet connection is slow. {app.rpcErr} We’ll keep retrying.</p>}
      {app.market === null && <p>The SOL-PERP market is unavailable on this devnet cluster.</p>}
      {app.configured === false && <p>Ghostline is unavailable on this cluster. Turn Ghost Stop off to place a market order.</p>}
      {lowBalance !== null && (
        <div className="funding-notice">
          <p>{app.mode === 'wallet' ? 'Your wallet' : 'Your browser wallet'} needs devnet SOL for fees. <span className="sub">Balance {lowBalance.toFixed(4)} SOL.</span></p>
          <div>
            <Button variant="link" size="sm" className="px-0" disabled={!!app.busy} onClick={() => void app.airdropOwner()}>Get 1 devnet SOL</Button>
            <Button variant="link" size="sm" className="px-0" asChild><a href="https://faucet.solana.com" target="_blank" rel="noreferrer">Open faucet</a></Button>
            <Button variant="link" size="sm" className="px-0" onClick={() => void app.copyAddress()}>Copy address</Button>
          </div>
        </div>
      )}
    </div>
  )
}
