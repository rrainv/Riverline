//! Bit-exact Rust port of Riverline's `evaluateSevenCodesUnchecked` (`engine/evaluator.ts`).
//! Card encoding: `code = rankIndex * 4 + suitIndex` where rankIndex in 0..13 (2..A), suitIndex in 0..4 (c,d,h,s).

use std::sync::OnceLock;

const MASK_LIMIT: usize = 1 << 15;
const WHEEL_MASK: usize = (1 << 14) | (1 << 5) | (1 << 4) | (1 << 3) | (1 << 2);
const SCORE_WEIGHTS: [u64; 5] = [50_625, 3_375, 225, 15, 1];
const CAT_MULT: u64 = 10_000_000_000;

struct EvalTables {
    straight_high: Box<[u8; MASK_LIMIT]>,
    top5_score: Box<[u32; MASK_LIMIT]>,
}

fn tables() -> &'static EvalTables {
    static TABLES: OnceLock<EvalTables> = OnceLock::new();
    TABLES.get_or_init(|| {
        let mut straight_high = Box::new([0u8; MASK_LIMIT]);
        let mut top5_score = Box::new([0u32; MASK_LIMIT]);

        for mask in 0..MASK_LIMIT {
            let mut straight = 0u8;
            for high in (6..=14).rev() {
                let window = 0b11111usize << (high - 4);
                if (mask & window) == window {
                    straight = high as u8;
                    break;
                }
            }
            if straight == 0 && (mask & WHEEL_MASK) == WHEEL_MASK {
                straight = 5;
            }
            straight_high[mask] = straight;

            let mut picked = 0usize;
            let mut score = 0u32;
            for rank in (2..=14).rev() {
                if (mask & (1usize << rank)) != 0 {
                    score += (rank as u32) * (SCORE_WEIGHTS[picked] as u32);
                    picked += 1;
                    if picked == 5 {
                        break;
                    }
                }
            }
            if picked == 5 {
                top5_score[mask] = score;
            }
        }

        EvalTables {
            straight_high,
            top5_score,
        }
    })
}

#[inline]
fn highest_bit_rank(mask: usize) -> u64 {
    if mask == 0 {
        return 0;
    }
    (usize::BITS - 1 - mask.leading_zeros()) as u64
}

/// Evaluates 7 distinct encoded card integers (0..51) with zero heap allocations.
/// Produces the exact same numeric score as `engine/evaluator.ts#evaluateSevenCodesUnchecked`.
#[inline]
pub fn evaluate_seven_codes(cards: [u8; 7]) -> u64 {
    let tbl = tables();
    let mut c1: usize = 0;
    let mut c2: usize = 0;
    let mut c3: usize = 0;
    let mut c4: usize = 0;
    let mut suit_masks: [usize; 4] = [0; 4];
    let mut suit_counts: [u8; 4] = [0; 4];

    for &code in &cards {
        let rank = ((code >> 2) as usize) + 2;
        let suit = (code & 3) as usize;
        let bit = 1usize << rank;
        if (c1 & bit) == 0 {
            c1 |= bit;
        } else if (c2 & bit) == 0 {
            c2 |= bit;
        } else if (c3 & bit) == 0 {
            c3 |= bit;
        } else {
            c4 |= bit;
        }
        suit_masks[suit] |= bit;
        suit_counts[suit] += 1;
    }

    let mut flush_mask = 0usize;
    for s in 0..4 {
        if suit_counts[s] >= 5 {
            flush_mask = suit_masks[s];
            break;
        }
    }

    if flush_mask != 0 {
        let sf = tbl.straight_high[flush_mask];
        if sf > 0 {
            return 8 * CAT_MULT + (sf as u64) * SCORE_WEIGHTS[0];
        }
    }

    if c4 != 0 {
        let quad = highest_bit_rank(c4);
        let kicker = highest_bit_rank(c1 & !(1usize << quad));
        return 7 * CAT_MULT + quad * SCORE_WEIGHTS[0] + kicker * SCORE_WEIGHTS[1];
    }

    if c3 != 0 {
        let top_trips = highest_bit_rank(c3);
        let pair_pool = c2 & !(1usize << top_trips);
        if pair_pool != 0 {
            let top_pair = highest_bit_rank(pair_pool);
            return 6 * CAT_MULT + top_trips * SCORE_WEIGHTS[0] + top_pair * SCORE_WEIGHTS[1];
        }
    }

    if flush_mask != 0 {
        return 5 * CAT_MULT + (tbl.top5_score[flush_mask] as u64);
    }

    let st = tbl.straight_high[c1];
    if st > 0 {
        return 4 * CAT_MULT + (st as u64) * SCORE_WEIGHTS[0];
    }

    if c3 != 0 {
        let trips = highest_bit_rank(c3);
        let rem = c1 & !(1usize << trips);
        let k1 = highest_bit_rank(rem);
        let k2 = highest_bit_rank(rem & !(1usize << k1));
        return 3 * CAT_MULT
            + trips * SCORE_WEIGHTS[0]
            + k1 * SCORE_WEIGHTS[1]
            + k2 * SCORE_WEIGHTS[2];
    }

    if c2 != 0 {
        let p1 = highest_bit_rank(c2);
        let rem_pairs = c2 & !(1usize << p1);
        if rem_pairs != 0 {
            let p2 = highest_bit_rank(rem_pairs);
            let k1 = highest_bit_rank(c1 & !(1usize << p1) & !(1usize << p2));
            return 2 * CAT_MULT
                + p1 * SCORE_WEIGHTS[0]
                + p2 * SCORE_WEIGHTS[1]
                + k1 * SCORE_WEIGHTS[2];
        }
        let rem = c1 & !(1usize << p1);
        let k1 = highest_bit_rank(rem);
        let rem2 = rem & !(1usize << k1);
        let k2 = highest_bit_rank(rem2);
        let k3 = highest_bit_rank(rem2 & !(1usize << k2));
        return CAT_MULT
            + p1 * SCORE_WEIGHTS[0]
            + k1 * SCORE_WEIGHTS[1]
            + k2 * SCORE_WEIGHTS[2]
            + k3 * SCORE_WEIGHTS[3];
    }

    tbl.top5_score[c1] as u64
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn evaluates_royal_flush_and_wheel_and_full_house() {
        // Ranks: 2=0, 3=1, 4=2, 5=3, ..., T=8, J=9, Q=10, K=11, A=12; suits: 0..3
        let royal = evaluate_seven_codes([12 * 4, 11 * 4, 10 * 4, 9 * 4, 8 * 4, 0 * 4 + 1, 1 * 4 + 2]);
        assert_eq!(royal, 8 * CAT_MULT + 14 * SCORE_WEIGHTS[0]);

        let wheel = evaluate_seven_codes([12 * 4, 0 * 4 + 1, 1 * 4 + 2, 2 * 4 + 3, 3 * 4, 7 * 4 + 1, 9 * 4 + 2]);
        assert_eq!(wheel, 4 * CAT_MULT + 5 * SCORE_WEIGHTS[0]);

        // Aces full of Kings
        let fh = evaluate_seven_codes([12 * 4, 12 * 4 + 1, 12 * 4 + 2, 11 * 4, 11 * 4 + 1, 3 * 4 + 2, 0 * 4 + 3]);
        assert_eq!(fh, 6 * CAT_MULT + 14 * SCORE_WEIGHTS[0] + 13 * SCORE_WEIGHTS[1]);
    }
}
