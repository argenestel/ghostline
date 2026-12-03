use anchor_lang::prelude::*;
use arcium_anchor::prelude::*;
use arcium_client::idl::arcium::types::CallbackAccount;
use solana_nostd_sha256::hashv;
use paper_perps::{self as venue, program::PaperPerps, Market, Trader};

const COMP_DEF_OFFSET_CHECK_STOP: u32 = comp_def_offset("check_stop_reveal");
/// v2 config: points at the v2 venue market (oracle-fed mark, SPL collateral) and counts proofs.
const CONFIG_SEED: &[u8] = b"config_v2";
/// Phoenix `OrderFlags::ReduceOnly`, as implemented by the venue.
const REDUCE_ONLY: u8 = venue::REDUCE_ONLY;
const DEFAULT_CHECK_COOLDOWN_SLOTS: u64 = 2;
const DEFAULT_PENDING_TIMEOUT_SLOTS: u64 = 150;
const DEFAULT_MAX_SLIPPAGE_BPS: u16 = 200;

const ARMED: u8 = 1;
const PENDING: u8 = 2;
const FIRED: u8 = 3;
const EXECUTED: u8 = 4;
const CANCELED: u8 = 5;
const RETIRED: u8 = 6;

declare_id!("27sevugC52iB78yAoskeNWJXT24Y1ZjoURQktBiHn4ej");

#[arcium_program]
pub mod ghostline_mxe {
    use super::*;

    pub fn init_config(ctx: Context<InitConfig>) -> Result<()> {
        ctx.accounts.config.set_inner(Config {
            admin: ctx.accounts.admin.key(),
            venue_program: ctx.accounts.venue_program.key(),
            market: ctx.accounts.market.key(),
            check_cooldown_slots: DEFAULT_CHECK_COOLDOWN_SLOTS,
            pending_timeout_slots: DEFAULT_PENDING_TIMEOUT_SLOTS,
            max_slippage_bps: DEFAULT_MAX_SLIPPAGE_BPS,
            proof_count: 0,
            bump: ctx.bumps.config,
        });
        Ok(())
    }

    pub fn init_check_stop_reveal_comp_def(ctx: Context<InitCheckStopCompDef>) -> Result<()> {
        init_computation_def(ctx.accounts, None)?;
        Ok(())
    }

    pub fn create_stop(
        ctx: Context<CreateStop>,
        ct_price: [u8; 32],
        ct_is_tp: [u8; 32],
        client_pubkey: [u8; 32],
        nonce: u128,
        slippage_bps: u16,
    ) -> Result<()> {
        let stop = &mut ctx.accounts.stop;
        require!(
            stop.status == 0 || stop.is_terminal(),
            ErrorCode::StopAlreadyActive
        );
        require!(ctx.accounts.trader.base_lots != 0, ErrorCode::NoPosition);
        require!(
            slippage_bps <= ctx.accounts.config.max_slippage_bps,
            ErrorCode::SlippageTooHigh
        );

        let ct_hash = hashv(&[&ct_price, &ct_is_tp, &nonce.to_le_bytes()]);
        stop.set_inner(GhostStop {
            owner: ctx.accounts.owner.key(),
            trader: ctx.accounts.trader.key(),
            market: ctx.accounts.config.market,
            client_pubkey,
            nonce,
            ct_price,
            ct_is_tp,
            slippage_bps,
            status: ARMED,
            created_slot: Clock::get()?.slot,
            pending_offset: 0,
            pending_since_slot: 0,
            pending_mark: 0,
            pending_is_long: false,
            checks: 0,
            last_check_slot: 0,
            last_check_mark: 0,
            low_checked_mark: 0,
            high_checked_mark: 0,
            fired_mark: 0,
            fired_slot: 0,
            exec_price: 0,
            exec_slot: 0,
            revealed_price: 0,
            revealed_is_tp: false,
            ct_hash,
            bump: ctx.bumps.stop,
        });
        Ok(())
    }

