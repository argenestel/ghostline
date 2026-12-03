import { Badge, Button, Flex, Heading, SegmentedControl, Slider, Switch, Text } from '@radix-ui/themes'
import { LockKeyhole, Minus, Plus } from 'lucide-react'
import { sol, usd } from '../config'
import { dollars, money } from '../format'
import { STATUS } from '../ghost'
import type { Shroud } from '../hooks/useShroud'
import { Choice, DecimalField, Help } from './Controls'
import { Funding } from './Header'

function orderReason(reason: string) {
  if (reason.startsWith('Estimated fill')) return 'Insufficient margin. Lower the size.'
  if (reason.startsWith('Get more devnet')) return 'Fund the keeper with devnet SOL.'
  if (reason.startsWith('Waiting for Shroud')) return 'Waiting for private stops.'
  return reason
}

export function Ticket({ app }: { app: Shroud }) {
  const {
    side, setSide, size, setSize, attach, setAttach, kind, setKind, trigger, setTrigger, presetPct, applyPreset, slip, setSlip,
    fill, notional, equity, marginUsed, liqAfter, leverage, setLeverage, referencePrice, below, trig, trigOk,
    live, receipt, stop, stopImpact, pos, submitReason, protectReason, busy,
  } = app
  const value = fill ? dollars(notional) : '—'
  const impact = !!fill && trigOk
  const tradeSide = side === 0 ? 'Long' : 'Short'

  return (
    <aside className="ticket" aria-labelledby="ticket-heading">
      <form className="ticket-form" onSubmit={(event) => { event.preventDefault(); void app.submitOrder() }}>
        <Flex justify="between" align="center" gap="2">
          <Heading as="h2" size="4" id="ticket-heading">Market order</Heading>
          <Badge color="gray" variant="outline" radius="full">dUSDC collateral</Badge>
        </Flex>
        <SegmentedControl.Root className="trade-side" aria-label="Order side" value={String(side)} onValueChange={(newSide) => setSide(newSide === '0' ? 0 : 1)} size="3" radius="small">
          <SegmentedControl.Item value="0"><Plus size={15} /> Long</SegmentedControl.Item>
          <SegmentedControl.Item value="1"><Minus size={15} /> Short</SegmentedControl.Item>
        </SegmentedControl.Root>
        <div className="field">
          <Flex justify="between" align="baseline" gap="2">
            <Text as="label" className="label" htmlFor="order-size">Size</Text>
            <Text className="label" id="size-value">{value}</Text>
          </Flex>
          <DecimalField id="order-size" value={size} onChange={setSize} unit="SOL" describedBy="size-value" />
        </div>
        <div className="leverage">
          <Flex justify="between" align="baseline" gap="2"><Text className="label">Leverage</Text><output>{fill ? `${Number(leverage.toFixed(2))}x` : '—'}</output></Flex>
          <Slider aria-label="Leverage" size="1" color="gray" min={0.1} max={10} step={0.1} disabled={!app.market || equity <= 0} value={[Math.min(10, Math.max(0.1, Math.round(leverage * 10) / 10))]} onValueChange={([next]) => setLeverage(next)} />
          <div className="slider-marks" aria-hidden="true"><span>0.1x</span><span>5x</span><span>10x</span></div>
        </div>
        <dl className="ticket-metrics">
          <div><dt>Entry (est.)</dt><dd>{fill ? usd(fill) : '—'}</dd></div>
          <div><dt>Notional</dt><dd>{value}</dd></div>
          <div><dt>Margin used</dt><dd>{fill ? dollars(marginUsed) : '—'}</dd></div>
          <div><dt>Liquidation <Help label="About liquidation" text="Estimated mark where the position falls below maintenance margin." /></dt><dd className={liqAfter ? 'liquidation' : 'muted'}>{liqAfter ? usd(liqAfter) : app.market ? 'None' : '—'}</dd></div>
          <div><dt>Fees</dt><dd>{app.market ? `${(app.market.halfSpreadBps / 100).toFixed(2)}% spread` : '—'}</dd></div>
        </dl>
        <section className="private-ticket" data-active={attach || live || undefined} aria-labelledby="private-ticket-title">
          <Flex justify="between" align="center" gap="2">
            <Flex align="center" gap="2" className={attach || live ? 'private' : 'muted'}>
              <LockKeyhole size={15} aria-hidden="true" />
              <Heading as="h3" size="3" id="private-ticket-title">{live ? 'Private stop' : <label htmlFor="private-stop-toggle">Private stop</label>}</Heading>
              <Help label="About private stops" text="Encrypted in your browser. Arcium nodes check the trigger without seeing its price." />
            </Flex>
            {live && stop ? <Badge color="cyan" variant="soft" radius="full">{STATUS[stop.status]}</Badge> : <Switch id="private-stop-toggle" checked={attach} onCheckedChange={setAttach} />}
          </Flex>
          {live && stop ? (
            <>
              <Flex justify="between" align="baseline" gap="2">
                <Text className="label">{receipt && !app.watcher ? receipt.isTp ? 'Take-profit' : 'Stop-loss' : 'Encrypted trigger'}</Text>
                {receipt && !app.watcher && <Text className="ticket-number private">{usd(receipt.price)}</Text>}
              </Flex>
              <Button color="gray" variant="surface" type="button" onClick={() => { app.setTab('stop'); document.getElementById('account-tabs')?.scrollIntoView({ block: 'nearest' }) }}>View private stop</Button>
            </>
          ) : attach && (
            <>
              <SegmentedControl.Root aria-label="Private stop type" value={kind} onValueChange={(next) => { if (next === 'sl' || next === 'tp') setKind(next) }} size="2" radius="small">
                <SegmentedControl.Item value="sl">Stop-loss</SegmentedControl.Item>
                <SegmentedControl.Item value="tp">Take-profit</SegmentedControl.Item>
              </SegmentedControl.Root>
              <div className="field">
                <Text as="label" className="label" htmlFor="private-stop-trigger">Trigger price</Text>
                <DecimalField id="private-stop-trigger" value={trigger} onChange={setTrigger} unit="USD" invalid={trig > 0 && !trigOk} />
              </div>
              <div className="presets" role="group" aria-label="Trigger distance from entry">
                {[1, 2, 3, 5].map((percent) => (
                  <Button key={percent} aria-pressed={presetPct === percent} type="button" disabled={!referencePrice} onClick={() => applyPreset(percent)} size="1" variant={presetPct === percent ? 'soft' : 'outline'} color={presetPct === percent ? 'cyan' : 'gray'}>{below ? '−' : '+'}{percent}%</Button>
                ))}
              </div>
              <Flex justify="between" align="baseline" gap="2">
                <Text className="label">{kind === 'sl' ? 'Loss if hit' : 'Profit if hit'}</Text>
                <Text className={`ticket-number ${impact ? stopImpact >= 0 ? 'long' : 'short' : 'muted'}`}>{impact ? money(stopImpact) : '—'}</Text>
              </Flex>
              <Flex justify="between" align="center" gap="2"><Text as="label" className="label" htmlFor="stop-slippage">Max slippage</Text><Choice id="stop-slippage" value={String(slip)} onChange={(next) => setSlip(Number(next))} options={[["50", "0.5%"], ["100", "1%"], ["200", "2%"]]} /></Flex>
            </>
          )}
        </section>
        {pos !== 0 && !live && attach && (
          <Flex direction="column" gap="1">
            <Button aria-describedby={protectReason ? 'protect-reason' : undefined} variant="outline" color="cyan" type="button" disabled={!!protectReason} onClick={() => void app.protectOnly()}>Add private {kind === 'sl' ? 'SL' : 'TP'}</Button>
            {protectReason && <Text className="label" id="protect-reason">{orderReason(protectReason)}</Text>}
          </Flex>
        )}
        <div className="ticket-end">
          <Flex justify="between" align="baseline" gap="2"><Text className="label">Account equity</Text><Text className="ticket-number">{dollars(equity)}</Text></Flex>
          <Button type="button" color="gray" variant="surface" style={{ width: '100%' }} disabled={!!app.busy || (app.balance ?? 0) < 0.003} onClick={() => void app.getFunds()}>Get 10,000 dUSDC</Button>
          <Funding app={app} />
        </div>
        <div className="submit-wrap">
          <Button size="3" color={side === 0 ? 'jade' : 'tomato'} highContrast type="submit" disabled={!!submitReason} aria-describedby={submitReason ? 'order-reason' : undefined}>
            {busy ? 'Transaction pending…' : app.lots > 0 ? `${tradeSide} ${sol(app.lots)} SOL` : `${tradeSide} SOL`}
          </Button>
          {submitReason && <Text className="label" id="order-reason" aria-live="polite">{orderReason(submitReason)}</Text>}
        </div>
      </form>
    </aside>
  )
}
