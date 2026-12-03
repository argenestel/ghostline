use anchor_lang::{
    prelude::Pubkey, solana_program::instruction::Instruction, system_program, AccountDeserialize,
    InstructionData, ToAccountMetas,
};
use litesvm::{types::TransactionResult, LiteSVM};
use paper_perps::{accounts, instruction, Market, NativeStop, Trader, ID};
use solana_keypair::Keypair;
use solana_message::{Message, VersionedMessage};
use solana_signer::Signer;
use solana_transaction::versioned::VersionedTransaction;

const SYMBOL: [u8; 8] = *b"SOL-USD\0";
const INITIAL_MARK: u64 = 100_000_000;
const DEPOSIT: u64 = 1_000_000_000;
const BUY: u8 = 0;
const SELL: u8 = 1;

struct Venue {
    svm: LiteSVM,
    owner: Keypair,
    outsider: Keypair,
    market: Pubkey,
    trader: Pubkey,
    stop: Pubkey,
}

impl Venue {
    fn new(collateral: u64) -> Self {
        let mut svm = LiteSVM::new();
        svm.add_program(ID, include_bytes!("../../../target/deploy/paper_perps.so"))
            .unwrap();
        let owner = Keypair::new();
        let outsider = Keypair::new();
        for signer in [&owner, &outsider] {
            svm.airdrop(&signer.pubkey(), 1_000_000_000).unwrap();
        }

        let authority = owner.pubkey();
        let index = 0;
        let (market, _) = Pubkey::find_program_address(&[b"market", &SYMBOL], &ID);
        let (trader, _) =
            Pubkey::find_program_address(&[b"trader", authority.as_ref(), &[index]], &ID);
        let (stop, _) = Pubkey::find_program_address(&[b"stop", trader.as_ref()], &ID);
        let mut venue = Self {
            svm,
            owner,
            outsider,
            market,
            trader,
            stop,
        };
        venue
            .send_owner(ix(
                accounts::InitMarket {
                    market,
                    admin: authority,
                    system_program: system_program::ID,
                },
                instruction::InitMarket {
                    symbol: SYMBOL,
                    initial_mark: INITIAL_MARK,
                    half_spread_bps: 100,
                    max_mark_move_bps: 500,
                    maintenance_margin_bps: 500,
                },
            ))
            .unwrap();
        venue
            .send_owner(ix(
                accounts::RegisterTrader {
                    market,
                    trader,
                    authority,
                    system_program: system_program::ID,
                },
                instruction::RegisterTrader { index },
            ))
            .unwrap();
        assert_eq!(venue.read::<Trader>(trader).position_authority, authority);
        if collateral > 0 {
            venue
                .send_owner(ix(
                    accounts::DemoDeposit { trader, authority },
                    instruction::DemoDeposit { amount: collateral },
                ))
                .unwrap();
        }
        venue
    }

    fn read<T: AccountDeserialize>(&self, address: Pubkey) -> T {
        let account = self.svm.get_account(&address).unwrap();
        T::try_deserialize(&mut account.data.as_slice()).unwrap()
    }

    fn send_owner(&mut self, instruction: Instruction) -> TransactionResult {
        send(&mut self.svm, &self.owner, instruction)
    }

    fn send_outsider(&mut self, instruction: Instruction) -> TransactionResult {
        send(&mut self.svm, &self.outsider, instruction)
    }

    fn delegation(&self, authority: Pubkey, new_position_authority: Pubkey) -> Instruction {
        ix(
            accounts::DelegateTrader {
                trader: self.trader,
                authority,
            },
            instruction::DelegateTrader {
                new_position_authority,
            },
        )
    }

    fn withdrawal(&self, authority: Pubkey, amount: u64) -> Instruction {
        ix(
            accounts::Withdraw {
                market: self.market,
                trader: self.trader,
                authority,
            },
            instruction::Withdraw { amount },
        )
    }

    fn order(
        &self,
        signer: Pubkey,
        side: u8,
        base_lots: u64,
        limit_price: u64,
        reduce_only: bool,
    ) -> Instruction {
        ix(
            accounts::PlaceMarketOrder {
                market: self.market,
                trader: self.trader,
                signer,
            },
            instruction::PlaceMarketOrder {
                side,
                base_lots,
                limit_price,
                reduce_only,
            },
        )
    }

    fn trade(&mut self, side: u8, lots: u64, reduce_only: bool) {
        let limit = if side == BUY { u64::MAX } else { 1 };
        self.send_owner(self.order(self.owner.pubkey(), side, lots, limit, reduce_only))
            .unwrap();
    }

