import { useMemo, useState } from 'react'
import { Anchor, Badge, Group, SegmentedControl, Table, Text } from '@mantine/core'
import { sol } from '../config'
import { dollars, money, short } from '../format'
import { href } from '../route'
import { unrealized } from '../venue'
import type { Shroud } from '../hooks/useShroud'
import styles from './Pages.module.css'

export function Leaderboard({ app }: { app: Shroud }) {
  const [who, setWho] = useState<'all' | 'people'>('all')
  const firedByTrader = useMemo(() => {
    const counts = new Map<string, number>()
    for (const proof of app.proofs) counts.set(proof.trader.toBase58(), (counts.get(proof.trader.toBase58()) ?? 0) + 1)
    return counts
  }, [app.proofs])

  const rows = useMemo(() => app.allTraders
    .filter((trader) => trader.trades > 0)
    .map((trader) => {
      const key = trader.address.toBase58()
      const pnl = (trader.realizedPnl + unrealized(trader, app.mark)) / 1e6
      return { trader, key, pnl, bot: app.bots.get(key), fired: firedByTrader.get(key) ?? 0, you: trader.address.equals(app.venue.trader) }
    })
    .filter((row) => who === 'all' || !row.bot)
    .sort((a, b) => b.pnl - a.pnl), [app.allTraders, app.mark, app.bots, app.venue, firedByTrader, who])

  const volume = rows.reduce((sum, row) => sum + row.trader.volume, 0) / 1e6

  return (
    <section className={styles.page} aria-labelledby="leaderboard-title">
      <Group justify="space-between" align="end" className={styles.head}>
        <div>
          <h1 id="leaderboard-title" className={styles.title}>Leaderboard</h1>
          <Text className={styles.lede}>
            {rows.length} traders · {dollars(volume)} traded on devnet
          </Text>
        </div>
        <SegmentedControl value={who} onChange={(value) => setWho(value as typeof who)} data={[{ value: 'all', label: 'Everyone' }, { value: 'people', label: 'People only' }]} />
      </Group>

      {!app.scanned.traders ? <Text className={styles.empty}>Loading traders…</Text>
        : rows.length === 0 ? <Text className={styles.empty}>No trades yet. Place one from the Trade page.</Text>
        : (
          <Table.ScrollContainer minWidth={720}>
            <Table className={styles.table} highlightOnHover verticalSpacing="sm">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th className={styles.num}>#</Table.Th>
                  <Table.Th>Trader</Table.Th>
                  <Table.Th className={styles.num}>PnL</Table.Th>
                  <Table.Th className={styles.num}>Volume</Table.Th>
                  <Table.Th className={styles.num}>Trades</Table.Th>
                  <Table.Th className={styles.num}>Position</Table.Th>
                  <Table.Th className={styles.num}>Private stops filled</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {rows.map((row, index) => (
                  <Table.Tr key={row.key} data-you={row.you || undefined}>
                    <Table.Td className={styles.num}>{index + 1}</Table.Td>
                    <Table.Td>
                      <Group gap={8} wrap="nowrap">
                        <span>{row.bot?.name ?? short(row.trader.authority)}</span>
                        {row.bot && <Badge variant="outline" color="gray" size="sm">Bot</Badge>}
                        {row.you && <Badge variant="light" color="private" size="sm">You</Badge>}
                      </Group>
                    </Table.Td>
                    <Table.Td className={styles.num} data-tone={row.pnl > 0 ? 'long' : row.pnl < 0 ? 'short' : undefined}>{money(row.pnl)}</Table.Td>
                    <Table.Td className={styles.num}>{dollars(row.trader.volume / 1e6)}</Table.Td>
                    <Table.Td className={styles.num}>{row.trader.trades}</Table.Td>
                    <Table.Td className={styles.num}>
                      {row.trader.baseLots ? `${row.trader.baseLots > 0 ? 'Long' : 'Short'} ${sol(Math.abs(row.trader.baseLots))}` : '—'}
                    </Table.Td>
                    <Table.Td className={styles.num}>
                      {row.fired ? <Anchor href={href({ page: 'proofs', trader: row.key })}>{row.fired} · proofs</Anchor> : '—'}
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
      <Text className={styles.note}>PnL is realized plus open PnL at the current mark. Bots are automated devnet accounts run by Shroud to keep the market active.</Text>
    </section>
  )
}
