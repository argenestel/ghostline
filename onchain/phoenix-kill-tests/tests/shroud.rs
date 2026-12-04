//! shroud_phoenix against the deployed mainnet Phoenix programs (LiteSVM).
//! The Arcium MPC check cannot run here; a fire is injected by writing the stop account
//! exactly as `check_stop_bound_callback` would (status, fired mark, sample slot, revealed level).
//!
//! Build first: cargo-build-sbf --arch v3 --manifest-path ../ghostline_mxe/programs/shroud_phoenix/Cargo.toml
//! Run: PHOENIX_MAINNET_BPF_PROGRAMS=1 cargo test --test shroud -- --nocapture --test-threads=1
mod common;

use common::*;
use phoenix_rise_ix::types::{OrderFlags, Side};
use phoenix_rise_ix::{HAWKEYE_PROGRAM_ID, PHOENIX_PROGRAM_ID};
use phoenix_rise_litesvm_test::{SdkLocalnetProgram, parse_pubkey};
use sha2::{Digest, Sha256};
use solana_instruction::{AccountMeta, Instruction};
use solana_pubkey::Pubkey;

const PROGRAM_ID: Pubkey = solana_pubkey::pubkey!("Ctv3ogvNU2nDJSaYqZAGWbLGNrxJjKJ9AnWh4jCmdGVP");
const SO: &str = "../ghostline_mxe/target/deploy/shroud_phoenix.so";
const BPF_UPGRADEABLE: Pubkey = solana_pubkey::pubkey!("BPFLoaderUpgradeab1e11111111111111111111111");
const SYSTEM: Pubkey = solana_pubkey::pubkey!("11111111111111111111111111111111");

// GhostStop field offsets (after the 8-byte discriminator; see GhostStop in lib.rs).
const ST_STATUS: usize = 274;
const ST_LAST_CHECK_SLOT: usize = 320;
const ST_FIRED_MARK: usize = 352;
const ST_FIRED_SLOT: usize = 360;
const ST_EXEC_PRICE: usize = 368;
const ST_REVEALED_PRICE: usize = 384;
const ST_EXPIRES_SLOT: usize = 433;
const ST_FIRE_DEADLINE: usize = 449;
const LIFETIME: u64 = 100_000;
const FIRE_TTL: u64 = 1_500;
const ARMED: u8 = 1;
const FIRED: u8 = 3;
const EXECUTED: u8 = 4;
const CANCELED: u8 = 5;
const RETIRED: u8 = 6;

fn disc(name: &str) -> Vec<u8> {
    Sha256::digest(format!("global:{name}").as_bytes())[..8].to_vec()
}
fn pda(seeds: &[&[u8]]) -> Pubkey {
    Pubkey::find_program_address(seeds, &PROGRAM_ID).0
}
fn w(k: Pubkey) -> AccountMeta { AccountMeta::new(k, false) }
fn r(k: Pubkey) -> AccountMeta { AccountMeta::new_readonly(k, false) }
fn ws(k: Pubkey) -> AccountMeta { AccountMeta::new(k, true) }
fn rs(k: Pubkey) -> AccountMeta { AccountMeta::new_readonly(k, true) }

struct Env {
    h: Harness,
    admin: Pubkey,
    guardian: Pubkey,
    owner: Pubkey,
    trader: Pubkey,
    config: Pubkey,
    market: Pubkey,
    delegate: Pubkey,
    stop: Pubkey,
}

