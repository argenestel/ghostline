import { useState } from 'react'
import { Badge, Button, Code, Flex, Heading, Link, Table, Text } from '@radix-ui/themes'
import { explorerAddr, MICRO, sol, usd } from '../config'
import { short } from '../format'
import { hex } from '../ghost'
import type { Shroud } from '../hooks/useShroud'
import { LIVE } from '../hooks/useShroudEngine'
import { Choice, DecimalField, Help } from './Controls'

export function WatcherRecords({ app }: { app: Shroud }) {
  const publicStops = new Map(app.natives.filter((stop) => stop.active).map((stop) => [stop.trader.toBase58(), stop]))
  const encryptedStops = new Map(app.allPrivateStops.filter((stop) => LIVE.includes(stop.status)).map((stop) => [stop.trader.toBase58(), stop]))
  const records = app.allTraders.filter((trader) => trader.baseLots || publicStops.has(trader.address.toBase58()) || encryptedStops.has(trader.address.toBase58()))
  return (
    <>
      <Flex align="center" justify="between" gap="2" className="watcher-heading">
        <Heading size="3">Public records</Heading>
        <Button variant="outline" color="gray" size="2" onClick={() => app.setWatcher(!app.watcher)}>{app.watcher ? 'Show your view' : 'Show watcher view'}</Button>
      </Flex>
      {records.length ? (
        <Table.Root className="account-table" size="2" aria-label="Public records">
          <Table.Header><Table.Row>
            <Table.ColumnHeaderCell>Trader</Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell justify="end">Position</Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell justify="end">Entry</Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell justify="end">Stop on chain</Table.ColumnHeaderCell>
          </Table.Row></Table.Header>
          <Table.Body>{records.map((trader) => {
            const address = trader.address.toBase58()
            const native = publicStops.get(address)
            const encrypted = encryptedStops.get(address)
            const side = trader.baseLots > 0 ? 'Long' : 'Short'
            return (
              <Table.Row key={address}>
                <Table.Cell><Flex gap="2"><Link color="gray" underline="always" href={explorerAddr(address)} target="_blank" rel="noreferrer">{short(address)}</Link>{!app.watcher && trader.address.equals(app.venue.trader) && <Badge color="gray" variant="outline">Yours</Badge>}</Flex></Table.Cell>
                <Table.Cell justify="end" className={trader.baseLots ? side.toLowerCase() : 'muted'}>{trader.baseLots ? `${side} ${sol(Math.abs(trader.baseLots))} SOL` : 'Flat'}</Table.Cell>
                <Table.Cell justify="end">{trader.baseLots ? usd(trader.entry) : '—'}</Table.Cell>
                <Table.Cell justify="end"><Flex justify="end" align="center" gap="2">
                  {native && <Text className="short">Public {native.kind === 1 ? 'SL' : 'TP'} {usd(native.trigger)}</Text>}
                  {encrypted && <><Text className="private">Private stop</Text><Code color="cyan">{hex(encrypted.ctPrice, 6)}…</Code></>}
                  {!native && !encrypted && <Text className="muted">No stop</Text>}
                </Flex></Table.Cell>
              </Table.Row>
            )
          })}</Table.Body>
        </Table.Root>
      ) : <Text as="div" className="panel-empty">Nothing public yet<small>Open a position to see exactly what anyone reading the chain learns about it.</small></Text>}
      <PublicStop app={app} />
    </>
  )
}

function PublicStop({ app }: { app: Shroud }) {
  const [price, setPrice] = useState(() => ((app.mark || app.trig) * (app.pos < 0 ? 1.03 : 0.97) / MICRO).toFixed(2))
  const [kind, setKind] = useState<'sl' | 'tp'>('sl')
  const trigger = Math.round(Number(price) * MICRO)
  const below = kind === 'sl' ? app.pos > 0 : app.pos < 0
  const valid = trigger > 0 && Number.isSafeInteger(trigger) && (below ? trigger < app.mark : trigger > app.mark)
  return (
    <section className="public-compare" aria-labelledby="compare-title">
      <Flex align="center" gap="2">
        <Heading id="compare-title" as="h3" size="3">Compare with a public stop</Heading>
        <Help label="About public stops" text="A public stop exposes its exact trigger price before it fires." />
      </Flex>
      {!app.pos ? <Text className="muted">Open a position to compare</Text> : app.myNative ? (
        <Flex justify="between" align="center" gap="2" wrap="wrap">
          <Text className="short">Public {app.myNative.kind === 1 ? 'SL' : 'TP'} {usd(app.myNative.trigger)}</Text>
          <Button variant="outline" color="tomato" disabled={!!app.busy} onClick={() => void app.cancelPublicStop()}>Cancel public stop</Button>
        </Flex>
      ) : (
        <form onSubmit={(event) => { event.preventDefault(); if (valid && !app.busy) void app.placePublicStop(trigger, kind) }}>
          <Flex align="end" gap="3" wrap="wrap">
            <Flex direction="column" gap="1"><Text className="label" as="label" htmlFor="public-stop-kind">Stop type</Text><Choice id="public-stop-kind" value={kind} onChange={(next) => { if (next === 'sl' || next === 'tp') setKind(next) }} options={[["sl", "Stop-loss"], ["tp", "Take-profit"]]} /></Flex>
            <Flex direction="column" gap="1" className="public-trigger"><Text className="label" as="label" htmlFor="public-trigger">Public trigger</Text><DecimalField id="public-trigger" unit="USD" value={price} invalid={!valid} describedBy={valid ? undefined : 'public-trigger-error'} onChange={setPrice} /></Flex>
            <Button type="submit" variant="outline" color="tomato" disabled={!!app.busy || !valid}>Place public stop</Button>
          </Flex>
          {!valid && <Text as="div" id="public-trigger-error" className="label">Trigger must be {below ? 'below' : 'above'} {usd(app.mark)}.</Text>}
        </form>
      )}
    </section>
  )
}
