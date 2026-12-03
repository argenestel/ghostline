use anchor_lang::prelude::*;

use crate::{error::ErrorCode, state::*};

#[derive(Accounts)]
#[instruction(symbol: [u8; 8])]
pub struct InitMarket<'info> {
    #[account(init, payer = admin, space = 8 + Market::INIT_SPACE, seeds = [b"market", symbol.as_ref()], bump)]
    pub market: Account<'info, Market>,
    #[account(mut)]
    pub admin: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct DemoMoveMark<'info> {
    #[account(mut)]
    pub market: Account<'info, Market>,
}

#[derive(Accounts)]
pub struct AdminSetMark<'info> {
    #[account(mut, has_one = admin @ ErrorCode::Unauthorized)]
    pub market: Account<'info, Market>,
    pub admin: Signer<'info>,
}

#[derive(Accounts)]
#[instruction(index: u8)]
pub struct RegisterTrader<'info> {
    pub market: Account<'info, Market>,
    #[account(
        init, payer = authority, space = 8 + Trader::INIT_SPACE,
        seeds = [b"trader", authority.key().as_ref(), index.to_le_bytes().as_ref()], bump,
    )]
    pub trader: Account<'info, Trader>,
    #[account(mut)]
    pub authority: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct DemoDeposit<'info> {
    #[account(mut, has_one = authority @ ErrorCode::Unauthorized)]
    pub trader: Account<'info, Trader>,
    pub authority: Signer<'info>,
}

#[derive(Accounts)]
pub struct Withdraw<'info> {
    pub market: Account<'info, Market>,
    #[account(mut, has_one = authority @ ErrorCode::Unauthorized, has_one = market @ ErrorCode::WrongMarket)]
    pub trader: Account<'info, Trader>,
    pub authority: Signer<'info>,
}

#[derive(Accounts)]
pub struct DelegateTrader<'info> {
    #[account(mut, has_one = authority @ ErrorCode::Unauthorized)]
    pub trader: Account<'info, Trader>,
    pub authority: Signer<'info>,
}

#[derive(Accounts)]
pub struct PlaceMarketOrder<'info> {
    pub market: Account<'info, Market>,
    #[account(
        mut, has_one = market @ ErrorCode::WrongMarket,
        constraint = trader.can_trade(signer.key()) @ ErrorCode::Unauthorized,
    )]
    pub trader: Account<'info, Trader>,
    pub signer: Signer<'info>,
}

#[derive(Accounts)]
pub struct PlaceNativeStop<'info> {
    #[account(constraint = trader.can_trade(signer.key()) @ ErrorCode::Unauthorized)]
    pub trader: Account<'info, Trader>,
    #[account(
        init_if_needed, payer = signer, space = 8 + NativeStop::INIT_SPACE,
        seeds = [b"stop", trader.key().as_ref()], bump,
    )]
    pub native_stop: Account<'info, NativeStop>,
    #[account(mut)]
    pub signer: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CancelNativeStop<'info> {
    #[account(constraint = trader.can_trade(signer.key()) @ ErrorCode::Unauthorized)]
    pub trader: Account<'info, Trader>,
    #[account(mut, seeds = [b"stop", trader.key().as_ref()], bump = native_stop.bump)]
    pub native_stop: Account<'info, NativeStop>,
    pub signer: Signer<'info>,
}

#[derive(Accounts)]
pub struct CrankNativeStop<'info> {
    pub market: Account<'info, Market>,
    #[account(mut, has_one = market @ ErrorCode::WrongMarket)]
    pub trader: Account<'info, Trader>,
    #[account(mut, seeds = [b"stop", trader.key().as_ref()], bump = native_stop.bump)]
    pub native_stop: Account<'info, NativeStop>,
}
