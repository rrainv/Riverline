//! Multi-threaded exact next-card runout equity evaluator (45-card flop->turn or 44-card turn->river).
//! Uses Rayon when the `parallel` Cargo feature is enabled (Riverline Desktop) and stays
//! zero-dependency sequential for WASM/default builds.

use crate::eval::evaluate_seven_codes;
#[cfg(feature = "parallel")]
use rayon::prelude::*;

#[derive(Clone, Debug)]
pub struct NativeRunoutCardResult {
    pub card: u8,
    pub hero_equity_pct: f64,
}

#[inline]
fn card_mask(c: u8) -> Option<u64> {
    if c < 52 {
        Some(1u64 << c)
    } else {
        None
    }
}

fn eval_single_next_card(
    hero: [u8; 2],
    villains: &[[u8; 2]],
    board: &[u8],
    next_card: u8,
    used_mask: u64,
) -> f64 {
    let Some(nm) = card_mask(next_card) else {
        return 0.0;
    };
    let next_mask = used_mask | nm;
    if board.len() == 4 {
        // Turn -> River: exact single 7-card showdown
        let b = [board[0], board[1], board[2], board[3], next_card];
        let hero_score = evaluate_seven_codes([hero[0], hero[1], b[0], b[1], b[2], b[3], b[4]]);
        let mut best_villain = 0u64;
        let mut ties = 0u32;
        for v in villains {
            let s = evaluate_seven_codes([v[0], v[1], b[0], b[1], b[2], b[3], b[4]]);
            if s > best_villain {
                best_villain = s;
                ties = 1;
            } else if s == best_villain {
                ties += 1;
            }
        }
        if hero_score > best_villain {
            100.0
        } else if hero_score == best_villain {
            100.0 / ((ties + 1) as f64)
        } else {
            0.0
        }
    } else if board.len() == 3 {
        // Flop -> Turn: exact sweep over all remaining river cards
        let mut equity_sum = 0.0f64;
        let mut total = 0u32;
        for river in 0u8..52u8 {
            if (next_mask & (1u64 << river)) != 0 {
                continue;
            }
            let b = [board[0], board[1], board[2], next_card, river];
            let hero_score = evaluate_seven_codes([hero[0], hero[1], b[0], b[1], b[2], b[3], b[4]]);
            let mut best_villain = 0u64;
            let mut ties = 0u32;
            for v in villains {
                let s = evaluate_seven_codes([v[0], v[1], b[0], b[1], b[2], b[3], b[4]]);
                if s > best_villain {
                    best_villain = s;
                    ties = 1;
                } else if s == best_villain {
                    ties += 1;
                }
            }
            if hero_score > best_villain {
                equity_sum += 1.0;
            } else if hero_score == best_villain {
                equity_sum += 1.0 / ((ties + 1) as f64);
            }
            total += 1;
        }
        if total > 0 {
            (equity_sum / (total as f64)) * 100.0
        } else {
            0.0
        }
    } else {
        0.0
    }
}

/// Computes exact hero equity for every remaining next card on a 3-card flop or 4-card turn.
pub fn compute_next_card_runouts(
    hero: [u8; 2],
    villains: &[[u8; 2]],
    board: &[u8],
    dead: &[u8],
) -> Vec<NativeRunoutCardResult> {
    if villains.is_empty() || (board.len() != 3 && board.len() != 4) {
        return Vec::new();
    }
    let mut used_mask = 0u64;
    let Some(h0) = card_mask(hero[0]) else {
        return Vec::new();
    };
    let Some(h1) = card_mask(hero[1]) else {
        return Vec::new();
    };
    used_mask |= h0 | h1;
    for v in villains {
        let Some(v0) = card_mask(v[0]) else {
            return Vec::new();
        };
        let Some(v1) = card_mask(v[1]) else {
            return Vec::new();
        };
        used_mask |= v0 | v1;
    }
    for &c in board {
        let Some(m) = card_mask(c) else {
            return Vec::new();
        };
        used_mask |= m;
    }
    for &c in dead {
        let Some(m) = card_mask(c) else {
            return Vec::new();
        };
        used_mask |= m;
    }

    let remaining: Vec<u8> = (0u8..52u8)
        .filter(|&c| (used_mask & (1u64 << c)) == 0)
        .collect();

    #[cfg(feature = "parallel")]
    {
        remaining
            .par_iter()
            .map(|&card| NativeRunoutCardResult {
                card,
                hero_equity_pct: eval_single_next_card(hero, villains, board, card, used_mask),
            })
            .collect()
    }

    #[cfg(not(feature = "parallel"))]
    {
        remaining
            .iter()
            .map(|&card| NativeRunoutCardResult {
                card,
                hero_equity_pct: eval_single_next_card(hero, villains, board, card, used_mask),
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn valid_flop_and_turn_runouts_succeed() {
        // Hero: As Ad (51, 50), Villain: Ks Kd (47, 46)
        // Flop: 2c 7d Jh (0, 17, 38) -> 45 remaining turn cards
        let flop_res = compute_next_card_runouts([51, 50], &[[47, 46]], &[0, 17, 38], &[]);
        assert_eq!(flop_res.len(), 45);
        for r in &flop_res {
            assert!(r.card < 52);
            assert!(r.hero_equity_pct.is_finite());
            assert!((0.0..=100.0).contains(&r.hero_equity_pct));
        }

        // Turn: 2c 7d Jh 9s (0, 17, 38, 31) -> 44 remaining river cards
        let turn_res = compute_next_card_runouts([51, 50], &[[47, 46]], &[0, 17, 38, 31], &[4]);
        assert_eq!(turn_res.len(), 43);
        for r in &turn_res {
            assert!(r.card < 52);
            assert!(r.hero_equity_pct == 0.0 || r.hero_equity_pct == 50.0 || r.hero_equity_pct == 100.0);
        }
    }

    #[test]
    fn out_of_range_cards_never_panic() {
        assert!(compute_next_card_runouts([52, 50], &[[47, 46]], &[0, 17, 38], &[]).is_empty());
        assert!(compute_next_card_runouts([51, 255], &[[47, 46]], &[0, 17, 38], &[]).is_empty());
        assert!(compute_next_card_runouts([51, 50], &[[64, 46]], &[0, 17, 38], &[]).is_empty());
        assert!(compute_next_card_runouts([51, 50], &[[47, 46]], &[0, 17, 100], &[]).is_empty());
        assert!(compute_next_card_runouts([51, 50], &[[47, 46]], &[0, 17, 38], &[200]).is_empty());
        assert_eq!(eval_single_next_card([51, 50], &[[47, 46]], &[0, 17, 38, 31], 64, 0), 0.0);
    }
}
