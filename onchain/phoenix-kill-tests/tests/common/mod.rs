//! Shared LiteSVM harness on the canonical Phoenix Rise fixture (BTC/ETH/SOL markets, funded takers).
#![allow(dead_code)]

use litesvm::types::{FailedTransactionMetadata, TransactionMetadata};
use phoenix_rise_accounts::orderbook::OrderbookHeader;
use phoenix_rise_ix::delegate_trader::{DelegateTraderParams, create_delegate_trader_ix};
use phoenix_rise_ix::hawkeye::{
    HAWKEYE_PROGRAM_ID, HawkeyeBboViewAccounts, HawkeyeTraderViewAccounts, ViewAssetReturn, ViewBboReturn,
    create_hawkeye_view_bbo_ix, create_hawkeye_view_margin_for_asset_ix, decode_hawkeye_return,
};
use phoenix_rise_ix::limit_order::{LimitOrderParams, create_place_limit_order_ix};
use phoenix_rise_ix::market_order::{MarketOrderParams, create_place_market_order_ix};
use phoenix_rise_ix::types::{OrderFlags, Side};
use phoenix_rise_ix::withdraw_funds::{WithdrawFundsParams, create_withdraw_funds_ix};
use phoenix_rise_ix::PHOENIX_PROGRAM_ID;
use phoenix_rise_litesvm_test::{
    SdkLocalnetContext, default_sdk_localnet_fixture, find_sdk_localnet_program_paths, parse_pubkey, parse_pubkeys,
};
use solana_instruction::Instruction;
use solana_pubkey::Pubkey;

pub struct Harness {
    pub vm: SdkLocalnetContext,
}

pub fn outcome(r: &Result<TransactionMetadata, FailedTransactionMetadata>) -> String {
    match r {
        Ok(m) => format!("ok ({} CU)", m.compute_units_consumed),
        Err(e) => format!("rejected: {:?}", e.err),
    }
}

pub fn logs(r: &Result<TransactionMetadata, FailedTransactionMetadata>) -> String {
    match r {
        Ok(m) => m.logs.join("\n"),
        Err(e) => e.meta.logs.join("\n"),
    }
}

impl Harness {
    pub fn new() -> Self {
        let fixture = default_sdk_localnet_fixture().unwrap();
        let paths = find_sdk_localnet_program_paths()
            .expect("set PHOENIX_MAINNET_BPF_PROGRAMS=1 to load the deployed Phoenix programs");
        let mut vm = SdkLocalnetContext::new(fixture, paths);
        vm.execute_setup();
        Self { vm }
    }

    pub fn with_programs(extra: Vec<phoenix_rise_litesvm_test::SdkLocalnetProgram>) -> Self {
        let fixture = default_sdk_localnet_fixture().unwrap();
        let paths = find_sdk_localnet_program_paths()
            .expect("set PHOENIX_MAINNET_BPF_PROGRAMS=1 to load the deployed Phoenix programs");
        let mut vm = SdkLocalnetContext::new_with_programs(fixture, paths, extra);
        vm.execute_setup();
        Self { vm }
    }

    pub fn global_config(&self) -> Pubkey { parse_pubkey(&self.vm.fixture.addresses.global_config).unwrap() }
    pub fn perp_asset_map(&self) -> Pubkey { parse_pubkey(&self.vm.fixture.addresses.perp_asset_map).unwrap() }
    pub fn gti(&self) -> Vec<Pubkey> { parse_pubkeys(&self.vm.fixture.addresses.global_trader_index) }
    pub fn atb(&self) -> Vec<Pubkey> { parse_pubkeys(&self.vm.fixture.addresses.active_trader_buffer) }
    pub fn orderbook(&self, symbol: &str) -> Pubkey { parse_pubkey(&self.vm.market(symbol).orderbook).unwrap() }
    pub fn spline(&self, symbol: &str) -> Pubkey { parse_pubkey(&self.vm.market(symbol).spline).unwrap() }

    pub fn price_ticks(&self, symbol: &str, usd: f64) -> u64 {
        let decimals = self.vm.fixture_mint("fakeUsdc").decimals;
        self.vm.market(symbol).price_usd_to_ticks(usd, decimals)
    }

    pub fn asset_id(&self, symbol: &str) -> u32 {
        let data = self.vm.account_data(&self.orderbook(symbol));
        let h: OrderbookHeader = bytemuck::pod_read_unaligned(&data[..core::mem::size_of::<OrderbookHeader>()]);
        h.asset_id
    }

    /// Re-post every market's current mark (the fixture oracle) so Phoenix sees a fresh price at this slot.
    pub fn refresh_oracles(&mut self) {
        use phoenix_rise_litesvm_test::FixtureOraclePriceUpdate;
        // Fixture defaults: BTC 100,000, ETH 3,500, SOL 150 (see FixtureMarket docs).
        let updates = vec![
            FixtureOraclePriceUpdate::mark_and_spot_usd("BTC", 100_000.0),
            FixtureOraclePriceUpdate::mark_and_spot_usd("ETH", 3_500.0),
            FixtureOraclePriceUpdate::mark_and_spot_usd("SOL", 150.0),
        ];
        self.vm.update_oracle_prices(&updates);
    }

