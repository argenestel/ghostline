use arcis::*;

#[encrypted]
mod circuits {
    use arcis::*;

    pub struct Trigger {
        pub price: u64,
        pub is_tp: bool,
    }

    #[instruction]
    pub fn check_stop(input: Enc<Shared, Trigger>, mark: u64, is_long: bool) -> bool {
        let trigger = input.to_arcis();
        let fires_above = is_long == trigger.is_tp;
        let crossed = if fires_above {
            mark >= trigger.price
        } else {
            mark <= trigger.price
        };
        ((trigger.price != 0) & crossed).reveal()
    }

    /// Like `check_stop`, but when the stop fires it also reveals the trigger (price and type) so
    /// anyone can verify the close against the level that had been encrypted. Before firing the
    /// outputs are `(false, 0, false)`, so a check that does not fire reveals nothing new.
    #[instruction]
    pub fn check_stop_reveal(input: Enc<Shared, Trigger>, mark: u64, is_long: bool) -> (bool, u64, bool) {
        let trigger = input.to_arcis();
        let fires_above = is_long == trigger.is_tp;
        let crossed = if fires_above {
            mark >= trigger.price
        } else {
            mark <= trigger.price
        };
        let fired = (trigger.price != 0) & crossed;
        let price = if fired { trigger.price } else { 0 };
        let is_tp = fired & trigger.is_tp;
        (fired.reveal(), price.reveal(), is_tp.reveal())
    }
}

#[cfg(test)]
mod tests {
    use super::circuits::Trigger;
    use arcis::{testing::*, *};

    #[test]
    fn check_stop_boundaries() {
        let instruction = get_instruction("check_stop");
        let pubkey = ArcisX25519Pubkey::from_base58(b"test");
        let price = 145_000_000;
        let marks = [price - 1, price, price + 1];

        for (is_long, is_tp, expected) in [
            (true, false, [true, true, false]),
            (true, true, [false, true, true]),
            (false, false, [false, true, true]),
            (false, true, [true, true, false]),
        ] {
            for (mark, expected) in marks.into_iter().zip(expected) {
                let input = Shared::new(pubkey).from_arcis(Trigger { price, is_tp });
                let fired: bool = instruction.eval(&(input, mark, is_long));
                assert_eq!(
                    fired, expected,
                    "mark={mark} is_long={is_long} is_tp={is_tp}"
                );
            }

            for mark in [0, 1, u64::MAX] {
                let input = Shared::new(pubkey).from_arcis(Trigger { price: 0, is_tp });
                let fired: bool = instruction.eval(&(input, mark, is_long));
                assert!(
                    !fired,
                    "zero price: mark={mark} is_long={is_long} is_tp={is_tp}"
                );
            }
        }
    }

    #[test]
    fn check_stop_reveal_hides_until_fired() {
        let instruction = get_instruction("check_stop_reveal");
        let pubkey = ArcisX25519Pubkey::from_base58(b"test");
        let price = 145_000_000;
        for (is_long, is_tp, mark, expect_fired) in [
            (true, false, price + 1, false),
            (true, false, price, true),
            (true, true, price - 1, false),
            (true, true, price + 5, true),
            (false, false, price - 1, false),
            (false, false, price + 1, true),
            (false, true, price + 1, false),
            (false, true, price - 1, true),
        ] {
            let input = Shared::new(pubkey).from_arcis(Trigger { price, is_tp });
            let (fired, revealed, revealed_tp): (bool, u64, bool) = instruction.eval(&(input, mark, is_long));
            assert_eq!(fired, expect_fired, "mark={mark} is_long={is_long} is_tp={is_tp}");
            if fired {
                assert_eq!((revealed, revealed_tp), (price, is_tp));
            } else {
                assert_eq!((revealed, revealed_tp), (0, false), "nothing revealed before firing");
            }
        }
    }
}
