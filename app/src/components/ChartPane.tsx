import { useMemo } from 'react'
import { Flex, Heading, SegmentedControl } from '@radix-ui/themes'
import { Chart } from '../Chart'
import { MARKET_SYMBOL } from '../config'
import type { Shroud } from '../hooks/useShroud'
import type { Band, Level } from '../types'
import { Help } from './Controls'
import { ChartSimulation } from './Header'
import styles from './ChartPane.module.css'

export function ChartPane({ app }: { app: Shroud }) {
  const { pos, me, liq, natives, watcher, live, receipt, attach, trigOk, trig, kind, afterLots, stop, mark } = app
  const entry = pos ? me?.entry : null
  const receiptPrice = receipt?.price
  const receiptKind = receipt?.isTp ? 'TP' : 'SL'
  // Rounded so the level list (and the chart's price lines) only rebuild when the mark moves a dollar.
  const nearDollar = Math.round(mark / 1e6) * 1e6
  const levels = useMemo(() => {
    const list: Level[] = []
    if (entry) list.push({ price: entry, label: 'Entry', kind: 'entry' })
    if (liq) list.push({ price: liq, label: 'Liquidation', kind: 'liq' })
    // Name only the public stop nearest the mark; the others keep their line and price tag, so the axis stays readable.
    const publicStops = natives.filter((native) => native.active).sort((a, b) => Math.abs(a.trigger - nearDollar) - Math.abs(b.trigger - nearDollar))
    publicStops.forEach((native, index) => list.push({ price: native.trigger, label: index === 0 ? `Public ${native.kind === 1 ? 'SL' : 'TP'}` : '', kind: 'exposed' }))
    if (!watcher && live && receiptPrice) list.push({ price: receiptPrice, label: `Private ${receiptKind}`, kind: 'private' })
    if (!watcher && !live && attach && trigOk && afterLots) list.push({ price: trig, label: `${kind === 'sl' ? 'SL' : 'TP'} preview`, kind: 'preview' })
    return list
  }, [entry, liq, natives, watcher, live, receiptPrice, receiptKind, attach, trigOk, afterLots, trig, kind, nearDollar])

  const checkedBound = stop?.checks ? (pos > 0 ? stop.lowChecked : stop.highChecked) : null
  const band = useMemo<Band>(() => {
    if (!watcher || !live || !pos || !checkedBound) return null
    const label = 'Inferred stop-loss range'
    return pos > 0
      ? { top: checkedBound, bottom: liq && liq < checkedBound ? liq : null, label }
      : { top: liq && liq > checkedBound ? liq : null, bottom: checkedBound, label }
  }, [watcher, live, pos, checkedBound, liq])
  const showPrivate = levels.some((level) => level.kind === 'private' || level.kind === 'preview')

  return (
    <section className={styles.root} aria-label={`${MARKET_SYMBOL} chart`}>
      <div className={styles.toolbar}>
        <Flex align="center" gap="2" className={styles.heading}>
          <Heading as="h2" size="4">Price chart</Heading>
          <Help label="Chart information" text="Watcher view hides private prices and shows any range inferred from checks. Chart: TradingView Lightweight Charts™. © TradingView, Inc." />
        </Flex>
        <SegmentedControl.Root size="2" radius="small" aria-label="Chart privacy view" value={watcher ? 'watcher' : 'yours'} onValueChange={(value) => app.setWatcher(value === 'watcher')}>
          <SegmentedControl.Item value="yours">Your view</SegmentedControl.Item>
          <SegmentedControl.Item value="watcher">Watcher view</SegmentedControl.Item>
        </SegmentedControl.Root>
        <ChartSimulation app={app} />
      </div>
      <Chart history={app.history} levels={levels} band={band} mark={mark} observedAt={app.marketObservedAt} loading={app.market === undefined && !app.rpcErr} />
      <div className={styles.legend} aria-label="Chart legend">
        <span>Mark</span>
        {!!entry && <span className={styles.entryKey}>Entry</span>}
        {!!liq && <span className={styles.liquidationKey}>Liquidation</span>}
        {levels.some((level) => level.kind === 'exposed') && <span className={styles.publicKey}>Public stops</span>}
        {showPrivate && <span className={styles.privateKey}>{live ? 'Your private stop' : 'Private stop preview'}</span>}
        {band && <span className={styles.privateKey}>Inferred range</span>}
      </div>
    </section>
  )
}
