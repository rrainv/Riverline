//! Three-player river solver: the reference that later multiway work is measured against.
//!
//! One board, three ranges, a betting tree with folds and side pots, solved by DCFR like `river.rs`.
//! Card removal between all three hands is exact: a hand's value sums over every pair of opposing
//! hands that share no card with it or with each other. `leaf_values` does that in one sweep over
//! the hands in order of strength; `plain_leaf_values` does it by listing every triple, and the tests
//! hold the two equal.
//!
//! With three players there is no proof of best play. `measure` says exactly how much each player
//! alone could gain while the other two stay as they are. Zero gain for all three would be an
//! equilibrium, but there can be several, worth different amounts to the same player, so different
//! starting points may settle in different places.

use crate::eval::evaluate_seven_codes;
use crate::turn::{compute_rake_free, next_check, regret_match_f32, TurnStop};
#[cfg(feature = "parallel")]
use rayon::prelude::*;
use std::ops::{Add, AddAssign, Mul, Range, Sub};

/// Cards that can be in a hand once five are on the board, rounded up to whole blocks of `LANES`.
const CARDS: usize = 48;
const LANES: usize = 8;
const PLAYERS: usize = 3;
const NO_LEAF: u32 = u32::MAX;
/// DCFR, as in `river.rs`: positive regrets fade by t^1.5 / (t^1.5 + 1), negative ones by half, and
/// a pass counts t^2 in the average.
const ALPHA: f64 = 1.5;
const NEG_DISCOUNT: f32 = 0.5;

#[derive(Clone, Debug)]
pub struct Spot {
    pub board: [u8; 5],
    /// Money in the middle before the river, all of it open to every player still in.
    pub pot: f64,
    /// Money behind, by player. Player 0 acts first.
    pub stacks: [f64; PLAYERS],
    /// Players who have not folded on an earlier street. A folded player's range still removes cards.
    pub still_in: [bool; PLAYERS],
    /// Card, card, weight. Hands that use a board card are left out.
    pub ranges: [Vec<(u8, u8, f64)>; PLAYERS],
    pub rake_pct: f64,
    /// Zero for no cap.
    pub rake_cap: f64,
}

/// Bet sizes, with the meaning they have in `turn::build_street_tree`.
#[derive(Clone, Debug)]
pub struct Sizes {
    pub bets: Vec<f64>,
    pub raises: Vec<f64>,
    pub raise_cap: usize,
    pub all_in: bool,
}

#[derive(Clone, Debug)]
pub struct Node {
    /// Who acts; meaningless when the hand is over.
    pub player: usize,
    /// Put in on the river so far, by player.
    pub invested: [f64; PLAYERS],
    pub folded: [bool; PLAYERS],
    /// Empty when the hand is over.
    pub kids: Vec<usize>,
    /// Number of this node's first action among all actions of `player`.
    first_edge: usize,
    /// Which stretch of each player's reach applies here: 0 is the starting range, `e + 1` follows edge `e`.
    slots: [usize; PLAYERS],
}

impl Node {
    fn is_showdown(&self) -> bool {
        self.folded.iter().filter(|f| !**f).count() > 1
    }

    /// What action `a` does, for people.
    pub fn action_label(&self, nodes: &[Node], a: usize) -> String {
        let kid = &nodes[self.kids[a]];
        let (p, most) = (self.player, self.invested.iter().fold(0.0f64, |m, v| m.max(*v)));
        if kid.folded[p] {
            "fold".into()
        } else if kid.invested[p] > most {
            format!("to {:.1}", kid.invested[p])
        } else if most > self.invested[p] {
            "call".into()
        } else {
            "check".into()
        }
    }
}

struct TreeState {
    invested: [f64; PLAYERS],
    folded: [bool; PLAYERS],
    /// Has nothing left to answer.
    done: [bool; PLAYERS],
    /// Has acted since the last full raise, so may only call or fold against a short all-in.
    closed: [bool; PLAYERS],
    raises: usize,
    last_raise: f64,
}

/// The betting tree. With two players of equal stacks it is `turn::build_street_tree`.
pub fn build_tree(spot: &Spot, sizes: &Sizes) -> Vec<Node> {
    let start = TreeState {
        invested: [0.0; PLAYERS],
        folded: spot.still_in.map(|s| !s),
        done: [false; PLAYERS],
        closed: [false; PLAYERS],
        raises: 0,
        last_raise: 1.0,
    };
    let mut nodes = Vec::new();
    grow(&mut nodes, spot, sizes, start, 0, [0; PLAYERS], &mut [0; PLAYERS]);
    nodes
}

fn grow(
    nodes: &mut Vec<Node>,
    spot: &Spot,
    sizes: &Sizes,
    st: TreeState,
    from: usize,
    slots: [usize; PLAYERS],
    edges: &mut [usize; PLAYERS],
) -> usize {
    let id = nodes.len();
    let live = st.folded.iter().filter(|f| !**f).count();
    let current = st.invested.iter().fold(0.0f64, |m, v| m.max(*v));
    // The most `p` can usefully put in: his stack, or the deepest stack that can still answer.
    let cap = |p: usize| {
        let others = (0..PLAYERS).filter(|q| *q != p && !st.folded[*q]).map(|q| spot.stacks[q]);
        spot.stacks[p].min(others.fold(0.0, f64::max))
    };
    let turn = (0..PLAYERS).map(|k| (from + k) % PLAYERS).find(|p| {
        let to_call = current - st.invested[*p];
        let has_choice = to_call > 0.0 || cap(*p) > current;
        !st.folded[*p] && !st.done[*p] && st.invested[*p] < spot.stacks[*p] && has_choice
    });
    let player = if live > 1 { turn } else { None };
    nodes.push(Node {
        player: player.unwrap_or(0),
        invested: st.invested,
        folded: st.folded,
        kids: Vec::new(),
        first_edge: 0,
        slots,
    });
    let Some(p) = player else { return id };

    let snap_half = |x: f64| (x * 2.0).round() * 0.5;
    let to_call = current - st.invested[p];
    let most = cap(p);
    let pot = spot.pot + st.invested.iter().sum::<f64>();
    let mut raise_to: Vec<f64> = Vec::new();
    let mut offer = |to: f64| {
        if !raise_to.iter().any(|s| (s - to).abs() < 0.05) {
            raise_to.push(to);
        }
    };
    if to_call <= 0.0 {
        let left = most - current;
        for pct in &sizes.bets {
            let amount = snap_half(pot * pct).max(1.0);
            if amount < left - 0.25 {
                offer(current + amount);
            } else if sizes.all_in {
                offer(most);
            }
        }
        if sizes.all_in {
            offer(most);
        }
    } else if st.raises < sizes.raise_cap && most > current + 0.25 && !st.closed[p] {
        for pct in &sizes.raises {
            let to = snap_half(current + (pot + to_call) * pct).max(current + st.last_raise.max(1.0));
            if to < most - 0.25 {
                offer(to);
            } else if sizes.all_in {
                offer(most);
            }
        }
        if sizes.all_in {
            offer(most);
        }
    }
    raise_to.sort_by(f64::total_cmp);

    let mut next: Vec<TreeState> = Vec::new();
    let with = |change: &dyn Fn(&mut TreeState)| {
        let mut n = TreeState { done: st.done, closed: st.closed, ..st };
        n.done[p] = true;
        n.closed[p] = true;
        change(&mut n);
        n
    };
    if to_call > 0.0 {
        next.push(with(&|n| n.folded[p] = true));
    }
    next.push(with(&|n| n.invested[p] = current.min(spot.stacks[p])));
    for to in raise_to {
        next.push(with(&|n| {
            n.invested[p] = to;
            n.done = [false; PLAYERS];
            n.done[p] = true;
            if to_call > 0.0 {
                n.raises += 1;
            }
            if to - current >= st.last_raise || to_call <= 0.0 {
                n.last_raise = to - current;
                n.closed = [false; PLAYERS];
                n.closed[p] = true;
            }
        }));
    }

    let first_edge = edges[p];
    edges[p] += next.len();
    nodes[id].first_edge = first_edge;
    for (a, state) in next.into_iter().enumerate() {
        let mut below = slots;
        below[p] = first_edge + a + 1;
        let kid = grow(nodes, spot, sizes, state, (p + 1) % PLAYERS, below, edges);
        nodes[id].kids.push(kid);
    }
    id
}

/// What a hand that is over pays player `p`, as weights on three sums over the opposing hands.
#[derive(Clone, Copy, Debug)]
struct Entry {
    /// Paid whatever the cards are.
    flat: f64,
    /// The part of the pot all three can win.
    three: f64,
    /// The part only `p` and one opponent can win.
    duel: f64,
    /// That opponent is the second of the two.
    duel_second: bool,
}

