import { useCallback, useEffect, useState } from 'react'
import type { TransactionInstruction } from '@solana/web3.js'
import { isDevnet, LOTS_PER_UNIT, MICRO, PRIVATE_STOPS_UNAVAILABLE, units } from '../config'
import { forgetReceipt } from '../ghost'
import { liqPrice } from '../venue'
import type { ShroudEngine } from './useShroudEngine'
import { fmtPrice as px } from '../markets'
import { market as currentMarket } from '../markets'

const decimal = (value: string) => value.replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1')
const ORDER_SOL_MIN = 0.002

function useStopDraft(lots: number, reference: number, entry: number, liquidation: number | null) {
  const [kind, setKind] = useState<'sl' | 'tp'>('sl')
  // A manual trigger applies only to the stop kind and direction it was entered for.
  const [manual, setManual] = useState<{ value: string; direction: string }>()
  const [preset, setPreset] = useState(3)
  const [slip, setSlip] = useState(100)
  const long = lots > 0
  const below = kind === 'sl' ? long : !long
  const direction = `${kind}-${long}`
  useEffect(() => {
    if (!manual || manual.direction === direction) return
    const timer = window.setTimeout(() => {
      setManual((value) => value === manual ? undefined : value)
      setPreset(3)
    }, 0)
    return () => window.clearTimeout(timer)
  }, [direction, manual])
  const presetPct = manual?.direction === direction ? null : manual ? 3 : preset
  const trigger = presetPct !== null && reference
    ? (reference * (1 + (below ? -1 : 1) * presetPct / 100) / MICRO).toFixed(currentMarket().priceDecimals)
    : manual?.direction === direction ? manual.value : ''
  const price = Math.round(Number(trigger) * MICRO) || 0
  const validPrice = Number.isSafeInteger(price) && price > 0
  const valid = validPrice && reference > 0 && (below ? price < reference : price > reference)
  const impact = lots / LOTS_PER_UNIT * (price - entry) / MICRO
  const liquidationWarning = kind === 'sl' && valid && liquidation !== null && (long ? price <= liquidation : price >= liquidation)
    ? `Liquidation (${px(liquidation)}) may occur before this stop executes.` : ''
  const validation = !price ? 'Enter a trigger price.' : !validPrice ? 'Enter a valid trigger price.'
    : !valid ? `Trigger must be ${below ? 'below' : 'above'} ${px(reference)}.` : liquidationWarning
  const applyPreset = useCallback((value: number) => { setManual(undefined); setPreset(value) }, [])
  const setTrigger = (value: string) => setManual({ value: decimal(value), direction })
  return { kind, setKind, trigger, setTrigger, price, valid, reference, presetPct, applyPreset, below, slip, setSlip, impact, liquidationWarning, validation }
}

