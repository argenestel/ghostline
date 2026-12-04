//! K1 (part 1): what a Phoenix position authority set with `DelegateTrader` can and cannot do,
//! measured against the deployed mainnet Phoenix, Ember and Hawkeye programs in LiteSVM.
//!
//! The delegate here is an ordinary keypair. Phoenix only sees a signer, so its authority checks
//! are the same for a keypair and for a PDA signing through `invoke_signed`. Part 2 (the Shroud
//! program signing as its PDA) is in `k1_pda.rs`.
//!
//! Run: PHOENIX_MAINNET_BPF_PROGRAMS=1 RISE_SDK_LOCALNET_REQUIRE_PROGRAMS=1 cargo test --test k1_authority -- --nocapture

mod common;

use common::*;
use phoenix_rise_ix::types::{OrderFlags, Side};

#[test]
fn k1_delegate_can_close_but_not_withdraw_or_redelegate() {
    let mut h = Harness::new();
    let owner = h.vm.actor_pubkey("taker0");
    let trader = h.vm.actor_trader("taker0");
    let delegate = h.vm.add_signer("shroud-delegate", 10_000_000_000);
    // Past Phoenix's deposit cooldown (150 slots) so withdrawal results reflect authority only.
    h.vm.svm.warp_to_slot(1_000);
    h.refresh_oracles();

    // Owner opens 1 SOL long (SOL market: 2 base-lot decimals, so 100 lots = 1 SOL).
    let open = h.market_order(owner, trader, Side::Bid, 100, h.price_ticks("SOL", 152.0), OrderFlags::None, 0);
    h.must(vec![open], "taker-0000", "owner opens long");
    let before = h.position("taker0", "SOL");
    println!("position after open: {} lots", before.base_lots);
    assert_eq!(before.base_lots, 100);

    // Owner delegates the position authority.
    let ix = h.delegate_ix(owner, trader, delegate);
    h.must(vec![ix], "taker-0000", "owner delegates position authority");

    // Delegate cannot re-delegate (Phoenix requires the trader wallet authority).
    let redelegate = h.delegate_ix(delegate, trader, delegate);
    let r = h.vm.try_send_instructions_with_metadata(vec![redelegate], "shroud-delegate");
    println!("delegate re-delegates: {}", outcome(&r));
    assert!(r.is_err(), "delegate must not be able to re-delegate");

    // Delegate cannot withdraw collateral.
    let withdraw = h.withdraw_ix(delegate, "taker0", 1_000_000);
    let r = h.vm.try_send_instructions_with_metadata(vec![withdraw], "shroud-delegate");
    println!("delegate withdraws: {}", outcome(&r));
    assert!(r.is_err(), "delegate must not be able to withdraw");

    // Delegate closes the full position: reduce-only IOC, all-or-none (min fill = size), with a floor.
    let close = h.market_order(delegate, trader, Side::Ask, 100, h.price_ticks("SOL", 148.0), OrderFlags::ReduceOnly, 100);
    let r = h.vm.try_send_instructions_with_metadata(vec![close], "shroud-delegate");
    println!("delegate reduce-only close: {}", outcome(&r));
    assert!(r.is_ok(), "delegate must be able to close: {}", logs(&r));
    let after = h.position("taker0", "SOL");
    println!("position after delegate close: {} lots", after.base_lots);
    assert_eq!(after.base_lots, 0);

    // Reduce-only on a flat position cannot open a short.
    let again = h.market_order(delegate, trader, Side::Ask, 100, h.price_ticks("SOL", 140.0), OrderFlags::ReduceOnly, 0);
    let r = h.vm.try_send_instructions_with_metadata(vec![again], "shroud-delegate");
    let flat = h.position("taker0", "SOL");
    println!("reduce-only on flat: {} -> {} lots", outcome(&r), flat.base_lots);
    assert_eq!(flat.base_lots, 0);

    // Record (not a requirement): can the delegate open new exposure? Shroud only ever sends reduce-only
    // orders, so this is governed by the Shroud program, but the threat model must say what Phoenix allows.
    let open_by_delegate = h.market_order(delegate, trader, Side::Bid, 100, h.price_ticks("SOL", 152.0), OrderFlags::None, 0);
    let r = h.vm.try_send_instructions_with_metadata(vec![open_by_delegate], "shroud-delegate");
    let p = h.position("taker0", "SOL");
    println!("RECORD delegate opens new exposure: {} (lots now {})", outcome(&r), p.base_lots);
    if p.base_lots != 0 {
        let close = h.market_order(delegate, trader, Side::Ask, p.base_lots as u64, h.price_ticks("SOL", 140.0), OrderFlags::ReduceOnly, 0);
        h.must(vec![close], "shroud-delegate", "cleanup");
    }

    // Owner keeps control of funds and can revoke.
    let withdraw = h.withdraw_ix(owner, "taker0", 1_000_000);
    let r = h.vm.try_send_instructions_with_metadata(vec![withdraw], "taker-0000");
    println!("owner withdraws while delegated: {}", outcome(&r));
    assert!(r.is_ok(), "owner must keep withdrawal rights: {}", logs(&r));

    let reset = h.delegate_ix(owner, trader, owner);
    h.must(vec![reset], "taker-0000", "owner revokes delegation");
    let close = h.market_order(delegate, trader, Side::Ask, 1, h.price_ticks("SOL", 140.0), OrderFlags::None, 0);
    let r = h.vm.try_send_instructions_with_metadata(vec![close], "shroud-delegate");
    println!("revoked delegate trades: {}", outcome(&r));
    assert!(r.is_err(), "revoked delegate must not trade");

    // Record: can the owner still trade while delegated? (decides whether Shroud must expect owner trades.)
    let ix = h.delegate_ix(owner, trader, delegate);
    h.must(vec![ix], "taker-0000", "re-delegate");
    let own = h.market_order(owner, trader, Side::Bid, 100, h.price_ticks("SOL", 152.0), OrderFlags::None, 0);
    let r = h.vm.try_send_instructions_with_metadata(vec![own], "taker-0000");
    println!("RECORD owner trades while delegated: {}", outcome(&r));
}

#[test]
fn k1_hawkeye_mark_and_position_views() {
    let mut h = Harness::new();
    let owner = h.vm.actor_pubkey("taker0");
    let trader = h.vm.actor_trader("taker0");
    let bbo = h.bbo("SOL");
    println!(
        "SOL ViewBbo: mark {} ticks (slot {}), index {} ticks, bid {:?}, ask {:?}",
        bbo.mark_price_ticks, bbo.mark_price_last_updated_slot, bbo.index_price_ticks,
        bbo.best_bid_ticks(), bbo.best_ask_ticks()
    );
    assert!(bbo.mark_price_ticks > 0);
    assert_eq!(bbo.mark_price_ticks, h.price_ticks("SOL", 150.0));

    let open = h.market_order(owner, trader, Side::Ask, 50, h.price_ticks("SOL", 148.0), OrderFlags::None, 0);
    h.must(vec![open], "taker-0000", "owner opens short");
    let p = h.position("taker0", "SOL");
    println!("ViewMarginForAsset: base_lots {} mark {} ticks", p.base_lots, p.mark_price_ticks);
    assert_eq!(p.base_lots, -50);

    h.vm.move_market_price_usd("SOL", 140.0);
    let bbo2 = h.bbo("SOL");
    println!("after move: mark {} ticks (slot {})", bbo2.mark_price_ticks, bbo2.mark_price_last_updated_slot);
    assert_eq!(bbo2.mark_price_ticks, h.price_ticks("SOL", 140.0));
}
