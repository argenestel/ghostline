import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
import { Switch } from '@/components/ui/switch'
import { explorerAddr, usd } from '../config'
import { hex, STATUS } from '../ghost'
import type { Ghostline } from '../hooks/useGhostline'
import { KEEPER_MIN, KEEPER_TOPUP } from '../hooks/useGhostlineEngine'

export function GhostStopDetails({ app }: { app: Ghostline }) {
  const { stop, receipt, pos, live, delegated, watcher, busy, keeperWorking, keeperBal, keeperOn } = app
  if (!stop) {
    return (
      <div className="grid min-h-40 content-center justify-items-center gap-2 px-5 py-7 text-center">
        <h2 className="text-[15px] font-medium">Your exit can stay private</h2>
        <p className="max-w-108 text-[12.5px] text-muted-foreground">
          Turn on Ghost Stop in the ticket. Its trigger is encrypted here before your transaction reaches Solana.
        </p>
        {delegated && (
          <Button variant="outline" size="sm" disabled={!!busy} onClick={() => void app.revoke()}>Revoke permission</Button>
        )}
      </div>
    )
  }

  const status = stop.status === 4 ? 'Closed' : STATUS[stop.status]
  const steps = [
    { label: 'Encrypted', done: true },
    { label: 'Armed', done: true },
    { label: 'Checking', done: stop.status === 2 || stop.checks > 0 },
    { label: 'Fired', done: stop.status === 3 || stop.status === 4 },
    { label: 'Closed', done: stop.status === 4 },
  ]
  const isShort = pos < 0 || (!pos && !stop.pendingIsLong)
  const checkedBound = isShort ? stop.highChecked : stop.lowChecked
  const inference = stop.checks && checkedBound > 0
    ? `If SL, ${isShort ? 'above' : 'below'} ${usd(checkedBound)}`
    : 'No checked bound yet'
  const keeperReady = !keeperWorking && keeperBal >= 0.0002
  const canCheck = stop.status === 1 || (stop.status === 2 && app.slot > stop.pendingSince + 155)

  return (
    <div className="flex flex-col gap-4 p-4 min-[820px]:p-5">
      <ol className="grid grid-cols-5 gap-1" aria-label="Ghost Stop lifecycle">
        {steps.map(({ label, done }) => (
          <li
            key={label}
            className={`border-t-2 border-dashed pt-2 text-[12.5px] ${status === label ? 'border-solid border-ghost font-medium text-ghost' : done ? 'border-solid border-ghost text-foreground' : 'border-border text-muted-foreground'}`}
            aria-current={label === status ? 'step' : undefined}
          >
            {label}
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-2">
        <Badge
          variant="outline"
          className={`border-ghost/30 text-ghost ${stop.status === 3 ? 'motion-safe:animate-in motion-safe:fade-in-50 motion-safe:duration-150' : ''}`}
        >
          {status}
        </Badge>
        <p>{stopDescription(stop, app.pendingAt, app.now)}</p>
      </div>
      <dl className="grid gap-x-8 gap-y-2.5 text-[12.5px] min-[1200px]:grid-cols-2 [&>div]:flex [&>div]:justify-between [&>div]:gap-3 [&_dd]:text-right [&_dt]:text-muted-foreground">
        <div>
          <dt>Your trigger (this browser)</dt>
          <dd className={receipt && !watcher ? 'text-ghost' : 'text-muted-foreground'}>
            {!receipt ? 'Receipt is not on this device' : watcher ? 'Hidden in watcher’s view' : `${receipt.isTp ? 'TP' : 'SL'} ${usd(receipt.price)}`}
          </dd>
        </div>
        <div><dt>Private checks</dt><dd>{stop.checks}</dd></div>
        <div><dt>A watcher can infer</dt><dd>{inference}</dd></div>
        <div><dt>Max slippage</dt><dd>{stop.slippageBps / 100}%</dd></div>
        <div><dt>Trading permission</dt><dd>{delegated ? 'Ghostline, close only' : 'Your wallet'}</dd></div>
        <div><dt>Keeper balance</dt><dd>{keeperBal.toFixed(4)} SOL</dd></div>
      </dl>
      <Separator />
      <dl className="grid gap-x-3 gap-y-2 text-[12.5px] min-[1200px]:grid-cols-[max-content_1fr] [&_code]:font-mono [&_code]:text-[11.5px] [&_code]:text-ghost [&_code]:[overflow-wrap:anywhere] [&_dt]:text-muted-foreground">
        <dt>Encrypted trigger</dt><dd><code>{hex(stop.ctPrice)}</code></dd>
        <dt>Encrypted stop type</dt><dd><code>{hex(stop.ctIsTp)}</code></dd>
      </dl>
      <a
        className="w-fit text-[12.5px] text-muted-foreground underline underline-offset-4 hover:text-foreground active:opacity-75"
        href={explorerAddr(stop.address.toBase58())}
        target="_blank"
        rel="noreferrer"
      >
        Inspect the public account
      </a>
      <Separator />
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <div className="flex items-center gap-2">
          <Switch id="in-tab-keeper" checked={keeperOn} onCheckedChange={app.setKeeperOn} aria-describedby="in-tab-keeper-help" />
          <Label htmlFor="in-tab-keeper" className="cursor-pointer text-[12.5px]">Run a keeper in this tab</Label>
        </div>
        <span id="in-tab-keeper-help" className="text-[12.5px] text-muted-foreground">
          {keeperWorking ? 'Submitting a private check or close…' : keeperOn ? 'Keep this tab open to check and execute.' : 'Keeper paused in this tab.'}
        </span>
      </div>
      <div className="flex flex-wrap gap-2">
        {app.mode === 'wallet' && keeperBal < KEEPER_MIN && live && (
          <Button variant="outline" size="sm" disabled={!!busy} onClick={() => void app.fundKeeper()}>
            Fund keeper ({KEEPER_TOPUP} SOL)
          </Button>
        )}
        {canCheck && (
          <Button variant="outline" size="sm" disabled={!keeperReady} onClick={() => void app.checkNow()}>
            {stop.status === 2 ? 'Replace timed out check' : 'Check now'}
          </Button>
        )}
        {stop.status === 3 && (
          <Button variant="outline" size="sm" disabled={!keeperReady} onClick={() => void app.executeNow()}>Close now</Button>
        )}
        {live && (
          <Button variant="outline" size="sm" disabled={!!busy} onClick={() => void app.cancelStop()}>Cancel stop</Button>
        )}
        {delegated && !live && (
          <Button variant="outline" size="sm" disabled={!!busy} onClick={() => void app.revoke()}>Revoke permission</Button>
        )}
        {!live && (
          <Button variant="outline" size="sm" disabled={!!busy} onClick={() => void app.clearStop()}>Clear and reclaim rent</Button>
        )}
      </div>
    </div>
  )
}

function stopDescription(stop: NonNullable<Ghostline['stop']>, pendingAt: number | null, now: number) {
  switch (stop.status) {
    case 1:
      return stop.checks
        ? `The stop did not fire at ${usd(stop.lastCheckMark)}. The keeper watches for the next check.`
        : 'Armed and waiting for the first private check.'
    case 2: {
      const elapsed = pendingAt ? ` (${Math.max(0, Math.round((now - pendingAt) / 1000))}s)` : ''
      return `Arcium nodes are comparing ${usd(stop.pendingMark)} with your encrypted trigger${elapsed}.`
    }
    case 3:
      return `Fired at ${usd(stop.firedMark)}. The keeper can now close the position.`
    case 4:
      return `Closed at ${usd(stop.execPrice)} after firing at ${usd(stop.firedMark)}. The position ended flat.`
    case 5:
      return 'Canceled. Your position stays open.'
    default:
      return 'Retired. This position was closed outside Ghostline.'
  }
}
