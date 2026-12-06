import { useState } from 'react'
import { Badge, Button, Callout, Flex, Heading, SegmentedControl, Select, Spinner, Switch, Text } from '@radix-ui/themes'
import { ArrowDownRight, ArrowUpRight, EyeOff, KeyRound, ShieldCheck, Wallet, Zap } from 'lucide-react'
import { isDevnet } from '../../config'
import { fmtPrice, market as currentMarket, MARKETS, selectMarket } from '../../markets'
import { ORDER, PENDING_KIND } from '../../dark'
import {
  BPS, equity, IM_BPS, LOTS, leverage, liquidationPrice, notional, openingMargin, parseScaled, pnl, quote, type DarkView,
} from '../../darkMath'
import type { Dark, DarkSlot } from '../../hooks/useDark'
import type { Shroud } from '../../hooks/useShroud'
import { setHiddenSide, useHiddenTicket } from '../../tradeMode'
import { DARK_SESSION_TOP_UP_SOL } from '../../darkSession'
import { DecimalField, Help } from '../Controls'
import { Funding, useConnectWallet } from '../Header'
import { FundsDialog, Gate, ModeSwitch, Stat } from './parts'
import {
  DARK_SOL_MIN, darkIndex, FAUCET, freeCollateral, hasPosition, priceOf, signedUsd, slotLabel, tokens, triggerProblem, units, usd,
} from './helpers'

const PRESETS = [25, 50, 75, 100] as const
/** SOL to open a hidden account: its rent plus the first computation's fees. */
const OPEN_SOL_MIN = 0.008
const ABOUT = 'Hidden mode trades from separate hidden accounts (one position each, funded in dUSDC). Market, side, size, '
  + 'entry, stop, take-profit and PnL are encrypted in your browser and settled inside Arcium MPC at the oracle mark ± the '
  + 'spread, about 6 s per order. 10% initial and 5% maintenance margin. Only your viewing key can read them.'

/** The account for an order in market `index`: the one holding that market, else a flat funded one, else a new one. */
function pickAccount(slots: DarkSlot[], index: number) {
  const usable = slots.filter((slot) => slot.state && !slot.foreignKey)
  // An account that could not be decrypted just now may hold another market: never pick it as flat.
  const flat = usable.filter((slot) => !slot.unreadable && !hasPosition(slot.view))
  return usable.find((slot) => hasPosition(slot.view) && slot.view.market === index)
    ?? flat.find((slot) => slot.view?.collateral || slot.state?.uncredited.gtn(0))
    ?? flat[0] ?? slots.find((slot) => !slot.state) ?? usable[0] ?? slots[0]
}

/** Whether `slot` can take an order in market `index`. */
const fits = (slot: DarkSlot | undefined, index: number) =>
  !!slot && !slot.foreignKey && (!hasPosition(slot.view) || slot.view.market === index)

