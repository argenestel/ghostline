import { useState, type ReactNode } from 'react'
import { useWalletModal } from '@solana/wallet-adapter-react-ui'
import { Badge, Button, Callout, Flex, Heading, SegmentedControl, Select, Spinner, Text } from '@radix-ui/themes'
import { EyeOff, KeyRound, Lock, ShieldCheck } from 'lucide-react'
import { explorerAddr, isDevnet } from '../../config'
import { dollars, short } from '../../format'
import { fmtPrice, MARKETS, type Market } from '../../markets'
import { ORDER, PENDING_KIND } from '../../dark'
import {
  equity, isRejection, leverage, liquidationPrice, NO_MARKET, notional, openingMargin, parseScaled, pnl, quote,
  STATUS_TEXT, withdrawable, type DarkView as View,
} from '../../darkMath'
import { useDark, type Dark, type DarkPrice, type DarkSlot } from '../../hooks/useDark'
import { DecimalField } from '../Controls'
import './Dark.css'

const FAUCET = 1_000_000_000n // 1,000 dUSDC
const usd = (micro: bigint) => dollars(Number(micro) / 1e6)
const signedUsd = (micro: bigint) => `${micro >= 0n ? '+' : '−'}${usd(micro < 0n ? -micro : micro)}`
/** Exact decimal text of a micro amount (no rounding, so Max never exceeds what is available). */
const exact = (micro: bigint) => {
  const digits = micro.toString().padStart(7, '0')
  return `${digits.slice(0, -6)}.${digits.slice(-6)}`.replace(/\.?0+$/, '')
}
const units = (lots: bigint) => (Number(lots) / 1000).toLocaleString('en-US', { maximumFractionDigits: 3 })
/** A price without a known market (after a stop or liquidation the view no longer names one). */
const anyPrice = (micro: bigint) => '$' + (Number(micro) / 1e6).toLocaleString('en-US', { maximumSignificantDigits: 7 })

export default function DarkView() {
  const dark = useDark()
  const { setVisible } = useWalletModal()
  const [selected, setSelected] = useState(0)

  if (!dark.configured) {
    return <Callout.Root color="amber"><Callout.Text>The dark venue is not deployed on this network yet.</Callout.Text></Callout.Root>
  }
  const slot = dark.slots?.[selected] ?? null
  return (
    <div className="dark">
      <header className="dark-intro">
        <Flex align="center" gap="2"><EyeOff size={18} aria-hidden="true" /><Heading as="h1" size="5">Dark</Heading>
          {isDevnet && <Badge variant="soft" color="gray">Devnet</Badge>}</Flex>
        <Text as="p" size="2" className="muted">
          Every position is encrypted. Market, side, size, entry, stops and PnL are visible only to you; the venue settles
          them inside Arcium MPC against the oracle mark, and nobody (traders, keepers, the operator) can read them.
        </Text>
      </header>
      {!dark.owner ? (
        <Gate icon={<Lock size={18} aria-hidden="true" />} title="Connect a wallet" body="Your dark accounts belong to your wallet.">
          <Button onClick={() => setVisible(true)}>Connect wallet</Button>
        </Gate>
      ) : !dark.secret ? (
        <Gate icon={<KeyRound size={18} aria-hidden="true" />} title="Create your viewing key"
          body="Sign a message (not a transaction) to derive the key that decrypts your positions in this browser. The same wallet gives the same key on any device; it is never sent anywhere.">
          {dark.canSign ? <Button onClick={dark.unlock}>Sign to unlock</Button>
            : <Callout.Root color="amber" size="1"><Callout.Text>This wallet cannot sign messages. Connect a wallet that can (Phantom, Solflare, Backpack) to use Dark.</Callout.Text></Callout.Root>}
        </Gate>
      ) : (
        <div className="dark-grid">
          <Accounts dark={dark} selected={selected} onSelect={setSelected} />
          <section className="dark-main" aria-label="Position and order">
            <Position dark={dark} slot={slot} />
            <Ticket key={`ticket-${selected}`} dark={dark} slot={slot} />
            <Funds key={`funds-${selected}`} dark={dark} slot={slot} />
            <Text as="p" size="1" className="muted dark-status" role="status" aria-live="polite">
              {dark.busy ? `${dark.busy}…` : slot?.state?.pending ? 'Computing in Arcium MPC…' : ''}
            </Text>
          </section>
          <ChainView slot={slot} />
        </div>
      )}
      {dark.error && <Callout.Root color="amber" size="1" role="alert"><Callout.Text>{dark.error}</Callout.Text></Callout.Root>}
    </div>
  )
}

