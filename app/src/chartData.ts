import type { Candle, Timeframe } from './marketApi'
import type { Point } from './types'

const MAX_BARS = 400
const MAX_BRIDGED_INTERVALS = 5

type SourceBar = Candle & { unobserved?: true }
export type ChartBar = Candle | { t: number }

function makeCandle(t: number, mark: number, open: number): Candle {
  return { t, o: open, h: Math.max(open, mark), l: Math.min(open, mark), c: mark, v: 0, vb: 0, vs: 0, n: 0 }
}

/** Buckets local marks when the indexer is unavailable. */
function candlesFromHistory(history: Point[], tf: Timeframe): Candle[] {
  const candles: Candle[] = []
  for (const point of [...history].sort((a, b) => a.t - b.t)) {
    if (!(point.price > 0)) continue
    const t = Math.floor(point.t / (tf * 1000)) * tf
    const last = candles.at(-1)
    if (last?.t === t) {
      last.h = Math.max(last.h, point.price)
      last.l = Math.min(last.l, point.price)
      last.c = point.price
    } else {
      const open = last && t - last.t <= MAX_BRIDGED_INTERVALS * tf ? last.c : point.price
      candles.push(makeCandle(t, point.price, open))
    }
  }
  return candles.slice(-MAX_BARS)
}

function tagIndexerGaps(candles: Candle[]): SourceBar[] {
  let lastMark: Candle | undefined
  return candles.map((candle) => {
    // After indexed marks begin, the API fills missing buckets with flat carries or Coinbase bars.
    if (lastMark && (candle.ref || (!candle.n && candle.o === lastMark.c
      && candle.h === candle.o && candle.l === candle.o && candle.c === candle.o))) {
      return { ...candle, unobserved: true }
    }
    if (!candle.ref) lastMark = candle
    return candle
  })
}

/** Folds in the latest on-chain mark between indexer polls. */
function withLiveMark(candles: SourceBar[], tf: Timeframe, mark: number, observedAt: number | null): SourceBar[] {
  if (!(mark > 0) || !observedAt) return candles
  const t = Math.floor(observedAt / (tf * 1000)) * tf
  const last = candles.findLast((candle) => !candle.unobserved)
  if (last && t < last.t) return candles
  const earlier = candles.filter((candle) => candle.t < t)
  if (last?.t === t && !last.ref) {
    return [...earlier, { ...last, h: Math.max(last.h, mark), l: Math.min(last.l, mark), c: mark }]
  }
  const open = last && !last.ref && t - last.t <= MAX_BRIDGED_INTERVALS * tf ? last.c : mark
  return [...earlier, makeCandle(t, mark, open)]
}

function reopenAfterGap(candle: Candle, priorClose: number): Candle {
  if (candle.ref || candle.o !== priorClose) return candle
  // The indexed open is the previous mark, which can also appear as an artificial wick.
  return { ...candle, o: candle.c, h: candle.h === priorClose ? candle.c : candle.h, l: candle.l === priorClose ? candle.c : candle.l }
}

export function chartBars(indexed: Candle[] | null, history: Point[], tf: Timeframe, mark: number, observedAt: number | null): ChartBar[] {
  const usingIndexer = !!indexed?.length
  const source = usingIndexer ? tagIndexerGaps(indexed) : candlesFromHistory(history, tf)
  const candles = withLiveMark(source, tf, mark, observedAt)
  const bars: ChartBar[] = []
  let last: Candle | undefined
  let pending: Candle[] = []
  const maxGap = MAX_BRIDGED_INTERVALS * tf

  for (const candle of candles) {
    if (candle.unobserved) {
      pending.push(candle)
      continue
    }
    if (last && candle.t - last.t > maxGap) {
      // Keep gaps on the time scale without creating prices. Limit the slots for a very old gap.
      for (let t = Math.max(last.t + tf, candle.t - MAX_BARS * tf); t < candle.t; t += tf) bars.push({ t })
      bars.push(usingIndexer ? reopenAfterGap(candle, last.c) : candle)
    } else {
      bars.push(...pending, candle)
    }
    pending = []
    last = candle
  }

  const tail = pending.at(-1)
  if (last && tail && tail.t - last.t <= maxGap) bars.push(...pending)
  return bars
}
