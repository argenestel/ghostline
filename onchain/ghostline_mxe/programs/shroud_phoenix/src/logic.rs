//! Pure stop logic: statuses, deadlines, price bounds. No account access; unit-tested below.

pub const ARMED: u8 = 1;
pub const PENDING: u8 = 2;
pub const FIRED: u8 = 3;
pub const EXECUTED: u8 = 4;
pub const CANCELED: u8 = 5;
pub const RETIRED: u8 = 6;

/// Upper bounds the admin cannot exceed (decision D7: no parameter can be widened without limit).
pub const MAX_CHECK_COOLDOWN_SLOTS: u64 = 9_000;
pub const MAX_PENDING_TIMEOUT_SLOTS: u64 = 600;
pub const MAX_FIRE_TTL_SLOTS: u64 = 3_000;
pub const MAX_MARK_AGE_SLOTS: u64 = 150;
pub const MAX_SLIPPAGE_BPS: u16 = 1_000;
pub const BPS: u64 = 10_000;

pub fn is_terminal(status: u8) -> bool {
    matches!(status, EXECUTED | CANCELED | RETIRED)
}

pub fn first_u128(bytes: &[u8; 32]) -> u128 {
    let mut low = [0; 16];
    low.copy_from_slice(&bytes[..16]);
    u128::from_le_bytes(low)
}

pub fn pending_timed_out(pending_since_slot: u64, timeout_slots: u64, now: u64) -> bool {
    now > pending_since_slot.saturating_add(timeout_slots)
}

/// `sample_slot` is the slot the firing mark was sampled at, not the callback slot.
pub fn fire_expired(sample_slot: u64, ttl_slots: u64, now: u64) -> bool {
    now > sample_slot.saturating_add(ttl_slots)
}

/// A usable mark is positive, not from the future, and at most `max_age` slots old.
pub fn mark_is_fresh(mark: u64, mark_slot: u64, now: u64, max_age: u64) -> bool {
    mark > 0 && mark_slot <= now && now - mark_slot <= max_age
}

/// Worst acceptable close price: the tighter of the bounds around the fired mark and the current mark.
/// Selling to close a long: a floor `max(fired, current) * (1 - bps)`, rounded up.
/// Buying to close a short: a ceiling `min(fired, current) * (1 + bps)`, rounded down.
pub fn close_limit_price(fired_mark: u64, current_mark: u64, bps: u16, buy_to_close: bool) -> Option<u64> {
    let bps = u64::from(bps);
    if buy_to_close {
        let base = u128::from(fired_mark.min(current_mark));
        u64::try_from(base * u128::from(BPS.checked_add(bps)?) / u128::from(BPS)).ok()
    } else {
        let base = u128::from(fired_mark.max(current_mark));
        u64::try_from((base * u128::from(BPS.checked_sub(bps)?)).div_ceil(u128::from(BPS))).ok()
    }
}

/// Average fill in ticks: quote lots / (base lots * quote lots per base lot per tick), rounded down.
pub fn average_fill_ticks(quote_lots: u64, base_lots: u64, tick_size: u64) -> Option<u64> {
    let denom = u128::from(base_lots).checked_mul(u128::from(tick_size))?;
    if denom == 0 {
        return None;
    }
    u64::try_from(u128::from(quote_lots) / denom).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deadlines_are_inclusive_and_anchor_to_the_sample() {
        assert!(!pending_timed_out(100, 150, 250));
        assert!(pending_timed_out(100, 150, 251));
        assert!(!fire_expired(100, 1_500, 1_600));
        assert!(fire_expired(100, 1_500, 1_601));
        assert!(!pending_timed_out(u64::MAX - 1, 10, u64::MAX));
    }

    #[test]
    fn mark_freshness() {
        assert!(mark_is_fresh(1, 100, 100, 0));
        assert!(mark_is_fresh(1, 100, 125, 25));
        assert!(!mark_is_fresh(1, 100, 126, 25));
        assert!(!mark_is_fresh(0, 100, 100, 25), "zero mark");
        assert!(!mark_is_fresh(1, 101, 100, 25), "future mark");
    }

    #[test]
    fn close_price_intersects_both_mark_bounds() {
        for (fired, current) in [(101, 99), (99, 101)] {
            assert_eq!(close_limit_price(fired, current, 100, false), Some(100)); // ceil(101 * 0.99)
            assert_eq!(close_limit_price(fired, current, 100, true), Some(99)); // floor(99 * 1.01)
        }
        assert_eq!(close_limit_price(100, 110, 0, false), Some(110));
        assert_eq!(close_limit_price(100, 110, 0, true), Some(100));
        assert_eq!(close_limit_price(u64::MAX, 1, 0, false), Some(u64::MAX));
        assert_eq!(close_limit_price(u64::MAX, u64::MAX, 1, true), None, "overflow is an error, not a wrap");
        // The floor never goes below (1 - bps) of either mark; the ceiling never above (1 + bps).
        for bps in [1u16, 50, 200, 1_000] {
            for (f, c) in [(150_000u64, 149_000u64), (149_000, 150_000), (7, 9)] {
                let floor = close_limit_price(f, c, bps, false).unwrap();
                let ceil = close_limit_price(f, c, bps, true).unwrap();
                assert!(u128::from(floor) * 10_000 >= u128::from(f.max(c)) * u128::from(10_000 - u64::from(bps)));
                assert!(u128::from(ceil) * 10_000 <= u128::from(f.min(c)) * u128::from(10_000 + u64::from(bps)));
            }
        }
    }

    #[test]
    fn average_fill() {
        assert_eq!(average_fill_ticks(1_500_000, 100, 10), Some(1_500));
        assert_eq!(average_fill_ticks(1, 0, 10), None);
        assert_eq!(average_fill_ticks(1, 1, 0), None);
    }
}
