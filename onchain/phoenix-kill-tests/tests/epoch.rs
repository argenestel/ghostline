//! Does Phoenix give each position lifetime a distinct marker that Shroud can pin as the armed epoch?
//! Reads the trader account directly (phoenix-rise-accounts) through open / close / reopen / flip.
mod common;

use common::*;
use phoenix_rise_accounts::trader::Trader;
use phoenix_rise_ix::types::{OrderFlags, Side};

fn snapshot(h: &Harness, actor: &str, asset_id: u32) -> (i64, Option<u8>, u64, [u8; 32]) {
    let data = h.vm.account_data(&h.vm.actor_trader(actor));
    let t = Trader::try_from_account_bytes(&data).unwrap();
    let pos = t.positions().find(|(a, _)| *a == asset_id as u64).map(|(_, p)| p);
    let seq = pos.as_ref().map(|p| p.position_sequence_number());
    let lots = pos.as_ref().map(|p| p.base_lot_position().as_inner()).unwrap_or(0);
    (lots, seq, t.header.sequence_number().sequence_number, *t.header.position_authority())
}

#[test]
fn position_sequence_through_lifecycle() {
    let mut h = Harness::new();
    h.vm.svm.warp_to_slot(1_000);
    h.refresh_oracles();
    let owner = h.vm.actor_pubkey("taker0");
    let trader = h.vm.actor_trader("taker0");
    let sol = h.asset_id("SOL");
    let hi = h.price_ticks("SOL", 152.0);
    let lo = h.price_ticks("SOL", 148.0);
    println!("SOL asset id {sol}");
    println!("initial          {:?}", snapshot(&h, "taker0", sol));
    let steps: Vec<(&str, Side, u64, OrderFlags)> = vec![
        ("open long 100", Side::Bid, 100, OrderFlags::None),
        ("add long 50", Side::Bid, 50, OrderFlags::None),
        ("reduce 50", Side::Ask, 50, OrderFlags::ReduceOnly),
        ("close 100", Side::Ask, 100, OrderFlags::ReduceOnly),
        ("reopen long 100", Side::Bid, 100, OrderFlags::None),
        ("flip to short 50", Side::Ask, 150, OrderFlags::None),
        ("close short", Side::Bid, 50, OrderFlags::ReduceOnly),
        ("reopen long 100", Side::Bid, 100, OrderFlags::None),
    ];
    let mut seqs = vec![];
    for (label, side, lots, flags) in steps {
        let px = if side == Side::Bid { hi } else { lo };
        let ix = h.market_order(owner, trader, side, lots, px, flags, 0);
        h.must(vec![ix], "taker-0000", label);
        let (l, s, ts, _) = snapshot(&h, "taker0", sol);
        let view = h.position("taker0", "SOL");
        println!("{label:16} lots {l:5} (hawkeye {:5})  position_seq {s:?}  trader_seq {ts}", view.base_lots);
        assert_eq!(l, view.base_lots, "trader account and Hawkeye disagree");
        seqs.push(s);
    }
    // Same lifetime across add/reduce; new value on reopen and on flip; none when flat.
    assert_eq!(seqs[0], seqs[1]);
    assert_eq!(seqs[1], seqs[2]);
    assert_eq!(seqs[3], None);
    assert!(seqs[4].is_some() && seqs[4] != seqs[0]);
    assert!(seqs[5].is_some() && seqs[5] != seqs[4]);
    assert_eq!(seqs[6], None);
    assert!(seqs[7].is_some() && seqs[7] != seqs[5]);
}