/// Rake and what each player really has in once an uncalled bet has gone back.
fn settled(spot: &Spot, node: &Node) -> (f64, [f64; PLAYERS]) {
    let staked: f64 = node.invested.iter().sum();
    if !node.is_showdown() {
        // As in `river.rs`: raked on everything in the middle, and only once somebody bet.
        return (compute_rake_free(spot.rake_pct, spot.rake_cap, spot.pot + staked, staked > 0.0), node.invested);
    }
    let mut order = node.invested;
    order.sort_by(f64::total_cmp);
    let invested = node.invested.map(|v| v.min(order[1]));
    let total = spot.pot + invested.iter().sum::<f64>();
    (compute_rake_free(spot.rake_pct, spot.rake_cap, total, true), invested)
}

fn entry_for(spot: &Spot, node: &Node, p: usize) -> Entry {
    let (rake, invested) = settled(spot, node);
    let total = spot.pot + invested.iter().sum::<f64>();
    let mut out = Entry { flat: -invested[p], three: 0.0, duel: 0.0, duel_second: false };
    if node.folded[p] {
        return out;
    }
    let kept = 1.0 - rake / total;
    if !node.is_showdown() {
        out.flat += total * kept;
        return out;
    }
    let mut levels: Vec<f64> = (0..PLAYERS).filter(|q| !node.folded[*q]).map(|q| invested[q]).collect();
    levels.sort_by(f64::total_cmp);
    levels.dedup();
    let mut below = 0.0;
    for (n, &level) in levels.iter().enumerate() {
        let share: f64 = invested.iter().map(|v| v.min(level) - v.min(below)).sum();
        let layer = (share + if n == 0 { spot.pot } else { 0.0 }) * kept;
        below = level;
        if invested[p] < level {
            break;
        }
        let rivals: Vec<usize> = (0..PLAYERS).filter(|q| *q != p && !node.folded[*q] && invested[*q] >= level).collect();
        match rivals[..] {
            [] => out.flat += layer,
            [q] => {
                out.duel += layer;
                out.duel_second = q == opponents(p)[1];
            }
            _ => out.three += layer,
        }
    }
    out
}

/// What each player gets at a showdown of three known hands, worked out money level by money level.
/// Kept apart from `entry_for` so that the tests compare two workings.
pub fn showdown_payoffs(spot: &Spot, node: &Node, strength: [u64; PLAYERS]) -> [f64; PLAYERS] {
    let (rake, invested) = settled(spot, node);
    let total = spot.pot + invested.iter().sum::<f64>();
    let mut left = invested;
    let mut out = invested.map(|v| -v);
    let mut dead = spot.pot;
    let mut in_for: [bool; PLAYERS] = node.folded.map(|f| !f);
    while in_for.contains(&true) {
        let slice = (0..PLAYERS).filter(|q| in_for[*q]).map(|q| left[q]).fold(f64::INFINITY, f64::min);
        for v in &mut left {
            let paid = v.min(slice);
            *v -= paid;
            dead += paid;
        }
        let best = (0..PLAYERS).filter(|q| in_for[*q]).map(|q| strength[q]).max();
        let winners: Vec<usize> = (0..PLAYERS).filter(|q| in_for[*q] && Some(strength[*q]) == best).collect();
        for w in &winners {
            out[*w] += dead * (1.0 - rake / total) / winners.len() as f64;
        }
        dead = 0.0;
        for q in 0..PLAYERS {
            in_for[q] &= left[q] > 0.0;
        }
    }
    out
}

fn opponents(p: usize) -> [usize; 2] {
    match p {
        0 => [1, 2],
        1 => [0, 2],
        _ => [0, 1],
    }
}

/// One player's hands, weakest first.
struct Hands {
    cards: Vec<(u8, u8)>,
    /// The same cards, numbered among the cards that anybody can hold.
    c0: Vec<u8>,
    c1: Vec<u8>,
    strength: Vec<u64>,
    /// Adds up to one.
    weight: Vec<f64>,
    /// Hands of equal strength.
    ties: Vec<Range<usize>>,
}

/// Endings that share both opponents' ranges, so that some of the work is done once.
struct Job {
    slots: [usize; 2],
    entries: Vec<Entry>,
    showdown: Vec<bool>,
}

/// The endings of the tree as one player sees them. His own fold ends the hand for him: what the
/// others do next no longer changes what he has lost.
struct LeafPlan {
    jobs: Vec<Job>,
    leaves: usize,
    /// Number of the node's values in the output, or `NO_LEAF`.
    leaf_of: Vec<u32>,
    /// For each group of equal hands of this player and each opponent, that opponent's weaker hands
    /// end at `.0` and the equal ones at `.1`.
    ranks: [Vec<(usize, usize)>; 2],
}

trait Real: Copy + Default + PartialEq + Send + Sync + Add<Output = Self> + Sub<Output = Self> + Mul<Output = Self> + AddAssign {
    fn of(v: f64) -> Self;
}
impl Real for f32 {
    #[inline(always)]
    fn of(v: f64) -> Self {
        v as f32
    }
}
impl Real for f64 {
    #[inline(always)]
    fn of(v: f64) -> Self {
        v
    }
}

/// Weights of one opponent's hands, by their two cards.
struct Side<T> {
    pair: [[T; CARDS]; CARDS],
    card: [T; CARDS],
    total: T,
}

impl<T: Real> Side<T> {
    fn new() -> Self {
        Self { pair: [[T::default(); CARDS]; CARDS], card: [T::default(); CARDS], total: T::default() }
    }

    #[inline(always)]
    fn add(&mut self, a: usize, b: usize, w: T) {
        self.pair[a][b] += w;
        self.pair[b][a] += w;
        self.card[a] += w;
        self.card[b] += w;
        self.total += w;
    }

    /// Weight of the hands that hold neither `a` nor `b`.
    #[inline(always)]
    fn without(&self, a: usize, b: usize) -> T {
        self.total - self.card[a] - self.card[b] + self.pair[a][b]
    }

    #[inline(always)]
    fn clear(&mut self) {
        *self = Self::new();
    }
}

/// Products of the two opponents' weights for the very same hand, by card.
struct Same<T> {
    card: [T; CARDS],
    total: T,
}

impl<T: Real> Same<T> {
    #[inline(always)]
    fn add(&mut self, a: usize, b: usize, v: T) {
        self.card[a] += v;
        self.card[b] += v;
        self.total += v;
    }

    #[inline(always)]
    fn clear(&mut self) {
        *self = Self { card: [T::default(); CARDS], total: T::default() };
    }
}

/// Sum of `x * y` over pairs of hands with no card in common, neither holding `a` or `b`.
///
/// All pairs, less those that share a card, card by card. A pair that is twice the same hand was
/// then taken off for both of its cards, so it is given back once.
#[inline(always)]
fn disjoint_pairs<T: Real>(x: &Side<T>, y: &Side<T>, same: &Same<T>, cards: usize, a: usize, b: usize) -> T {
    let (xa, xb, ya, yb) = (&x.pair[a], &x.pair[b], &y.pair[a], &y.pair[b]);
    let mut lanes = [T::default(); LANES];
    let mut c = 0;
    while c < cards {
        let part = |v: &[T; CARDS]| -> [T; LANES] { std::array::from_fn(|l| v[c + l]) };
        let (xs, x0, x1, ys, y0, y1) = (part(&x.card), part(xa), part(xb), part(&y.card), part(ya), part(yb));
        for l in 0..LANES {
            lanes[l] += (xs[l] - x0[l] - x1[l]) * (ys[l] - y0[l] - y1[l]);
        }
        c += LANES;
    }
    let mut sharing = T::default();
    for v in lanes {
        sharing += v;
    }
    let (xab, yab) = (xa[b], ya[b]);
    let own_cards = (x.card[a] - xab) * (y.card[a] - yab) + (x.card[b] - xab) * (y.card[b] - yab);
    let twice = same.total - same.card[a] - same.card[b] + xab * yab;
    x.without(a, b) * y.without(a, b) - (sharing - own_cards) + twice
}

/// `disjoint_pairs` over the few cards in `among`.
#[inline(always)]
fn disjoint_pairs_among<T: Real>(x: &Side<T>, y: &Side<T>, same: &Same<T>, among: &[usize], a: usize, b: usize) -> T {
    let mut sharing = T::default();
    for &c in among {
        if c != a && c != b {
            sharing += (x.card[c] - x.pair[a][c] - x.pair[b][c]) * (y.card[c] - y.pair[a][c] - y.pair[b][c]);
        }
    }
    let twice = same.total - same.card[a] - same.card[b] + x.pair[a][b] * y.pair[a][b];
    x.without(a, b) * y.without(a, b) - sharing + twice
}

struct Scratch<T> {
    x: Side<T>,
    y: Side<T>,
    same: Same<T>,
    tied_x: Side<T>,
    tied_y: Side<T>,
    tied_same: Same<T>,
    mass: Vec<T>,
}

