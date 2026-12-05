import { useEffect, useState } from 'react'
import type { TransactionInstruction } from '@solana/web3.js'
import { isDevnet, LOTS_PER_UNIT, MICRO, PRIVATE_STOPS_UNAVAILABLE, solFeeReason, units } from '../config'
import { forgetReceipt } from '../ghost'
import { liqPrice } from '../venue'
import type { ShroudEngine } from './useShroudEngine'
import { fmtPrice as px, market as currentMarket, type Market } from '../markets'
import { clampLeverageTarget, exitPnl, isOppositeSide, leverageChipReason, LEVERAGE_FLOOR_HINT, lotsForLeverage, notionalUsd, OPPOSITE_LEVERAGE_HINT, projectOrder, quote } from '../orderMath'

export const SIZE_PRESETS = [25, 50, 75, 100] as const
export const LEVERAGE_CHIPS = [1, 2, 5, 10] as const
export const STOP_PRESETS = [1, 2, 3, 5] as const
export const SLIPPAGE_OPTIONS: [string, string][] = [['25', '0.25%'], ['50', '0.5%'], ['100', '1%'], ['200', '2%'], ['500', '5%']]
const PREVIEW_BALANCE = 10_000
let sessionLeverage = 0

function usePreference<T extends string | number>(key: string, choices: readonly T[], fallback: T) {
  const path = `shroud.ticket.${key}`
  const [value, setValue] = useState(() => {
    try { return choices.find((choice) => String(choice) === localStorage.getItem(path)) ?? fallback }
    catch { return fallback }
  })
  const update = (next: T) => {
    setValue(next)
    try { localStorage.setItem(path, String(next)) } catch { /* storage unavailable */ }
  }
  return [value, update] as const
}

export function useStopDraft({ lots, reference, entry, liquidation, preset, slip, instrument, initial, halfSpreadBps = 0 }: {
  lots: number; reference: number; entry: number; liquidation: number | null; preset: number; slip: number; instrument: Market
  initial?: { price: number; isTp: boolean } | null
  halfSpreadBps?: number
}) {
  type TriggerDraft = { kind: 'sl' | 'tp'; manual: string | null; manualLong: boolean }
  const [edited, setEdited] = useState<TriggerDraft | null>(null)
  const [focused, setFocused] = useState<TriggerDraft | null>(null)
  const long = lots > 0
  const initialPrice = initial ? initial.price / MICRO : 0
  const display = initialPrice.toFixed(instrument.priceDecimals)
  const baseline: TriggerDraft = { kind: initial?.isTp ? 'tp' : 'sl', manualLong: long,
    manual: initial ? (Number(display) === initialPrice ? display : String(initialPrice)) : initial === null ? '' : null }
  // Follow a new receipt only when it won't overwrite a focused input or a local edit.
  const { kind, manual, manualLong } = edited ?? focused ?? baseline
  const below = kind === 'sl' ? long : !long
  const presetPct = manual !== null && long === manualLong ? null : preset
  const trigger = presetPct === null ? manual ?? '' : reference
    ? (reference * (1 + (below ? -1 : 1) * presetPct / 100) / MICRO).toFixed(instrument.priceDecimals) : ''
  const price = Math.round(Number(trigger) * MICRO) || 0
  const validPrice = Number.isSafeInteger(price) && price > 0
  const valid = validPrice && reference > 0 && (below ? price < reference : price > reference)
  const impact = exitPnl(lots, entry, price, halfSpreadBps)
  const liquidationWarning = kind === 'sl' && valid && liquidation !== null && (long ? price <= liquidation : price >= liquidation)
    ? `Liquidation (${px(liquidation, instrument)}) may occur before this stop executes.` : ''
  const validation = !price ? 'Enter a trigger price.' : !validPrice ? 'Enter a valid trigger price.'
    : !valid ? `Trigger must be ${below ? 'below' : 'above'} ${px(reference, instrument)}.` : ''
  const setTrigger = (value: string) => setEdited({ kind, manual: value, manualLong: long })
  const resetTrigger = () => setEdited({ kind, manual: null, manualLong: long })
  const restoreTrigger = () => {
    if (focused) setFocused(baseline)
    setEdited(kind === baseline.kind ? null : { kind, manual: null, manualLong: long })
  }
  return { kind, setKind: (value: 'sl' | 'tp') => setEdited({ kind: value, manual: null, manualLong: long }), trigger, setTrigger,
    focusTrigger: () => setFocused(focused ?? baseline), blurTrigger: () => setFocused(null), restoreTrigger,
    markSaved: () => setEdited((current) => current === edited ? null : current),
    price, valid, reference, presetPct, resetTrigger, below, slip, impact, liquidationWarning, validation }
}

