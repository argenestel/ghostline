import { useLayoutEffect, useRef } from 'react'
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
import type { ChartBar } from './chartData'
import type { Timeframe } from './marketApi'
import type { Band, Level } from './types'

export type ChartStyle = 'candles' | 'line'
type ChartProps = {
  bars: ChartBar[]; tf: Timeframe; style: ChartStyle
  levels: Level[]; band: Band; mark: number; loading: boolean
}

const LEVEL_COLORS = { entry: '--muted', liq: '--liquidation', private: '--private', exposed: '--short', preview: '--private' }
const FONT = 'Instrument Sans Variable, system-ui, sans-serif'

export function Chart(props: ChartProps) {
  const { bars, tf, style, levels, band, loading } = props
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
  const renderedTimeframe = useRef<Timeframe | null>(null)

  useLayoutEffect(() => { latest.current = props })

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
    renderedTimeframe.current = null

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

  useLayoutEffect(() => {
    const candle = candleSeries.current, line = lineSeries.current, dot = pulse.current, vol = volume.current
    if (!candle || !line || !dot || !vol) return
    const c = colors.current
    candle.setData(bars.map((bar) => {
      const time = bar.t as UTCTimestamp
      return 'c' in bar ? {
        time, open: bar.o / MICRO, high: bar.h / MICRO, low: bar.l / MICRO, close: bar.c / MICRO,
        ...(bar.ref ? { color: c.ref, wickColor: c.ref } : {}),
      } : { time }
    }))
    const closes = bars.map((bar) => 'c' in bar ? { time: bar.t as UTCTimestamp, value: bar.c / MICRO } : { time: bar.t as UTCTimestamp })
    line.setData(closes.map((point, i) => {
      const bar = bars[i]
      const next = closes[i + 1]
      // Lightweight Charts connects line values across whitespace. Hide the segment leaving a gap edge.
      if ('value' in point && next && !('value' in next)) return { ...point, color: 'transparent' }
      return 'c' in bar && bar.ref ? { ...point, color: c.ref } : point
    }))
    dot.setData(closes)
    vol.setData(bars.map((bar) => {
      const time = bar.t as UTCTimestamp
      return 'c' in bar ? { time, value: bar.v, color: bar.ref ? c.refVol : bar.vb >= bar.vs ? c.upVol : c.downVol } : { time }
    }))
    if (bars.length && renderedTimeframe.current !== tf) {
      chart.current?.timeScale().applyOptions({ secondsVisible: false })
      chart.current?.timeScale().setVisibleLogicalRange({ from: Math.max(0, bars.length - 120), to: bars.length + 6 })
    }
    renderedTimeframe.current = bars.length ? tf : null
    reposition.current()
  }, [bars, tf])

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
        axisLabelVisible: level.axisLabelVisible ?? true,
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
