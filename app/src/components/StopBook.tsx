import type { CSSProperties, ReactNode } from 'react'
import { Box, Group, ScrollArea, Skeleton, Stack, Table, Text } from '@mantine/core'
import { sol, usd } from '../config'
import { short } from '../format'
import type { Shroud } from '../hooks/useShroud'
import { LIVE } from '../hooks/useShroudEngine'
import styles from './StopBook.module.css'

type StopRowsProps = {
  label: string
  side: 'public' | 'private'
  count: number
  scanned: boolean
  empty: string
  children: ReactNode
}

function StopRows({ label, side, count, scanned, empty, children }: StopRowsProps) {
  return (
    <Box component="section" className={styles.stopGroup} data-side={side} aria-label={label}>
      <Group justify="space-between" className={styles.groupHeading}>
        <Text component="h3" className={styles.groupTitle}>{label}</Text>
        {scanned && <Text className={styles.count}>{count}</Text>}
      </Group>
      {count > 0 ? (
        <Table aria-label={label} className={styles.table} highlightOnHover withRowBorders={false}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th scope="col">Trader</Table.Th>
              <Table.Th scope="col">Trigger</Table.Th>
              <Table.Th scope="col">Size (SOL)</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>{children}</Table.Tbody>
        </Table>
      ) : scanned ? (
        <Text className={styles.empty}>{empty}</Text>
      ) : (
        <Group className={styles.scanning} justify="space-between" role="status" aria-label={`Reading ${label.toLowerCase()} from devnet`}>
          <Skeleton width={34} height={7} animate={false} />
          <Skeleton width={46} height={7} animate={false} />
          <Skeleton width={28} height={7} animate={false} />
        </Group>
      )}
    </Box>
  )
}

function depthStyle(size: number | undefined, largest: number): CSSProperties {
  return { '--depth-width': `${(size ?? 0) / largest * 100}%` } as CSSProperties
}

export function StopBook({ app, embedded = false }: { app: Shroud; embedded?: boolean }) {
  const { market, allTraders, allPrivateStops, natives, venue, receipt, watcher, scanned } = app
  const publicStops = natives.filter((stop) => stop.active).sort((a, b) => b.trigger - a.trigger)
  const privateStops = allPrivateStops.filter((stop) => LIVE.includes(stop.status))
  const trader = venue.trader
  const sizes = new Map(allTraders.map((row) => [row.address.toBase58(), Math.abs(row.baseLots)]))
  const largest = Math.max(1, ...sizes.values())
  const ask = market ? Math.floor(market.mark * (10_000 + market.halfSpreadBps) / 10_000) : null
  const bid = market ? Math.floor(market.mark * (10_000 - market.halfSpreadBps) / 10_000) : null
  const quotes = [
    { label: 'Bid', price: bid, colorClass: 'long' },
    { label: 'Mark', price: market?.mark ?? null, colorClass: styles.mark },
    { label: 'Ask', price: ask, colorClass: 'short' },
  ]

  const content = (
    <Box className={embedded ? styles.embedded : undefined}>
      <Stack component="dl" gap={0} className={styles.quotes}>
        {quotes.map(({ label, price, colorClass }) => (
          <Group key={label} justify="space-between" className={styles.quote}>
            <Text component="dt" className={styles.quoteLabel}>{label}</Text>
            <Text component="dd" className={colorClass}>{price === null ? '—' : usd(price)}</Text>
          </Group>
        ))}
      </Stack>
      <StopRows label="Public stops" side="public" count={publicStops.length} scanned={scanned.natives} empty="Place a public stop from What watchers see to show its trigger here.">
        {publicStops.map((stop) => {
          const size = sizes.get(stop.trader.toBase58())
          const owner = stop.trader.equals(trader) ? 'Yours' : short(stop.trader)
          const kind = stop.kind === 1 ? 'SL' : 'TP'
          return (
            <Table.Tr key={stop.address.toBase58()} className={styles.depth} style={depthStyle(size, largest)}>
              <Table.Td className={styles.owner} title={`${owner} · ${kind}`}>{owner} <span>{kind}</span></Table.Td>
              <Table.Td className="short">{usd(stop.trigger)}</Table.Td>
              <Table.Td className="short">{size === undefined ? '—' : sol(size)}</Table.Td>
            </Table.Tr>
          )
        })}
      </StopRows>
      <StopRows label="Private stops" side="private" count={privateStops.length} scanned={scanned.privateStops} empty="Open a position with a private stop to add an encrypted row.">
        {privateStops.map((stop) => {
          const address = stop.address.toBase58()
          const mine = stop.trader.equals(trader)
          const privatePrice = mine && !watcher && receipt?.stop === address ? receipt.price : null
          const size = sizes.get(stop.trader.toBase58())
          return (
            <Table.Tr key={address} className={styles.depth} style={depthStyle(size, largest)}>
              <Table.Td className={styles.owner}>{mine ? 'Yours' : short(stop.trader)}</Table.Td>
              <Table.Td className="private">
                {privatePrice !== null ? (
                  <Text component="span" inherit className={styles.revealed}>{usd(privatePrice)}</Text>
                ) : (
                  <Box component="span" className={styles.redacted} role="img" aria-label="Encrypted trigger" />
                )}
              </Table.Td>
              <Table.Td>{size === undefined ? '—' : sol(size)}</Table.Td>
            </Table.Tr>
          )
        })}
      </StopRows>
    </Box>
  )

  return (
    <Stack component="section" gap={0} className={styles.root} aria-label="Stop book">
      {embedded ? content : (
        <>
          <Group className={styles.heading}>
            <Text component="h2" className={styles.title}>Stop book</Text>
          </Group>
          <ScrollArea className={styles.scrollArea} type="auto" scrollbarSize={5}>
            {content}
          </ScrollArea>
        </>
      )}
    </Stack>
  )
}
