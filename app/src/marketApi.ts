import { useEffect, useState } from 'react'

import { API_BASE, deploymentConfigured, isMainnet } from './config'
import { market } from './markets'
import { getPhoenixCandles, getPhoenixMarketRows, getPhoenixMarkStale, getPhoenixStats, phoenixCandlePath, PhoenixError } from './phoenix'

export type Timeframe = 60 | 300 | 900 | 3600
export type Candle = { t: number; o: number; h: number; l: number; c: number; v: number; vb: number; vs: number; n: number; first?: number; ref?: true }
export type Via = 'order' | 'private-stop' | 'public-stop' | 'liquidation'
export type Trade = {
  t: number; sig: string; trader: string; owner: string | null; bot: string | null; side: 'buy' | 'sell'
  size: number; price: number; notional: number; pnl: number; via: Via; closes: boolean
}
export type Services = { relayer: number; keeper: number; bots: number; botCount: number; keeperChecks: number; indexer: number; now: number }
export type MarketStats = {
  mark: number | null; open24h: number | null; change24h: number | null; high24h: number | null; low24h: number | null
  volume24h: number; botVolume24h: number; trades24h: number; privateStopFills24h: number; liquidations24h: number
  openInterest: { long: number; short: number }; totalOpenInterest?: number | null; traders: number; activeTraders24h: number
  insurance: number | null; badDebt: number | null; indexedSince: number; services: Services
}

async function get<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, { signal })
  if (!response.ok) throw new Error(`${response.status}`)
  return response.json() as Promise<T>
}

/**
 * Polls one endpoint; keeps the last good value through errors so the UI never flickers to empty.
 * After errors it retries quickly until the first value arrives, then backs off (up to 4x the interval, at least
 * Phoenix's retry-after). It reports `error` only once
 * the last good value (or the start of polling) is older than STALE_AFTER_MS.
 */
const STALE_AFTER_MS = 30_000
function usePoll<T>(path: string | null, everyMs: number, request: (path: string, signal: AbortSignal) => Promise<T> = get): { data: T | null; error: boolean; at: number } {
  const [state, setState] = useState<{ data: T | null; error: boolean; at: number; path: string | null }>({ data: null, error: false, at: 0, path })
  useEffect(() => {
    if (!path || (!isMainnet && !deploymentConfigured)) return
    const controller = new AbortController()
    const started = Date.now()
    let timer: ReturnType<typeof setTimeout>
    let failures = 0
    let loaded = false
    const tick = async () => {
      let wait = everyMs
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8_000)])
        const data = await request(path, signal)
        if (controller.signal.aborted) return
        failures = 0
        loaded = true
        setState({ data, error: false, at: Date.now(), path })
      } catch (e) {
        if (controller.signal.aborted) return
        failures++
        const retryAfter = e instanceof PhoenixError ? e.retryAfterMs ?? 0 : 0
        // Nothing shown yet: retry soon. Otherwise back off gently; Phoenix's limits clear within seconds.
        wait = loaded
          ? Math.max(Math.min(everyMs * 4, everyMs * 2 ** (failures - 1)), retryAfter)
          : Math.max(Math.min(8_000, 1_000 * 2 ** (failures - 1)), retryAfter)
        setState((prev) => {
          const current = prev.path === path ? prev : { data: null, at: 0, path }
          return { ...current, error: Date.now() - (current.at || started) > STALE_AFTER_MS }
        })
      }
      timer = setTimeout(tick, document.hidden ? wait * 4 : wait)
    }
    void tick()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [path, everyMs, request])
  // A new path (timeframe switch) must not show the previous path's data.
  return state.path === path ? state : { data: null, error: false, at: 0 }
}

/** `?market=` for the market being traded (the trading subtree remounts on a switch). */
const q = () => `market=${encodeURIComponent(market().symbol)}`

export type MarkStatus = 'offline' | 'pending' | 'stale' | 'live'

export function useMarketStats() {
  const symbol = market().symbol
  const stats = usePoll<MarketStats>(isMainnet ? symbol : `/stats?${q()}`, 5_000, isMainnet ? getPhoenixStats : get)
  const freshness = usePoll(isMainnet ? symbol : null, 5_000, getPhoenixMarkStale)
  // Keep the last quote if the freshness endpoint is down, but don't label the feed live.
  const markStatus: MarkStatus = freshness.error ? 'offline' : freshness.data == null ? 'pending' : freshness.data ? 'stale' : 'live'
  return { ...stats, markStatus }
}

export function useTrades(limit = 80) {
  const poll = usePoll<{ trades: Trade[] }>(isMainnet ? null : `/trades?${q()}&limit=${limit}`, 3_000)
  return { trades: poll.data?.trades ?? null, error: poll.error }
}

export function useCandles(tf: Timeframe) {
  const path = isMainnet ? phoenixCandlePath(market().symbol, tf) : `/candles?${q()}&tf=${tf}&limit=400`
  const poll = usePoll<{ candles: Candle[] }>(path, tf === 60 ? 10_000 : 20_000, isMainnet ? getPhoenixCandles : get)
  return { candles: poll.data?.candles ?? null, error: poll.error, at: poll.at }
}

/** A service counts as live if it reported within `withinMs` of the API's own clock. */
export function serviceLive(services: Services | undefined, key: 'relayer' | 'keeper' | 'bots', withinMs: number) {
  return !!services && services[key] > 0 && services.now - services[key] < withinMs
}

export type MarketRow = {
  symbol: string; listed: boolean; mark: number | null; change24h: number | null; volume24h: number
  openInterest: { long: number; short: number }; totalOpenInterest?: number | null; trades24h: number
}
/** Every listed market's mark and 24h change, for the market picker. */
export function useMarketList(enabled: boolean) {
  const poll = usePoll<{ markets: MarketRow[] }>(enabled ? '/markets' : null, 10_000, isMainnet ? getPhoenixMarketRows : get)
  return { rows: poll.data?.markets ?? null, error: poll.error }
}
