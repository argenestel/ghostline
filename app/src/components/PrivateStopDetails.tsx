import { Badge, Button, Code, Flex, Link, Switch, Text, Tooltip } from '@radix-ui/themes'
import { Check } from 'lucide-react'
import { explorerAddr, usd } from '../config'
import { fireExpired, hex, STATUS } from '../ghost'
import type { Shroud } from '../hooks/useShroud'
import { KEEPER_MIN, KEEPER_TOPUP } from '../hooks/useShroudEngine'

export function PrivateStopDetails({ app }: { app: Shroud }) {
  const { stop, receipt, live, delegated, watcher, busy, keeperWorking, keeperBal, keeperOn, canCheckStop, canExecuteStop, canRetireStop } = app
  if (!stop) {
    return (
      <Flex className="panel-empty" direction="column" align="center" gap="3">
        <Text>No private stop<small>Turn on Private stop in the order ticket. Its trigger is encrypted before it leaves your browser.</small></Text>
        {delegated && <Button size="2" variant="outline" color="gray" disabled={!!busy} onClick={() => void app.revoke()}>Revoke permission</Button>}
      </Flex>
    )
  }
  const status = stop.status === 4 ? 'Closed' : STATUS[stop.status]
  const steps = [
    { label: 'Encrypted', done: true }, { label: 'Armed', done: true },
    { label: 'Checking', done: stop.status === 2 || stop.checks > 0 },
    { label: 'Fired', done: stop.firedSlot > 0 }, { label: 'Closed', done: stop.status === 4 },
  ]
  const isShort = !stop.armedIsLong
  const checkedBound = isShort ? stop.highChecked : stop.lowChecked
  const inference = stop.checks && checkedBound > 0 ? `If SL, ${isShort ? 'above' : 'below'} ${usd(checkedBound)}` : 'No checked bound'
  const keeperReady = !keeperWorking && keeperBal >= 0.0002
  const eventLabel = describeStop(stop, app.pendingAt, app.now, app.slot)
  return (
    <div className="details">
      <ol className="lifecycle" aria-label="Private stop lifecycle">
        {steps.map(({ label, done }) => <li key={label} data-complete={done || undefined} aria-current={label === status ? 'step' : undefined}>{done && <Check size={13} aria-hidden="true" />}{label}</li>)}
      </ol>
      <Flex align="center" gap="3" wrap="wrap"><Badge color="cyan">{status}</Badge>{eventLabel && <Text className="muted">{eventLabel}</Text>}</Flex>
      <dl className="details-metrics">
        <div><dt>Your trigger</dt><dd className={receipt && !watcher ? 'private' : 'muted'}>{!receipt ? 'Receipt unavailable' : watcher ? 'Hidden in watcher view' : `${receipt.isTp ? 'TP' : 'SL'} ${usd(receipt.price)}`}</dd></div>
        <div><dt>Private checks</dt><dd>{stop.checks}</dd></div>
        <div><dt>Watcher inference</dt><dd>{inference}</dd></div>
        <div><dt>Max slippage</dt><dd>{stop.slippageBps / 100}%</dd></div>
        <div><dt>Trading permission</dt><dd>{delegated ? 'Shroud, close only' : 'Your wallet'}</dd></div>
        <div><dt>Keeper balance</dt><dd>{keeperBal.toFixed(4)} SOL</dd></div>
      </dl>
      <Flex align="center" gap="2" wrap="wrap" className="keeper-row">
        <Tooltip content="Keep this tab open to check and execute your private stop.">
          <Text as="label" highContrast><Flex as="span" align="center" gap="2"><Switch size="2" color="cyan" checked={keeperOn} onCheckedChange={app.setKeeperOn} /> In-tab keeper</Flex></Text>
        </Tooltip>
        {keeperWorking && <Text className="label" role="status">Keeper transaction pending</Text>}
      </Flex>
      <Flex gap="2" wrap="wrap">
        {app.mode === 'wallet' && keeperBal < KEEPER_MIN && live && <Tooltip content={`Top up the keeper with ${KEEPER_TOPUP} SOL.`}><Button variant="outline" color="gray" disabled={!!busy} onClick={() => void app.fundKeeper()}>Fund keeper</Button></Tooltip>}
        {canCheckStop && <Button variant="outline" color="gray" disabled={!keeperReady || app.markStale} onClick={() => void app.checkNow()}>{stop.status === 2 ? 'Retry check' : 'Check now'}</Button>}
        {canExecuteStop && <Button variant="outline" color="gray" disabled={!keeperReady} onClick={() => void app.executeNow()}>Close now</Button>}
        {canRetireStop && <Button variant="outline" color="gray" disabled={!keeperReady} onClick={() => void app.retireNow()}>Retire stop</Button>}
        {live && <Button variant="outline" color="gray" disabled={!!busy} onClick={() => void app.cancelStop()}>Cancel stop</Button>}
        {delegated && !live && <Button variant="outline" color="gray" disabled={!!busy} onClick={() => void app.revoke()}>Revoke permission</Button>}
        {!live && <Tooltip content="Clear the stop account and reclaim its rent."><Button variant="outline" color="gray" disabled={!!busy} onClick={() => void app.clearStop()}>Clear stop</Button></Tooltip>}
      </Flex>
      <dl className="cipher-list">
        <dt>Encrypted trigger</dt><dd><Code color="cyan">{hex(stop.ctPrice)}</Code></dd>
        <dt>Encrypted stop type</dt><dd><Code color="cyan">{hex(stop.ctIsTp)}</Code></dd>
      </dl>
      <Link color="gray" underline="always" href={explorerAddr(stop.address.toBase58())} target="_blank" rel="noreferrer">View public account</Link>
    </div>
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
