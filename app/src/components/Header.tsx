import { useId } from 'react'
import { useWalletModal } from '@solana/wallet-adapter-react-ui'
import { Badge, Button, Callout, DropdownMenu, Flex, Link, Skeleton, TabNav, Text, Tooltip } from '@radix-ui/themes'
import { CircleAlert, Copy, Droplets, ExternalLink, LogOut, Wallet } from 'lucide-react'
import { explorerAddr, MARKET_SYMBOL, sol, usd } from '../config'
import { compactUsd, short } from '../format'
import type { Shroud } from '../hooks/useShroud'

export const views = ['Trade', 'Leaderboard', 'Proofs'] as const
export type View = typeof views[number]

export function Header({ app, view }: { app: Shroud; view: View }) {
  const { setVisible } = useWalletModal()
  return (
    <header className="topbar">
      <Link className="wordmark" color="gray" href="#trade" aria-label="Shroud trade">
        <svg width="26" height="26" viewBox="0 0 26 26" fill="none" aria-hidden="true">
          <path d="M3 11 13 3l10 8-10 8-5-4 5-4 3 2.4M3 16l10 8 10-8" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        Shroud
      </Link>
      <TabNav.Root className="top-nav" color="gray" aria-label="Main navigation" size="2">
        {views.map((name) => <TabNav.Link key={name} href={`#${name.toLowerCase()}`} active={view === name}>{name}</TabNav.Link>)}
      </TabNav.Root>
      <Flex align="center" gap="3" className="wallet-actions">
        <Badge variant="outline" color="gray" radius="full">Devnet</Badge>
        {app.mode === 'wallet' ? (
          <DropdownMenu.Root>
            <DropdownMenu.Trigger>
              <Button color="gray" variant="surface" aria-label="Wallet actions">
                {app.wallet?.adapter.icon && <img className="wallet-icon" src={app.wallet.adapter.icon} alt="" />}
                {short(app.owner)}
                <DropdownMenu.TriggerIcon />
              </Button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Content align="end" color="gray" variant="soft">
              <DropdownMenu.Label>{app.owner.toBase58()}</DropdownMenu.Label>
              {app.balance !== null && <DropdownMenu.Label>{app.balance.toFixed(3)} SOL</DropdownMenu.Label>}
              <DropdownMenu.Separator />
              <DropdownMenu.Item onSelect={() => void app.copyAddress()}><Copy size={15} /> Copy address</DropdownMenu.Item>
              <DropdownMenu.Item asChild><Link color="gray" href={explorerAddr(app.owner.toBase58())} target="_blank" rel="noreferrer"><ExternalLink size={15} /> View on Explorer</Link></DropdownMenu.Item>
              <DropdownMenu.Item disabled={!!app.busy} onSelect={() => void app.airdropOwner()}><Droplets size={15} /> Get devnet SOL</DropdownMenu.Item>
              <DropdownMenu.Item onSelect={() => void app.disconnect().catch(() => {})}><LogOut size={15} /> Disconnect</DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Root>
        ) : (
          <Button color="gray" variant="surface" disabled={app.connecting} onClick={() => setVisible(true)}>
            <Wallet size={16} /> {app.connecting ? 'Connecting' : 'Connect wallet'}
          </Button>
        )}
      </Flex>
    </header>
  )
}

function Stat({ label, value, tone }: { label: string; value: string | number; tone?: 'private' | 'short' }) {
  return <div><dt>{label}</dt><dd className={tone}>{value}</dd></div>
}

