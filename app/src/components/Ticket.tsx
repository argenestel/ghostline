import { Badge, Button, Flex, Heading, SegmentedControl, Slider, Switch, Text } from '@radix-ui/themes'
import { useWalletModal } from '@solana/wallet-adapter-react-ui'
import { ArrowDownRight, ArrowUpRight, LockKeyhole, Wallet } from 'lucide-react'
import { isDevnet, units } from '../config'
import { dollars, money } from '../format'
import { stopStatusLabel } from '../ghost'
import type { Shroud } from '../hooks/useShroud'
import { Choice, DecimalField, Help } from './Controls'
import { Funding } from './Header'
import { GetStarted } from './GetStarted'
import { fmtPrice as px, market } from '../markets'
import './Ticket.css'

function orderReason(reason: string) {
  if (reason.startsWith('Estimated fill')) return 'Insufficient margin. Lower the size.'
  return reason
}

export function Ticket({ app }: { app: Shroud }) {
  const { setVisible } = useWalletModal()
  const {
    side, setSide, size, setSize, attach, setAttach, attachStop, orderStop, protectStop,
    fill, notional, equity, marginUsed, liqAfter, immediateLiquidation, leverage, setLeverage,
    live, stopTrigger, stop, pos, submitReason, protectReason, busy, needsWallet, needsCollateral, suggested,
  } = app
  const value = fill ? dollars(notional) : '—'
  const closing = pos !== 0 && app.afterLots === 0
  const tradeSide = side === 0 ? 'Long' : 'Short'
  const equityRow = <Flex className="ticket-equity" justify="between" align="baseline" gap="2"><Text className="label">Account equity</Text><Text className="ticket-number">{dollars(equity)}</Text></Flex>
  const liquidationValue = immediateLiquidation ? 'Immediate' : liqAfter !== null ? px(liqAfter) : app.market && app.afterLots && !needsCollateral ? 'None' : '—'
  const sliderValue = equity > 0 ? Math.min(10, Math.max(0.1, Math.round(leverage * 10) / 10)) : 0.1

  if (app.onboarding.needed) return <GetStarted key={app.owner?.toBase58()} app={app} />

  return (
    <aside className="ticket" aria-labelledby="ticket-heading">
      <div className="ticket-form">
        <Heading as="h2" size="3" id="ticket-heading" className="ticket-heading">Market order</Heading>
        <div className="ticket-content">
          {suggested && <Text className="suggested-trade" size="1">Suggested first trade: long with a private stop 3% below entry. Review or edit before submitting.</Text>}
          {app.onboarding.awaitingCollateral && needsCollateral && <Text className="muted" size="1" role="status">Setup confirmed. Waiting for your collateral balance to refresh…</Text>}
          <SegmentedControl.Root className="trade-side" data-side={tradeSide} aria-label="Order side" value={String(side)} onValueChange={(newSide) => setSide(newSide === '0' ? 0 : 1)} size="2" radius="small">
            <SegmentedControl.Item value="0"><ArrowUpRight size={15} aria-hidden="true" />Long</SegmentedControl.Item>
            <SegmentedControl.Item value="1"><ArrowDownRight size={15} aria-hidden="true" />Short</SegmentedControl.Item>
          </SegmentedControl.Root>
          <div className="size-field">
            <Flex align="baseline" justify="between" gap="2">
              <Text as="label" className="label" htmlFor="order-size">Size</Text>
              <Text className="label size-value" id="size-value">{fill ? `≈ ${value}` : ''}</Text>
            </Flex>
            <DecimalField id="order-size" value={size} onChange={setSize} unit={market().ticker} describedBy="size-value"
              invalid={!needsWallet && !!submitReason && /^(Enter a size|Use size|Estimated fill)/.test(submitReason)} />
          </div>
          <div className="leverage">
            <Flex justify="between" align="baseline" gap="2"><Text className="label">Order leverage</Text><output className={equity <= 0 ? 'muted' : undefined}>{fill && equity > 0 ? `${Number(leverage.toFixed(2))}x` : '—'}</output></Flex>
            <Slider aria-label="Order leverage" size="1" color="gray" min={0.1} max={10} step={0.1} disabled={!app.market || equity <= 0} value={[sliderValue]} onValueChange={([next]) => setLeverage(next)} />
            <div className="slider-marks" aria-hidden="true"><span>0.1x</span><span>5x</span><span>10x</span></div>
          </div>
          <dl className="ticket-metrics">
            <div><dt>Entry (est.)</dt><dd>{fill ? px(fill) : '—'}</dd></div>
            <div><dt>Position margin</dt><dd className={equity <= 0 ? 'muted' : undefined}>{fill && equity > 0 ? dollars(marginUsed) : '—'}</dd></div>
            <div><dt>Liquidation <Help label="About liquidation" text="Estimated mark where the position falls below maintenance margin." /></dt><dd className={immediateLiquidation ? 'short' : liqAfter !== null ? 'liquidation' : 'muted'}>{liquidationValue}</dd></div>
            <div><dt>Spread <Help label="About the spread" text="Market orders fill at the mark plus or minus this spread. There is no separate trading fee." /></dt><dd>{app.market ? `${(app.market.halfSpreadBps / 100).toFixed(2)}%` : '—'}</dd></div>
          </dl>
          <section className="private-ticket" data-active={attach || live || undefined} aria-labelledby="private-ticket-title">
            <Flex justify="between" align="center" gap="2">
              <Flex align="center" gap="2" className={attach || live ? 'private' : 'muted'}>
                <LockKeyhole size={15} aria-hidden="true" />
                <Heading as="h3" size="3" id="private-ticket-title">{live ? 'Private stop' : <label htmlFor="private-stop-toggle">Private stop</label>}</Heading>
                <Help label="About private stops" text="Encrypted in your browser. Arcium nodes check the trigger without seeing its price." />
              </Flex>
              {live && stop ? <Badge color={app.stopMatchesPosition ? 'cyan' : 'gray'} variant="soft">{app.stopMatchesPosition ? stopStatusLabel(stop, app.slot) : 'Ended'}</Badge> : <Switch size="1" color="cyan" id="private-stop-toggle" checked={attach} onCheckedChange={setAttach} />}
            </Flex>
            {live && stop ? (
              <>
                {app.stopMatchesPosition ? (
                  <Flex justify="between" align="baseline" gap="2">
                    <Text className="label">{stopTrigger ? stopTrigger.isTp ? 'Take-profit' : 'Stop-loss' : app.stopFired ? 'Revealed trigger' : 'Encrypted trigger'}</Text>
                    {stopTrigger && <Text className={stopTrigger.revealed ? 'ticket-number' : 'ticket-number private'}>{px(stopTrigger.price)}</Text>}
                  </Flex>
                ) : <Text size="1" className="muted">The position changed, so this stop can no longer execute. Retire or cancel it to arm a new one.</Text>}
                {app.cancelPrivateStop && <Text size="1" className="muted">This order also cancels the private stop.</Text>}
                <Button color="gray" variant="surface" type="button" onClick={() => { app.setTab('stop'); document.getElementById('account-tabs')?.scrollIntoView({ block: 'nearest' }) }}>View private stop</Button>
              </>
            ) : attachStop ? <StopFields draft={orderStop} prefix="order-stop" referenceLabel="estimated fill" />
              : attach && closing && <Text size="1" className="muted">No stop will be added when closing the position.</Text>}
          </section>
          {pos !== 0 && !live && (
            <details className="automation" open={app.protectOpen} onToggle={(event) => app.setProtectOpen(event.currentTarget.open)}>
              <Text asChild size="2" weight="medium"><summary>Protect existing {pos > 0 ? 'long' : 'short'}</summary></Text>
              <Flex direction="column" gap="2" pt="2">
                <StopFields draft={protectStop} prefix="position-stop" referenceLabel="current mark" />
                <Button aria-describedby={protectReason ? 'protect-reason' : undefined} variant="outline" color="cyan" type="button" disabled={!!protectReason} onClick={() => void app.protectOnly()}>{busy ? 'Transaction pending…' : `Add private ${protectStop.kind.toUpperCase()}`}</Button>
                {protectReason && <Text className="label" id="protect-reason" aria-live="polite">{protectReason}</Text>}
              </Flex>
            </details>
          )}
        </div>
        <div className="submit-wrap">
          {!needsWallet && (!isDevnet || !needsCollateral) && equityRow}
          {isDevnet && !needsCollateral && <Funding app={app} />}
          {needsWallet ? (
            <Button size="2" color="gray" variant="solid" highContrast type="button" disabled={app.connecting} onClick={() => setVisible(true)}><Wallet size={15} aria-hidden="true" />{app.connecting ? 'Connecting…' : 'Connect wallet'}</Button>
          ) : (
            <Button className={suggested ? 'suggested-submit' : undefined} size="2" color={side === 0 ? 'jade' : 'tomato'} highContrast type="button" onClick={() => void app.submitOrder()} disabled={!!submitReason} aria-describedby={submitReason ? 'order-reason' : undefined}>
              {busy ? 'Transaction pending…' : app.lots > 0 ? `${closing ? 'Close' : tradeSide} ${units(app.lots)} ${market().ticker}` : `${tradeSide} ${market().ticker}`}
            </Button>
          )}
          {!needsWallet && submitReason && (
            <Text className="label" id="order-reason" aria-live="polite">{orderReason(submitReason)}</Text>
          )}
        </div>
      </div>
    </aside>
  )
}

