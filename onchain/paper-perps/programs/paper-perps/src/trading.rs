use anchor_lang::prelude::*;

use crate::{error::ErrorCode, math, state::*};

#[derive(Clone, Copy)]
pub(crate) enum Side {
    Buy = 0,
    Sell = 1,
}

impl Side {
    pub(crate) fn parse(side: u8) -> Result<Self> {
        match side {
            0 => Ok(Self::Buy),
            1 => Ok(Self::Sell),
            _ => err!(ErrorCode::InvalidSide),
        }
    }

    pub(crate) fn fill_price(self, market: &Market) -> Result<u64> {
        math::price_with_bps(
            market.mark_price,
            market.half_spread_bps,
            matches!(self, Self::Buy),
        )
        .ok_or_else(|| error!(ErrorCode::MathOverflow))
    }

    pub(crate) fn adverse_move(self, price: u64, reference: u64) -> u64 {
        match self {
            Self::Buy => price.saturating_sub(reference),
            Self::Sell => reference.saturating_sub(price),
        }
    }
}

pub(crate) fn within_bps(delta: u64, reference: u64, bps: u16) -> Result<bool> {
    let scaled_delta = i128::from(delta)
        .checked_mul(i128::from(math::BPS_DENOMINATOR))
        .ok_or(ErrorCode::MathOverflow)?;
    let bound = i128::from(reference)
        .checked_mul(i128::from(bps))
        .ok_or(ErrorCode::MathOverflow)?;
    Ok(scaled_delta <= bound)
}

pub(crate) fn require_initial_margin(
    collateral: u64,
    base_lots: i64,
    entry_price: u64,
    mark_price: u64,
) -> Result<()> {
    let sufficient = math::has_margin(
        collateral,
        base_lots,
        entry_price,
        mark_price,
        math::INITIAL_MARGIN_BPS,
    )
    .ok_or(ErrorCode::MathOverflow)?;
    require!(sufficient, ErrorCode::InsufficientMargin);
    Ok(())
}

pub(crate) fn execute_trade(
    market: &Market,
    trader: &mut Account<Trader>,
    side: Side,
    lots: u64,
    fill_price: u64,
    reduce_only: bool,
) -> Result<()> {
    require!(lots > 0, ErrorCode::InvalidSize);

    let old_lots = trader.base_lots;
    let old_size = old_lots.unsigned_abs();
    let direction: i128 = match side {
        Side::Buy => 1,
        Side::Sell => -1,
    };
    let opposes_position = i128::from(old_lots.signum()) == -direction;
    if reduce_only {
        require!(
            opposes_position && lots <= old_size,
            ErrorCode::InvalidReduceOnly
        );
    }

    let delta = i128::from(lots)
        .checked_mul(direction)
        .ok_or(ErrorCode::MathOverflow)?;
    let new_lots = i128::from(old_lots)
        .checked_add(delta)
        .and_then(|value| i64::try_from(value).ok())
        .ok_or(ErrorCode::MathOverflow)?;

    let mut collateral = trader.collateral;
    let mut realized_pnl = trader.realized_pnl;
    let entry_price = if opposes_position {
        let closed_lots = i128::from(lots.min(old_size))
            .checked_mul(i128::from(old_lots.signum()))
            .and_then(|value| i64::try_from(value).ok())
            .ok_or(ErrorCode::MathOverflow)?;
        let pnl = math::pnl(closed_lots, trader.entry_price, fill_price)
            .ok_or(ErrorCode::MathOverflow)?;
        collateral = i128::from(collateral)
            .checked_add(pnl)
            .ok_or(ErrorCode::MathOverflow)?
            .try_into()
            .map_err(|_| {
                if pnl < 0 {
                    ErrorCode::InsufficientCollateral
                } else {
                    ErrorCode::MathOverflow
                }
            })?;
        realized_pnl = i128::from(realized_pnl)
            .checked_add(pnl)
            .and_then(|value| i64::try_from(value).ok())
            .ok_or(ErrorCode::MathOverflow)?;

        match lots.cmp(&old_size) {
            std::cmp::Ordering::Less => trader.entry_price,
            std::cmp::Ordering::Equal => 0,
            std::cmp::Ordering::Greater => fill_price,
        }
    } else {
        math::weighted_entry(old_size, trader.entry_price, lots, fill_price)
            .ok_or(ErrorCode::MathOverflow)?
    };

    if !opposes_position || lots > old_size {
        require_initial_margin(collateral, new_lots, entry_price, market.mark_price)?;
    }

    trader.sequence = trader
        .sequence
        .checked_add(1)
        .ok_or(ErrorCode::MathOverflow)?;
    trader.collateral = collateral;
    trader.realized_pnl = realized_pnl;
    trader.base_lots = new_lots;
    trader.entry_price = entry_price;
    emit!(Fill {
        trader: trader.key(),
        side: side as u8,
        lots,
        price: fill_price,
        remaining_base_lots: new_lots,
    });
    Ok(())
}
