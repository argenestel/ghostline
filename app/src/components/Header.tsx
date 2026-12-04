import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useWalletModal } from '@solana/wallet-adapter-react-ui'
import { Badge, Button, Callout, DropdownMenu, Flex, Link, Skeleton, TabNav, Text, Tooltip } from '@radix-ui/themes'
import { CircleAlert, Copy, Droplets, ExternalLink, LogOut, Wallet } from 'lucide-react'
import { explorerAddr, MARKET_SYMBOL, sol, usd } from '../config'
import { compactUsd, short } from '../format'
import type { Shroud } from '../hooks/useShroud'
import type { MarketStats } from '../marketApi'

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

function Stat({ label, value, tone, hint, offline }: { label: string; value: ReactNode; tone?: 'private' | 'short' | 'long'; hint?: string; offline?: boolean }) {
  const dt = hint ? <Tooltip content={hint}><span tabIndex={0}>{label}</span></Tooltip> : label
  const dd = offline ? <Tooltip content="Indexer offline"><span tabIndex={0}>—</span></Tooltip> : value
  return <div><dt>{dt}</dt><dd className={tone}>{dd}</dd></div>
}

/** Returns 'up' or 'down' for a moment after the value changes, so a tick can flash like a live order book. */
function useTick(value: number) {
  const [tick, setTick] = useState<{ dir: 'up' | 'down'; key: number } | null>(null)
  const prev = useRef(value)
  useEffect(() => {
    const before = prev.current
    prev.current = value
    if (!before || !value || before === value) return
    setTick({ dir: value > before ? 'up' : 'down', key: Date.now() })
    const timer = setTimeout(() => setTick(null), 900)
    return () => clearTimeout(timer)
  }, [value])
  return tick
}

export function MarketBar({ app, stats, indexerOnline }: { app: Shroud; stats: MarketStats | null; indexerOnline: boolean | null }) {
  const tick = useTick(app.mark)
  const first = app.history[0]?.price
  const change = stats?.change24h != null ? stats.change24h * 100 : first && app.mark ? (app.mark / first - 1) * 100 : null
  const oi = stats?.openInterest
  const oiTotal = oi ? oi.long + oi.short : 0
  const offline = indexerOnline === false
  return (
    <section className="market-bar" aria-label="Market overview">
      <Flex className="instrument" align="center" gap="3">
        <span className="market-icon" aria-hidden="true"><svg width="23" height="20" viewBox="0 0 23 20" fill="currentColor"><path d="M4 1.5h18l-4 4H0zm-4 6.5h18l4 4H4zm4 6.5h18l-4 4H0z" /></svg></span>
        <div><h1>{MARKET_SYMBOL}</h1><Text className="label">Perpetual · 10x</Text></div>
      </Flex>
      <div className="market-mark">
        <Text className="label">Mark price</Text>
        <Flex align="baseline" gap="2">
          <Text className="market-price" weight="bold" data-tick={tick?.dir} key={tick?.key}>
            <Skeleton loading={app.market === undefined && !app.rpcErr} minWidth="76px">{app.mark ? usd(app.mark) : '—'}</Skeleton>
          </Text>
          {change !== null && (
            <Tooltip content={stats?.change24h != null ? 'Change over the last 24 hours of on-chain marks.' : 'Change since the first mark in chart history.'}>
              <Text className={`label ${change > 0 ? 'long' : change < 0 ? 'short' : ''}`} tabIndex={0}>{change < 0 ? '−' : '+'}{Math.abs(change).toFixed(2)}%</Text>
            </Tooltip>
          )}
        </Flex>
      </div>
      <dl className="market-stats" aria-label="Market statistics">
        <Stat label="24h high" value={stats?.high24h ? usd(stats.high24h) : '—'} offline={offline} />
        <Stat label="24h low" value={stats?.low24h ? usd(stats.low24h) : '—'} offline={offline} />
        <Stat label="24h volume" hint="Notional of every devnet fill in the last 24 hours, including labelled bots." value={stats ? compactUsd(stats.volume24h) : '—'} offline={offline} />
        <Stat label="24h trades" value={stats ? stats.trades24h.toLocaleString() : '—'} offline={offline} />
        <Stat
          label="Open interest"
          hint="Long and short SOL held across all devnet accounts. The venue is the counterparty."
          value={oi ? (
            <span className="oi">
              <span>{sol(Math.round(oiTotal * 1000))} SOL</span>
              <span className="oi-bar" aria-label={`${Math.round(oi.long / (oiTotal || 1) * 100)}% long`}>
                <span style={{ width: `${(oi.long / (oiTotal || 1)) * 100}%` }} />
              </span>
            </span>
          ) : app.scanned.traders ? `${sol(app.oi)} SOL` : '—'}
        />
        <Stat label="Private stops" value={app.scanned.privateStops ? app.livePrivateStops : '—'} tone={app.livePrivateStops ? 'private' : undefined} />
      </dl>
    </section>
  )
}

