//! Where does Phoenix keep a trader's live position: the trader account (cold) or the active trader
//! buffer via the global trader index (hot)? Compare both with Hawkeye.
mod common;
use common::*;
use phoenix_rise_accounts::active_trader_buffer::ActiveTraderBuffer;
use phoenix_rise_accounts::global_trader_index::GlobalTraderIndex;
use phoenix_rise_accounts::orderbook::TraderPositionId;
use phoenix_rise_accounts::trader::Trader;
use phoenix_rise_ix::types::{OrderFlags, Side};

#[test]
fn position_storage() {
    let mut h = Harness::new();
    h.vm.svm.warp_to_slot(1_000);
    h.refresh_oracles();
    let owner = h.vm.actor_pubkey("taker0");
    let trader = h.vm.actor_trader("taker0");
    let sol = h.asset_id("SOL");
    for (label, side, lots) in [("open", Side::Bid, 100u64), ("close", Side::Ask, 100), ("reopen", Side::Bid, 70)] {
        let px = if side == Side::Bid { h.price_ticks("SOL", 160.0) } else { h.price_ticks("SOL", 140.0) };
        let flags = if label == "close" { OrderFlags::ReduceOnly } else { OrderFlags::None };
        let ix = h.market_order(owner, trader, side, lots, px, flags, 0);
        h.must(vec![ix], "taker-0000", label);
        let tdata = h.vm.account_data(&trader);
        let t = Trader::try_from_account_bytes(&tdata).unwrap();
        let cold = t.positions().find(|(a, _)| *a == sol as u64).map(|(_, p)| (p.base_lot_position().as_inner(), p.position_sequence_number()));
        let gti_bufs: Vec<Vec<u8>> = h.gti().iter().map(|k| h.vm.account_data(k)).collect();
        let atb_bufs: Vec<Vec<u8>> = h.atb().iter().map(|k| h.vm.account_data(k)).collect();
        let gti = GlobalTraderIndex::try_from_account_buffers(gti_bufs.iter().map(|b| b.as_slice())).unwrap();
        let atb = ActiveTraderBuffer::try_from_account_buffers(atb_bufs.iter().map(|b| b.as_slice())).unwrap();
        let id = gti.index(&trader);
        let hot = id.and_then(|i| atb.iter_positions(i).find(|(pid, _)| pid.asset_id() == sol).map(|(_, p)| (p.position.base_lot_position.as_inner(), p.position.position_sequence_number)));
        let view = h.position("taker0", "SOL").base_lots;
        println!("{label:7} hot={} cold={} | trader acct {cold:?} | gti idx {id:?} atb {hot:?} | hawkeye {view}", t.header.is_hot(), t.header.is_cold());
        let _ = TraderPositionId::new;
    }
}
