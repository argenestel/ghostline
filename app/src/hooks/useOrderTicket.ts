import { useState } from 'react'
import type { TransactionInstruction } from '@solana/web3.js'
import { LOTS_PER_SOL, MICRO, sol, usd } from '../config'
import { forgetReceipt, PRIVATE_STOPS_UPGRADING } from '../ghost'
import { liqPrice } from '../venue'
import { KEEPER_MIN, KEEPER_TOPUP, type ShroudEngine } from './useShroudEngine'

const decimal = (value: string) => value.replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1')
const ORDER_SOL_MIN = 0.002
const FAUCET_SOL_MIN = 0.003

export function useOrderTicket(engine: ShroudEngine) {
  const { me, market, markStale, mark, pos, liq, upnl, live, stop, configured, balance, busy, mode, keeperBal, venue, ghost, run, send, keeperTopUp } = engine
  const [side, setSide] = useState<0 | 1>(0)
  const [size, updateSize] = useState('10')
  const [attach, setAttach] = useState(true)
  const [kind, setKind] = useState<'sl' | 'tp'>('sl')
  const [manualTrigger, updateTrigger] = useState('')
  // While a preset distance is selected, the trigger follows the estimated entry; typing a price detaches it.
  const [presetPct, setPresetPct] = useState<number | null>(3)
  const [slip, setSlip] = useState(100)
  const [useDemoWallet, setUseDemoWallet] = useState(false)
  // The engine always has a local key for the keeper. Trade with it only when opted in or already registered.
  const needsWallet = mode === 'demo' && !useDemoWallet && !me

  const lots = Math.round(Number(size) * LOTS_PER_SOL) || 0
  const collateral = me?.collateral ?? 0
  const needsCollateral = collateral <= 0
  const canClaimCollateral = !needsWallet && !busy && balance !== null && balance >= FAUCET_SOL_MIN
  const equity = collateral / MICRO + upnl
  const fill = market ? Math.floor(mark * (10_000 + (side === 0 ? 1 : -1) * market.halfSpreadBps) / 10_000) : 0
  const notional = lots / LOTS_PER_SOL * fill / MICRO
  const leverage = equity > 0 ? notional / equity : 0
  const afterLots = pos + (side === 0 ? lots : -lots)
  const cancelPrivateStop = live && Math.sign(afterLots) !== Math.sign(pos)
  const sameSide = !pos || Math.sign(pos) === (side === 0 ? 1 : -1)
  const closedLots = sameSide ? 0 : Math.min(Math.abs(pos), lots)
  const realizedOnClose = Math.trunc(closedLots * Math.sign(pos) * (fill - (me?.entry ?? fill)) / LOTS_PER_SOL)
  const afterCollateral = collateral + realizedOnClose
  const afterEntry = pos && Math.sign(afterLots) === Math.sign(pos)
    ? sameSide ? Math.floor((me!.entry * Math.abs(pos) + fill * lots) / (Math.abs(pos) + lots)) : me!.entry
    : fill
  const projectedPnl = (mark - afterEntry) * afterLots / LOTS_PER_SOL / MICRO
  const projectedEquity = afterCollateral / MICRO + projectedPnl
  const marginUsed = Math.abs(afterLots) / LOTS_PER_SOL * mark / MICRO * 0.1
  const liquidation = market && afterLots && me && collateral > 0
    ? liqPrice({ ...me, collateral: afterCollateral, baseLots: afterLots, entry: afterEntry }, market.maintenanceBps)
    : null
  const immediateLiquidation = liquidation !== null
    ? afterLots > 0 ? liquidation >= afterEntry : liquidation <= afterEntry
    : !!market && afterLots < 0 && !needsCollateral && afterCollateral <= 0
  const liqAfter = immediateLiquidation ? null : liquidation
  const stopLong = afterLots ? afterLots > 0 : side === 0
  const referencePrice = fill || mark
  const below = kind === 'sl' ? stopLong : !stopLong
  // A new side or stop type starts again from the default preset distance (state adjusted during render).
  const direction = `${kind}-${stopLong}`
  const [lastDirection, setLastDirection] = useState(direction)
  if (lastDirection !== direction) {
    setLastDirection(direction)
    if (presetPct === null) setPresetPct(3)
  }
  const trigger = presetPct !== null && referencePrice
    ? (referencePrice * (1 + (below ? -1 : 1) * presetPct / 100) / MICRO).toFixed(2)
    : manualTrigger
  const trig = Math.round(Number(trigger) * MICRO) || 0
  const trigOk = Number.isSafeInteger(trig) && trig > 0 && (below ? trig < referencePrice : trig > referencePrice)
  const stopImpact = Math.abs(afterLots) / LOTS_PER_SOL * (trig - afterEntry) / MICRO * (stopLong ? 1 : -1)

  const setSize = (value: string) => updateSize(decimal(value))
  const setLeverage = (value: number) => {
    if (fill && equity > 0) updateSize(String(Math.floor(equity * Math.min(10, Math.max(0.1, value)) / (fill / MICRO) * LOTS_PER_SOL) / LOTS_PER_SOL))
  }
  const setTrigger = (value: string) => { setPresetPct(null); updateTrigger(decimal(value)) }
  const applyPreset = (percent: number) => setPresetPct(percent)

  const attachStop = attach && !live
  const stopLiquidationWarning = (price: number | null, isLong: boolean) => (
    kind === 'sl' && Number.isSafeInteger(trig) && trig > 0 && price !== null && (isLong ? trig < price : trig > price)
      ? `Liquidation (${usd(price)}) hits before this stop.` : ''
  )
  const liquidationWarning = attachStop ? stopLiquidationWarning(liqAfter, stopLong) : ''
  const needsKeeperFunding = mode === 'wallet' && keeperBal < KEEPER_MIN
  const keeperFundingReason = needsKeeperFunding && balance !== null && balance < KEEPER_TOPUP + ORDER_SOL_MIN
    ? 'Get more devnet SOL to fund the keeper and cover transaction fees.' : ''
  const triggerReason = !trig ? 'Enter a trigger price.' : `Trigger must be ${below ? 'below' : 'above'} ${usd(referencePrice)}.`
  const staleReason = 'Price feed paused. Orders resume when the next price lands.'
  const submitReason = needsWallet ? 'Wallet disconnected.'
    : markStale ? staleReason
    : busy ? 'Your transaction is pending.'
    : !market ? 'Waiting for the devnet market.'
    : balance === null ? 'Checking your devnet SOL balance.'
    : balance < (needsCollateral ? FAUCET_SOL_MIN : ORDER_SOL_MIN) ? 'Get devnet SOL to cover transaction fees.'
    : needsCollateral ? 'Get 10,000 dUSDC from the faucet first.'
    : !Number.isFinite(Number(size)) || lots <= 0 || !Number.isSafeInteger(lots) ? 'Enter a size of at least 0.001 SOL.'
    : Math.abs(Number(size) * LOTS_PER_SOL - lots) > 0.000001 ? 'Use size increments of 0.001 SOL.'
    : afterCollateral < 0 || (marginUsed > projectedEquity && (sameSide || lots > Math.abs(pos))) ? 'Estimated fill uses more than your available margin. Lower the size.'
    : attachStop && configured !== true ? PRIVATE_STOPS_UPGRADING
    : attachStop && !afterLots ? 'A private stop needs an open position.'
    : liquidationWarning ? liquidationWarning
    : attachStop && !trigOk ? triggerReason
    : attachStop ? keeperFundingReason : ''
  const protectBelow = kind === 'sl' ? pos > 0 : pos < 0
  const currentLiquidation = me && !needsCollateral && liq !== null && (pos > 0 ? liq < me.entry : liq > me.entry) ? liq : null
  const protectLiquidationWarning = stopLiquidationWarning(currentLiquidation, pos > 0)
  const protectReason = busy ? 'Your transaction is pending.' : !pos ? 'Open a position first.'
    : markStale ? 'Price feed paused. Private stops resume when the next price lands.'
    : configured !== true ? PRIVATE_STOPS_UPGRADING
    : balance === null || balance < ORDER_SOL_MIN ? 'Get devnet SOL to cover transaction fees.'
    : live ? 'Your position already has a live private stop.'
    : !Number.isSafeInteger(trig) || trig <= 0 || !(protectBelow ? trig < mark : trig > mark) ? `Trigger must be ${protectBelow ? 'below' : 'above'} ${usd(mark)} for your open position.`
    : protectLiquidationWarning || keeperFundingReason
  const submitLabel = `${side === 0 ? 'Long' : 'Short'} ${sol(lots)} SOL${attachStop ? ` with private ${kind === 'sl' ? 'SL' : 'TP'}` : ''}`

  const submitOrder = () => {
    if (submitReason) return
    return run(submitLabel, async () => {
      const instructions: TransactionInstruction[] = []
      if (cancelPrivateStop) instructions.push(await ghost.cancelIx())
      instructions.push(await venue.orderIx(side, lots, mark))
      let save: (() => void) | undefined
      if (attachStop) {
        const expectedEpoch = me && pos && Math.sign(afterLots) === Math.sign(pos) ? me.positionEpoch : null
        const armed = await ghost.armIxs(trig, kind === 'tp', stopLong, slip, expectedEpoch)
        instructions.push(...armed.ixs, ...keeperTopUp()); save = armed.save
      }
      const signature = await send(instructions)
      if (cancelPrivateStop && stop) forgetReceipt(stop)
      save?.() // Keep plaintext only after the atomic order + encrypted stop lands.
      return signature
    })
  }
  const protectOnly = () => {
    if (protectReason || !me) return
    return run(`Added private ${kind === 'sl' ? 'SL' : 'TP'} to your open position`, async () => {
      const armed = await ghost.armIxs(trig, kind === 'tp', pos > 0, slip, me.positionEpoch)
      const signature = await send([...armed.ixs, ...keeperTopUp()])
      armed.save()
      return signature
    })
  }
  const placePublicStop = (price = trig, publicKind: 'sl' | 'tp' = kind, slippage = slip) => run(`Placed a public stop at ${usd(price)}`, () => venue.placeNativeStop(price, publicKind === 'tp' ? 2 : 1, slippage))

  return {
    side, setSide, size, setSize, attach, setAttach, kind, setKind, trigger, setTrigger, presetPct, applyPreset, slip, setSlip,
    lots, collateral, equity, fill, notional, leverage, setLeverage, afterLots, marginUsed, liqAfter, immediateLiquidation,
    stopLong, referencePrice, trig, below, trigOk, stopImpact, liquidationWarning, protectLiquidationWarning, submitReason, protectReason, submitLabel, cancelPrivateStop,
    needsWallet, needsCollateral, canClaimCollateral, enableDemoWallet: () => setUseDemoWallet(true),
    submitOrder, protectOnly, placePublicStop,
  }
}