function Gate({ icon, title, body, children }: { icon: ReactNode; title: string; body: string; children: ReactNode }) {
  return (
    <div className="dark-gate">
      {icon}
      <Heading as="h2" size="3">{title}</Heading>
      <Text as="p" size="2" className="muted">{body}</Text>
      {children}
    </div>
  )
}

const priceOf = (dark: Dark, market: number): DarkPrice | null => dark.prices?.[market] ?? null
// Branded so the false branch keeps View (a flat account still has collateral).
const hasPosition = (view: View | null): view is View & { readonly open: unique symbol } => !!view && view.lots > 0n && view.market !== NO_MARKET

function slotLabel(slot: DarkSlot) {
  if (!slot.state) return 'Not opened'
  if (slot.state.pending) return `${PENDING_KIND[slot.state.pending]} computing…`
  if (slot.foreignKey) return 'Other viewing key'
  if (slot.unreadable) return 'Decrypting…'
  if (!slot.view) return slot.state.uncredited.gtn(0) ? 'Funded, waiting for first order' : 'Empty'
  if (hasPosition(slot.view)) return `${MARKETS[slot.view.market]?.label ?? '?'} ${slot.view.isLong ? 'Long' : 'Short'} ${units(slot.view.lots)}`
  return `Flat · ${usd(slot.view.collateral)}`
}

function Accounts({ dark, selected, onSelect }: { dark: Dark; selected: number; onSelect: (index: number) => void }) {
  const slots = dark.slots
  const firstFree = slots?.find((slot) => !slot.state)?.index ?? null
  const shown = slots?.filter((slot) => slot.state || slot.index === firstFree) ?? []
  return (
    <nav className="dark-accounts" aria-label="Dark accounts">
      <Text size="1" className="dark-label">Accounts · one hidden position each</Text>
      {!slots ? <Spinner /> : shown.map((slot) => {
        const view = slot.view
        const price = hasPosition(view) ? priceOf(dark, view.market) : null
        const value = hasPosition(view) && price?.mark ? pnl(view, price.mark) : null
        return (
          <button key={slot.index} type="button" className="dark-account" aria-current={slot.index === selected || undefined} onClick={() => onSelect(slot.index)}>
            <span className="dark-account-index">#{slot.index + 1}</span>
            <span>{slotLabel(slot)}</span>
            {value !== null && <span className="dark-pnl" data-tone={value >= 0n ? 'long' : 'short'}>{signedUsd(value)}</span>}
          </button>
        )
      })}
      <Flex direction="column" gap="1" className="dark-wallet">
        <Text size="1" className="muted">Wallet: {dark.tokens === null ? '—' : (Number(dark.tokens) / 1e6).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} dUSDC</Text>
        {isDevnet && <Button size="1" variant="soft" color="cyan" disabled={!!dark.busy} onClick={() => dark.faucet(FAUCET)}>Get 1,000 test dUSDC</Button>}
        <Button size="1" variant="ghost" color="gray" onClick={dark.lock}>Forget viewing keys</Button>
      </Flex>
    </nav>
  )
}

