//! Phoenix and Hawkeye interface: the three calls Shroud makes and the account data it reads.
//!
//! Encodings mirror `phoenix-rise-ix` 0.15.0 byte for byte; `tests/` asserts parity with the SDK
//! builders. Hand encoding avoids pulling the SDK's `solana-pubkey` v4 types into an Anchor 1.0
//! (v3) program.

use anchor_lang::prelude::*;
use anchor_lang::solana_program::instruction::{AccountMeta, Instruction};
use anchor_lang::solana_program::program::{get_return_data, invoke, invoke_signed};
use phoenix_rise_accounts::orderbook::OrderbookHeader;
use phoenix_rise_accounts::trader::Trader;
use phoenix_rise_accounts::PhoenixAccount;

use crate::ErrorCode;

/// sha256("global:place_market_order")[..8]
pub const PLACE_MARKET_ORDER: [u8; 8] = [90, 118, 192, 252, 192, 99, 39, 145];
/// sha256("global:view_bbo")[..8]
pub const VIEW_BBO: [u8; 8] = [55, 95, 35, 45, 83, 175, 18, 82];
/// sha256("global:view_margin_for_asset")[..8]
pub const VIEW_MARGIN_FOR_ASSET: [u8; 8] = [32, 18, 175, 254, 161, 237, 77, 155];
/// sha256("return:phoenix_hawkeye_bbo")[..8] as a little-endian u64.
const BBO_RETURN_MAGIC: [u8; 8] = [113, 65, 167, 31, 163, 31, 202, 239];
/// sha256("return:phoenix_hawkeye_asset")[..8] as a little-endian u64.
const ASSET_RETURN_MAGIC: [u8; 8] = [185, 29, 94, 40, 248, 255, 88, 219];
const HAWKEYE_RETURN_VERSION: u16 = 1;

const SIDE_BID: u8 = 0;
const SIDE_ASK: u8 = 1;
const ORDER_PACKET_IMMEDIATE_OR_CANCEL: u8 = 2;
const SELF_TRADE_ABORT: u8 = 0;
const ORDER_FLAGS_REDUCE_ONLY: u8 = 128;

/// Accounts every Phoenix/Hawkeye call shares. Validated by the caller against `Config`/`GhostMarket`.
pub struct PhoenixAccounts<'a, 'info> {
    pub phoenix_program: &'a AccountInfo<'info>,
    pub log_authority: &'a AccountInfo<'info>,
    pub global_config: &'a AccountInfo<'info>,
    pub perp_asset_map: &'a AccountInfo<'info>,
    pub orderbook: &'a AccountInfo<'info>,
    pub spline_collection: &'a AccountInfo<'info>,
    pub hawkeye_program: &'a AccountInfo<'info>,
    /// Global trader index accounts, then active trader buffer accounts (remaining accounts).
    pub trader_index: &'a [AccountInfo<'info>],
    pub n_global_trader_index: usize,
}

impl<'a, 'info> PhoenixAccounts<'a, 'info> {
    /// Both trader-index groups must be non-empty and exactly Phoenix's canonical PDAs, in index order:
    /// `["global_trader_index", u16 LE]` then `["active_trader_buffer", u16 LE]`.
    pub fn validate(&self) -> Result<()> {
        let n = self.n_global_trader_index;
        require!(n > 0 && n < self.trader_index.len() && self.trader_index.len() <= 32, ErrorCode::BadTraderIndex);
        let program = self.phoenix_program.key();
        for account in self.trader_index {
            require_keys_eq!(*account.owner, program, ErrorCode::BadTraderIndex);
        }
        for (i, account) in self.gti().iter().enumerate() {
            let expected = Pubkey::find_program_address(&[b"global_trader_index", &(i as u16).to_le_bytes()], &program).0;
            require_keys_eq!(account.key(), expected, ErrorCode::BadTraderIndex);
        }
        for (i, account) in self.atb().iter().enumerate() {
            let expected = Pubkey::find_program_address(&[b"active_trader_buffer", &(i as u16).to_le_bytes()], &program).0;
            require_keys_eq!(account.key(), expected, ErrorCode::BadTraderIndex);
        }
        Ok(())
    }