    fn demo_mark(&self, new_mark: u64) -> Instruction {
        ix(
            accounts::DemoMoveMark {
                market: self.market,
            },
            instruction::DemoMoveMark { new_mark },
        )
    }

    fn admin_mark(&self, admin: Pubkey, new_mark: u64) -> Instruction {
        ix(
            accounts::AdminSetMark {
                market: self.market,
                admin,
            },
            instruction::AdminSetMark { new_mark },
        )
    }

    fn set_mark(&mut self, new_mark: u64) {
        self.send_owner(self.admin_mark(self.owner.pubkey(), new_mark))
            .unwrap();
    }

    fn place_stop(&self, signer: Pubkey, trigger_price: u64, kind: u8) -> Instruction {
        ix(
            accounts::PlaceNativeStop {
                trader: self.trader,
                native_stop: self.stop,
                signer,
                system_program: system_program::ID,
            },
            instruction::PlaceNativeStop {
                trigger_price,
                kind,
                slippage_bps: 100,
            },
        )
    }

    fn cancel_stop(&self, signer: Pubkey) -> Instruction {
        ix(
            accounts::CancelNativeStop {
                trader: self.trader,
                native_stop: self.stop,
                signer,
            },
            instruction::CancelNativeStop {},
        )
    }

    fn crank_stop(&self) -> Instruction {
        ix(
            accounts::CrankNativeStop {
                market: self.market,
                trader: self.trader,
                native_stop: self.stop,
            },
            instruction::CrankNativeStop {},
        )
    }

    fn assert_position(&self, base_lots: i64, entry_price: u64, realized_pnl: i64, sequence: u64) {
        let trader = self.read::<Trader>(self.trader);
        assert_eq!(trader.base_lots, base_lots);
        assert_eq!(trader.entry_price, entry_price);
        assert_eq!(trader.realized_pnl, realized_pnl);
        assert_eq!(trader.sequence, sequence);
        assert_eq!(
            trader.collateral,
            u64::try_from(i128::from(DEPOSIT) + i128::from(realized_pnl)).unwrap()
        );
    }
}

fn ix(accounts: impl ToAccountMetas, data: impl InstructionData) -> Instruction {
    Instruction::new_with_bytes(ID, &data.data(), accounts.to_account_metas(None))
}

fn send(svm: &mut LiteSVM, signer: &Keypair, instruction: Instruction) -> TransactionResult {
    svm.expire_blockhash();
    let message = Message::new_with_blockhash(
        &[instruction],
        Some(&signer.pubkey()),
        &svm.latest_blockhash(),
    );
    let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(message), &[signer]).unwrap();
    svm.send_transaction(tx)
}

fn assert_error(result: TransactionResult, code: &str) {
    let failure = result.unwrap_err();
    let expected = format!("Error Code: {code}.");
    assert!(
        failure
            .meta
            .logs
            .iter()
            .any(|line| line.contains(&expected)),
        "expected {code}, got {failure:?}"
    );
}

#[test]
fn delegate_can_trade_but_collateral_and_delegation_remain_owner_only() {
    let mut venue = Venue::new(DEPOSIT);
    let owner = venue.owner.pubkey();
    let delegate = venue.outsider.pubkey();
    let order = venue.order(delegate, BUY, 1_000, u64::MAX, false);
    assert_error(venue.send_outsider(order.clone()), "Unauthorized");

    venue.send_owner(venue.delegation(owner, delegate)).unwrap();
    venue.send_outsider(order.clone()).unwrap();
    assert_error(
        venue.send_outsider(venue.withdrawal(delegate, 1)),
        "Unauthorized",
    );
    assert_error(
        venue.send_outsider(ix(
            accounts::DemoDeposit {
                trader: venue.trader,
                authority: delegate,
            },
            instruction::DemoDeposit { amount: 1 },
        )),
        "Unauthorized",
    );
    assert_error(
        venue.send_outsider(venue.delegation(delegate, delegate)),
        "Unauthorized",
    );
    venue.assert_position(1_000, 101_000_000, 0, 1);

    venue.send_owner(venue.delegation(owner, owner)).unwrap();
    let trader = venue.read::<Trader>(venue.trader);
    assert_eq!(trader.position_authority, owner);
    assert_error(venue.send_outsider(order), "Unauthorized");
}

