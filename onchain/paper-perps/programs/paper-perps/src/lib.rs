//! Shroud devnet perps venue.
//!
//! Its interface mirrors Phoenix perpetuals, which has no devnet deployment: traders delegate a
//! `position_authority` (Phoenix `DelegateTrader`), and closes are `place_market_order` with the
//! Phoenix `ReduceOnly` flag (128) and a price limit. The mark is published by an oracle authority
//! (a relayer posting the real SOL/USD price) and every order requires a fresh mark. Collateral is a
//! real SPL token held in a program vault. Unlike Phoenix there is no order book: fills are against
//! the venue at mark ± half-spread, and on devnet the collateral token comes from a rate-limited faucet.

pub mod error;
pub mod instructions;
pub mod math;
pub mod state;
mod trading;

use anchor_lang::prelude::*;
use anchor_spl::token::{self, MintTo, Transfer};

use error::ErrorCode;
pub use instructions::*;
pub use state::*;
use trading::{execute_trade, liquidate_position, require_initial_margin, within_bps, Side};

declare_id!("3YiPvueWE6VSDdyxvqhXmJneNQB8U7omAia4gb2J75Cj");

/// Phoenix `OrderFlags::ReduceOnly`.
pub const REDUCE_ONLY: u8 = 128;
pub const STOP_LOSS: u8 = 1;
pub const TAKE_PROFIT: u8 = 2;
/// A single relayer update may not move the mark more than this (sanity bound, not a price limit).
pub const MAX_MARK_UPDATE_BPS: u16 = 1_000;
pub const FAUCET_MAX: u64 = 10_000 * 1_000_000;
pub const FAUCET_COOLDOWN_SECS: i64 = 12 * 60 * 60;

fn market_signer_seeds(market: &Market) -> [&[u8]; 4] {
    [MARKET_SEED, MARKET_VERSION, market.symbol.as_ref(), std::slice::from_ref(&market.bump)]
}

#[program]
pub mod paper_perps {
    use super::*;

    pub fn init_market(
        ctx: Context<InitMarket>,
        symbol: [u8; 8],
        initial_mark: u64,
        half_spread_bps: u16,
        maintenance_margin_bps: u16,
        max_staleness_slots: u64,
        oracle_authority: Pubkey,
    ) -> Result<()> {
        require!(initial_mark > 0, ErrorCode::InvalidPrice);
        require!(
            half_spread_bps < math::BPS_DENOMINATOR
                && maintenance_margin_bps < math::INITIAL_MARGIN_BPS
                && max_staleness_slots > 0,
            ErrorCode::InvalidMarketConfig
        );
        let clock = Clock::get()?;
        ctx.accounts.market.set_inner(Market {
            admin: ctx.accounts.admin.key(),
            symbol,
            oracle_authority,
            max_staleness_slots,
            mark_price: initial_mark,
            mark_updated_slot: clock.slot,
            mark_publish_ts: clock.unix_timestamp,
            half_spread_bps,
            maintenance_margin_bps,
            collateral_mint: ctx.accounts.collateral_mint.key(),
            vault: ctx.accounts.vault.key(),
            total_collateral: 0,
            insurance: 0,
            bad_debt: 0,
            bump: ctx.bumps.market,
        });
        Ok(())
    }

    pub fn set_oracle_authority(ctx: Context<SetOracleAuthority>, oracle_authority: Pubkey) -> Result<()> {
        ctx.accounts.market.oracle_authority = oracle_authority;
        Ok(())
    }

