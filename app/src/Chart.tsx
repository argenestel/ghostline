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
import { isMainnet, MICRO } from './config'
import { market } from './markets'
import type { ChartBar } from './chartData'
import type { Timeframe } from './marketApi'
import type { Level } from './types'

export type ChartStyle = 'candles' | 'line'
type ChartProps = {
  bars: ChartBar[]; tf: Timeframe; style: ChartStyle
  levels: Level[]; mark: number; loading: boolean; unavailable: boolean
}

const LEVEL_COLORS = { entry: '--muted', liq: '--liquidation', private: '--private', exposed: '--short', preview: '--private' }

export function Chart(props: ChartProps) {
  const { bars, tf, style, levels, loading, unavailable } = props
  const host = useRef<HTMLDivElement>(null)
  const chart = useRef<IChartApi | null>(null)
  const candleSeries = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const lineSeries = useRef<ISeriesApi<'Line'> | null>(null)
  const pulse = useRef<ISeriesApi<'Line'> | null>(null)
  const volume = useRef<ISeriesApi<'Histogram'> | null>(null)
  const colors = useRef<Record<string, string>>({})
  const latest = useRef(props)
  // Framing key: re-frame on a new timeframe, and once history arrives after the first live marks.
  const renderedTimeframe = useRef<string | null>(null)

  useLayoutEffect(() => { latest.current = props })

  useLayoutEffect(() => {
    const container = host.current
    if (!container) return
    const computedStyle = getComputedStyle(container)
    const token = (name: string) => computedStyle.getPropertyValue(name).trim()
    colors.current = {
      up: token('--long'), down: token('--short'), upVol: token('--jade-a5'), downVol: token('--tomato-a5'),
      ref: token('--chart-reference'), refVol: token('--gray-a3'), text: token('--text'), ground: token('--ground'),
    }
    const crosshairLine = { color: token('--muted'), style: LineStyle.Dotted, labelBackgroundColor: token('--raised') }
    const fontFamily = computedStyle.fontFamily
    const lastPriceAnimation = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ? LastPriceAnimationMode.Disabled : LastPriceAnimationMode.OnDataUpdate
    const instance = createChart(container, {
      width: container.clientWidth,
      height: container.clientHeight,
      layout: { background: { type: ColorType.Solid, color: token('--ground') }, textColor: token('--muted'), fontFamily, fontSize: 12, attributionLogo: false },
      grid: { vertLines: { color: token('--chart-grid-vertical') }, horzLines: { color: token('--chart-grid') } },
      rightPriceScale: { borderColor: token('--rule'), minimumWidth: 78, scaleMargins: { top: 0.1, bottom: 0.24 } },
      timeScale: {
        borderColor: token('--rule'), timeVisible: true, secondsVisible: false, rightOffset: 6, barSpacing: 8, allowBoldLabels: false,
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
        priceFormatter: (value: number) => '$' + value.toLocaleString('en-US', { minimumFractionDigits: market().priceDecimals, maximumFractionDigits: market().priceDecimals }),
        timeFormatter: (time: number) => new Date(time * 1000).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }),
      },
      handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
    })
    const { priceDecimals, specs } = market()
    const priceFormat = { type: 'price' as const, precision: priceDecimals, minMove: specs?.tickSize ?? 10 ** -priceDecimals }
    const autoscaleInfoProvider = (original: () => AutoscaleInfo | null) => {
      const base = original()
      if (!base?.priceRange) return null
      if (isMainnet) {
        const { minValue, maxValue } = base.priceRange
        const center = (minValue + maxValue) / 2
        const minimumSpan = center * 0.0005
        if (maxValue - minValue >= minimumSpan) return base
        const padding = Math.max(minimumSpan / 2, priceFormat.minMove)
        return { ...base, priceRange: { minValue: center - padding, maxValue: center + padding } }
      }
      const { levels, mark } = latest.current
      // Keep nearby levels in view without letting a far-away liquidation price flatten the candles.
      const center = mark > 0 ? mark / MICRO : base.priceRange.maxValue
      const near = levels.map((level) => level.price / MICRO).filter((price) => Math.abs(price - center) / center < 0.06)
      const values = [base.priceRange.minValue, base.priceRange.maxValue, ...near]
      return { ...base, priceRange: { minValue: Math.min(...values, center * 0.995), maxValue: Math.max(...values, center * 1.005) } }
    }
    const candle = instance.addSeries(CandlestickSeries, {
      upColor: colors.current.up, downColor: colors.current.down, wickUpColor: colors.current.up, wickDownColor: colors.current.down,
      borderVisible: false, priceFormat, autoscaleInfoProvider, priceLineStyle: LineStyle.Dotted,
    })
    const line = instance.addSeries(LineSeries, {
      color: token('--text'), lineWidth: 2, priceFormat, autoscaleInfoProvider, visible: false, priceLineStyle: LineStyle.Dotted,
      lastPriceAnimation,
    })
    // An invisible close-price line marks the latest price on candles too; it pulses only when the price updates.
    const dot = instance.addSeries(LineSeries, {
      color: token('--text'), lineVisible: false, lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false,
      lastPriceAnimation, priceFormat, autoscaleInfoProvider: () => null,
    })
    const vol = instance.addSeries(HistogramSeries, { priceScaleId: 'volume', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false })
    instance.priceScale('volume').applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } })
    chart.current = instance
    candleSeries.current = candle
    lineSeries.current = line
    pulse.current = dot
    volume.current = vol
    renderedTimeframe.current = null

    const observer = new ResizeObserver(() => {
      instance.resize(container.clientWidth, container.clientHeight)
    })
    observer.observe(container)
    void document.fonts?.ready.then(() => {
      if (chart.current === instance) {
        instance.applyOptions({ layout: { fontFamily } })
      }
    })
    return () => {
      observer.disconnect()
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
      if (!('c' in bar)) return { time }
      const up = isMainnet ? bar.c >= bar.o : bar.vb >= bar.vs
      return { time, value: bar.v, color: bar.ref ? c.refVol : up ? c.upVol : c.downVol }
    }))
    const frame = bars.length ? `${tf}:${bars.length > 5 ? 'history' : 'live'}` : null
    if (frame && renderedTimeframe.current !== frame) {
      chart.current?.timeScale().applyOptions({ secondsVisible: false })
      chart.current?.timeScale().setVisibleLogicalRange({ from: Math.max(0, bars.length - 120), to: bars.length + 6 })
    }
    renderedTimeframe.current = frame
  }, [bars, tf])

  useLayoutEffect(() => {
    candleSeries.current?.applyOptions({ visible: style === 'candles' })
    lineSeries.current?.applyOptions({ visible: style === 'line' })
    pulse.current?.applyOptions({ visible: style === 'candles' })
  }, [style])

  useLayoutEffect(() => {
    const instance = chart.current
    const main = style === 'line' ? lineSeries.current : candleSeries.current
    if (!instance || !main || !host.current) return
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
    return () => {
      if (chart.current === instance) lines.forEach((line) => main.removePriceLine(line))
    }
  }, [levels, style])

  useLayoutEffect(() => {
    const main = style === 'line' ? lineSeries.current : candleSeries.current
    if (!main) return
    main.applyOptions({ autoscaleInfoProvider: main.options().autoscaleInfoProvider })
  }, [levels, style])

  return (
    <Box className="chart-frame">
      <Box className="chart-canvas" ref={host} role="img" aria-label={`${market().label} price candles, volume${isMainnet ? '' : ' and price levels'}`} />
      {!bars.length && (
        <Flex className="chart-empty muted" direction="column" align="center" justify="center" gap="3" role="status">
          {loading && <Skeleton width="84px" height="5px" aria-hidden="true" />}
          <Text>{unavailable ? 'Chart data unavailable' : 'Waiting for market data'}</Text>
        </Flex>
      )}
    </Box>
  )
}