export function useOrderTicket(engine: ShroudEngine, setupComplete: boolean) {
  const { me, market, markStale, mark, pos, liq, upnl, live, stop, configured, balance, busy, mode, venue, ghost, run, send, fillDetails } = engine
  const [side, updateSide] = useState<0 | 1>(0)
  const [size, updateSize] = useState(() => currentMarket().defaultSize)
  const [attach, updateAttach] = useState(true)
  // Whether the "Protect existing position" form is open (the chart then previews that stop).
  const [protectOpen, setProtectOpen] = useState(false)
  const needsWallet = mode === 'readonly'

  const lots = Math.round(Number(size) * LOTS_PER_UNIT) || 0
  const collateral = me?.collateral ?? 0
  const needsCollateral = collateral <= 0
  const [suggestedFor, setSuggestedFor] = useState('')
  const [acceptedSuggestion, setAcceptedSuggestion] = useState(false)
  const owner = engine.owner?.toBase58() ?? ''
  const suggested = !!owner && suggestedFor === owner && !acceptedSuggestion
  const equity = collateral / MICRO + upnl
  const fill = market ? Math.floor(mark * (10_000 + (side === 0 ? 1 : -1) * market.halfSpreadBps) / 10_000) : 0
  const notional = lots / LOTS_PER_UNIT * fill / MICRO
  const leverage = equity > 0 ? notional / equity : 0
  const afterLots = pos + (side === 0 ? lots : -lots)
  const cancelPrivateStop = live && Math.sign(afterLots) !== Math.sign(pos)
  const sameSide = !pos || Math.sign(pos) === (side === 0 ? 1 : -1)
  const closedLots = sameSide ? 0 : Math.min(Math.abs(pos), lots)
  const realizedOnClose = Math.trunc(closedLots * Math.sign(pos) * (fill - (me?.entry ?? fill)) / LOTS_PER_UNIT)
  const afterCollateral = collateral + realizedOnClose
  const afterEntry = pos && Math.sign(afterLots) === Math.sign(pos)
    ? sameSide ? Math.floor((me!.entry * Math.abs(pos) + fill * lots) / (Math.abs(pos) + lots)) : me!.entry
    : fill
  const projectedPnl = (mark - afterEntry) * afterLots / LOTS_PER_UNIT / MICRO
  const projectedEquity = afterCollateral / MICRO + projectedPnl
  const marginUsed = Math.abs(afterLots) / LOTS_PER_UNIT * mark / MICRO * 0.1
  const liquidation = market && afterLots && me && collateral > 0
    ? liqPrice({ ...me, collateral: afterCollateral, baseLots: afterLots, entry: afterEntry }, market.maintenanceBps)
    : null
  const immediateLiquidation = liquidation !== null
    ? afterLots > 0 ? liquidation >= afterEntry : liquidation <= afterEntry
    : !!market && afterLots < 0 && !needsCollateral && afterCollateral <= 0
  const liqAfter = immediateLiquidation ? null : liquidation
  const attachStop = attach && !live && afterLots !== 0
  const orderStop = useStopDraft(afterLots, fill, afterEntry, liqAfter)
  const protectStop = useStopDraft(pos, mark, me?.entry ?? 0, liq)
  const { setKind: updateKind, applyPreset: updatePreset, setSlip: updateSlip } = orderStop
  useEffect(() => {
    if (!setupComplete || !owner || suggestedFor === owner || pos || collateral <= 0 || mark <= 0) return
    const step = LOTS_PER_UNIT / 10 ** Math.min(3, currentMarket().sizeDecimals)
    const suggestedLots = Math.max(step, Math.floor(collateral * 0.1 / mark * LOTS_PER_UNIT / step) * step)
    // Apply the defaults after the account/mark refresh has committed.
    const timer = window.setTimeout(() => {
      setSuggestedFor(owner)
      setAcceptedSuggestion(false)
      updateSide(0)
      updateSize(String(suggestedLots / LOTS_PER_UNIT))
      updateAttach(true)
      updateKind('sl')
      updatePreset(3)
      updateSlip(100)
    }, 0)
    return () => window.clearTimeout(timer)
  }, [setupComplete, owner, suggestedFor, pos, collateral, mark, updateKind, updatePreset, updateSlip])

  const edit = <T,>(update: (value: T) => void) => (value: T) => {
    setAcceptedSuggestion(true)
    update(value)
  }
  const setSize = edit((value: string) => updateSize(decimal(value)))
  const setLeverage = edit((value: number) => {
    // Rounded down to the market's size step (never finer than one lot, 0.001).
    const step = LOTS_PER_UNIT / 10 ** Math.min(3, currentMarket().sizeDecimals)
    if (fill && equity > 0) updateSize(String(Math.floor(equity * Math.min(10, Math.max(0.1, value)) / (fill / MICRO) * LOTS_PER_UNIT / step) * step / LOTS_PER_UNIT))
  })
  const solReason = isDevnet ? 'Get devnet SOL to cover transaction fees.' : 'Add SOL to cover transaction fees.'
  const stopUnavailable = configured === null ? 'Checking private stop availability…' : PRIVATE_STOPS_UNAVAILABLE
  const submitReason = needsWallet ? 'Wallet disconnected.'
    : markStale ? 'Price feed paused. Orders resume when the next mark is published.'
    : busy ? 'Your transaction is pending.'
    : !market ? 'Waiting for the market.'
    : balance === null ? 'Checking your SOL balance.'
    : balance < ORDER_SOL_MIN ? solReason
    : needsCollateral && !pos ? isDevnet ? 'Get 10,000 dUSDC from the faucet first.' : 'Add USDC collateral before placing an order.'
    : !Number.isFinite(Number(size)) || lots <= 0 || !Number.isSafeInteger(lots) ? `Enter a size of at least 0.001 ${currentMarket().ticker}.`
    : Math.abs(Number(size) * LOTS_PER_UNIT - lots) > 0.000001 ? `Use size increments of 0.001 ${currentMarket().ticker}.`
    : afterCollateral < 0 || (marginUsed > projectedEquity && (sameSide || lots > Math.abs(pos))) ? 'Estimated fill uses more than your available margin. Lower the size.'
    : attachStop && configured !== true ? stopUnavailable
    : attachStop ? orderStop.validation : ''
  const protectReason = needsWallet ? 'Wallet disconnected.' : busy ? 'Your transaction is pending.' : !pos ? 'Open a position first.'
    : !market || markStale ? 'A current mark is required to add a private stop.'
    : configured !== true ? stopUnavailable
    : balance === null ? 'Checking your SOL balance.'
    : balance < ORDER_SOL_MIN ? solReason
    : live ? 'Your position already has a live private stop.'
    : protectStop.validation
  const submitLabel = `${afterLots === 0 ? 'Closed' : side === 0 ? 'Long' : 'Short'} ${units(lots)} ${currentMarket().ticker}${attachStop ? ` with private ${orderStop.kind.toUpperCase()}` : ''}`

  const submitOrder = () => {
    if (submitReason) return
    return run(submitLabel, async () => {
      const instructions: TransactionInstruction[] = []
      if (cancelPrivateStop) instructions.push(await ghost.cancelIx())
      instructions.push(await venue.orderIx(side, lots, mark, afterLots === 0))
      let save: (() => void) | undefined
      if (attachStop) {
        const expectedEpoch = me && pos && Math.sign(afterLots) === Math.sign(pos) ? me.positionEpoch : null
        const armed = await ghost.armIxs(orderStop.price, orderStop.kind === 'tp', afterLots > 0, orderStop.slip, expectedEpoch)
        instructions.push(...armed.ixs); save = armed.save
      }
      const signature = await send(instructions)
      if (cancelPrivateStop && stop) forgetReceipt(stop)
      save?.() // Keep plaintext only after the atomic order + encrypted stop lands.
      setAcceptedSuggestion(true)
      return signature
    }, false, fillDetails)
  }
  const protectOnly = () => {
    if (protectReason || !me) return
    return run(`Added private ${protectStop.kind.toUpperCase()} to your open position`, async () => {
      const armed = await ghost.armIxs(protectStop.price, protectStop.kind === 'tp', pos > 0, protectStop.slip, me.positionEpoch)
      const signature = await send(armed.ixs)
      armed.save()
      return signature
    })
  }

  return {
    side, setSide: edit(updateSide), size, setSize, attach, setAttach: edit(updateAttach), attachStop, protectStop,
    orderStop: { ...orderStop, setKind: edit(updateKind), applyPreset: edit(updatePreset), setSlip: edit(updateSlip), setTrigger: edit(orderStop.setTrigger) },
    lots, collateral, equity, fill, notional, leverage, setLeverage, afterLots, marginUsed, liqAfter, immediateLiquidation,
    submitReason, protectReason, cancelPrivateStop,
    needsWallet, needsCollateral, suggested,
    submitOrder, protectOnly, protectOpen, setProtectOpen,
  }
}
