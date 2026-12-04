//! Shroud for Phoenix: private stop-loss / take-profit triggers on Phoenix perps.
//!
//! The trigger level, its kind (SL/TP) and its comparison direction are encrypted in the browser and
//! only ever evaluated inside Arcium MPC (`check_stop_bound`). A stop authorizes exactly one full,
//! reduce-only close of the armed side of the armed position lifetime (Phoenix's
//! `position_sequence_number`). The Phoenix position authority is a per-trader Shroud PDA set by the
//! owner with Phoenix `DelegateTrader`; Phoenix itself stops that authority from withdrawing or
//! re-delegating (verified in `phoenix-kill-tests`). Everything else it could do is limited by this
//! program, which only ever sends reduce-only, all-or-none IOC closes.

use anchor_lang::prelude::*;
use arcium_anchor::prelude::*;
use arcium_client::idl::arcium::types::CallbackAccount;
use solana_nostd_sha256::hashv;

pub mod logic;
pub mod phoenix;

use logic::*;
use phoenix::{read_orderbook, read_trader, spline_address, PhoenixAccounts};

const COMP_DEF_OFFSET_CHECK_STOP_BOUND: u32 = comp_def_offset("check_stop_bound");
pub const CONFIG_SEED: &[u8] = b"config";
pub const MARKET_SEED: &[u8] = b"market";
pub const STOP_SEED: &[u8] = b"stop";
pub const DELEGATE_SEED: &[u8] = b"delegate";
pub const PROOF_SEED: &[u8] = b"proof";
pub const STOP_NONCE_DOMAIN: &[u8] = b"shroud:phoenix:stop:v1:nonce";

declare_id!("Ctv3ogvNU2nDJSaYqZAGWbLGNrxJjKJ9AnWh4jCmdGVP");

#[arcium_program]
pub mod shroud_phoenix {
    use super::*;

    /// One-time setup. Only the program's upgrade authority can initialize the config.
    pub fn init_config(ctx: Context<InitConfig>, params: ConfigParams, venue: VenueAddresses) -> Result<()> {
        params.validate()?;
        ctx.accounts.config.set_inner(Config {
            admin: ctx.accounts.admin.key(),
            pending_admin: Pubkey::default(),
            guardian: params.guardian,
            paused: false,
            venue,
            check_cooldown_slots: params.check_cooldown_slots,
            pending_timeout_slots: params.pending_timeout_slots,
            fire_ttl_slots: params.fire_ttl_slots,
            max_mark_age_slots: params.max_mark_age_slots,
            max_stop_lifetime_slots: params.max_stop_lifetime_slots,
            max_slippage_bps: params.max_slippage_bps,
            proof_count: 0,
            bump: ctx.bumps.config,
        });
        Ok(())
    }

    /// Admin changes bounded parameters and the guardian. Venue addresses are fixed at init.
    pub fn update_config(ctx: Context<AdminOnly>, params: ConfigParams) -> Result<()> {
        params.validate()?;
        let c = &mut ctx.accounts.config;
        c.guardian = params.guardian;
        c.check_cooldown_slots = params.check_cooldown_slots;
        c.pending_timeout_slots = params.pending_timeout_slots;
        c.fire_ttl_slots = params.fire_ttl_slots;
        c.max_mark_age_slots = params.max_mark_age_slots;
        c.max_stop_lifetime_slots = params.max_stop_lifetime_slots;
        c.max_slippage_bps = params.max_slippage_bps;
        Ok(())
    }

    /// Two-step admin transfer: the current admin proposes, the new admin accepts.
    pub fn propose_admin(ctx: Context<AdminOnly>, new_admin: Pubkey) -> Result<()> {
        ctx.accounts.config.pending_admin = new_admin;
        Ok(())
    }

    pub fn accept_admin(ctx: Context<AcceptAdmin>) -> Result<()> {
        let c = &mut ctx.accounts.config;
        require!(c.pending_admin != Pubkey::default(), ErrorCode::Unauthorized);
        c.admin = c.pending_admin;
        c.pending_admin = Pubkey::default();
        Ok(())
    }

    /// The guardian can pause; only the admin can unpause. Pausing blocks arming, checks and
    /// executions. Owners can always cancel and close their stops, and anyone can retire dead ones.
    pub fn set_paused(ctx: Context<SetPaused>, paused: bool) -> Result<()> {
        let signer = ctx.accounts.signer.key();
        let c = &mut ctx.accounts.config;
        let is_admin = signer == c.admin;
        require!(is_admin || (paused && signer == c.guardian), ErrorCode::Unauthorized);
        c.paused = paused;
        emit!(PauseChanged { paused, by: signer });
        Ok(())
    }

    /// Register a Phoenix perp market. The asset id and tick size come from the orderbook itself.
    pub fn add_market(ctx: Context<AddMarket>) -> Result<()> {
        let venue = &ctx.accounts.config.venue;
        let (asset_id, tick_size) = read_orderbook(&ctx.accounts.orderbook, &venue.phoenix_program)?;
        require_keys_eq!(
            ctx.accounts.spline_collection.key(),
            spline_address(&ctx.accounts.orderbook.key(), &venue.phoenix_program),
            ErrorCode::WrongMarket
        );
        require_keys_eq!(*ctx.accounts.spline_collection.owner, venue.phoenix_program, ErrorCode::WrongMarket);
        require!(tick_size > 0, ErrorCode::WrongMarket);
        ctx.accounts.market.set_inner(GhostMarket {
            orderbook: ctx.accounts.orderbook.key(),
            spline_collection: ctx.accounts.spline_collection.key(),
            asset_id,
            tick_size,
            enabled: true,
            bump: ctx.bumps.market,
        });
        Ok(())
    }