impl<T: Real> Scratch<T> {
    fn new() -> Box<Self> {
        let same = || Same { card: [T::default(); CARDS], total: T::default() };
        Box::new(Self {
            x: Side::new(),
            y: Side::new(),
            same: same(),
            tied_x: Side::new(),
            tied_y: Side::new(),
            tied_same: same(),
            mass: Vec::new(),
        })
    }
}

/// The spot laid out for solving: the tree, the hands and who can win what at every ending.
pub struct Table {
    pub spot: Spot,
    pub nodes: Vec<Node>,
    hands: [Hands; PLAYERS],
    plans: [LeafPlan; PLAYERS],
    edges: [usize; PLAYERS],
    /// Cards that anybody can hold, rounded up to whole blocks of `LANES`.
    cards: usize,
    /// Total weight of the deals in which no two players share a card.
    deals: f64,
}

type Reach<'a, T> = [&'a [T]; PLAYERS];

impl Table {
    pub fn new(spot: Spot, sizes: &Sizes) -> Result<Self, String> {
        let board_mask = spot.board.iter().fold(0u64, |m, c| m | 1u64 << (c % 64));
        if spot.board.iter().any(|c| *c >= 52) || board_mask.count_ones() != 5 {
            return Err("the board needs five different cards".into());
        }
        let money = spot.stacks.iter().chain([&spot.rake_pct, &spot.rake_cap]);
        if !(spot.pot > 0.0 && spot.pot.is_finite()) || money.into_iter().any(|v| !(*v >= 0.0 && v.is_finite())) || spot.rake_pct > 1.0 {
            return Err("pot, stacks and rake must be real amounts".into());
        }
        if spot.still_in.iter().filter(|s| **s).count() < 2 {
            return Err("at least two players must still be in".into());
        }
        let nodes = build_tree(&spot, sizes);
        let mut listed: Vec<Vec<(u64, u8, u8, f64)>> = Vec::new();
        let mut used = 0u64;
        for range in &spot.ranges {
            let mut hands: Vec<(u64, u8, u8, f64)> = Vec::new();
            for &(a, b, w) in range {
                if a >= 52 || b >= 52 || a == b || !(w >= 0.0 && w.is_finite()) {
                    return Err(format!("not a hand: {a} {b} {w}"));
                }
                if w == 0.0 || (1u64 << a | 1u64 << b) & board_mask != 0 {
                    continue;
                }
                used |= 1u64 << a | 1u64 << b;
                let [c, d, e, f, g] = spot.board;
                hands.push((evaluate_seven_codes([a, b, c, d, e, f, g]), a.min(b), a.max(b), w));
            }
            hands.sort_by_key(|h| (h.0, h.1, h.2));
            if hands.windows(2).any(|w| (w[0].1, w[0].2) == (w[1].1, w[1].2)) {
                return Err("a hand is listed twice in one range".into());
            }
            if hands.is_empty() {
                return Err("a range has no hand left on this board".into());
            }
            listed.push(hands);
        }
        let number = |c: u8| (used & ((1u64 << c) - 1)).count_ones() as u8;
        let hands: [Hands; PLAYERS] = std::array::from_fn(|p| {
            let list = &listed[p];
            let sum: f64 = list.iter().map(|h| h.3).sum();
            let strength: Vec<u64> = list.iter().map(|h| h.0).collect();
            let mut ties = Vec::new();
            let mut from = 0;
            for same in strength.chunk_by(|a, b| a == b) {
                ties.push(from..from + same.len());
                from += same.len();
            }
            Hands {
                cards: list.iter().map(|h| (h.1, h.2)).collect(),
                c0: list.iter().map(|h| number(h.1)).collect(),
                c1: list.iter().map(|h| number(h.2)).collect(),
                strength,
                weight: list.iter().map(|h| h.3 / sum).collect(),
                ties,
            }
        });
        let mut edges = [0; PLAYERS];
        for n in nodes.iter().filter(|n| !n.kids.is_empty()) {
            edges[n.player] += n.kids.len();
        }
        let plans = std::array::from_fn(|p| plan_leaves(&spot, &nodes, &hands, p));
        let cards = (used.count_ones() as usize).next_multiple_of(LANES);
        let mut table = Self { spot, nodes, hands, plans, edges, cards, deals: 0.0 };
        let start: [&[f64]; PLAYERS] = std::array::from_fn(|p| &table.hands[p].weight[..]);
        let mass = table.disjoint_mass(0, start[1], start[2]);
        table.deals = mass.iter().zip(start[0]).map(|(m, w)| m * w).sum();
        if table.deals < 1e-12 {
            return Err("the three ranges always share a card".into());
        }
        Ok(table)
    }

    pub fn hand_count(&self, p: usize) -> usize {
        self.hands[p].cards.len()
    }

    /// The player's hands, in the order in which strategies and values are given.
    pub fn hands(&self, p: usize) -> &[(u8, u8)] {
        &self.hands[p].cards
    }

    /// Weight of the opposing pairs of hands that player `p`'s hands leave possible.
    fn disjoint_mass(&self, p: usize, x: &[f64], y: &[f64]) -> Vec<f64> {
        let mut s = Scratch::<f64>::new();
        load(&self.hands, opponents(p), x, y, &mut s);
        let me = &self.hands[p];
        (0..me.cards.len())
            .map(|i| disjoint_pairs(&s.x, &s.y, &s.same, self.cards, me.c0[i] as usize, me.c1[i] as usize).max(0.0))
            .collect()
    }

    /// Value of every ending to every hand of `p`, given how the opponents get there.
    fn leaf_values<T: Real>(&self, p: usize, reach: Reach<T>, out: &mut [T]) {
        let r = self.hand_count(p);
        let mut rest = out;
        let mut work: Vec<(&Job, &mut [T])> = Vec::with_capacity(self.plans[p].jobs.len());
        for job in &self.plans[p].jobs {
            let (mine, after) = rest.split_at_mut(job.entries.len() * r);
            work.push((job, mine));
            rest = after;
        }
        #[cfg(feature = "parallel")]
        work.into_par_iter().with_min_len(4).for_each_init(Scratch::new, |s, (job, out)| self.run_job(p, job, reach, s, out));
        #[cfg(not(feature = "parallel"))]
        {
            let mut s = Scratch::new();
            for (job, out) in work {
                self.run_job(p, job, reach, &mut s, out);
            }
        }
    }

    fn run_job<T: Real>(&self, p: usize, job: &Job, reach: Reach<T>, s: &mut Scratch<T>, out: &mut [T]) {
        #[cfg(target_arch = "x86_64")]
        if std::arch::is_x86_feature_detected!("avx2") {
            // SAFETY: the processor has just said that it knows these instructions.
            return unsafe { self.job_avx2(p, job, reach, s, out) };
        }
        self.job(p, job, reach, s, out);
    }

    /// `job`, compiled for wider registers. Same operations in the same order, so the same numbers.
    #[cfg(target_arch = "x86_64")]
    #[target_feature(enable = "avx2")]
    unsafe fn job_avx2<T: Real>(&self, p: usize, job: &Job, reach: Reach<T>, s: &mut Scratch<T>, out: &mut [T]) {
        self.job(p, job, reach, s, out);
    }

    #[inline(always)]
    fn job<T: Real>(&self, p: usize, job: &Job, reach: Reach<T>, s: &mut Scratch<T>, out: &mut [T]) {
        let me = &self.hands[p];
        let r = me.cards.len();
        let [q, u] = opponents(p);
        let (rq, ru) = (self.hands[q].cards.len(), self.hands[u].cards.len());
        let x = &reach[q][job.slots[0] * rq..][..rq];
        let y = &reach[u][job.slots[1] * ru..][..ru];
        s.mass.clear();
        s.mass.resize(r, T::default());
        if job.entries.iter().any(|e| e.flat != 0.0) {
            load(&self.hands, [q, u], x, y, s);
            for i in 0..r {
                s.mass[i] = disjoint_pairs(&s.x, &s.y, &s.same, self.cards, me.c0[i] as usize, me.c1[i] as usize);
            }
        }
        for ((entry, showdown), out) in job.entries.iter().zip(&job.showdown).zip(out.chunks_exact_mut(r)) {
            if *showdown {
                self.sweep(p, entry, x, y, s, out);
            } else {
                out.fill(T::default());
            }
            let flat = T::of(entry.flat);
            for (o, m) in out.iter_mut().zip(&s.mass) {
                *o += flat * *m;
            }
        }
    }

