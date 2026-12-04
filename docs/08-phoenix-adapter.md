# 08 · Phoenix adapter (`shroud_phoenix`)

Status on 2026-12-04, branch `phoenix-mainnet`. This is the mainnet program. The devnet program `ghostline_mxe` and the `paper_perps` venue are unchanged and stay out of audit scope.

## Design

- **Separate program.** An Arcium MXE is bound to its program id, so mainnet needs a new deployment anyway. A second program (`programs/shroud_phoenix`) keeps the devnet build byte-for-byte as it was, without `#[cfg]` inside Anchor account structs. Pure logic is in `src/logic.rs`; Phoenix and Hawkeye encoding and decoding are in `src/phoenix.rs`.
- **Prices are Phoenix ticks** for the market. The browser encrypts the trigger in ticks, and the circuit compares it with the Hawkeye mark in ticks. The program never converts units, except for the average fill in the Proof.
- **Mark:** Hawkeye `ViewBbo` returns `mark_price_ticks` and `mark_price_last_updated_slot`. The program requires `mark > 0`, `mark_slot <= now` and `now - mark_slot <= max_mark_age_slots` (at most 150). Callers never supply a price.
- **Position and epoch:** read from the Phoenix trader account (`phoenix-rise-accounts`, zero-copy):
  - `authority` and `position_authority`;
  - the signed base lots and `position_sequence_number` for the market's asset.
  - The armed epoch is the position sequence number. `execute_fired` also requires the trader account and Hawkeye `ViewMarginForAsset` to agree before trading.
- **Close:**
  - The per-trader delegate PDA `["delegate", trader]` (set by the owner with Phoenix `DelegateTrader`) signs `PlaceMarketOrder`.
  - The order is immediate-or-cancel, `ReduceOnly`, and all-or-none (`min_base_lots_to_fill = size`). It uses `SelfTradeBehavior::Abort`, `last_valid_slot = now`, and a limit equal to the tighter of the bounds around the fired mark and the current mark.
  - After the CPI the program requires the matching-engine response to show the full size filled and nothing posted. Both the trader account and Hawkeye must then show the position flat.
- **Stops are per trader and market:** `["stop", trader, market]`. The nonce domain is `shroud:phoenix:stop:v1:nonce`. The circuit (`check_stop_bound`) is unchanged.
- **Governance:**
  - `init_config` requires the signer to be the program's upgrade authority, checked through ProgramData.
  - Venue addresses are fixed at init.
  - Parameters have hard upper bounds (`logic.rs`), and admin transfer takes two steps.
  - The guardian can pause, and only the admin can unpause. Pause blocks `create_stop`, `check_stop` and `execute_fired`. Owners can still cancel and close, and anyone can retire.
- **Markets:** the admin adds Phoenix orderbooks. The orderbook discriminator is checked, the asset id and tick size are read from its header, and the spline must be Phoenix's canonical `["spline", orderbook]` PDA. A disabled market blocks checks and executions as well as arming.
- **Trader-index accounts** (remaining accounts) must be Phoenix-owned and exactly Phoenix's canonical `["global_trader_index", i]` and `["active_trader_buffer", i]` PDAs, in order.
- **Hot and cold traders.** A trader with any resting order is *hot*: Phoenix keeps the live position in the active trader buffer. The `hotcold` test shows Phoenix also keeps the trader account in step: lots and sequence after add, close, reopen and flip are the same as in the buffer and in Hawkeye. A flat hot trader keeps a zero-lot entry, which Shroud treats as no position. Execute still cross-checks Hawkeye before trading.
- **Deadlines are absolute slots,** all fixed at check time from one config snapshot: the pending deadline (`now + pending_timeout`) and the fire deadline (`sample slot + fire_ttl`). Config changes cannot extend outstanding work. Config requires `fire_ttl > pending_timeout`, so any accepted callback leaves a usable fire window.
- **Cooldown:** a completed check starts the cooldown. A late or paused callback is discarded without starting a new cooldown. An aborted computation does count against it, so a failing computation cannot be requeued in a loop.
- **Circuit registration** (`init_check_stop_bound_comp_def`) requires the admin, so it runs after `init_config`.
- **Stop lifetime:** `expires_slot = created + max_stop_lifetime_slots` (at most about 30 days). After it, the stop can no longer be checked, and anyone can retire it.
- **Live controls:** the close uses the tighter of the stop's own slippage and the *current* cap. A callback that arrives while Shroud is paused is discarded, and the stop is re-armed.

## Verified (LiteSVM with the deployed mainnet Phoenix, Ember and Hawkeye programs)

Run: `cd onchain/phoenix-kill-tests && PHOENIX_MAINNET_BPF_PROGRAMS=1 cargo test -- --nocapture --test-threads=1`. Build the program first with `cargo-build-sbf --arch v3`.