/** The order ticket in hidden mode: one Shroud Dark account per position, every field encrypted before it leaves. */
export function HiddenTicket({ app, dark }: { app: Shroud; dark: Dark }) {
  const connectWallet = useConnectWallet()
  const m = currentMarket()
  const index = darkIndex(dark, m)
  const { account: requested } = useHiddenTicket()
  // Latched once the trader picks an account or starts a draft, so a settlement elsewhere never swaps the form.
  const [picked, setPicked] = useState<number | null>(null)
  const slots = dark.slots
  const slot = !slots ? null
    : picked !== null && slots[picked] ? slots[picked]
    : requested !== null && fits(slots[requested], index) ? slots[requested]
    : pickAccount(slots, index)

  let body
  if (index < 0) {
    const listed = MARKETS.slice(0, dark.markets?.length ?? 8)
    body = <Callout.Root color="gray" size="1"><Callout.Text>
      {m.label} is not on the hidden venue yet. Hidden mode trades{' '}
      {listed.map((item, i) => <span key={item.symbol}>{i ? ', ' : ''}<button type="button" className="link-button" onClick={() => selectMarket(item.symbol)}>{item.label}</button></span>)}.
    </Callout.Text></Callout.Root>
  } else if (!dark.owner) {
    body = <Gate icon={<Wallet size={18} aria-hidden="true" />} title="Connect a wallet" body="Hidden accounts belong to your wallet. Only your wallet can decrypt them.">
      <Button type="button" onClick={connectWallet}>Connect wallet</Button>
    </Gate>
  } else if (!dark.secret) {
    body = <Gate icon={<KeyRound size={18} aria-hidden="true" />} title="Unlock your viewing key"
      body="Sign a message (not a transaction) to derive the key that encrypts your orders and decrypts your positions in this browser. The same wallet gives the same key on any device; it is never sent anywhere.">
      {dark.canSign ? <Button type="button" onClick={dark.unlock}>Sign to unlock</Button>
        : <Text size="1" className="dark-warn">This wallet cannot sign messages. Use Phantom, Solflare or Backpack for hidden mode.</Text>}
    </Gate>
  } else if (!slots || !slot) {
    body = <Flex align="center" gap="2"><Spinner /><Text size="2" className="muted">Loading your hidden accounts…</Text></Flex>
  } else {
    body = null
  }

  return (
    <aside className="ticket hidden-ticket" aria-labelledby="ticket-heading">
      <div className="ticket-form">
        <Heading as="h2" size="3" id="ticket-heading" className="ticket-heading">
          Hidden order <Badge color="cyan" variant="soft"><EyeOff size={11} aria-hidden="true" />Encrypted</Badge>
          <Help label="About hidden mode" text={ABOUT} />
        </Heading>
        {body !== null ? <div className="ticket-content"><ModeSwitch />{body}</div>
          // Remounted per account so a draft never carries over to another account.
          : slot && <AccountOrder key={`${m.symbol}:${slot.index}`} app={app} dark={dark} slot={slot} index={index} onPick={setPicked} />}
      </div>
    </aside>
  )
}

