//! Three-way preflop equity over the 169 hand classes, and a compressed form of it that is cheap enough
//! to use at every three-player flop of a preflop tree.
//!
//! `ThreeWayEquity` is sampled (fixed seed, so the same call gives the same table). `Compressed` keeps
//! the opponents' side of `T[i][j][k]` in a small basis: a range of 169 weights becomes `RANK` numbers,
//! and a terminal costs about as much as a two-player one.

use crate::eval::evaluate_seven_codes;
use crate::pushfold::{preflop_eq_table, HAND_CLASS_LABELS, NUM_CLASSES};

const NC: usize = NUM_CLASSES;
/// Basis size per opponent. The error against the full table is reported by `Compressed::build`.
pub const RANK: usize = 32;

/// Pot share of the first hand against the other two, all cards dealt out.
pub struct ThreeWayEquity {
    /// `share[(i * NC + j) * NC + k]`, symmetric in `j` and `k`.
    share: Vec<f32>,
}

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        z ^ (z >> 31)
    }
    fn below(&mut self, n: usize) -> usize {
        ((self.next() >> 32) * n as u64 >> 32) as usize
    }
}

/// Every two-card combination of each class, as `(card, card)` with cards `rank * 4 + suit`.
fn combos_by_class() -> Vec<Vec<(u8, u8)>> {
    let rank = |c: u8| "23456789TJQKA".bytes().position(|r| r == c).expect("rank") as u8;
    HAND_CLASS_LABELS
        .iter()
        .map(|label| {
            let l = label.as_bytes();
            let (a, b) = (rank(l[0]), rank(l[1]));
            let mut out = Vec::new();
            for s in 0..4u8 {
                for t in 0..4u8 {
                    let keep = if a == b { s < t } else if l[2] == b's' { s == t } else { s != t };
                    if keep {
                        out.push((a * 4 + s, b * 4 + t));
                    }
                }
            }
            out
        })
        .collect()
}

#[inline]
fn slot(i: usize, j: usize, k: usize) -> usize {
    (i * NC + j) * NC + k
}

impl ThreeWayEquity {
    /// `draws` boards; on each, three independent hands of every class are compared across all triples.
    pub fn sample(draws: usize, seed: u64, threads: usize) -> Self {
        let combos = combos_by_class();
        let threads = threads.max(1);
        let parts: Vec<(Vec<u32>, Vec<u32>)> = std::thread::scope(|scope| {
            let handles: Vec<_> = (0..threads)
                .map(|w| {
                    let combos = &combos;
                    let mine = draws / threads + usize::from(w < draws % threads);
                    scope.spawn(move || sample_part(combos, mine, seed ^ ((w as u64 + 1) << 40)))
                })
                .collect();
            handles.into_iter().map(|h| h.join().expect("equity worker")).collect()
        });
        // Points are sixths of a pot, so a two-way (3) and a three-way tie (2) are whole numbers.
        let mut share = vec![0.0f32; NC * NC * NC];
        for i in 0..NC {
            for j in i..NC {
                for k in j..NC {
                    let at = slot(i, j, k);
                    let n: u64 = parts.iter().map(|p| p.1[at] as u64).sum();
                    let pts = |a: usize| parts.iter().map(|p| p.0[a] as u64).sum::<u64>() as f64;
                    let mut e = [pts(slot(i, j, k)), pts(slot(k, i, j)), 0.0];
                    e[2] = 6.0 * n as f64 - e[0] - e[1];
                    let (ei, ek, ej) = if n == 0 { (1.0 / 3.0, 1.0 / 3.0, 1.0 / 3.0) } else {
                        let d = 6.0 * n as f64;
                        (e[0] / d, e[1] / d, e[2] / d)
                    };
                    // Hands of the same class share alike.
                    let (ei, ej, ek) = if i == j && j == k {
                        (1.0 / 3.0, 1.0 / 3.0, 1.0 / 3.0)
                    } else if i == j {
                        ((ei + ej) / 2.0, (ei + ej) / 2.0, ek)
                    } else if j == k {
                        (ei, (ej + ek) / 2.0, (ej + ek) / 2.0)
                    } else {
                        (ei, ej, ek)
                    };
                    for (a, b, c, v) in [(i, j, k, ei), (i, k, j, ei), (j, i, k, ej), (j, k, i, ej), (k, i, j, ek), (k, j, i, ek)] {
                        share[slot(a, b, c)] = v as f32;
                    }
                }
            }
        }
        Self { share }
    }