#[test]
fn reduce_only_requires_an_opposing_position_and_cannot_flip_it() {
    let mut venue = Venue::new(DEPOSIT);
    let owner = venue.owner.pubkey();
    assert_error(
        venue.send_owner(venue.order(owner, SELL, 1, 1, true)),
        "InvalidReduceOnly",
    );
    venue.trade(BUY, 2_000, false);
    assert_error(
        venue.send_owner(venue.order(owner, BUY, 1, u64::MAX, true)),
        "InvalidReduceOnly",
    );
    assert_error(
        venue.send_owner(venue.order(owner, SELL, 2_001, 1, true)),
        "InvalidReduceOnly",
    );
    venue.assert_position(2_000, 101_000_000, 0, 1);
    venue.trade(SELL, 1_000, true);
    venue.assert_position(1_000, 101_000_000, -2_000_000, 2);
}

#[test]
fn price_limits_bound_buys_and_sells() {
    let mut venue = Venue::new(DEPOSIT);
    let owner = venue.owner.pubkey();
    assert_error(
        venue.send_owner(venue.order(owner, BUY, 1_000, 100_999_999, false)),
        "LimitPriceExceeded",
    );
    venue.assert_position(0, 0, 0, 0);
    venue
        .send_owner(venue.order(owner, BUY, 1_000, 101_000_000, false))
        .unwrap();
    assert_error(
        venue.send_owner(venue.order(owner, SELL, 1_000, 99_000_001, true)),
        "LimitPriceExceeded",
    );
    venue.assert_position(1_000, 101_000_000, 0, 1);
    venue
        .send_owner(venue.order(owner, SELL, 1_000, 99_000_000, true))
        .unwrap();
    venue.assert_position(0, 0, -2_000_000, 2);
}

#[test]
fn permissionless_mark_moves_are_bounded_from_the_live_mark() {
    let mut venue = Venue::new(DEPOSIT);
    venue.svm.warp_to_slot(10);
    venue.send_outsider(venue.demo_mark(105_000_000)).unwrap();
    let market = venue.read::<Market>(venue.market);
    assert_eq!(market.mark_price, 105_000_000);
    assert_eq!(market.mark_updated_slot, 10);

    venue.svm.warp_to_slot(11);
    for mark in [110_250_001, 99_749_999] {
        assert_error(
            venue.send_outsider(venue.demo_mark(mark)),
            "MarkMoveTooLarge",
        );
    }
    let market = venue.read::<Market>(venue.market);
    assert_eq!(market.mark_price, 105_000_000);
    assert_eq!(market.mark_updated_slot, 10);
    venue.send_outsider(venue.demo_mark(99_750_000)).unwrap();
    assert_eq!(venue.read::<Market>(venue.market).mark_price, 99_750_000);

    assert_error(
        venue.send_outsider(venue.admin_mark(venue.outsider.pubkey(), 200_000_000)),
        "Unauthorized",
    );
    venue.svm.warp_to_slot(12);
    venue.set_mark(200_000_000);
    let market = venue.read::<Market>(venue.market);
    assert_eq!(market.mark_price, 200_000_000);
    assert_eq!(market.mark_updated_slot, 12);
}

#[test]
fn trader_positions_are_bound_to_their_registered_market() {
    let mut venue = Venue::new(DEPOSIT);
    let authority = venue.owner.pubkey();
    let symbol = *b"SOL-ALT\0";
    let (market, _) = Pubkey::find_program_address(&[b"market", &symbol], &ID);
    venue
        .send_owner(ix(
            accounts::InitMarket {
                market,
                admin: authority,
                system_program: system_program::ID,
            },
            instruction::InitMarket {
                symbol,
                initial_mark: 200_000_000,
                half_spread_bps: 100,
                max_mark_move_bps: 500,
                maintenance_margin_bps: 500,
            },
        ))
        .unwrap();

    let order = ix(
        accounts::PlaceMarketOrder {
            market,
            trader: venue.trader,
            signer: authority,
        },
        instruction::PlaceMarketOrder {
            side: BUY,
            base_lots: 1_000,
            limit_price: u64::MAX,
            reduce_only: false,
        },
    );
    assert_error(venue.send_owner(order), "WrongMarket");
    venue.assert_position(0, 0, 0, 0);
    assert_eq!(venue.read::<Market>(venue.market).mark_price, INITIAL_MARK);
    assert_eq!(venue.read::<Market>(market).mark_price, 200_000_000);
}

