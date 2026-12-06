import { useEffect, useState } from 'react'

import { API_BASE, deploymentConfigured } from './deployment'
import { market } from './markets'

export type Timeframe = 60 | 300 | 900 | 3600 | 14400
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
  openInterest: { long: number; short: number }; traders: number; activeTraders24h: number
  insurance: number | null; badDebt: number | null; indexedSince: number; services: Services
}

async function get<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, { signal })
  if (!response.ok) throw new Error(`${response.status}`)
  return response.json() as Promise<T>
}

/** Polls one endpoint; keeps the last good value through errors so the UI never flickers to empty. */
function usePoll<T>(path: string | null, everyMs: number): { data: T | null; error: boolean; at: number } {
  const [state, setState] = useState<{ data: T | null; error: boolean; at: number; path: string | null }>({ data: null, error: false, at: 0, path })
  useEffect(() => {
    if (!path || !deploymentConfigured) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    const tick = async () => {
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8_000)])
        const data = await get<T>(path, signal)
        if (controller.signal.aborted) return
        setState({ data, error: false, at: Date.now(), path })
      } catch {
        if (controller.signal.aborted) return
        setState((prev) => prev.path === path
          ? { ...prev, error: true }
          : { data: null, error: true, at: 0, path })
      }
      timer = setTimeout(tick, document.hidden ? everyMs * 4 : everyMs)
    }
    void tick()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [path, everyMs])
  // A new path (timeframe switch) must not show the previous path's data.
  return state.path === path ? state : { data: null, error: false, at: 0 }
}

/** `?market=` for the market being traded (the trading subtree remounts on a switch). */
const q = () => `market=${encodeURIComponent(market().symbol)}`

export function useMarketStats() {
  return usePoll<MarketStats>(`/stats?${q()}`, 5_000)
}

export function useTrades(limit = 80) {
  const poll = usePoll<{ trades: Trade[] }>(`/trades?${q()}&limit=${limit}`, 3_000)
  return { trades: poll.data?.trades ?? null, error: poll.error }
}

export type HiddenKind = 'order' | 'open' | 'deposit' | 'withdraw' | 'claim'
/** One Shroud Dark transaction: only that it happened, when, and what kind. Market, side and size are ciphertext. */
export type HiddenEvent = { t: number; sig: string; kind: HiddenKind; bot: boolean }
export type HiddenActivity = {
  note?: string; activity: HiddenEvent[]; tvl: number | null; accounts: number | null
  orders24h: number; orders7d: number; opens7d: number; deposits7d: number; withdrawals7d: number
  daily: { day: number; orders: number }[]
}
/** The API's page cap; the tape and the book ask for the same page so the browser can share the cached response. */
export const HIDDEN_PAGE = 200
/** Venue-wide Shroud Dark activity (the same for every market). Null until it answers, or when the operator lacks it. */
export function useHiddenActivity(limit = HIDDEN_PAGE) {
  const poll = usePoll<HiddenActivity>(`/hidden?limit=${limit}`, 5_000)
  const activity = Array.isArray(poll.data?.activity) ? poll.data.activity : null
  return { activity, summary: activity ? poll.data : null, error: poll.error, at: poll.at }
}

export type WalletFill = Omit<Trade, 'pnl'> & { id: string; market: string | null; fee: number | null; pnl: number | null; closedSize?: number }
export function useWalletFills(wallet: string | undefined, symbol: string) {
  const poll = usePoll<{ trades: WalletFill[] }>(wallet ? `/trades?trader=${encodeURIComponent(wallet)}&market=${encodeURIComponent(symbol)}&limit=150` : null, 5_000)
  const fills = poll.data?.trades ?? null
  // Indexers that predate the wallet endpoint can return the entire market's public tape.
  const wrongWallet = fills?.some((fill) => !fill.id || (fill.owner !== wallet && fill.trader !== wallet))
  return { fills: wrongWallet ? null : fills, error: poll.error || !!wrongWallet }
}

export type Degraded = { component: 'feed' | 'keeper' | 'indexer' | 'rpc'; market?: string; reason: string }
export function useHealth(enabled: boolean) {
  return usePoll<{ degraded?: Degraded[]; markAgeMs?: Record<string, number | null> }>(enabled ? '/health' : null, 10_000)
}

export type FunnelDay = { date: string; visit: number; connect: number; funded: number; first_trade: number; day2: number; day2Eligible: number }
export type FunnelError = { message: string; source: string; count: number; firstSeen: string; lastSeen: string }
export function useFunnel(enabled: boolean) {
  return usePoll<{ funnel: FunnelDay[]; errors: FunnelError[] }>(enabled ? '/funnel?days=14' : null, 30_000)
}

export function useCandles(tf: Timeframe) {
  const poll = usePoll<{ tf: number; candles: Candle[] }>(`/candles?${q()}&tf=${tf}&limit=400`, tf === 60 ? 10_000 : 20_000)
  const candles = poll.data?.tf === tf ? poll.data?.candles ?? null : null
  return { candles, error: poll.error || (!!poll.data && !candles), at: poll.at }
}

/** A service counts as live if it reported within `withinMs` of the API's own clock. */
export function serviceLive(services: Services | undefined, key: 'relayer' | 'keeper' | 'bots', withinMs: number) {
  return !!services && services[key] > 0 && services.now - services[key] < withinMs
}

export type MarketRow = {
  symbol: string; listed: boolean; mark: number | null; change24h: number | null; volume24h: number
  openInterest: { long: number; short: number }; trades24h: number; halfSpreadBps?: number | null
}
/** Every listed market's mark and 24h change, for the market picker. */
export function useMarketList(enabled: boolean) {
  const poll = usePoll<{ markets: MarketRow[] }>(enabled ? '/markets' : null, 10_000)
  const rows = poll.data?.markets
  return { rows: Array.isArray(rows) ? rows : null, error: poll.error }
}
