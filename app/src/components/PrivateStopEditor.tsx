import { useId, useState, type ReactElement } from 'react'
import { Button, Checkbox, Flex, Heading, Popover, SegmentedControl, Text, Tooltip } from '@radix-ui/themes'
import { MICRO, solFeeReason } from '../config'
import { money } from '../format'
import { loadReceipt } from '../ghost'
import { STOP_PRESETS, useStopDraft } from '../hooks/useOrderTicket'
import { hasLiveStop, KEEPER_TOPUP, type MarketAccount } from '../hooks/useShroudEngine'
import type { Shroud } from '../hooks/useShroud'
import { breakevenTrigger } from '../orderMath'
import { liqPrice } from '../venue'
import { Choice, DecimalField } from './Controls'

export function StopFields({ draft, referenceLabel, breakeven }: { draft: Shroud['orderStop']; referenceLabel: string; breakeven?: string }) {
  const id = useId()
  const { kind, setKind, trigger, setTrigger, price, valid, liquidationWarning, presetPct, applyPreset, below, reference, impact, slip, setSlip } = draft
  const breakevenPrice = Math.round(Number(breakeven) * MICRO)
  const breakevenReason = !reference ? 'Wait for a current mark.' : (below ? breakevenPrice >= reference : breakevenPrice <= reference)
    ? `Breakeven must be ${below ? 'below' : 'above'} the mark for this stop type.` : ''
  return (
    <>
      <SegmentedControl.Root className="stop-type" aria-label="Private stop type" value={kind} onValueChange={(next) => { if (next === 'sl' || next === 'tp') setKind(next) }} size="1" radius="small">
        <SegmentedControl.Item value="sl">Stop-loss</SegmentedControl.Item>
        <SegmentedControl.Item value="tp">Take-profit</SegmentedControl.Item>
      </SegmentedControl.Root>
      <DecimalField label="Trigger price" id={`${id}-trigger`} value={trigger} onChange={setTrigger} unit="USD" invalid={!!reference && !!price && !valid}
        onFocus={draft.focusTrigger} onBlur={draft.blurTrigger} onKeyDown={(event) => {
          if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
          event.preventDefault()
          event.stopPropagation()
          draft.restoreTrigger()
        }} />
      <div className="presets" data-breakeven={!!breakeven || undefined} role="group" aria-label={`Trigger distance from ${referenceLabel}`}>
        {STOP_PRESETS.map((percent) => (
          <Button key={percent} aria-pressed={presetPct === percent} type="button" disabled={!reference} onClick={() => applyPreset(percent)} size="1" variant="outline" color="gray">{below ? '−' : '+'}{percent}%</Button>
        ))}
        {breakeven && <Tooltip content={breakevenReason || 'Use the breakeven price after spread and fees.'}>
          <span className="breakeven" tabIndex={breakevenReason ? 0 : undefined}><Button type="button" variant="outline" color="cyan" size="1" disabled={!!breakevenReason} onClick={() => setTrigger(breakeven)}>Breakeven</Button></span>
        </Tooltip>}
      </div>
      <div className="stop-estimates">
        <Flex justify="between" align="baseline" gap="2">
          <Text className="label">PnL at trigger</Text>
          <Text className={`ticket-number ${valid ? impact >= 0 ? 'long' : 'short' : 'muted'}`}>{valid ? money(impact) : '—'}</Text>
        </Flex>
        <Flex justify="between" align="center" gap="2"><Text as="label" className="label" htmlFor={`${id}-slippage`}>Stop slippage</Text><Choice id={`${id}-slippage`} value={String(slip)} onChange={(next) => setSlip(Number(next))} options={[["50", "0.5%"], ["100", "1%"], ["200", "2%"]]} /></Flex>
      </div>
      {liquidationWarning && <Text size="1" color="amber">{liquidationWarning}</Text>}
    </>
  )
}

export function PrivateStopEditor({ app, row, children }: { app: Shroud; row: MarketAccount; children: ReactElement }) {
  const [open, setOpen] = useState(false)
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger>{children}</Popover.Trigger>
      <Popover.Content aria-label={`Edit private stop for ${row.instrument.label}`} className="trade-popover" align="end" collisionPadding={10} onOpenAutoFocus={(e) => e.preventDefault()}
        onEscapeKeyDown={(event) => {
          if (event.target instanceof HTMLInputElement && event.target.id.endsWith('-trigger')) event.preventDefault()
        }}>
        {open && <InlineStopEditor app={app} row={row} onDone={() => setOpen(false)} />}
      </Popover.Content>
    </Popover.Root>
  )
}

export function InlineStopEditor({ app, row, onDone }: { app: Shroud; row: MarketAccount; onDone?: () => void }) {
  return <Editor key={`${row.venue.trader.toBase58()}:${row.trader?.positionEpoch}`} app={app} row={row} onDone={onDone} />
}

function Editor({ app, row, onDone }: { app: Shroud; row: MarketAccount; onDone?: () => void }) {
  const { trader, stop, market, instrument } = row
  const [topUp, setTopUp] = useState(false)
  const live = hasLiveStop(row)
  const receipt = row.pending?.stop?.kind === 'arming' ? row.pending.stop : live && stop ? loadReceipt(stop) : null
  const draft = useStopDraft({ lots: trader?.baseLots ?? 0, reference: market?.mark ?? 0, entry: trader?.entry ?? 0,
    liquidation: trader && market ? liqPrice(trader, market.maintenanceBps) : null, preset: app.stopPreset, slip: app.stopSlippage,
    instrument, initial: live ? receipt : undefined, halfSpreadBps: market?.halfSpreadBps })
  const breakeven = trader?.entry && market ? (breakevenTrigger(trader.entry, trader.baseLots > 0, market.halfSpreadBps, instrument.priceDecimals) / MICRO).toFixed(instrument.priceDecimals) : undefined
  const reason = app.busy ? 'Transaction pending.' : app.configured !== true ? 'Private stops are unavailable.'
    : row.stale ? 'Wait for a current mark.' : solFeeReason(app.balance) || draft.validation
  const submit = async () => {
    const result = await app.replaceStop(row, draft.price, draft.kind === 'tp', draft.slip, topUp && app.canTopUpKeeper)
    if (result?.signature) { draft.markSaved(); onDone?.() }
  }
  return (
    <>
      {onDone && <Heading size="3">{live ? 'Edit private stop' : 'Add private stop'}</Heading>}
      {live && !receipt && <Text size="1" className="muted">Trigger is encrypted; this device has no copy. Enter a new trigger.</Text>}
      <StopFields draft={{ ...draft, applyPreset: (pct) => { app.setStopPreset(pct); draft.resetTrigger() }, setSlip: app.setStopSlippage }} referenceLabel="mark" breakeven={breakeven} />
      {app.canTopUpKeeper && <Text as="label" size="1" className="reduce-only muted"><Checkbox size="1" color="gray" checked={topUp} onCheckedChange={(value) => setTopUp(value === true)} /> Add {KEEPER_TOPUP} SOL to in-tab keeper</Text>}
      <Button type="button" data-stop-submit color="cyan" size="1" disabled={!!reason} onClick={() => void submit()}>{app.busy ? 'Transaction pending…' : live ? 'Update private stop' : 'Arm private stop'}</Button>
      {reason && <Text size="1" className="muted" role="status">{reason}</Text>}
    </>
  )
}
