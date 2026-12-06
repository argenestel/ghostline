import { Component, lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from 'react'
import { IconButton, Link, Popover, SegmentedControl, Tooltip } from '@radix-ui/themes'
import { ChartCandlestick, ChartLine, ChartNoAxesColumnIncreasing, Eye, EyeOff } from 'lucide-react'
import type { ChartStyle } from '../Chart'

// The charting library is its own chunk, so the ticket and market bar paint before it loads.
const Chart = lazy(() => import('../Chart').then((module) => ({ default: module.Chart })))

/** If the chart chunk fails to load (offline, or a deploy replaced it), the rest of the terminal keeps working. */
class ChartBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    if (!this.state.failed) return this.props.children
    return <div className="chart-frame"><div className="chart-empty muted" role="status">
      The chart could not load. <button type="button" className="chart-reload" onClick={() => window.location.reload()}>Reload</button>
    </div></div>
  }
}
import { chartBars } from '../chartData'
import { useCandles, type Timeframe } from '../marketApi'
import { isDevnet, MICRO } from '../config'
import { fmtPrice, market } from '../markets'
import type { Shroud } from '../hooks/useShroud'
import type { Level } from '../types'
import { ChartStatus } from './Header'
import { InlineStopEditor } from './PrivateStopEditor'
import styles from './ChartPane.module.css'

const TIMEFRAMES: [Timeframe, string][] = [[60, '1m'], [300, '5m'], [900, '15m'], [3600, '1h'], [14400, '4h']]
const stored = <T,>(key: string, allowed: readonly T[], fallback: T): T => {
  try {
    const value = localStorage.getItem(key)
    return allowed.find((option) => String(option) === value) ?? fallback
  } catch { return fallback }
}

