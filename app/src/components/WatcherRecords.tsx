import { useState } from 'react'
import { Anchor, Badge, Button, Code, Divider, Group, NumberInput, Select, Stack, Table, Text } from '@mantine/core'
import { explorerAddr, MICRO, sol, usd } from '../config'
import { short } from '../format'
import { hex } from '../ghost'
import type { Shroud } from '../hooks/useShroud'
import { LIVE } from '../hooks/useShroudEngine'
import styles from './BottomPanel.module.css'

export function WatcherRecords({ app }: { app: Shroud }) {
  const publicStops = new Map(app.natives.filter((stop) => stop.active).map((stop) => [stop.trader.toBase58(), stop]))
  const encryptedStops = new Map(app.allPrivateStops.filter((stop) => LIVE.includes(stop.status)).map((stop) => [stop.trader.toBase58(), stop]))
  const records = app.allTraders.filter((trader) => {
    const address = trader.address.toBase58()
    return trader.baseLots || publicStops.has(address) || encryptedStops.has(address)
  })

  return (
    <>
      <Group className={styles.summary} justify="space-between" gap={6}>
        <Text className="muted">Public accounts a stop hunter can read.</Text>
        <Button variant="subtle" onClick={() => app.setWatcher(!app.watcher)}>
          {app.watcher ? 'Show your chart view' : 'Show watcher’s chart view'}
        </Button>
      </Group>
      {records.length ? (
        <Table.ScrollContainer minWidth={450}>
          <Table className={styles.table} withRowBorders>
            <Table.Thead>
              <Table.Tr>
                <Table.Th scope="col">Trader</Table.Th>
                <Table.Th scope="col">Position</Table.Th>
                <Table.Th scope="col">Entry</Table.Th>
                <Table.Th scope="col">Stop on chain</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {records.map((trader) => {
                const address = trader.address.toBase58()
                const native = publicStops.get(address)
                const encrypted = encryptedStops.get(address)
                const side = trader.baseLots > 0 ? 'Long' : 'Short'
                return (
                  <Table.Tr key={address}>
                    <Table.Td>
                      <Group gap={6} wrap="nowrap">
                        <Anchor className={styles.link} href={explorerAddr(address)} target="_blank" rel="noreferrer">
                          {short(address)}
                        </Anchor>
                        {trader.address.equals(app.venue.trader) && <Badge variant="outline">Yours</Badge>}
                      </Group>
                    </Table.Td>
                    <Table.Td className={trader.baseLots ? side.toLowerCase() : 'muted'}>
                      {trader.baseLots ? `${side} ${sol(Math.abs(trader.baseLots))} SOL` : 'Flat'}
                    </Table.Td>
                    <Table.Td>{trader.baseLots ? usd(trader.entry) : '—'}</Table.Td>
                    <Table.Td>
                      <Group justify="flex-end" gap={8} wrap="nowrap">
                        {native && <Text span className="short">Public {native.kind === 1 ? 'SL' : 'TP'} at {usd(native.trigger)}</Text>}
                        {encrypted && (
                          <Group gap={4} wrap="nowrap" className="private">
                            <Text span>Private stop</Text>
                            <Code className={styles.cipher}>{hex(encrypted.ctPrice, 6)}…</Code>
                          </Group>
                        )}
                        {!native && !encrypted && <Text span className="muted">No stop</Text>}
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                )
              })}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      ) : (
        <Stack className={styles.emptyCompact} gap={4}>
          <Text fw={600}>No public positions or stops</Text>
          <Text className="muted">Open a position with a private stop to see its public record and encrypted trigger here.</Text>
        </Stack>
      )}
      <PublicStop app={app} />
    </>
  )
}

function PublicStop({ app }: { app: Shroud }) {
  const [price, setPrice] = useState<string | number>(() => ((app.mark || app.trig) * (app.pos < 0 ? 1.03 : 0.97) / MICRO).toFixed(2))
  const [kind, setKind] = useState<'sl' | 'tp'>('sl')
  const trigger = Math.round(Number(price) * MICRO)
  const below = kind === 'sl' ? app.pos > 0 : app.pos < 0
  const valid = trigger > 0 && Number.isSafeInteger(trigger) && (below ? trigger < app.mark : trigger > app.mark)

  return (
    <Stack className={styles.publicStop} gap={8}>
      <Divider />
      <div>
        <Text component="h3" fw={600}>Compare with a public stop</Text>
        <Text size="xs" className="muted">A public stop exposes the exact price before it fires.</Text>
      </div>
      {!app.pos ? (
        <Text className="muted">Open a position to place a public stop.</Text>
      ) : app.myNative ? (
        <Group justify="space-between" gap={8}>
          <Text fw={500} className="short">Public {app.myNative.kind === 1 ? 'SL' : 'TP'} {usd(app.myNative.trigger)}</Text>
          <Button variant="outline" color="short" disabled={!!app.busy} onClick={() => void app.cancelPublicStop()}>
            Cancel public stop
          </Button>
        </Group>
      ) : (
        <Group
          component="form"
          gap={8}
          align="flex-end"
          onSubmit={(event) => {
            event.preventDefault()
            if (valid && !app.busy) void app.placePublicStop(trigger, kind)
          }}
        >
          <Select
            label="Stop type"
            data={[{ value: 'sl', label: 'Stop-loss' }, { value: 'tp', label: 'Take-profit' }]}
            value={kind}
            allowDeselect={false}
            className={styles.publicInput}
            onChange={(value) => { if (value === 'sl' || value === 'tp') setKind(value) }}
          />
          <NumberInput
            label="Public trigger (USD)"
            allowNegative={false}
            hideControls
            className={styles.publicInput}
            value={price}
            onChange={setPrice}
            aria-invalid={!valid}
            aria-describedby={valid ? undefined : 'public-trigger-error'}
          />
          <Button type="submit" variant="outline" color="short" disabled={!!app.busy || !valid}>
            Place a public stop
          </Button>
          {!valid && (
            <Text id="public-trigger-error" size="xs" className={`muted ${styles.publicError}`}>
              Trigger must be {below ? 'below' : 'above'} {usd(app.mark)}.
            </Text>
          )}
        </Group>
      )}
    </Stack>
  )
}