    pub fn share(&self, i: usize, j: usize, k: usize) -> f64 {
        self.share[slot(i, j, k)] as f64
    }
}

/// Points of `i` at `[i][j][k]` and of `k` at `[k][i][j]` for `i <= j <= k`, and how often each came up.
fn sample_part(combos: &[Vec<(u8, u8)>], draws: usize, seed: u64) -> (Vec<u32>, Vec<u32>) {
    let mut rng = Rng(seed);
    let mut pts = vec![0u32; NC * NC * NC];
    let mut seen = vec![0u32; NC * NC * NC];
    let mut mask = [[0u64; NC]; 3];
    let mut rank = [[0u64; NC]; 3];
    for _ in 0..draws {
        let mut board = [0u8; 5];
        let mut used = 0u64;
        let mut n = 0;
        while n < 5 {
            let c = rng.below(52) as u8;
            if used >> c & 1 == 0 {
                used |= 1 << c;
                board[n] = c;
                n += 1;
            }
        }
        for set in 0..3 {
            for class in 0..NC {
                let (a, b) = combos[class][rng.below(combos[class].len())];
                let m = 1u64 << a | 1u64 << b;
                // A hand that needs a board card is left out of this draw.
                mask[set][class] = if m & used != 0 { u64::MAX } else { m };
                rank[set][class] = if m & used != 0 { 0 } else {
                    evaluate_seven_codes([a, b, board[0], board[1], board[2], board[3], board[4]])
                };
            }
        }
        for i in 0..NC {
            let (mi, ri) = (mask[0][i], rank[0][i]);
            if ri == 0 {
                continue;
            }
            for j in i..NC {
                let (mj, rj) = (mask[1][j], rank[1][j]);
                if mi & mj != 0 {
                    continue;
                }
                let mij = mi | mj;
                for k in j..NC {
                    let (mk, rk) = (mask[2][k], rank[2][k]);
                    if mij & mk != 0 {
                        continue;
                    }
                    let best = ri.max(rj).max(rk);
                    let winners = u32::from(ri == best) + u32::from(rj == best) + u32::from(rk == best);
                    let each = 6 / winners;
                    seen[slot(i, j, k)] += 1;
                    pts[slot(i, j, k)] += if ri == best { each } else { 0 };
                    if (k, i, j) != (i, j, k) {
                        pts[slot(k, i, j)] += if rk == best { each } else { 0 };
                    }
                }
            }
        }
    }
    (pts, seen)
}

/// `sum over j, k of T[i][j][k] * x[j] * y[k]` for every `i`, from a small basis.
pub struct Compressed {
    /// `basis[side][r * NC + j]`, side 0 for `j` and 1 for `k`.
    basis: [Vec<f64>; 2],
    /// `core[(i * RANK + a) * RANK + b]`.
    core: Vec<f64>,
    /// Largest error of a pot share against the full table, for the plain ranges checked in `build`.
    pub worst_error: f64,
}

/// Exact 3-way conditional probability `P(opp1 = j, opp2 = k | hero = i)` with full
/// mutual card removal across all three hands (no two players can share a card).
pub fn exact_three_way_p_cond() -> Vec<f64> {
    let masks: Vec<Vec<u64>> = combos_by_class()
        .into_iter()
        .map(|cs| cs.into_iter().map(|(a, b)| (1u64 << a) | (1u64 << b)).collect())
        .collect();
    // Given hero's 2 cards, C(50, 2) * C(48, 2) = 1225 * 1128 ordered pairs of disjoint opponent combos exist.
    const DENOM: f64 = 1225.0 * 1128.0;
    let mut p3 = vec![0.0f64; NC * NC * NC];
    let mut live: Vec<Vec<u64>> = vec![Vec::with_capacity(12); NC];
    for i in 0..NC {
        // Every combo in class `i` is suit-isomorphic, so one representative gives exact class probabilities.
        let mi = masks[i][0];
        for j in 0..NC {
            live[j].clear();
            for &mj in &masks[j] {
                if (mi & mj) == 0 {
                    live[j].push(mj);
                }
            }
        }
        for j in 0..NC {
            let lj = &live[j];
            for k in j..NC {
                let lk = &live[k];
                let mut count = 0u32;
                for &mj in lj {
                    for &mk in lk {
                        if (mj & mk) == 0 {
                            count += 1;
                        }
                    }
                }
                let prob = f64::from(count) / DENOM;
                p3[slot(i, j, k)] = prob;
                p3[slot(i, k, j)] = prob;
            }
        }
    }
    p3
}

