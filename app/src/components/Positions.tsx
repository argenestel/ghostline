import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { MARKET_SYMBOL, sol, usd } from '../config'
import { dollars, money } from '../format'
import { STATUS } from '../ghost'
import type { Ghostline } from '../hooks/useGhostline'

export function Positions({ app }: { app: Ghostline }) {
  const { busy, closePosition, collateral, equity, liq, live, mark, market, me, receipt, setTab, stop, upnl, watcher } = app
  const pnlTone = upnl > 0 ? 'text-long' : upnl < 0 ? 'text-short' : undefined
  const pnl = upnl ? money(upnl) : dollars(0)

  return (
    <>
      {me && (
        <dl className="flex flex-wrap items-baseline gap-x-6 gap-y-2 border-b border-border px-4 py-3 min-[820px]:px-5">
          <div className="flex items-baseline gap-2">
            <dt className="text-[12.5px] text-muted-foreground">Equity</dt>
            <dd className="font-medium">{dollars(equity)}</dd>
          </div>
          <div className="flex items-baseline gap-2">
            <dt className="text-[12.5px] text-muted-foreground">Unrealized PnL</dt>
            <dd className={pnlTone}>{pnl}</dd>
          </div>
          <div className="flex items-baseline gap-2">
            <dt className="text-[12.5px] text-muted-foreground">Collateral</dt>
            <dd className="font-medium">{usd(collateral)}</dd>
          </div>
        </dl>
      )}
      {me?.baseLots ? (
        <>
          <Table className="text-[13.5px]">
            <TableHeader className="text-[12.5px] [&_th]:font-normal [&_th]:text-muted-foreground">
              <TableRow>
                <TableHead scope="col" className="pl-4 min-[820px]:pl-5">Market</TableHead>
                <TableHead scope="col" className="text-right">Size (SOL)</TableHead>
                <TableHead scope="col" className="text-right">Entry</TableHead>
                <TableHead scope="col" className="text-right">Mark</TableHead>
                <TableHead scope="col" className="text-right">PnL</TableHead>
                <TableHead scope="col" className="text-right">
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button variant="ghost" size="sm" className="-mr-1.5 px-1.5 text-inherit underline decoration-dotted underline-offset-4">
                        Liquidation
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>The estimated mark price at which the venue can liquidate the position.</TooltipContent>
                  </Tooltip>
                </TableHead>
                <TableHead scope="col" className="text-right">Ghost Stop</TableHead>
                <TableHead scope="col"><span className="sr-only">Actions</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow>
                <TableCell className="pl-4 min-[820px]:pl-5">
                  <strong className="font-medium">{MARKET_SYMBOL}</strong>
                  <span className={`block text-[11.5px] ${me.baseLots > 0 ? 'text-long' : 'text-short'}`}>
                    {me.baseLots > 0 ? 'Long' : 'Short'}
                  </span>
                </TableCell>
                <TableCell className="text-right">{sol(Math.abs(me.baseLots))}</TableCell>
                <TableCell className="text-right">{usd(me.entry)}</TableCell>
                <TableCell className="text-right">{mark ? usd(mark) : '—'}</TableCell>
                <TableCell className={`text-right ${pnlTone ?? ''}`}>{pnl}</TableCell>
                <TableCell className={`text-right ${liq ? 'text-liq' : 'text-muted-foreground'}`}>
                  {liq ? usd(liq) : 'None'}
                </TableCell>
                <TableCell className="text-right">
                  {live && stop ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="-mr-1.5 h-auto flex-col items-end gap-0 px-1.5 py-1 text-ghost hover:text-ghost"
                      onClick={() => setTab('stop')}
                    >
                      <Badge variant="outline" className="text-ghost">{STATUS[stop.status]}</Badge>
                      {receipt && !watcher && (
                        <span className="text-[11.5px]">{receipt.isTp ? 'TP' : 'SL'} {usd(receipt.price)}</span>
                      )}
                    </Button>
                  ) : <span className="text-muted-foreground">Unprotected</span>}
                </TableCell>
                <TableCell className="pr-4 text-right min-[820px]:pr-5">
                  <Button variant="outline" size="sm" disabled={!!busy || !market} onClick={() => void closePosition()}>
                    Close
                  </Button>
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
          {live && (
            <p className="border-t border-border px-4 py-2 text-[12.5px] text-muted-foreground min-[820px]:px-5">
              Closing this position also cancels its live Ghost Stop in the same transaction.
            </p>
          )}
        </>
      ) : (
        <div className="grid min-h-40 content-center justify-items-center gap-2 px-5 py-7 text-center">
          <h2 className="text-[15px] font-medium">Your next position starts here</h2>
          <p className="max-w-108 text-[12.5px] text-muted-foreground">
            Choose Long or Short in the ticket. Keep Ghost Stop on to open with a private exit in one transaction.
          </p>
        </div>
      )}
    </>
  )
}
