import type { UTCTimestamp } from 'lightweight-charts'
import { MICRO } from './config'
import type { Point } from './types'

const MAX_POINTS = 480

/**
 * Turn the sparse mark history into an even time grid (forward-filled), ending at the latest
 * observation. lightweight-charts spaces points by index, so without this a quiet hour and a busy
 * minute would look the same width.
 */
export function chartPoints(history: Point[], mark: number, observedAt: number | null): { time: UTCTimestamp; value: number }[] {
  const unique = new Map<number, number>()
  for (const point of history) {
    if (Number.isFinite(point.t) && point.t > 0 && Number.isFinite(point.price) && point.price > 0) {
      unique.set(Math.floor(point.t / 1000), point.price / MICRO)
    }
  }
  if (observedAt && mark > 0) unique.set(Math.floor(observedAt / 1000), mark / MICRO)
  const changes = [...unique].sort(([a], [b]) => a - b)
  if (changes.length < 2) return changes.map(([time, value]) => ({ time: time as UTCTimestamp, value }))

  const start = changes[0][0]
  const end = changes[changes.length - 1][0]
  const step = Math.max(1, Math.ceil((end - start) / MAX_POINTS))
  const out: { time: UTCTimestamp; value: number }[] = []
  let i = 0
  let value = changes[0][1]
  for (let t = start; t <= end; t += step) {
    while (i < changes.length && changes[i][0] <= t) value = changes[i++][1]
    out.push({ time: t as UTCTimestamp, value })
  }
  if (out[out.length - 1].time !== end) out.push({ time: end as UTCTimestamp, value: changes[changes.length - 1][1] })
  return out
}
