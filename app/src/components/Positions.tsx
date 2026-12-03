import { Badge, Button, Group, Stack, Table, Text, Tooltip } from '@mantine/core'
import { MARKET_SYMBOL, sol, usd } from '../config'
import { dollars, money } from '../format'
import { STATUS } from '../ghost'
import type { Shroud } from '../hooks/useShroud'
import styles from './BottomPanel.module.css'

export function Positions({ app }: { app: Shroud }) {
  const { busy, closePosition, collateral, equity, liq, live, mark, market, me, receipt, setTab, stop, upnl, watcher } = app
  const pnlTone = upnl > 0 ? 'long' : upnl < 0 ? 'short' : undefined
  const pnl = upnl ? money(upnl) : dollars(0)

  return (
    <>
      {me && (
        <Group component="dl" className={styles.summary} gap="lg">
          <Group gap={6} align="baseline">
            <Text component="dt" size="xs" className="muted">Equity</Text>
            <Text component="dd" fw={500}>{dollars(equity)}</Text>
          </Group>
          <Group gap={6} align="baseline">
            <Text component="dt" size="xs" className="muted">Unrealized PnL</Text>
            <Text component="dd" className={pnlTone}>{pnl}</Text>
          </Group>
          <Group gap={6} align="baseline">
            <Text component="dt" size="xs" className="muted">Collateral</Text>
            <Text component="dd" fw={500}>{usd(collateral)}</Text>
          </Group>
        </Group>
      )}
      {me?.baseLots ? (
        <>
          <Table.ScrollContainer minWidth={650}>
            <Table className={styles.table} withRowBorders>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th scope="col">Market</Table.Th>
                  <Table.Th scope="col">Size (SOL)</Table.Th>
                  <Table.Th scope="col">Entry</Table.Th>
                  <Table.Th scope="col">Mark</Table.Th>
                  <Table.Th scope="col">PnL</Table.Th>
                  <Table.Th scope="col">
                    <Tooltip label="The estimated mark price at which the venue can liquidate the position." events={{ hover: true, focus: true, touch: false }}>
                      <Button variant="subtle" className={styles.tooltipButton}>Liquidation</Button>
                    </Tooltip>
                  </Table.Th>
                  <Table.Th scope="col">Private stop</Table.Th>
                  <Table.Th scope="col" aria-label="Actions" />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                <Table.Tr>
                  <Table.Td>
                    <Group gap={5} align="baseline" wrap="nowrap">
                      <Text span fw={600}>{MARKET_SYMBOL}</Text>
                      <Text span size="xs" className={me.baseLots > 0 ? 'long' : 'short'}>{me.baseLots > 0 ? 'Long' : 'Short'}</Text>
                    </Group>
                  </Table.Td>
                  <Table.Td>{sol(Math.abs(me.baseLots))}</Table.Td>
                  <Table.Td>{usd(me.entry)}</Table.Td>
                  <Table.Td>{mark ? usd(mark) : '—'}</Table.Td>
                  <Table.Td className={pnlTone}>{pnl}</Table.Td>
                  <Table.Td className={liq ? 'liquidation' : 'muted'}>{liq ? usd(liq) : 'None'}</Table.Td>
                  <Table.Td>
                    {live && stop ? (
                      <Button variant="subtle" color="private" className={styles.stopButton} onClick={() => setTab('stop')}>
                        <Group gap={6} wrap="nowrap">
                          <Badge color="private" variant="light">{STATUS[stop.status]}</Badge>
                          {receipt && !watcher && <Text span size="xs">{receipt.isTp ? 'TP' : 'SL'} {usd(receipt.price)}</Text>}
                        </Group>
                      </Button>
                    ) : <Text span className="muted">Unprotected</Text>}
                  </Table.Td>
                  <Table.Td>
                    <Button variant="default" className={styles.tableButton} disabled={!!busy || !market} onClick={() => void closePosition()}>
                      Close
                    </Button>
                  </Table.Td>
                </Table.Tr>
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
          {live && <Text size="xs" className={`muted ${styles.tableNote}`}>Closing the position cancels its live private stop in the same transaction.</Text>}
        </>
      ) : (
        <Stack className={styles.empty} gap={4}>
          <Text fw={600}>No open position</Text>
          <Text className="muted">Choose Long or Short in the ticket. Keep the private stop on to include an encrypted exit.</Text>
        </Stack>
      )}
    </>
  )
}
