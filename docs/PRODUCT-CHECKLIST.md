# Shroud product checklist: volume and UX

Goal: a devnet perps venue people come back to and trade a lot on, with the best terminal UX we can ship.
Ordered by impact on volume. `[x]` done, `[~]` in progress, `[ ]` to do.

## P0: Stay up (no volume while the venue is down)
- [x] Production frontend on Vercel (root dir `app`, auto-deploys `main`, production public)
- [x] Operator on the Pi as a user service, published by Tailscale Funnel; Vercel `/api` points at it
- [x] Keeper, oracle and funder topped up from the deployer (2026-12-05)
- [ ] Keeper bot-check budget 90 → 6 per hour (~104 → ~8 SOL/month). Blocked: Pi SSH resets connections
- [ ] Operator auto-tops-up keeper and oracle from the funder (it already does this for bots)
- [ ] Alerts: uptime of `/api/health`, stale mark, and low balances (keeper, oracle, funder) to a channel the owner reads
- [ ] Status page or banner in the app when the price feed or keeper is degraded (StatusBar shows dots; make it explicit)

## P1: First trade in under a minute
- [ ] Starter SOL: the operator drips a small, one-time amount of devnet SOL to new wallets (per-wallet, per-IP and daily caps), so nobody is sent to faucet.solana.com
- [ ] One "Get started" flow: connect → starter SOL → register → claim test dUSDC → deposit, as a stepper with as few signatures as possible
- [ ] Suggested first trade (e.g. long SOL with a private stop at −3%) filled into the ticket after onboarding
- [ ] Clear toasts for every action: pending, confirmed (fill price, fees, explorer link), failed (plain reason and what to do)
- [ ] Mobile wallets: open-in-wallet links for Phantom and Solflare in-app browsers

## P2: Terminal UX (Hyperliquid-grade density, faster than polling)
- [ ] Mobile terminal: chart / trade / positions tabs and a bottom-sheet ticket
- [ ] Ticket: size presets (25/50/75/100% of buying power), leverage presets, private stop-loss and take-profit together
- [ ] Positions: close 25/50/100%, reverse, edit stop inline, PnL in USD and %
- [ ] Live updates via account subscriptions, optimistic UI after a fill
- [ ] Keyboard shortcuts (B / S to focus side, Enter to submit, Esc to clear) with a shortcut sheet
- [ ] Portfolio view: equity curve, realized PnL, trade history with CSV export
- [ ] Limit orders (needs a venue program change; after the above)

## P3: Growth loops
- [ ] Weekly trading seasons on the leaderboard (volume and PnL, people only), with countdown and past winners
- [ ] Shareable PnL card (image + link) after closing a trade; links carry a referral code
- [ ] Referrals: `?ref=` recorded by the indexer; referrer leaderboard
- [ ] Points for volume and private-stop use, shown in the header and leaderboard
- [ ] Shareable proof pages ("my stop was never on-chain in the clear")

## P4: Speed, quality, insight
- [ ] Terminal chunk (528 KB gz): lazy-load wallet adapters, chart and Arcium client
- [ ] Privacy-friendly funnel analytics: visit → connect → funded → first trade → second day
- [ ] Error reporting from the browser
- [ ] Accessibility and Lighthouse pass on landing and terminal
- [ ] End-to-end tests (Playwright) for onboarding and a trade with a devnet test wallet

## P5: Mainnet path (see shroud-mainnet-plan)
- [ ] Audit; Arcium mainnet MXE; Squads for upgrade authority
- [ ] Phoenix trading phase 2 on `phoenix-mainnet`
