import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAnchorWallet, useWallet } from '@solana/wallet-adapter-react'
import type { PublicKey } from '@solana/web3.js'
import { errText } from '../format'
import { notifications } from '../notifications'
import { connection, makeWalletProvider, readonlyProvider } from '../wallet'
import { useMarketList } from '../marketApi'
import { MARKETS } from '../markets'
import {
  ACCOUNT_SLOTS, darkAccountAddress, darkConfig, darkConfigured, darkProgram, darkTokenAccount, decryptView, deriveViewingKey,
  DarkClient, type DarkAccountState, type DarkOrder,
} from '../dark'
import { isRejection, STATUS_TEXT, type DarkView } from '../darkMath'

export type DarkSlot = {
  index: number
  address: PublicKey
  state: DarkAccountState | null
  view: DarkView | null
  /** The account was opened with a different viewing key than this browser's. */
  foreignKey: boolean
}

const keyStorage = (owner: PublicKey) => `shroud:dark-key:${owner.toBase58()}`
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

/** Shroud Dark state for the connected wallet: its dark accounts, decrypted views, balances and actions. */
export function useDark() {
  const wallet = useAnchorWallet()
  const { signMessage } = useWallet()
  const owner = wallet?.publicKey ?? null
  const provider = useMemo(() => (wallet ? makeWalletProvider(wallet) : readonlyProvider), [wallet])
  // The key unlocked in this tab, for the wallet it belongs to; another wallet falls back to its own stored key.
  const [unlocked, setUnlocked] = useState<{ owner: string; key: Uint8Array | null } | null>(null)
  // Memoized: the load effect depends on its identity.
  const secret = useMemo(
    () => (owner && unlocked?.owner === owner.toBase58() ? unlocked.key : storedKey(owner)),
    [owner, unlocked],
  )
  const setSecret = (key: Uint8Array | null) => { if (owner) setUnlocked({ owner: owner.toBase58(), key }) }
  const [loaded, setLoaded] = useState<{ owner: string; slots: DarkSlot[]; tokens: bigint } | null>(null)
  const current = owner && loaded?.owner === owner.toBase58() ? loaded : null
  const slots = current?.slots ?? null
  const tokens = current?.tokens ?? null
  const [markets, setMarkets] = useState<PublicKey[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  const { rows } = useMarketList(darkConfigured)
  const awaiting = useRef<Map<number, { updates: number; label: string }>>(new Map())

  // The configured market accounts (index order = markets.json order).
  useEffect(() => {
    if (!darkConfigured) return
    let live = true
    darkProgram(readonlyProvider).account.darkConfig.fetch(darkConfig)
      .then((config) => { if (live) setMarkets(config.markets.slice(0, config.marketCount)) })
      .catch((e) => { if (live) setError(`Dark venue unavailable: ${errText(e)}`) })
    return () => { live = false }
  }, [])

  const pending = slots?.some((slot) => slot.state && slot.state.pending !== 0) ?? false
  useEffect(() => {
    if (!owner || !darkConfigured) return
    let live = true
    const load = async () => {
      try {
        const program = darkProgram(provider)
        const addresses = Array.from({ length: ACCOUNT_SLOTS }, (_, index) => darkAccountAddress(owner, index))
        const [states, balance] = await Promise.all([
          program.account.darkAccount.fetchMultiple(addresses, 'confirmed'),
          connection.getTokenAccountBalance(darkTokenAccount(owner), 'confirmed').then((r) => BigInt(r.value.amount), () => 0n),
        ])
        const next = await Promise.all(states.map(async (state, index): Promise<DarkSlot> => {
          const view = state && secret ? await decryptView(provider, secret, state).catch(() => null) : null
          return { index, address: addresses[index], state, view, foreignKey: !!state?.initialized && !!secret && !view }
        }))
        if (!live) return
        setLoaded({ owner: owner.toBase58(), slots: next, tokens: balance })
        setError(null)
        for (const slot of next) announce(slot)
      } catch (e) {
        if (live) setError(errText(e))
      }
    }
    void load()
    const timer = setInterval(load, pending || awaiting.current.size ? 2_500 : 10_000)
    return () => { live = false; clearInterval(timer) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [owner, provider, secret, pending, tick])

  /** Toasts the result of a computation this browser queued, once its callback lands. */
  function announce(slot: DarkSlot) {
    const wait = awaiting.current.get(slot.index)
    if (!wait || !slot.state || slot.state.pending !== 0) return
    awaiting.current.delete(slot.index)
    if (slot.state.updates.toNumber() === wait.updates) {
      notifications.show({ title: wait.label, message: 'The computation did not complete; nothing changed. Try again.', color: 'short' })
      return
    }
    const view = slot.view
    if (!view) return
    const parts = [view.event !== 'nothing' ? STATUS_TEXT[view.event] : '', STATUS_TEXT[view.status]].filter(Boolean)
    notifications.show({
      title: wait.label, message: parts.join(' · ') || 'Done', color: isRejection(view.status) ? 'short' : 'long',
    })
  }

  const refresh = useCallback(() => setTick((t) => t + 1), [])

  async function run<T>(label: string, action: () => Promise<T>, index?: number) {
    setBusy(label)
    try {
      const updates = index === undefined ? null : slots?.[index]?.state?.updates.toNumber() ?? 0
      const result = await action()
      if (index !== undefined && updates !== null) awaiting.current.set(index, { updates, label })
      else notifications.show({ title: label, message: 'Confirmed', color: 'long' })
      refresh()
      return result
    } catch (e) {
      notifications.show({ title: label, message: errText(e), color: 'short', autoClose: 8000 })
      return null
    } finally {
      setBusy(null)
    }
  }

  const client = wallet && markets ? new DarkClient(provider, markets) : null

  return {
    configured: darkConfigured,
    owner,
    secret,
    slots,
    markets,
    tokens,
    busy,
    error,
    rows,
    refresh,
    marketOf: (index: number) => MARKETS[index],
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
    lock: () => {
      if (owner) try { sessionStorage.removeItem(keyStorage(owner)) } catch { /* ignore */ }
      setSecret(null)
    },
    open: (index: number) => client && secret ? run('Open dark account', () => client.open(index, secret)) : null,
    faucet: (amount: bigint) => client ? run('Test dUSDC', () => client.faucet(amount)) : null,
    deposit: (index: number, amount: bigint) => client ? run('Deposit', () => client.deposit(index, amount)) : null,
    execute: (index: number, order: DarkOrder, label: string) =>
      client && secret ? run(label, () => client.execute(index, secret, order), index) : null,
    check: (index: number) => client ? run('Check', () => client.check(index), index) : null,
    withdraw: (index: number, amount: bigint) => client ? run('Withdraw', () => client.withdraw(index, amount), index) : null,
    claim: (index: number) => client ? run('Claim withdrawal', () => client.claim(index)) : null,
  }
}
export type Dark = ReturnType<typeof useDark>