impl Env {
    fn new() -> Self {
        let mut h = Harness::with_programs(vec![SdkLocalnetProgram::new(PROGRAM_ID, SO)]);
        h.vm.svm.warp_to_slot(1_000);
        h.refresh_oracles();
        let admin = h.vm.add_signer("shroud-admin", 10_000_000_000);
        let guardian = h.vm.add_signer("shroud-guardian", 1_000_000_000);
        // Make `admin` the program's upgrade authority (LiteSVM deploys with none).
        let programdata = Pubkey::find_program_address(&[PROGRAM_ID.as_ref()], &BPF_UPGRADEABLE).0;
        let mut acc = h.vm.svm.get_account(&programdata).unwrap();
        acc.data[12] = 1;
        acc.data[13..45].copy_from_slice(admin.as_ref());
        h.vm.svm.set_account(programdata, acc).unwrap();

        let owner = h.vm.actor_pubkey("taker0");
        let trader = h.vm.actor_trader("taker0");
        let config = pda(&[b"config"]);
        let orderbook = h.orderbook("SOL");
        let market = pda(&[b"market", orderbook.as_ref()]);
        let delegate = pda(&[b"delegate", trader.as_ref()]);
        let stop = pda(&[b"stop", trader.as_ref(), market.as_ref()]);
        let mut env = Env { h, admin, guardian, owner, trader, config, market, delegate, stop };

        let mut data = disc("init_config");
        data.extend_from_slice(guardian.as_ref());
        for v in [2u64, 150, FIRE_TTL, 25, LIFETIME] { data.extend_from_slice(&v.to_le_bytes()); }
        data.extend_from_slice(&200u16.to_le_bytes());
        for k in [
            PHOENIX_PROGRAM_ID.to_owned(),
            parse_pubkey(&env.h.vm.fixture.addresses.log_authority).unwrap(),
            env.h.global_config(),
            env.h.perp_asset_map(),
            HAWKEYE_PROGRAM_ID,
        ] { data.extend_from_slice(k.as_ref()); }
        let ix = Instruction { program_id: PROGRAM_ID, data, accounts: vec![
            ws(admin), w(config), r(PROGRAM_ID), r(programdata), r(SYSTEM)] };
        env.h.must(vec![ix], "shroud-admin", "init_config");

        let ix = Instruction { program_id: PROGRAM_ID, data: disc("add_market"), accounts: vec![
            ws(admin), r(config), r(orderbook), r(env.h.spline("SOL")), w(market), r(SYSTEM)] };
        env.h.must(vec![ix], "shroud-admin", "add_market");
        env
    }

    fn order(&mut self, side: Side, lots: u64, flags: OrderFlags) {
        let px = if side == Side::Bid { self.h.price_ticks("SOL", 160.0) } else { self.h.price_ticks("SOL", 140.0) };
        let ix = self.h.market_order(self.owner, self.trader, side, lots, px, flags, 0);
        self.h.must(vec![ix], "taker-0000", "owner order");
    }

    fn delegate_to_shroud(&mut self) {
        let ix = self.h.delegate_ix(self.owner, self.trader, self.delegate);
        self.h.must(vec![ix], "taker-0000", "delegate to Shroud PDA");
    }

    fn create_stop_ix(&self, expected_is_long: bool, expected_epoch: Option<u64>) -> Instruction {
        let client_pubkey = [7u8; 32];
        let hash = Sha256::new().chain_update(b"shroud:phoenix:stop:v1:nonce").chain_update(self.stop.as_ref())
            .chain_update(client_pubkey).finalize();
        let nonce = u128::from_le_bytes(hash[..16].try_into().unwrap());
        let mut data = disc("create_stop");
        for b in [1u8, 2, 3, 4] { data.extend_from_slice(&[b; 32]); } // ciphertexts (opaque to the program)
        data.extend_from_slice(&client_pubkey);
        data.extend_from_slice(&nonce.to_le_bytes());
        data.extend_from_slice(&100u16.to_le_bytes()); // 1% slippage
        data.push(expected_is_long as u8);
        match expected_epoch { Some(e) => { data.push(1); data.extend_from_slice(&e.to_le_bytes()); } None => data.push(0) }
        Instruction { program_id: PROGRAM_ID, data, accounts: vec![
            ws(self.owner), r(self.config), r(self.market), r(self.trader), r(self.delegate), w(self.stop), r(SYSTEM)] }
    }

    fn stop_data(&self) -> Vec<u8> { self.h.vm.account_data(&self.stop)[8..].to_vec() }
    fn status(&self) -> u8 { self.stop_data()[ST_STATUS] }
    fn u64_at(&self, at: usize) -> u64 { u64::from_le_bytes(self.stop_data()[at..at + 8].try_into().unwrap()) }