    pub fn set_market_enabled(ctx: Context<SetMarketEnabled>, enabled: bool) -> Result<()> {
        ctx.accounts.market.enabled = enabled;
        Ok(())
    }

    pub fn init_check_stop_bound_comp_def(ctx: Context<InitCheckStopBoundCompDef>) -> Result<()> {
        ctx.accounts.sign_pda_account.bump = ctx.bumps.sign_pda_account;
        init_computation_def(ctx.accounts, None)?;
        Ok(())
    }

    /// Arm a private stop on the owner's current position in `market`.
    #[allow(clippy::too_many_arguments)]
    pub fn create_stop(
        ctx: Context<CreateStop>,
        ct_price: [u8; 32],
        ct_is_tp: [u8; 32],
        ct_is_long: [u8; 32],
        ct_bind: [u8; 32],
        client_pubkey: [u8; 32],
        nonce: u128,
        slippage_bps: u16,
        expected_is_long: bool,
        expected_epoch: Option<u64>,
    ) -> Result<()> {
        let now = Clock::get()?.slot;
        let config = &ctx.accounts.config;
        let market = &ctx.accounts.market;
        require!(!config.paused, ErrorCode::Paused);
        require!(market.enabled, ErrorCode::MarketDisabled);
        require!(slippage_bps > 0 && slippage_bps <= config.max_slippage_bps, ErrorCode::SlippageOutOfRange);

        let view = read_trader(&ctx.accounts.trader, &config.venue.phoenix_program, market.asset_id)?;
        require_keys_eq!(view.authority, ctx.accounts.owner.key(), ErrorCode::Unauthorized);
        require_keys_eq!(view.position_authority, ctx.accounts.delegate.key(), ErrorCode::InvalidDelegate);
        let (lots, sequence) = view.position.ok_or(ErrorCode::NoPosition)?;
        require!((lots > 0) == expected_is_long, ErrorCode::SideMismatch);
        if let Some(epoch) = expected_epoch {
            require_eq!(u64::from(sequence), epoch, ErrorCode::EpochMismatch);
        }

        let stop = &mut ctx.accounts.stop;
        require!(stop.status == 0 || is_terminal(stop.status), ErrorCode::StopAlreadyActive);
        // The Rescue nonce is scoped to this stop PDA and the client's fresh X25519 key.
        let nonce_hash = hashv(&[STOP_NONCE_DOMAIN, stop.key().as_ref(), &client_pubkey]);
        require!(nonce == first_u128(&nonce_hash), ErrorCode::InvalidStopNonce);
        let ct_hash = hashv(&[&ct_price, &ct_is_tp, &ct_is_long, &ct_bind, &nonce.to_le_bytes(), &client_pubkey]);
        stop.set_inner(GhostStop {
            owner: ctx.accounts.owner.key(),
            trader: ctx.accounts.trader.key(),
            market: market.key(),
            client_pubkey,
            nonce,
            ct_price,
            ct_is_tp,
            ct_is_long,
            ct_bind,
            slippage_bps,
            status: ARMED,
            created_slot: now,
            armed_is_long: lots > 0,
            armed_epoch: u64::from(sequence),
            pending_offset: 0,
            pending_since_slot: 0,
            pending_mark: 0,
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
            retired_slot: 0,
            ct_hash,
            expires_slot: now.checked_add(config.max_stop_lifetime_slots).ok_or(ErrorCode::MathOverflow)?,
            pending_deadline_slot: 0,
            fire_deadline_slot: 0,
            bump: ctx.bumps.stop,
        });
        emit!(StopArmed { stop: stop.key(), trader: stop.trader, market: stop.market, is_long: stop.armed_is_long });
        Ok(())
    }

