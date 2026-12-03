use anchor_lang::prelude::*;

#[error_code]
pub enum ErrorCode {
    #[msg("The signer is not authorized for this account")]
    Unauthorized,
    #[msg("The trader belongs to a different market")]
    WrongMarket,
    #[msg("The price must be positive")]
    InvalidPrice,
    #[msg("The spread and maintenance margin must be below 10,000 bps")]
    InvalidMarketConfig,
    #[msg("The mark update moves more than the per-update sanity bound")]
    MarkMoveTooLarge,
    #[msg("Mark updates must have a strictly increasing publish time")]
    StalePublishTime,
    #[msg("The mark price is stale; wait for the price relayer")]
    StaleMark,
    #[msg("A faucet claim cannot exceed 10,000 dUSDC")]
    FaucetTooLarge,
    #[msg("This wallet claimed from the faucet recently")]
    FaucetCooldown,
    #[msg("Insufficient collateral")]
    InsufficientCollateral,
    #[msg("Equity is below the initial margin requirement")]
    InsufficientMargin,
    #[msg("Order side must be 0 (buy) or 1 (sell)")]
    InvalidSide,
    #[msg("Order size must be positive")]
    InvalidSize,
    #[msg("Reduce-only orders must oppose the position and fit within its size")]
    InvalidReduceOnly,
    #[msg("The fill price is worse than the order's limit")]
    LimitPriceExceeded,
    #[msg("Stop kind must be 1 (stop-loss) or 2 (take-profit)")]
    InvalidStopKind,
    #[msg("The native stop is inactive, flat, or has not reached its trigger")]
    NotTriggered,
    #[msg("The trader is above maintenance margin")]
    NotLiquidatable,
    #[msg("The arithmetic result is out of range")]
    MathOverflow,
}