function Position({ dark, slot }: { dark: Dark; slot: DarkSlot | null }) {
  if (!slot) {
    return <div className="dark-card dark-empty"><Flex align="center" gap="2"><Spinner /><Text size="2" className="muted">Loading your dark accounts…</Text></Flex></div>
  }
  if (!slot.state) {
    return (
      <div className="dark-card dark-empty">
        <Text size="2">Account #{slot.index + 1} is not opened yet.</Text>
        <Button disabled={!!dark.busy} onClick={() => dark.open(slot.index)}>Open dark account</Button>
        <Text size="1" className="muted">Rent ≈ 0.006 SOL. The account stores only ciphertext.</Text>
      </div>
    )
  }
  if (slot.foreignKey) {
    return <Callout.Root color="amber"><Callout.Text>This account was opened with another viewing key, so this browser cannot decrypt it.</Callout.Text></Callout.Root>
  }
  const pending = slot.state.pending !== 0
  const view = slot.view
  const m = hasPosition(view) ? MARKETS[view.market] : null
  const price = hasPosition(view) ? priceOf(dark, view.market) : null
  const mark = price?.mark || null
  const value = view && mark ? pnl(view, mark) : null
  const liq = view ? liquidationPrice(view) : null
  const lev = view && mark ? leverage(view, mark) : null
  const last = view ? [view.event !== 'nothing' ? STATUS_TEXT[view.event] : '', STATUS_TEXT[view.status]].filter(Boolean).join(' · ') : ''
  const fillMarket = view && view.market !== NO_MARKET ? MARKETS[view.market] : null
  return (
    <div className="dark-card" aria-busy={pending || undefined}>
      <Flex justify="between" align="center" gap="3" wrap="wrap">
        <Heading as="h2" size="3">
          {hasPosition(view) && m ? <>{m.label} <Badge color={view.isLong ? 'jade' : 'tomato'} variant="soft">{view.isLong ? 'Long' : 'Short'}</Badge></> : 'No open position'}
        </Heading>
        {pending ? (
          <Flex align="center" gap="2">
            {slot.timedOut ? <>
              <Text size="1" className="muted">The request timed out; nothing changed.</Text>
              <Button size="1" variant="soft" color="amber" disabled={!!dark.busy} onClick={() => dark.clearPending(slot.index)}>Clear and retry</Button>
            </> : <><Spinner size="1" /><Text size="1" className="muted">{PENDING_KIND[slot.state.pending]} computing in Arcium MPC (≈6 s)…</Text></>}
          </Flex>
        ) : <Button size="1" variant="soft" color="gray" disabled={!!dark.busy} onClick={() => dark.check(slot.index)}>Check now</Button>}
      </Flex>
      {slot.unreadable && <Text as="p" size="1" className="muted">Could not decrypt just now; retrying.</Text>}
      {view ? (
        <dl className="dark-stats">
          {hasPosition(view) && m && <>
            <Stat label="Size">{units(view.lots)} {m.ticker}</Stat>
            <Stat label="Entry">{fmtPrice(view.entry, m)}</Stat>
            <Stat label="Mark">{mark ? <>{fmtPrice(mark, m)}{price && !price.open && <Badge ml="1" color="amber" variant="soft">closed</Badge>}</> : '—'}</Stat>
            <Stat label="Unrealized PnL" tone={value === null ? undefined : value >= 0n ? 'long' : 'short'}>{value === null ? '—' : signedUsd(value)}</Stat>
            <Stat label="Liquidation">{liq === null ? '—' : liq === 0n ? 'None (under 1×)' : fmtPrice(liq, m)}</Stat>
            <Stat label="Leverage">{lev === null ? '—' : `${lev.toFixed(2)}×`}</Stat>
            <Stat label="Stop-loss">{view.stop ? fmtPrice(view.stop, m) : '—'}</Stat>
            <Stat label="Take-profit">{view.take ? fmtPrice(view.take, m) : '—'}</Stat>
          </>}
          <Stat label="Collateral">{usd(view.collateral)}</Stat>
          {hasPosition(view) && mark && <Stat label="Equity">{usd(equity(view, mark))}</Stat>}
          <Stat label="Free to withdraw">{usd(withdrawable(view, price?.open ? mark : null))}</Stat>
        </dl>
      ) : !slot.unreadable && (
        <Text as="p" size="2" className="muted">Deposit dUSDC, then place an order. The deposit is credited by your first computation.</Text>
      )}
      {slot.state.uncredited.gtn(0) && <Text as="p" size="1" className="muted">{usd(BigInt(slot.state.uncredited.toString()))} deposited, credited by the next computation.</Text>}
      {last && <Text as="p" size="1" className="dark-last" aria-live="polite" data-tone={view && isRejection(view.status) ? 'short' : undefined}>
        Last result: {last}{view?.fill ? ` at ${fillMarket ? fmtPrice(view.fill, fillMarket) : anyPrice(view.fill)}` : ''}
      </Text>}
    </div>
  )
}

