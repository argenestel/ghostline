import type { FormEvent } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { MICRO, usd } from '../config'
import { dollars, money } from '../format'
import { STATUS } from '../ghost'
import type { Ghostline } from '../hooks/useGhostline'

function labelLeverageThumb(slider: HTMLSpanElement | null) {
  slider?.querySelector('[role="slider"]')?.setAttribute('aria-labelledby', 'leverage-label')
}

export function Ticket({ app }: { app: Ghostline }) {
  const {
    side, setSide, size, setSize, attach, setAttach, kind, setKind, trigger, setTrigger, slip, setSlip,
    fill, notional, equity, marginUsed, liqAfter, leverage, setLeverage, referencePrice, below, trig, trigOk,
    live, receipt, stop, stopImpact, pos, submitReason, protectReason, submitLabel, busy,
  } = app
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    void app.submitOrder()
  }
  const sliderValue = Math.min(10, Math.max(0.1, Math.round(leverage * 10) / 10))
  const leverageLabel = leverage.toFixed(2).replace(/\.?0+$/, '')
  const orderValue = fill ? dollars(notional) : '—'
  const showStopImpact = !!fill && trigOk
  const stopImpactColor = showStopImpact ? (stopImpact >= 0 ? 'text-long' : 'text-short') : 'text-muted-foreground'

  return (
    <aside className="ticket" aria-label="Order ticket">
      <form className="flex flex-col gap-3.5" onSubmit={submit}>
        <header className="flex items-baseline justify-between gap-3">
          <h2>Market order</h2>
          <span className="text-[12.5px] text-muted-foreground">Mock USDC</span>
        </header>
        <ToggleGroup
          aria-label="Order side"
          className="w-full"
          onValueChange={(value) => { if (value) setSide(value === 'long' ? 0 : 1) }}
          spacing={1}
          type="single"
          value={side === 0 ? 'long' : 'short'}
          variant="outline"
        >
          <ToggleGroupItem
            className="h-10 flex-1 text-[15px] data-[state=on]:border-long/60 data-[state=on]:bg-long/10 data-[state=on]:text-long"
            value="long"
          >
            Long
          </ToggleGroupItem>
          <ToggleGroupItem
            className="h-10 flex-1 text-[15px] data-[state=on]:border-short/60 data-[state=on]:bg-short/10 data-[state=on]:text-short"
            value="short"
          >
            Short
          </ToggleGroupItem>
        </ToggleGroup>

        <div className="grid gap-1.5">
          <Label className="text-[12.5px] text-muted-foreground" htmlFor="order-size">Size</Label>
          <div className="relative">
            <Input
              aria-describedby="size-usd"
              autoComplete="off"
              className="h-11 bg-input pr-12 text-right text-base enabled:hover:border-muted-foreground min-[820px]:text-[15px]"
              id="order-size"
              inputMode="decimal"
              onChange={(event) => setSize(event.target.value)}
              value={size}
            />
            <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-[12.5px] text-muted-foreground">SOL</span>
          </div>
          <div className="text-right text-[12.5px] text-muted-foreground" id="size-usd">{orderValue}</div>
        </div>

        <fieldset className="grid gap-2">
          <legend className="w-full pb-2">
            <span className="flex items-baseline justify-between gap-3">
              <span className="text-[12.5px] text-muted-foreground" id="leverage-label">Leverage</span>
              <output className="text-[15px] font-medium">{fill ? `${leverageLabel}x` : '—'}</output>
            </span>
          </legend>
          <Slider
            disabled={!app.market || equity <= 0}
            max={10}
            min={0.1}
            onValueChange={([value]) => setLeverage(value)}
            ref={labelLeverageThumb}
            step={0.1}
            value={[sliderValue]}
          />
          <div aria-hidden="true" className="flex justify-between text-[11.5px] text-muted-foreground">
            <span>0.1x</span><span>5x</span><span>10x</span>
          </div>
        </fieldset>

        <dl className="grid gap-1.5 text-[12.5px] [&>div]:flex [&>div]:items-baseline [&>div]:justify-between [&>div]:gap-3 [&_dd]:text-right [&_dd]:text-[13.5px] [&_dt]:text-muted-foreground">
          <div><dt>Entry (est.)</dt><dd>{fill ? usd(fill) : '—'}</dd></div>
          <div><dt>Notional</dt><dd>{orderValue}</dd></div>
          <div><dt>Margin used</dt><dd>{fill ? dollars(marginUsed) : '—'}</dd></div>
          <div>
            <dt>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="cursor-help underline decoration-dotted underline-offset-3 hover:text-foreground focus-visible:text-foreground active:text-foreground" tabIndex={0}>
                    Liquidation price
                  </span>
                </TooltipTrigger>
                <TooltipContent>Estimated mark price where the position falls below maintenance margin.</TooltipContent>
              </Tooltip>
            </dt>
            <dd className={liqAfter ? 'text-liq' : 'text-muted-foreground'}>
              {liqAfter ? usd(liqAfter) : app.market ? 'None at this size' : '—'}
            </dd>
          </div>
          <div><dt>Fees</dt><dd className="text-muted-foreground">None (mock venue)</dd></div>
        </dl>

        <section
          aria-labelledby="ticket-stop-title"
          className={'grid gap-2.5 rounded-md border border-dashed p-3 ' + (attach || live ? 'border-ghost/50' : 'border-border') + (stop?.status === 3 ? ' fired' : '')}
        >
          {live && stop ? (
            <>
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-ghost" id="ticket-stop-title">Ghost Stop</h3>
                <Badge className="border-ghost/40 text-ghost" variant="outline">{STATUS[stop.status]}</Badge>
              </div>
              {receipt && !app.watcher ? (
                <div className="flex items-baseline justify-between gap-3 text-[12.5px] text-muted-foreground">
                  <span>{receipt.isTp ? 'Take-profit' : 'Stop-loss'}</span>
                  <strong className="text-right text-[15px] text-ghost">{usd(receipt.price)}</strong>
                </div>
              ) : <p className="fine">Your trigger price is encrypted.</p>}
              <Button
                className="h-auto w-fit p-0 text-[12.5px] text-ghost underline underline-offset-3"
                onClick={() => app.setTab('stop')}
                type="button"
                variant="link"
              >
                View Ghost Stop
              </Button>
            </>
          ) : (
            <>
              <div className="flex items-center justify-between gap-3">
                <h3 id="ticket-stop-title">
                  <Label className="cursor-pointer text-ghost underline-offset-3 hover:underline" htmlFor="ghost-toggle">Ghost Stop</Label>
                </h3>
                <Switch checked={attach} className="enabled:hover:border-ring" id="ghost-toggle" onCheckedChange={setAttach} />
              </div>
              {attach && (
                <>
                  <ToggleGroup
                    aria-label="Ghost Stop type"
                    className="w-full"
                    onValueChange={(value) => { if (value === 'sl' || value === 'tp') setKind(value) }}
                    size="sm"
                    type="single"
                    value={kind}
                    variant="outline"
                  >
                    <ToggleGroupItem className="flex-1 text-[12.5px] data-[state=on]:text-ghost" value="sl">Stop-loss</ToggleGroupItem>
                    <ToggleGroupItem className="flex-1 text-[12.5px] data-[state=on]:text-ghost" value="tp">Take-profit</ToggleGroupItem>
                  </ToggleGroup>
                  <div className="grid gap-1.5">
                    <Label className="text-[12.5px] text-muted-foreground" htmlFor="ghost-trigger">Trigger price</Label>
                    <div className="relative">
                      <Input
                        aria-describedby="ghost-explanation"
                        aria-invalid={trig > 0 && !trigOk}
                        autoComplete="off"
                        className="h-10 bg-input pr-12 text-right text-base enabled:hover:border-muted-foreground min-[820px]:h-9 min-[820px]:text-[15px]"
                        id="ghost-trigger"
                        inputMode="decimal"
                        onChange={(event) => setTrigger(event.target.value)}
                        value={trigger}
                      />
                      <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-[12.5px] text-muted-foreground">USD</span>
                    </div>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="Trigger distance from estimated entry">
                    {[1, 2, 3, 5].map((percent) => {
                      const value = (referencePrice * (1 + (below ? -1 : 1) * percent / 100) / MICRO).toFixed(2)
                      return (
                        <Button
                          aria-pressed={trigger === value}
                          className="px-1 text-[12px] text-muted-foreground aria-pressed:border-ghost/50 aria-pressed:bg-accent aria-pressed:text-ghost"
                          disabled={!referencePrice}
                          key={percent}
                          onClick={() => setTrigger(value)}
                          size="sm"
                          type="button"
                          variant="outline"
                        >
                          {below ? '−' : '+'}{percent}%
                        </Button>
                      )
                    })}
                  </div>
                  <div className="flex items-baseline justify-between gap-3 text-[12.5px]">
                    <span className="text-muted-foreground">{kind === 'sl' ? 'Loss if hit' : 'Profit if hit'}</span>
                    <strong className={`text-right text-[15px] ${stopImpactColor}`}>
                      {showStopImpact ? money(stopImpact) : '—'}
                    </strong>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <Label className="text-[12.5px] text-muted-foreground" htmlFor="stop-slippage">Max slippage</Label>
                    <Select onValueChange={(value) => setSlip(Number(value))} value={String(slip)}>
                      <SelectTrigger id="stop-slippage" size="sm"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="50">0.5%</SelectItem>
                        <SelectItem value="100">1%</SelectItem>
                        <SelectItem value="200">2%</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <p className="fine" id="ghost-explanation">Encrypted in your browser. Arcium nodes check it without seeing it.</p>
                </>
              )}
            </>
          )}
        </section>

        {pos !== 0 && !live && attach && (
          <div className="grid gap-1.5">
            <Button
              aria-describedby={protectReason ? 'protect-reason' : undefined}
              className="h-auto min-h-9 whitespace-normal border-dashed border-ghost/50 text-ghost"
              disabled={!!protectReason}
              onClick={() => void app.protectOnly()}
              type="button"
              variant="outline"
            >
              Add Ghost {kind === 'sl' ? 'SL' : 'TP'} to open position
            </Button>
            {protectReason && <p className="fine" id="protect-reason">{protectReason}</p>}
          </div>
        )}

        <div className="submit-wrap">
          <Button
            aria-describedby={submitReason ? 'order-reason' : undefined}
            className={'min-h-11 w-full font-semibold text-[15px] whitespace-normal [--primary-foreground:var(--ground)] ' + (
              side === 0 ? '[--primary:var(--long)]' : '[--primary:var(--short)]'
            )}
            disabled={!!submitReason}
            type="submit"
          >
            {busy ? 'Transaction pending…' : submitLabel}
          </Button>
          <p className="submit-reason" id="order-reason" aria-live="polite">{submitReason}</p>
        </div>

        <div className="grid gap-1 border-t border-border pt-3 text-[12.5px]">
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-muted-foreground">{app.me ? 'Account equity' : 'Starting collateral'}</span>
            <strong>{dollars(equity)}</strong>
          </div>
          {!app.me && <p className="fine">Credited with your first order.</p>}
        </div>
      </form>
    </aside>
  )
}
