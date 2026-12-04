import { MICRO } from './config'
import type { Candle, MarketRow, MarketStats, Timeframe } from './marketApi'
import type { Kind, Market } from './markets'

const BASE = 'https://perp-api.phoenix.trade/v1'
const ETFS = new Set(['SPY', 'QQQ', 'TLT', 'SOXL', 'IWM', 'DIA', 'GLD', 'SLV', 'TQQQ', 'ARKK'])
const CURRENCIES = new Set(['USD', 'EUR', 'JPY', 'GBP', 'CHF', 'AUD', 'CAD', 'NZD', 'CNY', 'HKD', 'SGD', 'NOK', 'SEK', 'DKK', 'MXN', 'ZAR'])
const TIMEFRAMES: Record<Timeframe, string> = { 60: '1m', 300: '5m', 900: '15m', 3600: '1h' }

type Metadata = { name?: string | null; assetClass?: string | null; logoUri?: string | null }
type Product = {
  symbol: string; marketStatus: string; tickSize: number; baseLotsDecimals: number
  makerFee: number; takerFee: number; leverageTiers: { maxLeverage: number }[]
  metadata?: Metadata | null
}
type Quote = {
  symbol: string; mark_price: number | null; prev_day_mark_price: number | null
  day_volume_usd: number | null; open_interest: number | null
}
type Mark = { slot: number; markPrice?: { price: number; slot: number } | null }
type MarkCandle = {
  time: number; markOpen: number; markHigh: number; markLow: number; markClose: number
  volumeQuote?: number | null; tradeCount?: number | null
}

/** A Phoenix error; `retryAfterMs` is set when Phoenix rate-limits (HTTP 429). */
export class PhoenixError extends Error {
  readonly status: number
  readonly retryAfterMs?: number
  constructor(status: number, retryAfterMs?: number) {
    super(`Phoenix: ${status}`)
    this.status = status
    this.retryAfterMs = retryAfterMs
  }
}

let cooldownUntil = 0

function untilAborted<T>(request: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason)
    if (signal.aborted) abort()
    else signal.addEventListener('abort', abort, { once: true })
    void request.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

async function waitForCooldown(signal: AbortSignal) {
  // A concurrent request may extend the cooldown while we're waiting.
  for (let remaining = cooldownUntil - Date.now(); remaining > 0; remaining = cooldownUntil - Date.now()) {
    signal.throwIfAborted()
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await untilAborted(new Promise<void>((resolve) => {
        timer = setTimeout(resolve, Math.min(remaining, 2 ** 31 - 201) + Math.random() * 200)
      }), signal)
    } finally {
      clearTimeout(timer)
    }
  }
}

function retryAfterMs(header: string | null, now: number) {
  if (!header?.trim()) return 2_000
  const seconds = Number(header)
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1_000
  const date = Date.parse(header)
  return Number.isFinite(date) ? Math.max(0, date - now) : 2_000
}

async function get<T>(path: string, signal: AbortSignal): Promise<T> {
  if (cooldownUntil > Date.now()) await waitForCooldown(signal)
  signal.throwIfAborted()
  const response = await fetch(`${BASE}${path}`, { signal })
  if (response.status === 429) {
    const now = Date.now()
    const wait = retryAfterMs(response.headers.get('retry-after'), now)
    cooldownUntil = Math.max(cooldownUntil, now + wait)
    throw new PhoenixError(429, wait)
  }
  if (!response.ok) throw new PhoenixError(response.status)
  return response.json() as Promise<T>
}

function marketKind(symbol: string, { assetClass, name }: Metadata): Kind {
  switch (assetClass) {
    case 'crypto': return 'crypto'
    case 'equities': return ETFS.has(symbol) || /\betf\b/i.test(name ?? '') ? 'etf' : 'stock'
    case 'commodities': return 'commodity'
    case null: return CURRENCIES.has(symbol.slice(0, 3)) && CURRENCIES.has(symbol.slice(3)) ? 'fx' : 'other'
    default: return 'other'
  }
}

function tickDecimals(tick: number, baseLotsDecimals: number) {
  // Phoenix ticks are integers, scaled by 10^(baseLotsDecimals - 6) in USD.
  let decimals = 6 - baseLotsDecimals
  while (decimals > 0 && tick > 0 && tick % 10 === 0) {
    tick /= 10
    decimals--
  }
  return Math.min(20, Math.max(0, decimals))
}

