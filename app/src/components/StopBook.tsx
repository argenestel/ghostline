import type { ReactNode } from 'react'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { sol, usd } from '../config'
import { short } from '../format'
import { hex } from '../ghost'
import type { Ghostline } from '../hooks/useGhostline'
import { LIVE } from '../hooks/useGhostlineEngine'

function StopRows({ label, color, count, scanned, empty, children }: {
  label: string
  color: 'short' | 'ghost'
  count: number
  scanned: boolean
  empty: string
  children: ReactNode
}) {
  const scrollable = count > 5
  return (
    <section className="book-group">
      <div className="book-group-heading">
        <h3 className={color}>{label}</h3>
        {scanned && <span>{count}</span>}
      </div>
      {count ? (
        <ScrollArea className={scrollable ? 'h-64' : undefined}>
          <Table aria-label={label} tabIndex={scrollable ? 0 : undefined}>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="h-7 pl-3.5 text-[11.5px] text-muted-foreground">Trigger / trader</TableHead>
                <TableHead className="h-7 pr-3.5 text-right text-[11.5px] text-muted-foreground">Size (SOL)</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>{children}</TableBody>
          </Table>
        </ScrollArea>
      ) : scanned ? (
        <p className="book-empty">{empty}</p>
      ) : (
        <div role="status" className="flex items-center justify-between gap-3 px-3.5 py-3">
          <span className="sr-only">Reading {label.toLowerCase()} from devnet</span>
          <span className="h-4 w-24 rounded-sm bg-muted" aria-hidden="true" />
          <span className="h-3 w-8 rounded-sm bg-muted" aria-hidden="true" />
        </div>
      )}
    </section>
  )
}

export function StopBook({ app, embedded = false }: { app: Ghostline; embedded?: boolean }) {
  const { market, allTraders, allGhosts, natives, venue, receipt, watcher, scanned } = app
  const publicStops = natives.filter((stop) => stop.active).sort((a, b) => b.trigger - a.trigger)
  const privateStops = allGhosts.filter((stop) => LIVE.includes(stop.status))
  const trader = venue.trader
  const sizes = new Map(allTraders.map((row) => [row.address.toBase58(), Math.abs(row.baseLots)]))
  const largest = Math.max(1, ...sizes.values())
  const ask = market ? Math.floor(market.mark * (10_000 + market.halfSpreadBps) / 10_000) : null
  const bid = market ? Math.floor(market.mark * (10_000 - market.halfSpreadBps) / 10_000) : null

  return (
    <section className={`stop-book${embedded ? ' embedded' : ''}`} aria-label="Stop book">
      {!embedded && <div className="book-heading"><h2>Stop book</h2></div>}
      <dl className="quotes">
        <div><dt>Ask</dt><dd className="short">{ask === null ? '—' : usd(ask)}</dd></div>
        <div className="mark-quote"><dt>Mark</dt><dd>{market ? usd(market.mark) : '—'}</dd></div>
        <div><dt>Bid</dt><dd className="long">{bid === null ? '—' : usd(bid)}</dd></div>
      </dl>
      <StopRows label="Public stops" color="short" count={publicStops.length} scanned={scanned.natives} empty="Place a public stop from What watchers see to show its trigger here.">
        {publicStops.map((stop) => {
          const size = sizes.get(stop.trader.toBase58())
          return (
            <TableRow key={stop.address.toBase58()} className="relative isolate hover:bg-accent">
              <TableCell className="pl-3.5 align-top">
                <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 -z-10 bg-short/10" style={{ width: `${(size ?? 0) / largest * 100}%` }} />
                <strong className="short">{usd(stop.trigger)}</strong>
                <span className="mt-0.5 block text-[11.5px] text-muted-foreground">{stop.trader.equals(trader) ? 'Yours' : short(stop.trader)} · {stop.kind === 1 ? 'SL' : 'TP'}</span>
              </TableCell>
              <TableCell className="pr-3.5 text-right align-top short">{size === undefined ? '—' : sol(size)}</TableCell>
            </TableRow>
          )
        })}
      </StopRows>
      <StopRows label="Encrypted Ghost Stops" color="ghost" count={privateStops.length} scanned={scanned.ghosts} empty="Leave Ghost Stop on when opening a position to rest an encrypted stop here.">
        {privateStops.map((stop) => {
          const mine = stop.trader.equals(trader)
          const privatePrice = mine && !watcher ? receipt?.price : null
          const size = sizes.get(stop.trader.toBase58())
          return (
            <TableRow key={stop.address.toBase58()} className="hover:bg-accent">
              <TableCell className="pl-3.5 align-top">
                {privatePrice ? (
                  <strong className="ghost border-b border-dashed border-ghost/50">{usd(privatePrice)}</strong>
                ) : (
                  <span className="inline-block overflow-hidden border-y border-dashed border-ghost/25 bg-ghost/5 px-1 text-ghost">
                    <span className="sr-only">Encrypted trigger</span>
                    <code className="inline-block select-none blur-xs" aria-hidden="true">{hex(stop.ctPrice, 5)}</code>
                  </span>
                )}
                <span className="mt-0.5 block text-[11.5px] text-muted-foreground">{mine ? 'Yours' : short(stop.trader)}</span>
              </TableCell>
              <TableCell className="pr-3.5 text-right align-top">{size === undefined ? '—' : sol(size)}</TableCell>
            </TableRow>
          )
        })}
      </StopRows>
    </section>
  )
}