impl Compressed {
    /// `value(i, j, k)` is what hand `i` gets, weighted here by the exact 3-way card-removal
    /// probability that opponents hold `j` and `k` given `i` (no shared cards among `i, j, k`).
    pub fn build(value: impl Fn(usize, usize, usize) -> f64) -> Self {
        let p3 = exact_three_way_p_cond();
        let mut full = vec![0.0f64; NC * NC * NC];
        for i in 0..NC {
            for j in 0..NC {
                for k in 0..NC {
                    let at = slot(i, j, k);
                    full[at] = p3[at] * value(i, j, k);
                }
            }
        }
        // Scaling by 1/sqrt(prior) makes every combination count alike when the basis is chosen.
        let prior = &preflop_eq_table().prior;
        let gram = |side: usize| {
            let mut g = vec![0.0f64; NC * NC];
            for i in 0..NC {
                for other in 0..NC {
                    let w = prior[i] / prior[other];
                    let at = |c: usize| if side == 0 { full[slot(i, c, other)] } else { full[slot(i, other, c)] };
                    let col: Vec<f64> = (0..NC).map(|c| at(c) / prior[c].sqrt()).collect();
                    for a in 0..NC {
                        let wa = w * col[a];
                        for b in 0..=a {
                            g[a * NC + b] += wa * col[b];
                        }
                    }
                }
            }
            for a in 0..NC {
                for b in 0..a {
                    g[b * NC + a] = g[a * NC + b];
                }
            }
            g
        };
        let vectors = [top_eigenvectors(gram(0)), top_eigenvectors(gram(1))];
        // `down` takes the table into the basis, `basis` takes a range there.
        let mut core = vec![0.0; NC * RANK * RANK];
        for i in 0..NC {
            let mut half = vec![0.0; RANK * NC];
            for a in 0..RANK {
                for j in 0..NC {
                    let u = vectors[0][a * NC + j] / prior[j].sqrt();
                    for k in 0..NC {
                        half[a * NC + k] += u * full[slot(i, j, k)];
                    }
                }
                for b in 0..RANK {
                    core[(i * RANK + a) * RANK + b] =
                        (0..NC).map(|k| half[a * NC + k] * vectors[1][b * NC + k] / prior[k].sqrt()).sum();
                }
            }
        }
        let basis = vectors.map(|v| (0..RANK * NC).map(|at| v[at] * prior[at % NC].sqrt()).collect::<Vec<f64>>());
        let mut out = Self { basis, core, worst_error: 0.0 };
        out.worst_error = out.check(&full, &p3);
        out
    }

    /// Compares pot shares for tight, middling, wide and split ranges with the full table.
    fn check(&self, full: &[f64], p3: &[f64]) -> f64 {
        let t = preflop_eq_table();
        let strength: Vec<f64> = (0..NC).map(|i| (0..NC).map(|j| t.p_cond[i * NC + j] * t.eq[i * NC + j]).sum()).collect();
        let range = |lo: f64, hi: f64| {
            let mut r = [0.0; NC];
            for h in 0..NC {
                let above: f64 = (0..NC).filter(|&o| strength[o] > strength[h]).map(|o| t.prior[o]).sum();
                r[h] = if above >= lo && above < hi { 1.0 } else { 0.0 };
            }
            r
        };
        let ranges = [range(0.0, 0.03), range(0.0, 0.12), range(0.05, 0.3), range(0.0, 0.5), range(0.2, 0.6), range(0.0, 1.01)];
        let mut worst = 0.0f64;
        for x in &ranges {
            for y in &ranges {
                let got = self.apply(&self.project(0, x), &self.project(1, y));
                for i in 0..NC {
                    let (mut want, mut mass) = (0.0, 0.0);
                    for j in 0..NC {
                        if x[j] > 0.0 {
                            for k in 0..NC {
                                if y[k] > 0.0 {
                                    let at = slot(i, j, k);
                                    mass += p3[at] * x[j] * y[k];
                                    want += full[at] * x[j] * y[k];
                                }
                            }
                        }
                    }
                    if mass > 1e-9 {
                        worst = worst.max((got[i] - want).abs() / mass);
                    }
                }
            }
        }
        worst
    }