export async function getPhoenixMarkets(signal: AbortSignal): Promise<Market[]> {
  const products = await get<Product[]>('/view/exchange/markets', signal)
  return products.filter((p) => p.marketStatus === 'active').map((p) => {
    const { symbol, baseLotsDecimals } = p
    const metadata = p.metadata ?? {}
    const tickSize = p.tickSize * 10 ** baseLotsDecimals / MICRO
    return {
      symbol, ticker: symbol, label: `${symbol}-PERP`, name: metadata.name ?? symbol, kind: marketKind(symbol, metadata),
      logoUri: metadata.logoUri ?? undefined, phoenix: symbol, halfSpreadBps: 0, defaultSize: '',
      priceDecimals: tickDecimals(p.tickSize, baseLotsDecimals), sizeDecimals: Math.max(0, baseLotsDecimals),
      specs: { tickSize, makerFee: p.makerFee, takerFee: p.takerFee, maxLeverage: p.leverageTiers[0]?.maxLeverage ?? null },
    }
  })
}

// One request for every market's stats, shared by the market bar and the picker (Phoenix rate-limits per IP).
type Quotes = { markets: Quote[] }
let quotesCache: { completedAt: number | null; request: Promise<Quotes> } | null = null
let lastVolumes: ReadonlyMap<string, number> = new Map()
const QUOTES_TTL_MS = 5_000

/** A snapshot for ordering the picker on open, even before it starts polling. */
export const phoenixVolumes = () => lastVolumes

async function latestQuotes(signal: AbortSignal): Promise<Quotes> {
  signal.throwIfAborted()
  const completedAt = quotesCache?.completedAt
  if (!quotesCache || (completedAt != null && Date.now() - completedAt >= QUOTES_TTL_MS)) {
    // Not tied to one caller's signal: other callers share the result, including in-flight requests.
    const entry = {
      completedAt: null as number | null,
      request: get<Quotes>('/markets/stats/latest', AbortSignal.timeout(8_000)),
    }
    quotesCache = entry
    void entry.request.then(({ markets }) => {
      lastVolumes = new Map(markets.map((quote) => [quote.symbol, quote.day_volume_usd ?? 0]))
      entry.completedAt = Date.now()
    }).catch(() => { if (quotesCache === entry) quotesCache = null })
  }
  return untilAborted(quotesCache.request, signal)
}
const microPrice = (usd: number | null) => usd != null && usd > 0 ? usd * MICRO : null

function quoteValues(quote: Quote) {
  const mark = microPrice(quote.mark_price)
  const open24h = microPrice(quote.prev_day_mark_price)
  return {
    mark, open24h, change24h: mark != null && open24h != null ? (mark - open24h) / open24h : null,
    volume24h: quote.day_volume_usd ?? 0, openInterest: { long: 0, short: 0 },
    totalOpenInterest: quote.open_interest, trades24h: 0,
  }
}

export async function getPhoenixStats(symbol: string, signal: AbortSignal): Promise<MarketStats> {
  const { markets } = await latestQuotes(signal)
  const quote = markets.find((row) => row.symbol === symbol)
  if (!quote) throw new Error('Phoenix market statistics unavailable')
  return {
    ...quoteValues(quote), high24h: null, low24h: null, botVolume24h: 0, privateStopFills24h: 0, liquidations24h: 0,
    traders: 0, activeTraders24h: 0, insurance: null, badDebt: null, indexedSince: 0,
    services: { relayer: 0, keeper: 0, bots: 0, botCount: 0, keeperChecks: 0, indexer: 0, now: 0 },
  }
}

export async function getPhoenixMarkStale(symbol: string, signal: AbortSignal): Promise<boolean> {
  const { slot, markPrice } = await get<Mark>(`/market/${encodeURIComponent(symbol)}/mark-price`, signal)
  return !markPrice || slot - markPrice.slot > 150
}

export async function getPhoenixMarketRows(_key: string, signal: AbortSignal): Promise<{ markets: MarketRow[] }> {
  const { markets } = await latestQuotes(signal)
  return { markets: markets.map((quote) => ({ symbol: quote.symbol, listed: true, ...quoteValues(quote) })) }
}

export const phoenixCandlePath = (symbol: string, tf: Timeframe) =>
  `/candles/${encodeURIComponent(symbol)}?timeframe=${TIMEFRAMES[tf]}&limit=400`

export async function getPhoenixCandles(path: string, signal: AbortSignal): Promise<{ candles: Candle[] }> {
  const rows = await get<MarkCandle[]>(path, signal)
  const candles = new Map<number, Candle>()
  for (const row of rows) {
    const { time, markOpen, markHigh, markLow, markClose, volumeQuote, tradeCount } = row
    if (![time, markOpen, markHigh, markLow, markClose].every((value) => Number.isFinite(value) && value > 0)) continue
    const t = Math.floor(time / 1000)
    // Keep fractional micro-USD for markets whose tick is smaller than $0.000001.
    candles.set(t, { t, o: markOpen * MICRO, h: markHigh * MICRO, l: markLow * MICRO, c: markClose * MICRO, v: volumeQuote ?? 0, vb: 0, vs: 0, n: tradeCount ?? 0 })
  }
  return { candles: [...candles.values()].sort((a, b) => a.t - b.t) }
}
