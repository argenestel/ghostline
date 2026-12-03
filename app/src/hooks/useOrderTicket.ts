import { useEffect, useRef, useState } from 'react'
import type { TransactionInstruction } from '@solana/web3.js'
import { LOTS_PER_SOL, MICRO, sol, usd } from '../config'
import { liqPrice } from '../venue'
import { KEEPER_MIN, KEEPER_TOPUP, type GhostlineEngine } from './useGhostlineEngine'

const decimal = (value: string) => value.replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1')

export function useOrderTicket(engine: GhostlineEngine) {
  const { me, market, mark, pos, upnl, live, configured, balance, busy, mode, keeperBal, venue, ghost, run, send, keeperTopUp } = engine
  const [side, setSide] = useState<0 | 1>(0)
  const [size, updateSize] = useState('10')
  const [attach, setAttach] = useState(true)
  const [kind, setKind] = useState<'sl' | 'tp'>('sl')
  const [trigger, updateTrigger] = useState('')
  const [slip, setSlip] = useState(100)
  const lastDirection = useRef('')

  const lots = Math.round(Number(size) * LOTS_PER_SOL) || 0
  const collateral = me?.collateral ?? 10_000 * MICRO
  const equity = collateral / MICRO + upnl
  const fill = market ? Math.floor(mark * (10_000 + (side === 0 ? 1 : -1) * market.halfSpreadBps) / 10_000) : 0
  const notional = lots / LOTS_PER_SOL * fill / MICRO
  const leverage = equity > 0 ? (lots / LOTS_PER_SOL * mark / MICRO) / equity : 0
  const afterLots = pos + (side === 0 ? lots : -lots)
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
  const liqAfter = market && afterLots && me
    ? liqPrice({ ...me, collateral: afterCollateral, baseLots: afterLots, entry: afterEntry }, market.maintenanceBps)
    : market && afterLots ? liqPrice({ collateral: afterCollateral, baseLots: afterLots, entry: afterEntry } as Parameters<typeof liqPrice>[0], market.maintenanceBps) : null
  const stopLong = afterLots ? afterLots > 0 : side === 0
  const referencePrice = fill || mark
  const trig = Math.round(Number(trigger) * MICRO) || 0
  const below = kind === 'sl' ? stopLong : !stopLong
  const trigOk = Number.isSafeInteger(trig) && trig > 0 && (below ? trig < referencePrice : trig > referencePrice)
  const stopImpact = Math.abs(afterLots) / LOTS_PER_SOL * (trig - afterEntry) / MICRO * (stopLong ? 1 : -1)

  const setSize = (value: string) => updateSize(decimal(value))
  const setTrigger = (value: string) => updateTrigger(decimal(value))
  const setLeverage = (value: number) => {
    if (mark && equity > 0) updateSize(String(Math.floor(equity * Math.min(10, Math.max(1, value)) / (mark / MICRO) * LOTS_PER_SOL) / LOTS_PER_SOL))
  }
  const direction = `${kind}-${stopLong}`
  useEffect(() => {
    if (!market || lastDirection.current === direction) return
    lastDirection.current = direction
    updateTrigger((referencePrice * (below ? 0.97 : 1.03) / MICRO).toFixed(2))
  }, [direction, market, referencePrice, below])

  const attachStop = attach && !live
  const needsKeeperFunding = mode === 'wallet' && keeperBal < KEEPER_MIN
  const keeperFundingReason = needsKeeperFunding && balance !== null && balance < KEEPER_TOPUP + 0.002
    ? 'Get more devnet SOL to fund the keeper and cover transaction fees.' : ''
  const triggerReason = !trig ? 'Enter a trigger price.' : `Trigger must be ${below ? 'below' : 'above'} ${usd(referencePrice)}.`
  const submitReason = busy ? 'Your transaction is pending.'
    : !market ? 'Waiting for the devnet market.'
    : balance === null ? 'Checking your devnet SOL balance.'
    : balance < 0.002 ? 'Get devnet SOL to cover transaction fees.'
    : !Number.isFinite(Number(size)) || lots <= 0 || !Number.isSafeInteger(lots) ? 'Enter a size of at least 0.001 SOL.'
    : Math.abs(Number(size) * LOTS_PER_SOL - lots) > 0.000001 ? 'Use size increments of 0.001 SOL.'
    : afterCollateral < 0 || (marginUsed > projectedEquity && (sameSide || lots > Math.abs(pos))) ? 'Estimated fill uses more than your available margin. Lower the size.'
    : attachStop && configured !== true ? 'Waiting for Ghostline on this devnet cluster.'
    : attachStop && !afterLots ? 'A Ghost Stop needs an open position.'
    : attachStop && !trigOk ? triggerReason
    : attachStop ? keeperFundingReason : ''
  const protectBelow = kind === 'sl' ? pos > 0 : pos < 0
  const protectReason = busy ? 'Your transaction is pending.' : !pos ? 'Open a position first.'
    : configured !== true ? 'Waiting for Ghostline on this devnet cluster.'
    : balance === null || balance < 0.002 ? 'Get devnet SOL to cover transaction fees.'
    : live ? 'Your position already has a live Ghost Stop.'
    : !Number.isSafeInteger(trig) || trig <= 0 || !(protectBelow ? trig < mark : trig > mark) ? `Trigger must be ${protectBelow ? 'below' : 'above'} ${usd(mark)} for your open position.`
    : keeperFundingReason
  const submitLabel = `${side === 0 ? 'Long' : 'Short'} ${sol(lots)} SOL${attachStop ? ` with Ghost ${kind === 'sl' ? 'SL' : 'TP'}` : ''}`

  const submitOrder = () => {
    if (submitReason) return
    return run(submitLabel, async () => {
      const instructions: TransactionInstruction[] = []
      if (!me) instructions.push(...await venue.registerIxs(10_000))
      if (live && !afterLots) instructions.push(await ghost.cancelIx())
      instructions.push(await venue.orderIx(side, lots, mark))
      let save: (() => void) | undefined
      if (attachStop) {
        const armed = await ghost.armIxs(trig, kind === 'tp', slip)
        instructions.push(...armed.ixs, ...keeperTopUp()); save = armed.save
      }
      const signature = await send(instructions)
      save?.() // Keep plaintext only after the atomic order + encrypted stop lands.
      return signature
    })
  }
  const protectOnly = () => {
    if (protectReason) return
    return run(`Added Ghost ${kind === 'sl' ? 'SL' : 'TP'} to your open position`, async () => {
      const armed = await ghost.armIxs(trig, kind === 'tp', slip)
      const signature = await send([...armed.ixs, ...keeperTopUp()])
      armed.save()
      return signature
    })
  }
  const placePublicStop = (price = trig, publicKind: 'sl' | 'tp' = kind, slippage = slip) => run(`Placed a public stop at ${usd(price)}`, () => venue.placeNativeStop(price, publicKind === 'tp' ? 2 : 1, slippage))

  return {
    side, setSide, size, setSize, attach, setAttach, kind, setKind, trigger, setTrigger, slip, setSlip,
    lots, collateral, equity, fill, notional, leverage, setLeverage, afterLots, marginUsed, liqAfter,
    stopLong, referencePrice, trig, below, trigOk, stopImpact, submitReason, protectReason, submitLabel,
    submitOrder, protectOnly, placePublicStop,
  }
}
