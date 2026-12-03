import { useLayoutEffect, useRef } from 'react'
import { Box, Skeleton, Stack, Text } from '@mantine/core'
import {
  LineSeries,
  LineType,
  ColorType,
  CrosshairMode,
  createChart,
  LineStyle,
  type AutoscaleInfo,
  type IChartApi,
  type ISeriesApi,
} from 'lightweight-charts'
import { chartPoints } from './chartData'
import { MARKET_SYMBOL, MICRO } from './config'
import type { Band, Level, Point } from './types'
import styles from './components/ChartPane.module.css'

type ChartProps = { history: Point[]; levels: Level[]; band: Band; mark: number; observedAt: number | null; loading: boolean }

const LEVEL_COLORS = { entry: '--muted', liq: '--liquidation', private: '--private', exposed: '--short', preview: '--private' }
const FONT = 'IBM Plex Sans, sans-serif'

export function Chart(props: ChartProps) {
  const { history, levels, band, mark, observedAt, loading } = props
  const host = useRef<HTMLDivElement>(null)
  const overlay = useRef<HTMLDivElement>(null)
  const chart = useRef<IChartApi | null>(null)
  const series = useRef<ISeriesApi<'Line'> | null>(null)
  const latest = useRef(props)
  const reposition = useRef<() => void>(() => {})
  const fitted = useRef<{ first: number; count: number } | null>(null)

  useLayoutEffect(() => { latest.current = props })

  useLayoutEffect(() => {
    const container = host.current
    if (!container) return
    const computedStyle = getComputedStyle(container)
    const token = (name: string) => computedStyle.getPropertyValue(name).trim()
    const crosshairLine = { color: token('--muted'), style: LineStyle.Dotted, labelBackgroundColor: token('--raised') }
    const gridLine = { color: token('--rule'), style: LineStyle.Dotted }
    const instance = createChart(container, {
      width: container.clientWidth,
      height: container.clientHeight,
      layout: {
        background: { type: ColorType.Solid, color: token('--ground') },
        textColor: token('--muted'),
        fontFamily: FONT,
        fontSize: 11.5,
        attributionLogo: false,
      },
      grid: { vertLines: gridLine, horzLines: gridLine },
      rightPriceScale: { borderColor: token('--rule'), minimumWidth: 74, scaleMargins: { top: 0.14, bottom: 0.16 } },
      timeScale: { borderColor: token('--rule'), timeVisible: true, secondsVisible: true, rightOffsetPixels: 10, fixLeftEdge: true },
      crosshair: { mode: CrosshairMode.Normal, vertLine: crosshairLine, horzLine: crosshairLine },
      localization: { priceFormatter: (value: number) => '$' + value.toFixed(2) },
      handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
    })
    // The oracle mark moves in discrete updates, so draw it as a stepped line with no fill.
    const path = instance.addSeries(LineSeries, {
      color: token('--text'),
      lineWidth: 2,
      lineType: LineType.WithSteps,
      priceLineColor: token('--text'),
      priceLineStyle: LineStyle.Dotted,
      priceLineWidth: 1,
      crosshairMarkerBackgroundColor: token('--text'),
      crosshairMarkerBorderColor: token('--ground'),
      priceFormat: { type: 'price', precision: 2, minMove: 0.01 },
      autoscaleInfoProvider: (original: () => AutoscaleInfo | null) => {
        const base = original()
        if (!base?.priceRange) return null
        const { levels, band, mark } = latest.current
        const values = [base.priceRange.minValue, base.priceRange.maxValue, ...levels.map((level) => level.price / MICRO)]
        if (band?.top) values.push(band.top / MICRO)
        if (band?.bottom) values.push(band.bottom / MICRO)
        const center = mark > 0 ? mark / MICRO : base.priceRange.maxValue
        return { ...base, priceRange: { minValue: Math.min(...values, center * 0.988), maxValue: Math.max(...values, center * 1.012) } }
      },
    })
    chart.current = instance
    series.current = path
    fitted.current = null

    let frame: number | null = null
    const positionBand = () => {
      frame = null
      const element = overlay.current
      if (!element) return
      const band = latest.current.band
      const height = Math.max(0, container.clientHeight - instance.timeScale().height())
      const top = band?.top ? path.priceToCoordinate(band.top / MICRO) : 0
      const bottom = band?.bottom ? path.priceToCoordinate(band.bottom / MICRO) : height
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

    // Series primitives receive chart updates from both scales, including vertical price-scale dragging.
    const viewport = { updateAllViews: schedule }
    path.attachPrimitive(viewport)
    const observer = new ResizeObserver(() => {
      instance.resize(container.clientWidth, container.clientHeight)
      schedule()
    })
    observer.observe(container)
    instance.timeScale().subscribeSizeChange(schedule)
    void document.fonts?.ready.then(() => {
      if (chart.current === instance) {
        instance.applyOptions({ layout: { fontFamily: FONT } })
        schedule()
      }
    })
    return () => {
      if (frame !== null) cancelAnimationFrame(frame)
      observer.disconnect()
      instance.timeScale().unsubscribeSizeChange(schedule)
      path.detachPrimitive(viewport)
      reposition.current = () => {}
      instance.remove()
      chart.current = null
      series.current = null
    }
  }, [])

  useLayoutEffect(() => {
    const path = series.current
    if (!path) return
    const points = chartPoints(history, mark, observedAt)
    path.setData(points)
    const singlePoint = points.length === 1
    if (path.options().pointMarkersVisible !== singlePoint) path.applyOptions({ pointMarkersVisible: singlePoint })
    const first = points[0]?.time
    const prior = fitted.current
    if (first && (!prior || first < prior.first || (prior.count === 1 && !singlePoint))) chart.current?.timeScale().fitContent()
    fitted.current = first ? { first, count: points.length } : null
    reposition.current()
  }, [history, mark, observedAt])

  useLayoutEffect(() => {
    const path = series.current
    if (!path || !host.current) return
    const style = getComputedStyle(host.current)
    const lines = levels.filter((level) => level.price > 0).map((level) => {
      const isPrivate = level.kind === 'private' || level.kind === 'preview'
      return path.createPriceLine({
        price: level.price / MICRO,
        color: style.getPropertyValue(LEVEL_COLORS[level.kind]).trim(),
        lineWidth: level.kind === 'private' ? 2 : 1,
        lineStyle: isPrivate ? LineStyle.Dashed : level.kind === 'liq' ? LineStyle.Dotted : LineStyle.Solid,
        axisLabelVisible: true,
        axisLabelTextColor: style.getPropertyValue('--ground').trim(),
        title: level.label,
      })
    })
    return () => { if (series.current === path) lines.forEach((line) => path.removePriceLine(line)) }
  }, [levels])

  useLayoutEffect(() => {
    const path = series.current
    if (!path) return
    path.applyOptions({ autoscaleInfoProvider: path.options().autoscaleInfoProvider })
    reposition.current()
  }, [band, levels])

  return (
    <Box className={styles.frame}>
      <Box className={styles.canvas} ref={host} role="img" aria-label={`${MARKET_SYMBOL} mark history and price levels`} />
      {band && (
        <Box className={styles.band} ref={overlay}>
          <Text component="span" className={styles.bandLabel}>{band.label}</Text>
        </Box>
      )}
      {!history.length && !mark && (
        <Stack className={styles.empty} align="center" justify="center" gap="xs" role="status">
          {loading && <Skeleton width={84} height={4} animate={false} aria-hidden="true" />}
          <Text className={styles.emptyTitle}>Waiting for the first mark</Text>
          <Text className={styles.emptyCopy}>Mark history appears once the devnet market responds.</Text>
        </Stack>
      )}
    </Box>
  )
}
