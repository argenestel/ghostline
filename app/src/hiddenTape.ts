import type { HiddenEvent, Trade } from './marketApi'

export type TapeRow =
  | { kind: 'fill'; t: number; key: string; trade: Trade }
  | { kind: 'hidden'; t: number; key: string; event: HiddenEvent }

const HOUR = 3_600_000

/**
 * Public fills and encrypted-order times on one tape, newest first. Each feed is a capped page (`limit` rows were
 * asked for), so past the older of the two horizons one feed has rows the other could not show: the tape stops there
 * rather than suggest a stretch with no hidden orders (or no public fills) that was only cut off.
 */
export function mergeTape(trades: readonly Trade[], hidden: readonly HiddenEvent[] | null, opts: { tradeLimit: number; hiddenLimit: number; limit: number }): TapeRow[] {
  const fills: TapeRow[] = trades.map((trade) => ({ kind: 'fill', t: trade.t, key: `f:${trade.sig}:${trade.t}`, trade }))
  if (!hidden) return fills.slice(0, opts.limit)
  const orders: TapeRow[] = hidden.filter((event) => event.kind === 'order' && Number.isFinite(event.t))
    .map((event) => ({ kind: 'hidden', t: event.t, key: `h:${event.sig}`, event }))
  const oldest = (rows: readonly { t: number }[]) => rows.reduce((min, row) => Math.min(min, row.t), Infinity)
  // A full page may continue past its oldest row; a short page is everything there is.
  const horizon = Math.max(
    trades.length >= opts.tradeLimit ? oldest(trades) : -Infinity,
    hidden.length >= opts.hiddenLimit ? oldest(hidden) : -Infinity,
  )
  const seen = new Set<string>()
  return [...fills, ...orders]
    .filter((row) => row.t >= horizon && !seen.has(row.key) && !!seen.add(row.key))
    // Newest first; at the same millisecond a public fill sorts above the hidden order.
    .sort((a, b) => b.t - a.t || (a.kind === b.kind ? 0 : a.kind === 'fill' ? -1 : 1))
    .slice(0, opts.limit)
}

/** Encrypted orders in the last hour; `more` when the page is full and still inside the hour, so it may be more. */
export function hiddenOrdersLastHour(hidden: readonly HiddenEvent[], now: number, pageLimit: number) {
  const from = now - HOUR
  const count = hidden.filter((event) => event.kind === 'order' && event.t >= from).length
  const more = hidden.length >= pageLimit && hidden.every((event) => event.t >= from)
  return { count, more }
}
