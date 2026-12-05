# Shroud product checklist: volume and UX

Goal: a devnet perps venue people come back to and trade a lot on, with the best terminal UX we can ship.
Ordered by impact on volume. `[x]` done, `[~]` in progress, `[ ]` to do.

## P0: Stay up (no volume while the venue is down)
- [x] Production frontend on Vercel (root dir `app`, auto-deploys `main`, production public)
- [x] Operator in Docker (`onchain/ghostline_mxe/deploy/docker/up.sh`): isolated container plus a Tailscale Funnel sidecar at `shroud-api.tail1be00b.ts.net`; Vercel `/api` points at it (the Pi went offline on 2026-12-05)
- [ ] Move the operator containers to an always-on host (today they run on a laptop)
- [x] Keeper, oracle and funder topped up from the deployer (2026-12-05)
- [x] Keeper bot-check budget 90 → 6 per hour (bots only; people's stops stay uncapped) (~104 → ~8 SOL/month)
- [x] Operator auto-tops-up keeper and oracle from the funder (it already does this for bots)
- [ ] Alerts: uptime of `/api/health`, stale mark, and low balances (keeper, oracle, funder) to a channel the owner reads
- [x] In-app banner when the price feed, keeper or indexer is degraded (no external status page)

## P1: First trade in under a minute
- [x] Starter SOL: the operator drips a small, one-time amount of devnet SOL to new wallets (per-wallet, per-IP and daily caps), so nobody is sent to faucet.solana.com
- [~] One "Get started" flow in the ticket's main button: connect → starter SOL → create account + claim dUSDC + deposit, as few signatures as possible
- [~] Clear toasts for every action: pending, confirmed (fill price, size, explorer link), failed (plain reason and next step)
- [x] Pre-connect preview: ticket math against a $10,000 preview balance and the cyan private-stop line on the chart, instead of dashes
- [x] Reload test dUSDC whenever equity is low (today the faucet hides once collateral > 0)
- [x] Live updates right after a fill: refresh immediately, account subscriptions, optimistic rows (drop the 2.5 s wait)
- [x] Funnel analytics (visit → connect → funded → first trade → day 2) and browser error reporting
- [x] Leaderboard defaults to people, ranks by volume across all markets

## P2: Terminal UX (Hyperliquid-grade)
Ticket and positions (pure UI, ship first):
- [x] Size presets 25/50/75/100% of buying power, SOL ⇄ USD toggle, leverage chips 1/2/5/10×; fix the leverage figure to include the existing position
- [x] Bid/ask on the Long/Short buttons; slippage setting; reduce-only
- [x] Positions: notional, leverage, ROE %, close 25/50/100%, reverse, inline "edit private stop" (cancel + re-arm in one signature, breakeven chip)
- [x] Positions and equity across all markets (no "where did my position go" on market switch); deposit / withdraw drawer
- [x] Chart: OHLCV crosshair readout, 4h timeframe, drag the stop line to set the trigger, toggle public stops
- [x] Persist ticket preferences across market switches; keyboard shortcuts with a shortcut sheet
- [x] Trade history tab that persists (replaces the ephemeral Activity tab); compact bottom tabs for more chart
One-click trading:
- [x] Session keys: approve once, then trade without a wallet pop-up per order. Needed new paper_perps instructions (`open_session`, `place_market_order_session`, `close_session`), because private stops already hold `delegate_trader`; one-click orders pause while a stop is armed
Mobile:
- [x] Chart / Trade / Positions tabs with a sticky Long/Short bar and bottom-sheet ticket; one-row header
- [x] 44 px touch targets; no auto-focus keyboard in the market picker; tap tooltips; toasts at the top
- [x] Open-in-wallet links for Phantom and Solflare in-app browsers
Later:
- [ ] Private take-profit alongside the private stop-loss (needs a second stop account or a bracket circuit in ghostline_mxe)
- [ ] Private trailing stops (trail distance encrypted)
- [ ] Limit orders: only on the Phoenix (mainnet) path, not paper_perps

## P3: Growth loops
- [ ] Trader profiles from the leaderboard (open positions, recent trades)
- [ ] Alerts: stop fired, near liquidation, price level (browser notifications)
- [ ] Weekly trading seasons on the leaderboard (volume and PnL, people only), with countdown and past winners
- [ ] Shareable PnL card (image + link) after closing a trade, with the zero-leak proof; links carry a referral code
- [ ] Referrals: `?ref=` recorded by the indexer; referrer leaderboard
- [ ] Points for volume and private-stop use, shown in the header and leaderboard

## P4: Speed, quality, insight
- [ ] SOL-PERP spread review (25 bps half-spread is wide); show spread cost per market
- [ ] Terminal chunk (528 KB gz): lazy-load wallet adapters, chart and Arcium client
- [ ] Accessibility and Lighthouse pass on landing and terminal
- [ ] End-to-end tests (Playwright) for onboarding and a trade with a devnet test wallet

## P5: Mainnet path (see shroud-mainnet-plan)
- [ ] Audit; Arcium mainnet MXE; Squads for upgrade authority
- [ ] Phoenix trading phase 2 on `phoenix-mainnet`