    /// The part of a showdown that depends on the cards.
    ///
    /// Count a weaker opposing hand as 1 and an equal one as a half: `h`. Against one opponent the
    /// share is the sum of `h`. Against two it is `h * h`, which gives a quarter where all three tie
    /// and a third is due, so those pairs are added again with a twelfth. Going up in strength, `h`
    /// only ever grows, and each hand reads its sums from `disjoint_pairs`.
    #[inline(always)]
    fn sweep<T: Real>(&self, p: usize, entry: &Entry, x: &[T], y: &[T], s: &mut Scratch<T>, out: &mut [T]) {
        let me = &self.hands[p];
        let first = usize::from(entry.duel_second);
        let who = opponents(p);
        // `x` is from here on the opponent of the side pot, if there is one.
        let (hx, hy) = (&self.hands[who[first]], &self.hands[who[1 - first]]);
        let (x, y) = if first == 0 { (x, y) } else { (y, x) };
        let (rank_x, rank_y) = (&self.plans[p].ranks[first], &self.plans[p].ranks[1 - first]);
        let (three, duel, half) = (T::of(entry.three), T::of(entry.duel), T::of(0.5));
        let has_three = entry.three != 0.0;
        let twelfth = T::of(entry.three / 12.0);
        let zero = T::default();

        s.x.clear();
        s.y.clear();
        s.same.clear();
        if entry.duel != 0.0 {
            for (j, w) in y.iter().enumerate().filter(|(_, w)| **w != zero) {
                s.y.add(hy.c0[j] as usize, hy.c1[j] as usize, duel * *w);
            }
        }
        macro_rules! raise_x {
            ($hands:expr, $by:expr) => {
                for j in $hands {
                    let w = x[j] * $by;
                    if w != zero {
                        let (a, b) = (hx.c0[j] as usize, hx.c1[j] as usize);
                        s.x.add(a, b, w);
                        s.same.add(a, b, w * s.y.pair[a][b]);
                    }
                }
            };
        }
        macro_rules! raise_y {
            ($hands:expr, $by:expr) => {
                if has_three {
                    for j in $hands {
                        let w = y[j] * $by;
                        if w != zero {
                            let (a, b) = (hy.c0[j] as usize, hy.c1[j] as usize);
                            s.y.add(a, b, w);
                            s.same.add(a, b, w * s.x.pair[a][b]);
                        }
                    }
                }
            };
        }
        let (mut done_x, mut done_y) = (0, 0);
        for (g, ties) in me.ties.iter().enumerate() {
            let ((below_x, upto_x), (below_y, upto_y)) = (rank_x[g], rank_y[g]);
            raise_x!(done_x..below_x, T::of(1.0));
            raise_y!(done_y..below_y, three);
            raise_x!(below_x..upto_x, half);
            raise_y!(below_y..upto_y, three * half);
            for i in ties.clone() {
                out[i] = disjoint_pairs(&s.x, &s.y, &s.same, self.cards, me.c0[i] as usize, me.c1[i] as usize);
            }
            if has_three && below_x < upto_x && below_y < upto_y {
                let (mut in_x, mut in_y) = (0u64, 0u64);
                for j in (below_x..upto_x).filter(|j| x[*j] != zero) {
                    let (a, b) = (hx.c0[j] as usize, hx.c1[j] as usize);
                    s.tied_x.add(a, b, x[j]);
                    in_x |= 1 << a | 1 << b;
                }
                for j in (below_y..upto_y).filter(|j| y[*j] != zero) {
                    let (a, b) = (hy.c0[j] as usize, hy.c1[j] as usize);
                    s.tied_y.add(a, b, y[j]);
                    s.tied_same.add(a, b, y[j] * s.tied_x.pair[a][b]);
                    in_y |= 1 << a | 1 << b;
                }
                if in_x != 0 && in_y != 0 {
                    let mut list = [0usize; CARDS];
                    let mut n = 0;
                    let mut both = in_x & in_y;
                    while both != 0 {
                        list[n] = both.trailing_zeros() as usize;
                        both &= both - 1;
                        n += 1;
                    }
                    for i in ties.clone() {
                        let (a, b) = (me.c0[i] as usize, me.c1[i] as usize);
                        let tied = if n <= 12 {
                            disjoint_pairs_among(&s.tied_x, &s.tied_y, &s.tied_same, &list[..n], a, b)
                        } else {
                            disjoint_pairs(&s.tied_x, &s.tied_y, &s.tied_same, self.cards, a, b)
                        };
                        out[i] += twelfth * tied;
                    }
                }
                for (side, cards) in [(&mut s.tied_x, in_x), (&mut s.tied_y, in_y)] {
                    let mut left = cards;
                    while left != 0 {
                        side.pair[left.trailing_zeros() as usize] = [zero; CARDS];
                        left &= left - 1;
                    }
                    side.card = [zero; CARDS];
                    side.total = zero;
                }
                s.tied_same.clear();
            }
            raise_x!(below_x..upto_x, half);
            raise_y!(below_y..upto_y, three * half);
            (done_x, done_y) = (upto_x, upto_y);
        }
    }

    /// `leaf_values` by listing every deal: slow, and simple enough to trust.
    pub fn plain_leaf_values(&self, p: usize, reach: [&[f64]; PLAYERS]) -> Vec<f64> {
        let r = self.hand_count(p);
        let mut out = vec![0.0; self.plans[p].leaves * r];
        let [q, u] = opponents(p);
        let mask = |h: &Hands, i: usize| 1u64 << h.cards[i].0 | 1u64 << h.cards[i].1;
        for (id, leaf) in self.plans[p].leaf_of.iter().enumerate().filter(|(_, l)| **l != NO_LEAF) {
            let node = &self.nodes[id];
            let ends_by_fold = node.folded[p] || !node.is_showdown();
            let (rake, _) = settled(&self.spot, node);
            let sure = if node.folded[p] {
                -node.invested[p]
            } else {
                self.spot.pot + node.invested.iter().sum::<f64>() - node.invested[p] - rake
            };
            for i in 0..r {
                let mut sum = 0.0;
                for j in 0..self.hand_count(q) {
                    let x = reach[q][node.slots[q] * self.hand_count(q) + j];
                    if x == 0.0 || mask(&self.hands[p], i) & mask(&self.hands[q], j) != 0 {
                        continue;
                    }
                    let taken = mask(&self.hands[p], i) | mask(&self.hands[q], j);
                    for k in 0..self.hand_count(u) {
                        let y = reach[u][node.slots[u] * self.hand_count(u) + k];
                        if y == 0.0 || taken & mask(&self.hands[u], k) != 0 {
                            continue;
                        }
                        sum += x * y * if ends_by_fold {
                            sure
                        } else {
                            let mut strength = [0; PLAYERS];
                            strength[p] = self.hands[p].strength[i];
                            strength[q] = self.hands[q].strength[j];
                            strength[u] = self.hands[u].strength[k];
                            showdown_payoffs(&self.spot, node, strength)[p]
                        };
                    }
                }
                out[*leaf as usize * r + i] = sum;
            }
        }
        out
    }

    /// `leaf_values` for one player, for comparing it with `plain_leaf_values`.
    pub fn fast_leaf_values(&self, p: usize, reach: [&[f64]; PLAYERS]) -> Vec<f64> {
        let mut out = vec![0.0; self.plans[p].leaves * self.hand_count(p)];
        self.leaf_values(p, reach, &mut out);
        out
    }

    /// Length of a player's reach: his starting range, then his range after each of his actions.
    pub fn reach_len(&self, p: usize) -> usize {
        (self.edges[p] + 1) * self.hand_count(p)
    }

    fn fill_reach<T: Real>(&self, p: usize, sigma: &[T], reach: &mut [T]) {
        let r = self.hand_count(p);
        for (o, w) in reach.iter_mut().zip(&self.hands[p].weight) {
            *o = T::of(*w);
        }
        for node in self.nodes.iter().filter(|n| n.player == p && !n.kids.is_empty()) {
            let (before, after) = reach.split_at_mut((node.first_edge + 1) * r);
            let here = &before[node.slots[p] * r..][..r];
            for a in 0..node.kids.len() {
                let play = &sigma[(node.first_edge + a) * r..][..r];
                for ((o, h), s) in after[a * r..][..r].iter_mut().zip(here).zip(play) {
                    *o = *h * *s;
                }
            }
        }
    }
}

#[inline(always)]
fn load<T: Real>(hands: &[Hands; PLAYERS], who: [usize; 2], x: &[T], y: &[T], s: &mut Scratch<T>) {
    s.x.clear();
    s.y.clear();
    s.same.clear();
    let (hx, hy) = (&hands[who[0]], &hands[who[1]]);
    for (j, w) in x.iter().enumerate().filter(|(_, w)| **w != T::default()) {
        s.x.add(hx.c0[j] as usize, hx.c1[j] as usize, *w);
    }
    for (j, w) in y.iter().enumerate().filter(|(_, w)| **w != T::default()) {
        let (a, b) = (hy.c0[j] as usize, hy.c1[j] as usize);
        s.y.add(a, b, *w);
        s.same.add(a, b, *w * s.x.pair[a][b]);
    }
}