    pub fn check_stop_reveal(ctx: Context<CheckStop>, computation_offset: u64) -> Result<()> {
        let now = Clock::get()?.slot;
        let config = &ctx.accounts.config;
        let stop = &mut ctx.accounts.stop;
        match stop.status {
            ARMED => {}
            PENDING => {
                let deadline = stop
                    .pending_since_slot
                    .checked_add(config.pending_timeout_slots)
                    .ok_or(ErrorCode::MathOverflow)?;
                require!(deadline < now, ErrorCode::CheckPending);
            }
            _ => return err!(ErrorCode::StopNotCheckable),
        }
        let next_check = stop
            .last_check_slot
            .checked_add(config.check_cooldown_slots)
            .ok_or(ErrorCode::MathOverflow)?;
        require!(next_check <= now, ErrorCode::CheckCooldown);

        let base_lots = ctx.accounts.trader.base_lots;
        if base_lots == 0 {
            stop.status = RETIRED;
            return Ok(());
        }

        let mark = ctx.accounts.market.mark_price;
        let is_long = base_lots > 0;
        let args = ArgBuilder::new()
            .x25519_pubkey(stop.client_pubkey)
            .plaintext_u128(stop.nonce)
            .encrypted_u64(stop.ct_price)
            .encrypted_bool(stop.ct_is_tp)
            .plaintext_u64(mark)
            .plaintext_bool(is_long)
            .build();
        let callback_accounts = [CallbackAccount {
            pubkey: stop.key(),
            is_writable: true,
        }];

        stop.status = PENDING;
        stop.pending_offset = computation_offset;
        stop.pending_since_slot = now;
        stop.pending_mark = mark;
        stop.pending_is_long = is_long;
        ctx.accounts.sign_pda_account.bump = ctx.bumps.sign_pda_account;
        queue_computation(
            ctx.accounts,
            computation_offset,
            args,
            vec![CheckStopRevealCallback::callback_ix(
                computation_offset,
                &ctx.accounts.mxe_account,
                &callback_accounts,
            )?],
            1,
            0,
            0,
        )?;
        Ok(())
    }

    #[arcium_callback(encrypted_ix = "check_stop_reveal")]
    pub fn check_stop_reveal_callback(
        ctx: Context<CheckStopRevealCallback>,
        output: SignedComputationOutputs<CheckStopRevealOutput>,
    ) -> Result<()> {
        let output = output.verify_output(
            &ctx.accounts.cluster_account,
            &ctx.accounts.computation_account,
        );

        let stop_account = &ctx.accounts.stop;
        // Canceled stops can be closed before the computation finishes.
        if stop_account.owner == &System::id() && stop_account.data_is_empty() {
            return Ok(());
        }
        require_keys_eq!(*stop_account.owner, crate::ID, ErrorCode::InvalidStop);
        let mut data = stop_account.try_borrow_mut_data()?;
        let mut stop = GhostStop::try_deserialize(&mut data.as_ref())?;
        if stop.status != PENDING
            || ctx.accounts.computation_account.key()
                != derive_comp_pda!(stop.pending_offset, ctx.accounts.mxe_account)
        {
            return Ok(());
        }
        let stop_key = Pubkey::create_program_address(
            &[b"stop", stop.trader.as_ref(), &[stop.bump]],
            ctx.program_id,
        )
        .map_err(|_| ErrorCode::InvalidStop)?;
        require_keys_eq!(stop_account.key(), stop_key, ErrorCode::InvalidStop);

        let CheckStopRevealOutput {
            field_0: CheckStopRevealOutputStruct0 { field_0: fired, field_1: revealed_price, field_2: revealed_is_tp },
        } = output.map_err(|_| ErrorCode::AbortedComputation)?;
        let now = Clock::get()?.slot;
        if fired {
            stop.status = FIRED;
            stop.fired_mark = stop.pending_mark;
            stop.fired_slot = now;
            stop.revealed_price = revealed_price;
            stop.revealed_is_tp = revealed_is_tp;
            emit!(StopFired {
                stop: stop_key,
                trader: stop.trader,
                mark: stop.fired_mark,
                slot: now,
                trigger_price: revealed_price,
                is_tp: revealed_is_tp,
            });
        } else {
            stop.status = ARMED;
            stop.checks = stop.checks.checked_add(1).ok_or(ErrorCode::MathOverflow)?;
            stop.last_check_slot = now;
            stop.last_check_mark = stop.pending_mark;
            if stop.low_checked_mark == 0 {
                stop.low_checked_mark = stop.pending_mark;
            } else {
                stop.low_checked_mark = stop.low_checked_mark.min(stop.pending_mark);
            }
            stop.high_checked_mark = stop.high_checked_mark.max(stop.pending_mark);
        }
        stop.try_serialize(&mut data.as_mut())
    }