    /// What a firing `check_stop_bound_callback` writes.
    fn inject_fire(&mut self, fired_mark: u64, sample_slot: u64, revealed: u64) {
        let mut acc = self.h.vm.svm.get_account(&self.stop).unwrap();
        let d = &mut acc.data[8..];
        d[ST_STATUS] = FIRED;
        d[ST_FIRED_MARK..ST_FIRED_MARK + 8].copy_from_slice(&fired_mark.to_le_bytes());
        d[ST_LAST_CHECK_SLOT..ST_LAST_CHECK_SLOT + 8].copy_from_slice(&sample_slot.to_le_bytes());
        d[ST_FIRED_SLOT..ST_FIRED_SLOT + 8].copy_from_slice(&(sample_slot + 3).to_le_bytes());
        d[ST_REVEALED_PRICE..ST_REVEALED_PRICE + 8].copy_from_slice(&revealed.to_le_bytes());
        d[ST_FIRE_DEADLINE..ST_FIRE_DEADLINE + 8].copy_from_slice(&(sample_slot + FIRE_TTL).to_le_bytes());
        self.h.vm.svm.set_account(self.stop, acc).unwrap();
    }

    fn proof_count(&self) -> u64 {
        let d = self.h.vm.account_data(&self.config);
        let len = d.len();
        u64::from_le_bytes(d[len - 9..len - 1].try_into().unwrap())
    }

    fn execute_ix(&self) -> Instruction {
        let proof = pda(&[b"proof", &self.proof_count().to_le_bytes()]);
        let h = &self.h;
        let mut accounts = vec![
            ws(h.vm.signer_pubkey("payer")), w(self.config), r(self.market), w(self.trader), r(self.delegate),
            w(self.stop), w(proof), r(PHOENIX_PROGRAM_ID.to_owned()),
            r(parse_pubkey(&h.vm.fixture.addresses.log_authority).unwrap()), w(h.global_config()),
            w(h.perp_asset_map()), w(h.orderbook("SOL")), w(h.spline("SOL")), r(HAWKEYE_PROGRAM_ID), r(SYSTEM),
        ];
        let gti = h.gti();
        accounts.extend(gti.iter().copied().map(w));
        accounts.extend(h.atb().into_iter().map(w));
        let mut data = disc("execute_fired");
        data.push(gti.len() as u8);
        Instruction { program_id: PROGRAM_ID, data, accounts }
    }

    fn update_config_ix(&self, max_slippage_bps: u16) -> Instruction {
        let mut data = disc("update_config");
        data.extend_from_slice(self.guardian.as_ref());
        for v in [2u64, 150, FIRE_TTL, 25, LIFETIME] { data.extend_from_slice(&v.to_le_bytes()); }
        data.extend_from_slice(&max_slippage_bps.to_le_bytes());
        Instruction { program_id: PROGRAM_ID, data, accounts: vec![rs(self.admin), w(self.config)] }
    }

    fn set_market_enabled_ix(&self, enabled: bool) -> Instruction {
        let mut data = disc("set_market_enabled");
        data.push(enabled as u8);
        Instruction { program_id: PROGRAM_ID, data, accounts: vec![rs(self.admin), r(self.config), w(self.market)] }
    }

    fn retire_ix(&self) -> Instruction {
        Instruction { program_id: PROGRAM_ID, data: disc("retire_stop"), accounts: vec![
            r(self.config), r(self.market), r(self.trader), r(self.delegate), w(self.stop)] }
    }

    fn try_payer(&mut self, ix: Instruction, payer: &str) -> Result<litesvm::types::TransactionMetadata, litesvm::types::FailedTransactionMetadata> {
        self.h.vm.try_send_instructions_with_metadata(vec![ix], payer)
    }

    fn arm_short(&mut self) {
        self.order(Side::Ask, 100, OrderFlags::None);
        self.delegate_to_shroud();
        let ix = self.create_stop_ix(false, None);
        self.h.must(vec![ix], "taker-0000", "create_stop short");
        assert_eq!(self.status(), ARMED);
    }

