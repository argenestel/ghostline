import type { CSSProperties, ReactNode } from 'react'
import { Badge, Box, Flex, Heading, ScrollArea, Skeleton, Table, Text } from '@radix-ui/themes'
import { Eye, LockKeyhole } from 'lucide-react'
import { sol, usd } from '../config'
import { short } from '../format'
import type { Shroud } from '../hooks/useShroud'
import { LIVE } from '../hooks/useShroudEngine'
import { Help } from './Controls'

function StopRows({ label, encrypted, count, scanned, children }: {
  label: string; encrypted?: boolean; count: number; scanned: boolean; children: ReactNode
}) {
  const Icon = encrypted ? LockKeyhole : Eye
  return (
    <section className="book-group" data-private={encrypted || undefined} aria-label={label}>
      <Flex className="book-group-heading" justify="between" align="center">
        <Flex align="center" gap="2"><Icon size={15} aria-hidden="true" /><Heading as="h3" size="2">{label}</Heading></Flex>
        <Badge color={encrypted ? 'cyan' : 'gray'} variant="soft" radius="full"><Skeleton loading={!scanned}>{count}</Skeleton></Badge>
      </Flex>
      {count > 0 ? (
        <Table.Root size="1" className="book-table" aria-label={label}>
          <Table.Header><Table.Row>
            <Table.ColumnHeaderCell>Trader</Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell justify="end">Trigger</Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell justify="end">SOL</Table.ColumnHeaderCell>
          </Table.Row></Table.Header>
          <Table.Body>{children}</Table.Body>
        </Table.Root>
      ) : scanned ? (
        <Text as="div" className="book-empty muted">{encrypted ? 'No private stops' : 'No public stops'}</Text>
      ) : (
        <Flex justify="between" gap="3" className="book-empty" role="status" aria-label={`Reading ${label.toLowerCase()}`}>
          <Skeleton width="34px" height="8px" /><Skeleton width="45px" height="8px" /><Skeleton width="29px" height="8px" />
        </Flex>
      )}
    </section>
  )
}

function depth(size: number | undefined, largest: number): CSSProperties {
  return { '--depth-width': `${(size ?? 0) / largest * 100}%` } as CSSProperties
}

export function StopBook({ app, embedded = false }: { app: Shroud; embedded?: boolean }) {
  const { market, allTraders, allPrivateStops, natives, owner, venue, receipt, scanned } = app
  const ownTrader = owner ? venue.trader : null
  const publicStops = natives.filter((stop) => stop.active).sort((a, b) => b.trigger - a.trigger)
  const privateStops = allPrivateStops.filter((stop) => LIVE.includes(stop.status))
  const sizes = new Map(allTraders.map((row) => [row.address.toBase58(), Math.abs(row.baseLots)]))
  const largest = Math.max(1, ...sizes.values())
  const ask = market ? Math.floor(market.mark * (10_000 + market.halfSpreadBps) / 10_000) : null
  const bid = market ? Math.floor(market.mark * (10_000 - market.halfSpreadBps) / 10_000) : null
  const quotes = [
    { label: 'Ask', price: ask, tone: 'short' },
    { label: 'Mark', price: market?.mark ?? null, tone: undefined },
    { label: 'Bid', price: bid, tone: 'long' },
  ]
  const content = (
    <>
      <dl className="book-quotes">
        {quotes.map(({ label, price, tone }) => (
          <div key={label} className="book-quote" data-mark={label === 'Mark' || undefined}>
            <dt>{label}</dt><dd className={tone}>{price === null ? '—' : usd(price)}</dd>
          </div>
        ))}
      </dl>
      <StopRows label="Public stops" count={publicStops.length} scanned={scanned.natives}>
        {publicStops.map((stop) => {
          const size = sizes.get(stop.trader.toBase58())
          const trader = ownTrader?.equals(stop.trader) ? 'Yours' : short(stop.trader)
          const kind = stop.kind === 1 ? 'SL' : 'TP'
          return (
            <Table.Row key={stop.address.toBase58()} className="book-depth" style={depth(size, largest)}>
              <Table.Cell>{trader}</Table.Cell>
              <Table.Cell justify="end" className="short"><Text className="label">{kind}</Text> {usd(stop.trigger)}</Table.Cell>
              <Table.Cell justify="end">{size === undefined ? '—' : size === 0 ? <Text className="muted">flat</Text> : sol(size)}</Table.Cell>
            </Table.Row>
          )
        })}
      </StopRows>
      <StopRows label="Private stops" encrypted count={privateStops.length} scanned={scanned.privateStops}>
        {privateStops.map((stop) => {
          const address = stop.address.toBase58()
          const yours = ownTrader?.equals(stop.trader)
          const price = yours && receipt?.stop === address ? receipt.price : null
          const size = sizes.get(stop.trader.toBase58())
          return (
            <Table.Row key={address} className="book-depth" style={depth(size, largest)}>
              <Table.Cell>{yours ? 'Yours' : short(stop.trader)}</Table.Cell>
              <Table.Cell justify="end" className="private">
                {price !== null ? usd(price) : <Box asChild><span className="redacted" role="img" aria-label="Encrypted trigger" /></Box>}
              </Table.Cell>
              <Table.Cell justify="end">{size === undefined ? '—' : size === 0 ? <Text className="muted">flat</Text> : sol(size)}</Table.Cell>
            </Table.Row>
          )
        })}
      </StopRows>
    </>
  )
  return (
    <section className="stop-book" aria-label="Stop book">
      {embedded ? content : (
        <>
          <Flex className="book-top" justify="between" align="center">
            <Heading as="h2" size="3">Stop book</Heading>
            <Help label="About the stop book" text="Public triggers are visible on-chain. Your private trigger appears when its receipt is available in this browser." />
          </Flex>
          <ScrollArea className="book-scroll" type="auto" scrollbars="vertical">{content}</ScrollArea>
        </>
      )}
    </section>
  )
}