fn plan_leaves(spot: &Spot, nodes: &[Node], hands: &[Hands; PLAYERS], p: usize) -> LeafPlan {
    let who = opponents(p);
    let mut found: Vec<([usize; 2], usize)> = Vec::new();
    let mut open = vec![0];
    while let Some(id) = open.pop() {
        let n = &nodes[id];
        if n.kids.is_empty() || n.folded[p] {
            found.push((who.map(|q| n.slots[q]), id));
        } else {
            open.extend(&n.kids);
        }
    }
    found.sort_unstable();
    let mut leaf_of = vec![NO_LEAF; nodes.len()];
    let mut jobs: Vec<Job> = Vec::new();
    for (leaf, (slots, id)) in found.iter().enumerate() {
        leaf_of[*id] = leaf as u32;
        if jobs.last().is_none_or(|j| j.slots != *slots) {
            jobs.push(Job { slots: *slots, entries: Vec::new(), showdown: Vec::new() });
        }
        let node = &nodes[*id];
        let entry = if node.folded[p] {
            Entry { flat: -node.invested[p], three: 0.0, duel: 0.0, duel_second: false }
        } else {
            entry_for(spot, node, p)
        };
        let job = jobs.last_mut().expect("just added");
        job.entries.push(entry);
        job.showdown.push(entry.three != 0.0 || entry.duel != 0.0);
    }
    let ranks = who.map(|q| {
        let theirs = &hands[q].strength;
        let place = |t: &Range<usize>| {
            let mine = hands[p].strength[t.start];
            (theirs.partition_point(|s| *s < mine), theirs.partition_point(|s| *s <= mine))
        };
        hands[p].ties.iter().map(place).collect()
    });
    LeafPlan { jobs, leaves: found.len(), leaf_of, ranks }
}

/// Where a solve begins. The first pass plays this; later passes learn away from it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Start {
    /// Every action alike.
    Even,
    /// Check and call everything.
    Passive,
    /// The biggest bet or raise, always.
    Aggressive,
    /// One action per hand, drawn from this seed.
    Random(u64),
}

/// How much initial regret a start other than `Even` carries, in pots: enough to steer the early passes, and
/// little enough to be unlearned.
const START_POTS: f64 = 1.0;

/// The average strategy and the ranges it leads to.
pub struct Average {
    /// By player: `[(first_edge + action) * hands + hand]`.
    sigma: [Vec<f64>; PLAYERS],
    reach: [Vec<f64>; PLAYERS],
}

/// How good a strategy is, in the money of the spot. Exact for the tree and ranges given.
#[derive(Clone, Copy, Debug)]
pub struct Measure {
    /// What each player makes on the river, counting the pot as won money. Adds up to the pot less the rake.
    pub value: [f64; PLAYERS],
    /// What each player alone could add by playing differently while the other two stay as they are.
    pub gain: [f64; PLAYERS],
    pub pot: f64,
}

impl Measure {
    /// The largest gain of a single player, in percent of the pot.
    pub fn worst_gain_pct(&self) -> f64 {
        self.gain.iter().fold(0.0f64, |m, g| m.max(*g)) / self.pot * 100.0
    }
}

pub struct RiverThreeSolver {
    pub table: Table,
    regrets: [Vec<f32>; PLAYERS],
    /// Sum over passes of pass weight times own reach times strategy.
    sums: [Vec<f32>; PLAYERS],
    sigma: [Vec<f32>; PLAYERS],
    reach: [Vec<f32>; PLAYERS],
    leaves: Vec<f32>,
    passes: u32,
}

impl RiverThreeSolver {
    pub fn new(spot: Spot, sizes: &Sizes, start: Start) -> Result<Self, String> {
        let table = Table::new(spot, sizes)?;
        let blank = |p: usize| vec![0.0f32; table.edges[p] * table.hand_count(p)];
        let most_leaves = (0..PLAYERS).map(|p| table.plans[p].leaves * table.hand_count(p)).max().unwrap_or(0);
        let mut solver = Self {
            regrets: std::array::from_fn(blank),
            sums: std::array::from_fn(blank),
            sigma: std::array::from_fn(blank),
            reach: std::array::from_fn(|p| vec![0.0; table.reach_len(p)]),
            leaves: vec![0.0; most_leaves],
            passes: 0,
            table,
        };
        solver.lean_towards(start);
        for p in 0..PLAYERS {
            solver.refresh(p);
        }
        Ok(solver)
    }

    fn lean_towards(&mut self, start: Start) {
        let push = (START_POTS * self.table.spot.pot * self.table.deals) as f32;
        let mut seed = if let Start::Random(s) = start { s ^ 0x9e37_79b9_7f4a_7c15 } else { 0 };
        for node in self.table.nodes.iter().filter(|n| !n.kids.is_empty()) {
            let (p, na) = (node.player, node.kids.len());
            let r = self.table.hand_count(p);
            let facing = self.table.nodes[node.kids[0]].folded[p];
            for i in 0..r {
                let a = match start {
                    Start::Even => return,
                    Start::Passive => usize::from(facing),
                    Start::Aggressive => na - 1,
                    Start::Random(_) => {
                        seed ^= seed << 13;
                        seed ^= seed >> 7;
                        seed ^= seed << 17;
                        (seed >> 33) as usize % na
                    }
                };
                self.regrets[p][(node.first_edge + a) * r + i] = push;
            }
        }
    }

    pub fn passes(&self) -> u32 {
        self.passes
    }

    /// Bytes held while solving, the working copies of `measure` not included.
    pub fn bytes(&self) -> usize {
        let stores = [&self.regrets, &self.sums, &self.sigma, &self.reach];
        let floats: usize = stores.iter().flat_map(|s| s.iter()).map(Vec::len).sum::<usize>() + self.leaves.len();
        floats * std::mem::size_of::<f32>()
    }

    /// Player `p`'s strategy from his regrets, and the ranges it leads to.
    fn refresh(&mut self, p: usize) {
        let r = self.table.hand_count(p);
        let mut room = vec![0.0f32; r];
        for node in self.table.nodes.iter().filter(|n| n.player == p && !n.kids.is_empty()) {
            let na = node.kids.len();
            let at = node.first_edge * r..(node.first_edge + na) * r;
            regret_match_f32(&self.regrets[p][at.clone()], na, r, &mut room, &mut self.sigma[p][at]);
        }
        self.table.fill_reach(p, &self.sigma[p], &mut self.reach[p]);
    }

    /// One pass: each player in turn learns against what the other two play now.
    pub fn step(&mut self) {
        self.passes += 1;
        let t = f64::from(self.passes);
        let kept = if self.passes == 1 { 1.0 } else { let k = (t - 1.0).powf(ALPHA); (k / (k + 1.0)) as f32 };
        let weight = (t * t) as f32;
        for p in 0..PLAYERS {
            let r = self.table.hand_count(p);
            let [a, b, c] = &self.reach;
            let used = self.table.plans[p].leaves * r;
            self.table.leaf_values(p, [&a[..], &b[..], &c[..]], &mut self.leaves[..used]);
            let mut learn = Learn {
                table: &self.table,
                p,
                r,
                leaves: &self.leaves,
                sigma: &self.sigma[p],
                regrets: &mut self.regrets[p],
                kept,
                buffers: Vec::new(),
            };
            let mut root = vec![0.0; r];
            learn.visit(0, 0, &mut root);
            for (s, w) in self.sums[p].iter_mut().zip(&self.reach[p][r..]) {
                *s += weight * *w;
            }
            self.refresh(p);
        }
    }

    /// Solves until no single player can gain more than `target_pct` percent of the pot, or
    /// `max_passes` are done. `on` hears of the passes so far, with the gain whenever it was
    /// measured, and says whether to go on.
    pub fn solve_until(&mut self, target_pct: f64, max_passes: u32, mut on: impl FnMut(u32, Option<f64>) -> bool) -> TurnStop {
        let mut check_at = 20.min(max_passes);
        while self.passes < max_passes {
            self.step();
            let mut gain = None;
            if self.passes >= check_at {
                let found = self.measure().worst_gain_pct();
                check_at = next_check(self.passes, found, target_pct).min(max_passes);
                if found <= target_pct {
                    on(self.passes, Some(found));
                    return TurnStop::Converged;
                }
                gain = Some(found);
            }
            if !on(self.passes, gain) {
                return TurnStop::Cancelled;
            }
        }
        TurnStop::MaxPasses
    }

    pub fn average(&self) -> Average {
        let sigma: [Vec<f64>; PLAYERS] = std::array::from_fn(|p| {
            let r = self.table.hand_count(p);
            let mut out = vec![0.0; self.sums[p].len()];
            for node in self.table.nodes.iter().filter(|n| n.player == p && !n.kids.is_empty()) {
                let na = node.kids.len();
                for i in 0..r {
                    let at = |a: usize| (node.first_edge + a) * r + i;
                    let sum: f64 = (0..na).map(|a| f64::from(self.sums[p][at(a)])).sum();
                    for a in 0..na {
                        out[at(a)] = if sum > 0.0 { f64::from(self.sums[p][at(a)]) / sum } else { 1.0 / na as f64 };
                    }
                }
            }
            out
        });
        let reach = std::array::from_fn(|p| {
            let mut out = vec![0.0; self.table.reach_len(p)];
            self.table.fill_reach(p, &sigma[p], &mut out);
            out
        });
        Average { sigma, reach }
    }