function AccountOrder({ app, dark, slot, index, onPick }: { app: Shroud; dark: Dark; slot: DarkSlot; index: number; onPick: (index: number) => void }) {
  const m = MARKETS[index]
  const { side } = useHiddenTicket()
  const [size, setSizeText] = useState('')
  const [stop, setStopText] = useState('')
  const [take, setTakeText] = useState('')
  // Typing latches this account (see HiddenTicket).
  const edit = (set: (value: string) => void) => (value: string) => { onPick(slot.index); set(value) }
  const setSize = edit(setSizeText)
  const setStop = edit(setStopText)
  const setTake = edit(setTakeText)
  const slots = dark.slots ?? []
  const firstFree = slots.find((item) => !item.state)?.index ?? null
  const choices = slots.filter((item) => item.state || item.index === firstFree || item.index === slot.index)
  const state = slot.state
  const view = slot.view
  const uncredited = state ? BigInt(state.uncredited.toString()) : 0n
  const here = hasPosition(view) && view.market === index ? view : null
  const elsewhere = hasPosition(view) && view.market !== index ? view : null
  const price = priceOf(dark, index)
  const mark = price?.mark || null
  const spread = price?.spreadBps ?? 0n
  const open = !!price?.open
  const buy = side === 0
  const pending = !!state && state.pending !== 0
  const busy = !!dark.busy || pending
  const lots = size ? parseScaled(size, 3) : null
  const stopIn = stop ? parseScaled(stop, 6) : 0n
  const takeIn = take ? parseScaled(take, 6) : 0n
  const triggersValid = stopIn !== null && takeIn !== null
  const fill = mark ? quote(mark, spread, buy) : null
  const free = freeCollateral(slot, dark)
  const triggersOnly = !!here && !size && (!!stop || !!take)

  // What the order does to the position in this market.
  const reducing = !!here && here.isLong !== buy
  const closing = reducing && lots !== null && lots === here.lots
  const flipping = reducing && lots !== null && lots > here.lots
  // Existing triggers carry over only while the position keeps its side; closing or flipping drops them.
  const inherit = !!here && !closing && !flipping
  const orderStop = stopIn || (inherit ? here.stop : 0n)
  const orderTake = takeIn || (inherit ? here.take : 0n)
  const resultLong = triggersOnly ? here.isLong : reducing && !flipping ? here.isLong : buy
  const problem = closing || !triggersValid ? '' : triggerProblem(resultLong, mark, orderStop ?? 0n, orderTake ?? 0n, m)
  // Margin for the new exposure: the whole order when opening or adding, the part past flat when flipping.
  const newLots = !lots ? null : flipping ? lots - here!.lots : reducing ? null : lots
  const margin = newLots && mark ? openingMargin(newLots, mark, spread) : null
  // Flipping first closes the position, which frees its equity.
  const available = flipping && mark ? equity(here!, mark) + uncredited : free
  const buyingPower = mark ? free * LOTS * BPS / (mark * (IM_BPS + spread)) : 0n
  const projected = lots && fill && mark ? project(view, here, index, buy, lots, fill, uncredited) : null
  const liqAfter = projected ? liquidationPrice(projected) : null
  const levAfter = projected && mark ? leverage(projected, mark) : null
  // With one-click on, the session key pays for orders, not the wallet.
  const sessionPays = dark.oneClick.usable
  const lowSol = !sessionPays && app.balance !== null && app.balance < DARK_SOL_MIN
  const verb = buy ? 'Buy' : 'Sell'
  const canClear = !!here && !stop && !take && (here.stop > 0n || here.take > 0n)

  const reason = !state ? '' : slot.foreignKey ? 'Opened with another viewing key'
    : elsewhere ? `Holds a ${MARKETS[elsewhere.market]?.label} position`
    : busy ? dark.busy ? `${dark.busy}…` : 'Computing in Arcium MPC…'
    : lowSol ? `Needs ≈ ${DARK_SOL_MIN} SOL for MPC fees`
    : !dark.prices ? 'Loading prices…'
    : !open ? `${m.label} is closed (stale mark)`
    : !triggersValid ? 'Prices: up to 6 decimals'
    : triggersOnly ? problem
    : !size ? 'Enter a size'
    : !lots ? 'Size: a positive amount, at most 3 decimals'
    : problem ? problem
    : margin !== null && margin > available ? available === 0n ? 'Deposit dUSDC to trade' : `Needs ≈ ${usd(margin)}; ${usd(available)} free`
    : ''

  const reset = () => { setSizeText(''); setStopText(''); setTakeText('') }
  const send = (order: { kind: number; lots: bigint; stop: bigint; take: bigint; isLong?: boolean }, label: string) => {
    const action = dark.execute(slot.index, { market: index, isLong: order.isLong ?? buy, ...order }, label)
    if (action) void action.then((done) => { if (done !== null) reset() })
  }
  const submit = () => {
    if (reason || !state) return
    if (triggersOnly) send({ kind: ORDER.setTriggers, lots: 0n, stop: orderStop ?? 0n, take: orderTake ?? 0n }, 'Update stop / take-profit')
    else if (lots) send({ kind: ORDER.trade, lots, stop: orderStop ?? 0n, take: orderTake ?? 0n }, `${verb} ${units(lots)} ${m.ticker} (hidden)`)
  }

  return (
    <form className="hidden-form" onSubmit={(event) => { event.preventDefault(); submit() }}>
      <div className="ticket-content">
        <ModeSwitch />
        <div className="dark-field">
          <Text size="1" className="label" id="hidden-account-label">Hidden account</Text>
          <Select.Root value={String(slot.index)} onValueChange={(next) => onPick(Number(next))}>
            <Select.Trigger aria-labelledby="hidden-account-label" />
            <Select.Content>{choices.map((item) => (
              <Select.Item key={item.index} value={String(item.index)} disabled={!fits(item, index)}>
                #{item.index + 1} · {item.state ? slotLabel(item) : 'New account'}
              </Select.Item>
            ))}</Select.Content>
          </Select.Root>
        </div>

        {!state ? <div className="dark-gate">
          <Text size="2">Account #{slot.index + 1} is not opened yet. Each hidden account holds one position.</Text>
          <Button type="button" disabled={!!dark.busy || (app.balance !== null && app.balance < OPEN_SOL_MIN)} onClick={() => dark.open(slot.index)}>Open hidden account</Button>
          <Text size="1" className={app.balance !== null && app.balance < OPEN_SOL_MIN ? 'dark-warn' : 'muted'}>
            {app.balance !== null && app.balance < OPEN_SOL_MIN
              ? `Needs ≈ ${OPEN_SOL_MIN} SOL in your wallet (account rent and the first fees).`
              : 'Rent ≈ 0.006 SOL. The account stores only ciphertext.'}
          </Text>
          {isDevnet && <Funding app={app} />}
        </div> : slot.foreignKey ? <Callout.Root color="amber" size="1"><Callout.Text>
          This account was opened with another viewing key, so this browser cannot decrypt it. Pick another account.
        </Callout.Text></Callout.Root> : <>
          {pending && <Flex align="center" gap="2" className="dark-pending" role="status">
            {slot.timedOut ? <>
              <Text size="1" className="muted">The request timed out; nothing changed.</Text>
              <Button type="button" size="1" variant="soft" color="amber" disabled={!!dark.busy} onClick={() => dark.clearPending(slot.index)}>Clear and retry</Button>
            </> : <><Spinner size="1" /><Text size="1" className="private">{PENDING_KIND[state.pending]} computing in Arcium MPC (≈6 s)…</Text></>}
          </Flex>}
          {slot.unreadable && <Text size="1" className="muted">Could not decrypt just now; retrying.</Text>}
          {elsewhere && <Callout.Root color="gray" size="1"><Callout.Text>
            This account holds a {MARKETS[elsewhere.market]?.label} position.{' '}
            <button type="button" className="link-button" onClick={() => selectMarket(MARKETS[elsewhere.market].symbol)}>Go to {MARKETS[elsewhere.market]?.label}</button> or pick another account.
          </Callout.Text></Callout.Root>}
          {here && <HiddenPosition dark={dark} slot={slot} view={here} canClear={canClear} />}

          <SegmentedControl.Root className="trade-side" data-side={buy ? 'Long' : 'Short'} aria-label="Order side" value={String(side)} onValueChange={(next) => setHiddenSide(next === '0' ? 0 : 1)} size="2" radius="small">
            <SegmentedControl.Item value="0"><ArrowUpRight size={14} aria-hidden="true" />Long <small title="Ask">{mark ? fmtPrice(quote(mark, spread, true), m) : '—'}</small></SegmentedControl.Item>
            <SegmentedControl.Item value="1"><ArrowDownRight size={14} aria-hidden="true" />Short <small title="Bid">{mark ? fmtPrice(quote(mark, spread, false), m) : '—'}</small></SegmentedControl.Item>
          </SegmentedControl.Root>
          {price && !open && <Callout.Root color="amber" size="1"><Callout.Text>{m.label} is closed (its mark is stale), so hidden orders on it are rejected. Try again when it reopens.</Callout.Text></Callout.Root>}

          <div className="size-field">
            <Text as="label" className="label" htmlFor="dark-size">Order size</Text>
            <DecimalField id="dark-size" value={size} unit={m.ticker} onChange={setSize} describedBy="hidden-reason"
              invalid={(!!size && !lots) || (margin !== null && margin > available)} />
            <div className="presets" role="group" aria-label={reducing ? 'Percent of the position' : 'Percent of free collateral'}>
              {PRESETS.map((pct) => {
                const next = (reducing ? here.lots : buyingPower) * BigInt(pct) / 100n
                return <Button key={pct} size="1" type="button" disabled={!next} onClick={() => setSize(units(next).replace(/,/g, ''))}>{pct}%</Button>
              })}
            </div>
          </div>
          <div className="dark-triggers">
            <DecimalField id="dark-stop" label="Stop-loss" value={stop} unit="$" onChange={setStop} invalid={stopIn === null || (!!problem && !!stop)} describedBy="dark-trigger-hint" />
            <DecimalField id="dark-take" label="Take-profit" value={take} unit="$" onChange={setTake} invalid={takeIn === null || (!!problem && !!take)} describedBy="dark-trigger-hint" />
          </div>
          <Text id="dark-trigger-hint" size="1" className={problem ? 'dark-warn' : 'muted'}>
            {problem || (closing ? 'Closing to flat clears the stop and take-profit.'
              : flipping ? 'Flipping drops the old stop and take-profit; set new ones for the new side.'
              : here ? 'Blank keeps the current level. Both fire at the mark inside MPC; nobody sees them.'
              : 'Optional. Long: stop below, take-profit above. Both fire at the mark inside MPC; nobody sees them.')}
          </Text>
          <dl className="ticket-metrics">
            <div><dt>Fill ≈</dt><dd>{fill === null ? '—' : fmtPrice(fill, m)}</dd></div>
            <div><dt>Order notional</dt><dd>{lots && fill ? usd(notional(lots, fill)) : '—'}</dd></div>
            <div><dt>Margin needed / free</dt><dd>{margin !== null ? `${usd(margin)} / ${usd(available)}` : reducing && lots ? `None / ${usd(available)}` : `— / ${usd(available)}`}</dd></div>
            <div><dt>Leverage after</dt><dd>{closing ? 'Flat' : levAfter === null ? '—' : `${levAfter.toFixed(2)}×`}</dd></div>
            <div><dt>Liquidation ≈</dt><dd className={liqAfter ? 'liquidation' : 'muted'}>{closing ? '—' : liqAfter === null ? '—' : liqAfter === 0n ? 'None' : fmtPrice(liqAfter, m)}</dd></div>
          </dl>
          <HiddenOneClick dark={dark} balance={app.balance} />
          {isDevnet && <Flex justify="between" align="center" gap="2" className="dark-wallet">
            <Text size="1" className="muted">Wallet {tokens(dark.tokens)} dUSDC</Text>
            <Button type="button" size="1" variant="ghost" color="cyan" disabled={!!dark.busy} onClick={() => dark.faucet(FAUCET)}>Get 1,000 test dUSDC</Button>
          </Flex>}
        </>}
      </div>

      <div className="submit-wrap hidden-footer">
        {state && !slot.foreignKey && <Flex justify="between" align="center" gap="2">
          <Text className="label">Hidden collateral</Text>
          <Text className="ticket-number">{slot.unreadable ? '—' : usd((here && mark ? equity(here, mark) : view?.collateral ?? 0n) + uncredited)}</Text>
          <FundsDialog dark={dark} slot={slot} trigger={<Button type="button" size="1" variant="soft" color="gray">Deposit / withdraw</Button>} />
        </Flex>}
        {isDevnet && lowSol && <Funding app={app} />}
        {state && !slot.foreignKey && <Button type="submit" size="2" highContrast color={triggersOnly ? 'cyan' : buy ? 'jade' : 'tomato'} disabled={!!reason}
          aria-describedby="hidden-reason">
          <ShieldCheck size={15} aria-hidden="true" />
          {triggersOnly ? 'Update stop / take-profit' : closing ? `Close ${units(lots!)} ${m.ticker} hidden` : `${verb} ${lots ? `${units(lots)} ${m.ticker} ` : ''}hidden`}
        </Button>}
        <Text size="1" className="label" id="hidden-reason" aria-live="polite">{reason}</Text>
      </div>
    </form>
  )
}

