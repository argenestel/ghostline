import { MICRO } from './config'
import type { Candle, MarketRow, MarketStats, Timeframe } from './marketApi'
import type { Kind, Market } from './markets'

const BASE = 'https://perp-api.phoenix.trade/v1'
const ETFS = new Set(['SPY', 'QQQ', 'TLT', 'SOXL', 'IWM', 'DIA', 'GLD', 'SLV', 'TQQQ', 'ARKK'])
const TIMEFRAMES: Record<Timeframe, string> = { 60: '1m', 300: '5m', 900: '15m', 3600: '1h' }

type Product = {
  symbol: string; marketStatus: string; tickSize: number; baseLotsDecimals: number
  makerFee: number; takerFee: number; leverageTiers: { maxLeverage: number }[]
  metadata: { name: string | null; assetClass: 'crypto' | 'equities' | 'commodities' | null; logoUri?: string | null }
}
type Quote = {
  symbol: string; mark_price: number | null; prev_day_mark_price: number | null
  day_volume_usd: number | null; open_interest: number | null
}
type Mark = { slot: number; markPrice: { price: number; slot: number } }
type MarkCandle = {
  time: number; markOpen: number; markHigh: number; markLow: number; markClose: number
  volumeQuote: number; tradeCount: number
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

async function get<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(`${BASE}${path}`, { signal })
  if (!response.ok) {
    const after = Number(response.headers.get('retry-after'))
    throw new PhoenixError(response.status, response.status === 429 ? (after > 0 ? after * 1000 : 2_000) : undefined)
  }
  return response.json() as Promise<T>
}

function marketKind(symbol: string, { assetClass, name }: Product['metadata']): Kind {
  switch (assetClass) {
    case 'crypto': return 'crypto'
    case 'equities': return ETFS.has(symbol) || /etf/i.test(name ?? '') ? 'etf' : 'stock'
    case 'commodities': return 'commodity'
    case null: return 'fx'
  }
}

export async function getPhoenixMarkets(signal: AbortSignal): Promise<Market[]> {
  const products = await get<Product[]>('/view/exchange/markets', signal)
  return products.filter((p) => p.marketStatus === 'active').map((p) => {
    const { symbol, metadata, baseLotsDecimals } = p
    const tickSize = p.tickSize * 10 ** baseLotsDecimals / MICRO
    return {
      symbol, ticker: symbol, label: `${symbol}-PERP`, name: metadata.name ?? symbol, kind: marketKind(symbol, metadata),
      logoUri: metadata.logoUri ?? undefined, phoenix: symbol, halfSpreadBps: 0, defaultSize: '',
      priceDecimals: Math.max(0, Math.round(-Math.log10(tickSize))), sizeDecimals: Math.max(0, baseLotsDecimals),
      specs: { tickSize, makerFee: p.makerFee, takerFee: p.takerFee, maxLeverage: p.leverageTiers[0]?.maxLeverage ?? null },
    }
  })
}

// One request for every market's stats, shared by the market bar and the picker (Phoenix rate-limits per IP).
let quotesCache: { at: number; request: Promise<{ markets: Quote[] }> } | null = null
const QUOTES_TTL_MS = 4_000
function latestQuotes(signal: AbortSignal): Promise<{ markets: Quote[] }> {
  if (!quotesCache || Date.now() - quotesCache.at > QUOTES_TTL_MS) {
    // Not tied to one caller's signal: other callers share the result.
    const request = get<{ markets: Quote[] }>('/markets/stats/latest', AbortSignal.timeout(8_000))
    quotesCache = { at: Date.now(), request }
    request.catch(() => { if (quotesCache?.request === request) quotesCache = null })
  }
  const shared = quotesCache.request
  return new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    shared.then(resolve, reject)
  })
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
  return slot - markPrice.slot > 150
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
    candles.set(t, { t, o: markOpen * MICRO, h: markHigh * MICRO, l: markLow * MICRO, c: markClose * MICRO, v: volumeQuote, vb: 0, vs: 0, n: tradeCount })
  }
  return { candles: [...candles.values()].sort((a, b) => a.t - b.t) }
}