    pub fn execute_fired(ctx: Context<ExecuteFired>) -> Result<()> {
        let stop = &mut ctx.accounts.stop;
        require!(stop.status == FIRED, ErrorCode::StopNotFired);

        let trader = &ctx.accounts.trader;
        let is_long = trader.base_lots > 0;
        if trader.base_lots == 0 || is_long != stop.pending_is_long {
            stop.status = RETIRED;
            return Ok(());
        }
        require_keys_eq!(
            trader.position_authority,
            ctx.accounts.delegate.key(),
            ErrorCode::InvalidDelegate
        );

        let market = &ctx.accounts.market;
        let buy_to_close = !is_long;
        // Paper Perps encodes buy as 0 and sell as 1.
        let order_side = u8::from(is_long);
        let limit_price =
            venue::math::price_with_bps(stop.fired_mark, stop.slippage_bps, buy_to_close)
                .ok_or(ErrorCode::MathOverflow)?;
        let fill_price =
            venue::math::price_with_bps(market.mark_price, market.half_spread_bps, buy_to_close)
                .ok_or(ErrorCode::MathOverflow)?;
        let trader_key = trader.key();
        let base_lots_closed = trader.base_lots.unsigned_abs();
        let pnl_before = trader.realized_pnl;
        let delegate_bump = [ctx.bumps.delegate];
        let delegate_seeds = &[b"delegate".as_ref(), trader_key.as_ref(), &delegate_bump];
        let signer_seeds = &[delegate_seeds.as_slice()];
        let order_accounts = venue::cpi::accounts::PlaceMarketOrder {
            market: market.to_account_info(),
            trader: trader.to_account_info(),
            signer: ctx.accounts.delegate.to_account_info(),
        };
        venue::cpi::place_market_order(
            CpiContext::new_with_signer(
                ctx.accounts.venue_program.key(),
                order_accounts,
                signer_seeds,
            ),
            order_side,
            trader.base_lots.unsigned_abs(),
            limit_price,
            REDUCE_ONLY,
        )?;

        ctx.accounts.trader.reload()?;
        require!(
            ctx.accounts.trader.base_lots == 0,
            ErrorCode::CloseIncomplete
        );
        stop.status = EXECUTED;
        stop.exec_price = fill_price;
        stop.exec_slot = Clock::get()?.slot;
        let realized_pnl = ctx.accounts.trader.realized_pnl.saturating_sub(pnl_before);
        emit!(StopExecuted {
            stop: stop.key(),
            trader: trader_key,
            price: stop.exec_price,
            slot: stop.exec_slot,
        });

        // Permanent public record: armed as ciphertext `ct_hash`, revealed only at `fired_slot`.
        let config = &mut ctx.accounts.config;
        let index = config.proof_count;
        config.proof_count = index.checked_add(1).ok_or(ErrorCode::MathOverflow)?;
        ctx.accounts.proof.set_inner(Proof {
            index,
            owner: stop.owner,
            trader: trader_key,
            stop: stop.key(),
            is_long,
            trigger_price: stop.revealed_price,
            is_tp: stop.revealed_is_tp,
            armed_slot: stop.created_slot,
            fired_slot: stop.fired_slot,
            executed_slot: stop.exec_slot,
            fired_mark: stop.fired_mark,
            fill_price: stop.exec_price,
            base_lots: base_lots_closed,
            checks: stop.checks,
            slippage_bps: stop.slippage_bps,
            ct_hash: stop.ct_hash,
            realized_pnl,
            bump: ctx.bumps.proof,
        });
        emit!(ProofRecorded { index, proof: ctx.accounts.proof.key(), stop: stop.key(), trader: trader_key });
        Ok(())
    }