function Stat({ label, tone, children }: { label: string; tone?: 'long' | 'short'; children: ReactNode }) {
  return <div><dt>{label}</dt><dd data-tone={tone}>{children}</dd></div>
}

/** Why a stop or take-profit level is on the wrong side of the mark for this side, or ''. */
function triggerProblem(isLong: boolean, mark: bigint | null, stop: bigint, take: bigint, m: Market) {
  if (!mark) return ''
  if (stop && (isLong ? stop >= mark : stop <= mark)) return `A ${isLong ? 'long' : 'short'}’s stop-loss must be ${isLong ? 'below' : 'above'} the mark (${fmtPrice(mark, m)}).`
  if (take && (isLong ? take <= mark : take >= mark)) return `A ${isLong ? 'long' : 'short'}’s take-profit must be ${isLong ? 'above' : 'below'} the mark (${fmtPrice(mark, m)}).`
  return ''
}

function Ticket({ dark, slot }: { dark: Dark; slot: DarkSlot | null }) {
  const view = slot?.view ?? null
  const locked = hasPosition(view) ? view.market : null
  const [chosen, setMarket] = useState(0)
  // An account with a position can only trade its own market (the circuit rejects others).
  const market = locked ?? chosen
  const [side, setSide] = useState<'long' | 'short'>('long')
  const [size, setSize] = useState('')
  const [stop, setStop] = useState('')
  const [take, setTake] = useState('')
  if (!slot?.state || slot.foreignKey) return null
  const m = MARKETS[market]
  const price = priceOf(dark, market)
  const mark = price?.mark || null
  const open = !!price?.open
  const lots = parseScaled(size, 3)
  const stopIn = stop ? parseScaled(stop, 6) : 0n
  const takeIn = take ? parseScaled(take, 6) : 0n
  const fill = mark ? quote(mark, price!.spreadBps, side === 'long') : null
  const margin = lots && mark ? openingMargin(lots, mark, price!.spreadBps) : null
  const busy = !!dark.busy || slot.state.pending !== 0
  const inputsValid = stopIn !== null && takeIn !== null
  // Trading on an open position keeps its triggers unless new ones are typed (an order replaces both).
  const keepTriggers = hasPosition(view)
  const orderStop = stopIn || (keepTriggers ? view.stop : 0n)
  const orderTake = takeIn || (keepTriggers ? view.take : 0n)
  const resultLong = hasPosition(view) && view.isLong !== (side === 'long') && lots !== null && lots < view.lots ? view.isLong : side === 'long'
  const problem = inputsValid ? triggerProblem(resultLong, mark, orderStop ?? 0n, orderTake ?? 0n, m) : ''
  const triggerSideProblem = hasPosition(view) && inputsValid ? triggerProblem(view.isLong, mark, stopIn ?? 0n, takeIn ?? 0n, m) : ''
  const order = (kind: number) => ({ kind, market, isLong: side === 'long', lots: lots ?? 0n, stop: orderStop ?? 0n, take: orderTake ?? 0n })
  const clearing = hasPosition(view) && !stop && !take && (view.stop > 0n || view.take > 0n)
  return (
    <form className="dark-card dark-ticket" onSubmit={(event) => {
      event.preventDefault()
      if (lots && inputsValid && !problem) void dark.execute(slot.index, order(ORDER.trade), `${side === 'long' ? 'Buy' : 'Sell'} ${units(lots)} ${m.ticker}`)
    }}>
      <Heading as="h2" size="3">Encrypted order</Heading>
      <Flex gap="2" wrap="wrap" align="end">
        <label className="dark-field">
          <Text size="1" className="muted">Market</Text>
          <Select.Root value={String(market)} onValueChange={(v) => setMarket(Number(v))} disabled={locked !== null}>
            <Select.Trigger aria-label="Market" />
            <Select.Content>{MARKETS.slice(0, dark.markets?.length ?? 8).map((item, index) => (
              <Select.Item key={item.symbol} value={String(index)}>{item.label}{dark.prices && !dark.prices[index]?.open ? ' · closed' : ''}</Select.Item>
            ))}</Select.Content>
          </Select.Root>
        </label>
        <SegmentedControl.Root value={side} onValueChange={(v) => setSide(v as 'long' | 'short')} aria-label="Side">
          <SegmentedControl.Item value="long">Long</SegmentedControl.Item>
          <SegmentedControl.Item value="short">Short</SegmentedControl.Item>
        </SegmentedControl.Root>
      </Flex>
      {locked !== null && <Text size="1" className="muted">This account holds a {m.label} position. Use another account for another market.</Text>}
      {price && !open && <Callout.Root color="amber" size="1"><Callout.Text>{m.label} is closed (its mark is stale), so orders on it are rejected. Try again when it reopens.</Callout.Text></Callout.Root>}
      <DecimalField id="dark-size" label="Size" value={size} unit={m.ticker} onChange={setSize} invalid={!!size && !lots} describedBy="dark-size-hint" />
      <Flex gap="2" wrap="wrap">
        <DecimalField id="dark-stop" label={hasPosition(view) ? 'Stop-loss' : 'Stop-loss (optional)'} value={stop} unit="USD" onChange={setStop} invalid={stopIn === null || !!problem} describedBy="dark-trigger-hint" />
        <DecimalField id="dark-take" label={hasPosition(view) ? 'Take-profit' : 'Take-profit (optional)'} value={take} unit="USD" onChange={setTake} invalid={takeIn === null || !!problem} describedBy="dark-trigger-hint" />
      </Flex>
      <Text id="dark-size-hint" size="1" className="muted">
        {!!size && !lots ? 'Size: a positive amount with at most 3 decimals. ' : ''}
        {fill === null ? 'No mark for this market yet.' : <>Fill ≈ {fmtPrice(fill, m)}{lots ? <> · notional {usd(notional(lots, fill))} · needs ≈ {margin === null ? '—' : usd(margin)} (10% + spread)</> : null}</>}
      </Text>
      <Text id="dark-trigger-hint" size="1" className={problem || triggerSideProblem ? 'dark-warn' : 'muted'}>
        {problem || triggerSideProblem || (keepTriggers
          ? 'Blank keeps the current stop and take-profit. Triggers fire at the mark inside MPC.'
          : 'Long: stop below, take-profit above. Short: the reverse. Triggers fire at the mark inside MPC.')}
      </Text>
      <Flex gap="2" wrap="wrap">
        <Button type="submit" color={side === 'long' ? 'jade' : 'tomato'} disabled={busy || !lots || !inputsValid || !!problem || !open}>
          <ShieldCheck size={15} aria-hidden="true" />{side === 'long' ? 'Buy' : 'Sell'} encrypted
        </Button>
        {hasPosition(view) && <>
          <Button type="button" variant="soft" color="gray" disabled={busy || !inputsValid || !!triggerSideProblem || (!stop && !take && !clearing)}
            onClick={() => dark.execute(slot.index, { ...order(ORDER.setTriggers), lots: 0n, stop: stopIn ?? 0n, take: takeIn ?? 0n }, clearing ? 'Clear triggers' : 'Update triggers')}>
            {clearing ? 'Clear stop and take-profit' : 'Set stop / take-profit'}
          </Button>
          <Button type="button" variant="soft" color="gray" disabled={busy || !open}
            onClick={() => dark.execute(slot.index, { ...order(ORDER.close), lots: 0n }, 'Close position')}>Close position</Button>
        </>}
      </Flex>
    </form>
  )
}