    fn arm_long(&mut self) -> u64 {
        self.order(Side::Bid, 100, OrderFlags::None);
        self.delegate_to_shroud();
        let ix = self.create_stop_ix(true, None);
        self.h.must(vec![ix], "taker-0000", "create_stop");
        assert_eq!(self.status(), ARMED);
        self.u64_at(284) // armed_epoch
    }
}

fn err_has(r: &Result<litesvm::types::TransactionMetadata, litesvm::types::FailedTransactionMetadata>, name: &str) -> bool {
    match r { Ok(_) => false, Err(e) => e.meta.logs.iter().any(|l| l.contains(name)) }
}

#[test]
fn execute_closes_through_phoenix_with_pda_signature() {
    let mut e = Env::new();
    let epoch = e.arm_long();
    println!("armed long 100 lots, Phoenix position_sequence {epoch}");
    let mark = e.h.bbo("SOL");
    println!("Hawkeye mark {} ticks updated at slot {} (now {})", mark.mark_price_ticks, mark.mark_price_last_updated_slot, e.h.vm.svm.get_sysvar::<solana_clock::Clock>().slot);
    let now = e.h.vm.svm.get_sysvar::<solana_clock::Clock>().slot;
    e.inject_fire(mark.mark_price_ticks, now, e.h.price_ticks("SOL", 150.5));
    let ix = e.execute_ix();
    let r = e.try_payer(ix, "payer");
    println!("execute_fired: {}", outcome(&r));
    assert!(r.is_ok(), "{}", logs(&r));
    assert_eq!(e.status(), EXECUTED);
    assert_eq!(e.h.position("taker0", "SOL").base_lots, 0, "flat after execute");
    assert_eq!(e.proof_count(), 1);
    let fill = e.u64_at(ST_EXEC_PRICE);
    println!("fill {fill} ticks (bid levels 149.5/149 -> {}/{} ticks)", e.h.price_ticks("SOL", 149.5), e.h.price_ticks("SOL", 149.0));
    assert!(fill <= e.h.price_ticks("SOL", 149.5) && fill >= e.h.price_ticks("SOL", 148.5));
    // A second execute is rejected: the stop is no longer FIRED.
    let ix = e.execute_ix();
    assert!(err_has(&e.try_payer(ix, "payer"), "StopNotFired"));
}

#[test]
fn execute_closes_a_short_by_buying() {
    let mut e = Env::new();
    e.arm_short();
    let mark = e.h.bbo("SOL").mark_price_ticks;
    let now = e.h.vm.svm.get_sysvar::<solana_clock::Clock>().slot;
    e.inject_fire(mark, now, mark);
    let ix = e.execute_ix();
    let r = e.try_payer(ix, "payer");
    println!("execute_fired (short): {}", outcome(&r));
    assert!(r.is_ok(), "{}", logs(&r));
    assert_eq!(e.status(), EXECUTED);
    assert_eq!(e.h.position("taker0", "SOL").base_lots, 0);
    let fill = e.u64_at(ST_EXEC_PRICE);
    println!("short fill {fill} ticks (asks 150.5/151 -> {} ticks)", e.h.price_ticks("SOL", 150.5));
    assert!(fill >= e.h.price_ticks("SOL", 150.5) && fill <= e.h.price_ticks("SOL", 151.5));
}

