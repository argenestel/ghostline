import { createElement, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { LAMPORTS_PER_SOL, SystemProgram, Transaction, type TransactionInstruction } from '@solana/web3.js'
import { useAnchorWallet, useWallet } from '@solana/wallet-adapter-react'
import { notifications, transactionLink } from '../notifications'
import { connection, loadKeeperKey, makeKeeperProvider, makeWalletProvider, readonlyProvider } from '../wallet'
import { ataOf, FAUCET_AMOUNT, marketPda, Venue, liqPrice, type MarketState, type NativeStopState, type TraderState } from '../venue'
import { Ghost, loadReceipt, forgetReceipt, discardLegacyReceipts, fireExpired, configPda, boundCompDef, hex, type GhostStopState, type ProofState } from '../ghost'
import { loadArcium } from '../arcium'
import { API_BASE, deploymentConfigured, isDevnet, LOTS_PER_UNIT, MICRO, ORDER_SOL_MIN, solFeeReason, units } from '../config'
import { appendHistory, loadHistory, mergeHistory, saveHistory, seedHistory, seedReference } from '../history'
import { errText, money, transactionError } from '../format'
import type { Tab } from '../types'
import { fmtPrice as px, fmtSizeUnit } from '../markets'
import { market as currentMarket, offeredMarkets } from '../markets'
import { partialCloseLots, projectOrder, projectReverse, quote, type PositionAction } from '../orderMath'
import { trackFills, trackWalletStep } from '../analytics'
import { tradeMode } from '../tradeMode'
import { addPendingFill } from '../pendingFills'
import { submitReferral } from '../growth'
import { useOneClick } from './useOneClick'

const listed = offeredMarkets().map((instrument) => ({ instrument, address: marketPda(instrument.symbol) }))
type PublicMarket = { instrument: ReturnType<typeof currentMarket>; address: string; market: MarketState | null; stale: boolean }
type StopChange = { kind: 'arming'; price: number; isTp: boolean; ctHash: string } | { kind: 'canceling' }
type PendingPosition = { trader?: TraderState; stop?: StopChange; expires: number }
type TransactionOptions = { quiet?: boolean; keeper?: boolean; fill?: {
  market: string; confirm?: (signature: string) => Promise<boolean>; details?: (signature: string) => Promise<string | undefined>
} }
export type MarketAccount = Omit<PublicMarket, 'address'> & { venue: Venue; ghost: Ghost; trader: TraderState | null; stop: GhostStopState | null; walletTokens: number; pending?: PendingPosition }
const isLive = (stop: GhostStopState | null) => !!stop && LIVE.includes(stop.status)
export const hasLiveStop = (row: MarketAccount) => row.pending?.stop ? row.pending.stop.kind === 'arming' : isLive(row.stop)
const pendingStopAt = (pending: PendingPosition, stop: GhostStopState | null, now: number) => {
  const change = pending.stop
  if (!change || now >= pending.expires) return
  // A confirmed arm supersedes any intermediate stop account, including a canceled one.
  if (change.kind === 'arming') return !stop || hex(stop.ctHash) !== change.ctHash ? change : undefined
  return isLive(stop) ? change : undefined
}

export const positionActionReason = (row: MarketAccount, action: PositionAction, slip: number, balance: number | null, busy: string | null) => {
  const { trader, market } = row
  if (busy) return 'Transaction pending.'
  const feeReason = solFeeReason(balance)
  if (feeReason) return feeReason
  if (!trader?.baseLots) return 'No open position.'
  if (!market || row.stale) return 'Wait for a current mark.'
  if (market.halfSpreadBps > slip) return 'Slippage limit is smaller than the quoted spread.'
  if (action === 'reverse' && !projectReverse(trader, market.mark, market.halfSpreadBps).hasMargin) return 'Insufficient initial margin to reverse after spread.'
  return ''
}
export const closeLabel = (row: MarketAccount, lots: number) => `Close ${fmtSizeUnit(lots, row.instrument)} (≈${Number((100 * lots / Math.abs(row.trader?.baseLots ?? 1)).toFixed(1))}%)`
const staleAt = (market: MarketState, slot: number) => !market.mark || slot < market.markSlot || slot - market.markSlot > market.maxStalenessSlots

/** Devnet trading bots, published by the operator so the app can label them. */
export type BotInfo = { owner: string; trader: string; name: string; strategy: string }

export const LIVE = [1, 2, 3]
export const KEEPER_MIN = 0.005
export const KEEPER_ACTION_MIN = 0.0002
export const KEEPER_TOPUP = 0.02
const SCAN_SOURCES = ['traders', 'privateStops', 'natives', 'proofs'] as const
const KEEPER_RETRY_MIN_MS = 15_000
const KEEPER_RETRY_MAX_MS = 300_000
const KEEPER_ACTIONS = ['check', 'execute', 'retire'] as const
type KeeperAction = typeof KEEPER_ACTIONS[number]
type KeeperRetry = { delay: number; retryAt: number }

const keeperStopKey = (stop: GhostStopState) => `${stop.address.toBase58()}:${stop.createdSlot}:${hex(stop.ctHash)}`

function recordKeeperFailure(retries: Map<string, KeeperRetry>, key: string) {
  const previous = retries.get(key)
  const delay = previous ? Math.min(previous.delay * 2, KEEPER_RETRY_MAX_MS) : KEEPER_RETRY_MIN_MS
  retries.set(key, { delay, retryAt: Date.now() + delay })
}

export function useShroudEngine() {
  const [keeperKey] = useState(() => isDevnet ? loadKeeperKey() : null)
  const anchorWallet = useAnchorWallet()
  const { wallet, disconnect, connecting } = useWallet()
  const mode = anchorWallet ? 'wallet' as const : 'readonly' as const
  const owner = anchorWallet?.publicKey ?? null
  const provider = useMemo(() => anchorWallet ? makeWalletProvider(anchorWallet) : readonlyProvider, [anchorWallet])
  const keeperProvider = useMemo(() => isDevnet && owner && keeperKey ? makeKeeperProvider(keeperKey) : provider, [keeperKey, owner, provider])
  const venue = useMemo(() => new Venue(provider), [provider])
  const ghost = useMemo(() => new Ghost(provider, venue, keeperProvider), [provider, venue, keeperProvider])

  const [tab, setTab] = useState<Tab>('positions')
  const [polledBalance, setBalance] = useState<number | null>(null)
  const [balanceOwner, setBalanceOwner] = useState<string | null>(null)
  const [keeperBal, setKeeperBal] = useState(0)
  const [market, setMarket] = useState<MarketState | null | undefined>()
  const [marketObservedAt, setMarketObservedAt] = useState<number | null>(null)
  const [config, setConfig] = useState<ReturnType<Ghost['decodeConfig']>>(null)
  const [configured, setConfigured] = useState<boolean | null>(null)
  const clients = useMemo(() => listed.map(({ instrument, address }) => {
    const local = address.equals(venue.market)
    const client = local ? venue : new Venue(provider, address)
    return { instrument, venue: client, ghost: local ? ghost : new Ghost(provider, client, keeperProvider) }
  }), [venue, ghost, provider, keeperProvider])
  const [snapshot, setSnapshot] = useState<{ wallet: string; accounts: MarketAccount[] }>()
  const [publicMarkets, setPublicMarkets] = useState<PublicMarket[]>([])
  const [optimistic, setOptimistic] = useState<Record<string, PendingPosition>>({})
  const ownerKey = owner?.toBase58() ?? null
  const polledAccounts = snapshot?.wallet === ownerKey ? snapshot.accounts : []
  const observedStop = polledAccounts.find((row) => row.venue.market.equals(venue.market))?.stop ?? null
  const [traders, setTraders] = useState<TraderState[]>([])
  const [natives, setNatives] = useState<NativeStopState[]>([])
  const [privateStops, setPrivateStops] = useState<GhostStopState[]>([])
  const [proofs, setProofs] = useState<ProofState[]>([])
  const [proofRefreshing, setProofRefreshing] = useState(false)
  const [bots, setBots] = useState<Map<string, BotInfo>>(new Map())
  const [botsReady, setBotsReady] = useState(!isDevnet)
  const [scanned, setScanned] = useState({ traders: false, privateStops: false, natives: false, proofs: false })
  // Market-wide scans whose last attempt failed (shown as "retrying" until one succeeds).
  const [scanErrors, setScanErrors] = useState({ traders: false, privateStops: false, natives: false, proofs: false })
  const [history, setHistory] = useState(loadHistory)
  const [rpcErr, setRpcErr] = useState<string | null>(null)
  const [slot, setSlot] = useState(0)
  const [busy, setBusy] = useState<string | null>(null)
  const [keeperWorking, setKeeperWorking] = useState(false)
  const [keeperOn, setKeeperOn] = useState(true)
  const [pendingAt, setPendingAt] = useState<number | null>(null)
  const [now, setNow] = useState(Date.now)
  const utcDay = new Date(now).toISOString().slice(0, 10)
  useEffect(() => {
    if (ownerKey && deploymentConfigured) trackWalletStep('connect', tradeMode() === 'hidden' ? undefined : currentMarket().symbol, ownerKey, utcDay)
    if (ownerKey && deploymentConfigured) submitReferral(ownerKey)
  }, [ownerKey, utcDay])
  useEffect(() => {
    if (!isDevnet || !snapshot || snapshot.wallet !== ownerKey) return
    const funded = snapshot.accounts.find((row) => (row.trader?.collateral ?? 0) > 0)
    if (funded) trackWalletStep('funded', funded.instrument.symbol, snapshot.wallet, utcDay)
    // The venue's trade counter includes order, stop and liquidation fills.
    trackFills(snapshot.wallet, new Map(snapshot.accounts.map(({ instrument, trader }) =>
      [instrument.symbol, trader?.trades ?? 0])))
  }, [snapshot, ownerKey, utcDay])
  const marketAccounts = polledAccounts.map((row) => {
    const stored = optimistic[row.venue.trader.toBase58()]
    if (!stored) return row
    const trader = now < stored.expires && stored.trader && (!row.trader || row.trader.sequence < stored.trader.sequence) ? stored.trader : undefined
    const stop = pendingStopAt(stored, row.stop, now)
    if (!trader && !stop) return row
    return { ...row, trader: trader ?? row.trader, stop: stop?.kind === 'canceling' ? null : row.stop, pending: { trader, stop, expires: stored.expires } }
  })
  const positions = marketAccounts.flatMap((row) => row.trader?.baseLots ? [{ ...row, trader: row.trader }] : [])
  const here = marketAccounts.find((row) => row.venue.market.equals(venue.market))
  const me = here?.trader ?? null
  const stop = here?.stop ?? null
  const pendingStop = here?.pending?.stop
  const balance = owner && balanceOwner === owner.toBase58() ? polledBalance : null

  const busyRef = useRef(false)
  const keeperBusy = useRef(false)
  const refresh = useRef<(() => void) | null>(null)
  const scanTick = useRef(0)
  const scanSource = useRef(0)
  const completedScans = useRef(new Set<typeof SCAN_SOURCES[number]>())
  const proofRefreshPending = useRef(false)
  const previousStop = useRef<GhostStopState | null>(null)
  const requested = useRef<{ key: string; at: number } | null>(null)
  const keeperRetries = useRef(new Map<string, KeeperRetry>())
  const lastMarkSlot = useRef<number | null>(null)
  const collateralMints = useRef(new Map<string, MarketState['mint']>())

  useEffect(() => {
    if (!deploymentConfigured) return
    let disposed = false
    let firstPoll = true
    let failures = 0
    let lastObservedStop: GhostStopState | null = null
    let polling = false
    let queuedPoll = false
    let scanning = false
    let targetedScan = false
    let lastAppliedSlot = 0
    requested.current = null
    previousStop.current = null
    discardLegacyReceipts()

    const scan = async () => {
      const hash = window.location.hash
      // The leaderboard fetches a global snapshot instead of scanning the active market twice.
      if (disposed || document.hidden || scanning || (hash === '#leaderboard' && !targetedScan && !proofRefreshPending.current)) return
      scanning = true
      const refreshProofs = proofRefreshPending.current
      const targeted = targetedScan
      if (!refreshProofs) targetedScan = false
      proofRefreshPending.current = false
      // At most two at once (public RPCs rate-limit getProgramAccounts). Prioritize the open page.
      const first: (typeof SCAN_SOURCES[number])[] = /^#proof/.test(hash) ? ['proofs'] : ['traders']
      const sources: (typeof SCAN_SOURCES[number])[] = refreshProofs ? ['proofs']
        : targeted ? ['traders', 'privateStops']
        : completedScans.current.size < SCAN_SOURCES.length
          ? [...first, ...SCAN_SOURCES.filter((source) => !first.includes(source))].filter((source) => !completedScans.current.has(source)).slice(0, 2)
          : [SCAN_SOURCES[scanSource.current++ % SCAN_SOURCES.length]]
      let retryRefresh = false
      try {
        // These scans are market-wide and remain valid if the selected wallet changes.
        const results = await Promise.allSettled(sources.map(async (source) => {
          if (source === 'traders') { const rows = await venue.fetchAllTraders(); if (!disposed) setTraders(rows) }
          else if (source === 'privateStops') { const rows = await ghost.fetchAllStops(); if (!disposed) setPrivateStops(rows) }
          else if (source === 'natives') { const rows = await venue.fetchAllNativeStops(); if (!disposed) setNatives(rows) }
          else { const rows = await ghost.fetchAllProofs(); if (!disposed) setProofs(rows) }
        }))
        if (disposed) return
        results.forEach((result, index) => {
          const source = sources[index]
          const failed = result.status === 'rejected'
          if (!failed) {
            completedScans.current.add(source)
            setScanned((state) => state[source] ? state : { ...state, [source]: true })
          }
          setScanErrors((state) => state[source] === failed ? state : { ...state, [source]: failed })
        })
        // Retry an execution refresh on the next poll, not in a tight loop.
        if (refreshProofs) {
          if (results[0].status === 'rejected') retryRefresh = true
          else if (!proofRefreshPending.current) setProofRefreshing(false)
        }
      } finally {
        scanning = false
        if (!disposed) {
          // Retry failed proof scans on a later tick, without starving a queued trade refresh.
          if (targetedScan) void scan()
          else if (!retryRefresh && proofRefreshPending.current) void scan()
          if (retryRefresh) proofRefreshPending.current = true
        }
      }
    }

    const poll = async (urgent = false) => {
      if (disposed || (!urgent && document.hidden)) return
      if (polling) { queuedPoll ||= urgent; return }
      polling = true
      try {
        const walletAccounts = owner ? [owner, ...(isDevnet && keeperKey ? [keeperKey.publicKey] : [])] : []
        const addresses = clients.flatMap(({ venue, ghost }) => owner
          ? [venue.market, venue.trader, ghost.stop, ataOf(owner, collateralMints.current.get(venue.market.toBase58()) ?? venue.mint)] : [venue.market])
        const { context, value: [ca, da, ...infos] } = await connection.getMultipleAccountsInfoAndContext(
          [configPda(), boundCompDef, ...addresses, ...walletAccounts], { commitment: 'confirmed' })
        if (disposed || context.slot < lastAppliedSlot) return
        const stride = owner ? 4 : 1
        const accounts = clients.map((client, index) => {
          const offset = index * stride
          const market = client.venue.decodeMarket(infos[offset]?.data)
          const trader = owner ? client.venue.decodeTrader(client.venue.trader, infos[offset + 1]?.data) : null
          const stop = owner ? client.ghost.decodeStop(client.ghost.stop, infos[offset + 2]?.data) : null
          const token = owner ? infos[offset + 3]?.data : undefined
          if (market) collateralMints.current.set(client.venue.market.toBase58(), market.mint)
          const walletTokens = market && token && token.length >= 72 && market.mint.toBuffer().equals(token.subarray(0, 32))
            ? Number(token.readBigUInt64LE(64)) : 0
          return { ...client, market, trader, stop, walletTokens, stale: !market || staleAt(market, context.slot) }
        })
        const selected = accounts.find((row) => row.venue === venue)
        const currentMarket = selected?.market ?? null
        const currentStop = selected?.stop ?? null
        const [wa, ka] = infos.slice(addresses.length)
        if (firstPoll) {
          firstPoll = false
          setPendingAt(null)
        }
        const currentConfig = ghost.decodeConfig(ca)
        // Unknown (null) while the Arcium client loads: no 'unavailable' notice flashes on first paint.
        const ready = currentConfig ? ghost.isBoundCompDefFinalized(da) : false
        // Re-check as soon as the client arrives instead of on the next 2.5 s poll.
        if (ready === null) void loadArcium().then(() => { if (!disposed) void poll(true) }, () => { if (!disposed) void poll(true) })
        if (currentStop && !LIVE.includes(currentStop.status)) forgetReceipt(currentStop)
        if (!currentStop && lastObservedStop) forgetReceipt(lastObservedStop)
        if (currentStop?.status === 4 && (lastObservedStop?.status !== 4 || keeperStopKey(lastObservedStop) !== keeperStopKey(currentStop))) {
          proofRefreshPending.current = true
          setProofRefreshing(true)
        }
        lastObservedStop = currentStop
        setSlot(context.slot); setMarket(currentMarket)
        setPublicMarkets(accounts.map(({ instrument, venue, market, stale }) => ({ instrument, address: venue.market.toBase58(), market, stale })))
        if (owner) {
          setSnapshot({ wallet: owner.toBase58(), accounts })
          setOptimistic((state) => {
            let next = state
            const now = Date.now()
            for (const { trader, stop, venue } of accounts) {
              const key = venue.trader.toBase58()
              const pending = state[key]
              if (!pending) continue
              const trade = now < pending.expires && pending.trader && (!trader || trader.sequence < pending.trader.sequence) ? pending.trader : undefined
              const stopChange = pendingStopAt(pending, stop, now)
              if (trade === pending.trader && stopChange === pending.stop) continue
              if (next === state) next = { ...state }
              if (!trade && !stopChange) delete next[key]
              else next[key] = { ...pending, trader: trade, stop: stopChange }
            }
            return next
          })
        }
        setBalance(owner ? (wa?.lamports ?? 0) / LAMPORTS_PER_SOL : null)
        setBalanceOwner(owner?.toBase58() ?? null)
        setKeeperBal((ka?.lamports ?? 0) / LAMPORTS_PER_SOL)
        setConfig(currentConfig); setConfigured(ready)
        if (!currentMarket) {
          lastMarkSlot.current = null
          setMarketObservedAt(null)
        } else if (lastMarkSlot.current !== currentMarket.markSlot) {
          const publishedAt = currentMarket.markPublishTs > 0
            ? currentMarket.markPublishTs * 1000
            : Date.now() - Math.max(0, context.slot - currentMarket.markSlot) * 400
          lastMarkSlot.current = currentMarket.markSlot
          setMarketObservedAt(publishedAt)
          setHistory((points) => appendHistory(points, { t: publishedAt, price: currentMarket.mark }))
        }

        lastAppliedSlot = context.slot
        failures = 0
        setRpcErr(null)
        const tick = scanTick.current++
        if (proofRefreshPending.current || completedScans.current.size < SCAN_SOURCES.length || tick % 5 === 0) void scan()
      } catch (error) {
        if (!disposed && ++failures >= 3) setRpcErr(errText(error))
      } finally {
        polling = false
        if (queuedPoll) { queuedPoll = false; void poll(true) }
      }
    }
    const afterConfirmation = () => { targetedScan = true; void poll(true); void scan() }
    refresh.current = afterConfirmation
    const watched = clients.flatMap((client) => owner ? [client.venue.market, client.venue.trader, client.ghost.stop] : [client.venue.market])
    const listeners = watched.map((address) => connection.onAccountChange(address, () => {
      if (disposed || document.hidden) return
      // Poll the related accounts together so position and stop epochs stay in sync.
      void poll(true)
    }, 'confirmed'))
    const initialPoll = setTimeout(() => void poll(), 0)
    const interval = setInterval(() => void poll(), 2500)
    const clock = setInterval(() => { if (!document.hidden) setNow(Date.now()) }, 1000)
    const visible = () => { if (!document.hidden) void poll(true) }
    const onRouteChange = () => { void scan() }
    document.addEventListener('visibilitychange', visible)
    window.addEventListener('hashchange', onRouteChange)
    return () => {
      disposed = true
      refresh.current = null
      document.removeEventListener('visibilitychange', visible)
      window.removeEventListener('hashchange', onRouteChange)
      clearTimeout(initialPoll); clearInterval(interval); clearInterval(clock)
      for (const id of listeners) void connection.removeAccountChangeListener(id).catch(() => undefined)
    }
  }, [venue, ghost, owner, keeperKey, clients])

  useEffect(() => {
    if (!isDevnet || !deploymentConfigured) return
    let disposed = false
    void seedReference().then((seed) => { if (!disposed && seed.length) setHistory((points) => saveHistory(mergeHistory(seed, points))) })
    void fetch(`${API_BASE}/bots`).then((response) => response.ok ? response.json() : Promise.reject(new Error(String(response.status))))
      .catch(() => fetch('/bots.json').then((response) => response.ok ? response.json() : { bots: [] })).then((data: { bots: BotInfo[] }) => {
      if (!disposed) setBots(new Map(data.bots.map((bot) => [bot.trader, bot])))
    }).catch(() => { /* No registry: nobody is labelled a bot. */ }).finally(() => { if (!disposed) setBotsReady(true) })
    return () => { disposed = true }
  }, [])

  useEffect(() => {
    let disposed = false
    if (deploymentConfigured && import.meta.env.VITE_RPC_URL) void seedHistory(venue).then((seed) => {
      if (!disposed && seed.length) setHistory((points) => saveHistory(mergeHistory(seed, points)))
    }).catch(() => { /* The chart can still use indexed history and new marks. */ })
    return () => { disposed = true }
  }, [venue])

  useEffect(() => {
    const previous = previousStop.current
    const stop = observedStop
    previousStop.current = stop
    if (!previous) return
    const previousKey = keeperStopKey(previous)
    if (!stop || keeperStopKey(stop) !== previousKey || !LIVE.includes(stop.status)) {
      for (const action of KEEPER_ACTIONS) keeperRetries.current.delete(`${previousKey}:${action}`)
    }
    if (!stop || keeperStopKey(stop) !== previousKey) return
    const checkKey = `${previousKey}:check`
    if (stop.checks > previous.checks || stop.status === 3) {
      keeperRetries.current.delete(checkKey)
    } else if (stop.status === 1 && (previous.status === 2 || stop.lastCheckSlot > previous.lastCheckSlot)) {
      recordKeeperFailure(keeperRetries.current, checkKey)
    }
    if (previous.status !== stop.status) setPendingAt(null)
  }, [observedStop])

  /** Automatic keeper transactions use their own lane and do not toast. */
  const run = useCallback(async (label: string, action: () => Promise<string>, { quiet = false, keeper = false, fill }: TransactionOptions = {}) => {
    if (!owner) return
    const lane = keeper ? keeperBusy : busyRef
    if (lane.current) return
    lane.current = true
    if (keeper) setKeeperWorking(true)
    else setBusy(label)
    const id = quiet ? undefined : notifications.show({ title: 'Transaction pending', message: `${label} · Approve in your wallet if prompted, then wait for confirmation.`, autoClose: false, allowClose: false })
    try {
      const signature = await action()
      if (fill && signature) {
        const record = () => addPendingFill(owner.toBase58(), fill.market, signature, label)
        if (fill.confirm) {
          void fill.confirm(signature).then((confirmed) => { if (confirmed) record() }).catch(() => undefined)
        } else record()
      }
      refresh.current?.()
      if (id !== undefined) {
        const confirmed = (description: string) => notifications.update({
          id, title: 'Confirmed',
          message: createElement('span', null, description, signature ? ' · ' : '', signature ? transactionLink(signature) : null),
          autoClose: 6000, allowClose: true, color: 'long',
        })
        confirmed(label)
        // Log decoding can lag confirmation. Release the trading lane before reading the fill.
        if (fill?.details && signature) void fill.details(signature).then((details) => {
          if (details && notifications.isActive(id)) confirmed(`${label} · ${details}`)
        }).catch(() => undefined)
      }
      return { signature }
    } catch (error) {
      const message = transactionError(error)
      if (id !== undefined) notifications.update({ id, title: 'Transaction failed', message, autoClose: false, allowClose: true, color: 'short' })
      return { error: message }
    } finally {
      lane.current = false
      if (keeper) setKeeperWorking(false)
      else setBusy(null)
    }
  }, [owner])
  const stopExecutionFill = useCallback(() => ({
    market: currentMarket().symbol,
    // Only a confirmed venue fill warrants a pending history row for an execution.
    confirm: async (signature: string) => !!await venue.confirmedFill(signature),
  }), [venue])
  const runKeeper = useCallback((stop: GhostStopState, action: KeeperAction, label: string, submit: () => Promise<string>, automatic = false) => {
    if (keeperBusy.current) return
    const key = `${keeperStopKey(stop)}:${action}`
    const requestKey = `${key}:${stop.status}:${stop.checks}`
    const at = Date.now()
    if (automatic && (
      at < (keeperRetries.current.get(key)?.retryAt ?? 0) ||
      (requested.current?.key === requestKey && at - requested.current.at < KEEPER_RETRY_MIN_MS)
    )) return
    requested.current = { key: requestKey, at }
    return run(label, async () => {
      try {
        const signature = await submit()
        // A queued check succeeds only once its result is observed.
        if (action !== 'check') keeperRetries.current.delete(key)
        return signature
      } catch (error) {
        recordKeeperFailure(keeperRetries.current, key)
        throw error
      }
    }, { quiet: automatic, keeper: true, fill: action === 'execute' ? stopExecutionFill() : undefined })
  }, [run, stopExecutionFill])
  const send = useCallback((instructions: TransactionInstruction[]) => provider.sendAndConfirm(new Transaction().add(...instructions)), [provider])
  const privateCheck = useCallback(() => { setPendingAt(Date.now()); return ghost.check() }, [ghost])
  /** Orders and private checks need a mark newer than the market's staleness window. */
  const markStale = !!market && staleAt(market, slot)
  const mark = market?.mark ?? 0
  const pos = me?.baseLots ?? 0
  const delegated = !!me && me.positionAuthority.equals(ghost.delegate)
  const live = !!here && hasLiveStop(here)
  const oneClick = useOneClick({ owner, venue, provider, symbol: currentMarket().symbol, slot, me, live, run, send })
  const stopMatchesPosition = !!pos && (pendingStop?.kind === 'arming' || !!(stop && live && me && delegated && (pos > 0) === stop.armedIsLong && me.positionEpoch === stop.armedEpoch))
  const pendingTimedOut = !!config && !!stop && stop.status === 2 && slot > stop.pendingSince + config.pendingTimeoutSlots
  const canCheckStop = !pendingStop && !!config && !!configured && !!stop && (stop.status === 1 || pendingTimedOut) && stopMatchesPosition &&
    slot >= stop.lastCheckSlot + config.checkCooldownSlots
  const canRetireStop = !pendingStop && !!stop && (
    (stop.status === 3 && fireExpired(stop, slot)) ||
    (!stopMatchesPosition && (stop.status === 1 || stop.status === 3 || pendingTimedOut))
  )
  const canExecuteStop = !pendingStop && stop?.status === 3 && !!market && !markStale && !canRetireStop

  // These rules match the on-chain pending timeout and the standalone keeper.
  useEffect(() => {
    if (!isDevnet) return
    let disposed = false
    // Start permissionless work after React has finished committing the account update.
    queueMicrotask(() => {
      if (disposed) return
      if (!keeperOn || !stop || !market || keeperBusy.current || keeperBal < KEEPER_ACTION_MIN) return
      if (canRetireStop) {
        void runKeeper(stop, 'retire', 'Keeper retired the private stop', () => ghost.retire(stop), true)
      } else if (stop.status === 1 && canCheckStop && !markStale) {
        const outside = stop.checks === 0 || market.mark < stop.lowChecked || market.mark > stop.highChecked
        const stale = slot > 0 && slot - stop.lastCheckSlot > 50
        if (outside || stale) {
          void runKeeper(stop, 'check', outside ? `Keeper requested a private check at ${px(market.mark)}` : 'Keeper requested a heartbeat check', privateCheck, true)
        }
      } else if (pendingTimedOut && canCheckStop && !markStale) {
        void runKeeper(stop, 'check', 'Keeper replaced a private check that timed out', privateCheck, true)
      } else if (canExecuteStop) {
        void runKeeper(stop, 'execute', 'Keeper submitted the reduce-only close', () => ghost.execute(stop), true)
      }
    })
    return () => { disposed = true }
  }, [keeperOn, stop, market, markStale, keeperBal, slot, ghost, runKeeper, privateCheck, now, canRetireStop, canCheckStop, canExecuteStop, pendingTimedOut])

  const receipt = live && stop && !pendingStop ? loadReceipt(stop) : null
  const stopFired = !!stop && (stop.firedSlot > 0 || stop.status === 3 || stop.status === 4)
  const stopTrigger = pendingStop?.kind === 'arming' ? { price: pendingStop.price, isTp: pendingStop.isTp, revealed: false }
    : stopFired && stop.revealedPrice > 0
    ? { price: stop.revealedPrice, isTp: stop.revealedIsTp, revealed: true }
    : receipt ? { price: receipt.price, isTp: receipt.isTp, revealed: false } : null
  const stopBelow = receipt?.isTp ? !stop?.armedIsLong : stop?.armedIsLong
  const stopReached = !!(receipt && stopMatchesPosition && mark && (stopBelow ? mark <= receipt.price : mark >= receipt.price))
  const liq = me && market ? liqPrice(me, market.maintenanceBps) : null
  const upnl = pos && mark ? ((mark - (me?.entry ?? 0)) * pos) / LOTS_PER_UNIT / MICRO : 0
  // Scans lag. Always replace the owner's scanned row, including deletion after clearing a stop.
  const allTraders = useMemo(() => owner ? [...traders.filter((trader) => !trader.address.equals(venue.trader)), ...(me ? [me] : [])] : traders, [traders, venue, me, owner])
  const allPrivateStops = useMemo(() => owner ? [...privateStops.filter((item) => !item.address.equals(ghost.stop)), ...(stop ? [stop] : [])] : privateStops, [privateStops, ghost, stop, owner])
  const oi = allTraders.reduce((total, trader) => total + Math.abs(trader.baseLots), 0)
  const livePrivateStops = allPrivateStops.filter((item) => LIVE.includes(item.status)).length
  const liveNatives = natives.filter((native) => native.active).length

  const fillDetails = async (signature: string, context = here, closedLots = 0) => {
    const instrument = context?.instrument ?? currentMarket()
    const format = async () => {
      const fill = await (context?.venue ?? venue).confirmedFill(signature)
      return fill ? `Filled ${units(fill.lots)} ${instrument.ticker} at ${px(fill.price, instrument)}${closedLots ? ` · ${money(fill.realizedPnl / MICRO)} realized` : ''}` : undefined
    }
    // A slow or temporarily unavailable history RPC must not turn a confirmed order into a failure.
    let timer: number | undefined
    try {
      return await Promise.race([format(), new Promise<undefined>((resolve) => { timer = window.setTimeout(resolve, 2_500) })])
    } finally { clearTimeout(timer) }
  }
  const setPending = (trader: TraderState, trade?: TraderState, stop?: StopChange) => {
    const key = trader.address.toBase58()
    setOptimistic((state) => ({ ...state, [key]: { trader: trade ?? state[key]?.trader, stop: stop ?? state[key]?.stop, expires: Date.now() + 15_000 } }))
  }
  const showConfirmedPosition = (trader: TraderState, projection: ReturnType<typeof projectOrder>, stopChange?: StopChange) => {
    const changesEpoch = projection.baseLots !== 0 && Math.sign(projection.baseLots) !== Math.sign(trader.baseLots)
    setPending(trader, { ...trader, baseLots: projection.baseLots, entry: projection.entry, collateral: projection.collateral,
      positionEpoch: trader.positionEpoch + (changesEpoch ? 1n : 0n), sequence: trader.sequence + 1 }, stopChange)
  }
  const changePosition = (row: MarketAccount, action: PositionAction, slip: number) => {
    const { trader, stop, ghost, venue, market, instrument } = row
    if (!trader || !market || positionActionReason(row, action, slip, balance, busy)) return
    const size = Math.abs(trader.baseLots)
    const reverse = action === 'reverse'
    const side = trader.baseLots > 0 ? 1 : 0
    const lots = action === 'reverse' ? projectReverse(trader, market.mark, market.halfSpreadBps).lots : partialCloseLots(size, action)
    const cancel = (reverse || lots === size) && hasLiveStop(row)
    const projected = projectOrder(trader, side, lots, quote(market.mark, market.halfSpreadBps, side), market.mark)
    return run(reverse ? `Reverse ${instrument.label} ${side === 1 ? 'long' : 'short'}` : closeLabel(row, lots), async () => {
      const order = { side, lots, mark: market.mark, reduceOnly: !reverse, slip } as const
      // One-click covers the selected market only; other markets' rows and stop cancels use the wallet.
      const signature = venue.market.equals(oneClick.marketAddress)
        ? await oneClick.sendOrder(order, cancel ? [await ghost.cancelIx()] : [])
        : await send([...(cancel ? [await ghost.cancelIx()] : []), await venue.orderIx(side, lots, market.mark, !reverse, slip)])
      if (cancel && stop) forgetReceipt(stop)
      showConfirmedPosition(trader, projected, cancel ? { kind: 'canceling' } : undefined)
      return signature
    }, { fill: { market: instrument.symbol, details: (signature) => fillDetails(signature, row, projected.closedLots) } })
  }
  const keeperTopUp = () => isDevnet && owner && keeperKey ? SystemProgram.transfer({
    fromPubkey: owner, toPubkey: keeperKey.publicKey, lamports: KEEPER_TOPUP * LAMPORTS_PER_SOL,
  }) : null
  const canTopUpKeeper = isDevnet && !!keeperKey && keeperOn && keeperBal < KEEPER_MIN && (balance ?? 0) >= KEEPER_TOPUP + ORDER_SOL_MIN
  const replaceStop = (row: MarketAccount, price: number, isTp: boolean, slip: number, topUp = false) => {
    const { trader, stop, ghost, instrument } = row
    const reject = (message: string) => { notifications.show({ title: 'Could not update private stop', message, color: 'short' }); return { error: message, signature: undefined } }
    if (!trader?.baseLots) return reject('No open position.')
    if (!row.market || row.stale) return reject('Wait for a current mark.')
    if (configured !== true) return reject(configured === null ? 'Still checking private stop availability. Try again in a moment.' : 'Private stops are unavailable.')
    if (busyRef.current) return reject('Another transaction is pending.')
    const feeReason = solFeeReason(balance)
    if (feeReason) return reject(feeReason)
    if (!Number.isSafeInteger(price) || price <= 0) return reject('Enter a valid trigger price.')
    const below = isTp ? trader.baseLots < 0 : trader.baseLots > 0
    if (below ? price >= row.market.mark : price <= row.market.mark) return reject(`Trigger must be ${below ? 'below' : 'above'} ${px(row.market.mark, instrument)}.`)
    const replace = hasLiveStop(row)
    return run(`${replace ? 'Updated' : 'Armed'} private ${isTp ? 'TP' : 'SL'} · ${instrument.label}`, async () => {
      const armed = await ghost.armIxs(price, isTp, trader.baseLots > 0, slip, trader.positionEpoch)
      const funding = topUp && canTopUpKeeper ? keeperTopUp() : null
      const signature = await send([...(replace ? [await ghost.cancelIx()] : []), ...armed.ixs, ...(funding ? [funding] : [])])
      if (replace && stop) forgetReceipt(stop)
      armed.save()
      setPending(trader, undefined, { kind: 'arming', price, isTp, ctHash: armed.ctHash })
      return signature
    })
  }
  const withdraw = (usdc: number) => run(`Withdrew ${usdc.toLocaleString()} ${isDevnet ? 'dUSDC' : 'USDC'}`, async () => send([venue.createAtaIx(market ?? undefined), await venue.withdrawIx(usdc, market ?? undefined)]))
  const deposit = (usdc: number) => run(`Deposited ${usdc.toLocaleString()} ${isDevnet ? 'dUSDC' : 'USDC'}`, async () => send([...(me ? [] : [await venue.registerIx()]), await venue.depositIx(usdc, market ?? undefined)]))
  const claim = () => isDevnet && run(`Claimed ${FAUCET_AMOUNT.toLocaleString()} dUSDC`, async () => send([...(me ? [] : [await venue.registerIx()]), ...await venue.faucetDepositIxs()]))
  const fundKeeper = () => {
    const instruction = keeperTopUp()
    if (instruction) return run(`Funded the in-tab keeper with ${KEEPER_TOPUP} SOL`, () => send([instruction]))
  }
  const checkNow = () => {
    if (!stop || !canCheckStop || markStale) return
    const label = 'Requested a private check'
    return isDevnet ? runKeeper(stop, 'check', label, privateCheck) : run(label, privateCheck)
  }
  const executeNow = () => {
    if (!stop || !canExecuteStop) return
    const label = 'Submitted the reduce-only close'
    const execute = () => ghost.execute(stop)
    return isDevnet ? runKeeper(stop, 'execute', label, execute) : run(label, execute, { fill: stopExecutionFill() })
  }
  const retireNow = () => {
    if (!stop || !canRetireStop) return
    const label = 'Retired the private stop'
    const retire = () => ghost.retire(stop)
    return isDevnet ? runKeeper(stop, 'retire', label, retire) : run(label, retire)
  }
  const cancelStop = () => stop && run('Canceled private stop', () => ghost.cancel(stop))
  const revoke = () => run('Revoked Shroud’s close permission', () => venue.revoke())
  const clearStop = () => stop && run('Cleared the stop and reclaimed rent', () => ghost.close(stop))
  const copyAddress = async () => {
    if (!owner) return
    try { await navigator.clipboard.writeText(owner.toBase58()); notifications.show({ message: 'Copied wallet address', color: 'long' }) }
    catch { notifications.show({ message: 'Could not copy the address. Copy it from the wallet menu.', color: 'short' }) }
  }

  return {
    wallet, disconnect, connecting, mode, owner, venue, ghost, provider,
    tab, setTab, balance, keeperBal, market, marketObservedAt, configured, me, stop, natives, proofs, proofRefreshing, bots, botsReady, markStale,
    allTraders, allPrivateStops, scanned, scanErrors, history, rpcErr, slot, busy, keeperWorking, keeperOn, setKeeperOn, pendingAt, now,
    mark, live, receipt, stopFired, stopTrigger, stopReached, pos, liq, upnl, delegated, oi, livePrivateStops, liveNatives,
    canCheckStop, canExecuteStop, canRetireStop, stopMatchesPosition,
    run, send, oneClick, changePosition, replaceStop, withdraw, deposit, claim, fundKeeper, canTopUpKeeper, fillDetails,
    marketAccounts, publicMarkets, here, positions, pendingStop, showConfirmedPosition,
    checkNow, executeNow, retireNow, cancelStop, revoke, clearStop, copyAddress,
  }
}

export type ShroudEngine = ReturnType<typeof useShroudEngine>
