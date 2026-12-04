//! Where Phoenix keeps a trader's live position. A resting order makes the trader "hot": the position then
//! lives in the active trader buffer (via the global trader index). This test shows the trader account is kept
//! in step for lots and sequence, which is what Shroud reads, and that Hawkeye agrees.
mod common;
use common::*;
use phoenix_rise_accounts::active_trader_buffer::ActiveTraderBuffer;
use phoenix_rise_accounts::global_trader_index::GlobalTraderIndex;
use phoenix_rise_accounts::trader::Trader;
use phoenix_rise_ix::types::{OrderFlags, Side};

#[test]
fn trader_account_tracks_hot_positions() {
    let mut h = Harness::new();
    h.vm.svm.warp_to_slot(1_000);
    h.refresh_oracles();
    let owner = h.vm.actor_pubkey("taker0");
    let trader = h.vm.actor_trader("taker0");
    let sol = h.asset_id("SOL");
    let steps = [
        ("open", Side::Bid, 100u64, false),
        ("close", Side::Ask, 100, false),
        ("reopen", Side::Bid, 70, false),
        ("rest", Side::Bid, 10, true),
        ("hot-add", Side::Bid, 30, false),
        ("hot-close", Side::Ask, 100, false),
        ("hot-reopen", Side::Ask, 40, false),
        ("hot-flip", Side::Bid, 90, false),
    ];
    for (label, side, lots, resting) in steps {
        let ix = if resting {
            h.limit_order(owner, trader, side, lots, h.price_ticks("SOL", 120.0))
        } else {
            let px = if side == Side::Bid { h.price_ticks("SOL", 160.0) } else { h.price_ticks("SOL", 140.0) };
            let flags = if label.ends_with("close") { OrderFlags::ReduceOnly } else { OrderFlags::None };
            h.market_order(owner, trader, side, lots, px, flags, 0)
        };
        h.must(vec![ix], "taker-0000", label);
        let tdata = h.vm.account_data(&trader);
        let t = Trader::try_from_account_bytes(&tdata).unwrap();
        let cold = t
            .positions()
            .find(|(a, _)| *a == sol as u64)
            .map(|(_, p)| (p.base_lot_position().as_inner(), p.position_sequence_number()));
        let gti_bufs: Vec<Vec<u8>> = h.gti().iter().map(|k| h.vm.account_data(k)).collect();
        let atb_bufs: Vec<Vec<u8>> = h.atb().iter().map(|k| h.vm.account_data(k)).collect();
        let gti = GlobalTraderIndex::try_from_account_buffers(gti_bufs.iter().map(|b| b.as_slice())).unwrap();
        let atb = ActiveTraderBuffer::try_from_account_buffers(atb_bufs.iter().map(|b| b.as_slice())).unwrap();
        let hot = gti.index(&trader).and_then(|i| {
            atb.iter_positions(i)
                .find(|(pid, _)| pid.asset_id() == sol)
                .map(|(_, p)| (p.position.base_lot_position.as_inner(), p.position.position_sequence_number))
        });
        let view = h.position("taker0", "SOL").base_lots;
        let is_hot = t.header.is_hot();
        println!("{label:10} hot={is_hot} | trader acct {cold:?} | buffer {hot:?} | hawkeye {view}");
        assert_eq!(is_hot, label == "rest" || label.starts_with("hot"));
        assert_eq!(cold.map_or(0, |c| c.0), view, "trader account lots == Hawkeye");
        if is_hot {
            assert_eq!(cold, hot, "trader account == active trader buffer (lots and sequence)");
        }
    }
}
