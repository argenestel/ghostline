import { createElement, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { LAMPORTS_PER_SOL, SystemProgram, Transaction, type TransactionInstruction } from '@solana/web3.js'
import { useAnchorWallet, useWallet } from '@solana/wallet-adapter-react'
import { notifications, transactionLink } from '../notifications'
import { connection, loadKeeperKey, makeKeeperProvider, makeWalletProvider, readonlyProvider } from '../wallet'
import { Venue, liqPrice, type MarketState, type NativeStopState, type TraderState } from '../venue'
import { Ghost, loadReceipt, forgetReceipt, discardLegacyReceipts, fireExpired, configPda, boundCompDef, hex, type GhostStopState, type ProofState } from '../ghost'
import { API_BASE, deploymentConfigured, isDevnet, LOTS_PER_UNIT, MICRO, units } from '../config'
import { appendHistory, loadHistory, mergeHistory, saveHistory, seedHistory, seedReference } from '../history'
import { errText, transactionError } from '../format'
import type { LogItem, Tab } from '../types'
import { fmtPrice as px } from '../markets'
import { market as currentMarket } from '../markets'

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
  const [polledMe, setMe] = useState<TraderState | null>(null)
  const [polledStop, setStop] = useState<GhostStopState | null>(null)
  const [traders, setTraders] = useState<TraderState[]>([])
  const [natives, setNatives] = useState<NativeStopState[]>([])
  const [privateStops, setPrivateStops] = useState<GhostStopState[]>([])
  const [proofs, setProofs] = useState<ProofState[]>([])
  const [proofRefreshing, setProofRefreshing] = useState(false)
  const [bots, setBots] = useState<Map<string, BotInfo>>(new Map())
  const [scanned, setScanned] = useState({ traders: false, privateStops: false, natives: false, proofs: false })
  // Market-wide scans whose last attempt failed (shown as "retrying" until one succeeds).
  const [scanErrors, setScanErrors] = useState({ traders: false, privateStops: false, natives: false, proofs: false })
  const [history, setHistory] = useState(loadHistory)
  const [rpcErr, setRpcErr] = useState<string | null>(null)
  const [slot, setSlot] = useState(0)
  const [busy, setBusy] = useState<string | null>(null)
  const [keeperWorking, setKeeperWorking] = useState(false)
  const [log, setLog] = useState<LogItem[]>([])
  const [keeperOn, setKeeperOn] = useState(true)
  const [pendingAt, setPendingAt] = useState<number | null>(null)
  const [now, setNow] = useState(Date.now)
  const me = owner && polledMe?.authority.equals(owner) ? polledMe : null
  const stop = owner && polledStop?.owner.equals(owner) ? polledStop : null
  const balance = owner && balanceOwner === owner.toBase58() ? polledBalance : null

  const busyRef = useRef(false)
  const keeperBusy = useRef(false)
  const polling = useRef(false)
  const scanning = useRef(false)
  const scanTick = useRef(0)
  const scanSource = useRef(0)
  const completedScans = useRef(new Set<typeof SCAN_SOURCES[number]>())
  const proofRefreshPending = useRef(false)
  const lastPollAt = useRef(0)
  const previousStop = useRef<GhostStopState | null>(null)
  const requested = useRef<{ key: string; at: number } | null>(null)
  const keeperRetries = useRef(new Map<string, KeeperRetry>())
  const lastMarkSlot = useRef<number | null>(null)

  const push = useCallback((text: string, sig?: string, err = false) => setLog((items) => [{ t: Date.now(), text, sig, err }, ...items].slice(0, 80)), [])

  useEffect(() => {
    if (!deploymentConfigured) return
    let disposed = false
    let firstPoll = true
    let failures = 0
    let lastObservedStop: GhostStopState | null = null
    requested.current = null
    previousStop.current = null
    discardLegacyReceipts()

    const scan = async () => {
      if (document.hidden || scanning.current) return
      scanning.current = true
      const refreshProofs = proofRefreshPending.current
      proofRefreshPending.current = false
      // First load: fetch every unfinished source at once, so no page waits behind the others.
      // Afterwards, refresh one source per scan in turn.
      // At most two at once (public RPCs rate-limit getProgramAccounts), the open page's data first.
      // The current page's data first; the leaderboard needs traders and proofs (its filled-stops column).
      const hash = window.location.hash
      const first: (typeof SCAN_SOURCES[number])[] = /^#proof/.test(hash) ? ['proofs'] : hash === '#leaderboard' ? ['traders', 'proofs'] : ['traders']
      const sources: (typeof SCAN_SOURCES[number])[] = refreshProofs ? ['proofs']
        : completedScans.current.size < SCAN_SOURCES.length
          ? [...first, ...SCAN_SOURCES.filter((source) => !first.includes(source))].filter((source) => !completedScans.current.has(source)).slice(0, 2)
          : [SCAN_SOURCES[scanSource.current++ % SCAN_SOURCES.length]]
      let retryRefresh = false
      try {
        // These scans are market-wide and remain valid if the selected wallet changes.
        const results = await Promise.allSettled(sources.map(async (source) => {
          if (source === 'traders') setTraders(await venue.fetchAllTraders())
          else if (source === 'privateStops') setPrivateStops(await ghost.fetchAllStops())
          else if (source === 'natives') setNatives(await venue.fetchAllNativeStops())
          else setProofs(await ghost.fetchAllProofs())
        }))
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
        scanning.current = false
        // An execution may have arrived while this scan was already in flight.
        if (retryRefresh) proofRefreshPending.current = true
        else if (proofRefreshPending.current) void scan()
      }
    }

    const poll = async () => {
      if (document.hidden || polling.current || Date.now() - lastPollAt.current < 2450) return
      polling.current = true
      lastPollAt.current = Date.now()
      try {
        // The only account poll: one RPC every 2.5 seconds.
        const walletAccounts = owner ? [venue.trader, ghost.stop, owner, ...(isDevnet && keeperKey ? [keeperKey.publicKey] : [])] : []
        const { context, value: [ma, ca, da, ta, sa, wa, ka] } = await connection.getMultipleAccountsInfoAndContext(
          [venue.market, configPda(), boundCompDef, ...walletAccounts], 'confirmed')
        if (disposed) return
        if (firstPoll) {
          firstPoll = false
          setPendingAt(null)
        }
        const currentMarket = venue.decodeMarket(ma?.data)
        const currentStop = owner ? ghost.decodeStop(ghost.stop, sa?.data) : null
        const currentConfig = ghost.decodeConfig(ca)
        const ready = !!currentConfig && ghost.isBoundCompDefFinalized(da)
        if (currentStop && !LIVE.includes(currentStop.status)) forgetReceipt(currentStop)
        if (!currentStop && lastObservedStop) forgetReceipt(lastObservedStop)
        if (currentStop?.status === 4 && (lastObservedStop?.status !== 4 || keeperStopKey(lastObservedStop) !== keeperStopKey(currentStop))) {
          proofRefreshPending.current = true
          setProofRefreshing(true)
        }
        lastObservedStop = currentStop
        setSlot(context.slot); setMarket(currentMarket)
        setMe(owner ? venue.decodeTrader(venue.trader, ta?.data) : null); setStop(currentStop)
        setBalance(owner ? (wa?.lamports ?? 0) / LAMPORTS_PER_SOL : null)
        setBalanceOwner(owner?.toBase58() ?? null)
        setKeeperBal((ka?.lamports ?? 0) / LAMPORTS_PER_SOL)
        setConfig(currentConfig); setConfigured(ready); setRpcErr(null); failures = 0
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

        const tick = scanTick.current++
        if (proofRefreshPending.current || completedScans.current.size < SCAN_SOURCES.length || tick % 5 === 0) void scan()
      } catch (error) {
        if (!disposed && ++failures >= 3) setRpcErr(errText(error))
      } finally { polling.current = false }
    }
    const initialPoll = setTimeout(() => void poll(), 0)
    const interval = setInterval(() => void poll(), 2500)
    const clock = setInterval(() => { if (!document.hidden) setNow(Date.now()) }, 1000)
    return () => { disposed = true; clearTimeout(initialPoll); clearInterval(interval); clearInterval(clock) }
  }, [venue, ghost, owner, keeperKey])

  useEffect(() => {
    if (!isDevnet || !deploymentConfigured) return
    let disposed = false
    void seedReference().then((seed) => { if (!disposed && seed.length) setHistory((points) => saveHistory(mergeHistory(seed, points))) })
    void fetch(`${API_BASE}/bots`).then((response) => response.ok ? response.json() : Promise.reject(new Error(String(response.status))))
      .catch(() => fetch('/bots.json').then((response) => response.ok ? response.json() : { bots: [] })).then((data: { bots: BotInfo[] }) => {
      if (!disposed) setBots(new Map(data.bots.map((bot) => [bot.trader, bot])))
    }).catch(() => { /* No registry: nobody is labelled a bot. */ })
    return () => { disposed = true }
  }, [])

  useEffect(() => {
    let disposed = false
    if (deploymentConfigured && import.meta.env.VITE_RPC_URL) void seedHistory(venue).then((seed) => {
      if (!disposed && seed.length) setHistory((points) => saveHistory(mergeHistory(seed, points)))
    }).catch((error: unknown) => { if (!disposed) push(`Could not load older mark events. ${errText(error)}`, undefined, true) })
    return () => { disposed = true }
  }, [venue, push])

  useEffect(() => {
    const previous = previousStop.current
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
    if (previous.status !== stop.status) {
      setPendingAt(null)
      if (previous.status === 2 && stop.status === 1) {
        push(stop.checks > previous.checks
          ? `Checked privately at ${px(stop.lastCheckMark)}. The stop did not fire.`
          : 'The private check did not complete. The stop is armed.')
      } else if (stop.status === 3) {
        push(`Private stop fired at ${px(stop.firedMark)}.`)
      } else if (stop.status === 4) {
        push(`Private stop closed the position at ${px(stop.execPrice)}.`)
      } else if (stop.status === 6) {
        push(fireExpired(stop, slot) ? 'Private stop retired after the fire expired without a fill.' : 'Private stop retired.')
      }
    }
  }, [stop, slot, push])

  /** Automatic keeper transactions use their own lane and do not toast. */
  const run = useCallback(async (label: string, action: () => Promise<string>, quiet = false, details?: (signature: string) => Promise<string | undefined>, keeperLane = quiet) => {
    if (!owner) return
    const lane = keeperLane ? keeperBusy : busyRef
    if (lane.current) return
    lane.current = true
    if (keeperLane) setKeeperWorking(true)
    else setBusy(label)
    const id = quiet ? undefined : notifications.show({ title: 'Transaction pending', message: `${label} · Approve in your wallet if prompted, then wait for confirmation.`, autoClose: false, allowClose: false })
    try {
      const signature = await action()
      const confirmed = (description: string) => {
        if (id !== undefined) notifications.update({
          id, title: 'Confirmed',
          message: createElement('span', null, description, signature ? ' · ' : '', signature ? transactionLink(signature) : null),
          autoClose: 6000, allowClose: true, color: 'long',
        })
      }
      confirmed(label)
      const fill = details && signature ? await details(signature).catch(() => undefined) : undefined
      const description = fill ? `${label} · ${fill}` : label
      if (fill && id !== undefined && notifications.isActive(id)) confirmed(description)
      push(description, signature || undefined)
      return { signature }
    } catch (error) {
      const message = transactionError(error)
      push(`${label} failed. ${errText(error)}`, undefined, true)
      if (id) notifications.update({ id, title: 'Transaction failed', message, autoClose: false, allowClose: true, color: 'short' })
      return { error: message }
    } finally {
      lane.current = false
      if (keeperLane) setKeeperWorking(false)
      else setBusy(null)
      // The next regular tick reads the result. No extra account polling after actions.
    }
  }, [owner, push])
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
    }, automatic, undefined, true)
  }, [run])
  const send = useCallback((instructions: TransactionInstruction[]) => provider.sendAndConfirm(new Transaction().add(...instructions)), [provider])
  const privateCheck = useCallback(() => { setPendingAt(Date.now()); return ghost.check() }, [ghost])
  /** Orders and private checks need a mark newer than the market's staleness window. */
  const markStale = !!market && (!market.mark || slot < market.markSlot || slot - market.markSlot > market.maxStalenessSlots)
  const mark = market?.mark ?? 0
  const pos = me?.baseLots ?? 0
  const delegated = !!me && me.positionAuthority.equals(ghost.delegate)
  const live = !!stop && LIVE.includes(stop.status)
  const stopMatchesPosition = !!(stop && me && pos && delegated && (pos > 0) === stop.armedIsLong && me.positionEpoch === stop.armedEpoch)
  const pendingTimedOut = !!config && !!stop && stop.status === 2 && slot > stop.pendingSince + config.pendingTimeoutSlots
  const canCheckStop = !!config && !!configured && !!stop && (stop.status === 1 || pendingTimedOut) && stopMatchesPosition &&
    slot >= stop.lastCheckSlot + config.checkCooldownSlots
  const canRetireStop = !!stop && (
    (stop.status === 3 && fireExpired(stop, slot)) ||
    (!stopMatchesPosition && (stop.status === 1 || stop.status === 3 || pendingTimedOut))
  )
  const canExecuteStop = stop?.status === 3 && !!market && !markStale && !canRetireStop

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

  const receipt = live ? loadReceipt(stop) : null
  const stopFired = !!stop && (stop.firedSlot > 0 || stop.status === 3 || stop.status === 4)
  const stopTrigger = stopFired && stop.revealedPrice > 0
    ? { price: stop.revealedPrice, isTp: stop.revealedIsTp, revealed: true }
    : receipt ? { price: receipt.price, isTp: receipt.isTp, revealed: false } : null
  const stopBelow = receipt?.isTp ? !stop?.armedIsLong : stop?.armedIsLong
  const stopReached = !!(receipt && stopMatchesPosition && mark && (stopBelow ? mark <= receipt.price : mark >= receipt.price))
  const liq = me && market ? liqPrice(me, market.maintenanceBps) : null
  const upnl = pos ? ((mark - (me?.entry ?? 0)) * pos) / LOTS_PER_UNIT / MICRO : 0
  // Scans lag. Always replace the owner's scanned row, including deletion after clearing a stop.
  const allTraders = useMemo(() => owner ? [...traders.filter((trader) => !trader.address.equals(venue.trader)), ...(me ? [me] : [])] : traders, [traders, venue, me, owner])
  const allPrivateStops = useMemo(() => owner ? [...privateStops.filter((item) => !item.address.equals(ghost.stop)), ...(stop ? [stop] : [])] : privateStops, [privateStops, ghost, stop, owner])
  const oi = allTraders.reduce((total, trader) => total + Math.abs(trader.baseLots), 0)
  const livePrivateStops = allPrivateStops.filter((item) => LIVE.includes(item.status)).length
  const liveNatives = natives.filter((native) => native.active).length

  const fillDetails = async (signature: string) => {
    const { ticker } = currentMarket()
    const format = async () => {
      const fill = await venue.confirmedFill(signature)
      return fill ? `Filled ${units(fill.lots)} ${ticker} at ${px(fill.price)}` : undefined
    }
    // A slow or temporarily unavailable history RPC must not turn a confirmed order into a failure.
    let timer: number | undefined
    try {
      return await Promise.race([format(), new Promise<undefined>((resolve) => { timer = window.setTimeout(resolve, 2_500) })])
    } finally { clearTimeout(timer) }
  }
  const closePosition = () => run(`Closed ${units(Math.abs(pos))} ${currentMarket().ticker} ${pos > 0 ? 'long' : 'short'}`, async () => {
    const instructions: TransactionInstruction[] = []
    if (live) instructions.push(await ghost.cancelIx())
    instructions.push(await venue.orderIx(pos > 0 ? 1 : 0, Math.abs(pos), mark, true))
    const signature = await send(instructions)
    if (stop) forgetReceipt(stop)
    return signature
  }, false, fillDetails)
  const withdraw = (usdc: number) => run(`Withdrew ${usdc.toLocaleString()} ${isDevnet ? 'dUSDC' : 'USDC'}`, async () => send([await venue.withdrawIx(usdc)]))
  const fundKeeper = () => {
    if (!isDevnet || !owner || !keeperKey) return
    return run(`Funded the in-tab keeper with ${KEEPER_TOPUP} SOL`, () => send([SystemProgram.transfer({ fromPubkey: owner, toPubkey: keeperKey.publicKey, lamports: KEEPER_TOPUP * LAMPORTS_PER_SOL })]))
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
    return isDevnet ? runKeeper(stop, 'execute', label, execute) : run(label, execute)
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
    tab, setTab, balance, keeperBal, market, marketObservedAt, configured, me, stop, natives, proofs, proofRefreshing, bots, markStale,
    allTraders, allPrivateStops, scanned, scanErrors, history, rpcErr, slot, busy, keeperWorking, log, keeperOn, setKeeperOn, pendingAt, now,
    mark, live, receipt, stopFired, stopTrigger, stopReached, pos, liq, upnl, delegated, oi, livePrivateStops, liveNatives,
    canCheckStop, canExecuteStop, canRetireStop, stopMatchesPosition,
    run, send, closePosition, withdraw, fundKeeper, fillDetails,
    checkNow, executeNow, retireNow, cancelStop, revoke, clearStop, copyAddress,
  }
}

export type ShroudEngine = ReturnType<typeof useShroudEngine>
