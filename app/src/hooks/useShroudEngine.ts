import { createElement, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { LAMPORTS_PER_SOL, SystemProgram, Transaction, type TransactionInstruction } from '@solana/web3.js'
import { useAnchorWallet, useWallet } from '@solana/wallet-adapter-react'
import { notifications } from '@mantine/notifications'
import { connection, loadBurner, makeProvider, makeWalletProvider } from '../wallet'
import { Venue, liqPrice, type MarketState, type NativeStopState, type TraderState } from '../venue'
import { Ghost, loadReceipt, delegatePda, configPda, type GhostStopState, type ProofState } from '../ghost'
import { explorerTx, LOTS_PER_SOL, MICRO, sol, usd } from '../config'
import { API_BASE } from '../marketApi'
import { appendHistory, loadHistory, mergeHistory, saveHistory, seedHistory, seedReference } from '../history'
import { errText } from '../format'
import type { LogItem, Tab } from '../types'

/** Devnet trading bots, published by the operator so the app can label them. */
export type BotInfo = { owner: string; trader: string; name: string; strategy: string }

export const LIVE = [1, 2, 3]
export const KEEPER_MIN = 0.005
export const KEEPER_TOPUP = 0.02
const PENDING_TIMEOUT_SLOTS = 155

export function useShroudEngine() {
  const burner = useMemo(() => loadBurner(), [])
  const anchorWallet = useAnchorWallet()
  const { wallet, disconnect, connecting } = useWallet()
  const mode = anchorWallet ? 'wallet' as const : 'demo' as const
  const provider = useMemo(() => anchorWallet ? makeWalletProvider(anchorWallet) : makeProvider(burner), [anchorWallet, burner])
  const keeperProvider = useMemo(() => makeProvider(burner), [burner])
  const owner = provider.wallet.publicKey
  const venue = useMemo(() => new Venue(provider), [provider])
  const ghost = useMemo(() => new Ghost(provider, venue, keeperProvider), [provider, venue, keeperProvider])

  const [tab, setTab] = useState<Tab>('positions')
  const [watcher, setWatcher] = useState(false)
  const [polledBalance, setBalance] = useState<number | null>(null)
  const [balanceOwner, setBalanceOwner] = useState<string | null>(null)
  const [keeperBal, setKeeperBal] = useState(0)
  const [market, setMarket] = useState<MarketState | null | undefined>()
  const [marketObservedAt, setMarketObservedAt] = useState<number | null>(null)
  const [configured, setConfigured] = useState<boolean | null>(null)
  const [polledMe, setMe] = useState<TraderState | null>(null)
  const [polledStop, setStop] = useState<GhostStopState | null>(null)
  const [traders, setTraders] = useState<TraderState[]>([])
  const [natives, setNatives] = useState<NativeStopState[]>([])
  const [privateStops, setPrivateStops] = useState<GhostStopState[]>([])
  const [proofs, setProofs] = useState<ProofState[]>([])
  const [bots, setBots] = useState<Map<string, BotInfo>>(new Map())
  const [walletUsdc, setWalletUsdc] = useState(0)
  const [scanned, setScanned] = useState({ traders: false, privateStops: false, natives: false, proofs: false })
  const [history, setHistory] = useState(loadHistory)
  const [rpcErr, setRpcErr] = useState<string | null>(null)
  const [slot, setSlot] = useState(0)
  const [busy, setBusy] = useState<string | null>(null)
  const [keeperWorking, setKeeperWorking] = useState(false)
  const [log, setLog] = useState<LogItem[]>([])
  const [keeperOn, setKeeperOn] = useState(true)
  const [pendingAt, setPendingAt] = useState<number | null>(null)
  const [now, setNow] = useState(Date.now)
  const me = polledMe?.authority.equals(owner) ? polledMe : null
  const stop = polledStop?.owner.equals(owner) ? polledStop : null
  const balance = balanceOwner === owner.toBase58() ? polledBalance : null

  const busyRef = useRef(false)
  const keeperBusy = useRef(false)
  const polling = useRef(false)
  const scanning = useRef(false)
  const scanTick = useRef(0)
  const scanSource = useRef(0)
  const lastPollAt = useRef(0)
  const prevStatus = useRef<number | null>(null)
  const requested = useRef<{ checks: number; at: number } | null>(null)
  const lastMarkSlot = useRef<number | null>(null)

  const push = useCallback((text: string, sig?: string, err = false) => setLog((items) => [{ t: Date.now(), text, sig, err }, ...items].slice(0, 80)), [])

  useEffect(() => {
    let disposed = false
    let firstPoll = true
    let failures = 0
    requested.current = null
    prevStatus.current = null

    const scan = async () => {
      if (document.hidden || scanning.current) return
      scanning.current = true
      const source = scanSource.current++ % 4
      try {
        // These scans are market-wide and remain valid if the selected wallet changes.
        if (source === 0) {
          setTraders(await venue.fetchAllTraders())
          setScanned((state) => state.traders ? state : { ...state, traders: true })
        } else if (source === 1) {
          setPrivateStops(await ghost.fetchAllStops())
          setScanned((state) => state.privateStops ? state : { ...state, privateStops: true })
        } else if (source === 2) {
          setNatives(await venue.fetchAllNativeStops())
          setScanned((state) => state.natives ? state : { ...state, natives: true })
        } else {
          setProofs(await ghost.fetchAllProofs())
          setScanned((state) => state.proofs ? state : { ...state, proofs: true })
          setWalletUsdc(await venue.walletBalance())
        }
      } catch { /* A later scheduled scan retries. */ }
      finally { scanning.current = false }
    }

    const poll = async () => {
      if (document.hidden || polling.current || Date.now() - lastPollAt.current < 2450) return
      polling.current = true
      lastPollAt.current = Date.now()
      try {
        // The only account poll: six accounts, one RPC, every 2.5 seconds.
        const { context, value: [ma, ta, sa, ca, wa, ka] } = await connection.getMultipleAccountsInfoAndContext(
          [venue.market, venue.trader, ghost.stop, configPda(), owner, burner.publicKey], 'confirmed')
        if (disposed) return
        if (firstPoll) {
          firstPoll = false
          setPendingAt(null)
        }
        const currentMarket = venue.decodeMarket(ma?.data)
        setSlot(context.slot); setMarket(currentMarket)
        setMe(venue.decodeTrader(venue.trader, ta?.data)); setStop(ghost.decodeStop(ghost.stop, sa?.data))
        setBalance((wa?.lamports ?? 0) / LAMPORTS_PER_SOL); setBalanceOwner(owner.toBase58()); setKeeperBal((ka?.lamports ?? 0) / LAMPORTS_PER_SOL)
        setConfigured(!!ca); setRpcErr(null); failures = 0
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
        if (tick < 4 || tick % 5 === 0) void scan()
      } catch (error) {
        if (!disposed && ++failures >= 3) setRpcErr(errText(error))
      } finally { polling.current = false }
    }
    const initialPoll = setTimeout(() => void poll(), 0)
    const interval = setInterval(() => void poll(), 2500)
    const clock = setInterval(() => { if (!document.hidden) setNow(Date.now()) }, 1000)
    return () => { disposed = true; clearTimeout(initialPoll); clearInterval(interval); clearInterval(clock) }
  }, [venue, ghost, owner, burner])

  useEffect(() => {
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
    if (import.meta.env.VITE_RPC_URL) void seedHistory(venue).then((seed) => {
      if (!disposed && seed.length) setHistory((points) => saveHistory(mergeHistory(seed, points)))
    }).catch((error: unknown) => { if (!disposed) push(`Could not load older mark events. ${errText(error)}`, undefined, true) })
    return () => { disposed = true }
  }, [venue, push])

  useEffect(() => {
    const status = stop?.status ?? null
    if (prevStatus.current === 2 && status === 1) { setPendingAt(null); push(`Checked privately at ${usd(stop!.lastCheckMark)}. The stop did not fire.`) }
    if (prevStatus.current === 2 && status === 3) { setPendingAt(null); push(`Private stop fired at ${usd(stop!.firedMark)}.`) }
    if (prevStatus.current !== null && prevStatus.current !== 4 && status === 4) push(`Private stop closed the position at ${usd(stop!.execPrice)}.`)
    prevStatus.current = status
  }, [stop, push])

  /** Keeper transactions use their own lane and activity log. They never lock the ticket or toast. */
  const run = useCallback(async (label: string, action: () => Promise<string>, quiet = false) => {
    const lane = quiet ? keeperBusy : busyRef
    if (lane.current) return
    lane.current = true
    if (quiet) setKeeperWorking(true)
    else setBusy(label)
    const id = quiet ? undefined : notifications.show({ message: `${label}…`, autoClose: false, allowClose: false })
    try {
      const signature = await action()
      push(label, signature || undefined)
      if (id) notifications.update({
        id,
        title: signature ? label : undefined,
        message: signature
          ? createElement('a', { href: explorerTx(signature), target: '_blank', rel: 'noreferrer', style: { color: 'inherit', textDecoration: 'underline' } }, 'View on Explorer')
          : label,
        autoClose: 6000,
        allowClose: true,
        color: 'long',
      })
    } catch (error) {
      const message = `${label} failed. ${errText(error)}`
      push(message, undefined, true)
      if (id) notifications.update({ id, message, autoClose: false, allowClose: true, color: 'short' })
    } finally {
      lane.current = false
      if (quiet) setKeeperWorking(false)
      else setBusy(null)
      // The next regular tick reads the result. No extra account polling after actions.
    }
  }, [push])
  const send = useCallback((instructions: TransactionInstruction[]) => provider.sendAndConfirm(new Transaction().add(...instructions)), [provider])
  const privateCheck = useCallback(() => { setPendingAt(Date.now()); return ghost.check() }, [ghost])
  /** Orders and private checks need a mark newer than the market's staleness window. */
  const markStale = !!market && slot > 0 && slot - market.markSlot > market.maxStalenessSlots

  // These rules match the on-chain pending timeout and the standalone keeper.
  useEffect(() => {
    let disposed = false
    // Start permissionless work after React has finished committing the account update.
    queueMicrotask(() => {
      if (disposed) return
      if (!keeperOn || !stop || !market || keeperBusy.current || keeperBal < 0.0002) return
      if (stop.status === 1 && !markStale) {
        if (requested.current && requested.current.checks === stop.checks && Date.now() - requested.current.at < 15_000) return
        const outside = stop.checks === 0 || market.mark < stop.lowChecked || market.mark > stop.highChecked
        const stale = slot > 0 && slot - stop.lastCheckSlot > 50
        if (outside || stale) {
          requested.current = { checks: stop.checks, at: Date.now() }
          void run(outside ? `Keeper requested a private check at ${usd(market.mark)}` : 'Keeper requested a heartbeat check', privateCheck, true)
        }
      } else if (stop.status === 2 && !markStale && slot > stop.pendingSince + PENDING_TIMEOUT_SLOTS) {
        if (requested.current && requested.current.checks === -2 && Date.now() - requested.current.at < 15_000) return
        requested.current = { checks: -2, at: Date.now() }
        void run('Keeper replaced a private check that timed out', privateCheck, true)
      } else if (stop.status === 3) {
        if (requested.current && requested.current.checks === -1 && Date.now() - requested.current.at < 15_000) return
        requested.current = { checks: -1, at: Date.now() }
        void run('Keeper submitted the reduce-only close', () => ghost.execute(), true)
      }
    })
    return () => { disposed = true }
  }, [keeperOn, stop, market, markStale, keeperBal, slot, ghost, run, privateCheck, now])

  const mark = market?.mark ?? 0
  const live = !!stop && LIVE.includes(stop.status)
  const receipt = useMemo(() => stop ? loadReceipt(stop.address) : null, [stop])
  const pos = me?.baseLots ?? 0
  const stopBelow = receipt?.isTp ? pos < 0 : pos > 0
  const stopReached = !!(receipt && pos && mark && (stopBelow ? mark <= receipt.price : mark >= receipt.price))
  const liq = me && market ? liqPrice(me, market.maintenanceBps) : null
  const upnl = pos ? ((mark - (me?.entry ?? 0)) * pos) / LOTS_PER_SOL / MICRO : 0
  const delegated = me ? me.positionAuthority.equals(delegatePda(venue.trader)) : false
  const myNative = natives.find((native) => native.trader.equals(venue.trader) && native.active)
  // Scans lag. Always replace the owner's scanned row, including deletion after clearing a stop.
  const allTraders = useMemo(() => [...traders.filter((trader) => !trader.address.equals(venue.trader)), ...(me ? [me] : [])], [traders, venue, me])
  const allPrivateStops = useMemo(() => [...privateStops.filter((item) => !item.address.equals(ghost.stop)), ...(stop ? [stop] : [])], [privateStops, ghost, stop])
  const oi = allTraders.reduce((total, trader) => total + Math.abs(trader.baseLots), 0)
  const livePrivateStops = allPrivateStops.filter((item) => LIVE.includes(item.status)).length
  const liveNatives = natives.filter((native) => native.active).length

  const keeperTopUp = (): TransactionInstruction[] => mode === 'wallet' && keeperBal < KEEPER_MIN
    ? [SystemProgram.transfer({ fromPubkey: owner, toPubkey: burner.publicKey, lamports: KEEPER_TOPUP * LAMPORTS_PER_SOL })] : []
  const closePosition = () => run(`Closed ${sol(Math.abs(pos))} SOL ${pos > 0 ? 'long' : 'short'}`, async () => {
    const instructions: TransactionInstruction[] = []
    if (live) instructions.push(await ghost.cancelIx())
    instructions.push(await venue.orderIx(pos > 0 ? 1 : 0, Math.abs(pos), mark, true))
    return send(instructions)
  })
  /** Devnet faucet: 10,000 dUSDC straight into collateral (registers the account first if needed). */
  const getFunds = () => run('Added 10,000 dUSDC', async () => send([...(me ? [] : [await venue.registerIx()]), ...await venue.faucetDepositIxs()]))
  const withdraw = (usdc: number) => run(`Withdrew ${usdc.toLocaleString()} dUSDC`, async () => send([await venue.withdrawIx(usdc)]))
  /** Devnet closed RPC airdrops (HTTP 410), so send people to the official faucet. */
  const airdropOwner = () => { window.open('https://faucet.solana.com', '_blank', 'noopener'); return Promise.resolve() }
  const fundKeeper = () => run(`Funded the in-tab keeper with ${KEEPER_TOPUP} SOL`, () => send([SystemProgram.transfer({ fromPubkey: owner, toPubkey: burner.publicKey, lamports: KEEPER_TOPUP * LAMPORTS_PER_SOL })]))
  const checkNow = () => {
    if (!stop || markStale || keeperBusy.current) return
    requested.current = { checks: stop.status === 2 ? -2 : stop.checks, at: Date.now() }; setPendingAt(Date.now())
    return run('Requested a private check', () => ghost.check(), true)
  }
  const executeNow = () => {
    requested.current = { checks: -1, at: Date.now() }
    return run('Submitted the reduce-only close', () => ghost.execute(), true)
  }
  const cancelStop = () => run('Canceled private stop', () => ghost.cancel())
  const revoke = () => run('Revoked Shroud’s close permission', () => venue.revoke())
  const clearStop = () => run('Cleared the stop and reclaimed rent', () => ghost.close())
  const cancelPublicStop = () => run('Canceled public stop', () => venue.cancelNativeStop())
  const copyAddress = async () => {
    try { await navigator.clipboard.writeText(owner.toBase58()); notifications.show({ message: 'Copied wallet address', color: 'long' }) }
    catch { notifications.show({ message: 'Could not copy the address. Copy it from the wallet menu.', color: 'short' }) }
  }

  return {
    wallet, disconnect, connecting, mode, owner, venue, ghost, provider,
    tab, setTab, watcher, setWatcher, balance, keeperBal, market, marketObservedAt, configured, me, stop, natives, proofs, bots, walletUsdc, markStale,
    allTraders, allPrivateStops, scanned, history, rpcErr, slot, busy, keeperWorking, log, keeperOn, setKeeperOn, pendingAt, now,
    mark, live, receipt, stopReached, pos, liq, upnl, delegated, myNative, oi, livePrivateStops, liveNatives,
    run, send, keeperTopUp, closePosition, getFunds, withdraw, airdropOwner, fundKeeper,
    checkNow, executeNow, cancelStop, revoke, clearStop, cancelPublicStop, copyAddress,
  }
}

export type ShroudEngine = ReturnType<typeof useShroudEngine>