| Test | Result |
|---|---|
| `k1_authority`: delegated position authority | The delegate closes reduce-only (38k CU). It cannot withdraw or re-delegate (`IncorrectAuthority`). Revocation works. The owner keeps trading and withdrawal rights. **The delegate can open new exposure**; only Shroud's code prevents it. |
| `k1_authority`: Hawkeye views | `ViewBbo` returns the mark and its update slot. `ViewMarginForAsset` returns signed lots. Phoenix itself rejects trading on a stale mark. |
| `epoch`: position lifetime | `position_sequence_number` stays the same across add and reduce. It changes on reopen and on flip, and is absent when flat. Trader-account lots equal Hawkeye at every step. |
| `shroud::execute_closes_through_phoenix_with_pda_signature` | PDA-signed sell close: flat; fill 149,447 ticks against a best bid of 149,500; 132k CU. A second execute → `StopNotFired`. |
| `shroud::execute_closes_a_short_by_buying` | Buy close: flat; fill 150,552 ticks against a best ask of 150,500. |
| `shroud::execute_rejects_stale_mark_expired_fire_and_reopened_position` | Stale mark → `StaleMark`. Expired fire → `StopNotExecutable`, then retire. Close-and-reopen on the same side → `StopNotExecutable`; the new position is untouched; retire. |
| `shroud::slippage_bound_holds_all_or_none` | A floor above the book → the transaction fails with no partial fill; the stop stays `FIRED`. |
| `shroud::arming_rules_pause_and_revocation` | `NoPosition`, `SideMismatch`, `EpochMismatch`, `InvalidDelegate`. The guardian cannot unpause. Pause blocks arming and execute, while cancel works. Revoked delegation → retire. |
| `shroud::init_config_requires_the_upgrade_authority` | A non-authority → `Unauthorized`. |
| `shroud::live_risk_controls_apply_to_existing_stops` | Disabled market → `MarketDisabled`. A cap lowered from 1% to 0.1% blocks a close that 1% would allow, and restoring the cap allows it. `fire_ttl <= pending_timeout` → `ParamOutOfRange`. |
| `shroud::stops_expire_and_can_then_be_retired` | A live stop cannot be retired (`StopStillExecutable`). After `expires_slot` it can be. |
| `shroud::registration_and_trader_index_accounts_are_canonical` | A market with another market's spline → `WrongMarket`. Swapped trader-index accounts → `BadTraderIndex`, with no trade. |
| `hotcold` | A resting order makes the trader hot. While hot, trader-account lots and sequence equal the active trader buffer, and lots equal Hawkeye, after add, close, reopen and flip. |
| `shroud::execute_works_for_a_hot_trader` | Stop armed, then the owner rests an order (hot): the fired stop closes the position (147k CU). |
| `k4_size` | With an ALT: `execute_fired` is 303–331 bytes and `check_stop` is 327–355 bytes, for 1–8 global-trader-index and active-trader-buffer accounts each. Without an ALT, `check_stop` exceeds 1,232 bytes once there are 4 of each. |
| `shroud_phoenix` unit tests (`cargo test -p shroud_phoenix --lib`) | Deadlines, freshness, the close bound, the average fill, and **byte parity of the order, `ViewBbo` and `ViewMarginForAsset` encodings with `phoenix-rise-ix` 0.15.0**. |

The MPC check and callback cannot run in LiteSVM. Tests write the stop account exactly as the firing callback does. The callback follows devnet v3 (verified end to end on devnet, Proof #19). The deadline, pause and cooldown rules above are new, so `check_stop` and the callback on `shroud_phoenix` are untested until an Arcium run (below).

## Not verified / open for the audit

- [unverified] That Phoenix keeps the trader account in step for hot traders in every path, including liquidation, ADL and the uncross crank. Only order placement was measured. Execute fails closed if the trader account and Hawkeye disagree on lots; a sequence-only divergence would not be caught.
- **Client rule (nonce):** the nonce is derived from the stop address and the client's X25519 public key, and the stop address repeats for a trader and market. The client must use a fresh random X25519 key for every stop. `app/src/ghost.ts` does this (`randomSecretKey()` per stop). A client that reuses the key would reuse the Rescue keystream.
- `position_sequence_number` is a u8. The epoch check would be fooled only if exactly a multiple of 256 position events (owner trades or liquidations) happened within the stop's lifetime, which is at most about 30 days.
- **Reveal boundary:** a firing MPC result puts the level in the callback's public transaction data. This happens even if the callback is then discarded as late, paused or canceled. The level is public from the firing result onwards, not from an accepted on-chain fire.
- **Fees:** the slippage bound is on the order price, before fees. The Proof's fill price is in ticks, from the quote lots Phoenix reports: net of the taker fee on a sell (`quote_out`) and gross on a buy (`quote_in`). So a sell can net slightly below the floor (149,447 against a 149,500 bid) and a buy slightly above the ceiling (150,552 against 150,500).
- Not yet tested: partially sufficient liquidity (the test has none eligible), a real encrypted queue → callback → Phoenix close on a mainnet Arcium cluster, and Arcium offset reuse.
- Shroud pins the trader-index addresses but does not check that every overflow arena is present; that is left to Phoenix and Hawkeye, which require complete arena lists [unverified on mainnet]. Deriving the PDAs costs CU per arena; with more than 32 arenas in total, Shroud rejects the call.
- Liquidations, ADL and market halts in Phoenix while a stop is fired have not been exercised.
- `check_stop` and `execute_fired` need a v0 transaction with an ALT. Execute uses about 132k CU (147k for a hot trader); keepers should request 300k.
- Phoenix `BETA` deployment ids exist in the SDK. Mainnet config must use the `PROD` ids (`EtrnLz…`, Hawkeye `RiSeVw…`).

## Remaining work before mainnet

1. Arcium mainnet MXE for `shroud_phoenix`: init the `check_stop_bound` computation definition and verify the circuit hash against the audited one.
2. Client: Phoenix trader discovery, `DelegateTrader` in the arming transaction, tick conversion, an ALT for keepers, and a mainnet indexer (Proofs, stop events).
3. Keeper service for mainnet (D4 economics), with a dedicated RPC.
4. Governance: hand the upgrade authority and admin to a Squads multisig with a timelock, and set a guardian key.
5. Audit of `programs/shroud_phoenix`, `encrypted-ixs` (`check_stop_bound`; remove the legacy circuits), and client encryption.
