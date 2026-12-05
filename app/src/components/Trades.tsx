import { traderHref } from '../growth'
import { short } from '../format'
import { useState } from 'react'
import { Flex, ScrollArea, Skeleton, Text, Tooltip } from '@radix-ui/themes'
import { Eye, ListOrdered, LockKeyhole, TriangleAlert } from 'lucide-react'
import { explorerTx, isDevnet } from '../config'
import { useTrades, type Trade } from '../marketApi'
import { fmtPrice as px, market } from '../markets'

const time = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour12: false })
const size = (value: number) => value.toLocaleString('en-US', { minimumFractionDigits: market().sizeDecimals, maximumFractionDigits: market().sizeDecimals })

function ViaIcon({ trade }: { trade: Trade }) {
  if (trade.via === 'private-stop') return <Tooltip content="Closed by a private stop whose trigger was revealed when it fired."><LockKeyhole size={12} className="private" aria-label="Private stop" /></Tooltip>
  if (trade.via === 'public-stop') return <Tooltip content="Closed by a public stop (its level was visible on-chain)."><Eye size={12} className="muted" aria-label="Public stop" /></Tooltip>
  if (trade.via === 'liquidation') return <Tooltip content="Liquidation"><TriangleAlert size={12} className="liquidation" aria-label="Liquidation" /></Tooltip>
  return null
}

export function Trades() {
  const { trades, error } = useTrades(80)
  // Fills newer than page load animate once when their row mounts; rows already on screen keep their DOM.
  const [since] = useState(() => Date.now())
  return (
    <div className="trades">
      <div className="trades-head" aria-hidden="true"><span>Price</span><span>Size ({market().ticker})</span><span>Time</span></div>
      {error || !trades ? (
        <Flex direction="column" className="trades-empty" role="status">
          {error ? <Text>Trade feed offline. Retrying…</Text> : [0, 1, 2].map((row) => (
            <div className="trade-loading" key={row}><Skeleton width="48px" height="8px" /><Skeleton width="35px" height="8px" /><Skeleton width="46px" height="8px" /></div>
          ))}
        </Flex>
      ) : (
        <ScrollArea type="auto" scrollbars="vertical" className="trades-scroll">
          <ol className="trades-list" aria-label="Recent trades" aria-live="off">
            {trades.map((trade) => (
              <li key={trade.sig + trade.t} className="trade-row" data-side={trade.side} data-new={trade.t > since || undefined}>
                {/* People's trades open their profile; bot trades open the transaction. */}
                <a {...(isDevnet && !trade.bot && trade.owner ? { href: traderHref(trade.owner) } : { href: explorerTx(trade.sig), target: '_blank', rel: 'noreferrer' })}
                  title={`${trade.side === 'buy' ? 'Buy' : 'Sell'} ${size(trade.size)} ${market().ticker} at ${px(trade.price)}${isDevnet && trade.bot ? ` · ${trade.bot} (bot)` : ''}${trade.closes ? ' · closing' : ''}${isDevnet && !trade.bot && trade.owner ? ` · trader ${short(trade.owner)}` : ''}`}>
                  <span className="trade-price">{px(trade.price)}</span>
                  <span className="trade-size"><ViaIcon trade={trade} />{size(trade.size)}</span>
                  <span className="trade-time">{time(trade.t)}</span>
                </a>
              </li>
            ))}
          </ol>
          {!trades.length && <Text as="div" className="trades-empty"><ListOrdered size={18} aria-hidden="true" />No trades yet</Text>}
        </ScrollArea>
      )}
    </div>
  )
}