    fn gti(&self) -> &'a [AccountInfo<'info>] {
        &self.trader_index[..self.n_global_trader_index]
    }

    fn atb(&self) -> &'a [AccountInfo<'info>] {
        &self.trader_index[self.n_global_trader_index..]
    }

    fn hawkeye_base(&self, metas: &mut Vec<AccountMeta>, infos: &mut Vec<AccountInfo<'info>>) {
        let mut ro = |a: &AccountInfo<'info>| {
            metas.push(AccountMeta::new_readonly(a.key(), false));
            infos.push(a.clone());
        };
        ro(self.phoenix_program);
        ro(self.global_config);
        self.gti().iter().for_each(&mut ro);
        self.atb().iter().for_each(&mut ro);
        ro(self.perp_asset_map);
    }

    fn view(&self, data: Vec<u8>, metas: Vec<AccountMeta>, infos: Vec<AccountInfo<'info>>) -> Result<Vec<u8>> {
        let ix = Instruction { program_id: self.hawkeye_program.key(), accounts: metas, data };
        invoke(&ix, &infos)?;
        let (program, data) = get_return_data().ok_or(ErrorCode::BadVenueView)?;
        require_keys_eq!(program, self.hawkeye_program.key(), ErrorCode::BadVenueView);
        Ok(data)
    }

    /// Hawkeye `ViewBbo`: the market's mark price (ticks) and the slot it was last updated.
    pub fn mark(&self) -> Result<Mark> {
        let mut metas = Vec::with_capacity(16);
        let mut infos = Vec::with_capacity(16);
        self.hawkeye_base(&mut metas, &mut infos);
        for a in [self.orderbook, self.spline_collection] {
            metas.push(AccountMeta::new_readonly(a.key(), false));
            infos.push(a.clone());
        }
        let data = self.view(VIEW_BBO.to_vec(), metas, infos)?;
        decode_bbo(&data)
    }

    /// Hawkeye `ViewMarginForAsset`: the trader's signed position in base lots for `asset_id`.
    pub fn position_lots(&self, trader: &AccountInfo<'info>, asset_id: u32) -> Result<i64> {
        let mut metas = Vec::with_capacity(16);
        let mut infos = Vec::with_capacity(16);
        self.hawkeye_base(&mut metas, &mut infos);
        metas.push(AccountMeta::new_readonly(trader.key(), false));
        infos.push(trader.clone());
        let mut data = VIEW_MARGIN_FOR_ASSET.to_vec();
        data.extend_from_slice(&asset_id.to_le_bytes());
        data.extend_from_slice(&[0; 4]);
        let ret = self.view(data, metas, infos)?;
        decode_asset_lots(&ret, asset_id)
    }

    /// Reduce-only, immediate-or-cancel, all-or-none market order for `lots`, signed by the delegate PDA.
    pub fn close_position(
        &self,
        delegate: &AccountInfo<'info>,
        trader: &AccountInfo<'info>,
        sell: bool,
        lots: u64,
        limit_ticks: u64,
        client_order_id: u128,
        last_valid_slot: u64,
        signer_seeds: &[&[&[u8]]],
    ) -> Result<Fill> {
        let mut metas = Vec::with_capacity(16);
        let mut infos = Vec::with_capacity(16);
        let mut push = |a: &AccountInfo<'info>, writable: bool, signer: bool| {
            metas.push(if writable { AccountMeta::new(a.key(), signer) } else { AccountMeta::new_readonly(a.key(), signer) });
            infos.push(a.clone());
        };
        push(self.phoenix_program, false, false);
        push(self.log_authority, false, false);
        push(self.global_config, true, false);
        push(delegate, false, true);
        push(trader, true, false);
        push(self.perp_asset_map, true, false);
        for a in self.gti() { push(a, true, false); }
        for a in self.atb() { push(a, true, false); }
        push(self.orderbook, true, false);
        push(self.spline_collection, true, false);
        let data = encode_close_order(sell, lots, limit_ticks, client_order_id, last_valid_slot);
        let ix = Instruction { program_id: self.phoenix_program.key(), accounts: metas, data };
        invoke_signed(&ix, &infos, signer_seeds)?;
        let (program, ret) = get_return_data().ok_or(ErrorCode::BadVenueView)?;
        require_keys_eq!(program, self.phoenix_program.key(), ErrorCode::BadVenueView);
        decode_fill(&ret, sell)
    }
}