#[test]
fn execute_rejects_stale_mark_expired_fire_and_reopened_position() {
    let mut e = Env::new();
    e.arm_long();
    let mark = e.h.bbo("SOL").mark_price_ticks;
    let now = e.h.vm.svm.get_sysvar::<solana_clock::Clock>().slot;

    // Stale mark: 26 slots after the last oracle update with max age 25.
    e.inject_fire(mark, now, mark);
    e.h.vm.svm.warp_to_slot(now + 26);
    let ix = e.execute_ix();
    let r = e.try_payer(ix, "payer");
    println!("stale mark: {}", outcome(&r));
    // Phoenix itself may reject the stale mark first; either way nothing trades.
    assert!(r.is_err());
    assert_eq!(e.status(), FIRED);
    assert_eq!(e.h.position("taker0", "SOL").base_lots, 100);

    // Expired fire: sample slot older than the 1,500-slot TTL, with a fresh mark.
    e.h.vm.svm.warp_to_slot(now + 1_600);
    e.h.refresh_oracles();
    let ix = e.execute_ix();
    let r = e.try_payer(ix, "payer");
    println!("expired fire: {}", outcome(&r));
    assert!(err_has(&r, "StopNotExecutable"));
    let ix = e.retire_ix();
    let r = e.try_payer(ix, "payer");
    println!("retire expired fire: {}", outcome(&r));
    assert!(r.is_ok(), "{}", logs(&r));
    assert_eq!(e.status(), RETIRED);

    // Re-arm, then close and reopen the same side: a new Phoenix position lifetime.
    let ix = e.create_stop_ix(true, None);
    e.h.must(vec![ix], "taker-0000", "re-arm");
    e.order(Side::Ask, 100, OrderFlags::ReduceOnly);
    e.order(Side::Bid, 100, OrderFlags::None);
    let now = e.h.vm.svm.get_sysvar::<solana_clock::Clock>().slot;
    e.inject_fire(mark, now, mark);
    let ix = e.execute_ix();
    let r = e.try_payer(ix, "payer");
    println!("reopened position: {}", outcome(&r));
    assert!(err_has(&r, "StopNotExecutable"));
    assert_eq!(e.h.position("taker0", "SOL").base_lots, 100, "the new position is untouched");
    let ix = e.retire_ix();
    assert!(e.try_payer(ix, "payer").is_ok());
    assert_eq!(e.status(), RETIRED);
}

#[test]
fn slippage_bound_holds_all_or_none() {
    let mut e = Env::new();
    e.arm_long();
    let now = e.h.vm.svm.get_sysvar::<solana_clock::Clock>().slot;
    // Fired at 155 (well above the book): the 1% floor is 153.45, above the best bid (149.5).
    let fired = e.h.price_ticks("SOL", 155.0);
    e.inject_fire(fired, now, fired);
    let ix = e.execute_ix();
    let r = e.try_payer(ix, "payer");
    println!("close below the floor: {}", outcome(&r));
    assert!(r.is_err());
    assert_eq!(e.status(), FIRED, "the stop stays fired for a retry within its TTL");
    assert_eq!(e.h.position("taker0", "SOL").base_lots, 100, "nothing partially filled");
}

#[test]
fn arming_rules_pause_and_revocation() {
    let mut e = Env::new();
    // No position.
    e.delegate_to_shroud();
    let ix = e.create_stop_ix(true, None);
    assert!(err_has(&e.try_payer(ix, "taker-0000"), "NoPosition"));
    e.order(Side::Bid, 100, OrderFlags::None);
    // Wrong side / wrong epoch.
    let ix = e.create_stop_ix(false, None);
    assert!(err_has(&e.try_payer(ix, "taker-0000"), "SideMismatch"));
    let ix = e.create_stop_ix(true, Some(99));
    assert!(err_has(&e.try_payer(ix, "taker-0000"), "EpochMismatch"));
    // Not delegated.
    let reset = e.h.delegate_ix(e.owner, e.trader, e.owner);
    e.h.must(vec![reset], "taker-0000", "undelegate");
    let ix = e.create_stop_ix(true, None);
    assert!(err_has(&e.try_payer(ix, "taker-0000"), "InvalidDelegate"));
    e.delegate_to_shroud();

    // Guardian pauses: arming is blocked; the owner can still cancel.
    let pause = |signer: Pubkey, config: Pubkey, on: bool| {
        let mut data = disc("set_paused");
        data.push(on as u8);
        Instruction { program_id: PROGRAM_ID, data, accounts: vec![rs(signer), w(config)] }
    };
    e.h.must(vec![pause(e.guardian, e.config, true)], "shroud-guardian", "guardian pauses");
    let ix = e.create_stop_ix(true, None);
    assert!(err_has(&e.try_payer(ix, "taker-0000"), "Paused"), "arming is blocked while paused");
    e.h.must(vec![pause(e.admin, e.config, false)], "shroud-admin", "admin unpauses");
    e.h.must(vec![e.create_stop_ix(true, None)], "taker-0000", "arm before pause");
    e.h.must(vec![pause(e.guardian, e.config, true)], "shroud-guardian", "guardian pauses again");
    let r = e.try_payer(pause(e.guardian, e.config, false), "shroud-guardian");
    println!("guardian unpauses: {}", outcome(&r));
    assert!(err_has(&r, "Unauthorized"));
    let ix = e.execute_ix();
    assert!(err_has(&e.try_payer(ix, "payer"), "Paused"));
    let cancel = Instruction { program_id: PROGRAM_ID, data: disc("cancel_stop"), accounts: vec![rs(e.owner), w(e.stop)] };
    e.h.must(vec![cancel], "taker-0000", "owner cancels while paused");
    assert_eq!(e.status(), CANCELED);
    e.h.must(vec![pause(e.admin, e.config, false)], "shroud-admin", "admin unpauses");

    // Owner revokes delegation: anyone can retire the stop.
    e.h.must(vec![e.create_stop_ix(true, None)], "taker-0000", "re-arm");
    let reset = e.h.delegate_ix(e.owner, e.trader, e.owner);
    e.h.must(vec![reset], "taker-0000", "revoke");
    let ix = e.retire_ix();
    assert!(e.try_payer(ix, "payer").is_ok());
    assert_eq!(e.status(), RETIRED);
}

