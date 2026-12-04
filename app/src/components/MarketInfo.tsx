import { Button, Heading, Text } from '@radix-ui/themes'
import { MICRO } from '../config'
import { fmtPrice, market, SESSION_NOTE } from '../markets'
import './Ticket.css'

const fee = (rate: number) => rate.toLocaleString('en-US', { style: 'percent', maximumFractionDigits: 4 })

export function MarketInfo() {
  const { specs, kind } = market()
  return (
    <aside className="ticket" aria-labelledby="market-info-heading">
      <div className="ticket-form">
        <Heading as="h2" size="3" className="ticket-heading" id="market-info-heading">Market info</Heading>
        <div className="ticket-content">
          {specs && <dl className="ticket-metrics mainnet-market-specs">
            <div><dt>Max leverage</dt><dd>{specs.maxLeverage == null ? '—' : `${specs.maxLeverage}x`}</dd></div>
            <div><dt>Taker fee</dt><dd>{fee(specs.takerFee)}</dd></div>
            <div><dt>Maker fee</dt><dd>{fee(specs.makerFee)}</dd></div>
            <div><dt>Tick size</dt><dd>{fmtPrice(specs.tickSize * MICRO)}</dd></div>
          </dl>}
          <Text as="p" className="label">{SESSION_NOTE[kind] ?? 'It trades 24/7.'}</Text>
        </div>
        <div className="submit-wrap">
          <Button type="button" variant="solid" disabled aria-describedby="trading-disabled">Trading not enabled</Button>
          <Text id="trading-disabled" className="label">Orders and private stops open when Shroud's mainnet programs are deployed.</Text>
        </div>
      </div>
    </aside>
  )
}