#[test]
fn native_stop_crossing_uses_live_position_side_and_kind() {
    for (side, kind, untriggered_mark) in [
        (BUY, 1, 101_000_000),
        (BUY, 2, 99_000_000),
        (SELL, 1, 99_000_000),
        (SELL, 2, 101_000_000),
    ] {
        let mut venue = Venue::new(DEPOSIT);
        venue.trade(side, 2_500, false);
        venue.set_mark(untriggered_mark);
        venue
            .send_owner(venue.place_stop(venue.owner.pubkey(), INITIAL_MARK, kind))
            .unwrap();
        let stop = venue.read::<NativeStop>(venue.stop);
        assert_eq!(stop.trader, venue.trader);
        assert_eq!(stop.trigger_price, INITIAL_MARK);
        assert_eq!(stop.kind, kind);
        assert!(stop.active);
        assert_error(venue.send_outsider(venue.crank_stop()), "NotTriggered");

        venue.set_mark(INITIAL_MARK);
        venue.send_outsider(venue.crank_stop()).unwrap();
        venue.assert_position(0, 0, -5_000_000, 2);
        assert!(!venue.read::<NativeStop>(venue.stop).active);
        assert_error(venue.send_outsider(venue.crank_stop()), "NotTriggered");
    }
}

#[test]
fn native_stop_enforces_slippage_and_can_be_rearmed_after_cancel() {
    let mut venue = Venue::new(DEPOSIT);
    let owner = venue.owner.pubkey();
    let delegate = venue.outsider.pubkey();
    venue.trade(BUY, 2_500, false);
    assert_error(
        venue.send_outsider(venue.place_stop(delegate, 95_000_000, 1)),
        "Unauthorized",
    );
    venue
        .send_owner(venue.place_stop(owner, 95_000_000, 1))
        .unwrap();
    assert_error(
        venue.send_outsider(venue.cancel_stop(delegate)),
        "Unauthorized",
    );
    venue.send_owner(venue.delegation(owner, delegate)).unwrap();
    venue.send_outsider(venue.cancel_stop(delegate)).unwrap();
    assert!(!venue.read::<NativeStop>(venue.stop).active);
    venue
        .send_outsider(venue.place_stop(delegate, 95_000_000, 1))
        .unwrap();

    venue.set_mark(94_000_000);
    assert_error(
        venue.send_outsider(venue.crank_stop()),
        "LimitPriceExceeded",
    );
    venue.assert_position(2_500, 101_000_000, 0, 1);
    assert!(venue.read::<NativeStop>(venue.stop).active);

    venue.set_mark(95_000_000);
    venue.send_outsider(venue.crank_stop()).unwrap();
    venue.assert_position(0, 0, -17_375_000, 2);
    assert!(!venue.read::<NativeStop>(venue.stop).active);
}

#[test]
fn long_round_trip_updates_vwap_and_realizes_pnl_as_lots_close() {
    let mut venue = Venue::new(DEPOSIT);
    venue.trade(BUY, 1_000, false);
    venue.set_mark(120_000_000);
    venue.trade(BUY, 3_000, false);
    venue.assert_position(4_000, 116_150_000, 0, 2);

    venue.set_mark(130_000_000);
    venue.trade(SELL, 1_000, true);
    venue.assert_position(3_000, 116_150_000, 12_550_000, 3);
    venue.trade(SELL, 3_000, true);
    venue.assert_position(0, 0, 50_200_000, 4);
}

#[test]
fn short_round_trip_updates_vwap_and_realizes_pnl_as_lots_close() {
    let mut venue = Venue::new(DEPOSIT);
    venue.trade(SELL, 1_000, false);
    venue.set_mark(80_000_000);
    venue.trade(SELL, 3_000, false);
    venue.assert_position(-4_000, 84_150_000, 0, 2);

    venue.set_mark(70_000_000);
    venue.trade(BUY, 1_000, true);
    venue.assert_position(-3_000, 84_150_000, 13_450_000, 3);
    venue.trade(BUY, 3_000, true);
    venue.assert_position(0, 0, 53_800_000, 4);
}

#[test]
fn opening_and_withdrawal_enforce_initial_margin_at_mark() {
    let mut venue = Venue::new(12_000_000);
    let owner = venue.owner.pubkey();
    assert_error(
        venue.send_owner(venue.order(owner, BUY, 2_000, u64::MAX, false)),
        "InsufficientMargin",
    );
    assert_eq!(venue.read::<Trader>(venue.trader).base_lots, 0);
    venue.trade(BUY, 1_000, false);
    assert_error(
        venue.send_owner(venue.withdrawal(owner, 1_000_001)),
        "InsufficientMargin",
    );
    venue
        .send_owner(venue.withdrawal(owner, 1_000_000))
        .unwrap();
    assert_eq!(venue.read::<Trader>(venue.trader).collateral, 11_000_000);
}