#[test]
fn init_config_requires_the_upgrade_authority() {
    let e = Env::new(); // succeeded with the upgrade authority
    let d = e.h.vm.account_data(&e.config);
    assert_eq!(&d[8..40], e.admin.as_ref());
    // A second init (any signer) fails: the config PDA exists. A non-authority init is covered by the
    // ProgramData constraint; exercised below on a fresh VM.
    let mut h = Harness::with_programs(vec![SdkLocalnetProgram::new(PROGRAM_ID, SO)]);
    let intruder = h.vm.add_signer("intruder", 10_000_000_000);
    let programdata = Pubkey::find_program_address(&[PROGRAM_ID.as_ref()], &BPF_UPGRADEABLE).0;
    let mut data = disc("init_config");
    data.extend_from_slice(intruder.as_ref());
    for v in [2u64, 150, FIRE_TTL, 25, LIFETIME] { data.extend_from_slice(&v.to_le_bytes()); }
    data.extend_from_slice(&200u16.to_le_bytes());
    for _ in 0..5 { data.extend_from_slice(intruder.as_ref()); }
    let ix = Instruction { program_id: PROGRAM_ID, data, accounts: vec![
        ws(intruder), w(pda(&[b"config"])), r(PROGRAM_ID), r(programdata), r(SYSTEM)] };
    let r = h.vm.try_send_instructions_with_metadata(vec![ix], "intruder");
    println!("init_config by a non-authority: {}", outcome(&r));
    assert!(err_has(&r, "Unauthorized"));
}

#[test]
fn live_risk_controls_apply_to_existing_stops() {
    let mut e = Env::new();
    e.arm_long();
    let mark = e.h.bbo("SOL").mark_price_ticks;
    let now = e.h.vm.svm.get_sysvar::<solana_clock::Clock>().slot;
    e.inject_fire(mark, now, mark);

    // Disabled market: no execution (cancel and retire stay available).
    e.h.must(vec![e.set_market_enabled_ix(false)], "shroud-admin", "disable market");
    let ix = e.execute_ix();
    assert!(err_has(&e.try_payer(ix, "payer"), "MarketDisabled"));
    e.h.must(vec![e.set_market_enabled_ix(true)], "shroud-admin", "enable market");

    // The stop was armed with 1% slippage; the admin lowers the cap to 0.1%. The floor becomes
    // 150 * 0.999 = 149.85, above the best bid (149.5), so the close must not happen.
    e.h.must(vec![e.update_config_ix(10)], "shroud-admin", "lower slippage cap");
    let ix = e.execute_ix();
    let r = e.try_payer(ix, "payer");
    println!("execute under a lowered cap: {}", outcome(&r));
    assert!(r.is_err());
    assert_eq!(e.h.position("taker0", "SOL").base_lots, 100);
    e.h.must(vec![e.update_config_ix(200)], "shroud-admin", "restore cap");
    let ix = e.execute_ix();
    assert!(e.try_payer(ix, "payer").is_ok());

    // Parameters that would leave a callback without a fire window are rejected.
    let mut bad = e.update_config_ix(200);
    let at = 8 + 32 + 8 * 2; // fire_ttl after cooldown and pending timeout
    bad.data[at..at + 8].copy_from_slice(&100u64.to_le_bytes());
    assert!(err_has(&e.try_payer(bad, "shroud-admin"), "ParamOutOfRange"));
}