    /// Posted by the price relayer. `publish_ts` is the source timestamp of the price.
    pub fn update_mark(ctx: Context<UpdateMark>, price: u64, publish_ts: i64) -> Result<()> {
        require!(price > 0, ErrorCode::InvalidPrice);
        let market = &mut ctx.accounts.market;
        require!(publish_ts > market.mark_publish_ts, ErrorCode::StalePublishTime);
        let delta = market.mark_price.abs_diff(price);
        require!(within_bps(delta, market.mark_price, MAX_MARK_UPDATE_BPS)?, ErrorCode::MarkMoveTooLarge);
        let previous_mark = market.mark_price;
        let slot = Clock::get()?.slot;
        market.mark_price = price;
        market.mark_updated_slot = slot;
        market.mark_publish_ts = publish_ts;
        emit!(MarkUpdated { market: market.key(), previous_mark, new_mark: price, slot, publish_ts });
        Ok(())
    }

    pub fn register_trader(ctx: Context<RegisterTrader>, index: u8) -> Result<()> {
        let _ = index; // Used by the PDA constraint.
        let authority = ctx.accounts.authority.key();
        ctx.accounts.trader.set_inner(Trader {
            authority,
            position_authority: authority,
            market: ctx.accounts.market.key(),
            collateral: 0,
            base_lots: 0,
            entry_price: 0,
            realized_pnl: 0,
            sequence: 0,
            position_epoch: 0,
            last_fill_price: 0,
            volume_quote: 0,
            trade_count: 0,
            liquidations: 0,
            created_slot: Clock::get()?.slot,
            bump: ctx.bumps.trader,
        });
        Ok(())
    }