/** The position after the order, for the leverage and liquidation estimates (the circuits decide the real one). */
function project(view: DarkView | null, here: DarkView | null, index: number, buy: boolean, lots: bigint, fill: bigint, uncredited: bigint): DarkView | null {
  const base = { market: index, stop: 0n, take: 0n, status: 'nothing', event: 'nothing', fill: 0n } as const
  const collateral = (view?.collateral ?? 0n) + uncredited
  if (!here) return { ...base, collateral, isLong: buy, lots, entry: fill }
  if (here.isLong === buy) {
    const total = here.lots + lots
    return { ...base, collateral, isLong: buy, lots: total, entry: (here.entry * here.lots + fill * lots) / total }
  }
  const realized = pnl(here, fill) * (lots < here.lots ? lots : here.lots) / here.lots
  if (lots < here.lots) return { ...base, collateral: collateral + realized, isLong: here.isLong, lots: here.lots - lots, entry: here.entry }
  if (lots === here.lots) return null
  return { ...base, collateral: collateral + realized, isLong: buy, lots: lots - here.lots, entry: fill }
}

/** The account's position in this market, decrypted in the browser. */
function HiddenPosition({ dark, slot, view, canClear }: { dark: Dark; slot: DarkSlot; view: DarkView; canClear: boolean }) {
  const m = MARKETS[view.market]
  const price = priceOf(dark, view.market)
  const mark = price?.mark || null
  const value = mark ? pnl(view, mark) : null
  const liq = liquidationPrice(view)
  const lev = mark ? leverage(view, mark) : null
  const busy = !!dark.busy || slot.state?.pending !== 0
  const order = (kind: number) => ({ kind, market: view.market, isLong: view.isLong, lots: 0n, stop: 0n, take: 0n })
  return (
    <section className="hidden-position" aria-label={`Your hidden ${m.label} position`}>
      <Flex justify="between" align="center" gap="2">
        <Text size="2" weight="medium">{units(view.lots)} {m.ticker} <span className={view.isLong ? 'long' : 'short'}>{view.isLong ? 'long' : 'short'}</span></Text>
        <Text size="2" className={value === null ? 'muted' : value >= 0n ? 'long' : 'short'}>{value === null ? '—' : signedUsd(value)}</Text>
      </Flex>
      <dl className="dark-stats">
        <Stat label="Entry">{fmtPrice(view.entry, m)}</Stat>
        <Stat label="Liq.">{liq === null ? '—' : liq === 0n ? 'None' : fmtPrice(liq, m)}</Stat>
        <Stat label="Leverage">{lev === null ? '—' : `${lev.toFixed(2)}×`}</Stat>
        <Stat label="Stop-loss">{view.stop ? fmtPrice(view.stop, m) : '—'}</Stat>
        <Stat label="Take-profit">{view.take ? fmtPrice(view.take, m) : '—'}</Stat>
      </dl>
      <Flex gap="3" align="center" wrap="wrap">
        <Button type="button" size="1" variant="soft" color="gray" disabled={busy || !price?.open}
          onClick={() => dark.execute(slot.index, order(ORDER.close), `Close ${m.label} (hidden)`)}>Close position</Button>
        {canClear && <Button type="button" size="1" variant="ghost" color="gray" disabled={busy}
          onClick={() => dark.execute(slot.index, order(ORDER.setTriggers), 'Clear stop / take-profit')}>Clear stop / TP</Button>}
        <Button type="button" size="1" variant="ghost" color="gray" disabled={busy} onClick={() => dark.check(slot.index)}>Check now</Button>
      </Flex>
    </section>
  )
}