    /// Permissionless: compare the encrypted trigger with Phoenix's current mark inside MPC.
    /// Remaining accounts: Phoenix global trader index accounts (`n_gti`), then active trader buffers.
    pub fn check_stop<'info>(
        ctx: Context<'info, CheckStop<'info>>,
        computation_offset: u64,
        n_gti: u8,
    ) -> Result<()> {
        let now = Clock::get()?.slot;
        let config = &ctx.accounts.config;
        require!(!config.paused, ErrorCode::Paused);
        let market = &ctx.accounts.market;
        require!(market.enabled, ErrorCode::MarketDisabled);
        let stop = &mut ctx.accounts.stop;
        match stop.status {
            ARMED => {}
            PENDING => require!(deadline_passed(stop.pending_deadline_slot, now), ErrorCode::CheckPending),
            _ => return err!(ErrorCode::StopNotCheckable),
        }
        require!(!deadline_passed(stop.expires_slot, now), ErrorCode::StopExpired);
        let view = read_trader(&ctx.accounts.trader, &config.venue.phoenix_program, market.asset_id)?;
        if !stop.matches(&view, &ctx.accounts.delegate.key()) {
            stop.retire(now);
            emit!(StopRetired { stop: stop.key(), slot: now });
            return Ok(());
        }
        let next = stop.last_check_slot.checked_add(config.check_cooldown_slots).ok_or(ErrorCode::MathOverflow)?;
        require!(next <= now, ErrorCode::CheckCooldown);

        let p = PhoenixAccounts {
            phoenix_program: &ctx.accounts.phoenix_program,
            log_authority: &ctx.accounts.phoenix_program, // unused by views
            global_config: &ctx.accounts.phoenix_global_config,
            perp_asset_map: &ctx.accounts.perp_asset_map,
            orderbook: &ctx.accounts.orderbook,
            spline_collection: &ctx.accounts.spline_collection,
            hawkeye_program: &ctx.accounts.hawkeye_program,
            trader_index: ctx.remaining_accounts,
            n_global_trader_index: usize::from(n_gti),
        };
        p.validate()?;
        let mark = p.mark()?;
        require!(mark_is_fresh(mark.ticks, mark.slot, now, config.max_mark_age_slots), ErrorCode::StaleMark);

        let stop_key = stop.key();
        let args = ArgBuilder::new()
            .x25519_pubkey(stop.client_pubkey)
            .plaintext_u128(stop.nonce)
            .encrypted_u64(stop.ct_price)
            .encrypted_bool(stop.ct_is_tp)
            .encrypted_bool(stop.ct_is_long)
            .encrypted_u128(stop.ct_bind)
            .plaintext_u64(mark.ticks)
            .plaintext_bool(stop.armed_is_long)
            .plaintext_u128(first_u128(stop_key.as_array()))
            .build();
        let callback_accounts = [
            CallbackAccount { pubkey: stop_key, is_writable: true },
            CallbackAccount { pubkey: config.key(), is_writable: false },
        ];
        stop.status = PENDING;
        stop.pending_offset = computation_offset;
        stop.pending_since_slot = now;
        stop.pending_deadline_slot = now.checked_add(config.pending_timeout_slots).ok_or(ErrorCode::MathOverflow)?;
        stop.fire_deadline_slot = now.checked_add(config.fire_ttl_slots).ok_or(ErrorCode::MathOverflow)?;
        stop.pending_mark = mark.ticks;
        queue_computation(
            ctx.accounts,
            computation_offset,
            args,
            vec![CheckStopBoundCallback::callback_ix(computation_offset, &ctx.accounts.mxe_account, &callback_accounts)?],
            1,
            0,
            0,
        )?;
        Ok(())
    }

    #[arcium_callback(encrypted_ix = "check_stop_bound")]
    pub fn check_stop_bound_callback(
        ctx: Context<CheckStopBoundCallback>,
        output: SignedComputationOutputs<CheckStopBoundOutput>,
    ) -> Result<()> {
        let stop_account = &ctx.accounts.stop;
        // Owners can close a canceled stop before the computation returns.
        if stop_account.owner == &System::id() && stop_account.data_is_empty() {
            return Ok(());
        }
        require_keys_eq!(*stop_account.owner, crate::ID, ErrorCode::InvalidStop);
        let mut data = stop_account.try_borrow_mut_data()?;
        let mut stop = GhostStop::try_deserialize(&mut data.as_ref())?;
        if stop.status != PENDING
            || ctx.accounts.computation_account.key() != derive_comp_pda!(stop.pending_offset, ctx.accounts.mxe_account)
        {
            return Ok(());
        }
        let stop_key = Pubkey::create_program_address(
            &[STOP_SEED, stop.trader.as_ref(), stop.market.as_ref(), &[stop.bump]],
            ctx.program_id,
        )
        .map_err(|_| ErrorCode::InvalidStop)?;
        require_keys_eq!(stop_account.key(), stop_key, ErrorCode::InvalidStop);

        let now = Clock::get()?.slot;
        let output = output.verify_output(&ctx.accounts.cluster_account, &ctx.accounts.computation_account);
        let Ok(CheckStopBoundOutput {
            field_0: CheckStopBoundOutputStruct0 { field_0: fired, field_1: revealed_price, field_2: revealed_is_tp },
        }) = output
        else {
            // Aborted or unverifiable: re-arm, and count it against the cooldown.
            stop.status = ARMED;
            stop.last_check_slot = now;
            stop.clear_pending();
            return stop.try_serialize(&mut data.as_mut());
        };
        if deadline_passed(stop.pending_deadline_slot, now) || ctx.accounts.config.paused {
            // Late result (the sampled mark is too old to act on), or Shroud was paused meanwhile: discard it
            // without starting a new cooldown. A firing result's level is already public in this transaction's
            // data (see docs/08).
            stop.status = ARMED;
            stop.clear_pending();
            return stop.try_serialize(&mut data.as_mut());
        }
        if fired {
            stop.status = FIRED;
            stop.fired_mark = stop.pending_mark;
            stop.last_check_slot = stop.pending_since_slot;
            // fire_deadline_slot was fixed at check time (sample slot + TTL), with the same config as the
            // pending deadline, so it is later than any accepted callback.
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
            stop.low_checked_mark = if stop.low_checked_mark == 0 { stop.pending_mark } else { stop.low_checked_mark.min(stop.pending_mark) };
            stop.high_checked_mark = stop.high_checked_mark.max(stop.pending_mark);
        }
        stop.clear_pending();
        stop.try_serialize(&mut data.as_mut())
    }

    /// Permissionless: close the armed position through Phoenix after a fire, within the slippage bound.
    pub fn execute_fired<'info>(ctx: Context<'info, ExecuteFired<'info>>, n_gti: u8) -> Result<()> {
        let now = Clock::get()?.slot;
        let config = &ctx.accounts.config;
        require!(!config.paused, ErrorCode::Paused);
        let market = &ctx.accounts.market;
        require!(market.enabled, ErrorCode::MarketDisabled);
        let stop = &ctx.accounts.stop;
        require!(stop.status == FIRED, ErrorCode::StopNotFired);
        let view = read_trader(&ctx.accounts.trader, &config.venue.phoenix_program, market.asset_id)?;
        require!(
            stop.matches(&view, &ctx.accounts.delegate.key())
                && !deadline_passed(stop.fire_deadline_slot, now),
            ErrorCode::StopNotExecutable
        );
        let (lots, _) = view.position.ok_or(ErrorCode::StopNotExecutable)?;

        let p = PhoenixAccounts {
            phoenix_program: &ctx.accounts.phoenix_program,
            log_authority: &ctx.accounts.phoenix_log_authority,
            global_config: &ctx.accounts.phoenix_global_config,
            perp_asset_map: &ctx.accounts.perp_asset_map,
            orderbook: &ctx.accounts.orderbook,
            spline_collection: &ctx.accounts.spline_collection,
            hawkeye_program: &ctx.accounts.hawkeye_program,
            trader_index: ctx.remaining_accounts,
            n_global_trader_index: usize::from(n_gti),
        };
        p.validate()?;
        // The trader account and Phoenix's own margin view must agree before trading.
        require_eq!(p.position_lots(&ctx.accounts.trader, market.asset_id)?, lots, ErrorCode::PositionViewMismatch);
        let mark = p.mark()?;
        require!(mark_is_fresh(mark.ticks, mark.slot, now, config.max_mark_age_slots), ErrorCode::StaleMark);

        let sell = stop.armed_is_long;
        let size = lots.unsigned_abs();
        // A lowered cap applies to stops armed before the change.
        let slippage_bps = stop.slippage_bps.min(config.max_slippage_bps);
        let limit = close_limit_price(stop.fired_mark, mark.ticks, slippage_bps, !sell).ok_or(ErrorCode::MathOverflow)?;
        require!(limit > 0, ErrorCode::MathOverflow);
        let trader_key = ctx.accounts.trader.key();
        let bump = [ctx.bumps.delegate];
        let seeds: &[&[u8]] = &[DELEGATE_SEED, trader_key.as_ref(), &bump];
        let fill = p.close_position(
            &ctx.accounts.delegate,
            &ctx.accounts.trader,
            sell,
            size,
            limit,
            first_u128(&stop.ct_hash),
            now,
            &[seeds],
        )?;
        require_eq!(fill.base_lots, size, ErrorCode::CloseIncomplete);
        // Flat afterwards, by both the trader account and Phoenix's view.
        let after = read_trader(&ctx.accounts.trader, &config.venue.phoenix_program, market.asset_id)?;
        require!(after.position.is_none(), ErrorCode::CloseIncomplete);
        require_eq!(p.position_lots(&ctx.accounts.trader, market.asset_id)?, 0, ErrorCode::CloseIncomplete);

        let fill_ticks = average_fill_ticks(fill.quote_lots, fill.base_lots, market.tick_size).ok_or(ErrorCode::MathOverflow)?;
        let stop = &mut ctx.accounts.stop;
        stop.status = EXECUTED;
        stop.exec_price = fill_ticks;
        stop.exec_slot = now;
        emit!(StopExecuted { stop: stop.key(), trader: trader_key, price: fill_ticks, slot: now });

        let config = &mut ctx.accounts.config;
        let index = config.proof_count;
        config.proof_count = index.checked_add(1).ok_or(ErrorCode::MathOverflow)?;
        ctx.accounts.proof.set_inner(Proof {
            index,
            owner: stop.owner,
            trader: trader_key,
            market: stop.market,
            stop: stop.key(),
            is_long: sell,
            trigger_price: stop.revealed_price,
            is_tp: stop.revealed_is_tp,
            armed_slot: stop.created_slot,
            fired_slot: stop.fired_slot,
            executed_slot: now,
            fired_mark: stop.fired_mark,
            exec_mark: mark.ticks,
            limit_price: limit,
            fill_price: fill_ticks,
            fill_quote_lots: fill.quote_lots,
            base_lots: size,
            checks: stop.checks,
            slippage_bps,
            ct_hash: stop.ct_hash,
            bump: ctx.bumps.proof,
        });
        emit!(ProofRecorded { index, proof: ctx.accounts.proof.key(), stop: stop.key(), trader: trader_key });
        Ok(())
    }

    /// Permissionless: end a stop whose position is gone, flipped, reopened or no longer delegated,
    /// or whose fire expired.
    pub fn retire_stop(ctx: Context<RetireStop>) -> Result<()> {
        let now = Clock::get()?.slot;
        let config = &ctx.accounts.config;
        let stop = &mut ctx.accounts.stop;
        match stop.status {
            ARMED | FIRED => {}
            PENDING => require!(deadline_passed(stop.pending_deadline_slot, now), ErrorCode::CheckPending),
            _ => return err!(ErrorCode::StopNotActive),
        }
        let ended = if stop.status == FIRED {
            deadline_passed(stop.fire_deadline_slot, now)
        } else {
            deadline_passed(stop.expires_slot, now)
        };
        if !ended {
            let view = read_trader(&ctx.accounts.trader, &config.venue.phoenix_program, ctx.accounts.market.asset_id)?;
            require!(!stop.matches(&view, &ctx.accounts.delegate.key()), ErrorCode::StopStillExecutable);
        }
        stop.retire(now);
        emit!(StopRetired { stop: stop.key(), slot: now });
        Ok(())
    }

    pub fn cancel_stop(ctx: Context<CancelStop>) -> Result<()> {
        let stop = &mut ctx.accounts.stop;
        require!(matches!(stop.status, ARMED | PENDING | FIRED), ErrorCode::StopNotActive);
        stop.status = CANCELED;
        stop.clear_pending();
        Ok(())
    }

    pub fn close_stop(ctx: Context<CloseStop>) -> Result<()> {
        require!(is_terminal(ctx.accounts.stop.status), ErrorCode::StopNotTerminal);
        Ok(())
    }
}