    pub fn project(&self, side: usize, range: &[f64; NC]) -> [f64; RANK] {
        let mut out = [0.0; RANK];
        for (r, slot) in out.iter_mut().enumerate() {
            let row = &self.basis[side][r * NC..(r + 1) * NC];
            *slot = dot(row, range);
        }
        out
    }

    pub fn apply(&self, x: &[f64; RANK], y: &[f64; RANK]) -> [f64; NC] {
        let mut weights = [0.0; RANK * RANK];
        for a in 0..RANK {
            for b in 0..RANK {
                weights[a * RANK + b] = x[a] * y[b];
            }
        }
        let mut out = [0.0; NC];
        for (i, slot) in out.iter_mut().enumerate() {
            let row = &self.core[i * RANK * RANK..(i + 1) * RANK * RANK];
            *slot = dot(row, &weights);
        }
        out
    }
}

/// Sum of products in eight running totals, which the compiler can work on side by side.
pub(crate) fn dot(a: &[f64], b: &[f64]) -> f64 {
    let mut sums = [0.0; 8];
    let (a8, b8) = (a.chunks_exact(8), b.chunks_exact(8));
    let rest: f64 = a8.remainder().iter().zip(b8.remainder()).map(|(x, y)| x * y).sum();
    for (x, y) in a8.zip(b8) {
        for k in 0..8 {
            sums[k] += x[k] * y[k];
        }
    }
    sums.iter().sum::<f64>() + rest
}

/// The `RANK` leading eigenvectors of a symmetric matrix, one per row, by subspace iteration.
fn top_eigenvectors(g: Vec<f64>) -> Vec<f64> {
    let mut rng = Rng(17);
    let mut v: Vec<f64> = (0..RANK * NC).map(|_| rng.below(2000) as f64 / 1000.0 - 1.0).collect();
    for _ in 0..80 {
        let mut next = vec![0.0; RANK * NC];
        for r in 0..RANK {
            for a in 0..NC {
                next[r * NC + a] = (0..NC).map(|b| g[a * NC + b] * v[r * NC + b]).sum();
            }
            for q in 0..r {
                let dot: f64 = (0..NC).map(|a| next[r * NC + a] * next[q * NC + a]).sum();
                for a in 0..NC {
                    next[r * NC + a] -= dot * next[q * NC + a];
                }
            }
            let len = (0..NC).map(|a| next[r * NC + a].powi(2)).sum::<f64>().sqrt().max(1e-300);
            for a in 0..NC {
                next[r * NC + a] /= len;
            }
        }
        v = next;
    }
    v
}

#[cfg(test)]
mod tests {
    use super::*;

    fn class(label: &str) -> usize {
        HAND_CLASS_LABELS.iter().position(|l| *l == label).unwrap()
    }

    #[test]
    fn three_way_shares_add_up_and_the_small_basis_keeps_them() {
        let t = ThreeWayEquity::sample(1200, 5, 4);
        let (aa, ks, sevens) = (class("AA"), class("KQs"), class("77"));
        let sum = t.share(aa, ks, sevens) + t.share(ks, aa, sevens) + t.share(sevens, aa, ks);
        assert!((sum - 1.0).abs() < 1e-5, "shares sum to {sum}");
        assert_eq!(t.share(aa, ks, sevens), t.share(aa, sevens, ks));
        assert!(t.share(aa, ks, sevens) > 0.55 && t.share(aa, ks, sevens) < 0.75, "{}", t.share(aa, ks, sevens));
        let small = Compressed::build(|i, j, k| t.share(i, j, k));
        assert!(small.worst_error < 0.03, "largest error {}", small.worst_error);
    }
}
