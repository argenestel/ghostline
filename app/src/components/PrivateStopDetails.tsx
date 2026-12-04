import type { ReactNode } from 'react'
import { Badge, Button, Flex, Switch, Text, Tooltip } from '@radix-ui/themes'
import { Check } from 'lucide-react'
import { isDevnet, usd } from '../config'
import { fireExpired, STATUS } from '../ghost'
import type { Shroud } from '../hooks/useShroud'
import { KEEPER_ACTION_MIN, KEEPER_MIN, KEEPER_TOPUP } from '../hooks/useShroudEngine'
import { findStopProof, stopProofHref } from '../proofRoute'

export function PrivateStopDetails({ app }: { app: Shroud }) {
  const { stop, stopFired, stopTrigger, live, delegated, busy, keeperWorking, keeperBal, keeperOn, canCheckStop, canExecuteStop, canRetireStop } = app
  if (!stop) {
    return (
      <Flex className="panel-empty" direction="column" align="center" gap="3">
        <Text>No private stop<small>{app.owner ? 'Add a private stop from the order ticket.' : 'Connect a wallet to see your private stop.'}</small></Text>
        {delegated && <Automation><Button size="1" variant="outline" color="gray" disabled={!!busy} onClick={() => void app.revoke()}>Revoke permission</Button></Automation>}
      </Flex>
    )
  }
  const executed = stop.status === 4
  const status = executed ? 'Closed' : STATUS[stop.status]
  const address = stop.address.toBase58()
  const proof = executed ? findStopProof(app.proofs, address, stop.createdSlot) : undefined
  const checks = stop.checks + (stopFired ? 1 : 0)
  const trigger = stopTrigger ? `${stopTrigger.isTp ? 'TP' : 'SL'} ${usd(stopTrigger.price)}`
    : stopFired ? 'Revealed level unavailable' : live ? 'Receipt unavailable' : 'Never revealed'
  const steps = [
    { label: 'Encrypted', done: true }, { label: 'Armed', done: true },
    { label: 'Checking', done: checks > 0 },
    { label: 'Fired', done: stopFired }, { label: 'Closed', done: executed },
    { label: 'Proof', done: !!proof },
  ]
  const keeperLow = isDevnet && keeperBal < KEEPER_ACTION_MIN
  const actionReady = isDevnet ? !keeperWorking && !keeperLow : !busy
  const eventLabel = describeStop(stop, app.pendingAt, app.now, app.slot)
  return (
    <div className="details">
      <ol className="lifecycle" aria-label="Private stop lifecycle">
        {steps.map(({ label, done }) => <li key={label} data-complete={done || undefined} aria-current={label === status ? 'step' : undefined}>{done && <Check size={13} aria-hidden="true" />}{label}</li>)}
      </ol>
      <Flex align="center" gap="3" wrap="wrap"><Badge color="cyan">{status}</Badge>{eventLabel && <Text className="muted">{eventLabel}</Text>}</Flex>
      <dl className="details-metrics">
        <div><dt>Your trigger</dt><dd className={stopTrigger ? stopTrigger.revealed ? undefined : 'private' : 'muted'}>{trigger}</dd></div>
        <div><dt>Private checks</dt><dd>{checks}</dd></div>
      </dl>
      <Flex gap="2" wrap="wrap">
        {canExecuteStop && <Button size="1" variant="outline" color="gray" disabled={!actionReady} aria-describedby={keeperLow ? 'keeper-funds-hint' : undefined} onClick={() => void app.executeNow()}>Close now</Button>}
        {live && <Button size="1" variant="outline" color="gray" disabled={!!busy} onClick={() => void app.cancelStop()}>Cancel stop</Button>}
        {executed && <Button size="1" variant="soft" color="cyan" asChild><a href={stopProofHref(address, stop.createdSlot)}>View proof</a></Button>}
        {!live && <Tooltip content={isDevnet ? 'Clear the stop account and reclaim its rent.' : 'Remove this finished stop.'}><Button size="1" variant="outline" color="gray" disabled={!!busy} onClick={() => void app.clearStop()}>Clear stop</Button></Tooltip>}
      </Flex>
      {isDevnet && canExecuteStop && keeperLow && <Text size="1" color="amber" id="keeper-funds-hint">Close now needs at least {KEEPER_ACTION_MIN} SOL in the in-tab keeper. Use Fund keeper under Automation.</Text>}
      <Automation>
        <dl className="automation-metrics">
          {isDevnet && <div><dt>Keeper balance</dt><dd>{keeperBal.toFixed(4)} SOL</dd></div>}
          <div><dt>Max slippage</dt><dd>{stop.slippageBps / 100}%</dd></div>
          <div><dt>Trading permission</dt><dd>{delegated ? 'Shroud, close only' : 'Your wallet'}</dd></div>
        </dl>
        {isDevnet && <Flex align="center" gap="2" wrap="wrap">
          <Tooltip content="Keep this tab open to check and execute your private stop.">
            <Text as="label" highContrast><Flex as="span" align="center" gap="2"><Switch size="1" color="cyan" checked={keeperOn} onCheckedChange={app.setKeeperOn} /> In-tab keeper</Flex></Text>
          </Tooltip>
          {keeperWorking && <Text className="label" role="status">Keeper transaction pending</Text>}
        </Flex>}
        <Flex gap="2" wrap="wrap">
          {isDevnet && app.mode === 'wallet' && keeperBal < KEEPER_MIN && live && <Tooltip content={`Top up the keeper with ${KEEPER_TOPUP} SOL.`}><Button size="1" variant="outline" color="gray" disabled={!!busy} onClick={() => void app.fundKeeper()}>Fund keeper</Button></Tooltip>}
          {canCheckStop && <Button size="1" variant="outline" color="gray" disabled={!actionReady || app.markStale} onClick={() => void app.checkNow()}>{stop.status === 2 ? 'Retry check' : 'Check now'}</Button>}
          {canRetireStop && <Button size="1" variant="outline" color="gray" disabled={!actionReady} onClick={() => void app.retireNow()}>Retire stop</Button>}
          {delegated && !live && <Button size="1" variant="outline" color="gray" disabled={!!busy} onClick={() => void app.revoke()}>Revoke permission</Button>}
        </Flex>
      </Automation>
    </div>
  )
}

function Automation({ children }: { children: ReactNode }) {
  return (
    <details className="automation">
      <Text asChild size="2" weight="medium"><summary>Automation</summary></Text>
      <Flex direction="column" gap="2" pt="2">{children}</Flex>
    </details>
  )
}

function describeStop(stop: NonNullable<Shroud['stop']>, pendingAt: number | null, now: number, slot: number) {
  if (fireExpired(stop, slot)) return 'Fired, not filled (expired)'
  switch (stop.status) {
    case 1: return stop.checks ? `Not triggered at ${usd(stop.lastCheckMark)}` : 'Awaiting first check'
    case 2: return `Checking ${usd(stop.pendingMark)}${pendingAt ? ` (${Math.max(0, Math.round((now - pendingAt) / 1000))}s)` : ''}`
    case 3: return `Fired at ${usd(stop.firedMark)}`
    case 4: return `Fired at ${usd(stop.firedMark)}, closed at ${usd(stop.execPrice)}`
    case 5: return ''
    case 6: return stop.firedSlot ? 'Fired, not filled' : 'The stop no longer matches the position or its trading permission.'
    default: return ''
  }
}
