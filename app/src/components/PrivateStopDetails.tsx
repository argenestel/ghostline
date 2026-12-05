import type { ReactNode } from 'react'
import { Badge, Button, Flex, Switch, Text, Tooltip } from '@radix-ui/themes'
import { Check, LockKeyhole } from 'lucide-react'
import { isDevnet } from '../config'
import { fireExpired, STATUS } from '../ghost'
import type { Shroud } from '../hooks/useShroud'
import { KEEPER_ACTION_MIN, KEEPER_MIN, KEEPER_TOPUP } from '../hooks/useShroudEngine'
import { findStopProof, stopProofHref } from '../proofRoute'
import { fmtPrice as px } from '../markets'

export function PrivateStopDetails({ app }: { app: Shroud }) {
  const { stop, stopFired, stopTrigger, live, delegated, busy, keeperWorking, keeperBal, keeperOn, canCheckStop, canExecuteStop, canRetireStop } = app
  if (app.pendingStop) return <Flex className="panel-empty" direction="column" align="center" gap="3" role="status">
    <LockKeyhole size={20} aria-hidden="true" />
    <Badge color="cyan">{app.pendingStop.kind === 'arming' ? 'Arming…' : 'Canceling…'}</Badge>
    {stopTrigger && <Text className="private">{stopTrigger.isTp ? 'TP' : 'SL'} {px(stopTrigger.price)}</Text>}
  </Flex>
  if (!stop) {
    return (
      <Flex className="panel-empty" direction="column" align="center" gap="3">
        <LockKeyhole size={20} aria-hidden="true" />
        <Text>No private stop<small>{app.owner ? 'Turn on Private stop in the order ticket.' : 'Connect a wallet to see your private stop.'}</small></Text>
        {delegated && <Automation><Button size="1" variant="outline" color="gray" disabled={!!busy} onClick={() => void app.revoke()}>Revoke permission</Button></Automation>}
      </Flex>
    )
  }
  const executed = stop.status === 4
  const status = executed ? 'Closed' : STATUS[stop.status]
  const address = stop.address.toBase58()
  const proof = executed ? findStopProof(app.proofs, address, stop.createdSlot) : undefined
  const checks = stop.checks + (stopFired ? 1 : 0)
  const trigger = stopTrigger ? `${stopTrigger.isTp ? 'TP' : 'SL'} ${px(stopTrigger.price)}`
    : stopFired ? 'Revealed level unavailable' : live ? 'Encrypted (readable only in the browser that armed it)' : 'Never revealed'
  // The current step moves forward only: an armed stop that has been checked stays at "Checking".
  const current = stop.status === 4 ? proof ? 'Proof' : 'Closed'
    : stop.status === 3 ? 'Fired'
    : stop.status === 2 || (stop.status === 1 && checks > 0) ? 'Checking'
    : stop.status === 1 ? 'Armed' : null
  const steps = [
    { label: 'Encrypted', done: true }, { label: 'Armed', done: true },
    { label: 'Checking', done: stopFired || executed },
    { label: 'Fired', done: stopFired }, { label: 'Closed', done: executed },
    { label: 'Proof', done: !!proof },
  ]
  const keeperLow = isDevnet && keeperBal < KEEPER_ACTION_MIN
  const actionReady = isDevnet ? !keeperWorking && !keeperLow : !busy
  const eventLabel = describeStop(stop, app.pendingAt, app.now, app.slot)
  return (
    <div className="details">
      <ol className="lifecycle" aria-label="Private stop lifecycle">
        {steps.map(({ label, done }) => <li key={label} data-complete={done || undefined} aria-current={label === current ? 'step' : undefined}>{done && <Check size={13} aria-hidden="true" />}{label}</li>)}
      </ol>
      <Flex align="center" gap="3" wrap="wrap" role="status" aria-live="polite"><Badge color="cyan">{status}</Badge>{eventLabel && <Text className="muted">{eventLabel}</Text>}</Flex>
      <dl className="details-metrics">
        <div><dt>Your trigger</dt><dd className={stopTrigger ? stopTrigger.revealed ? undefined : 'private' : 'muted'}>{trigger}</dd></div>
        <div><dt>Private checks</dt><dd>{checks}</dd></div>
      </dl>
      <Flex gap="2" wrap="wrap">
        {canExecuteStop && <Button size="1" variant="outline" color="gray" disabled={!actionReady} aria-describedby={keeperLow ? 'keeper-funds-hint' : undefined} onClick={() => void app.executeNow()}>Close now</Button>}
        {live && <Button size="1" variant="outline" color="gray" disabled={!!busy} onClick={() => void app.cancelStop()}>Cancel stop</Button>}
        {executed && <Button size="1" variant="soft" color="cyan" asChild><a href={stopProofHref(address, stop.createdSlot)}>View proof</a></Button>}
        {canRetireStop && <Tooltip content="The stop can no longer execute. Retiring ends it so a new one can be armed."><Button size="1" variant="outline" color="gray" disabled={!actionReady} onClick={() => void app.retireNow()}>Retire stop</Button></Tooltip>}
        {!live && <Tooltip content="Remove this finished stop and get its account deposit back."><Button size="1" variant="outline" color="gray" disabled={!!busy} onClick={() => void app.clearStop()}>Clear stop</Button></Tooltip>}
      </Flex>
      {isDevnet && live && keeperLow && <Text size="1" className="muted" id="keeper-funds-hint">Shroud’s operator checks private stops. To run checks from this tab as well, use Fund keeper under Automation.</Text>}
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
          {canCheckStop && <Tooltip content={isDevnet ? 'Runs a private check from the in-tab keeper.' : 'Runs a private check now. Your wallet pays the network fee.'}><Button size="1" variant="outline" color="gray" disabled={!actionReady || app.markStale} onClick={() => void app.checkNow()}>{stop.status === 2 ? 'Retry check' : 'Check now'}</Button></Tooltip>}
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
    case 1: return stop.checks ? `Not triggered at ${px(stop.lastCheckMark)}` : 'Awaiting first check'
    case 2: {
      // Elapsed time from this tab's own request, or estimated from slots when another keeper queued it.
      const seconds = pendingAt ? (now - pendingAt) / 1000 : stop.pendingSince ? (slot - stop.pendingSince) * 0.4 : null
      return `Checking ${px(stop.pendingMark)}${seconds !== null ? ` (${Math.max(0, Math.round(seconds))}s)` : ''}`
    }
    case 3: return `Fired at ${px(stop.firedMark)}`
    case 4: return `Fired at ${px(stop.firedMark)}, closed at ${px(stop.execPrice)}`
    case 5: return ''
    case 6: return stop.firedSlot ? 'Fired, not filled' : 'Ended: the position or its trading permission changed.'
    default: return ''
  }
}