    pub fn cancel_stop(ctx: Context<CancelStop>) -> Result<()> {
        let stop = &mut ctx.accounts.stop;
        require!(
            matches!(stop.status, ARMED | PENDING | FIRED),
            ErrorCode::StopNotActive
        );
        stop.status = CANCELED;
        Ok(())
    }

    pub fn close_stop(ctx: Context<CloseStop>) -> Result<()> {
        require!(ctx.accounts.stop.is_terminal(), ErrorCode::StopNotTerminal);
        Ok(())
    }
}

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    pub venue_program: Pubkey,
    pub market: Pubkey,
    pub check_cooldown_slots: u64,
    pub pending_timeout_slots: u64,
    pub max_slippage_bps: u16,
    pub proof_count: u64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct GhostStop {
    pub owner: Pubkey,
    pub trader: Pubkey,
    pub market: Pubkey,
    pub client_pubkey: [u8; 32],
    pub nonce: u128,
    pub ct_price: [u8; 32],
    pub ct_is_tp: [u8; 32],
    pub slippage_bps: u16,
    pub status: u8,
    pub created_slot: u64,
    pub pending_offset: u64,
    pub pending_since_slot: u64,
    pub pending_mark: u64,
    pub pending_is_long: bool,
    pub checks: u32,
    pub last_check_slot: u64,
    pub last_check_mark: u64,
    pub low_checked_mark: u64,
    pub high_checked_mark: u64,
    pub fired_mark: u64,
    pub fired_slot: u64,
    pub exec_price: u64,
    pub exec_slot: u64,
    pub revealed_price: u64,
    pub revealed_is_tp: bool,
    pub ct_hash: [u8; 32],
    pub bump: u8,
}

/// Public proof that a private stop was hidden until it fired. Never closed.
#[account]
#[derive(InitSpace)]
pub struct Proof {
    pub index: u64,
    pub owner: Pubkey,
    pub trader: Pubkey,
    pub stop: Pubkey,
    pub is_long: bool,
    pub trigger_price: u64,
    pub is_tp: bool,
    pub armed_slot: u64,
    pub fired_slot: u64,
    pub executed_slot: u64,
    pub fired_mark: u64,
    pub fill_price: u64,
    pub base_lots: u64,
    pub checks: u32,
    pub slippage_bps: u16,
    pub ct_hash: [u8; 32],
    pub realized_pnl: i64,
    pub bump: u8,
}

#[event]
pub struct ProofRecorded {
    pub index: u64,
    pub proof: Pubkey,
    pub stop: Pubkey,
    pub trader: Pubkey,
}

impl GhostStop {
    fn is_terminal(&self) -> bool {
        matches!(self.status, EXECUTED | CANCELED | RETIRED)
    }
}

#[derive(Accounts)]
pub struct InitConfig<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(init, payer = admin, space = 8 + Config::INIT_SPACE, seeds = [CONFIG_SEED], bump)]
    pub config: Account<'info, Config>,
    #[account(has_one = admin @ ErrorCode::UnauthorizedAdmin)]
    pub market: Account<'info, Market>,
    pub venue_program: Program<'info, PaperPerps>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CreateStop<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(
        constraint = trader.authority == owner.key() @ ErrorCode::UnauthorizedOwner,
        constraint = trader.market == config.market @ ErrorCode::WrongMarket,
        constraint = trader.position_authority == delegate.key() @ ErrorCode::InvalidDelegate,
    )]
    pub trader: Account<'info, Trader>,
    /// CHECK: The PDA address is verified by the seeds constraint.
    #[account(seeds = [b"delegate", trader.key().as_ref()], bump)]
    pub delegate: UncheckedAccount<'info>,
    #[account(
        init_if_needed,
        payer = owner,
        space = 8 + GhostStop::INIT_SPACE,
        seeds = [b"stop", trader.key().as_ref()],
        bump,
    )]
    pub stop: Account<'info, GhostStop>,
    pub system_program: Program<'info, System>,
}

