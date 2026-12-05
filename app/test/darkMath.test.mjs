import assert from 'node:assert/strict'
import { test } from 'node:test'
import { equity, initialMargin, openingMargin, leverage, liquidationPrice, parseScaled, pnl, quote, withdrawable } from '../src/darkMath.ts'

const USD = 1_000_000n
const long = { collateral: 1_000n * USD, market: 0, isLong: true, lots: 10_000n, entry: 150n * USD, stop: 0n, take: 0n, status: 'filled', event: 'nothing', fill: 0n }
const short = { ...long, isLong: false }

test('quotes and PnL match the circuit', () => {
  assert.equal(quote(150n * USD, 25n, true), 150_375_000n)
  assert.equal(quote(150n * USD, 25n, false), 149_625_000n)
  assert.equal(pnl(long, 151n * USD), 10n * USD)
  assert.equal(pnl(short, 151n * USD), -10n * USD)
  assert.equal(equity(long, 140n * USD), 900n * USD)
})

test('liquidation price sits where equity equals 5% of notional', () => {
  const p = liquidationPrice(long)
  // 10 SOL, $1000 collateral, entry $150: (1500 - 1000) / (0.95 * 10) = 52.63...
  assert.equal(p, 52_631_578n)
  const eq = equity(long, p)
  const mm = 10n * p * 5n / 100n
  assert.ok(eq - mm < 10n && mm - eq < 10n)
  assert.equal(liquidationPrice(short), 238_095_238n)
  assert.equal(liquidationPrice({ ...long, lots: 0n, market: 255 }), null)
})

test('withdrawable is the free collateral the circuit allows', () => {
  assert.equal(withdrawable({ ...long, lots: 0n, market: 255 }, null), 1_000n * USD)
  // Equity 1000, initial margin 150 at $150: 850 free.
  assert.equal(withdrawable(long, 150n * USD), 850n * USD)
  assert.equal(withdrawable(long, null), 0n)
  // A profit cannot be withdrawn beyond the collateral itself.
  assert.equal(withdrawable(long, 300n * USD), 1_000n * USD)
  assert.equal(withdrawable(long, 60n * USD), 40n * USD)
  assert.equal(withdrawable(long, 55n * USD), 0n)
  assert.equal(initialMargin(10_000n, 150n * USD), 150n * USD)
  assert.equal(leverage(long, 150n * USD), 1.5)
})

test('decimal parsing', () => {
  assert.equal(parseScaled('1.5', 3), 1_500n)
  assert.equal(parseScaled('.001', 3), 1n)
  assert.equal(parseScaled('2', 6), 2_000_000n)
  assert.equal(parseScaled('1.0001', 3), null)
  assert.equal(parseScaled('1.0000', 3), 1_000n)
  assert.equal(parseScaled('', 3), null)
  assert.equal(parseScaled('abc', 3), null)
})

test('opening margin includes the spread paid on entry', () => {
  // 10 SOL at a $100 mark, 25 bps half-spread: $100 of margin plus $2.50 of spread.
  assert.equal(openingMargin(10_000n, 100n * USD, 25n), 102_500_000n)
  assert.equal(openingMargin(10_000n, 100n * USD, 0n), 100n * USD)
})