// ------------------------------------------------------------------ state

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, InitSpace, Debug, PartialEq, Eq)]
pub struct VenueAddresses {
    pub phoenix_program: Pubkey,
    pub phoenix_log_authority: Pubkey,
    pub phoenix_global_config: Pubkey,
    pub perp_asset_map: Pubkey,
    pub hawkeye_program: Pubkey,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug)]
pub struct ConfigParams {
    pub guardian: Pubkey,
    pub check_cooldown_slots: u64,
    pub pending_timeout_slots: u64,
    pub fire_ttl_slots: u64,
    pub max_mark_age_slots: u64,
    pub max_stop_lifetime_slots: u64,
    pub max_slippage_bps: u16,
}

impl ConfigParams {
    fn validate(&self) -> Result<()> {
        require!(self.check_cooldown_slots <= MAX_CHECK_COOLDOWN_SLOTS, ErrorCode::ParamOutOfRange);
        require!((1..=MAX_PENDING_TIMEOUT_SLOTS).contains(&self.pending_timeout_slots), ErrorCode::ParamOutOfRange);
        require!((1..=MAX_FIRE_TTL_SLOTS).contains(&self.fire_ttl_slots), ErrorCode::ParamOutOfRange);
        require!((1..=MAX_MARK_AGE_SLOTS).contains(&self.max_mark_age_slots), ErrorCode::ParamOutOfRange);
        require!((1..=MAX_SLIPPAGE_BPS).contains(&self.max_slippage_bps), ErrorCode::ParamOutOfRange);
        require!((1..=MAX_STOP_LIFETIME_SLOTS).contains(&self.max_stop_lifetime_slots), ErrorCode::ParamOutOfRange);
        // Any callback accepted before its pending deadline leaves a usable fire window.
        require!(self.fire_ttl_slots > self.pending_timeout_slots, ErrorCode::ParamOutOfRange);
        Ok(())
    }
}

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    pub pending_admin: Pubkey,
    pub guardian: Pubkey,
    pub paused: bool,
    pub venue: VenueAddresses,
    pub check_cooldown_slots: u64,
    pub pending_timeout_slots: u64,
    pub fire_ttl_slots: u64,
    pub max_mark_age_slots: u64,
    pub max_stop_lifetime_slots: u64,
    pub max_slippage_bps: u16,
    pub proof_count: u64,
    pub bump: u8,
}