#[queue_computation_accounts("check_stop_reveal", payer)]
#[derive(Accounts)]
#[instruction(computation_offset: u64)]
pub struct CheckStop<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = market @ ErrorCode::WrongMarket)]
    pub config: Box<Account<'info, Config>>,
    pub market: Box<Account<'info, Market>>,
    #[account(has_one = market @ ErrorCode::WrongMarket)]
    pub trader: Box<Account<'info, Trader>>,
    #[account(
        mut,
        seeds = [b"stop", trader.key().as_ref()],
        bump = stop.bump,
        has_one = trader @ ErrorCode::WrongTrader,
        has_one = market @ ErrorCode::WrongMarket,
    )]
    pub stop: Box<Account<'info, GhostStop>>,
    #[account(
        init_if_needed,
        space = 9,
        payer = payer,
        seeds = [&SIGN_PDA_SEED],
        bump,
        address = derive_sign_pda!(),
    )]
    pub sign_pda_account: Account<'info, ArciumSignerAccount>,
    #[account(address = derive_mxe_pda!())]
    pub mxe_account: Box<Account<'info, MXEAccount>>,
    /// CHECK: The Arcium program validates the mempool account.
    #[account(mut, address = derive_mempool_pda!(mxe_account))]
    pub mempool_account: UncheckedAccount<'info>,
    /// CHECK: The Arcium program validates the executing pool.
    #[account(mut, address = derive_execpool_pda!(mxe_account))]
    pub executing_pool: UncheckedAccount<'info>,
    /// CHECK: Arcium initializes the computation account at this address.
    #[account(mut, address = derive_comp_pda!(computation_offset, mxe_account))]
    pub computation_account: UncheckedAccount<'info>,
    #[account(address = derive_comp_def_pda!(COMP_DEF_OFFSET_CHECK_STOP))]
    pub comp_def_account: Box<Account<'info, ComputationDefinitionAccount>>,
    #[account(mut, address = derive_cluster_pda!(mxe_account))]
    pub cluster_account: Box<Account<'info, Cluster>>,
    #[account(mut, address = ARCIUM_FEE_POOL_ACCOUNT_ADDRESS)]
    pub pool_account: Box<Account<'info, FeePool>>,
    #[account(mut, address = ARCIUM_CLOCK_ACCOUNT_ADDRESS)]
    pub clock_account: Box<Account<'info, ClockAccount>>,
    pub system_program: Program<'info, System>,
    pub arcium_program: Program<'info, Arcium>,
}

#[callback_accounts("check_stop_reveal")]
#[derive(Accounts)]
pub struct CheckStopRevealCallback<'info> {
    pub arcium_program: Program<'info, Arcium>,
    #[account(address = derive_comp_def_pda!(COMP_DEF_OFFSET_CHECK_STOP))]
    pub comp_def_account: Account<'info, ComputationDefinitionAccount>,
    #[account(address = derive_mxe_pda!())]
    pub mxe_account: Account<'info, MXEAccount>,
    /// CHECK: Arcium validates the computation account. The callback matches the pending PDA.
    #[account(owner = arcium_program.key())]
    pub computation_account: UncheckedAccount<'info>,
    #[account(address = derive_cluster_pda!(mxe_account))]
    pub cluster_account: Account<'info, Cluster>,
    /// CHECK: Must be the instructions sysvar to validate the callback transaction.
    #[account(address = ::arcium_anchor::solana_instructions_sysvar::ID)]
    pub instructions_sysvar: UncheckedAccount<'info>,
    /// CHECK: The callback validates ownership and the PDA for a matching, live stop.
    /// An account closed before the callback arrives is also accepted.
    #[account(mut)]
    pub stop: UncheckedAccount<'info>,
}