function Funds({ dark, slot }: { dark: Dark; slot: DarkSlot | null }) {
  const [amount, setAmount] = useState('')
  if (!slot?.state || slot.foreignKey) return null
  const micro = parseScaled(amount, 6)
  const view = slot.view
  const price = hasPosition(view) ? priceOf(dark, view.market) : null
  const marketClosed = hasPosition(view) && !price?.open
  const free = view ? withdrawable(view, price?.open ? price.mark : null) : 0n
  const payout = BigInt(slot.state.payout.toString())
  const busy = !!dark.busy || slot.state.pending !== 0
  const wallet = dark.tokens ?? 0n
  const depositReason = !micro ? '' : micro > wallet ? 'More than your wallet holds.' : ''
  // A withdrawal while the position's market is closed would be rejected, and the rejection is public.
  const withdrawReason = payout > 0n ? 'Claim the approved withdrawal first.'
    : marketClosed ? 'Your position’s market is closed; withdraw when it reopens.'
    : micro && micro > free ? `More than the ${usd(free)} free to withdraw.` : ''
  return (
    <div className="dark-card dark-funds">
      <Heading as="h2" size="3">Funds</Heading>
      {payout > 0n && (
        <Callout.Root color="jade" size="1"><Callout.Text>
          Withdrawal of {usd(payout)} approved.{' '}
          <Button size="1" variant="soft" disabled={!!dark.busy} onClick={() => dark.claim(slot.index)}>Claim to wallet</Button>{' '}
          (the keeper also pays it out within a minute)
        </Callout.Text></Callout.Root>
      )}
      <DecimalField id="dark-amount" label="Amount" value={amount} unit="dUSDC" onChange={setAmount} invalid={!!amount && !micro} describedBy="dark-funds-hint" />
      <Flex gap="2" wrap="wrap" align="center">
        <Button variant="surface" color="gray" disabled={busy || !micro || !!depositReason} onClick={() => micro && dark.deposit(slot.index, micro)}>Deposit</Button>
        <Button variant="surface" color="gray" disabled={busy || !micro || !!withdrawReason} onClick={() => micro && dark.withdraw(slot.index, micro)}>Withdraw</Button>
        <Button size="1" type="button" variant="ghost" color="gray" disabled={!wallet} onClick={() => setAmount(exact(wallet))}>Wallet max</Button>
        <Button size="1" type="button" variant="ghost" color="gray" disabled={!free || marketClosed} onClick={() => setAmount(exact(free))}>Free max</Button>
      </Flex>
      <Text id="dark-funds-hint" size="1" className={depositReason || withdrawReason ? 'dark-warn' : 'muted'}>
        {!!amount && !micro ? 'Amount: up to 6 decimals. ' : ''}{depositReason || withdrawReason ||
          `Deposit and withdrawal amounts are public token transfers; what you do with them is not. Free to withdraw: ${usd(free)}.`}
      </Text>
    </div>
  )
}