/// A Phoenix perp market Shroud accepts. Prices in Shroud are Phoenix ticks for this market.
#[account]
#[derive(InitSpace)]
pub struct GhostMarket {
    pub orderbook: Pubkey,
    pub spline_collection: Pubkey,
    pub asset_id: u32,
    /// Quote lots per base lot per tick.
    pub tick_size: u64,
    pub enabled: bool,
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
    pub ct_is_long: [u8; 32],
    pub ct_bind: [u8; 32],
    pub slippage_bps: u16,
    pub status: u8,
    pub created_slot: u64,
    pub armed_is_long: bool,
    /// Phoenix `position_sequence_number` of the armed position.
    pub armed_epoch: u64,
    pub pending_offset: u64,
    pub pending_since_slot: u64,
    pub pending_mark: u64,
    pub checks: u32,
    /// After a fire: the slot the firing mark was sampled at (the fire TTL runs from here).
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
    pub retired_slot: u64,
    pub ct_hash: [u8; 32],
    /// The stop cannot be checked after this slot and can then be retired (bounds sequence reuse).
    pub expires_slot: u64,
    /// Absolute deadlines fixed when the work was created.
    pub pending_deadline_slot: u64,
    pub fire_deadline_slot: u64,
    pub bump: u8,
}

impl GhostStop {
    /// Same trader authority delegation, same side, same Phoenix position lifetime.
    fn matches(&self, view: &phoenix::TraderView, delegate: &Pubkey) -> bool {
        view.position_authority == *delegate
            && view.position.is_some_and(|(lots, seq)| (lots > 0) == self.armed_is_long && u64::from(seq) == self.armed_epoch)
    }

    fn clear_pending(&mut self) {
        self.pending_offset = 0;
        self.pending_since_slot = 0;
        self.pending_deadline_slot = 0;
        self.pending_mark = 0;
    }

    fn retire(&mut self, now: u64) {
        self.status = RETIRED;
        self.retired_slot = now;
        self.clear_pending();
    }
}