export function useOrderTicket(engine: ShroudEngine, setupComplete: boolean) {
  const { me, market, markStale, mark, pos, upnl, live, stop, configured, balance, busy, mode, venue, ghost, run, send, fillDetails } = engine
  const instrument = currentMarket()
  const [side, updateSide] = usePreference<0 | 1>('side', [0, 1], 0)
  const [unit, saveUnit] = usePreference('unit', ['base', 'USD'] as const, 'base')
  const [preferredLev, saveLeverage] = usePreference('leverage', [0, ...LEVERAGE_CHIPS], 0)
  const [slippage, setSlippage] = usePreference('slippage', SLIPPAGE_OPTIONS.map(([value]) => Number(value)), 200)
  const [stopSlippage, setStopSlippage] = usePreference<number>('stop-slippage', [50, 100, 200], 100)
  const [stopPreset, setStopPreset] = usePreference('stop-preset', STOP_PRESETS, 3)
  const [sizing, setSizing] = useState<{ leverage: number; chip: boolean } | { percent: number } | null>(null)
  const [manual, setManual] = useState<string | null>(null)
  const [fixedLots, setFixedLots] = useState<number | null>(null)
  const [attach, setAttach] = useState(true)
  const [reduce, setReduce] = useState(false)
  const [stopMode, setStopMode] = useState<'order' | 'position'>('position')
  const needsWallet = mode === 'readonly'
  const reduceOnly = !!pos && reduce
  const collateral = me?.collateral ?? 0
  const accountEquity = collateral / MICRO + upnl
  const needsCollateral = collateral <= 0
  const equity = needsWallet ? PREVIEW_BALANCE : accountEquity
  const mathCollateral = needsWallet ? PREVIEW_BALANCE * MICRO : collateral
  const ask = market ? quote(mark, market.halfSpreadBps, 0) : 0
  const bid = market ? quote(mark, market.halfSpreadBps, 1) : 0
  const fill = side === 0 ? ask : bid
  const opposite = isOppositeSide(pos, side)
  const buyingPowerLots = opposite ? (fill ? Math.abs(pos) : 0) : reduceOnly ? 0 : lotsForLeverage(10, equity, pos, side, mark, fill)
  const defaultLots = Math.round(Number(instrument.defaultSize) * LOTS_PER_UNIT)
  const manualLots = manual !== null ? Number(manual) * (unit === 'base' ? LOTS_PER_UNIT : fill > 0 ? LOTS_PER_UNIT * MICRO / fill : 0) : 0
  const currentLeverage = equity > 0 ? notionalUsd(pos, mark) / equity : 0
  const leverageReason = (target: number) => leverageChipReason(target, currentLeverage, pos, side)
  const savedLeverage = needsWallet ? sessionLeverage : preferredLev
  const selection = sizing ?? (!reduceOnly && !opposite && manual === null && fixedLots === null && savedLeverage ? { leverage: savedLeverage, chip: true } : null)
  const rawTarget = selection && 'leverage' in selection ? selection.leverage : null
  const leverageTarget = rawTarget === null || opposite ? null : clampLeverageTarget(rawTarget, currentLeverage)
  const leverageHint = opposite ? OPPOSITE_LEVERAGE_HINT : rawTarget !== null && rawTarget < currentLeverage ? LEVERAGE_FLOOR_HINT : ''
  const selectedLots = selection ? ('leverage' in selection ? (leverageTarget === null ? 0 : lotsForLeverage(leverageTarget, equity, pos, side, mark, fill))
    : buyingPowerLots ? Math.max(1, Math.round(buyingPowerLots * selection.percent / 100)) : 0) : null
  const proposedLots = selectedLots ?? fixedLots ?? defaultLots
  const roundedLots = Math.round(manual !== null ? manualLots : opposite ? Math.min(Math.abs(pos), proposedLots) : proposedLots) || 0
  const oversized = !Number.isFinite(Number(manual ?? 0)) || !Number.isSafeInteger(roundedLots)
    || !Number.isSafeInteger(pos + (side === 0 ? roundedLots : -roundedLots))
  const lots = oversized ? 0 : roundedLots
  const size = manual ?? (unit === 'base' ? String(lots / LOTS_PER_UNIT) : fill ? notionalUsd(lots, fill).toFixed(2) : '')
  const projection = projectOrder({ baseLots: pos, collateral: mathCollateral, entry: me?.entry ?? 0 }, side, lots, fill, mark)
  const { baseLots: afterLots, margin: marginUsed } = projection
  const notional = notionalUsd(lots, fill)
  const leverage = projection.equity > 0 ? projection.notional / projection.equity : 0
  const freeMargin = projection.equity - marginUsed
  const liquidation = market && afterLots && mathCollateral > 0 ? liqPrice(projection, market.maintenanceBps) : null
  const immediateLiquidation = !!afterLots && !!market && projection.equity <= projection.notional * market.maintenanceBps / 10_000
  const liqAfter = immediateLiquidation ? null : liquidation
  const cancelPrivateStop = live && (!pos || Math.sign(afterLots) !== Math.sign(pos))
  const attachStop = attach && (!live || !pos) && afterLots !== 0 && !reduceOnly && (!pos || stopMode === 'order')
  const orderDraft = useStopDraft({ lots: afterLots, reference: fill, entry: projection.entry, liquidation: liqAfter, preset: stopPreset, slip: stopSlippage, instrument, halfSpreadBps: market?.halfSpreadBps })
  const orderStop = { ...orderDraft, applyPreset: (value: typeof STOP_PRESETS[number]) => { setStopPreset(value); orderDraft.resetTrigger() }, setSlip: setStopSlippage }
  const [suggestedFor, setSuggestedFor] = useState('')
  const [edited, setEdited] = useState(false)
  const owner = engine.owner?.toBase58() ?? ''
  const suggested = !!owner && suggestedFor === owner && !edited
  useEffect(() => {
    if (!setupComplete || !owner || suggestedFor === owner || edited || pos || collateral <= 0 || mark <= 0) return
    const timer = window.setTimeout(() => {
      setSuggestedFor(owner)
      if (!preferredLev) setFixedLots(Math.max(1, Math.floor(collateral * 0.1 / mark * LOTS_PER_UNIT)))
    }, 0)
    return () => window.clearTimeout(timer)
  }, [setupComplete, owner, suggestedFor, edited, pos, collateral, mark, preferredLev])

  const clearChip = () => { sessionLeverage = 0; if (!needsWallet) saveLeverage(0) }
  const setSide = (value: 0 | 1) => {
    if (value === side) return
    setEdited(true); clearChip(); updateSide(value)
    if (rawTarget !== null) { setSizing(null); setFixedLots(0) }
  }
  const setSize = (value: string) => { setEdited(true); clearChip(); setSizing(null); setManual(value) }
  const setUnit = () => {
    setEdited(true)
    if (manual !== null && manual.trim() && !oversized && fill) {
      // Preserve an explicitly typed flip, even when its displayed unit changes.
      if (opposite && lots > Math.abs(pos)) setManual(unit === 'base' ? notionalUsd(lots, fill).toFixed(2) : String(lots / LOTS_PER_UNIT))
      else { setFixedLots(lots); setManual(null) }
    }
    saveUnit(unit === 'base' ? 'USD' : 'base')
  }
  const clearPressedLeverage = () => {
    if (selection && 'leverage' in selection && selection.chip) {
      clearChip()
      setSizing({ leverage: selection.leverage, chip: false })
    }
  }
  const setLeverage = (value: number, chip = false) => {
    if (!fill || equity <= 0 || reduceOnly || opposite || (chip && leverageReason(value))) return
    setEdited(true)
    const preferred = chip ? LEVERAGE_CHIPS.find((option) => option === value) : undefined
    if (!preferred) clearChip()
    setManual(null); setFixedLots(null); setSizing({ leverage: value, chip })
    if (preferred) { sessionLeverage = preferred; if (!needsWallet) saveLeverage(preferred) }
  }
  const setPercent = (value: number) => { setEdited(true); clearChip(); setManual(null); setSizing({ percent: value }) }
  const setReduceOnly = (value: boolean) => {
    setEdited(true); setReduce(value)
    if (value) { clearChip(); updateSide(pos > 0 ? 1 : 0); setSizing({ percent: 100 }); setManual(null) }
    else if (sizing && 'percent' in sizing) { setFixedLots(lots); setSizing(null) }
  }
  const clearTicket = () => { setEdited(true); clearChip(); setSizing(null); setFixedLots(0); setManual(''); setReduce(false); orderDraft.resetTrigger() }
  const solReason = solFeeReason(balance)
  const submitReason = needsWallet ? 'Wallet disconnected.'
    : markStale ? 'Price feed paused. Orders resume at the next mark.'
    : busy ? 'Transaction pending.'
    : !market || !fill ? 'Waiting for the market.'
    : solReason ? solReason
    : needsCollateral && !pos ? isDevnet ? 'Claim or deposit dUSDC to trade.' : 'Deposit USDC collateral to trade.'
    : oversized ? 'Size too large'
    : lots <= 0 ? `Enter a size of at least 0.001 ${instrument.ticker}.`
    : unit === 'base' && manual !== null && Math.abs(manualLots - lots) > 0.000001 ? `Use increments of 0.001 ${instrument.ticker}.`
    : reduceOnly && (!opposite || lots > Math.abs(pos)) ? 'Reduce-only orders must reduce the open position without flipping it.'
    : market.halfSpreadBps > slippage ? 'Slippage limit is smaller than the quoted spread.'
    : projection.collateral < 0 || (freeMargin < -0.000001 && (!opposite || lots > Math.abs(pos))) ? 'Insufficient margin. Lower the size.'
    : attachStop && configured !== true ? (configured === null ? 'Checking private stop availability…' : PRIVATE_STOPS_UNAVAILABLE)
    : attachStop ? orderStop.validation : ''
  const tradeSide = side === 0 ? 'Long' : 'Short'
  const heldSide = pos > 0 ? 'long' : 'short'
  const outcome = !opposite ? tradeSide : !afterLots ? `Close ${heldSide}` : lots < Math.abs(pos) ? `Reduce ${heldSide}` : `Flip to ${tradeSide.toLowerCase()}`
  const sizeLabel = `${units(lots)} ${instrument.ticker}`
  const flip = opposite && lots > Math.abs(pos)
  const submitLabel = `${outcome}${lots > 0 ? flip ? ` · ${side === 0 ? 'buy' : 'sell'} ${sizeLabel}` : ` ${sizeLabel}` : ''}${cancelPrivateStop ? ' · cancels stop' : ''}`

  const submitOrder = () => {
    if (submitReason) return
    return run(submitLabel, async () => {
      const instructions: TransactionInstruction[] = []
      if (cancelPrivateStop) instructions.push(await ghost.cancelIx())
      instructions.push(await venue.orderIx(side, lots, mark, reduceOnly || (opposite && lots <= Math.abs(pos)), slippage))
      let armed: Awaited<ReturnType<typeof ghost.armIxs>> | undefined
      if (attachStop) {
        const expectedEpoch = me && pos && Math.sign(afterLots) === Math.sign(pos) ? me.positionEpoch : null
        armed = await ghost.armIxs(orderStop.price, orderStop.kind === 'tp', afterLots > 0, orderStop.slip, expectedEpoch)
        instructions.push(...armed.ixs)
      }
      const signature = await send(instructions)
      if (cancelPrivateStop && stop) forgetReceipt(stop)
      armed?.save()
      if (me) engine.showConfirmedPosition(me, projection, armed
        ? { kind: 'arming', price: orderStop.price, isTp: orderStop.kind === 'tp', ctHash: armed.ctHash }
        : cancelPrivateStop ? { kind: 'canceling' } : undefined)
      setEdited(true)
      return signature
    }, false, (signature) => fillDetails(signature, engine.here, projection.closedLots))
  }

  return { side, setSide, size, setSize, unit, setUnit, attach, setAttach: (value: boolean) => { setEdited(true); setAttach(value) }, attachStop,
    stopMode, setStopMode, orderStop, stopPreset, setStopPreset, stopSlippage, setStopSlippage,
    lots, collateral, equity, fill, ask, bid, notional, leverage, leverageReason, leverageHint, leverageTarget, currentLeverage, opposite, setLeverage, clearPressedLeverage, setPercent, sizing: selection, buyingPowerLots, oversized, afterLots, marginUsed, freeMargin, liqAfter,
    immediateLiquidation, slippage, setSlippage, reduceOnly, setReduceOnly, submitReason, submitLabel, cancelPrivateStop,
    needsWallet, needsCollateral, suggested, submitOrder, clearTicket,
  }
}
