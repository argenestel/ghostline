import { Badge, Button, Flex, Table, Text, Tooltip } from '@radix-ui/themes'
import { Layers2 } from 'lucide-react'
import { isDevnet, usd } from '../config'
import { fmtPrice as px, fmtSize, market as currentMarket } from '../markets'
import { dollars, money } from '../format'
import { stopStatusLabel } from '../ghost'
import type { Shroud } from '../hooks/useShroud'

export function Positions({ app }: { app: Shroud }) {
  const { busy, closePosition, collateral, equity, liq, live, mark, market, me, owner, stopTrigger, stopMatchesPosition, setTab, stop, upnl } = app
  const pnlTone = upnl > 0 ? 'long' : upnl < 0 ? 'short' : undefined
  const pnl = upnl ? money(upnl) : dollars(0)
  return (
    <div className="positions" data-empty={!me?.baseLots || undefined}>
      {me && <dl className="position-summary"><div><dt>Equity</dt><dd>{dollars(equity)}</dd></div><div><dt>Unrealized PnL</dt><dd className={pnlTone}>{pnl}</dd></div><div><dt>Collateral</dt><dd>{usd(collateral)}</dd></div></dl>}
      <Table.Root className="account-table" size="2" aria-label="Open positions">
        <Table.Header><Table.Row>
          <Table.ColumnHeaderCell>Market</Table.ColumnHeaderCell>
          <Table.ColumnHeaderCell justify="end">Size ({currentMarket().ticker})</Table.ColumnHeaderCell>
          <Table.ColumnHeaderCell justify="end">Entry</Table.ColumnHeaderCell>
          <Table.ColumnHeaderCell justify="end">Mark</Table.ColumnHeaderCell>
          <Table.ColumnHeaderCell justify="end">PnL</Table.ColumnHeaderCell>
          <Table.ColumnHeaderCell justify="end"><Tooltip content="Estimated mark at which the venue can liquidate the position."><span tabIndex={0}>Liquidation</span></Tooltip></Table.ColumnHeaderCell>
          <Table.ColumnHeaderCell justify="end">Private stop</Table.ColumnHeaderCell>
          <Table.ColumnHeaderCell aria-label="Actions" />
        </Table.Row></Table.Header>
        <Table.Body>{me?.baseLots ? <Table.Row>
          <Table.Cell><Flex gap="2" align="baseline"><Text weight="bold">{currentMarket().label}</Text><Text className={me.baseLots > 0 ? 'long' : 'short'}>{me.baseLots > 0 ? 'Long' : 'Short'}</Text></Flex></Table.Cell>
          <Table.Cell justify="end">{fmtSize(Math.abs(me.baseLots))}</Table.Cell>
          <Table.Cell justify="end">{px(me.entry)}</Table.Cell>
          <Table.Cell justify="end">{mark ? px(mark) : '—'}</Table.Cell>
          <Table.Cell justify="end" className={pnlTone}>{pnl}</Table.Cell>
          <Table.Cell justify="end" className={liq ? 'liquidation' : 'muted'}>{liq ? px(liq) : 'None'}</Table.Cell>
          <Table.Cell justify="end">
            {stop && live && stopMatchesPosition ? (
              <Button size="1" variant="ghost" color="cyan" onClick={() => setTab('stop')}>
                <Badge color="cyan">{stopStatusLabel(stop, app.slot)}</Badge>
                {stopTrigger && `${stopTrigger.isTp ? 'TP' : 'SL'} ${px(stopTrigger.price)}`}
              </Button>
            ) : <Text className="muted">Unprotected</Text>}
          </Table.Cell>
          <Table.Cell justify="end">
            <Tooltip content={live ? 'Closing also cancels the private stop.' : 'Close this position at market.'}>
              <Button size="1" variant="surface" color="gray" disabled={!!busy || !market || app.markStale} onClick={() => void closePosition()}>Close</Button>
            </Tooltip>
          </Table.Cell>
        </Table.Row> : null}</Table.Body>
      </Table.Root>
      {!me?.baseLots && (
        <Text as="div" className="panel-empty">
          <Layers2 size={20} aria-hidden="true" />
          No open position
          <small>{!owner ? 'Connect a wallet to see your positions.' : me?.collateral ? '' : isDevnet ? 'Get dUSDC in the order ticket to trade.' : 'Deposit USDC collateral to trade.'}</small>
        </Text>
      )}
    </div>
  )
}