/// Permanent public record that a stop stayed encrypted until it fired. Never closed.
#[account]
#[derive(InitSpace)]
pub struct Proof {
    pub index: u64,
    pub owner: Pubkey,
    pub trader: Pubkey,
    pub market: Pubkey,
    pub stop: Pubkey,
    pub is_long: bool,
    pub trigger_price: u64,
    pub is_tp: bool,
    pub armed_slot: u64,
    pub fired_slot: u64,
    pub executed_slot: u64,
    pub fired_mark: u64,
    pub exec_mark: u64,
    pub limit_price: u64,
    pub fill_price: u64,
    pub fill_quote_lots: u64,
    pub base_lots: u64,
    pub checks: u32,
    pub slippage_bps: u16,
    pub ct_hash: [u8; 32],
    pub bump: u8,
}

// ------------------------------------------------------------------ accounts

#[derive(Accounts)]
pub struct InitConfig<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(init, payer = admin, space = 8 + Config::INIT_SPACE, seeds = [CONFIG_SEED], bump)]
    pub config: Account<'info, Config>,
    #[account(constraint = program.programdata_address()? == Some(program_data.key()) @ ErrorCode::Unauthorized)]
    pub program: Program<'info, crate::program::ShroudPhoenix>,
    #[account(constraint = program_data.upgrade_authority_address == Some(admin.key()) @ ErrorCode::Unauthorized)]
    pub program_data: Account<'info, ProgramData>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AdminOnly<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ ErrorCode::Unauthorized)]
    pub config: Account<'info, Config>,
}

#[derive(Accounts)]
pub struct AcceptAdmin<'info> {
    #[account(constraint = new_admin.key() == config.pending_admin @ ErrorCode::Unauthorized)]
    pub new_admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
}

#[derive(Accounts)]
pub struct SetPaused<'info> {
    pub signer: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
}

#[derive(Accounts)]
pub struct AddMarket<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ ErrorCode::Unauthorized)]
    pub config: Account<'info, Config>,
    /// CHECK: Owner and layout are checked against the configured Phoenix program.
    pub orderbook: UncheckedAccount<'info>,
    /// CHECK: Owner is checked; Phoenix validates the pairing when trading.
    pub spline_collection: UncheckedAccount<'info>,
    #[account(init, payer = admin, space = 8 + GhostMarket::INIT_SPACE, seeds = [MARKET_SEED, orderbook.key().as_ref()], bump)]
    pub market: Account<'info, GhostMarket>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SetMarketEnabled<'info> {
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ ErrorCode::Unauthorized)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [MARKET_SEED, market.orderbook.as_ref()], bump = market.bump)]
    pub market: Account<'info, GhostMarket>,
}

#[derive(Accounts)]
pub struct CreateStop<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(seeds = [MARKET_SEED, market.orderbook.as_ref()], bump = market.bump)]
    pub market: Box<Account<'info, GhostMarket>>,
    /// CHECK: A Phoenix trader account; owner, authority and delegation are checked in the handler.
    pub trader: UncheckedAccount<'info>,
    /// CHECK: The per-trader Shroud delegate PDA; must be the trader's Phoenix position authority.
    #[account(seeds = [DELEGATE_SEED, trader.key().as_ref()], bump)]
    pub delegate: UncheckedAccount<'info>,
    #[account(
        init_if_needed,
        payer = owner,
        space = 8 + GhostStop::INIT_SPACE,
        seeds = [STOP_SEED, trader.key().as_ref(), market.key().as_ref()],
        bump,
    )]
    pub stop: Box<Account<'info, GhostStop>>,
    pub system_program: Program<'info, System>,
}

#[queue_computation_accounts("check_stop_bound", payer)]
#[derive(Accounts)]
#[instruction(computation_offset: u64)]
pub struct CheckStop<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(seeds = [MARKET_SEED, market.orderbook.as_ref()], bump = market.bump)]
    pub market: Box<Account<'info, GhostMarket>>,
    /// CHECK: Phoenix trader account, decoded in the handler.
    pub trader: UncheckedAccount<'info>,
    /// CHECK: Seeds verified; compared with the trader's live position authority.
    #[account(seeds = [DELEGATE_SEED, trader.key().as_ref()], bump)]
    pub delegate: UncheckedAccount<'info>,
    #[account(
        mut,
        seeds = [STOP_SEED, trader.key().as_ref(), market.key().as_ref()],
        bump = stop.bump,
        has_one = trader @ ErrorCode::WrongTrader,
        has_one = market @ ErrorCode::WrongMarket,
    )]
    pub stop: Box<Account<'info, GhostStop>>,
    /// CHECK: Address pinned in config.
    #[account(address = config.venue.phoenix_program @ ErrorCode::WrongVenue)]
    pub phoenix_program: UncheckedAccount<'info>,
    /// CHECK: Address pinned in config.
    #[account(address = config.venue.phoenix_global_config @ ErrorCode::WrongVenue)]
    pub phoenix_global_config: UncheckedAccount<'info>,
    /// CHECK: Address pinned in config.
    #[account(address = config.venue.perp_asset_map @ ErrorCode::WrongVenue)]
    pub perp_asset_map: UncheckedAccount<'info>,
    /// CHECK: Address pinned in the market.
    #[account(address = market.orderbook @ ErrorCode::WrongMarket)]
    pub orderbook: UncheckedAccount<'info>,
    /// CHECK: Address pinned in the market.
    #[account(address = market.spline_collection @ ErrorCode::WrongMarket)]
    pub spline_collection: UncheckedAccount<'info>,
    /// CHECK: Address pinned in config.
    #[account(address = config.venue.hawkeye_program @ ErrorCode::WrongVenue)]
    pub hawkeye_program: UncheckedAccount<'info>,
    #[account(mut, seeds = [&SIGN_PDA_SEED], bump = sign_pda_account.bump, address = derive_sign_pda!())]
    pub sign_pda_account: Box<Account<'info, ArciumSignerAccount>>,
    #[account(address = derive_mxe_pda!())]
    pub mxe_account: Box<Account<'info, MXEAccount>>,
    /// CHECK: Validated by the Arcium program.
    #[account(mut, address = derive_mempool_pda!(mxe_account))]
    pub mempool_account: UncheckedAccount<'info>,
    /// CHECK: Validated by the Arcium program.
    #[account(mut, address = derive_execpool_pda!(mxe_account))]
    pub executing_pool: UncheckedAccount<'info>,
    /// CHECK: Arcium initializes the computation account at this address.
    #[account(mut, address = derive_comp_pda!(computation_offset, mxe_account))]
    pub computation_account: UncheckedAccount<'info>,
    #[account(address = derive_comp_def_pda!(COMP_DEF_OFFSET_CHECK_STOP_BOUND))]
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