    /// Devnet only. Mints test collateral (dUSDC) to the caller, at most once per 12 hours.
    pub fn faucet(ctx: Context<Faucet>, amount: u64) -> Result<()> {
        require!(amount > 0 && amount <= FAUCET_MAX, ErrorCode::FaucetTooLarge);
        let now = Clock::get()?.unix_timestamp;
        let claim = &mut ctx.accounts.claim;
        require!(now >= claim.next_claim_ts, ErrorCode::FaucetCooldown);
        claim.next_claim_ts = now + FAUCET_COOLDOWN_SECS;
        let market = &ctx.accounts.market;
        let seeds = market_signer_seeds(market);
        token::mint_to(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                MintTo {
                    mint: ctx.accounts.collateral_mint.to_account_info(),
                    to: ctx.accounts.ata.to_account_info(),
                    authority: market.to_account_info(),
                },
                &[&seeds],
            ),
            amount,
        )
    }

    /// Devnet only. Funds the vault that pays winning traders (the venue is the counterparty).
    pub fn seed_house(ctx: Context<SeedHouse>, amount: u64) -> Result<()> {
        let market = &ctx.accounts.market;
        let seeds = market_signer_seeds(market);
        token::mint_to(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                MintTo {
                    mint: ctx.accounts.collateral_mint.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                    authority: market.to_account_info(),
                },
                &[&seeds],
            ),
            amount,
        )
    }

    pub fn deposit(ctx: Context<MoveCollateral>, amount: u64) -> Result<()> {
        require!(amount > 0, ErrorCode::InvalidSize);
        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.key(),
                Transfer {
                    from: ctx.accounts.ata.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                    authority: ctx.accounts.authority.to_account_info(),
                },
            ),
            amount,
        )?;
        let trader = &mut ctx.accounts.trader;
        trader.collateral = trader.collateral.checked_add(amount).ok_or(ErrorCode::MathOverflow)?;
        let market = &mut ctx.accounts.market;
        market.total_collateral = market.total_collateral.saturating_add(amount);
        Ok(())
    }

    pub fn withdraw(ctx: Context<MoveCollateral>, amount: u64) -> Result<()> {
        require!(amount > 0, ErrorCode::InvalidSize);
        let trader = &mut ctx.accounts.trader;
        let collateral = trader.collateral.checked_sub(amount).ok_or(ErrorCode::InsufficientCollateral)?;
        if trader.base_lots != 0 {
            ctx.accounts.market.require_fresh(Clock::get()?.slot)?;
            require_initial_margin(collateral, trader.base_lots, trader.entry_price, ctx.accounts.market.mark_price)?;
        }
        trader.collateral = collateral;
        let market = &ctx.accounts.market;
        let seeds = market_signer_seeds(market);
        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                Transfer {
                    from: ctx.accounts.vault.to_account_info(),
                    to: ctx.accounts.ata.to_account_info(),
                    authority: market.to_account_info(),
                },
                &[&seeds],
            ),
            amount,
        )?;
        let market = &mut ctx.accounts.market;
        market.total_collateral = market.total_collateral.saturating_sub(amount);
        Ok(())
    }

    pub fn delegate_trader(ctx: Context<DelegateTrader>) -> Result<()> {
        ctx.accounts.trader.position_authority = ctx.accounts.new_position_authority.key();
        Ok(())
    }

    /// Immediate-or-cancel market order. `flags & REDUCE_ONLY` makes it reduce-only.
    pub fn place_market_order(
        ctx: Context<PlaceMarketOrder>,
        side: u8,
        base_lots: u64,
        price_limit: u64,
        flags: u8,
    ) -> Result<()> {
        let market = &ctx.accounts.market;
        market.require_fresh(Clock::get()?.slot)?;
        let side = Side::parse(side)?;
        let fill_price = side.fill_price(market)?;
        require!(side.adverse_move(fill_price, price_limit) == 0, ErrorCode::LimitPriceExceeded);
        execute_trade(market, &mut ctx.accounts.trader, side, base_lots, fill_price, flags & REDUCE_ONLY != 0)
    }

    /// Permissionless: closes a position whose equity is below maintenance margin.
    pub fn liquidate(ctx: Context<Liquidate>) -> Result<()> {
        ctx.accounts.market.require_fresh(Clock::get()?.slot)?;
        let market = &mut ctx.accounts.market;
        liquidate_position(market, &mut ctx.accounts.trader)
    }

    /// A public stop, like Phoenix's native stop-loss: anyone can read its trigger.
    pub fn place_native_stop(ctx: Context<PlaceNativeStop>, trigger_price: u64, kind: u8, slippage_bps: u16) -> Result<()> {
        require!(trigger_price > 0, ErrorCode::InvalidPrice);
        require!(matches!(kind, STOP_LOSS | TAKE_PROFIT), ErrorCode::InvalidStopKind);
        ctx.accounts.native_stop.set_inner(NativeStop {
            trader: ctx.accounts.trader.key(),
            trigger_price,
            kind,
            slippage_bps,
            active: true,
            bump: ctx.bumps.native_stop,
        });
        Ok(())
    }

    pub fn cancel_native_stop(ctx: Context<CancelNativeStop>) -> Result<()> {
        ctx.accounts.native_stop.active = false;
        Ok(())
    }

    pub fn crank_native_stop(ctx: Context<CrankNativeStop>) -> Result<()> {
        let market = &ctx.accounts.market;
        market.require_fresh(Clock::get()?.slot)?;
        let trader = &mut ctx.accounts.trader;
        let stop = &mut ctx.accounts.native_stop;
        require!(stop.active && trader.base_lots != 0, ErrorCode::NotTriggered);

        let is_long = trader.base_lots > 0;
        let trigger_reached = match (is_long, stop.kind) {
            (true, STOP_LOSS) | (false, TAKE_PROFIT) => market.mark_price <= stop.trigger_price,
            (true, TAKE_PROFIT) | (false, STOP_LOSS) => market.mark_price >= stop.trigger_price,
            _ => return err!(ErrorCode::InvalidStopKind),
        };
        require!(trigger_reached, ErrorCode::NotTriggered);

        let side = if is_long { Side::Sell } else { Side::Buy };
        let fill_price = side.fill_price(market)?;
        let adverse_move = side.adverse_move(fill_price, stop.trigger_price);
        require!(within_bps(adverse_move, stop.trigger_price, stop.slippage_bps)?, ErrorCode::LimitPriceExceeded);

        let lots = trader.base_lots.unsigned_abs();
        execute_trade(market, trader, side, lots, fill_price, true)?;
        stop.active = false;
        Ok(())
    }
}