const hex = (bytes: number[]) => bytes.slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('')

function ChainView({ slot }: { slot: DarkSlot | null }) {
  const state = slot?.state ?? null
  return (
    <aside className="dark-chain" aria-label="What the chain sees">
      <Heading as="h2" size="3">What the chain sees</Heading>
      {!slot || !state ? <Text size="1" className="muted">Open an account to see its public record.</Text> : <>
        <dl className="dark-public">
          <div><dt>Account</dt><dd><a href={explorerAddr(slot.address.toBase58())} target="_blank" rel="noreferrer">{short(slot.address)}</a></dd></div>
          <div><dt>Owner</dt><dd>{short(state.owner)}</dd></div>
          <div><dt>Market</dt><dd className="dark-hidden">encrypted</dd></div>
          <div><dt>Side, size, entry</dt><dd className="dark-hidden">encrypted</dd></div>
          <div><dt>Stop, take-profit</dt><dd className="dark-hidden">encrypted</dd></div>
          <div><dt>Collateral, PnL</dt><dd className="dark-hidden">encrypted</dd></div>
          <div><dt>Deposits not yet credited</dt><dd>{exact(BigInt(state.uncredited.toString()))} dUSDC</dd></div>
          <div><dt>Approved withdrawal</dt><dd>{exact(BigInt(state.payout.toString()))} dUSDC</dd></div>
          <div><dt>Request in flight</dt><dd>{state.pending ? PENDING_KIND[state.pending] : 'none'}</dd></div>
          <div><dt>Computations</dt><dd>{state.updates.toString()}</dd></div>
        </dl>
        <Text size="1" className="dark-label">Stored state (first bytes of each ciphertext)</Text>
        <ol className="dark-cipher">{state.state.map((row, i) => <li key={i}>{hex(row)}…</li>)}</ol>
        <Text as="p" size="1" className="muted">
          Every computation receives all 8 market marks, so even which market an account trades is hidden. Keepers check
          every funded account the same way and cannot tell which ones hold positions. Public: deposit and withdrawal
          amounts, and when you send a request.
        </Text>
      </>}
    </aside>
  )
}