#[init_computation_definition_accounts("check_stop_reveal", payer)]
#[derive(Accounts)]
pub struct InitCheckStopCompDef<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, address = derive_mxe_pda!())]
    pub mxe_account: Box<Account<'info, MXEAccount>>,
    /// CHECK: The Arcium program initializes and validates the computation definition.
    #[account(mut)]
    pub comp_def_account: UncheckedAccount<'info>,
    /// CHECK: The Arcium program validates the lookup table.
    #[account(mut, address = derive_mxe_lut_pda!(mxe_account.lut_offset_slot))]
    pub address_lookup_table: UncheckedAccount<'info>,
    /// CHECK: Must be the Address Lookup Table program.
    #[account(address = LUT_PROGRAM_ID)]
    pub lut_program: UncheckedAccount<'info>,
    pub arcium_program: Program<'info, Arcium>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ExecuteFired<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(
        mut,
        seeds = [CONFIG_SEED],
        bump = config.bump,
        has_one = venue_program,
        has_one = market @ ErrorCode::WrongMarket,
    )]
    pub config: Account<'info, Config>,
    pub market: Account<'info, Market>,
    #[account(mut, has_one = market @ ErrorCode::WrongMarket)]
    pub trader: Account<'info, Trader>,
    /// CHECK: The PDA is verified by its seeds and must be the trader's position authority to sign.
    #[account(seeds = [b"delegate", trader.key().as_ref()], bump)]
    pub delegate: UncheckedAccount<'info>,
    #[account(
        mut,
        seeds = [b"stop", trader.key().as_ref()],
        bump = stop.bump,
        has_one = trader @ ErrorCode::WrongTrader,
        has_one = market @ ErrorCode::WrongMarket,
    )]
    pub stop: Account<'info, GhostStop>,
    #[account(init, payer = payer, space = 8 + Proof::INIT_SPACE,
        seeds = [b"proof", config.proof_count.to_le_bytes().as_ref()], bump)]
    pub proof: Account<'info, Proof>,
    pub venue_program: Program<'info, PaperPerps>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CancelStop<'info> {
    pub owner: Signer<'info>,
    #[account(
        mut,
        seeds = [b"stop", stop.trader.as_ref()],
        bump = stop.bump,
        has_one = owner @ ErrorCode::UnauthorizedOwner,
    )]
    pub stop: Account<'info, GhostStop>,
}

#[derive(Accounts)]
pub struct CloseStop<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(
        mut,
        close = owner,
        seeds = [b"stop", stop.trader.as_ref()],
        bump = stop.bump,
        has_one = owner @ ErrorCode::UnauthorizedOwner,
    )]
    pub stop: Account<'info, GhostStop>,
}

#[event]
pub struct StopFired {
    pub stop: Pubkey,
    pub trader: Pubkey,
    pub mark: u64,
    pub slot: u64,
    pub trigger_price: u64,
    pub is_tp: bool,
}

#[event]
pub struct StopExecuted {
    pub stop: Pubkey,
    pub trader: Pubkey,
    pub price: u64,
    pub slot: u64,
}

#[error_code]
pub enum ErrorCode {
    #[msg("The signer must be the venue market admin")]
    UnauthorizedAdmin,
    #[msg("The signer must be the stop or trader owner")]
    UnauthorizedOwner,
    #[msg("The account refers to a different venue market")]
    WrongMarket,
    #[msg("The stop refers to a different venue trader")]
    WrongTrader,
    #[msg("The venue trader must delegate to the Shroud PDA")]
    InvalidDelegate,
    #[msg("This trader already has an active stop")]
    StopAlreadyActive,
    #[msg("The trader must have an open position")]
    NoPosition,
    #[msg("The requested slippage exceeds the configured maximum")]
    SlippageTooHigh,
    #[msg("The stop must be armed or have a timed-out pending check")]
    StopNotCheckable,
    #[msg("The existing check has not timed out")]
    CheckPending,
    #[msg("The check cooldown has not elapsed")]
    CheckCooldown,
    #[msg("The callback stop account is invalid")]
    InvalidStop,
    #[msg("The computation aborted or its output could not be verified")]
    AbortedComputation,
    #[msg("The stop must be fired")]
    StopNotFired,
    #[msg("The venue trader still has an open position after execution")]
    CloseIncomplete,
    #[msg("The stop must be active to cancel it")]
    StopNotActive,
    #[msg("Only terminal stops can be closed")]
    StopNotTerminal,
    #[msg("The arithmetic result is out of range")]
    MathOverflow,
}
