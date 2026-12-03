import { useMemo } from 'react'
import { ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { Chart } from '../Chart'
import { MARKET_SYMBOL } from '../config'
import type { Ghostline } from '../hooks/useGhostline'
import type { Band, Level } from '../types'

function PriceSimulator({ app }: { app: Ghostline }) {
  const disabled = !!app.busy || !app.market

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="ml-auto shrink-0 text-[12.5px]">Price simulator <ChevronDown aria-hidden="true" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel>Devnet demo controls</DropdownMenuLabel>
        <DropdownMenuItem disabled={disabled} onSelect={() => void app.movePrice(-1)}>−1%</DropdownMenuItem>
        <DropdownMenuItem disabled={disabled} onSelect={() => void app.movePrice(1)}>+1%</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={disabled || !app.live || !app.receipt || app.stopReached || app.stop?.status === 3} onSelect={() => void app.walkToStop()}>
          Hit my stop
        </DropdownMenuItem>
        <DropdownMenuLabel className="font-normal text-muted-foreground">Each action sends a transaction. “Hit my stop” walks up to 1.9% per transaction.</DropdownMenuLabel>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function ChartPane({ app }: { app: Ghostline }) {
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
      list.push({ price: receiptPrice, label: `Your Ghost ${receiptKind}`, kind: 'ghost' })
    }
    if (!watcher && !live && attach && trigOk && afterLots) {
      list.push({ price: trig, label: `Ghost ${kind === 'sl' ? 'SL' : 'TP'} preview`, kind: 'preview' })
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

  const view = watcher ? 'watcher' : 'yours'
  const showGhost = levels.some((level) => level.kind === 'ghost' || level.kind === 'preview')
  const showPublic = levels.some((level) => level.kind === 'exposed')
  const hasMark = !!mark || app.history.length > 0

  return (
    <section className="chart-pane" aria-label={`${MARKET_SYMBOL} chart`}>
      <Tabs value={view} onValueChange={(value) => app.setWatcher(value === 'watcher')} className="min-h-0 flex-1 gap-0">
        <div className="chart-toolbar">
          <TabsList aria-label="Chart privacy view">
            <TabsTrigger value="yours" className="text-[12.5px] aria-selected:text-ghost">Your view</TabsTrigger>
            <Tooltip>
              <TooltipTrigger asChild>
                <TabsTrigger value="watcher" className="text-[12.5px]" data-state={watcher ? 'active' : 'inactive'}>Watcher’s view</TabsTrigger>
              </TooltipTrigger>
              <TooltipContent>See public prices and what a watcher can infer from completed checks.</TooltipContent>
            </Tooltip>
          </TabsList>
          <PriceSimulator app={app} />
        </div>
        <TabsContent value={view} className="flex min-h-0 flex-1 flex-col">
          <Chart history={app.history} levels={levels} band={band} mark={mark} observedAt={app.marketObservedAt} />
          {hasMark && (
            <div className="chart-legend">
              <span><i aria-hidden="true" />Mark</span>
              {entry && <span><i className="legend-entry" aria-hidden="true" />Entry</span>}
              {liq && <span className="liq"><i className="legend-liq" aria-hidden="true" />Liquidation</span>}
              {showPublic && <span className="short"><i className="legend-public" aria-hidden="true" />Public stops</span>}
              {showGhost && <span className="ghost"><i className="legend-ghost" aria-hidden="true" />{live ? 'Your Ghost Stop' : 'Ghost Stop preview'}</span>}
              {band && <span className="ghost"><i className="legend-ghost" aria-hidden="true" />Inferred range</span>}
            </div>
          )}
          <div className="chart-caption">
            {watcher && !band && <p>{live ? 'A completed private check will show what a watcher can infer.' : 'Public stops expose their trigger. Ghost Stops keep it encrypted.'}</p>}
            <a className="ml-auto underline hover:text-foreground" href="https://www.tradingview.com/" target="_blank" rel="noreferrer" title="TradingView Lightweight Charts™. Copyright © TradingView, Inc.">Charts by TradingView</a>
          </div>
        </TabsContent>
      </Tabs>
    </section>
  )
}
