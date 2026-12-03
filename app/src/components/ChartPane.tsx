import { useMemo } from 'react'
import { Anchor, Button, Group, Menu, SegmentedControl, Stack, Text, Tooltip } from '@mantine/core'
import { ChevronDown } from 'lucide-react'
import { Chart } from '../Chart'
import { MARKET_SYMBOL } from '../config'
import type { Shroud } from '../hooks/useShroud'
import type { Band, Level } from '../types'
import styles from './ChartPane.module.css'

function PriceSimulator({ app }: { app: Shroud }) {
  const disabled = !!app.busy || !app.market

  return (
    <Menu position="bottom-end" width={220}>
      <Menu.Target>
        <Button variant="default" rightSection={<ChevronDown size={14} strokeWidth={1.5} aria-hidden="true" />}>
          Price simulator
        </Button>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>Devnet demo controls</Menu.Label>
        <Menu.Item disabled={disabled} onClick={() => void app.movePrice(-1)}>−1%</Menu.Item>
        <Menu.Item disabled={disabled} onClick={() => void app.movePrice(1)}>+1%</Menu.Item>
        <Menu.Divider />
        <Menu.Item disabled={disabled || !app.live || !app.receipt || app.stopReached || app.stop?.status === 3} onClick={() => void app.walkToStop()}>
          Hit my stop
        </Menu.Item>
        <Text className={styles.menuHint}>Each action sends a transaction. “Hit my stop” moves the mark by up to 1.9% per transaction.</Text>
      </Menu.Dropdown>
    </Menu>
  )
}

export function ChartPane({ app }: { app: Shroud }) {
  const { pos, me, liq, natives, watcher, live, receipt, attach, trigOk, trig, kind, afterLots, stop, mark } = app
  const entry = pos ? me?.entry : null
  const receiptPrice = receipt?.price
  const receiptKind = receipt?.isTp ? 'TP' : 'SL'
  const levels = useMemo(() => {
    const list: Level[] = []
    if (entry) list.push({ price: entry, label: 'Entry', kind: 'entry' })
    if (liq) list.push({ price: liq, label: 'Liquidation', kind: 'liq' })
    for (const native of natives) {
      if (native.active) list.push({ price: native.trigger, label: `Public ${native.kind === 1 ? 'SL' : 'TP'}`, kind: 'exposed' })
    }
    if (!watcher && live && receiptPrice) {
      list.push({ price: receiptPrice, label: `Your private ${receiptKind}`, kind: 'private' })
    }
    if (!watcher && !live && attach && trigOk && afterLots) {
      list.push({ price: trig, label: `Private ${kind === 'sl' ? 'SL' : 'TP'} preview`, kind: 'preview' })
    }
    return list
  }, [entry, liq, natives, watcher, live, receiptPrice, receiptKind, attach, trigOk, afterLots, trig, kind])

  const checkedBound = stop?.checks ? (pos > 0 ? stop.lowChecked : stop.highChecked) : null
  const band = useMemo<Band>(() => {
    if (!watcher || !live || !pos || !checkedBound) return null
    const label = 'Possible trigger range if this is a stop-loss'
    return pos > 0
      ? { top: checkedBound, bottom: liq && liq < checkedBound ? liq : null, label }
      : { top: liq && liq > checkedBound ? liq : null, bottom: checkedBound, label }
  }, [watcher, live, pos, checkedBound, liq])

  const showPrivate = levels.some((level) => level.kind === 'private' || level.kind === 'preview')
  const showPublic = levels.some((level) => level.kind === 'exposed')
  const hasMark = !!mark || app.history.length > 0

  return (
    <Stack component="section" gap={0} className={styles.root} aria-label={`${MARKET_SYMBOL} chart`}>
      <Group justify="space-between" gap="xs" className={styles.toolbar}>
        <SegmentedControl
          aria-label="Chart privacy view"
          value={watcher ? 'watcher' : 'yours'}
          onChange={(value) => app.setWatcher(value === 'watcher')}
          data={[
            { value: 'yours', label: 'Your view' },
            {
              value: 'watcher',
              label: (
                <Tooltip label="See public prices and what a watcher can infer from completed checks.">
                  <span>Watcher view</span>
                </Tooltip>
              ),
            },
          ]}
        />
        <PriceSimulator app={app} />
      </Group>
      <Chart history={app.history} levels={levels} band={band} mark={mark} observedAt={app.marketObservedAt} loading={app.market === undefined && !app.rpcErr} />
      <Group justify="space-between" gap="xs" className={styles.caption}>
        {hasMark && (
          <Group gap="sm" className={styles.legend} aria-label="Chart legend">
            <Text component="span" className={styles.markKey}>Mark</Text>
            {entry ? <Text component="span" className={styles.entryKey}>Entry</Text> : null}
            {liq ? <Text component="span" className={styles.liquidationKey}>Liquidation</Text> : null}
            {showPublic && <Text component="span" className={styles.publicKey}>Public stops</Text>}
            {showPrivate && <Text component="span" className={styles.privateKey}>{live ? 'Your private stop' : 'Private stop preview'}</Text>}
            {band && <Text component="span" className={styles.privateKey}>Inferred range</Text>}
          </Group>
        )}
        <Anchor
          href="https://www.tradingview.com/"
          target="_blank"
          rel="noreferrer"
          title="TradingView Lightweight Charts™. Copyright © TradingView, Inc."
          className={styles.attribution}
        >
          Charts by TradingView
        </Anchor>
        {watcher && !band && (
          <Text className={styles.watcherNote}>
            {live ? 'A completed private check will show what a watcher can infer.' : 'Public stops expose their trigger. Private stops keep it encrypted.'}
          </Text>
        )}
      </Group>
    </Stack>
  )
}