    pub fn must(&mut self, ixs: Vec<Instruction>, payer_seed: &str, label: &str) -> TransactionMetadata {
        self.vm.send_instructions_with_metadata(ixs, payer_seed, label)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn market_order(
        &self, signer: Pubkey, trader_account: Pubkey, side: Side, lots: u64, limit_ticks: u64,
        flags: OrderFlags, min_fill: u64,
    ) -> Instruction {
        let p = MarketOrderParams::builder()
            .trader(signer)
            .trader_account(trader_account)
            .perp_asset_map(self.perp_asset_map())
            .orderbook(self.orderbook("SOL"))
            .spline_collection(self.spline("SOL"))
            .global_trader_index(self.gti())
            .active_trader_buffer(self.atb())
            .side(side)
            .price_in_ticks(limit_ticks)
            .num_base_lots(lots)
            .min_base_lots_to_fill(min_fill)
            .order_flags(flags)
            .symbol("SOL")
            .build()
            .unwrap();
        create_place_market_order_ix(p).unwrap().into()
    }

    /// A resting SOL limit order. Any resting order makes the trader "hot" in Phoenix.
    pub fn limit_order(&self, signer: Pubkey, trader_account: Pubkey, side: Side, lots: u64, price_ticks: u64) -> Instruction {
        let p = LimitOrderParams::builder()
            .trader(signer)
            .trader_account(trader_account)
            .perp_asset_map(self.perp_asset_map())
            .orderbook(self.orderbook("SOL"))
            .spline_collection(self.spline("SOL"))
            .global_trader_index(self.gti())
            .active_trader_buffer(self.atb())
            .side(side)
            .price_in_ticks(price_ticks)
            .num_base_lots(lots)
            .symbol("SOL")
            .build()
            .unwrap();
        create_place_limit_order_ix(p).unwrap().into()
    }

    pub fn delegate_ix(&self, wallet: Pubkey, trader_account: Pubkey, new_authority: Pubkey) -> Instruction {
        let p = DelegateTraderParams::builder()
            .trader_wallet(wallet)
            .trader_account(trader_account)
            .new_position_authority(new_authority)
            .build()
            .unwrap();
        create_delegate_trader_ix(p).unwrap().into()
    }

    pub fn withdraw_ix(&self, signer: Pubkey, actor: &str, amount: u64) -> Instruction {
        let a = self.vm.actor(actor);
        let p = WithdrawFundsParams::builder()
            .trader(signer)
            .trader_account(parse_pubkey(&a.trader_account).unwrap())
            .perp_asset_map(self.perp_asset_map())
            .global_vault(parse_pubkey(&self.vm.fixture.addresses.global_vault).unwrap())
            .trader_token_account(parse_pubkey(&a.phoenix_token_account).unwrap())
            .global_trader_index(self.gti())
            .active_trader_buffer(self.atb())
            .withdraw_queue(parse_pubkey(&self.vm.fixture.addresses.withdraw_queue).unwrap())
            .amount(amount)
            .build()
            .unwrap();
        create_withdraw_funds_ix(p).unwrap().into()
    }

    pub fn bbo_ix(&self, symbol: &str) -> Instruction {
        create_hawkeye_view_bbo_ix(HawkeyeBboViewAccounts {
            phoenix_program_id: PHOENIX_PROGRAM_ID.to_owned(),
            global_config: self.global_config(),
            global_trader_index: self.gti(),
            active_trader_buffer: self.atb(),
            perp_asset_map: self.perp_asset_map(),
            orderbook: self.orderbook(symbol),
            spline_collection: self.spline(symbol),
        })
        .into()
    }

    pub fn bbo(&mut self, symbol: &str) -> ViewBboReturn {
        let ix = self.bbo_ix(symbol);
        let m = self.must(vec![ix], "payer", "hawkeye view bbo");
        assert_eq!(m.return_data.program_id, HAWKEYE_PROGRAM_ID);
        decode_hawkeye_return(&m.return_data.data, "bbo").unwrap()
    }

    pub fn position_ix(&self, actor: &str, symbol: &str) -> Instruction {
        create_hawkeye_view_margin_for_asset_ix(
            HawkeyeTraderViewAccounts {
                phoenix_program_id: PHOENIX_PROGRAM_ID.to_owned(),
                global_config: self.global_config(),
                global_trader_index: self.gti(),
                active_trader_buffer: self.atb(),
                perp_asset_map: self.perp_asset_map(),
                trader: self.vm.actor_trader(actor),
            },
            self.asset_id(symbol),
        )
        .into()
    }

    pub fn position(&mut self, actor: &str, symbol: &str) -> ViewAssetReturn {
        let ix = self.position_ix(actor, symbol);
        let m = self.must(vec![ix], "payer", "hawkeye view position");
        decode_hawkeye_return(&m.return_data.data, "asset").unwrap()
    }
}
