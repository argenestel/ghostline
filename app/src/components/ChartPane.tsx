import { useMemo, useState } from 'react'
import { Badge, Link, SegmentedControl, Text } from '@radix-ui/themes'
import { ChartCandlestick, ChartLine, ChartNoAxesColumnIncreasing } from 'lucide-react'
import { Chart, type ChartStyle } from '../Chart'
import { chartBars, withPhoenixMark } from '../chartData'
import { useCandles, type MarkStatus, type Timeframe } from '../marketApi'
import { isDevnet, isMainnet } from '../config'
import { market } from '../markets'
import type { Shroud } from '../hooks/useShroud'
import type { Level } from '../types'
import { ChartStatus } from './Header'
import styles from './ChartPane.module.css'

const TIMEFRAMES: [Timeframe, string][] = [[60, '1m'], [300, '5m'], [900, '15m'], [3600, '1h']]
const stored = <T,>(key: string, allowed: readonly T[], fallback: T): T => {
  const value = localStorage.getItem(key)
  return allowed.find((option) => String(option) === value) ?? fallback
}

export function ChartPane({ app, liveMark = 0, markStatus }: { app?: Shroud; liveMark?: number; markStatus?: MarkStatus }) {
  const [tf, setTfState] = useState<Timeframe>(() => stored('shroud.chart.tf', [60, 300, 900, 3600] as const, 60))
  const [chartStyle, setStyleState] = useState<ChartStyle>(() => stored('shroud.chart.style', ['candles', 'line'] as const, 'candles'))
  const setTf = (value: Timeframe) => { localStorage.setItem('shroud.chart.tf', String(value)); setTfState(value) }
  const setChartStyle = (value: ChartStyle) => { localStorage.setItem('shroud.chart.style', value); setStyleState(value) }
  const { candles, error } = useCandles(tf)
  const { mode, pos, me, liq, natives, live, stopTrigger, attachStop, orderStop, history, marketObservedAt } = app ?? {}
  const mark = app?.mark ?? liveMark
  // Preview whichever stop form is open: protecting the current position, or the stop attached to the order.
  const draft = app && pos !== 0 && !live && app.protectOpen ? app.protectStop : attachStop ? orderStop : null
  const { valid, price, kind } = draft ?? orderStop ?? {}
  const bars = useMemo(() => history
    ? chartBars(candles, candles?.length ? [] : history, tf, mark, marketObservedAt ?? null)
    : withPhoenixMark(candles, mark), [candles, history, tf, mark, marketObservedAt])
  const hasReference = isDevnet && bars.some((bar) => 'c' in bar && bar.ref)
  const entry = pos ? me?.entry : null
  const stopPrice = live ? stopTrigger?.price : undefined
  const stopKind = stopTrigger?.isTp ? 'TP' : 'SL'
  const revealed = stopTrigger?.revealed
  const levels = useMemo(() => {
    const list: Level[] = []
    if (entry) list.push({ price: entry, label: 'Entry', kind: 'entry' })
    if (liq) list.push({ price: liq, label: 'Liquidation', kind: 'liq' })
    const publicStops = natives?.filter((native) => native.active && native.trigger > 0)
      .sort((a, b) => Math.abs(a.trigger - mark) - Math.abs(b.trigger - mark)) ?? []
    const labeledStops: number[] = []
    for (const { trigger, kind } of publicStops) {
      const axisLabelVisible = !labeledStops.some((price) => Math.abs(price - trigger) <= price * 0.003)
      list.push({ price: trigger, label: labeledStops.length === 0 ? `Public ${kind === 1 ? 'SL' : 'TP'}` : '', kind: 'exposed', axisLabelVisible })
      if (axisLabelVisible) labeledStops.push(trigger)
    }
    if (stopPrice) list.push({ price: stopPrice, label: `${revealed ? 'Revealed' : 'Private'} ${stopKind}`, kind: 'private' })
    if (mode === 'wallet' && draft && valid && price !== undefined) list.push({ price, label: `${kind === 'sl' ? 'SL' : 'TP'} preview`, kind: 'preview' })
    return list
  }, [entry, liq, natives, mode, stopPrice, stopKind, revealed, draft, valid, price, kind, mark])

  return (
    <section className={styles.root} aria-label={`${market().label} chart`}>
      <div className={styles.chartBar}>
        <SegmentedControl.Root className={styles.tools} size="1" radius="small" aria-label="Candle interval" value={String(tf)} onValueChange={(value) => setTf(Number(value) as Timeframe)}>
          {TIMEFRAMES.map(([value, label]) => <SegmentedControl.Item key={value} value={String(value)}>{label}</SegmentedControl.Item>)}
        </SegmentedControl.Root>
        <span className={styles.divider} aria-hidden="true" />
        <SegmentedControl.Root className={styles.tools} size="1" radius="small" aria-label="Chart type" value={chartStyle} onValueChange={(value) => setChartStyle(value as ChartStyle)}>
          <SegmentedControl.Item value="candles"><ChartCandlestick aria-hidden="true" />Candles</SegmentedControl.Item>
          <SegmentedControl.Item value="line"><ChartLine aria-hidden="true" />Line</SegmentedControl.Item>
        </SegmentedControl.Root>
        <span className={styles.status} data-degraded={isMainnet && (markStatus === 'stale' || markStatus === 'offline') || undefined} role={isMainnet ? 'status' : undefined}>
          {app ? <ChartStatus app={app} /> : markStatus === 'offline' ? <Badge color="gray" variant="soft">Feed offline</Badge>
            : markStatus === 'stale' ? <Badge color="amber" variant="outline">Stale</Badge>
            : markStatus === 'live' && <Text size="1" className="chart-live">Live</Text>}
        </span>
      </div>
      <Chart bars={bars} tf={tf} style={chartStyle} levels={levels} mark={mark} loading={app ? app.market === undefined && !app.rpcErr : candles === null && !error} unavailable={isMainnet && error} />
      <div className={styles.legend} aria-label="Chart legend">
        <span>Mark</span>
        <span className={styles.volumeKey}><ChartNoAxesColumnIncreasing size={12} strokeWidth={3} aria-hidden="true" />Volume</span>
        {isDevnet && hasReference && <span className={styles.referenceKey} title="Phoenix mark candles from before the first devnet mark">Reference</span>}
        {!!entry && <span className={styles.entryKey}>Entry</span>}
        {!!liq && <span className={styles.liquidationKey}>Liquidation</span>}
        {levels.some((level) => level.kind === 'exposed') && <span className={styles.publicKey}>Public stops</span>}
        {!!stopPrice && <span className={styles.privateKey}>{revealed ? 'Revealed trigger' : 'Your private stop'}</span>}
        {levels.some((level) => level.kind === 'preview') && <span className={styles.privateKey}>Private stop preview</span>}
        <Link className={styles.attribution} color="gray" href="https://www.tradingview.com/" target="_blank" rel="noreferrer">Lightweight Charts™ © TradingView, Inc.</Link>
      </div>
    </section>
  )
}
