pub mod error;
pub mod instructions;
pub mod math;
pub mod state;
mod trading;

use anchor_lang::prelude::*;

use error::ErrorCode;
pub use instructions::*;
pub use state::*;
use trading::{execute_trade, require_initial_margin, within_bps, Side};

declare_id!("3YiPvueWE6VSDdyxvqhXmJneNQB8U7omAia4gb2J75Cj");

const MAX_DEMO_DEPOSIT: u64 = 100_000 * 1_000_000;
const STOP_LOSS: u8 = 1;
const TAKE_PROFIT: u8 = 2;

#[program]
pub mod paper_perps {
    use super::*;

    pub fn init_market(
        ctx: Context<InitMarket>,
        symbol: [u8; 8],
        initial_mark: u64,
        half_spread_bps: u16,
        max_mark_move_bps: u16,
        maintenance_margin_bps: u16,
    ) -> Result<()> {
        require!(initial_mark > 0, ErrorCode::InvalidPrice);
        require!(
            half_spread_bps < math::BPS_DENOMINATOR
                && maintenance_margin_bps < math::BPS_DENOMINATOR,
            ErrorCode::InvalidMarketConfig
        );

        ctx.accounts.market.set_inner(Market {
            admin: ctx.accounts.admin.key(),
            symbol,
            mark_price: initial_mark,
            mark_updated_slot: Clock::get()?.slot,
            half_spread_bps,
            max_mark_move_bps,
            maintenance_margin_bps,
            bump: ctx.bumps.market,
        });
        Ok(())
    }

    pub fn demo_move_mark(ctx: Context<DemoMoveMark>, new_mark: u64) -> Result<()> {
        let market = &mut ctx.accounts.market;
        let delta = market.mark_price.abs_diff(new_mark);
        require!(
            within_bps(delta, market.mark_price, market.max_mark_move_bps)?,
            ErrorCode::MarkMoveTooLarge
        );
        set_mark(market, new_mark)
    }

    pub fn admin_set_mark(ctx: Context<AdminSetMark>, new_mark: u64) -> Result<()> {
        set_mark(&mut ctx.accounts.market, new_mark)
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
            bump: ctx.bumps.trader,
        });
        Ok(())
    }

    pub fn demo_deposit(ctx: Context<DemoDeposit>, amount: u64) -> Result<()> {
        require!(amount <= MAX_DEMO_DEPOSIT, ErrorCode::DepositTooLarge);
        let trader = &mut ctx.accounts.trader;
        trader.collateral = trader
            .collateral
            .checked_add(amount)
            .ok_or(ErrorCode::MathOverflow)?;
        Ok(())
    }

    pub fn withdraw(ctx: Context<Withdraw>, amount: u64) -> Result<()> {
        let trader = &mut ctx.accounts.trader;
        let collateral = trader
            .collateral
            .checked_sub(amount)
            .ok_or(ErrorCode::InsufficientCollateral)?;
        if trader.base_lots != 0 {
            require_initial_margin(
                collateral,
                trader.base_lots,
                trader.entry_price,
                ctx.accounts.market.mark_price,
            )?;
        }
        trader.collateral = collateral;
        Ok(())
    }

    pub fn delegate_trader(
        ctx: Context<DelegateTrader>,
        new_position_authority: Pubkey,
    ) -> Result<()> {
        ctx.accounts.trader.position_authority = new_position_authority;
        Ok(())
    }

    pub fn place_market_order(
        ctx: Context<PlaceMarketOrder>,
        side: u8,
        base_lots: u64,
        limit_price: u64,
        reduce_only: bool,
    ) -> Result<()> {
        let side = Side::parse(side)?;
        let fill_price = side.fill_price(&ctx.accounts.market)?;
        require!(
            side.adverse_move(fill_price, limit_price) == 0,
            ErrorCode::LimitPriceExceeded
        );
        execute_trade(
            &ctx.accounts.market,
            &mut ctx.accounts.trader,
            side,
            base_lots,
            fill_price,
            reduce_only,
        )
    }

    pub fn place_native_stop(
        ctx: Context<PlaceNativeStop>,
        trigger_price: u64,
        kind: u8,
        slippage_bps: u16,
    ) -> Result<()> {
        require!(trigger_price > 0, ErrorCode::InvalidPrice);
        require!(
            matches!(kind, STOP_LOSS | TAKE_PROFIT),
            ErrorCode::InvalidStopKind
        );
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
        let trader = &mut ctx.accounts.trader;
        let stop = &mut ctx.accounts.native_stop;
        require!(
            stop.active && trader.base_lots != 0,
            ErrorCode::NotTriggered
        );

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
        require!(
            within_bps(adverse_move, stop.trigger_price, stop.slippage_bps)?,
            ErrorCode::LimitPriceExceeded
        );

        let lots = trader.base_lots.unsigned_abs();
        execute_trade(market, trader, side, lots, fill_price, true)?;
        stop.active = false;
        Ok(())
    }
}

fn set_mark(market: &mut Account<Market>, new_mark: u64) -> Result<()> {
    require!(new_mark > 0, ErrorCode::InvalidPrice);
    let previous_mark = market.mark_price;
    let slot = Clock::get()?.slot;
    market.mark_price = new_mark;
    market.mark_updated_slot = slot;
    emit!(MarkUpdated {
        market: market.key(),
        previous_mark,
        new_mark,
        slot
    });
    Ok(())
}
