import { useSyncExternalStore } from 'react'
import list from './markets.json'
import { isMainnet } from './config'
import { getPhoenixMarkets, PhoenixError } from './phoenix'

/**
 * Listed venue markets and the one being traded. The choice lives in `?market=` (shareable) and
 * localStorage; the app remounts its trading subtree on a switch, so per-market state never leaks.
 */
export type Kind = 'crypto' | 'stock' | 'etf' | 'commodity' | 'fx' | 'other'
export type Market = {
  /** Venue symbol (also the market PDA seed on devnet). */
  symbol: string
  /** Base asset as shown, e.g. BTC. */
  ticker: string
  name: string
  kind: Kind
  halfSpreadBps: number
  /** Decimals shown for prices and sizes. */
  priceDecimals: number
  sizeDecimals: number
  defaultSize: string
  /** Phoenix perps market whose mark the devnet relayer posts. */
  phoenix: string
  /** Display name, e.g. BTC-PERP. */
  label: string
  logoUri?: string
  /** Public market specifications. Tick size is in USD; fees are fractions of notional. */
  specs?: { tickSize: number; makerFee: number; takerFee: number; maxLeverage: number | null }
}

export const MARKETS: Market[] = (list.markets as (Omit<Market, 'label' | 'kind'> & { kind: string })[])
  .map((m) => ({ ...m, kind: m.kind as Kind, label: `${m.ticker}-PERP` }))
let offered = isMainnet ? [] : MARKETS
export let DEFAULT_MARKET = MARKETS[0]
export const KIND_LABEL: Record<Kind, string> = { crypto: 'Crypto', stock: 'Stocks', etf: 'ETFs', commodity: 'Commodities', fx: 'FX', other: 'Other' }
/** Market hours shown for markets whose price feed pauses. */
export const SESSION_NOTE: Partial<Record<Kind, string>> = {
  stock: 'US equity hours, including extended sessions on weekdays.',
  etf: 'US equity hours, including extended sessions on weekdays.',
  commodity: 'Trades nearly 24 hours on weekdays, with a short daily break.',
  fx: 'Trades 24 hours on weekdays.',
}
/** Where the devnet mark comes from, for tooltips. */
export const feedSource = (m = current) => `The ${m.phoenix} mark from Phoenix perps, posted on-chain by the devnet price relayer.`

const STORAGE_KEY = 'shroud:market'
const find = (symbol: string | null | undefined) => offered.find((m) => m.symbol === symbol || m.label === symbol || m.ticker === symbol)

function initial(): Market {
  const fromUrl = new URLSearchParams(window.location.search).get('market')
  let stored: string | null = null
  try { stored = localStorage.getItem(STORAGE_KEY) } catch { /* private mode */ }
  return find(fromUrl) ?? find(stored) ?? DEFAULT_MARKET
}

let current = isMainnet ? DEFAULT_MARKET : initial()
let catalogRequest: Promise<void> | undefined

/** Load the public catalog once, before mounting the mainnet terminal. */
const CATALOG_KEY = 'shroud:phoenix-catalog:v2'
const CATALOG_MAX_AGE_MS = 7 * 24 * 3_600_000

function applyCatalog(markets: Market[]) {
  offered = markets
  DEFAULT_MARKET = markets.find((m) => m.symbol === 'SOL') ?? markets[0]
  current = initial()
}

async function fetchCatalog(): Promise<Market[]> {
  // Phoenix rate-limits per IP: retry a few times, honouring retry-after.
  for (let attempt = 0; ; attempt++) {
    try {
      const markets = await getPhoenixMarkets(AbortSignal.timeout(6_000))
      if (!markets.length) throw new Error('No active Phoenix markets')
      try { localStorage.setItem(CATALOG_KEY, JSON.stringify({ at: Date.now(), markets })) } catch { /* storage full or private mode */ }
      return markets
    } catch (e) {
      if (attempt >= 3) throw e
      const wait = e instanceof PhoenixError && e.retryAfterMs ? Math.max(e.retryAfterMs, 1_000 * 2 ** attempt) : 1_000 * 2 ** attempt
      await new Promise((resolve) => setTimeout(resolve, wait))
    }
  }
}

/**
 * Loads the Phoenix market list. A cached list (under a week old) is used at once and refreshed in the
 * background for the next visit; without one, the first load retries before giving up.
 */
export function loadMarkets(): Promise<void> {
  if (!isMainnet) return Promise.resolve()
  return catalogRequest ??= (async () => {
    let cached: Market[] | null = null
    try {
      const saved = JSON.parse(localStorage.getItem(CATALOG_KEY) ?? 'null') as { at: number; markets: Market[] } | null
      if (saved && Date.now() - saved.at < CATALOG_MAX_AGE_MS && saved.markets.length) cached = saved.markets
    } catch { /* unreadable cache */ }
    if (cached) {
      applyCatalog(cached)
      void fetchCatalog().catch(() => { /* keep the cached list */ })
      return
    }
    applyCatalog(await fetchCatalog())
  })().catch((error) => {
    catalogRequest = undefined
    throw error
  })
}

const listeners = new Set<() => void>()

/** The market being traded. Safe to call anywhere: the trading subtree remounts when it changes. */
export const market = () => current

export function selectMarket(symbol: string) {
  const next = find(symbol)
  if (!next || next === current) return
  current = next
  try { localStorage.setItem(STORAGE_KEY, next.symbol) } catch { /* private mode */ }
  const url = new URL(window.location.href)
  if (next === DEFAULT_MARKET) url.searchParams.delete('market')
  else url.searchParams.set('market', next.ticker)
  window.history.replaceState(window.history.state, '', url)
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
export function useMarket(): Market {
  return useSyncExternalStore(subscribe, market)
}
export const offeredMarkets = () => offered

/** Venue lots per unit of the base asset (1 lot = 0.001 unit) — the same in every market. */
export const LOTS_PER_UNIT = 1_000

/** Size in base units from lots, at the market's precision. */
export const fmtSize = (lots: number, m = current) =>
  (lots / LOTS_PER_UNIT).toLocaleString('en-US', { maximumFractionDigits: Math.max(m.sizeDecimals, 3) })
/** Size with its unit, e.g. "0.250 BTC". */
export const fmtSizeUnit = (lots: number, m = current) => `${fmtSize(lots, m)} ${m.ticker}`
/** A price in micro-USD at the market's precision, e.g. "$97,215" or "$1.17342". */
export const fmtPrice = (micro: number | bigint, m = current) => '$' + (Number(micro) / 1e6)
  .toLocaleString('en-US', { minimumFractionDigits: m.priceDecimals, maximumFractionDigits: m.priceDecimals })
