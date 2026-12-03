import { Anchor, Badge, Button, Code, Divider, Group, SimpleGrid, Stack, Switch, Text } from '@mantine/core'
import { explorerAddr, usd } from '../config'
import { hex, STATUS } from '../ghost'
import type { Shroud } from '../hooks/useShroud'
import { KEEPER_MIN, KEEPER_TOPUP } from '../hooks/useShroudEngine'
import styles from './BottomPanel.module.css'

export function PrivateStopDetails({ app }: { app: Shroud }) {
  const { stop, receipt, pos, live, delegated, watcher, busy, keeperWorking, keeperBal, keeperOn } = app
  if (!stop) {
    return (
      <Stack className={styles.empty} gap={4}>
        <Text fw={600}>No private stop</Text>
        <Text className="muted">Turn on the private stop in the ticket to encrypt your exit trigger.</Text>
        {delegated && (
          <Button variant="default" disabled={!!busy} onClick={() => void app.revoke()}>Revoke permission</Button>
        )}
      </Stack>
    )
  }

  const status = stop.status === 4 ? 'Closed' : STATUS[stop.status]
  const steps = [
    { label: 'Encrypted', done: true },
    { label: 'Armed', done: true },
    { label: 'Checking', done: stop.status === 2 || stop.checks > 0 },
    { label: 'Fired', done: stop.status === 3 || stop.status === 4 },
    { label: 'Closed', done: stop.status === 4 },
  ]
  const isShort = pos < 0 || (!pos && !stop.pendingIsLong)
  const checkedBound = isShort ? stop.highChecked : stop.lowChecked
  const inference = stop.checks && checkedBound > 0
    ? `If SL, ${isShort ? 'above' : 'below'} ${usd(checkedBound)}`
    : 'No checked bound yet'
  const keeperReady = !keeperWorking && keeperBal >= 0.0002
  const canCheck = stop.status === 1 || (stop.status === 2 && app.slot > stop.pendingSince + 155)

  return (
    <Stack className={styles.details} gap={8}>
      <SimpleGrid component="ol" cols={5} spacing={6} aria-label="Private stop lifecycle" className={styles.lifecycle}>
        {steps.map(({ label, done }) => (
          <Text component="li" key={label} size="xs" className={styles.step} data-complete={done || undefined} aria-current={label === status ? 'step' : undefined}>
            {label}
          </Text>
        ))}
      </SimpleGrid>
      <Group gap={8} align="baseline">
        <Badge color="private" variant="light">{status}</Badge>
        <Text>{stopDescription(stop, app.pendingAt, app.now)}</Text>
      </Group>
      <SimpleGrid component="dl" cols={{ base: 1, sm: 2 }} spacing={0} className={styles.detailsGrid}>
        <div>
          <dt>Your trigger (this browser)</dt>
          <dd className={receipt && !watcher ? 'private' : 'muted'}>
            {!receipt ? 'Receipt is unavailable on this device' : watcher ? 'Hidden in watcher’s view' : `${receipt.isTp ? 'TP' : 'SL'} ${usd(receipt.price)}`}
          </dd>
        </div>
        <div><dt>Private checks</dt><dd>{stop.checks}</dd></div>
        <div><dt>A watcher can infer</dt><dd>{inference}</dd></div>
        <div><dt>Max slippage</dt><dd>{stop.slippageBps / 100}%</dd></div>
        <div><dt>Trading permission</dt><dd>{delegated ? 'Shroud, close only' : 'Your wallet'}</dd></div>
        <div><dt>Keeper balance</dt><dd>{keeperBal.toFixed(4)} SOL</dd></div>
      </SimpleGrid>
      <Divider />
      <Group gap={8}>
        <Switch
          label="Run a keeper in this tab"
          checked={keeperOn}
          onChange={(event) => app.setKeeperOn(event.currentTarget.checked)}
          aria-describedby="in-tab-keeper-help"
        />
        <Text id="in-tab-keeper-help" size="xs" className="muted">
          {keeperWorking ? 'Submitting a private check or close…' : keeperOn ? 'Keep this tab open to check and execute.' : 'Keeper paused in this tab.'}
        </Text>
      </Group>
      <Group gap={6}>
        {app.mode === 'wallet' && keeperBal < KEEPER_MIN && live && (
          <Button variant="default" disabled={!!busy} onClick={() => void app.fundKeeper()}>
            Fund keeper ({KEEPER_TOPUP} SOL)
          </Button>
        )}
        {canCheck && (
          <Button variant="default" disabled={!keeperReady} onClick={() => void app.checkNow()}>
            {stop.status === 2 ? 'Replace timed out check' : 'Check now'}
          </Button>
        )}
        {stop.status === 3 && (
          <Button variant="default" disabled={!keeperReady} onClick={() => void app.executeNow()}>Close now</Button>
        )}
        {live && (
          <Button variant="default" disabled={!!busy} onClick={() => void app.cancelStop()}>Cancel stop</Button>
        )}
        {delegated && !live && (
          <Button variant="default" disabled={!!busy} onClick={() => void app.revoke()}>Revoke permission</Button>
        )}
        {!live && (
          <Button variant="default" disabled={!!busy} onClick={() => void app.clearStop()}>Clear and reclaim rent</Button>
        )}
      </Group>
      <Divider />
      <dl className={styles.cipherList}>
        <dt>Encrypted trigger</dt><dd><Code className={styles.cipher}>{hex(stop.ctPrice)}</Code></dd>
        <dt>Encrypted stop type</dt><dd><Code className={styles.cipher}>{hex(stop.ctIsTp)}</Code></dd>
      </dl>
      <Anchor className={styles.link} href={explorerAddr(stop.address.toBase58())} target="_blank" rel="noreferrer">
        Inspect the public account
      </Anchor>
    </Stack>
  )
}

function stopDescription(stop: NonNullable<Shroud['stop']>, pendingAt: number | null, now: number) {
  switch (stop.status) {
    case 1:
      return stop.checks
        ? `The stop did not fire at ${usd(stop.lastCheckMark)}. The keeper watches for the next check.`
        : 'Armed and waiting for the first private check.'
    case 2: {
      const elapsed = pendingAt ? ` (${Math.max(0, Math.round((now - pendingAt) / 1000))}s)` : ''
      return `Arcium nodes are comparing ${usd(stop.pendingMark)} with your encrypted trigger${elapsed}.`
    }
    case 3:
      return `Fired at ${usd(stop.firedMark)}. The keeper can now close the position.`
    case 4:
      return `Closed at ${usd(stop.execPrice)} after firing at ${usd(stop.firedMark)}. The position ended flat.`
    case 5:
      return 'Canceled. Your position stays open.'
    default:
      return 'Retired. This position was closed outside Shroud.'
  }
}
