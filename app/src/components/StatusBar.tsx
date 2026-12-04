import { Tooltip } from '@radix-ui/themes'
import { isDevnet, MARKET_SYMBOL } from '../config'
import { serviceLive, type MarketStats } from '../marketApi'
import type { Shroud } from '../hooks/useShroud'

function Service({ label, live, detail }: { label: string; live: boolean | null; detail: string }) {
  return (
    <Tooltip content={detail}>
      <span className="service" data-service={label.toLowerCase()} data-state={live === null ? 'unknown' : live ? 'live' : 'down'} tabIndex={0}>{label}</span>
    </Tooltip>
  )
}

/** Bottom status strip: which venue the app trades on and whether the services behind it are running. */
export function StatusBar({ app, stats, indexerOnline }: { app: Shroud; stats: MarketStats | null; indexerOnline: boolean | null }) {
  const services = stats?.services
  return (
    <footer className="status-bar" aria-label="Venue and service status">
      <span>{MARKET_SYMBOL} · {isDevnet ? 'Solana devnet' : 'Solana mainnet'}</span>
      <span className="status-services">
        <Service label="Price feed" live={app.market ? !app.markStale : null} detail={isDevnet ? 'Median SOL/USD of Coinbase, Binance and Kraken, posted on-chain by the devnet relayer.' : 'Tracks the freshness of the on-chain market mark.'} />
        <Service label="Keeper" live={stats ? serviceLive(services, 'keeper', 60_000) : null} detail={`Runs Arcium private-stop checks, executes fired stops and liquidations. ${services ? `${services.keeperChecks} checks since restart.` : ''}`} />
        <Service label="Indexer" live={indexerOnline} detail={indexerOnline === false ? 'Indexer offline. Retrying…' : 'Builds candles, volume and the trade feed from on-chain venue events.'} />
      </span>
    </footer>
  )
}
