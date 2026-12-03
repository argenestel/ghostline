import { useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { explorerAddr, MICRO, sol, usd } from '../config'
import { short } from '../format'
import { hex } from '../ghost'
import type { Ghostline } from '../hooks/useGhostline'
import { LIVE } from '../hooks/useGhostlineEngine'

export function WatcherRecords({ app }: { app: Ghostline }) {
  const publicStops = new Map(app.natives.filter((stop) => stop.active).map((stop) => [stop.trader.toBase58(), stop]))
  const encryptedStops = new Map(app.allGhosts.filter((stop) => LIVE.includes(stop.status)).map((stop) => [stop.trader.toBase58(), stop]))
  const records = app.allTraders.filter((trader) => {
    const address = trader.address.toBase58()
    return trader.baseLots || publicStops.has(address) || encryptedStops.has(address)
  })

  return (
    <div className="pb-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2 min-[820px]:px-5">
        <p className="text-[12.5px] text-muted-foreground">These are the public accounts a stop hunter can read.</p>
        <Button variant="ghost" size="sm" onClick={() => app.setWatcher(!app.watcher)}>
          {app.watcher ? 'Show your chart view' : 'Show watcher’s chart view'}
        </Button>
      </div>
      <Table className="text-[13.5px]">
        <TableHeader className="text-[12.5px] [&_th]:font-normal [&_th]:text-muted-foreground">
          <TableRow>
            <TableHead scope="col" className="pl-4 min-[820px]:pl-5">Trader</TableHead>
            <TableHead scope="col" className="text-right">Position</TableHead>
            <TableHead scope="col" className="text-right">Entry</TableHead>
            <TableHead scope="col" className="pr-4 text-right min-[820px]:pr-5">Stop on chain</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {records.map((trader) => {
            const address = trader.address.toBase58()
            const native = publicStops.get(address)
            const encrypted = encryptedStops.get(address)
            const side = trader.baseLots > 0 ? 'Long' : 'Short'
            return (
              <TableRow key={address}>
                <TableCell className="pl-4 min-[820px]:pl-5">
                  <a
                    className="underline decoration-muted-foreground underline-offset-4 hover:decoration-foreground active:opacity-75"
                    href={explorerAddr(address)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {short(address)}
                  </a>
                  {trader.address.equals(app.venue.trader) && <Badge className="ml-2 text-muted-foreground" variant="outline">Yours</Badge>}
                </TableCell>
                <TableCell className={`text-right ${trader.baseLots ? trader.baseLots > 0 ? 'text-long' : 'text-short' : 'text-muted-foreground'}`}>
                  {trader.baseLots ? `${side} ${sol(Math.abs(trader.baseLots))} SOL` : 'Flat'}
                </TableCell>
                <TableCell className="text-right">{trader.baseLots ? usd(trader.entry) : '—'}</TableCell>
                <TableCell className="pr-4 text-right min-[820px]:pr-5">
                  {native && <span className="block text-short">Public {native.kind === 1 ? 'SL' : 'TP'} at {usd(native.trigger)}</span>}
                  {encrypted && (
                    <span className="block text-ghost">
                      Ghost Stop <code className="ml-1 font-mono text-[11.5px]">{hex(encrypted.ctPrice, 6)}…</code>
                    </span>
                  )}
                  {!native && !encrypted && <span className="text-muted-foreground">No stop</span>}
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
      {!records.length && (
        <div className="grid min-h-32 content-center justify-items-center gap-2 px-5 py-5 text-center">
          <h2 className="text-[15px] font-medium">No positions to watch yet</h2>
          <p className="max-w-108 text-[12.5px] text-muted-foreground">
            Open a position with a Ghost Stop to see your public position and encrypted trigger.
          </p>
        </div>
      )}
      <PublicStop app={app} />
    </div>
  )
}

function PublicStop({ app }: { app: Ghostline }) {
  const [price, setPrice] = useState(() => ((app.mark || app.trig) * (app.pos < 0 ? 1.03 : 0.97) / MICRO).toFixed(2))
  const [kind, setKind] = useState<'sl' | 'tp'>('sl')
  const trigger = Math.round(Number(price) * MICRO)
  const below = kind === 'sl' ? app.pos > 0 : app.pos < 0
  const valid = trigger > 0 && Number.isSafeInteger(trigger) && (below ? trigger < app.mark : trigger > app.mark)

  return (
    <div className="mx-4 mt-4 flex flex-col gap-3 min-[820px]:mx-5">
      <Separator />
      <div>
        <h3 className="mb-1 text-[13.5px] font-medium text-short">Compare with a public stop</h3>
        <p className="text-[12.5px] text-muted-foreground">A public stop exposes the exact price before it fires.</p>
      </div>
      {!app.pos ? (
        <p className="text-[12.5px] text-muted-foreground">Open a position first, then place a public stop here.</p>
      ) : app.myNative ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <strong className="font-medium text-short">
            Public {app.myNative.kind === 1 ? 'SL' : 'TP'} {usd(app.myNative.trigger)}
          </strong>
          <Button variant="outline" size="sm" className="text-short hover:text-short" disabled={!!app.busy} onClick={() => void app.cancelPublicStop()}>
            Cancel public stop
          </Button>
        </div>
      ) : (
        <form
          className="flex flex-wrap items-end gap-2.5"
          onSubmit={(event) => {
            event.preventDefault()
            if (valid && !app.busy) void app.placePublicStop(trigger, kind)
          }}
        >
          <div className="grid gap-1.5">
            <Label className="text-[12.5px] text-muted-foreground" htmlFor="public-stop-kind">Stop type</Label>
            <Select value={kind} onValueChange={(value) => setKind(value as 'sl' | 'tp')}>
              <SelectTrigger id="public-stop-kind" className="h-8">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="sl">Stop-loss</SelectItem>
                <SelectItem value="tp">Take-profit</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label className="text-[12.5px] text-muted-foreground" htmlFor="public-trigger-price">Public trigger (USD)</Label>
            <Input
              id="public-trigger-price"
              className="h-8 w-36 text-right"
              inputMode="decimal"
              value={price}
              onChange={(event) => setPrice(event.target.value.replace(/[^0-9.]/g, ''))}
              aria-invalid={!valid}
              aria-describedby={valid ? undefined : 'public-trigger-error'}
            />
          </div>
          <Button type="submit" variant="outline" size="sm" className="text-short hover:text-short" disabled={!!app.busy || !valid}>
            Place a public stop
          </Button>
          {!valid && (
            <p id="public-trigger-error" className="basis-full text-[12.5px] text-muted-foreground">
              Trigger must be {below ? 'below' : 'above'} {usd(app.mark)}.
            </p>
          )}
        </form>
      )}
    </div>
  )
}