#[test]
fn stops_expire_and_can_then_be_retired() {
    let mut e = Env::new();
    e.arm_long();
    let expires = e.u64_at(ST_EXPIRES_SLOT);
    let now = e.h.vm.svm.get_sysvar::<solana_clock::Clock>().slot;
    assert_eq!(expires, now + LIFETIME);
    let ix = e.retire_ix();
    assert!(err_has(&e.try_payer(ix, "payer"), "StopStillExecutable"), "a live stop cannot be retired");
    e.h.vm.svm.warp_to_slot(expires + 1);
    let ix = e.retire_ix();
    let r = e.try_payer(ix, "payer");
    println!("retire after lifetime: {}", outcome(&r));
    assert!(r.is_ok(), "{}", logs(&r));
    assert_eq!(e.status(), RETIRED);
}

#[test]
fn registration_and_trader_index_accounts_are_canonical() {
    let mut e = Env::new();
    // A second market registered with another market's spline is rejected.
    let eth_book = e.h.orderbook("ETH");
    let eth_market = pda(&[b"market", eth_book.as_ref()]);
    let ix = Instruction { program_id: PROGRAM_ID, data: disc("add_market"), accounts: vec![
        ws(e.admin), r(e.config), r(eth_book), r(e.h.spline("SOL")), w(eth_market), r(SYSTEM)] };
    let res = e.try_payer(ix, "shroud-admin");
    println!("add ETH with SOL spline: {}", outcome(&res));
    assert!(err_has(&res, "WrongMarket"));
    let ix = Instruction { program_id: PROGRAM_ID, data: disc("add_market"), accounts: vec![
        ws(e.admin), r(e.config), r(eth_book), r(e.h.spline("ETH")), w(eth_market), r(SYSTEM)] };
    assert!(e.try_payer(ix, "shroud-admin").is_ok());

    // Swapped trader-index groups are rejected before any trade.
    e.arm_long();
    let mark = e.h.bbo("SOL").mark_price_ticks;
    let now = e.h.vm.svm.get_sysvar::<solana_clock::Clock>().slot;
    e.inject_fire(mark, now, mark);
    let mut ix = e.execute_ix();
    let n = ix.accounts.len();
    ix.accounts.swap(n - 1, n - 2);
    let res = e.try_payer(ix, "payer");
    println!("swapped trader index accounts: {}", outcome(&res));
    assert!(err_has(&res, "BadTraderIndex"));
    assert_eq!(e.h.position("taker0", "SOL").base_lots, 100);
}

#[test]
fn execute_works_for_a_hot_trader() {
    let mut e = Env::new();
    e.arm_long();
    // The owner rests a bid far below the book: Phoenix moves the trader to hot storage.
    let owner = e.h.vm.actor_pubkey("taker0");
    let trader = e.h.vm.actor_trader("taker0");
    let ix = e.h.limit_order(owner, trader, Side::Bid, 10, e.h.price_ticks("SOL", 120.0));
    e.h.must(vec![ix], "taker-0000", "owner rests an order (trader becomes hot)");
    let mark = e.h.bbo("SOL").mark_price_ticks;
    let now = e.h.vm.svm.get_sysvar::<solana_clock::Clock>().slot;
    e.inject_fire(mark, now, mark);
    let ix = e.execute_ix();
    let res = e.try_payer(ix, "payer");
    println!("execute for hot trader: {}", outcome(&res));
    assert!(res.is_ok(), "{}", logs(&res));
    assert_eq!(e.h.position("taker0", "SOL").base_lots, 0);
    assert_eq!(e.status(), EXECUTED);
}