/// `PlaceMarketOrder` data: discriminant + borsh `OrderPacketKind::ImmediateOrCancel`.
pub fn encode_close_order(sell: bool, lots: u64, limit_ticks: u64, client_order_id: u128, last_valid_slot: u64) -> Vec<u8> {
    let mut d = Vec::with_capacity(96);
    d.extend_from_slice(&PLACE_MARKET_ORDER);
    d.push(ORDER_PACKET_IMMEDIATE_OR_CANCEL);
    d.push(if sell { SIDE_ASK } else { SIDE_BID });
    d.push(1); // price_in_ticks: Some
    d.extend_from_slice(&limit_ticks.to_le_bytes());
    d.extend_from_slice(&lots.to_le_bytes()); // num_base_lots
    d.push(0); // num_quote_lots: None
    d.extend_from_slice(&lots.to_le_bytes()); // min_base_lots_to_fill: all or none
    d.extend_from_slice(&0u64.to_le_bytes()); // min_quote_lots_to_fill
    d.push(SELF_TRADE_ABORT);
    d.push(0); // match_limit: None
    d.extend_from_slice(&client_order_id.to_le_bytes());
    d.push(1); // last_valid_slot: Some
    d.extend_from_slice(&last_valid_slot.to_le_bytes());
    d.push(ORDER_FLAGS_REDUCE_ONLY);
    d.push(0); // cancel_existing: false
    d
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Mark {
    pub ticks: u64,
    pub slot: u64,
}

fn u64_at(d: &[u8], at: usize) -> u64 {
    u64::from_le_bytes(d[at..at + 8].try_into().unwrap())
}

/// `ViewBboReturn` (64 bytes): magic, version, flags, pad, bid, ask, mark, index, mark_slot, index_slot.
pub fn decode_bbo(d: &[u8]) -> Result<Mark> {
    require!(d.len() == 64 && d[..8] == BBO_RETURN_MAGIC, ErrorCode::BadVenueView);
    require!(u16::from_le_bytes([d[8], d[9]]) == HAWKEYE_RETURN_VERSION, ErrorCode::BadVenueView);
    Ok(Mark { ticks: u64_at(d, 32), slot: u64_at(d, 48) })
}

/// `ViewAssetReturn` (128 bytes): base_lots is the signed i64 at offset 24.
pub fn decode_asset_lots(d: &[u8], asset_id: u32) -> Result<i64> {
    require!(d.len() == 128 && d[..8] == ASSET_RETURN_MAGIC, ErrorCode::BadVenueView);
    require!(u32::from_le_bytes(d[8..12].try_into().unwrap()) == asset_id, ErrorCode::BadVenueView);
    require!(u16::from_le_bytes([d[12], d[13]]) == HAWKEYE_RETURN_VERSION, ErrorCode::BadVenueView);
    Ok(u64_at(d, 24) as i64)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Fill {
    pub base_lots: u64,
    pub quote_lots: u64,
}

/// `MatchingEngineCPIResponse` (64 bytes): order id (16), then quote_in, base_in, quote_out, base_out, posted.
/// "In" and "out" are from the order book's side (measured on mainnet Phoenix in LiteSVM): a sell puts
/// base lots in and takes quote lots out; a buy puts quote lots in and takes base lots out.
pub fn decode_fill(d: &[u8], sell: bool) -> Result<Fill> {
    require!(d.len() == 64, ErrorCode::BadVenueView);
    let (quote_in, base_in, quote_out, base_out) = (u64_at(d, 16), u64_at(d, 24), u64_at(d, 32), u64_at(d, 40));
    require!(u64_at(d, 48) == 0 && u64_at(d, 56) == 0, ErrorCode::CloseIncomplete); // nothing posted
    Ok(if sell { Fill { base_lots: base_in, quote_lots: quote_out } } else { Fill { base_lots: base_out, quote_lots: quote_in } })
}

/// What Shroud needs from a Phoenix trader account.
pub struct TraderView {
    pub authority: Pubkey,
    pub position_authority: Pubkey,
    /// Signed base lots and Phoenix's per-position sequence for the asset, if a position is open.
    pub position: Option<(i64, u8)>,
}

pub fn read_trader(trader: &AccountInfo, phoenix_program: &Pubkey, asset_id: u32) -> Result<TraderView> {
    require_keys_eq!(*trader.owner, *phoenix_program, ErrorCode::WrongTrader);
    let data = trader.try_borrow_data()?;
    let t = Trader::try_from_account_bytes(&data).map_err(|_| ErrorCode::WrongTrader)?;
    // Phoenix keeps this account in step with the active trader buffer for hot traders too (measured in
    // phoenix-kill-tests/tests/hotcold.rs); a flat hot trader keeps a zero-lot entry, which counts as no position.
    let position = t
        .positions()
        .find(|(asset, _)| *asset == u64::from(asset_id))
        .map(|(_, p)| (p.base_lot_position().as_inner(), p.position_sequence_number()))
        .filter(|(lots, _)| *lots != 0);
    Ok(TraderView {
        authority: Pubkey::new_from_array(*t.header.authority()),
        position_authority: Pubkey::new_from_array(*t.header.position_authority()),
        position,
    })
}

/// Phoenix's canonical spline collection for an orderbook: `["spline", orderbook]`.
pub fn spline_address(orderbook: &Pubkey, phoenix_program: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[b"spline", orderbook.as_ref()], phoenix_program).0
}

/// Asset id and tick size (quote lots per base lot per tick) from a Phoenix orderbook.
pub fn read_orderbook(orderbook: &AccountInfo, phoenix_program: &Pubkey) -> Result<(u32, u64)> {
    require_keys_eq!(*orderbook.owner, *phoenix_program, ErrorCode::WrongMarket);
    let data = orderbook.try_borrow_data()?;
    let size = core::mem::size_of::<OrderbookHeader>();
    require!(data.len() >= size, ErrorCode::WrongMarket);
    let h: OrderbookHeader = bytemuck::pod_read_unaligned(&data[..size]);
    require!(h.discriminant.to_le_bytes() == PhoenixAccount::OrderbookHeader.discriminant(), ErrorCode::WrongMarket);
    Ok((h.asset_id, h.tick_size_in_quote_lots_per_base_lot().as_inner()))
}

#[cfg(test)]
mod parity {
    //! The hand encodings above must equal the official phoenix-rise-ix 0.15.0 builders.
    use super::*;
    use phoenix_rise_ix::hawkeye::{
        create_hawkeye_view_bbo_ix, create_hawkeye_view_margin_for_asset_ix, HawkeyeBboViewAccounts,
        HawkeyeTraderViewAccounts,
    };
    use phoenix_rise_ix::market_order::{create_place_market_order_ix, MarketOrderParams};
    use phoenix_rise_ix::types::{OrderFlags, SelfTradeBehavior, Side};

    #[test]
    fn close_order_matches_sdk() {
        for (sell, side) in [(true, Side::Ask), (false, Side::Bid)] {
            let p = MarketOrderParams::builder()
                .trader(Default::default())
                .trader_account(Default::default())
                .perp_asset_map(Default::default())
                .orderbook(Default::default())
                .spline_collection(Default::default())
                .global_trader_index(vec![Default::default()])
                .active_trader_buffer(vec![Default::default()])
                .side(side)
                .price_in_ticks(149_250)
                .num_base_lots(12_345)
                .min_base_lots_to_fill(12_345)
                .self_trade_behavior(SelfTradeBehavior::Abort)
                .client_order_id(0x0102_0304_0506_0708_090a_0b0c_0d0e_0f10)
                .last_valid_slot(987_654_321)
                .order_flags(OrderFlags::ReduceOnly)
                .symbol("SOL")
                .build()
                .unwrap();
            let sdk = create_place_market_order_ix(p).unwrap().data;
            let ours = encode_close_order(sell, 12_345, 149_250, 0x0102_0304_0506_0708_090a_0b0c_0d0e_0f10, 987_654_321);
            assert_eq!(ours, sdk, "sell={sell}");
        }
    }

    #[test]
    fn hawkeye_views_match_sdk() {
        let bbo = create_hawkeye_view_bbo_ix(HawkeyeBboViewAccounts {
            phoenix_program_id: Default::default(),
            global_config: Default::default(),
            global_trader_index: vec![Default::default()],
            active_trader_buffer: vec![Default::default()],
            perp_asset_map: Default::default(),
            orderbook: Default::default(),
            spline_collection: Default::default(),
        });
        assert_eq!(bbo.data, VIEW_BBO.to_vec());
        assert_eq!(bbo.accounts.len(), 7);
        assert!(bbo.accounts.iter().all(|a| !a.is_writable && !a.is_signer));

        let asset = create_hawkeye_view_margin_for_asset_ix(
            HawkeyeTraderViewAccounts {
                phoenix_program_id: Default::default(),
                global_config: Default::default(),
                global_trader_index: vec![Default::default()],
                active_trader_buffer: vec![Default::default()],
                perp_asset_map: Default::default(),
                trader: Default::default(),
            },
            2,
        );
        let mut ours = VIEW_MARGIN_FOR_ASSET.to_vec();
        ours.extend_from_slice(&2u32.to_le_bytes());
        ours.extend_from_slice(&[0; 4]);
        assert_eq!(asset.data, ours);
        assert_eq!(asset.accounts.len(), 6);
    }

    #[test]
    fn return_layouts_match_sdk() {
        use phoenix_rise_ix::hawkeye::{ViewAssetReturn, ViewBboReturn};
        use phoenix_rise_ix::return_data::MatchingEngineCPIResponse;
        assert_eq!(core::mem::size_of::<ViewBboReturn>(), 64);
        assert_eq!(core::mem::size_of::<ViewAssetReturn>(), 128);
        assert_eq!(core::mem::size_of::<MatchingEngineCPIResponse>(), 64);
        let mut r = ViewAssetReturn::default();
        r.magic = u64::from_le_bytes(ASSET_RETURN_MAGIC);
        r.asset_id = 2;
        r.version = 1;
        r.base_lots = -4_200;
        assert_eq!(decode_asset_lots(bytemuck::bytes_of(&r), 2).unwrap(), -4_200);
        assert!(decode_asset_lots(bytemuck::bytes_of(&r), 3).is_err(), "asset id must match");

        let mut b = ViewBboReturn::default();
        b.magic = u64::from_le_bytes(BBO_RETURN_MAGIC);
        b.version = 1;
        b.mark_price_ticks = 150_000;
        b.mark_price_last_updated_slot = 1_234;
        assert_eq!(decode_bbo(bytemuck::bytes_of(&b)).unwrap(), Mark { ticks: 150_000, slot: 1_234 });
        b.version = 2;
        assert!(decode_bbo(bytemuck::bytes_of(&b)).is_err(), "unknown return version is rejected");
    }
}