    pub fn measure(&self) -> Measure {
        self.table.measure(&self.average())
    }
}

impl Average {
    /// How often each action of `node` is taken by each hand: `[action * hands + hand]`.
    pub fn strategy(&self, table: &Table, node: usize) -> &[f64] {
        let n = &table.nodes[node];
        let r = table.hand_count(n.player);
        &self.sigma[n.player][n.first_edge * r..(n.first_edge + n.kids.len()) * r]
    }
}

impl Table {
    pub fn measure(&self, avg: &Average) -> Measure {
        let mut out = Measure { value: [0.0; PLAYERS], gain: [0.0; PLAYERS], pot: self.spot.pot };
        for p in 0..PLAYERS {
            let (plays, best) = self.root_values(avg, p);
            let mean = |v: &[f64]| v.iter().zip(&self.hands[p].weight).map(|(v, w)| v * w).sum::<f64>() / self.deals;
            out.value[p] = mean(&plays);
            out.gain[p] = (mean(&best) - out.value[p]).max(0.0);
        }
        out
    }

    /// Every hand's value to player `p`, summed over the deals it leaves possible: as he plays, and
    /// at his best against the other two.
    fn root_values(&self, avg: &Average, p: usize) -> (Vec<f64>, Vec<f64>) {
        let [a, b, c] = &avg.reach;
        let mut leaves = vec![0.0; self.plans[p].leaves * self.hand_count(p)];
        self.leaf_values(p, [&a[..], &b[..], &c[..]], &mut leaves);
        self.walk(&avg.sigma[p], p, &leaves, 0)
    }

    fn walk(&self, sigma: &[f64], p: usize, leaves: &[f64], id: usize) -> (Vec<f64>, Vec<f64>) {
        let r = self.hand_count(p);
        let leaf = self.plans[p].leaf_of[id];
        if leaf != NO_LEAF {
            let v = leaves[leaf as usize * r..][..r].to_vec();
            return (v.clone(), v);
        }
        let node = &self.nodes[id];
        let mine = node.player == p;
        let mut plays = vec![0.0; r];
        let mut best = vec![if mine { f64::NEG_INFINITY } else { 0.0 }; r];
        for (a, kid) in node.kids.iter().enumerate() {
            let (kp, kb) = self.walk(sigma, p, leaves, *kid);
            for i in 0..r {
                if mine {
                    plays[i] += sigma[(node.first_edge + a) * r + i] * kp[i];
                    best[i] = best[i].max(kb[i]);
                } else {
                    plays[i] += kp[i];
                    best[i] += kb[i];
                }
            }
        }
        (plays, best)
    }

    /// How often play gets to `node`, and how often each action is then taken there.
    pub fn node_play(&self, avg: &Average, node: usize) -> (f64, Vec<f64>) {
        let n = &self.nodes[node];
        let (p, who) = (n.player, opponents(n.player));
        let part = |q: usize, slot: usize| &avg.reach[q][slot * self.hand_count(q)..][..self.hand_count(q)];
        let mass = self.disjoint_mass(p, part(who[0], n.slots[who[0]]), part(who[1], n.slots[who[1]]));
        let sum = |slot: usize| part(p, slot).iter().zip(&mass).map(|(w, m)| w * m).sum::<f64>();
        let here = sum(n.slots[p]);
        let taken = (0..n.kids.len()).map(|a| if here > 0.0 { sum(n.first_edge + a + 1) / here } else { 0.0 }).collect();
        (here / self.deals, taken)
    }
}

/// Carries values up the tree for one player and updates his regrets on the way.
struct Learn<'a> {
    table: &'a Table,
    p: usize,
    r: usize,
    leaves: &'a [f32],
    sigma: &'a [f32],
    regrets: &'a mut [f32],
    kept: f32,
    buffers: Vec<Vec<f32>>,
}

