import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAnchorWallet, useWallet } from '@solana/wallet-adapter-react'
import { Program } from '@anchor-lang/core'
import type { PublicKey } from '@solana/web3.js'
import { errText } from '../format'
import { notifications } from '../notifications'
import { connection, makeWalletProvider, readonlyProvider } from '../wallet'
import venueIdl from '../idl/paper_perps.json'
import type { PaperPerps } from '../idl/paper_perps'
import {
  ACCOUNT_SLOTS, darkAccountAddress, darkConfig, darkConfigured, darkProgram, darkTokenAccount, decryptView, deriveViewingKey,
  DarkClient, ownsKey, type DarkAccountState, type DarkOrder, type DarkSettings,
} from '../dark'
import { isRejection, STATUS_TEXT, type DarkView } from '../darkMath'

export type DarkSlot = {
  index: number
  address: PublicKey
  state: DarkAccountState | null
  view: DarkView | null
  /** The account was opened with a different viewing key than this browser's. */
  foreignKey: boolean
  /** The view could not be decrypted just now (Arcium client or MXE key unavailable); try again shortly. */
  unreadable: boolean
  /** A pending computation is past the program's timeout and can be cleared. */
  timedOut: boolean
}

/** A market's price as the program reads it: the on-chain mark, half-spread, and whether the mark is fresh. */
export type DarkPrice = { mark: bigint; spreadBps: bigint; open: boolean }

const KEY_PREFIX = 'shroud:dark-key:'
const keyStorage = (owner: PublicKey) => `${KEY_PREFIX}${owner.toBase58()}`
const toHex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
const fromHex = (text: string) => Uint8Array.from(text.match(/../g) ?? [], (h) => parseInt(h, 16))

function storedKey(owner: PublicKey | null) {
  if (!owner) return null
  try {
    const raw = sessionStorage.getItem(keyStorage(owner))
    return raw && /^[0-9a-f]{64}$/.test(raw) ? fromHex(raw) : null
  } catch {
    return null
  }
}

const venue = new Program<PaperPerps>(venueIdl as PaperPerps, readonlyProvider)

/**
 * Shroud Dark state for the connected wallet: its dark accounts, decrypted views, prices, balances and actions.
 * `active` while hidden mode is on: prices load even without a wallet and polls run faster; otherwise only a
 * connected wallet's accounts are read (for the positions list), at a slower pace.
 */