#[callback_accounts("check_stop_bound")]
#[derive(Accounts)]
pub struct CheckStopBoundCallback<'info> {
    pub arcium_program: Program<'info, Arcium>,
    #[account(address = derive_comp_def_pda!(COMP_DEF_OFFSET_CHECK_STOP_BOUND))]
    pub comp_def_account: Account<'info, ComputationDefinitionAccount>,
    #[account(address = derive_mxe_pda!())]
    pub mxe_account: Account<'info, MXEAccount>,
    /// CHECK: Arcium validates the computation account; the handler matches it to the pending check.
    #[account(owner = arcium_program.key())]
    pub computation_account: UncheckedAccount<'info>,
    #[account(address = derive_cluster_pda!(mxe_account))]
    pub cluster_account: Account<'info, Cluster>,
    /// CHECK: The instructions sysvar, used to validate the callback transaction.
    #[account(address = ::arcium_anchor::solana_instructions_sysvar::ID)]
    pub instructions_sysvar: UncheckedAccount<'info>,
    /// CHECK: The handler checks owner and PDA for a live stop; an already-closed account is accepted.
    #[account(mut)]
    pub stop: UncheckedAccount<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
}

#[init_computation_definition_accounts("check_stop_bound", payer)]
#[derive(Accounts)]
pub struct InitCheckStopBoundCompDef<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    /// Only the admin registers the circuit.
    #[account(seeds = [CONFIG_SEED], bump = config.bump, constraint = config.admin == payer.key() @ ErrorCode::Unauthorized)]
    pub config: Box<Account<'info, Config>>,
    #[account(init_if_needed, space = 9, payer = payer, seeds = [&SIGN_PDA_SEED], bump, address = derive_sign_pda!())]
    pub sign_pda_account: Account<'info, ArciumSignerAccount>,
    #[account(mut, address = derive_mxe_pda!())]
    pub mxe_account: Box<Account<'info, MXEAccount>>,
    /// CHECK: Initialized and validated by the Arcium program.
    #[account(mut)]
    pub comp_def_account: UncheckedAccount<'info>,
    /// CHECK: Validated by the Arcium program.
    #[account(mut, address = derive_mxe_lut_pda!(mxe_account.lut_offset_slot))]
    pub address_lookup_table: UncheckedAccount<'info>,
    /// CHECK: The Address Lookup Table program.
    #[account(address = LUT_PROGRAM_ID)]
    pub lut_program: UncheckedAccount<'info>,
    pub arcium_program: Program<'info, Arcium>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ExecuteFired<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(seeds = [MARKET_SEED, market.orderbook.as_ref()], bump = market.bump)]
    pub market: Box<Account<'info, GhostMarket>>,
    /// CHECK: Phoenix trader account, decoded in the handler; Phoenix validates it when trading.
    #[account(mut)]
    pub trader: UncheckedAccount<'info>,
    /// CHECK: Seeds verified; signs the Phoenix order as the trader's position authority.
    #[account(seeds = [DELEGATE_SEED, trader.key().as_ref()], bump)]
    pub delegate: UncheckedAccount<'info>,
    #[account(
        mut,
        seeds = [STOP_SEED, trader.key().as_ref(), market.key().as_ref()],
        bump = stop.bump,
        has_one = trader @ ErrorCode::WrongTrader,
        has_one = market @ ErrorCode::WrongMarket,
    )]
    pub stop: Box<Account<'info, GhostStop>>,
    #[account(init, payer = payer, space = 8 + Proof::INIT_SPACE,
        seeds = [PROOF_SEED, config.proof_count.to_le_bytes().as_ref()], bump)]
    pub proof: Box<Account<'info, Proof>>,
    /// CHECK: Address pinned in config.
    #[account(address = config.venue.phoenix_program @ ErrorCode::WrongVenue)]
    pub phoenix_program: UncheckedAccount<'info>,
    /// CHECK: Address pinned in config.
    #[account(address = config.venue.phoenix_log_authority @ ErrorCode::WrongVenue)]
    pub phoenix_log_authority: UncheckedAccount<'info>,
    /// CHECK: Address pinned in config.
    #[account(mut, address = config.venue.phoenix_global_config @ ErrorCode::WrongVenue)]
    pub phoenix_global_config: UncheckedAccount<'info>,
    /// CHECK: Address pinned in config.
    #[account(mut, address = config.venue.perp_asset_map @ ErrorCode::WrongVenue)]
    pub perp_asset_map: UncheckedAccount<'info>,
    /// CHECK: Address pinned in the market.
    #[account(mut, address = market.orderbook @ ErrorCode::WrongMarket)]
    pub orderbook: UncheckedAccount<'info>,
    /// CHECK: Address pinned in the market.
    #[account(mut, address = market.spline_collection @ ErrorCode::WrongMarket)]
    pub spline_collection: UncheckedAccount<'info>,
    /// CHECK: Address pinned in config.
    #[account(address = config.venue.hawkeye_program @ ErrorCode::WrongVenue)]
    pub hawkeye_program: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct RetireStop<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(seeds = [MARKET_SEED, market.orderbook.as_ref()], bump = market.bump)]
    pub market: Box<Account<'info, GhostMarket>>,
    /// CHECK: Phoenix trader account, decoded in the handler.
    pub trader: UncheckedAccount<'info>,
    /// CHECK: Seeds verified; compared with the trader's live position authority.
    #[account(seeds = [DELEGATE_SEED, trader.key().as_ref()], bump)]
    pub delegate: UncheckedAccount<'info>,
    #[account(
        mut,
        seeds = [STOP_SEED, trader.key().as_ref(), market.key().as_ref()],
        bump = stop.bump,
        has_one = trader @ ErrorCode::WrongTrader,
        has_one = market @ ErrorCode::WrongMarket,
    )]
    pub stop: Box<Account<'info, GhostStop>>,
}

