import { Badge, Box, Button, Flex, Heading, SegmentedControl, Slider, Switch, Text } from '@radix-ui/themes'
import { useWalletModal } from '@solana/wallet-adapter-react-ui'
import { LockKeyhole, Minus, Plus } from 'lucide-react'
import { sol, usd } from '../config'
import { dollars, money } from '../format'
import { stopStatusLabel } from '../ghost'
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
  const { setVisible } = useWalletModal()
  const {
    side, setSide, size, setSize, attach, setAttach, kind, setKind, trigger, setTrigger, presetPct, applyPreset, slip, setSlip,
    fill, notional, equity, marginUsed, liqAfter, immediateLiquidation, liquidationWarning, protectLiquidationWarning,
    leverage, setLeverage, referencePrice, below, trig, trigOk,
    live, receipt, stop, stopImpact, pos, submitReason, protectReason, busy, needsWallet, needsCollateral, canClaimCollateral,
  } = app
  const value = fill ? dollars(notional) : '—'
  const impact = !!fill && trigOk
  const tradeSide = side === 0 ? 'Long' : 'Short'
  const equityRow = <Flex className="ticket-equity" justify="between" align="baseline" gap="2"><Text className="label">Account equity</Text><Text className="ticket-number">{dollars(equity)}</Text></Flex>
  const liquidationValue = immediateLiquidation ? 'Immediate' : liqAfter !== null ? usd(liqAfter) : app.market && app.afterLots && !needsCollateral ? 'None' : '—'
  const sliderValue = equity > 0 ? Math.min(10, Math.max(0.1, Math.round(leverage * 10) / 10)) : 0.1
  const protectWarning = protectReason === protectLiquidationWarning && protectLiquidationWarning
  const stopWarning = liquidationWarning || protectWarning
  const showProtectWarning = protectWarning && protectWarning !== stopWarning
  const protectReasonId = protectWarning ? (showProtectWarning ? 'protect-liquidation-warning' : 'stop-liquidation-warning') : 'protect-reason'
  const orderWarning = !!liquidationWarning && submitReason === liquidationWarning

  return (
    <aside className="ticket" aria-labelledby="ticket-heading">
      <form className="ticket-form" onSubmit={(event) => { event.preventDefault(); void app.submitOrder() }}>
        <Box className="ticket-scroll">
          <Box className="ticket-content">
            <Flex justify="between" align="center" gap="2">
              <Heading as="h2" size="4" id="ticket-heading">Market order</Heading>
              <Badge color="gray" variant="outline" radius="full">dUSDC collateral</Badge>
            </Flex>
            {needsCollateral && (
              <Box className="ticket-funding">
                <Flex justify="between" align="center" gap="2" wrap="wrap">
                  {equityRow}
                  <Button size="1" type="button" color="gray" variant="surface" disabled={!canClaimCollateral} onClick={() => void app.getFunds()}>Get 10,000 dUSDC</Button>
                </Flex>
                <Funding app={app} />
              </Box>
            )}
            <SegmentedControl.Root className="trade-side" aria-label="Order side" value={String(side)} onValueChange={(newSide) => setSide(newSide === '0' ? 0 : 1)} size="2" radius="small">
              <SegmentedControl.Item value="0"><Plus size={15} /> Long</SegmentedControl.Item>
              <SegmentedControl.Item value="1"><Minus size={15} /> Short</SegmentedControl.Item>
            </SegmentedControl.Root>
            <div className="ticket-field-row">
              <Flex align="baseline" gap="1" wrap="wrap">
                <Text as="label" className="label" htmlFor="order-size">Size</Text>
                <Text className="label" id="size-value">{value}</Text>
              </Flex>
              <DecimalField id="order-size" value={size} onChange={setSize} unit="SOL" describedBy="size-value" />
            </div>
            <div className="leverage">
              <Flex justify="between" align="baseline" gap="2"><Text className="label">Leverage</Text><output className={equity <= 0 ? 'muted' : undefined}>{fill && equity > 0 ? `${Number(leverage.toFixed(2))}x` : '—'}</output></Flex>
              <Slider aria-label="Leverage" size="1" color="gray" min={0.1} max={10} step={0.1} disabled={!app.market || equity <= 0} value={[sliderValue]} onValueChange={([next]) => setLeverage(next)} />
              <div className="slider-marks" aria-hidden="true"><span>0.1x</span><span>5x</span><span>10x</span></div>
            </div>
            <dl className="ticket-metrics">
              <div><dt>Entry (est.)</dt><dd>{fill ? usd(fill) : '—'}</dd></div>
              <div><dt>Margin used</dt><dd className={equity <= 0 ? 'muted' : undefined}>{fill && equity > 0 ? dollars(marginUsed) : '—'}</dd></div>
              <div><dt>Liquidation <Help label="About liquidation" text="Estimated mark where the position falls below maintenance margin." /></dt><dd className={immediateLiquidation ? 'short' : liqAfter !== null ? 'liquidation' : 'muted'}>{liquidationValue}</dd></div>
              <div><dt>Fees</dt><dd>{app.market ? `${(app.market.halfSpreadBps / 100).toFixed(2)}% spread` : '—'}</dd></div>
            </dl>
            <section className="private-ticket" data-active={attach || live || undefined} aria-labelledby="private-ticket-title">
              <Flex justify="between" align="center" gap="2">
                <Flex align="center" gap="2" className={attach || live ? 'private' : 'muted'}>
                  <LockKeyhole size={15} aria-hidden="true" />
                  <Heading as="h3" size="3" id="private-ticket-title">{live ? 'Private stop' : <label htmlFor="private-stop-toggle">Private stop</label>}</Heading>
                  <Help label="About private stops" text="Encrypted in your browser. Arcium nodes check the trigger without seeing its price." />
                </Flex>
                {live && stop ? <Badge color="cyan" variant="soft" radius="full">{stopStatusLabel(stop, app.slot)}</Badge> : <Switch id="private-stop-toggle" checked={attach} onCheckedChange={setAttach} />}
              </Flex>
              {stop?.status === 6 && <Text size="1" className="muted">{stopStatusLabel(stop, app.slot)}</Text>}
              {live && stop ? (
                <>
                  <Flex justify="between" align="baseline" gap="2">
                    <Text className="label">{receipt && !app.watcher ? receipt.isTp ? 'Take-profit' : 'Stop-loss' : 'Encrypted trigger'}</Text>
                    {receipt && !app.watcher && <Text className="ticket-number private">{usd(receipt.price)}</Text>}
                  </Flex>
                  {app.cancelPrivateStop && <Text size="1" className="muted">This order also cancels the private stop.</Text>}
                  <Button color="gray" variant="surface" type="button" onClick={() => { app.setTab('stop'); document.getElementById('account-tabs')?.scrollIntoView({ block: 'nearest' }) }}>View private stop</Button>
                </>
              ) : attach && (
                <>
                  <SegmentedControl.Root aria-label="Private stop type" value={kind} onValueChange={(next) => { if (next === 'sl' || next === 'tp') setKind(next) }} size="1" radius="small">
                    <SegmentedControl.Item value="sl">Stop-loss</SegmentedControl.Item>
                    <SegmentedControl.Item value="tp">Take-profit</SegmentedControl.Item>
                  </SegmentedControl.Root>
                  <div className="ticket-field-row">
                    <Text as="label" className="label" htmlFor="private-stop-trigger">Trigger price</Text>
                    <DecimalField id="private-stop-trigger" value={trigger} onChange={setTrigger} unit="USD" invalid={!!stopWarning || (trig > 0 && !trigOk)} describedBy={stopWarning ? 'stop-liquidation-warning' : undefined} />
                  </div>
                  {stopWarning && <Text color="amber" size="1" id="stop-liquidation-warning" aria-live="polite">{stopWarning}</Text>}
                  {showProtectWarning && <Text color="amber" size="1" id="protect-liquidation-warning" aria-live="polite">Existing position. {protectWarning}</Text>}
                  <div className="presets" role="group" aria-label="Trigger distance from entry">
                    {[1, 2, 3, 5].map((percent) => (
                      <Button key={percent} aria-pressed={presetPct === percent} type="button" disabled={!referencePrice} onClick={() => applyPreset(percent)} size="1" variant={presetPct === percent ? 'soft' : 'outline'} color={presetPct === percent ? 'cyan' : 'gray'}>{below ? '−' : '+'}{percent}%</Button>
                    ))}
                  </div>
                  <Flex justify="between" align="center" gap="1" wrap="wrap">
                    <Flex align="baseline" gap="1">
                      <Text className="label">{kind === 'sl' ? 'Loss if hit' : 'Profit if hit'}</Text>
                      <Text className={`ticket-number ${impact ? stopImpact >= 0 ? 'long' : 'short' : 'muted'}`}>{impact ? money(stopImpact) : '—'}</Text>
                    </Flex>
                    <Flex align="center" gap="1"><Text as="label" className="label" htmlFor="stop-slippage">Max slippage</Text><Choice id="stop-slippage" value={String(slip)} onChange={(next) => setSlip(Number(next))} options={[["50", "0.5%"], ["100", "1%"], ["200", "2%"]]} /></Flex>
                  </Flex>
                </>
              )}
            </section>
            {pos !== 0 && !live && attach && (
              <Flex direction="column" gap="1">
                <Button aria-describedby={protectReason ? protectReasonId : undefined} variant="outline" color="cyan" type="button" disabled={!!protectReason} onClick={() => void app.protectOnly()}>Add private {kind === 'sl' ? 'SL' : 'TP'}</Button>
                {protectReason && !protectWarning && <Text className="label" id="protect-reason">{orderReason(protectReason)}</Text>}
              </Flex>
            )}
          </Box>
        </Box>
        <div className="submit-wrap">
          {!needsCollateral && <>{equityRow}<Funding app={app} /></>}
          {needsWallet ? (
            <Button size="2" color="gray" variant="solid" highContrast type="button" disabled={app.connecting} onClick={() => setVisible(true)} aria-describedby="order-reason">{app.connecting ? 'Connecting' : 'Connect wallet'}</Button>
          ) : (
            <Button size="2" color={side === 0 ? 'jade' : 'tomato'} highContrast type="submit" disabled={!!submitReason} aria-describedby={submitReason ? orderWarning ? 'stop-liquidation-warning' : 'order-reason' : undefined}>
              {busy ? 'Transaction pending…' : app.lots > 0 ? `${tradeSide} ${sol(app.lots)} SOL` : `${tradeSide} SOL`}
            </Button>
          )}
          {submitReason && !orderWarning && (
            <Flex justify="between" align="center" gap="2" wrap="wrap">
              <Text className="label" id="order-reason" aria-live="polite">{orderReason(submitReason)}</Text>
              {needsWallet && <Button size="1" type="button" color="gray" variant="outline" disabled={app.connecting} onClick={app.enableDemoWallet}>Use demo wallet</Button>}
            </Flex>
          )}
        </div>
      </form>
    </aside>
  )
}
