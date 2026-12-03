import { useLayoutEffect, useMemo, useRef } from 'react'
import { Box, Flex, Skeleton, Text } from '@radix-ui/themes'
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LastPriceAnimationMode,
  LineSeries,
  LineStyle,
  TickMarkType,
  createChart,
  type AutoscaleInfo,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type UTCTimestamp,
} from 'lightweight-charts'
import { MARKET_SYMBOL, MICRO } from './config'
import type { Candle, Timeframe } from './marketApi'
import type { Band, Level, Point } from './types'

export type ChartStyle = 'candles' | 'line'
type ChartProps = {
  candles: Candle[] | null; tf: Timeframe; style: ChartStyle
  history: Point[]; levels: Level[]; band: Band; mark: number; observedAt: number | null; loading: boolean
}

const LEVEL_COLORS = { entry: '--muted', liq: '--liquidation', private: '--private', exposed: '--short', preview: '--private' }
const FONT = 'Instrument Sans Variable, system-ui, sans-serif'

/** Buckets the locally kept mark history into candles; used when the indexer API is unreachable. */
function candlesFromHistory(history: Point[], tf: Timeframe): Candle[] {
  const ms = tf * 1000
  const out: Candle[] = []
  for (const point of [...history].sort((a, b) => a.t - b.t)) {
    if (!(point.price > 0)) continue
    const t = Math.floor(point.t / ms) * tf
    const last = out[out.length - 1]
    if (last?.t === t) { last.h = Math.max(last.h, point.price); last.l = Math.min(last.l, point.price); last.c = point.price }
    else out.push({ t, o: last?.c ?? point.price, h: Math.max(last?.c ?? point.price, point.price), l: Math.min(last?.c ?? point.price, point.price), c: point.price, v: 0, vb: 0, vs: 0, n: 0 })
  }
  return out.slice(-400)
}

/** Folds the live on-chain mark into the last candle (or opens the next one) so the chart moves between API polls. */
function withLiveMark(candles: Candle[], tf: Timeframe, mark: number, observedAt: number | null): Candle[] {
  if (!candles.length || !(mark > 0) || !observedAt) return candles
  const t = Math.floor(observedAt / 1000 / tf) * tf
  const last = candles[candles.length - 1]
  if (t < last.t) return candles
  if (t === last.t) return [...candles.slice(0, -1), { ...last, h: Math.max(last.h, mark), l: Math.min(last.l, mark), c: mark }]
  return [...candles, { t, o: last.c, h: Math.max(last.c, mark), l: Math.min(last.c, mark), c: mark, v: 0, vb: 0, vs: 0, n: 0 }]
}

