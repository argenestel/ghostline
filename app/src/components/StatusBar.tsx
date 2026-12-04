import { Tooltip } from '@radix-ui/themes'
import { serviceLive, type MarketStats } from '../marketApi'
import type { Shroud } from '../hooks/useShroud'

function Service({ label, live, detail }: { label: string; live: boolean | null; detail: string }) {
  return (
    <Tooltip content={detail}>
      <span className="service" data-service={label.toLowerCase()} data-state={live === null ? 'unknown' : live ? 'live' : 'down'} tabIndex={0}>{label}</span>
    </Tooltip>
  )
}

/** Bottom status strip: which venue the app trades on and whether the devnet services behind it are running. */
export function StatusBar({ app, stats, indexerOnline }: { app: Shroud; stats: MarketStats | null; indexerOnline: boolean | null }) {
  const services = stats?.services
  return (
    <footer className="status-bar" aria-label="Venue and service status">
      <Tooltip content="Orders go to Shroud's devnet perps venue, built with Phoenix-style market orders and delegated position authority. On mainnet, private stops would route to Phoenix perps.">
        <span className="venue" tabIndex={0}>Venue: Phoenix-style perps <span className="muted">(devnet stand-in)</span></span>
      </Tooltip>
      <span className="status-services">
        <Service label="Price feed" live={app.market ? !app.markStale : null} detail="Median SOL/USD of Coinbase, Binance and Kraken, posted on-chain by the devnet relayer." />
        <Service label="Keeper" live={stats ? serviceLive(services, 'keeper', 60_000) : null} detail={`Runs Arcium private-stop checks, executes fired stops and liquidations. ${services ? `${services.keeperChecks} checks since restart.` : ''}`} />
        <Service label={`Bots${services?.botCount ? ` (${services.botCount})` : ''}`} live={stats ? serviceLive(services, 'bots', 5 * 60_000) : null} detail="Labelled devnet trading bots that keep the market active. Their fills are real on-chain trades and count toward volume." />
        <Service label="Indexer" live={indexerOnline} detail={indexerOnline === false ? 'Indexer offline. Retrying…' : 'Builds candles, volume and the trade feed from on-chain venue events.'} />
      </span>
    </footer>
  )
}