/** `hidden`: the terminal trades in hidden mode; `extra`: the wallet's own decrypted hidden position levels for this market. */
export function ChartPane({ app, feedDegraded, hidden = false, extra }: { app: Shroud; feedDegraded?: boolean; hidden?: boolean; extra?: readonly Level[] }) {
  const [tf, setTfState] = useState<Timeframe>(() => stored('shroud.chart.tf', TIMEFRAMES.map(([timeframe]) => timeframe), 60))
  const [chartStyle, setStyleState] = useState<ChartStyle>(() => stored('shroud.chart.style', ['candles', 'line'] as const, 'candles'))
  const [showPublicStops, setShowPublicStops] = useState(false)
  const [editingStop, setEditingStop] = useState<{ key: string; droppedPrice?: number; snapshot: ReturnType<typeof positionStop.snapshot> } | null>(null)
  const setTf = (value: Timeframe) => { setTfState(value); try { localStorage.setItem('shroud.chart.tf', String(value)) } catch { /* storage unavailable */ } }
  const setChartStyle = (value: ChartStyle) => { setStyleState(value); try { localStorage.setItem('shroud.chart.style', value) } catch { /* storage unavailable */ } }
  const { candles } = useCandles(tf)
  const { pos, me, liq, natives, live, stop, stopTrigger, attachStop, orderStop, positionStop,
    protectPosition, pendingStop, here, mark, marketObservedAt, venue } = app
  const ticketReady = !app.onboarding.needed && !app.onboarding.openMarket
  let draft = null
  if (ticketReady && !pendingStop) {
    if (protectPosition && !live) draft = positionStop
    else if (!protectPosition && attachStop) draft = orderStop
  }
  const draftPrice = draft?.price
  const draftKind = draft?.kind
  const bars = useMemo(() => {
    const indexed = isDevnet ? candles : candles?.filter((candle) => !candle.ref) ?? null
    return chartBars(indexed, indexed?.length ? [] : app.history, tf, mark, marketObservedAt)
  }, [candles, app.history, tf, mark, marketObservedAt])
  const hasReference = isDevnet && bars.some((bar) => 'c' in bar && bar.ref)
  const entry = pos ? me?.entry : null
  const stopPrice = live ? stopTrigger?.price : undefined
  const stopKind = stopTrigger?.isTp ? 'TP' : 'SL'
  const revealed = stopTrigger?.revealed
  const armedKey = ticketReady && stopPrice && stop && app.stopMatchesPosition && !pendingStop && !revealed && (stop.status === 1 || stop.status === 2)
    ? `${venue.trader.toBase58()}:${stop.createdSlot}` : null
  const activeEdit = editingStop?.key === armedKey ? editingStop : null
  // While editing, the line follows the trigger being typed or picked; it falls back to the dropped price when invalid.
  const chartStopPrice = activeEdit ? (positionStop.valid ? positionStop.price : activeEdit.droppedPrice ?? stopPrice) : stopPrice
  const closeEditor = () => setEditingStop(null)
  // The stop fired, was canceled or replaced while its editor was open: drop the edit with the popover.
  const orphaned = editingStop && editingStop.key !== armedKey ? editingStop : null
  useEffect(() => {
    if (!orphaned) return
    positionStop.restoreTrigger(orphaned.snapshot)
    setEditingStop(null)
  }, [orphaned, positionStop])
  const changeEditorOpen = (open: boolean) => {
    if (open && armedKey) setEditingStop({ key: armedKey, snapshot: positionStop.snapshot() })
    else {
      if (activeEdit) positionStop.restoreTrigger(activeEdit.snapshot)
      closeEditor()
    }
  }
  const levels = useMemo(() => {
    const list: Level[] = []
    if (entry) list.push({ price: entry, label: 'Entry', kind: 'entry' })
    if (liq) list.push({ price: liq, label: 'Liquidation', kind: 'liq' })
    if (showPublicStops) {
      for (const native of natives) {
        if (native.active && native.trigger > 0 && !native.trader.equals(venue.trader)) {
          list.push({ price: native.trigger, label: '', kind: 'exposed' })
        }
      }
    }
    if (chartStopPrice) list.push({ price: chartStopPrice, label: `${revealed ? 'Revealed' : 'Private'} ${stopKind}`, kind: 'private', draggable: !!armedKey })
    if (extra) list.push(...extra)
    // The standard ticket's stop draft is not an order in hidden mode.
    if (!hidden && draftPrice && draftPrice > 0 && Number.isSafeInteger(draftPrice)) {
      list.push({ price: draftPrice, label: `Private ${draftKind === 'sl' ? 'SL' : 'TP'} preview`, kind: 'preview', draggable: true })
    }
    return list
  }, [entry, liq, natives, showPublicStops, venue.trader, chartStopPrice, stopKind, revealed, armedKey, draftPrice, draftKind, extra, hidden])

  const dropStop = (kind: Level['kind'], price: number) => {
    const value = (price / MICRO).toFixed(market().priceDecimals)
    if (kind === 'preview') draft?.setTrigger(value)
    if (kind === 'private' && armedKey) {
      const snapshot = activeEdit ? activeEdit.snapshot : positionStop.snapshot()
      positionStop.setTrigger(value, stopKind === 'TP' ? 'tp' : 'sl')
      setEditingStop({ key: armedKey, droppedPrice: price, snapshot })
    }
  }

  return (
    <section className={styles.root} aria-label={`${market().label} chart`}>
      <div className={styles.chartBar}>
        <SegmentedControl.Root className={styles.tools} size="1" radius="small" aria-label="Candle interval" value={String(tf)} onValueChange={(value) => setTf(Number(value) as Timeframe)}>
          {TIMEFRAMES.map(([value, label]) => <SegmentedControl.Item key={value} value={String(value)}>{label}</SegmentedControl.Item>)}
        </SegmentedControl.Root>
        <span className={styles.divider} aria-hidden="true" />
        <SegmentedControl.Root className={styles.tools} size="1" radius="small" aria-label="Chart type" value={chartStyle} onValueChange={(value) => setChartStyle(value as ChartStyle)}>
          <SegmentedControl.Item value="candles" aria-label="Candles"><ChartCandlestick aria-hidden="true" /><span className={styles.typeLabel}>Candles</span></SegmentedControl.Item>
          <SegmentedControl.Item value="line" aria-label="Line"><ChartLine aria-hidden="true" /><span className={styles.typeLabel}>Line</span></SegmentedControl.Item>
        </SegmentedControl.Root>
        <Tooltip content={showPublicStops ? 'Hide public stops' : 'Show other traders’ public stops'}>
          <IconButton size="1" type="button" color="gray" variant={showPublicStops ? 'soft' : 'ghost'} className={styles.stopToggle}
            aria-label="Show other traders’ public stops" aria-pressed={showPublicStops} onClick={() => setShowPublicStops((value) => !value)}>
            {showPublicStops ? <Eye size={15} /> : <EyeOff size={15} />}
          </IconButton>
        </Tooltip>
        <span className={styles.status}><ChartStatus app={app} feedDegraded={feedDegraded} /></span>
      </div>
      <Popover.Root open={activeEdit !== null} onOpenChange={changeEditorOpen}>
        <ChartBoundary><Suspense fallback={<div className="chart-frame" aria-busy="true" />}>
          <Chart bars={bars} tf={tf} style={chartStyle} levels={levels} mark={mark} loading={app.market === undefined && !app.rpcErr} onStopDrop={dropStop} />
        </Suspense></ChartBoundary>
        {activeEdit && here && <Popover.Content className="trade-popover" aria-label={`Edit private stop for ${market().label}`} align="end" collisionPadding={10} onOpenAutoFocus={(event) => event.preventDefault()}>
          <InlineStopEditor app={app} row={here} draft={positionStop} onDone={closeEditor} />
        </Popover.Content>}
      </Popover.Root>
      <div className={styles.legend} aria-label="Chart legend">
        <span>Mark</span>
        <span className={styles.volumeKey}><ChartNoAxesColumnIncreasing size={12} strokeWidth={3} aria-hidden="true" />Volume</span>
        {isDevnet && hasReference && <span className={styles.referenceKey} title="Phoenix mark candles from before the first devnet mark">Reference</span>}
        {!!entry && <span className={styles.entryKey}>Entry {fmtPrice(entry)}</span>}
        {!!liq && <span className={styles.liquidationKey}>Liquidation {fmtPrice(liq)}</span>}
        {levels.some((level) => level.kind === 'exposed') && <span className={styles.publicKey}>Public stops</span>}
        {!!stopPrice && <span className={styles.privateKey}>{revealed ? 'Revealed trigger' : 'Your private stop'}</span>}
        {levels.some((level) => level.kind === 'preview') && <span className={styles.privateKey}>Private stop preview</span>}
        {extra?.map((level) => <span key={level.label} className={level.kind === 'entry' ? styles.entryKey : level.kind === 'liq' ? styles.liquidationKey : styles.privateKey}
          title="Your hidden position, decrypted in this browser. Not visible on-chain.">{level.label} {fmtPrice(level.price)}</span>)}
        <Link className={styles.attribution} color="gray" href="https://www.tradingview.com/" target="_blank" rel="noreferrer">Lightweight Charts™ © TradingView, Inc.</Link>
      </div>
    </section>
  )
}
