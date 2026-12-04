import { useMemo, useState } from 'react'
import { Heading, Link, SegmentedControl } from '@radix-ui/themes'
import { Chart, type ChartStyle } from '../Chart'
import { chartBars } from '../chartData'
import { useCandles, type Timeframe } from '../marketApi'
import { MARKET_SYMBOL } from '../config'
import type { Shroud } from '../hooks/useShroud'
import type { Band, Level } from '../types'
import { ChartStatus } from './Header'
import styles from './ChartPane.module.css'

const TIMEFRAMES: [Timeframe, string][] = [[60, '1m'], [300, '5m'], [900, '15m'], [3600, '1h']]
const stored = <T,>(key: string, allowed: readonly T[], fallback: T): T => {
  const value = localStorage.getItem(key)
  return allowed.find((option) => String(option) === value) ?? fallback
}

export function ChartPane({ app }: { app: Shroud }) {
  const [tf, setTfState] = useState<Timeframe>(() => stored('shroud.chart.tf', [60, 300, 900, 3600] as const, 60))
  const [chartStyle, setStyleState] = useState<ChartStyle>(() => stored('shroud.chart.style', ['candles', 'line'] as const, 'candles'))
  const setTf = (value: Timeframe) => { localStorage.setItem('shroud.chart.tf', String(value)); setTfState(value) }
  const setChartStyle = (value: ChartStyle) => { localStorage.setItem('shroud.chart.style', value); setStyleState(value) }
  const { candles } = useCandles(tf)
  const { pos, me, liq, natives, watcher, live, receipt, attach, trigOk, trig, kind, afterLots, stop, mark, marketObservedAt, stopMatchesPosition, canRetireStop } = app
  const history = candles?.length ? null : app.history
  const bars = useMemo(() => chartBars(candles, history ?? [], tf, mark, marketObservedAt), [candles, history, tf, mark, marketObservedAt])
  const hasReference = bars.some((bar) => 'c' in bar && bar.ref)
  const entry = pos ? me?.entry : null
  const receiptPrice = receipt?.price
  const receiptKind = receipt?.isTp ? 'TP' : 'SL'
  const levels = useMemo(() => {
    const list: Level[] = []
    if (entry) list.push({ price: entry, label: 'Entry', kind: 'entry' })
    if (liq) list.push({ price: liq, label: 'Liquidation', kind: 'liq' })
    const publicStops = natives.filter((native) => native.active && native.trigger > 0)
      .sort((a, b) => Math.abs(a.trigger - mark) - Math.abs(b.trigger - mark))
    const labeledStops: number[] = []
    for (const { trigger, kind } of publicStops) {
      const axisLabelVisible = !labeledStops.some((price) => Math.abs(price - trigger) <= price * 0.003)
      list.push({ price: trigger, label: labeledStops.length === 0 ? `Public ${kind === 1 ? 'SL' : 'TP'}` : '', kind: 'exposed', axisLabelVisible })
      if (axisLabelVisible) labeledStops.push(trigger)
    }
    if (!watcher && live && receiptPrice) list.push({ price: receiptPrice, label: `Private ${receiptKind}`, kind: 'private' })
    if (!watcher && !live && attach && trigOk && afterLots) list.push({ price: trig, label: `${kind === 'sl' ? 'SL' : 'TP'} preview`, kind: 'preview' })
    return list
  }, [entry, liq, natives, watcher, live, receiptPrice, receiptKind, attach, trigOk, afterLots, trig, kind, mark])

  const checkedBound = stop?.checks ? (stop.armedIsLong ? stop.lowChecked : stop.highChecked) : null
  const band = useMemo<Band>(() => {
    if (!watcher || !live || !stopMatchesPosition || canRetireStop || !checkedBound) return null
    const label = 'Inferred stop-loss range'
    return pos > 0
      ? { top: checkedBound, bottom: liq && liq < checkedBound ? liq : null, label }
      : { top: liq && liq > checkedBound ? liq : null, bottom: checkedBound, label }
  }, [watcher, live, stopMatchesPosition, canRetireStop, pos, checkedBound, liq])
  const showPrivate = levels.some((level) => level.kind === 'private' || level.kind === 'preview')

  return (
    <section className={styles.root} aria-label={`${MARKET_SYMBOL} chart`}>
      <div className={styles.toolbar}>
        <Heading as="h2" size="4" className={styles.heading}>Price chart</Heading>
        <SegmentedControl.Root size="2" radius="small" aria-label="Chart privacy view" value={watcher ? 'watcher' : 'yours'} onValueChange={(value) => app.setWatcher(value === 'watcher')}>
          <SegmentedControl.Item value="yours">Your view</SegmentedControl.Item>
          <SegmentedControl.Item value="watcher">Watcher view</SegmentedControl.Item>
        </SegmentedControl.Root>
        <ChartStatus app={app} />
      </div>
      <div className={styles.chartBar}>
        <SegmentedControl.Root size="1" radius="small" aria-label="Candle interval" value={String(tf)} onValueChange={(value) => setTf(Number(value) as Timeframe)}>
          {TIMEFRAMES.map(([value, label]) => <SegmentedControl.Item key={value} value={String(value)}>{label}</SegmentedControl.Item>)}
        </SegmentedControl.Root>
        <SegmentedControl.Root size="1" radius="small" aria-label="Chart type" value={chartStyle} onValueChange={(value) => setChartStyle(value as ChartStyle)}>
          <SegmentedControl.Item value="candles">Candles</SegmentedControl.Item>
          <SegmentedControl.Item value="line">Line</SegmentedControl.Item>
        </SegmentedControl.Root>
      </div>
      <Chart bars={bars} tf={tf} style={chartStyle} levels={levels} band={band} mark={mark} loading={app.market === undefined && !app.rpcErr} />
      <div className={styles.legend} aria-label="Chart legend">
        <span>Mark</span>
        <span className={styles.volumeKey}>Volume (devnet fills)</span>
        {hasReference && <span className={styles.referenceKey}>Coinbase reference (no devnet marks)</span>}
        {!!entry && <span className={styles.entryKey}>Entry</span>}
        {!!liq && <span className={styles.liquidationKey}>Liquidation</span>}
        {levels.some((level) => level.kind === 'exposed') && <span className={styles.publicKey}>Public stops</span>}
        {showPrivate && <span className={styles.privateKey}>{live ? 'Your private stop' : 'Private stop preview'}</span>}
        {band && <span className={styles.privateKey}>Inferred range</span>}
        <Link className={styles.attribution} color="gray" href="https://www.tradingview.com/" target="_blank" rel="noreferrer">Lightweight Charts™ © TradingView, Inc.</Link>
      </div>
    </section>
  )
}