export function useDark(active = true) {
  const wallet = useAnchorWallet()
  const { signMessage } = useWallet()
  const owner = wallet?.publicKey ?? null
  const ownerKey = owner?.toBase58() ?? null
  const provider = useMemo(() => (wallet ? makeWalletProvider(wallet) : readonlyProvider), [wallet])
  // The key unlocked in this tab, for the wallet it belongs to; another wallet falls back to its own stored key.
  const [unlocked, setUnlocked] = useState<{ owner: string; key: Uint8Array | null } | null>(null)
  // Memoized: the load effect depends on its identity.
  const secret = useMemo(
    () => (owner && unlocked?.owner === ownerKey ? unlocked.key : storedKey(owner)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ownerKey, unlocked],
  )
  const setSecret = (key: Uint8Array | null) => { if (ownerKey) setUnlocked({ owner: ownerKey, key }) }
  const [loaded, setLoaded] = useState<{ owner: string; slots: DarkSlot[]; tokens: bigint } | null>(null)
  const current = ownerKey && loaded?.owner === ownerKey ? loaded : null
  const slots = current?.slots ?? null
  const tokens = current?.tokens ?? null
  const [settings, setSettings] = useState<DarkSettings | null>(null)
  const [prices, setPrices] = useState<DarkPrice[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  // Computations this browser queued, per account index, with the account's update count once queued.
  const awaiting = useRef<{ owner: string | null; byIndex: Map<number, { updates: number; label: string }> }>({ owner: null, byIndex: new Map() })
  const generation = useRef(0)

  const pending = slots?.some((slot) => slot.state && slot.state.pending !== 0) ?? false
  useEffect(() => {
    if (!darkConfigured || (!active && !owner)) return
    let live = true
    if (awaiting.current.owner !== ownerKey) awaiting.current = { owner: ownerKey, byIndex: new Map() }
    const load = async () => {
      const request = ++generation.current
      try {
        const program = darkProgram(provider)
        // The config (market list, timeouts) is read until it loads; prices are read like the program reads them.
        const config = settings ?? await program.account.darkConfig.fetch(darkConfig)
        if (!settings && live) setSettings(config)
        const markets = config.markets.slice(0, config.marketCount)
        const [slot, marketStates] = await Promise.all([
          connection.getSlot('confirmed'),
          venue.account.market.fetchMultiple(markets, 'confirmed'),
        ])
        const nextPrices = marketStates.map((m): DarkPrice => m
          ? { mark: BigInt(m.markPrice.toString()), spreadBps: BigInt(m.halfSpreadBps), open: m.markPrice.gtn(0) && slot - m.markUpdatedSlot.toNumber() <= m.maxStalenessSlots.toNumber() }
          : { mark: 0n, spreadBps: 0n, open: false })
        if (!owner) {
          if (live && request === generation.current) { setPrices(nextPrices); setError(null) }
          return
        }
        const addresses = Array.from({ length: ACCOUNT_SLOTS }, (_, index) => darkAccountAddress(owner, index))
        const [states, balance] = await Promise.all([
          program.account.darkAccount.fetchMultiple(addresses, 'confirmed'),
          connection.getTokenAccountBalance(darkTokenAccount(owner), 'confirmed').then((r) => BigInt(r.value.amount), () => 0n),
        ])
        const timeout = config.pendingTimeoutSlots.toNumber()
        const next = await Promise.all(states.map(async (state, index): Promise<DarkSlot> => {
          const base = { index, address: addresses[index], state, view: null, foreignKey: false, unreadable: false,
            timedOut: !!state && state.pending !== 0 && slot >= state.pendingSince.toNumber() + timeout }
          if (!state || !secret || !state.initialized) return base
          try {
            if (!await ownsKey(secret, state)) return { ...base, foreignKey: true }
            return { ...base, view: await decryptView(provider, secret, state) }
          } catch {
            return { ...base, unreadable: true }
          }
        }))
        // A slower, older poll must not overwrite a newer one.
        if (!live || request !== generation.current) return
        setPrices(nextPrices)
        setLoaded({ owner: owner.toBase58(), slots: next, tokens: balance })
        setError(null)
        for (const item of next) announce(item)
      } catch (e) {
        if (live && request === generation.current) setError(errText(e))
      }
    }
    void load()
    const timer = setInterval(load, pending || awaiting.current.byIndex.size ? 2_500 : active ? 10_000 : 20_000)
    return () => { live = false; clearInterval(timer) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownerKey, provider, secret, pending, tick, settings, active])

  /** Toasts the result of a computation this browser queued, once its callback lands. */
  function announce(slot: DarkSlot) {
    const wait = awaiting.current.byIndex.get(slot.index)
    if (!wait || !slot.state || slot.state.pending !== 0) return
    awaiting.current.byIndex.delete(slot.index)
    if (slot.state.updates.toNumber() <= wait.updates) {
      notifications.show({ title: wait.label, message: 'The computation did not complete; nothing changed. Try again.', color: 'short' })
      return
    }
    const view = slot.view
    if (!view) return
    const parts = [view.event !== 'nothing' ? STATUS_TEXT[view.event] : '', STATUS_TEXT[view.status]].filter(Boolean)
    notifications.show({ title: wait.label, message: parts.join(' · ') || 'Done', color: isRejection(view.status) ? 'short' : 'long' })
  }

  const refresh = useCallback(() => setTick((t) => t + 1), [])

  async function fetchState(index: number) {
    if (!owner) return null
    return darkProgram(provider).account.darkAccount.fetchNullable(darkAccountAddress(owner, index), 'confirmed').catch(() => null)
  }

  /** Waits (up to ~40 s) until no computation is pending on the account; true once idle. */
  async function waitIdle(index: number) {
    for (let attempt = 0; attempt < 16; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 2_500))
      const state = await fetchState(index)
      if (state && state.pending === 0) return true
    }
    return false
  }

  // Set synchronously, before React commits `busy`, so a double click cannot send twice.
  const running = useRef(false)

  async function run<T>(label: string, action: () => Promise<T>, index?: number) {
    if (running.current) return null
    running.current = true
    setBusy(label)
    try {
      // The update count before sending: our callback advances it past this. Read before each attempt, because a
      // keeper check that finished in between advances it too.
      const before = async () => index === undefined ? 0 : (await fetchState(index))?.updates.toNumber() ?? 0
      let updates = await before()
      let result: T
      try {
        result = await action()
      } catch (e) {
        // The keeper's periodic check holds the account for a few seconds: wait for it, then send once more.
        if (index === undefined || !/Another computation for this account is pending|\bPending\b/.test(errText(e))) throw e
        setBusy(`${label}: waiting for a keeper check to finish`)
        if (!await waitIdle(index)) throw e
        updates = await before()
        result = await action()
      }
      if (index !== undefined) {
        awaiting.current.byIndex.set(index, { updates, label })
      } else {
        notifications.show({ title: label, message: 'Confirmed', color: 'long' })
      }
      refresh()
      return result
    } catch (e) {
      notifications.show({ title: label, message: errText(e), color: 'short', autoClose: 8000 })
      return null
    } finally {
      running.current = false
      setBusy(null)
    }
  }

  const markets = settings ? settings.markets.slice(0, settings.marketCount) : null
  const client = wallet && markets ? new DarkClient(provider, markets) : null

  return {
    configured: darkConfigured,
    owner,
    secret,
    canSign: !!signMessage,
    slots,
    markets,
    prices,
    tokens,
    busy,
    error,
    refresh,
    unlock: async () => {
      if (!owner || !signMessage) {
        notifications.show({ title: 'Viewing key', message: 'This wallet cannot sign messages.', color: 'short' })
        return
      }
      try {
        const key = await deriveViewingKey(signMessage)
        try { sessionStorage.setItem(keyStorage(owner), toHex(key)) } catch { /* private mode: keep it in memory */ }
        setSecret(key)
      } catch (e) {
        notifications.show({ title: 'Viewing key', message: errText(e), color: 'short' })
      }
    },
    /** Forgets every viewing key this tab holds, for any wallet. */
    lock: () => {
      try {
        for (const key of Object.keys(sessionStorage)) if (key.startsWith(KEY_PREFIX)) sessionStorage.removeItem(key)
      } catch { /* storage unavailable */ }
      setSecret(null)
      // Drop everything decrypted with the key, so nothing (positions, chart lines, counts) outlives the lock.
      setLoaded(null)
      awaiting.current.byIndex.clear()
      generation.current++
    },
    open: (index: number) => client && secret ? run('Open dark account', () => client.open(index, secret)) : null,
    faucet: (amount: bigint) => client ? run('Test dUSDC', () => client.faucet(amount)) : null,
    deposit: (index: number, amount: bigint) => client ? run('Deposit', () => client.deposit(index, amount)) : null,
    execute: (index: number, order: DarkOrder, label: string) =>
      client && secret ? run(label, () => client.execute(index, secret, order), index) : null,
    check: (index: number) => client ? run('Check', () => client.check(index), index) : null,
    withdraw: (index: number, amount: bigint) => client ? run('Withdraw', () => client.withdraw(index, amount), index) : null,
    claim: (index: number) => client ? run('Claim withdrawal', () => client.claim(index)) : null,
    clearPending: (index: number) => client ? run('Clear timed-out request', () => client.clearPending(index)) : null,
  }
}
export type Dark = ReturnType<typeof useDark>
