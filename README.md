# Ghostline

**Private stop-losses for Phoenix perps on Solana.**

On Phoenix, a native stop-loss lives in a public on-chain account. Anyone can read the exact price where you plan to exit, and anyone can push the market there. Ghostline encrypts the trigger on your device and stores it in that form. An Arcium MPC cluster checks it against the on-chain Phoenix mark without ever decrypting it. When it fires, a bounded reduce-only order closes your position on Phoenix's existing order book.

- **Hidden:** your trigger price, and whether it's a stop-loss or a take-profit.
- **Public:** your position, entry, liquidation price, and the eventual fill.
- **Custody:** you keep it. Ghostline gets Phoenix's trading-only `position_authority`. It can close your position. It can never deposit, withdraw or re-delegate.

Status: design complete, build in progress for the Solana *Perps and Prediction Markets* hackathon (Dec 2026).

## How a Ghost Stop works

1. **Encrypt.** The app encrypts your trigger level for the Arcium MXE with x25519 + Rescue and binds it to this stop with a salted commitment.
2. **Delegate.** You sign Phoenix `DelegateTrader` once, making a Ghostline PDA your trading signer.
3. **Check.** Anyone can call `check_bucket`. The program reads the Phoenix mark itself; the caller can't supply a price. It then queues an MPC comparison of up to four encrypted triggers.
4. **Fire.** The verified callback writes only the stops that fired. Stops that didn't fire leave no per-stop record.
5. **Execute.** Anyone can call `execute_fired`. The PDA signs a reduce-only, all-or-none IOC close within your slippage cap, and the transaction reverts unless your position ends flat.

## Docs

| Doc | What it covers |
|---|---|
| [00 · Research](docs/00-research.md) | The pain, the evidence, why now, competitors, rejected ideas |
| [01 · Product and UX](docs/01-product-ux.md) | Users, screen flows and states, microcopy, business model, demo |
| [03 · Architecture](docs/03-architecture.md) | Accounts, instructions, Arcis circuits, Phoenix CPI, keeper, latency, testing, Ghost Margin |
| [04 · Decisions](docs/04-decisions.md) | **Read this second.** Where the specs disagreed and what we chose |
| [05 · Threat model](docs/05-threat-model.md) | Adversaries, leakage analysis, authority risk, MPC trust, risk register |
| [06 · Build plan](docs/06-build-plan.md) | Day-1 kill tests, six-day plan, demo script, scope cuts |
| [site/index.html](site/index.html) | Explainer and interactive prototype |

The specs were written independently by three outside models (Codex `gpt-6.2-sol`, pi `gpt-6.2-astra`, pi `grok-4.6`) from one shared context pack ([refs/context-pack.md](refs/context-pack.md)), then reconciled in 04.

## What a watcher can still learn

We say this up front because it's the product. For a long stop-loss, a watcher can know that your stop is somewhere between your public liquidation price and the lowest mark Ghostline has checked since you armed it. They learn the exact level only when it fires. A Phoenix native stop publishes the exact level from the moment you set it. See [decision D1](docs/04-decisions.md#d1-the-privacy-contract-what-a-watcher-can-learn) and [threat model §3](docs/05-threat-model.md).

## Stack

Solana · Anchor · [Arcium](https://docs.arcium.com) (Arcis circuits, Cerberus MPC) · [Phoenix Rise SDK](https://docs.phoenix.trade/sdk) (`phoenix-rise` CPI, Hawkeye views, LiteSVM fixtures) · TypeScript keeper and client.