const timeLeft = (hours: number) => hours >= 1 ? `${Math.floor(hours)}h left` : `${Math.max(1, Math.ceil(hours * 60))}m left`

/** One-click hidden orders: a session key in this browser sends orders without a wallet prompt. */
function HiddenOneClick({ dark, balance }: { dark: Dark; balance: number | null }) {
  const one = dark.oneClick
  if (!one.available) return null
  const busy = !!dark.busy
  const short = balance !== null && balance < one.cost
  const needs = `Needs ${one.cost.toFixed(3)} SOL in the wallet.`
  if (one.active) {
    return <div className="one-click" data-active>
      <Flex justify="between" align="center" gap="2">
        <Text size="1" className="one-click-status"><Zap size={13} aria-hidden="true" /> One-click on · {timeLeft(one.hoursLeft)} · {one.sol.toFixed(3)} SOL</Text>
        <Flex gap="3" align="center">
          {one.low && <Button type="button" size="1" variant="ghost" disabled={busy || short} title={short ? needs : 'Renew for 24 h and add fees'} onClick={() => void one.topUp()}>Top up</Button>}
          <Button type="button" size="1" variant="ghost" color="gray" disabled={busy} onClick={() => void one.disable()}>Turn off</Button>
        </Flex>
      </Flex>
      {(one.empty || one.budgetGone) && <Text size="1" className="dark-warn">
        {one.empty ? 'The session key is out of SOL' : 'The session’s order budget is used up'}; orders ask your wallet until you top up.
      </Text>}
    </div>
  }
  return <div className="one-click">
    <Flex justify="between" align="center" gap="2">
      <Flex align="center" gap="1">
        <Text as="label" size="1" htmlFor="hidden-one-click" className="label">One-click hidden orders</Text>
        <Help label="About one-click hidden orders" text={`One wallet approval lets a key kept in this browser send hidden orders (trades, stop / take-profit changes, closes) for 24 hours without a wallet prompt. It moves ${DARK_SESSION_TOP_UP_SOL} SOL to the key for Arcium fees (about 10 orders); turning it off returns what is left. The key cannot deposit, withdraw or read your positions, and it cannot resend old orders.`} />
      </Flex>
      <Switch id="hidden-one-click" size="1" checked={false} disabled={busy || short} title={short ? needs : undefined} onCheckedChange={(on) => { if (on) void one.enable() }} />
    </Flex>
    {one.stale && one.sol > 0.000_005 && <Flex justify="between" align="center" gap="2">
      <Text size="1" className="muted">The last session ended; its key still holds {one.sol.toFixed(4)} SOL.</Text>
      <Button type="button" size="1" variant="ghost" color="gray" disabled={busy} onClick={() => void one.recover()}>Return SOL</Button>
    </Flex>}
  </div>
}
