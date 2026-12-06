import { useState } from 'react'
import { Button, Flex, Heading, Text } from '@radix-ui/themes'
import { isDevnet, MICRO, solFeeReason } from '../config'
import { dollars } from '../format'
import type { Shroud } from '../hooks/useShroud'
import { market } from '../markets'
import { withdrawableCents } from '../orderMath'
import { DecimalField } from './Controls'
import { Funding } from './Header'
import { ModeSwitch } from './dark/parts'

const amountFor = (value: string) => /^\d*\.?\d{0,6}$/.test(value) && Number.isSafeInteger(Math.round(Number(value) * MICRO)) ? Number(value) : 0

export function OpenMarketAccount({ app }: { app: Shroud }) {
  const instrument = market()
  const ticker = isDevnet ? 'dUSDC' : 'USDC'
  const [deposit, setDeposit] = useState('')
  const [amounts, setAmounts] = useState<Record<string, string>>({})
  const walletAmount = (app.here?.walletTokens ?? 0) / MICRO
  const feeReason = solFeeReason(app.balance)
  const { moving, moveRetry, dismissMove } = app.onboarding
  const blocked = !app.market || !!app.busy || !!feeReason || moving
  const walletActionsBlocked = blocked || (moveRetry && !app.me)
  return <aside className="ticket new-market-panel" aria-labelledby="new-market-title">
    <Heading as="h2" size="3" id="new-market-title" className="ticket-heading">Open a {instrument.label} account</Heading>
    <div className="onboarding-content">
      <ModeSwitch />
      <Text size="2" className="muted">Collateral is isolated per market. Fund this account to start trading.</Text>
      {moveRetry && <Text size="1" className="muted" role="status">The account is open, but collateral was not moved. Retry the move or continue to the order ticket.</Text>}
      {feeReason && <Text size="1" color="amber">{feeReason}</Text>}
      {isDevnet && feeReason && <Funding app={app} />}
      <div className="fund-market-action">
        <Flex justify="between" align="baseline" gap="2"><Text size="2" weight="medium">Deposit from wallet</Text><Text size="1" className="muted">{dollars(walletAmount)} available</Text></Flex>
        <DecimalField id="new-market-deposit" label={`Amount (${ticker})`} unit={ticker} value={deposit} onChange={setDeposit}
          unitControl={<Button size="1" type="button" variant="ghost" color="gray" disabled={!walletAmount} onClick={() => setDeposit(String(walletAmount))}>Max</Button>} />
        <Button size="1" variant="surface" color="gray" disabled={walletActionsBlocked || amountFor(deposit) <= 0 || amountFor(deposit) > walletAmount} onClick={() => void app.deposit(amountFor(deposit))}>Deposit &amp; open account</Button>
      </div>
      {app.onboarding.moveOptions.map((source) => {
        const { symbol, label } = source.instrument
        const reason = app.onboarding.moveReason(source)
        const available = source.trader ? withdrawableCents(source.trader, source.market?.mark ?? 0) : null
        const max = (available ?? 0) / 100
        return <div className="fund-market-action" key={symbol}>
          <Text size="2" weight="medium">Move from {label}</Text>
          {reason ? <Text size="1" className="muted">{reason}</Text> : <>
            <Text size="1" className="muted">{available === null ? '—' : dollars(max)} withdrawable</Text>
            <DecimalField id={`new-market-move-${symbol}`} label={`Amount from ${label}`} unit={ticker} value={amounts[symbol] ?? ''}
              onChange={(value) => setAmounts((current) => ({ ...current, [symbol]: value }))}
              unitControl={<Button size="1" type="button" variant="ghost" color="gray" disabled={!max} onClick={() => setAmounts((current) => ({ ...current, [symbol]: max.toFixed(2) }))}>Max</Button>} />
          </>}
          <Button size="1" variant="surface" color="gray" disabled={blocked || !!reason || amountFor(amounts[symbol] ?? '') <= 0 || Number(amounts[symbol]) > max}
            onClick={() => void app.onboarding.moveCollateral(source, Number(amounts[symbol]))}>Move &amp; open account</Button>
        </div>
      })}
      {isDevnet && <div className="fund-market-action"><Button type="button" size="2" color="cyan" variant="soft" disabled={walletActionsBlocked} onClick={() => void app.claim()}>Claim test dUSDC</Button></div>}
      {moveRetry && app.me && <Button type="button" size="1" color="gray" variant="ghost" disabled={!!app.busy} onClick={dismissMove}>Continue to order ticket</Button>}
    </div>
  </aside>
}