#[derive(Accounts)]
pub struct CancelStop<'info> {
    pub owner: Signer<'info>,
    #[account(
        mut,
        seeds = [STOP_SEED, stop.trader.as_ref(), stop.market.as_ref()],
        bump = stop.bump,
        has_one = owner @ ErrorCode::Unauthorized,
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
        seeds = [STOP_SEED, stop.trader.as_ref(), stop.market.as_ref()],
        bump = stop.bump,
        has_one = owner @ ErrorCode::Unauthorized,
    )]
    pub stop: Account<'info, GhostStop>,
}

// ------------------------------------------------------------------ events & errors

#[event]
pub struct StopArmed { pub stop: Pubkey, pub trader: Pubkey, pub market: Pubkey, pub is_long: bool }

#[event]
pub struct StopFired { pub stop: Pubkey, pub trader: Pubkey, pub mark: u64, pub slot: u64, pub trigger_price: u64, pub is_tp: bool }

#[event]
pub struct StopExecuted { pub stop: Pubkey, pub trader: Pubkey, pub price: u64, pub slot: u64 }

#[event]
pub struct StopRetired { pub stop: Pubkey, pub slot: u64 }

#[event]
pub struct ProofRecorded { pub index: u64, pub proof: Pubkey, pub stop: Pubkey, pub trader: Pubkey }

#[event]
pub struct PauseChanged { pub paused: bool, pub by: Pubkey }

#[error_code]
pub enum ErrorCode {
    #[msg("Signer is not authorized for this action")]
    Unauthorized,
    #[msg("Shroud is paused")]
    Paused,
    #[msg("A configuration parameter is out of range")]
    ParamOutOfRange,
    #[msg("This market is not enabled")]
    MarketDisabled,
    #[msg("The account is not the configured Phoenix venue account")]
    WrongVenue,
    #[msg("The account refers to a different market")]
    WrongMarket,
    #[msg("The account is not this stop's Phoenix trader")]
    WrongTrader,
    #[msg("The Phoenix trader index accounts are missing or invalid")]
    BadTraderIndex,
    #[msg("Phoenix or Hawkeye returned an unexpected result")]
    BadVenueView,
    #[msg("The Phoenix trader must delegate its position authority to the Shroud PDA")]
    InvalidDelegate,
    #[msg("This trader already has an active stop on this market")]
    StopAlreadyActive,
    #[msg("The trader has no open position on this market")]
    NoPosition,
    #[msg("Slippage must be positive and within the configured maximum")]
    SlippageOutOfRange,
    #[msg("The stop must be armed or have a timed-out pending check")]
    StopNotCheckable,
    #[msg("The existing check has not timed out")]
    CheckPending,
    #[msg("The check cooldown has not elapsed")]
    CheckCooldown,
    #[msg("The callback stop account is invalid")]
    InvalidStop,
    #[msg("The stop must be fired")]
    StopNotFired,
    #[msg("The position was not fully closed")]
    CloseIncomplete,
    #[msg("The stop is not active")]
    StopNotActive,
    #[msg("Only ended stops can be closed")]
    StopNotTerminal,
    #[msg("Arithmetic out of range")]
    MathOverflow,
    #[msg("The position or delegation changed, or the fire expired")]
    StopNotExecutable,
    #[msg("The Phoenix mark is missing or stale")]
    StaleMark,
    #[msg("The stop still matches its position and has not expired")]
    StopStillExecutable,
    #[msg("The encryption nonce is not bound to this stop and client key")]
    InvalidStopNonce,
    #[msg("The position side differs from the expected side")]
    SideMismatch,
    #[msg("The position lifetime differs from the expected one")]
    EpochMismatch,
    #[msg("The trader account and Phoenix's margin view disagree on the position")]
    PositionViewMismatch,
    #[msg("The stop's lifetime has ended")]
    StopExpired,
}
