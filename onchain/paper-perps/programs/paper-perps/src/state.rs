use anchor_lang::prelude::*;

#[account]
#[derive(InitSpace)]
pub struct Market {
    pub admin: Pubkey,
    pub symbol: [u8; 8],
    pub mark_price: u64,
    pub mark_updated_slot: u64,
    pub half_spread_bps: u16,
    pub max_mark_move_bps: u16,
    pub maintenance_margin_bps: u16,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Trader {
    pub authority: Pubkey,
    pub position_authority: Pubkey,
    pub market: Pubkey,
    pub collateral: u64,
    pub base_lots: i64,
    pub entry_price: u64,
    pub realized_pnl: i64,
    pub sequence: u64,
    pub bump: u8,
}

impl Trader {
    pub(crate) fn can_trade(&self, signer: Pubkey) -> bool {
        signer == self.authority || signer == self.position_authority
    }
}

#[account]
#[derive(InitSpace)]
pub struct NativeStop {
    pub trader: Pubkey,
    pub trigger_price: u64,
    pub kind: u8,
    pub slippage_bps: u16,
    pub active: bool,
    pub bump: u8,
}

#[event]
pub struct MarkUpdated {
    pub market: Pubkey,
    pub previous_mark: u64,
    pub new_mark: u64,
    pub slot: u64,
}

#[event]
pub struct Fill {
    pub trader: Pubkey,
    pub side: u8,
    pub lots: u64,
    pub price: u64,
    pub remaining_base_lots: i64,
}