export function Chart(props: ChartProps) {
  const { candles, tf, style, history, levels, band, mark, observedAt, loading } = props
  const host = useRef<HTMLDivElement>(null)
  const overlay = useRef<HTMLDivElement>(null)
  const chart = useRef<IChartApi | null>(null)
  const candleSeries = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const lineSeries = useRef<ISeriesApi<'Line'> | null>(null)
  const pulse = useRef<ISeriesApi<'Line'> | null>(null)
  const volume = useRef<ISeriesApi<'Histogram'> | null>(null)
  const colors = useRef<Record<string, string>>({})
  const latest = useRef(props)
  const reposition = useRef<() => void>(() => {})
  const shape = useRef<{ tf: number; first: number; length: number; source: Candle[] | null } | null>(null)

  useLayoutEffect(() => { latest.current = props })

  const bars = useMemo(() => {
    const base = candles?.length ? candles : candlesFromHistory(history, tf)
    return withLiveMark(base, tf, mark, observedAt)
  }, [candles, history, tf, mark, observedAt])

  useLayoutEffect(() => {
    const container = host.current
    if (!container) return
    const computedStyle = getComputedStyle(container)
    const token = (name: string) => computedStyle.getPropertyValue(name).trim()
    colors.current = {
      up: token('--jade-9'), down: token('--tomato-9'), upVol: token('--jade-a5'), downVol: token('--tomato-a5'),
      ref: token('--gray-8'), refVol: token('--gray-a3'), text: token('--text'), ground: token('--ground'),
    }
    const crosshairLine = { color: token('--muted'), style: LineStyle.Dotted, labelBackgroundColor: token('--raised') }
    const gridLine = { color: token('--rule'), style: LineStyle.Dotted }
    const instance = createChart(container, {
      width: container.clientWidth,
      height: container.clientHeight,
      layout: { background: { type: ColorType.Solid, color: token('--ground') }, textColor: token('--muted'), fontFamily: FONT, fontSize: 13, attributionLogo: false },
      grid: { vertLines: gridLine, horzLines: gridLine },
      rightPriceScale: { borderColor: token('--rule'), minimumWidth: 78, scaleMargins: { top: 0.1, bottom: 0.24 } },
      timeScale: {
        borderColor: token('--rule'), timeVisible: true, secondsVisible: false, rightOffset: 6, barSpacing: 8,
        tickMarkFormatter: (time: number, type: TickMarkType) => {
          const date = new Date(time * 1000)
          return type <= TickMarkType.DayOfMonth
            ? date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
            : date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false })
        },
      },
      crosshair: { mode: CrosshairMode.Normal, vertLine: crosshairLine, horzLine: crosshairLine },
      // lightweight-charts formats UTC; show the viewer's local time like the trade feed does.
      localization: {
        priceFormatter: (value: number) => '$' + value.toFixed(2),
        timeFormatter: (time: number) => new Date(time * 1000).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }),
      },
      handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
    })
    const autoscaleInfoProvider = (original: () => AutoscaleInfo | null) => {
      const base = original()
      if (!base?.priceRange) return null
      const { levels, band, mark } = latest.current
      // Keep nearby levels in view without letting a far-away liquidation price flatten the candles.
      const center = mark > 0 ? mark / MICRO : base.priceRange.maxValue
      const near = levels.map((level) => level.price / MICRO).filter((price) => Math.abs(price - center) / center < 0.06)
      const values = [base.priceRange.minValue, base.priceRange.maxValue, ...near]
      if (band?.top) values.push(band.top / MICRO)
      if (band?.bottom) values.push(band.bottom / MICRO)
      return { ...base, priceRange: { minValue: Math.min(...values, center * 0.995), maxValue: Math.max(...values, center * 1.005) } }
    }
    const priceFormat = { type: 'price' as const, precision: 2, minMove: 0.01 }
    const candle = instance.addSeries(CandlestickSeries, {
      upColor: colors.current.up, downColor: colors.current.down, wickUpColor: colors.current.up, wickDownColor: colors.current.down,
      borderVisible: false, priceFormat, autoscaleInfoProvider, priceLineStyle: LineStyle.Dotted,
    })
    const line = instance.addSeries(LineSeries, {
      color: token('--text'), lineWidth: 2, priceFormat, autoscaleInfoProvider, visible: false, priceLineStyle: LineStyle.Dotted,
      lastPriceAnimation: LastPriceAnimationMode.Continuous,
    })
    // An invisible close-price line gives candles the same pulsing "live" dot on the latest price.
    const dot = instance.addSeries(LineSeries, {
      color: token('--text'), lineVisible: false, lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false,
      lastPriceAnimation: LastPriceAnimationMode.Continuous, priceFormat, autoscaleInfoProvider: () => null,
    })
    const vol = instance.addSeries(HistogramSeries, { priceScaleId: 'volume', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false })
    instance.priceScale('volume').applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } })
    chart.current = instance
    candleSeries.current = candle
    lineSeries.current = line
    pulse.current = dot
    volume.current = vol
    shape.current = null

    let frame: number | null = null
    const positionBand = () => {
      frame = null
      const element = overlay.current
      if (!element) return
      const band = latest.current.band
      const main = latest.current.style === 'line' ? line : candle
      const height = Math.max(0, container.clientHeight - instance.timeScale().height())
      const top = band?.top ? main.priceToCoordinate(band.top / MICRO) : 0
      const bottom = band?.bottom ? main.priceToCoordinate(band.bottom / MICRO) : height
      if (!band || top === null || bottom === null || Math.min(height, bottom) <= Math.max(0, top)) {
        element.style.display = 'none'
        return
      }
      const start = Math.max(0, top)
      element.style.display = 'flex'
      element.style.top = `${start}px`
      element.style.height = `${Math.min(height, bottom) - start}px`
      element.style.right = `${instance.priceScale('right').width()}px`
    }
    const schedule = () => { frame ??= requestAnimationFrame(positionBand) }
    reposition.current = schedule
    const viewport = { updateAllViews: schedule }
    candle.attachPrimitive(viewport)
    const observer = new ResizeObserver(() => {
      instance.resize(container.clientWidth, container.clientHeight)
      schedule()
    })
    observer.observe(container)
    void document.fonts?.ready.then(() => {
      if (chart.current === instance) {
        instance.applyOptions({ layout: { fontFamily: FONT } })
        schedule()
      }
    })
    return () => {
      if (frame !== null) cancelAnimationFrame(frame)
      observer.disconnect()
      candle.detachPrimitive(viewport)
      reposition.current = () => {}
      instance.remove()
      chart.current = null
      candleSeries.current = lineSeries.current = pulse.current = volume.current = null
    }
  }, [])

  // Data: full reload when the series' shape changes, otherwise update only the live bar.
  useLayoutEffect(() => {
    const candle = candleSeries.current, line = lineSeries.current, dot = pulse.current, vol = volume.current
    if (!candle || !line || !dot || !vol || !bars.length) return
    const c = colors.current
    const toCandle = (bar: Candle) => ({
      time: bar.t as UTCTimestamp, open: bar.o / MICRO, high: bar.h / MICRO, low: bar.l / MICRO, close: bar.c / MICRO,
      ...(bar.ref ? { color: c.ref, wickColor: c.ref } : {}),
    })
    const toLine = (bar: Candle) => ({ time: bar.t as UTCTimestamp, value: bar.c / MICRO })
    const toVol = (bar: Candle) => ({ time: bar.t as UTCTimestamp, value: bar.v, color: bar.ref ? c.refVol : bar.vb >= bar.vs ? c.upVol : c.downVol })
    const prior = shape.current
    const last = bars[bars.length - 1]
    const sameShape = prior && prior.source === candles && prior.tf === tf && prior.first === bars[0].t && (prior.length === bars.length || prior.length + 1 === bars.length)
    if (sameShape) {
      candle.update(toCandle(last)); line.update(toLine(last)); dot.update(toLine(last)); vol.update(toVol(last))
    } else {
      candle.setData(bars.map(toCandle)); line.setData(bars.map(toLine)); dot.setData(bars.map(toLine)); vol.setData(bars.map(toVol))
      if (!prior || prior.tf !== tf) {
        chart.current?.timeScale().applyOptions({ secondsVisible: false })
        chart.current?.timeScale().setVisibleLogicalRange({ from: Math.max(0, bars.length - 120), to: bars.length + 6 })
      }
    }
    shape.current = { tf, first: bars[0].t, length: bars.length, source: candles }
    reposition.current()
  }, [bars, tf, candles])

  useLayoutEffect(() => {
    candleSeries.current?.applyOptions({ visible: style === 'candles' })
    lineSeries.current?.applyOptions({ visible: style === 'line' })
    pulse.current?.applyOptions({ visible: style === 'candles' })
    reposition.current()
  }, [style])

  useLayoutEffect(() => {
    const main = style === 'line' ? lineSeries.current : candleSeries.current
    if (!main || !host.current) return
    const css = getComputedStyle(host.current)
    const lines: IPriceLine[] = levels.filter((level) => level.price > 0).map((level) => {
      const isPrivate = level.kind === 'private' || level.kind === 'preview'
      return main.createPriceLine({
        price: level.price / MICRO,
        color: css.getPropertyValue(LEVEL_COLORS[level.kind]).trim(),
        lineWidth: level.kind === 'private' ? 2 : 1,
        lineStyle: isPrivate ? LineStyle.Dashed : level.kind === 'liq' ? LineStyle.Dotted : LineStyle.Solid,
        axisLabelVisible: true,
        axisLabelTextColor: css.getPropertyValue('--ground').trim(),
        title: level.label,
      })
    })
    return () => { lines.forEach((line) => { try { main.removePriceLine(line) } catch { /* chart already disposed */ } }) }
  }, [levels, style])

  useLayoutEffect(() => {
    const main = style === 'line' ? lineSeries.current : candleSeries.current
    if (!main) return
    main.applyOptions({ autoscaleInfoProvider: main.options().autoscaleInfoProvider })
    reposition.current()
  }, [band, levels, style])

  return (
    <Box className="chart-frame">
      <Box className="chart-canvas" ref={host} role="img" aria-label={`${MARKET_SYMBOL} price candles, devnet volume and price levels`} />
      {band && (
        <Box className="chart-band" ref={overlay}>
          <Text className="chart-band-label">{band.label}</Text>
        </Box>
      )}
      {!bars.length && (
        <Flex className="chart-empty muted" direction="column" align="center" justify="center" gap="3" role="status">
          {loading && <Skeleton width="84px" height="5px" aria-hidden="true" />}
          <Text>Waiting for market data</Text>
        </Flex>
      )}
    </Box>
  )
}