export function MarketBar({ app }: { app: Shroud }) {
  const first = app.history[0]?.price
  const change = first && app.mark ? (app.mark / first - 1) * 100 : null
  return (
    <section className="market-bar" aria-label="Market overview">
      <Flex className="instrument" align="center" gap="3">
        <span className="market-icon" aria-hidden="true"><svg width="23" height="20" viewBox="0 0 23 20" fill="currentColor"><path d="M4 1.5h18l-4 4H0zm-4 6.5h18l4 4H4zm4 6.5h18l-4 4H0z" /></svg></span>
        <div><h1>{MARKET_SYMBOL}</h1><Text className="label">Solana perpetual</Text></div>
      </Flex>
      <div className="market-mark">
        <Text className="label">Mark price</Text>
        <Flex align="baseline" gap="2">
          <Text className="market-price" weight="bold"><Skeleton loading={app.market === undefined && !app.rpcErr} minWidth="76px">{app.mark ? usd(app.mark) : '—'}</Skeleton></Text>
          {change !== null && (
            <Tooltip content="Change since the first mark in chart history.">
              <Text className={`label ${change > 0 ? 'long' : change < 0 ? 'short' : ''}`} tabIndex={0}>{change < 0 ? '−' : '+'}{Math.abs(change).toFixed(2)}%</Text>
            </Tooltip>
          )}
        </Flex>
      </div>
      <dl className="market-stats" aria-label="Market statistics">
        <Stat label="Spread" value={app.market ? `${(app.market.halfSpreadBps * 2 / 100).toFixed(2)}%` : '—'} />
        <Stat label="Open interest" value={app.scanned.traders ? `${sol(app.oi)} SOL` : '—'} />
        <Stat label="Devnet volume" value={app.scanned.traders ? compactUsd(app.allTraders.reduce((sum, trader) => sum + trader.volume, 0) / 1e6) : '—'} />
        <Stat label="Private stops" value={app.scanned.privateStops ? app.livePrivateStops : '—'} tone={app.livePrivateStops ? 'private' : undefined} />
        <Stat label="Public stops" value={app.scanned.natives ? app.liveNatives : '—'} tone={app.liveNatives ? 'short' : undefined} />
      </dl>
    </section>
  )
}

export function Notices({ app }: { app: Shroud }) {
  if (!app.rpcErr && app.market !== null && app.configured !== false) return null
  return (
    <Flex direction="column" className="notices" aria-live="polite">
      {app.rpcErr && <Callout.Root size="1" color="gray"><Callout.Icon><CircleAlert size={15} /></Callout.Icon><Tooltip content={app.rpcErr}><Text tabIndex={0}>Devnet RPC unavailable. Retrying…</Text></Tooltip></Callout.Root>}
      {app.market === null && <Callout.Root size="1" color="gray"><Callout.Icon><CircleAlert size={15} /></Callout.Icon><Text>Devnet market unavailable</Text></Callout.Root>}
      {app.configured === false && <Callout.Root size="1" color="gray"><Callout.Icon><CircleAlert size={15} /></Callout.Icon><Text>Private stops unavailable. Switch off to trade.</Text></Callout.Root>}
    </Flex>
  )
}

export function Funding({ app }: { app: Shroud }) {
  const id = useId()
  if (app.balance === null || app.balance >= 0.02) return null
  return (
    <Flex direction="column" gap="2" className="funding" role="group" aria-labelledby={id}>
      <Flex justify="between" align="center" gap="2">
        <Text id={id} weight="medium">Fund devnet wallet</Text>
        <Tooltip content={`${app.mode === 'wallet' ? 'Connected' : 'Browser'} wallet balance. SOL covers transaction fees.`}>
          <Text className="label" tabIndex={0}>{app.balance.toFixed(4)} SOL</Text>
        </Tooltip>
      </Flex>
      <Flex align="center" gap="2" wrap="wrap">
        <Button size="1" color="gray" variant="surface" asChild><a href="https://faucet.solana.com" target="_blank" rel="noreferrer">Get devnet SOL <ExternalLink size={12} /></a></Button>
        <Tooltip content="Copy wallet address"><Button size="1" color="gray" variant="outline" type="button" aria-label="Copy address" onClick={() => void app.copyAddress()}><Copy size={14} /></Button></Tooltip>
      </Flex>
    </Flex>
  )
}

export function ChartSimulation({ app }: { app: Shroud }) {
  // Devnet prices come from the relayer (median of Coinbase, Binance and Kraken); there is no simulator.
  return (
    <span
      title="Median SOL/USD from Coinbase, Binance and Kraken, posted on-chain by the devnet price relayer."
      style={{ fontSize: 14, whiteSpace: 'nowrap', color: app.markStale ? '#f0b90b' : 'inherit', opacity: app.markStale ? 1 : 0.75 }}
    >
      {app.markStale ? 'Price feed behind' : '● Live SOL/USD'}
    </span>
  )
}