export function Notices({ app }: { app: Shroud }) {
  if (!app.markStale && !app.rpcErr && app.market !== null && app.configured !== false) return null
  const ageMinutes = app.marketObservedAt === null ? 0 : Math.max(0, Math.floor((app.now - app.marketObservedAt) / 60_000))
  return (
    <Flex direction="column" className="notices" aria-live="polite">
      {app.markStale && (
        <Callout.Root size="1" color="amber">
          <Callout.Icon><CircleAlert size={15} /></Callout.Icon>
          <Callout.Text>Price feed paused. Last mark {usd(app.mark)}, {ageMinutes} min ago. Orders and private-stop checks resume when the next price lands.</Callout.Text>
        </Callout.Root>
      )}
      {app.rpcErr && <Callout.Root size="1" color="gray"><Callout.Icon><CircleAlert size={15} /></Callout.Icon><Tooltip content={app.rpcErr}><Text tabIndex={0}>Devnet RPC unavailable. Retrying…</Text></Tooltip></Callout.Root>}
      {app.market === null && <Callout.Root size="1" color="gray"><Callout.Icon><CircleAlert size={15} /></Callout.Icon><Text>Devnet market unavailable</Text></Callout.Root>}
      {app.configured === false && <Callout.Root size="1" color="gray"><Callout.Icon><CircleAlert size={15} /></Callout.Icon><Text>Private stops unavailable. Switch off to trade.</Text></Callout.Root>}
    </Flex>
  )
}

export function Funding({ app }: { app: Shroud }) {
  if (app.needsWallet || app.balance === null || app.balance >= 0.02) return null
  return (
    <Flex justify="between" align="center" gap="2" className="funding" role="group" aria-label="Fund devnet wallet">
      <Tooltip content={`${app.mode === 'wallet' ? 'Connected' : 'Browser'} wallet balance. SOL covers transaction fees.`}>
        <Text className="label" tabIndex={0}>{app.balance.toFixed(4)} SOL</Text>
      </Tooltip>
      <Flex align="center" gap="2">
        <Button size="1" color="gray" variant="surface" asChild><a href="https://faucet.solana.com" target="_blank" rel="noreferrer">Get devnet SOL <ExternalLink size={12} /></a></Button>
        <Tooltip content="Copy wallet address"><Button size="1" color="gray" variant="outline" type="button" aria-label="Copy address" onClick={() => void app.copyAddress()}><Copy size={14} /></Button></Tooltip>
      </Flex>
    </Flex>
  )
}

export function ChartSimulation({ app }: { app: Shroud }) {
  if (app.markStale) return <Badge color="gray" variant="outline">Stale</Badge>
  return (
    <span
      title="Median SOL/USD from Coinbase, Binance and Kraken, posted on-chain by the devnet price relayer."
      style={{ fontSize: 14, whiteSpace: 'nowrap', opacity: 0.75 }}
    >
      ● Live SOL/USD
    </span>
  )
}