impl Learn<'_> {
    fn visit(&mut self, id: usize, depth: usize, out: &mut [f32]) {
        let r = self.r;
        let table = self.table;
        let leaf = table.plans[self.p].leaf_of[id];
        if leaf != NO_LEAF {
            out.copy_from_slice(&self.leaves[leaf as usize * r..][..r]);
            return;
        }
        let node = &table.nodes[id];
        let na = node.kids.len();
        if self.buffers.len() <= depth {
            self.buffers.push(Vec::new());
        }
        let mut kids = std::mem::take(&mut self.buffers[depth]);
        kids.resize(kids.len().max(na * r), 0.0);
        out.fill(0.0);
        for (kid, v) in node.kids.iter().zip(kids.chunks_exact_mut(r)) {
            self.visit(*kid, depth + 1, v);
        }
        if node.player == self.p {
            let at = node.first_edge * r..(node.first_edge + na) * r;
            for (play, v) in self.sigma[at.clone()].chunks_exact(r).zip(kids.chunks_exact(r)) {
                for i in 0..r {
                    out[i] += play[i] * v[i];
                }
            }
            for (reg, v) in self.regrets[at].chunks_exact_mut(r).zip(kids.chunks_exact(r)) {
                for i in 0..r {
                    let faded = if reg[i] >= 0.0 { reg[i] * self.kept } else { reg[i] * NEG_DISCOUNT };
                    reg[i] = faded + (v[i] - out[i]);
                }
            }
        } else {
            for v in kids.chunks_exact(r).take(na) {
                for i in 0..r {
                    out[i] += v[i];
                }
            }
        }
        self.buffers[depth] = kids;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::river::RiverSolverCore;
    use crate::turn::build_street_tree;

    /// Cards from text such as "Kd9h".
    fn cards(text: &str) -> Vec<u8> {
        let at = |set: &str, c: char| set.find(c).expect("a card") as u8;
        let all: Vec<char> = text.chars().collect();
        all.chunks(2).map(|c| at("23456789TJQKA", c[0]) * 4 + at("cdhs", c[1])).collect()
    }

    fn board(text: &str) -> [u8; 5] {
        cards(text).try_into().expect("five cards")
    }

    fn range(hands: &[(&str, f64)]) -> Vec<(u8, u8, f64)> {
        hands.iter().map(|(h, w)| (cards(h)[0], cards(h)[1], *w)).collect()
    }

    struct Rng(u64);
    impl Rng {
        fn unit(&mut self) -> f64 {
            self.0 ^= self.0 << 13;
            self.0 ^= self.0 >> 7;
            self.0 ^= self.0 << 17;
            (self.0 >> 11) as f64 / (1u64 << 53) as f64
        }
    }

    /// About `n` random hands for each player, many of them held by several players.
    fn random_ranges(rng: &mut Rng, board: &[u8; 5], n: usize) -> [Vec<(u8, u8, f64)>; PLAYERS] {
        std::array::from_fn(|_| {
            let mut out = Vec::new();
            for a in 0..52u8 {
                for b in a + 1..52 {
                    if !board.contains(&a) && !board.contains(&b) && rng.unit() < n as f64 / 1081.0 {
                        out.push((a, b, 0.05 + rng.unit()));
                    }
                }
            }
            out
        })
    }

    fn spot(board: [u8; 5], ranges: [Vec<(u8, u8, f64)>; PLAYERS]) -> Spot {
        Spot { board, pot: 20.0, stacks: [60.0; 3], still_in: [true; 3], ranges, rake_pct: 0.0, rake_cap: 0.0 }
    }

    fn sizes(bets: &[f64], raises: &[f64], raise_cap: usize, all_in: bool) -> Sizes {
        Sizes { bets: bets.to_vec(), raises: raises.to_vec(), raise_cap, all_in }
    }

    /// Reach after a random strategy that never plays some actions.
    fn random_reach(table: &Table, rng: &mut Rng) -> [Vec<f64>; PLAYERS] {
        std::array::from_fn(|p| {
            let sigma: Vec<f64> = (0..table.edges[p] * table.hand_count(p))
                .map(|_| if rng.unit() < 0.2 { 0.0 } else { rng.unit() })
                .collect();
            let mut reach = vec![0.0; table.reach_len(p)];
            table.fill_reach(p, &sigma, &mut reach);
            reach
        })
    }

    #[test]
    fn fast_values_equal_every_deal_listed() {
        let mut rng = Rng(7);
        // Two pair and kickers, a straight everyone plays, a paired board, three of a suit.
        for (n, text) in ["2c7d9hJsKc", "TcJdQhKsAc", "8c8d8h3s3c", "2h7h9hJsKc"].into_iter().enumerate() {
            let b = board(text);
            let mut s = spot(b, random_ranges(&mut rng, &b, 70));
            s.stacks = [[30.0, 55.0, 12.0], [60.0; 3], [9.0, 25.0, 70.0], [40.0, 7.5, 40.0]][n];
            s.still_in[2] = n != 3;
            s.rake_pct = 0.05;
            s.rake_cap = [0.0, 1.5, 0.0, 3.0][n];
            let table = Table::new(s, &sizes(&[0.5], &[1.0], 1, true)).unwrap();
            let kinds: Vec<_> = table.plans.iter().flat_map(|p| &p.jobs).flat_map(|j| &j.entries).collect();
            if n == 0 || n == 2 {
                assert!(kinds.iter().any(|e| e.three != 0.0 && e.duel != 0.0), "side pots on {text}");
            }
            assert!(kinds.iter().any(|e| e.three == 0.0 && e.duel != 0.0), "two-player showdowns on {text}");
            let reach = random_reach(&table, &mut rng);
            let view: [&[f64]; 3] = std::array::from_fn(|p| &reach[p][..]);
            let single = reach.clone().map(|r| r.iter().map(|v| *v as f32).collect::<Vec<f32>>());
            for p in 0..PLAYERS {
                let plain = table.plain_leaf_values(p, view);
                let fast = table.fast_leaf_values(p, view);
                let mut rough = vec![0.0f32; fast.len()];
                table.leaf_values(p, [&single[0], &single[1], &single[2]], &mut rough);
                let scale = plain.iter().fold(0.0f64, |m, v| m.max(v.abs()));
                assert!(scale > 0.0 || !table.spot.still_in[p]);
                for i in 0..plain.len() {
                    assert!((plain[i] - fast[i]).abs() <= 1e-12 * scale, "{text} player {p} at {i}: {} {}", plain[i], fast[i]);
                    assert!((plain[i] - f64::from(rough[i])).abs() <= 3e-6 * scale, "single precision, {text} player {p}");
                }
            }
        }
    }

    #[test]
    #[cfg(target_arch = "x86_64")]
    fn wide_registers_change_no_number() {
        if !std::arch::is_x86_feature_detected!("avx2") {
            return;
        }
        let mut rng = Rng(11);
        let b = board("2c7d9hJsKc");
        let table = Table::new(spot(b, random_ranges(&mut rng, &b, 200)), &sizes(&[0.5], &[1.0], 1, true)).unwrap();
        let reach = random_reach(&table, &mut rng).map(|r| r.iter().map(|v| *v as f32).collect::<Vec<f32>>());
        let view: [&[f32]; 3] = std::array::from_fn(|p| &reach[p][..]);
        let mut s = Scratch::new();
        for job in &table.plans[1].jobs {
            let blank = vec![0.0f32; job.entries.len() * table.hand_count(1)];
            let (mut narrow, mut wide) = (blank.clone(), blank);
            table.job(1, job, view, &mut s, &mut narrow);
            unsafe { table.job_avx2(1, job, view, &mut s, &mut wide) };
            assert!(narrow == wide);
        }
    }

    #[test]
    fn side_pots_go_to_those_who_paid_for_them() {
        let hands = [range(&[("AhAd", 1.0)]), range(&[("QhQd", 1.0)]), range(&[("ThTd", 1.0)])];
        let s = Spot { stacks: [10.0, 30.0, 50.0], ..spot(board("2c7d9hJsKc"), hands) };
        let node = |invested, folded| Node { player: 0, invested, folded, kids: vec![], first_edge: 0, slots: [0; 3] };
        let all = node([10.0, 30.0, 30.0], [false; 3]);
        // Main pot 20 + 3 * 10 = 50, side pot 2 * 20 = 40.
        assert_eq!(showdown_payoffs(&s, &all, [3, 2, 1]), [40.0, 10.0, -30.0]);
        assert_eq!(showdown_payoffs(&s, &all, [1, 2, 2]), [-10.0, 15.0, 15.0]);
        assert_eq!(showdown_payoffs(&s, &all, [2, 1, 2]), [15.0, -30.0, 35.0]);
        assert_eq!(showdown_payoffs(&s, &all, [2, 2, 2]), [50.0 / 3.0 - 10.0, 50.0 / 3.0 - 10.0, 50.0 / 3.0 - 10.0]);
        // A folded player's money stays: 20 + 3 * 10 in the main pot, and his other 20 go with 20 of
        // the deepest player's to that player, whose last 20 were never called.
        let quit = node([10.0, 30.0, 50.0], [false, true, false]);
        assert_eq!(showdown_payoffs(&s, &quit, [2, 9, 1]), [40.0, -30.0, 10.0]);
    }

    #[test]
    fn a_pot_sized_bluff_works_out_as_on_paper() {
        // Player 0 has the best hand or nothing, player 1 beats only the bluffs, player 2 beats nobody.
        // A pot-sized all-in: half of the bluffs bet, player 1 calls half the time. The best hand makes
        // 1.5 pots, a bluff nothing.
        let hands = [range(&[("KdKh", 1.0), ("6d5d", 1.0)]), range(&[("AhKs", 1.0)]), range(&[("4h3h", 1.0)])];
        let s = Spot { stacks: [20.0; 3], ..spot(board("2c7d9hJsKc"), hands) };
        let mut solver = RiverThreeSolver::new(s, &sizes(&[], &[], 0, true), Start::Even).unwrap();
        for _ in 0..3000 {
            solver.step();
        }
        let m = solver.measure();
        assert!(m.worst_gain_pct() < 0.2, "{m:?}");
        for (v, due) in m.value.iter().zip([15.0, 5.0, 0.0]) {
            assert!((v - due).abs() < 0.05, "{m:?}");
        }
        let avg = solver.average();
        let root = avg.strategy(&solver.table, 0);
        assert_eq!(solver.table.hands(0)[0], (cards("5d")[0], cards("6d")[0]));
        assert!((root[2] - 0.5).abs() < 0.03 && root[3] > 0.99, "{root:?}");
        let bet = &solver.table.nodes[solver.table.nodes[0].kids[1]];
        assert_eq!(bet.player, 1);
        let answer = avg.strategy(&solver.table, solver.table.nodes[0].kids[1]);
        assert!((answer[1] - 0.5).abs() < 0.03, "{answer:?}");
    }

    #[test]
    fn a_board_that_everyone_plays_is_shared_in_three() {
        let mut rng = Rng(3);
        let b = board("TcJcQcKcAc");
        let mut s = spot(b, random_ranges(&mut rng, &b, 60));
        s.stacks = [0.0; 3];
        let m = RiverThreeSolver::new(s, &sizes(&[0.5], &[1.0], 1, true), Start::Even).unwrap().measure();
        for v in m.value {
            assert!((v - 20.0 / 3.0).abs() < 1e-9);
        }
    }

    #[test]
    fn no_money_appears_or_vanishes() {
        let mut rng = Rng(5);
        let b = board("8c8d4h3s2c");
        let ranges = random_ranges(&mut rng, &b, 90);
        // With this pot the cap is always reached, so the rake is 0.5 however the hand ends.
        for (rake_pct, rake_cap, left) in [(0.0, 0.0, 20.0), (0.05, 0.5, 19.5)] {
            let s = Spot { stacks: [35.0, 14.0, 60.0], rake_pct, rake_cap, ..spot(b, ranges.clone()) };
            let mut solver = RiverThreeSolver::new(s, &sizes(&[0.5], &[1.0], 1, true), Start::Random(4)).unwrap();
            for _ in 0..5 {
                let m = solver.measure();
                assert!((m.value.iter().sum::<f64>() - left).abs() < 1e-9, "{m:?}");
                solver.step();
            }
        }
    }

    /// `river.rs` on the first two players of `s`.
    fn two_player_core(s: &Spot, bets: &Sizes) -> RiverSolverCore {
        let [c, d, e, f, g] = s.board;
        let weight = |p: usize, a: u8, b: u8| s.ranges[p].iter().find(|h| (h.0, h.1) == (a, b)).map_or(0.0, |h| h.2);
        let mut list: Vec<(u64, u8, u8)> = Vec::new();
        for a in 0..52u8 {
            for b in a + 1..52 {
                if weight(0, a, b) + weight(1, a, b) > 0.0 {
                    list.push((evaluate_seven_codes([a, b, c, d, e, f, g]), a, b));
                }
            }
        }
        list.sort_unstable();
        let (mut starts, mut ends) = (vec![], vec![]);
        for (i, h) in list.iter().enumerate() {
            if i == 0 || list[i - 1].0 != h.0 {
                starts.push(i);
            }
            if i + 1 == list.len() || list[i + 1].0 != h.0 {
                ends.push(i + 1);
            }
        }
        let prior = |p: usize| list.iter().map(|h| weight(p, h.1, h.2)).collect::<Vec<f64>>();
        let (oop, ip) = (prior(0), prior(1));
        let mut z = 0.0;
        for (i, h) in list.iter().enumerate() {
            for (j, k) in list.iter().enumerate() {
                if h.1 != k.1 && h.1 != k.2 && h.2 != k.1 && h.2 != k.2 {
                    z += oop[i] * ip[j];
                }
            }
        }
        let nodes = build_street_tree(s.pot, s.stacks[0].min(s.stacks[1]), &bets.bets, &bets.raises, bets.raise_cap, bets.all_in);
        RiverSolverCore::new(
            s.pot, s.rake_pct, s.rake_cap, 1.5, 0.0, 2.0,
            list.iter().map(|h| h.1).collect(), list.iter().map(|h| h.2).collect(), list.iter().map(|h| h.0 as f64).collect(),
            oop, ip, starts, ends, z, nodes,
        )
    }

    /// Lines an equilibrium hardly ever takes must still get a reply no one could fault: a hand that
    /// beats everything the bettor started with never folds, and one that beats none of it never calls.
    #[test]
    fn replies_on_lines_nobody_takes_are_still_learned() {
        let mut faults = Vec::new();
        for (seed, text) in [(3, "8c8d4h3s2c"), (7, "JcQsKh3d2h"), (11, "Td8cJh5c4s"), (13, "As7d2c9h4s")] {
            let mut rng = Rng(seed);
            let s = Spot { stacks: [100.0; 3], ..spot(board(text), random_ranges(&mut rng, &board(text), 160)) };
            let mut core = two_player_core(&s, &sizes(&[0.33, 0.75], &[1.0], 2, true));
            core.step_iterations(150);
            for node in 0..core.nodes.len() {
                if core.nodes[node].is_terminal {
                    continue;
                }
                let (player, kids) = (core.nodes[node].player as usize, core.nodes[node].action_next.clone());
                // Terminal reason 0 is a fold; any other end after facing a bet is a showdown.
                let fold = kids.iter().position(|&k| core.nodes[k].is_terminal && core.nodes[k].terminal_reason == 0);
                let Some(fold) = fold else { continue };
                let call = kids.iter().position(|&k| core.nodes[k].is_terminal && core.nodes[k].terminal_reason != 0);
                let Some(call) = call else { continue };
                let strategy = core.avg_strategy_for_node(node);
                let r = core.r;
                let theirs = if player == 0 { &core.ip_prior } else { &core.oop_prior };
                let mine = if player == 0 { &core.oop_prior } else { &core.ip_prior };
                for i in 0..r {
                    if mine[i] == 0.0 {
                        continue;
                    }
                    let others: Vec<f64> = (0..r)
                        .filter(|&j| theirs[j] > 0.0 && [core.card0[j], core.card1[j]].iter().all(|c| *c != core.card0[i] && *c != core.card1[i]))
                        .map(|j| core.scores[j])
                        .collect();
                    let folds = strategy[fold * r + i];
                    let calls = strategy[call * r + i];
                    if folds > 0.05 && others.iter().all(|&o| o < core.scores[i]) {
                        faults.push((text, node, "folds a sure winner", folds));
                    }
                    if calls > 0.05 && others.iter().all(|&o| o > core.scores[i]) {
                        faults.push((text, node, "calls a sure loser", calls));
                    }
                }
            }
        }
        assert!(faults.is_empty(), "{} faults, first {:?}", faults.len(), &faults[..faults.len().min(5)]);
    }

    /// Two ranges that leave 2c and 3c alone, and a third player who holds just those.
    fn two_and_a_bystander(rake_pct: f64) -> Spot {
        let mut rng = Rng(21);
        let b = board("8c8d4hJsQc");
        let mut ranges = random_ranges(&mut rng, &b, 200);
        for r in &mut ranges {
            r.retain(|h| ![0, 4].contains(&h.0) && ![0, 4].contains(&h.1));
        }
        ranges[2] = range(&[("2c3c", 1.0)]);
        Spot { rake_pct, rake_cap: 2.0, stacks: [50.0; 3], ..spot(b, ranges) }
    }

    #[test]
    fn with_one_player_gone_it_is_the_two_player_solver() {
        let bets = sizes(&[0.33, 0.75], &[1.0], 2, true);
        let mut s = two_and_a_bystander(0.05);
        s.still_in[2] = false;
        let mut old = two_player_core(&s, &bets);
        let mut new = RiverThreeSolver::new(s, &bets, Start::Even).unwrap();
        assert_eq!(new.table.nodes.len(), old.nodes.len());
        for (a, b) in new.table.nodes.iter().zip(&old.nodes) {
            assert_eq!((a.invested[0], a.invested[1], &a.kids), (b.invest0, b.invest1, &b.action_next));
        }
        for passes in [1, 20, 200] {
            while new.passes() < passes {
                new.step();
                old.step_iterations(1);
            }
            let (m, two) = (new.measure(), old.compute_best_response());
            let close = |a: f64, b: f64| assert!((a - b).abs() < 1e-3, "after {passes}: {a} {b}");
            close(m.value[0], two.oop_ev_bb);
            close(m.value[1], two.ip_ev_bb);
            close(m.gain[0], two.oop_br_ev_bb - two.oop_ev_bb);
            close(m.gain[1], two.ip_br_ev_bb - two.ip_ev_bb);
            assert_eq!(m.value[2], 0.0);
        }
    }

    #[test]
    fn a_hopeless_third_player_changes_next_to_nothing() {
        let bets = sizes(&[0.75], &[1.0], 1, true);
        let s = two_and_a_bystander(0.0);
        let mut old = two_player_core(&s, &bets);
        old.step_iterations(600);
        let two = old.compute_best_response();
        let mut new = RiverThreeSolver::new(s, &bets, Start::Even).unwrap();
        while new.passes() < 600 {
            new.step();
        }
        let m = new.measure();
        assert!(m.worst_gain_pct() < 0.3 && two.exploitability_pct_pot < 0.3, "{m:?} {}", two.exploitability_pct_pot);
        // Within half a percent of the pot.
        assert!((m.value[0] - two.oop_ev_bb).abs() < 0.1 && (m.value[1] - two.ip_ev_bb).abs() < 0.1, "{m:?} {} {}", two.oop_ev_bb, two.ip_ev_bb);
        assert!(m.value[2].abs() < 0.1, "{m:?}");
    }

    #[test]
    fn more_passes_leave_less_to_gain_and_repeat_exactly() {
        let mut rng = Rng(33);
        let b = board("2h7h9hJsKc");
        let s = Spot { stacks: [60.0, 25.0, 60.0], ..spot(b, random_ranges(&mut rng, &b, 150)) };
        let run = |start| {
            let mut solver = RiverThreeSolver::new(s.clone(), &sizes(&[0.5], &[1.0], 1, true), start).unwrap();
            let mut gains = Vec::new();
            for passes in [10, 40, 160] {
                while solver.passes() < passes {
                    solver.step();
                }
                gains.push(solver.measure().worst_gain_pct());
            }
            (gains, solver.average().sigma)
        };
        let (gains, sigma) = run(Start::Even);
        assert!(gains[0] > 2.0 * gains[1] && gains[1] > 2.0 * gains[2] && gains[2] < 1.0, "{gains:?}");
        assert!((gains, sigma) == run(Start::Even));
        assert!(run(Start::Random(1)).0[2] < 1.5);
    }

    #[test]
    fn a_short_all_in_does_not_reopen_the_raising() {
        let mut rng = Rng(9);
        let b = board("2h7h9hJsKc");
        let s = Spot { stacks: [100.0, 12.0, 100.0], ..spot(b, random_ranges(&mut rng, &b, 20)) };
        let nodes = build_tree(&s, &sizes(&[0.5], &[1.0], 3, true));
        // Player 0 bets 10, player 1 is all in for 12, player 2 calls: player 0 may fold or call.
        let to = |id: usize, p: usize, amount: f64| *nodes[id].kids.iter().find(|k| nodes[**k].invested[p] == amount).unwrap();
        let answer = to(to(to(0, 0, 10.0), 1, 12.0), 2, 12.0);
        assert_eq!((nodes[answer].player, nodes[answer].kids.len()), (0, 2));
        // Player 2, who had not acted yet, may raise.
        assert!(nodes[to(to(0, 0, 10.0), 1, 12.0)].kids.len() > 2);
    }

    #[test]
    fn impossible_spots_are_refused() {
        let one = || range(&[("AhAd", 1.0)]);
        let ok = [one(), range(&[("QhQd", 1.0)]), range(&[("ThTd", 1.0)])];
        let b = board("2c7d9hJsKc");
        let none = sizes(&[], &[], 0, false);
        assert!(Table::new(spot(b, ok.clone()), &none).is_ok());
        assert!(Table::new(spot(b, [one(), one(), ok[2].clone()]), &none).is_err());
        assert!(Table::new(spot(board("2c2c9hJsKc"), ok.clone()), &none).is_err());
        assert!(Table::new(spot(board("2c7dAhJsKc"), ok.clone()), &none).is_err());
        assert!(Table::new(Spot { pot: 0.0, ..spot(b, ok.clone()) }, &none).is_err());
        assert!(Table::new(Spot { still_in: [true, false, false], ..spot(b, ok) }, &none).is_err());
    }
}
