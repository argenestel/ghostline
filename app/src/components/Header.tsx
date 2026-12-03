import { useWalletModal } from '@solana/wallet-adapter-react-ui'
import { Alert, Anchor, Badge, Button, Group, Menu, Text } from '@mantine/core'
import { ChevronDown, Copy, ExternalLink, Droplets, LogOut } from 'lucide-react'
import { explorerAddr, MARKET_SYMBOL, sol, usd } from '../config'
import { short } from '../format'
import type { Shroud } from '../hooks/useShroud'
import { href, type Route } from '../route'
import styles from './Header.module.css'

function Stat({ label, value, tone }: { label: string; value: string | number; tone?: 'private' | 'short' }) {
  return (
    <div className={styles.stat}>
      <dt>{label}</dt>
      <dd data-tone={tone}>{value}</dd>
    </div>
  )
}

export function Header({ app, route }: { app: Shroud; route: Route }) {
  const { setVisible } = useWalletModal()
  const first = app.history[0]?.price
  const change = first && app.mark ? (app.mark / first - 1) * 100 : null

  return (
    <header className={styles.header}>
      <a className={styles.wordmark} href={href({ page: 'trade' })} aria-label="Shroud home">Shroud</a>
      <nav className={styles.nav} aria-label="Pages">
        <a href={href({ page: 'trade' })} aria-current={route.page === 'trade' ? 'page' : undefined}>Trade</a>
        <a href={href({ page: 'leaderboard' })} aria-current={route.page === 'leaderboard' ? 'page' : undefined}>Leaderboard</a>
        <a href={href({ page: 'proofs' })} aria-current={route.page === 'proofs' || route.page === 'proof' ? 'page' : undefined}>Proofs</a>
      </nav>
      <div className={styles.market}>
        <h1 className={styles.symbol}>{MARKET_SYMBOL}</h1>
        <span className={styles.price}>{app.mark ? usd(app.mark) : '—'}</span>
        {change !== null && (
          <span className={styles.change} data-dir={change > 0 ? 'up' : change < 0 ? 'down' : 'flat'} title="Change since the first mark in history">
            {change < 0 ? '−' : '+'}{Math.abs(change).toFixed(2)}%
          </span>
        )}
      </div>
      <dl className={styles.stats}>
        <Stat label="Spread" value={app.market ? `${(app.market.halfSpreadBps * 2 / 100).toFixed(2)}%` : '—'} />
        <Stat label="Open interest" value={app.scanned.traders ? `${sol(app.oi)} SOL` : '—'} />
        <Stat label="Private stops live" value={app.scanned.privateStops ? app.livePrivateStops : '—'} tone={app.livePrivateStops ? 'private' : undefined} />
        <Stat label="Public stops" value={app.scanned.natives ? app.liveNatives : '—'} tone={app.liveNatives ? 'short' : undefined} />
      </dl>
      <Group gap="sm" wrap="nowrap" className={styles.actions}>
        <Badge variant="outline" color="gray">Devnet</Badge>
        {app.mode === 'wallet' ? (
          <Menu position="bottom-end" width={260}>
            <Menu.Target>
              <Button
                aria-label="Wallet actions"
                leftSection={app.wallet?.adapter.icon ? <img className={styles.walletIcon} src={app.wallet.adapter.icon} alt="" /> : undefined}
                rightSection={<ChevronDown size={14} strokeWidth={1.5} aria-hidden="true" />}
              >
                {short(app.owner)}
                {app.balance !== null && <Text span c="dimmed" fz="xs" ml={8} visibleFrom="lg">{app.balance.toFixed(3)} SOL</Text>}
              </Button>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Label className={styles.address}>{app.owner.toBase58()}</Menu.Label>
              <Menu.Divider />
              <Menu.Item leftSection={<Copy size={14} strokeWidth={1.5} />} onClick={() => void app.copyAddress()}>Copy address</Menu.Item>
              <Menu.Item leftSection={<ExternalLink size={14} strokeWidth={1.5} />} component="a" href={explorerAddr(app.owner.toBase58())} target="_blank" rel="noreferrer">View on Explorer</Menu.Item>
              <Menu.Item leftSection={<Droplets size={14} strokeWidth={1.5} />} component="a" href="https://faucet.solana.com" target="_blank" rel="noreferrer">Get devnet SOL</Menu.Item>
              <Menu.Item leftSection={<Droplets size={14} strokeWidth={1.5} />} disabled={!!app.busy} onClick={() => void app.getFunds()}>Get 10,000 dUSDC</Menu.Item>
              <Menu.Item leftSection={<LogOut size={14} strokeWidth={1.5} />} onClick={() => void app.disconnect().catch(() => {})}>Disconnect</Menu.Item>
            </Menu.Dropdown>
          </Menu>
        ) : (
          <Button variant="filled" className={styles.connect} onClick={() => setVisible(true)} loading={app.connecting}>
            Connect wallet
          </Button>
        )}
      </Group>
    </header>
  )
}

export function Notices({ app }: { app: Shroud }) {
  const lowBalance = app.balance !== null && app.balance < 0.02 ? app.balance : null
  if (!app.rpcErr && app.market !== null && app.configured !== false && lowBalance === null) return null

  return (
    <div className={styles.notices} aria-live="polite">
      {app.rpcErr && <Alert variant="light" color="liquidation" p="xs" radius={0}>Devnet connection is slow. {app.rpcErr} Retrying automatically.</Alert>}
      {app.market === null && <Alert variant="light" color="short" p="xs" radius={0}>The SOL-PERP market is unavailable on this devnet cluster.</Alert>}
      {app.configured === false && <Alert variant="light" color="short" p="xs" radius={0}>Private stops are unavailable on this cluster. Turn the private stop off to place a market order.</Alert>}
      {lowBalance !== null && (
        <Alert variant="light" color="liquidation" p="xs" radius={0}>
          <Group gap="md" wrap="wrap">
            <span>{app.mode === 'wallet' ? 'Your wallet' : 'Your browser wallet'} needs devnet SOL for fees. Balance {lowBalance.toFixed(4)} SOL.</span>
            <Anchor fz="sm" href="https://faucet.solana.com" target="_blank" rel="noreferrer">Get devnet SOL</Anchor>
            <Anchor component="button" fz="sm" onClick={() => void app.copyAddress()}>Copy address</Anchor>
          </Group>
        </Alert>
      )}
    </div>
  )
}
