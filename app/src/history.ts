import { EventParser } from '@anchor-lang/core'
import { CLUSTER, isDevnet, PAPER_PERPS_ID } from './config'
import type { Venue } from './venue'
import type { Point } from './types'

const HISTORY_KEY = isDevnet && !import.meta.env.VITE_VENUE_PROGRAM_ID ? 'shroud.history.v4' : `shroud.history.v4.${CLUSTER}.${PAPER_PERPS_ID.toBase58()}`
const LIMIT = 1200

export function mergeHistory(...histories: Point[][]): Point[] {
  const points = histories.flat().filter((point) => (isDevnet || !point.ref) && Number.isFinite(point.t) && point.t > 0 && Number.isFinite(point.price) && point.price > 0)
  const unique = new Map<number, Point>()
  for (const point of points.sort((a, b) => a.t - b.t)) {
    const second = Math.floor(point.t / 1000)
    const previous = unique.get(second)
    if (point.ref && previous && !previous.ref) continue
    unique.set(second, point)
  }
  return [...unique.values()].slice(-LIMIT)
}

export function loadHistory(): Point[] {
  try { return mergeHistory(JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '[]')) } catch { return [] }
}

export function saveHistory(history: Point[]): Point[] {
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(history)) } catch { /* The live chart also works without browser storage. */ }
  return history
}

export function appendHistory(history: Point[], point: Point): Point[] {
  const last = history.at(-1)
  // Keep at least one observation per minute so unchanged live marks don't look like an outage.
  if (last?.price === point.price && last.ref === point.ref && Math.floor(last.t / 60_000) === Math.floor(point.t / 60_000)) return history
  return saveHistory(mergeHistory(history, [point]))
}

// StrictMode and wallet changes share this single, bounded seed request. Never seed from the public RPC.
let seedRequest: Promise<Point[]> | undefined
export function seedHistory(venue: Venue): Promise<Point[]> {
  if (!import.meta.env.VITE_RPC_URL) return Promise.resolve([])
  seedRequest ??= readMarkEvents(venue)
  return seedRequest
}

/**
 * The devnet relayer posts the median SOL/USD of Coinbase, Binance and Kraken as the mark, so the
 * last few hours of Coinbase one-minute closes are a faithful backfill for the chart.
 */
let referenceRequest: Promise<Point[]> | undefined
export function seedReference(): Promise<Point[]> {
  if (!isDevnet) return Promise.resolve([])
  referenceRequest ??= fetch('https://api.exchange.coinbase.com/products/SOL-USD/candles?granularity=60', { signal: AbortSignal.timeout(6000) })
    .then((response) => response.json())
    .then((rows: [number, number, number, number, number, number][]) =>
      mergeHistory(rows.map(([time, , , , close]) => ({ t: time * 1000, price: Math.round(close * 1e6), ref: true }))))
    .catch(() => [])
  return referenceRequest
}

async function readMarkEvents(venue: Venue): Promise<Point[]> {
  const connection = venue.provider.connection
  const signatures = (await connection.getSignaturesForAddress(venue.market, { limit: 100 }, 'confirmed')).reverse()
  const parser = new EventParser(venue.program.programId, venue.program.coder)
  const points: Point[] = []
  for (let index = 0; index < signatures.length; index += 3) {
    const batch = await Promise.allSettled(signatures.slice(index, index + 3).filter((signature) => !signature.err).map(async (signature) => {
      const transaction = await connection.getTransaction(signature.signature, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 })
      const time = transaction?.blockTime ?? signature.blockTime
      if (!transaction?.meta?.logMessages || transaction.meta.err || !time) return []
      const events: Point[] = []
      for (const event of parser.parseLogs(transaction.meta.logMessages)) {
        if (event.name !== 'markUpdated' && event.name !== 'MarkUpdated') continue
        const data = event.data as { market?: { equals: (key: typeof venue.market) => boolean }; newMark?: { toString: () => string }; new_mark?: { toString: () => string } }
        if (!data.market?.equals(venue.market)) continue
        const price = Number((data.newMark ?? data.new_mark)?.toString())
        if (price > 0) events.push({ t: time * 1000, price })
      }
      return events
    }))
    for (const result of batch) if (result.status === 'fulfilled') points.push(...result.value)
  }
  return mergeHistory(points)
}