function StopFields({ draft, prefix, referenceLabel }: { draft: Shroud['orderStop']; prefix: string; referenceLabel: string }) {
  const { kind, setKind, trigger, setTrigger, price, valid, liquidationWarning, presetPct, applyPreset, below, reference, impact, slip, setSlip } = draft
  return (
    <>
      <SegmentedControl.Root className="stop-type" aria-label="Private stop type" value={kind} onValueChange={(next) => { if (next === 'sl' || next === 'tp') setKind(next) }} size="1" radius="small">
        <SegmentedControl.Item value="sl">Stop-loss</SegmentedControl.Item>
        <SegmentedControl.Item value="tp">Take-profit</SegmentedControl.Item>
      </SegmentedControl.Root>
      <DecimalField label="Trigger price" id={`${prefix}-trigger`} value={trigger} onChange={setTrigger} unit="USD" invalid={!!reference && (!!liquidationWarning || (!!price && !valid))} />
      <div className="presets" role="group" aria-label={`Trigger distance from ${referenceLabel}`}>
        {[1, 2, 3, 5].map((percent) => (
          <Button key={percent} aria-pressed={presetPct === percent} type="button" disabled={!reference} onClick={() => applyPreset(percent)} size="1" variant={presetPct === percent ? 'soft' : 'outline'} color={presetPct === percent ? 'cyan' : 'gray'}>{below ? '−' : '+'}{percent}%</Button>
        ))}
      </div>
      <div className="stop-estimates">
        <Flex justify="between" align="baseline" gap="2">
          <Text className="label">PnL at trigger</Text>
          <Text className={`ticket-number ${valid ? impact >= 0 ? 'long' : 'short' : 'muted'}`}>{valid ? money(impact) : '—'}</Text>
        </Flex>
        <Flex justify="between" align="center" gap="2"><Text as="label" className="label" htmlFor={`${prefix}-slippage`}>Slippage</Text><Choice id={`${prefix}-slippage`} value={String(slip)} onChange={(next) => setSlip(Number(next))} options={[["50", "0.5%"], ["100", "1%"], ["200", "2%"]]} /></Flex>
      </div>
    </>
  )
}
