//! Native Rust Turn->River DCFR solver core (`f64` turn street + `f32` river subtrees).
//! Zero external dependencies so it compiles cleanly to both native x86_64 and `wasm32-unknown-unknown`.

use crate::river::RiverNodeFlat;
use std::sync::Arc;

#[derive(Clone)]
pub struct RiverBranchSpec {
    pub river_card: u8,
    pub weight: f64,
    pub card0: Vec<u8>,
    pub card1: Vec<u8>,
    pub river_to_turn_idx: Vec<usize>,
    pub bucket_starts: Vec<usize>,
    pub bucket_ends: Vec<usize>,
    /// Optional exact suit-isomorphic twin permutations: each entry `perm` maps
    /// a canonical river combo's turn index `t0` to the twin river's corresponding
    /// turn index `perm[t0]`. Total branch weight is `weight * (1 + iso_perms.len())`.
    pub iso_perms: Vec<Vec<usize>>,
    /// Exact suit-isomorphic twin river card codes (same order as `iso_perms`).
    pub iso_cards: Vec<u8>,
    /// When set, the solve keeps one strategy per group of hands instead of one per hand.
    pub groups: Option<RiverGroups>,
}

/// River hands that differ only in suits that no longer matter, solved as one hand.
///
/// A group is one pair of card kinds: a rank, in the suit that can still make a flush or in any
/// other. Its hands have the same strength; what is averaged away is which of the other suits a
/// hand blocks. Exact values are always read hand by hand (`compute_best_response`).
#[derive(Clone)]
pub struct RiverGroups {
    /// Group of each hand of the branch.
    of_hand: Vec<u32>,
    kind0: Vec<u8>,
    kind1: Vec<u8>,
    /// Share of the opponent's hands holding a card of the first kind, of the second kind, and of
    /// his hands in the same group, that one hand of this group blocks.
    shares: Vec<[f64; 3]>,
    bucket_starts: Vec<usize>,
    bucket_ends: Vec<usize>,
}

impl RiverGroups {
    fn new(board: &[u8; 5], card0: &[u8], card1: &[u8], starts: &[usize], ends: &[usize]) -> Self {
        let flush_suit = (0..4u8).find(|s| board.iter().filter(|c| **c % 4 == *s).count() >= 3);
        let kind = |c: u8| (c / 4) * 4 + u8::from(Some(c % 4) == flush_suit);
        let mut held = [false; 52];
        for &c in card0.iter().chain(card1) {
            held[c as usize] = true;
        }
        let mut cards_of_kind = [0u32; 52];
        for c in (0..52u8).filter(|c| held[*c as usize]) {
            cards_of_kind[kind(c) as usize] += 1;
        }
        let mut out = Self {
            of_hand: vec![0; card0.len()],
            kind0: vec![],
            kind1: vec![],
            shares: vec![],
            bucket_starts: vec![],
            bucket_ends: vec![],
        };
        let mut hands_in: Vec<u32> = vec![];
        for (&start, &end) in starts.iter().zip(ends) {
            let first = out.kind0.len();
            for i in start..end {
                let (a, b) = (kind(card0[i]), kind(card1[i]));
                let (a, b) = (a.min(b), a.max(b));
                let known = (first..out.kind0.len()).find(|g| out.kind0[*g] == a && out.kind1[*g] == b);
                let g = known.unwrap_or_else(|| {
                    out.kind0.push(a);
                    out.kind1.push(b);
                    hands_in.push(0);
                    out.kind0.len() - 1
                });
                hands_in[g] += 1;
                out.of_hand[i] = g as u32;
            }
            out.bucket_starts.push(first);
            out.bucket_ends.push(out.kind0.len());
        }
        out.shares = (0..out.kind0.len())
            .map(|g| {
                let part = |k: u8| 1.0 / f64::from(cards_of_kind[k as usize]);
                [part(out.kind0[g]), part(out.kind1[g]), 1.0 / f64::from(hands_in[g])]
            })
            .collect();
        out
    }
}

/// The hands a river evaluation runs over: every hand of a branch, or its groups.
#[derive(Clone, Copy)]
struct RiverHands<'a> {
    card0: &'a [u8],
    card1: &'a [u8],
    shares: Option<&'a [[f64; 3]]>,
    bucket_starts: &'a [usize],
    bucket_ends: &'a [usize],
}

impl RiverHands<'_> {
    fn len(&self) -> usize {
        self.card0.len()
    }
}

impl RiverBranchSpec {
    fn hands(&self) -> RiverHands<'_> {
        RiverHands {
            card0: &self.card0,
            card1: &self.card1,
            shares: None,
            bucket_starts: &self.bucket_starts,
            bucket_ends: &self.bucket_ends,
        }
    }

    /// What strategies are kept for: the groups when there are any, else every hand.
    fn solved_hands(&self) -> RiverHands<'_> {
        match &self.groups {
            None => self.hands(),
            Some(g) => RiverHands {
                card0: &g.kind0,
                card1: &g.kind1,
                shares: Some(&g.shares),
                bucket_starts: &g.bucket_starts,
                bucket_ends: &g.bucket_ends,
            },
        }
    }

    /// Reach of each solved hand, from the reach of every turn hand.
    fn gather(&self, turn_reach: &[f64], out: &mut [f32]) {
        match &self.groups {
            None => {
                for (o, t) in out.iter_mut().zip(&self.river_to_turn_idx) {
                    *o = turn_reach[*t] as f32;
                }
            }
            Some(g) => {
                out[..g.kind0.len()].fill(0.0);
                for (k, t) in g.of_hand.iter().zip(&self.river_to_turn_idx) {
                    out[*k as usize] += turn_reach[*t] as f32;
                }
            }
        }
    }

    /// Adds the solved hands' values to the turn hands they stand for.
    fn scatter(&self, solved: &[f32], unit_ws: f64, out: &mut [f64]) {
        let Some(g) = &self.groups else { return scatter_branch_cfv(self, solved, unit_ws, out) };
        for (k, &t0) in g.of_hand.iter().zip(&self.river_to_turn_idx) {
            let v = f64::from(solved[*k as usize]) * unit_ws;
            out[t0] += v;
            for perm in &self.iso_perms {
                out[perm[t0]] += v;
            }
        }
    }

    #[inline]
    pub fn effective_weight(&self) -> f64 {
        self.weight * ((1 + self.iso_perms.len()) as f64)
    }
}

#[inline]
fn scatter_branch_cfv(b: &RiverBranchSpec, cfv_r: &[f32], unit_ws: f64, out_cfv: &mut [f64]) {
    for (i, &val) in cfv_r.iter().enumerate() {
        let v = (val as f64) * unit_ws;
        let t0 = b.river_to_turn_idx[i];
        out_cfv[t0] += v;
        for perm in &b.iso_perms {
            out_cfv[perm[t0]] += v;
        }
    }
}

struct RiverSubtreeState {
    pot_at_river: f64,
    commit: f64,
    /// River tree topology, shared by every river branch of one turn leaf.
    nodes: Arc<[RiverNodeFlat]>,
    regrets: Vec<Vec<f32>>,
    cum_strat: Vec<Vec<f32>>,
}

impl RiverSubtreeState {
    fn new(pot_at_river: f64, commit: f64, nodes: Arc<[RiverNodeFlat]>, r_branch: usize) -> Self {
        let n = nodes.len();
        let mut regrets = Vec::with_capacity(n);
        let mut cum_strat = Vec::with_capacity(n);
        for node in nodes.iter() {
            if node.is_terminal {
                regrets.push(Vec::new());
                cum_strat.push(Vec::new());
            } else {
                let len = node.action_next.len() * r_branch;
                regrets.push(vec![0.0f32; len]);
                cum_strat.push(vec![0.0f32; len]);
            }
        }
        Self { pot_at_river, commit, nodes, regrets, cum_strat }
    }
}

#[cfg(feature = "parallel")]
use rayon::prelude::*;

/// Most actions any river node may have (check/call/fold plus bet and raise sizes and all-in).
const MAX_RIVER_ACTIONS: usize = 16;

/// Working buffers for one depth of a river traversal. Reused across nodes, branches and
/// iterations, so a river subtree only stores its regrets and strategy sums.
#[derive(Default)]
struct LevelBufs {
    sigma: Vec<f32>,
    child: Vec<f32>,
    reach: Vec<f32>,
    inv_pos: Vec<f32>,
}

/// Reusable O(R) scratch for river terminal evaluation and traversal (one per thread).
struct RiverScratch {
    max_r: usize,
    card_sum: [f64; 52],
    lower_card: [f64; 52],
    bucket_card: [f64; 52],
    by_live_idx: Vec<f64>,
    #[cfg(feature = "parallel")]
    own_r: Vec<f32>,
    #[cfg(feature = "parallel")]
    opp_r: Vec<f32>,
    levels: Vec<LevelBufs>,
}

impl RiverScratch {
    fn new(max_r: usize) -> Self {
        Self {
            max_r,
            card_sum: [0.0; 52],
            lower_card: [0.0; 52],
            bucket_card: [0.0; 52],
            by_live_idx: vec![0.0; max_r],
            #[cfg(feature = "parallel")]
            own_r: vec![0.0; max_r],
            #[cfg(feature = "parallel")]
            opp_r: vec![0.0; max_r],
            levels: Vec::new(),
        }
    }

    /// Grows the buffers so branches of up to `max_r` combos fit.
    fn ensure(&mut self, max_r: usize) {
        if max_r > self.max_r {
            *self = Self::new(max_r);
        }
    }

    fn take_level(&mut self, depth: usize, na: usize) -> LevelBufs {
        while self.levels.len() <= depth {
            self.levels.push(LevelBufs::default());
        }
        let mut lv = std::mem::take(&mut self.levels[depth]);
        let wide = na * self.max_r;
        if lv.sigma.len() < wide {
            lv.sigma.resize(wide, 0.0);
            lv.child.resize(wide, 0.0);
        }
        if lv.reach.len() < self.max_r {
            lv.reach.resize(self.max_r, 0.0);
            lv.inv_pos.resize(self.max_r, 0.0);
        }
        lv
    }

    #[inline]
    fn put_level(&mut self, depth: usize, lv: LevelBufs) {
        self.levels[depth] = lv;
    }
}

/// Parameters of one DCFR iteration, shared by every node it visits.
#[derive(Clone, Copy)]
struct IterParams {
    pot_bb: f64,
    rake_pct: f64,
    rake_cap_bb: f64,
    oop_bubble_factor: f64,
    ip_bubble_factor: f64,
    traverser: u8,
    pos_disc: f32,
    neg_disc: f32,
    strat_weight: f32,
}

#[inline]
pub(crate) fn compute_rake_free(rake_pct: f64, rake_cap_bb: f64, total_pot: f64, has_action: bool) -> f64 {
    if rake_pct > 0.0 && has_action {
        let cap = if rake_cap_bb > 0.0 { rake_cap_bb } else { total_pot };
        (total_pot * rake_pct).min(cap)
    } else {
        0.0
    }
}

/// Unit-stride regret matching: `sigma[a*r + i]` from `reg[a*r + i]` (positive regrets normalised,
/// uniform where no regret is positive). Same arithmetic order as the per-combo form.
#[inline]
pub(crate) fn regret_match_f32(reg: &[f32], na: usize, r: usize, inv_pos: &mut [f32], sigma: &mut [f32]) {
    let ps = &mut inv_pos[..r];
    ps.fill(0.0);
    for a in 0..na {
        let ra = &reg[a * r..(a + 1) * r];
        for i in 0..r {
            let v = ra[i];
            if v > 0.0 {
                ps[i] += v;
            }
        }
    }
    for v in ps.iter_mut() {
        // Below the smallest normal number, one over it is infinite: too little to tell the actions apart.
        *v = if *v < f32::MIN_POSITIVE { -1.0 } else { 1.0f32 / *v };
    }
    let uniform = 1.0f32 / (na as f32);
    for a in 0..na {
        let ra = &reg[a * r..(a + 1) * r];
        let sa = &mut sigma[a * r..(a + 1) * r];
        for i in 0..r {
            let inv = ps[i];
            let v = ra[i];
            sa[i] = if inv < 0.0 { uniform } else if v > 0.0 { v * inv } else { 0.0 };
        }
    }
}

#[inline]
fn regret_match_f64(reg: &[f64], na: usize, r: usize, sig: &mut [f64]) {
    let uniform = 1.0 / (na as f64);
    for i in 0..r {
        let mut pos_sum = 0.0;
        for a in 0..na {
            let v = reg[a * r + i];
            if v > 0.0 {
                pos_sum += v;
            }
        }
        if pos_sum < f64::MIN_POSITIVE {
            for a in 0..na {
                sig[a * r + i] = uniform;
            }
        } else {
            let inv = 1.0 / pos_sum;
            for a in 0..na {
                let v = reg[a * r + i];
                sig[a * r + i] = if v > 0.0 { v * inv } else { 0.0 };
            }
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn eval_river_terminal(
    b: RiverHands,
    scratch: &mut RiverScratch,
    pot_bb: f64,
    rake_pct: f64,
    rake_cap_bb: f64,
    bubble_factor: f64,
    pot_at_river: f64,
    turn_commit: f64,
    node: &RiverNodeFlat,
    traverser: u8,
    opp_reach: &[f32],
    out_cfv: &mut [f32],
) {
    let eval = if b.shares.is_some() { eval_terminal::<true> } else { eval_terminal::<false> };
    eval(b, scratch, pot_bb, rake_pct, rake_cap_bb, bubble_factor, pot_at_river, turn_commit, node, traverser, opp_reach, out_cfv);
}

#[allow(clippy::too_many_arguments)]
fn eval_terminal<const GROUPED: bool>(
    b: RiverHands,
    scratch: &mut RiverScratch,
    pot_bb: f64,
    rake_pct: f64,
    rake_cap_bb: f64,
    bubble_factor: f64,
    pot_at_river: f64,
    turn_commit: f64,
    node: &RiverNodeFlat,
    traverser: u8,
    opp_reach: &[f32],
    out_cfv: &mut [f32],
) {
    let r = b.card0.len();
    scratch.card_sum = [0.0; 52];
    let mut total_x = 0.0f64;

    for j in 0..r {
        let x = opp_reach[j] as f64;
        scratch.by_live_idx[j] = x;
        if x == 0.0 {
            continue;
        }
        total_x += x;
        scratch.card_sum[b.card0[j] as usize] += x;
        scratch.card_sum[b.card1[j] as usize] += x;
    }

    // Opponent weight that shares a card with hand `i`: `by_card` holds a card's weight, `same` hand `i`'s own.
    let shares = b.shares.unwrap_or(&[]);
    let blocked = |by_card: &[f64; 52], same: f64, i: usize| -> f64 {
        let (a, c) = (by_card[b.card0[i] as usize], by_card[b.card1[i] as usize]);
        if GROUPED {
            let [sa, sc, ss] = shares[i];
            a * sa + c * sc - same * ss
        } else {
            a + c - same
        }
    };

    let total_pot = pot_at_river + node.invest0 + node.invest1;
    let is_fold = node.terminal_reason == 0;
    let rake_bb = compute_rake_free(
        rake_pct,
        rake_cap_bb,
        total_pot,
        !is_fold || turn_commit > 0.0 || node.invest0 > 0.0 || node.invest1 > 0.0,
    );

    if is_fold {
        let payoff = if node.player == 0 {
            if traverser == 0 {
                -(turn_commit + node.invest0) * bubble_factor
            } else {
                pot_bb + turn_commit + node.invest0 - rake_bb
            }
        } else if traverser == 0 {
            pot_bb + turn_commit + node.invest1 - rake_bb
        } else {
            -(turn_commit + node.invest1) * bubble_factor
        };
        for i in 0..r {
            let valid_opp = total_x - blocked(&scratch.card_sum, scratch.by_live_idx[i], i);
            out_cfv[i] = (payoff * valid_opp) as f32;
        }
        return;
    }

    let total_commit = turn_commit + node.invest0;
    let win_payoff = pot_bb + total_commit - rake_bb;
    let tie_payoff = (pot_bb - rake_bb) * 0.5;
    let lose_payoff = -total_commit * bubble_factor;

    scratch.lower_card = [0.0; 52];
    scratch.bucket_card = [0.0; 52];
    let mut lower_total = 0.0;

    for (&start, &end) in b.bucket_starts.iter().zip(b.bucket_ends) {
        let mut bucket_total = 0.0;
        for j in start..end {
            let x = scratch.by_live_idx[j];
            bucket_total += x;
            scratch.bucket_card[b.card0[j] as usize] += x;
            scratch.bucket_card[b.card1[j] as usize] += x;
        }

        for i in start..end {
            let same = scratch.by_live_idx[i];
            let valid_opp = total_x - blocked(&scratch.card_sum, same, i);
            let win_reach = lower_total - blocked(&scratch.lower_card, 0.0, i);
            let tie_reach = bucket_total - blocked(&scratch.bucket_card, same, i);
            let lose_reach = valid_opp - win_reach - tie_reach;
            out_cfv[i] = (win_reach * win_payoff + tie_reach * tie_payoff + lose_reach * lose_payoff) as f32;
        }

        lower_total += bucket_total;
        for j in start..end {
            let x = scratch.by_live_idx[j];
            for c in [b.card0[j] as usize, b.card1[j] as usize] {
                scratch.lower_card[c] += x;
                scratch.bucket_card[c] = 0.0;
            }
        }
    }
}

/// One DCFR traversal of a river subtree for one river branch. Used by the serial and the
/// parallel turn paths alike.
#[allow(clippy::too_many_arguments)]
fn traverse_river(
    b: RiverHands,
    sub: &mut RiverSubtreeState,
    scratch: &mut RiverScratch,
    prm: IterParams,
    r_node_id: usize,
    depth: usize,
    own_reach: &[f32],
    opp_reach: &[f32],
    out_cfv: &mut [f32],
) {
    if sub.nodes[r_node_id].is_terminal {
        let node = &sub.nodes[r_node_id];
        let bf = if prm.traverser == 0 { prm.oop_bubble_factor } else { prm.ip_bubble_factor };
        eval_river_terminal(
            b,
            scratch,
            prm.pot_bb,
            prm.rake_pct,
            prm.rake_cap_bb,
            bf,
            sub.pot_at_river,
            sub.commit,
            node,
            prm.traverser,
            opp_reach,
            out_cfv,
        );
        return;
    }

    let r = b.len();
    let (na, node_player, kids) = {
        let node = &sub.nodes[r_node_id];
        let na = node.action_next.len();
        assert!(na <= MAX_RIVER_ACTIONS, "river node has {na} actions");
        let mut kids = [0usize; MAX_RIVER_ACTIONS];
        kids[..na].copy_from_slice(&node.action_next);
        (na, node.player, kids)
    };

    let mut lv = scratch.take_level(depth, na);
    regret_match_f32(&sub.regrets[r_node_id], na, r, &mut lv.inv_pos, &mut lv.sigma);

    out_cfv[..r].fill(0.0);
    if node_player == prm.traverser {
        for a in 0..na {
            let base = a * r;
            {
                let cum = &mut sub.cum_strat[r_node_id];
                for i in 0..r {
                    let ow = own_reach[i] * lv.sigma[base + i];
                    lv.reach[i] = ow;
                    cum[base + i] += prm.strat_weight * ow;
                }
            }
            let LevelBufs { reach, child, .. } = &mut lv;
            traverse_river(b, sub, scratch, prm, kids[a], depth + 1, &reach[..r], opp_reach, &mut child[base..base + r]);
            for i in 0..r {
                out_cfv[i] += lv.sigma[base + i] * lv.child[base + i];
            }
        }
        let reg = &mut sub.regrets[r_node_id];
        for a in 0..na {
            let base = a * r;
            for i in 0..r {
                let prev = reg[base + i];
                let disc = if prev >= 0.0 { prev * prm.pos_disc } else { prev * prm.neg_disc };
                reg[base + i] = disc + (lv.child[base + i] - out_cfv[i]);
            }
        }
    } else {
        for a in 0..na {
            let base = a * r;
            // No zero-reach pruning: measured on 44 datagen spots it saved no time and doubled
            // exploitability, because the skipped subtree's strategy stops training.
            for j in 0..r {
                lv.reach[j] = opp_reach[j] * lv.sigma[base + j];
            }
            let LevelBufs { reach, child, .. } = &mut lv;
            traverse_river(b, sub, scratch, prm, kids[a], depth + 1, own_reach, &reach[..r], &mut child[..r]);
            for i in 0..r {
                out_cfv[i] += lv.child[i];
            }
        }
    }
    scratch.put_level(depth, lv);
}

/// The fixed money facts a river evaluation needs.
#[derive(Clone, Copy)]
struct Money {
    pot_bb: f64,
    rake_pct: f64,
    rake_cap_bb: f64,
    oop_bubble_factor: f64,
    ip_bubble_factor: f64,
}

thread_local! {
    static TL_SCRATCH: std::cell::RefCell<Option<RiverScratch>> = const { std::cell::RefCell::new(None) };
}

/// Runs `f` with this thread's scratch space, sized for `r` hands.
fn with_scratch<T>(r: usize, f: impl FnOnce(&mut RiverScratch) -> T) -> T {
    TL_SCRATCH.with(|cell| {
        let mut guard = cell.borrow_mut();
        let scratch = guard.get_or_insert_with(|| RiverScratch::new(r));
        scratch.ensure(r);
        f(scratch)
    })
}

/// One river subtree valued against the average strategy: with `best`, `player` answers with its
/// best response at its own nodes; otherwise both play the average. `of_hand` says whose strategy
/// each hand plays when strategies are kept per group.
#[allow(clippy::too_many_arguments)]
fn walk_average_river(
    b: RiverHands,
    of_hand: Option<&[u32]>,
    sub: &RiverSubtreeState,
    scratch: &mut RiverScratch,
    money: Money,
    r_node_id: usize,
    player: u8,
    opp_reach: &[f32],
    best: bool,
) -> Vec<f32> {
    let rb = b.len();
    let node = &sub.nodes[r_node_id];
    if node.is_terminal {
        let mut out = vec![0.0f32; rb];
        let bf = if player == 0 { money.oop_bubble_factor } else { money.ip_bubble_factor };
        eval_river_terminal(
            b,
            scratch,
            money.pot_bb,
            money.rake_pct,
            money.rake_cap_bb,
            bf,
            sub.pot_at_river,
            sub.commit,
            node,
            player,
            opp_reach,
            &mut out,
        );
        return out;
    }
    if best && node.player == player {
        let mut top = vec![f32::NEG_INFINITY; rb];
        for &child_id in &node.action_next {
            let child = walk_average_river(b, of_hand, sub, scratch, money, child_id, player, opp_reach, best);
            for i in 0..rb {
                if child[i] > top[i] {
                    top[i] = child[i];
                }
            }
        }
        return top;
    }
    let avg = TurnSolverCore::avg_river_strategy_for_node(sub, r_node_id, rb, of_hand);
    let mut sum = vec![0.0f32; rb];
    if node.player == player {
        for (a, &child_id) in node.action_next.iter().enumerate() {
            let base = a * rb;
            let child = walk_average_river(b, of_hand, sub, scratch, money, child_id, player, opp_reach, best);
            for i in 0..rb {
                sum[i] += avg[base + i] * child[i];
            }
        }
    } else {
        let mut next_opp = vec![0.0f32; rb];
        for (a, &child_id) in node.action_next.iter().enumerate() {
            let base = a * rb;
            for j in 0..rb {
                next_opp[j] = opp_reach[j] * avg[base + j];
            }
            let child = walk_average_river(b, of_hand, sub, scratch, money, child_id, player, &next_opp, best);
            for i in 0..rb {
                sum[i] += child[i];
            }
        }
    }
    sum
}

pub struct TurnSolverCore {
    pub r_turn: usize,
    pub pot_bb: f64,
    pub rake_pct: f64,
    pub rake_cap_bb: f64,
    pub oop_bubble_factor: f64,
    pub ip_bubble_factor: f64,
    pub alpha: f64,
    pub beta: f64,
    pub gamma: f64,
    pub turn_card0: Vec<u8>,
    pub turn_card1: Vec<u8>,
    pub oop_prior: Vec<f64>,
    pub ip_prior: Vec<f64>,
    pub turn_nodes: Vec<RiverNodeFlat>,
    pub branches: Vec<RiverBranchSpec>,
    pub total_river_weight: f64,

    // Turn-level state (f64)
    turn_regrets: Vec<Vec<f64>>,
    turn_cum_strat: Vec<Vec<f64>>,
    turn_sigma: Vec<Vec<f64>>,
    turn_action_cfvs: Vec<Vec<Vec<f64>>>,
    turn_next_reach: Vec<Vec<f64>>,
    turn_opp_child_cfv: Vec<Vec<f64>>,
    turn_locked_strat: Vec<Option<Vec<f64>>>,

    // Per (turn_leaf_id, branch_idx) river subtree state (f32)
    // Indexed by `turn_node_id`, empty unless `turn_node` is a showdown leaf with remaining stack.
    river_subtrees: Vec<Vec<RiverSubtreeState>>,

    /// Serial-path scratch (the parallel path keeps one per worker thread).
    scratch: RiverScratch,
    #[cfg(feature = "parallel")]
    max_r: usize,
    branch_own_r: Vec<f32>,
    branch_opp_r: Vec<f32>,
    branch_cfv_r: Vec<f32>,
    /// Per turn leaf: the river branches' outputs (`num_branches * max_r`) and their sum,
    /// filled by `solve_leaves` before a pass reads them.
    #[cfg(feature = "parallel")]
    leaf_pools: Vec<Vec<f32>>,
    #[cfg(feature = "parallel")]
    leaf_values: Vec<Vec<f64>>,
    /// True when the branches are exactly the 48 river cards (merged or not), so a turn fold's
    /// card removal has a closed form.
    full_river_cover: bool,
    /// Set while `estimate_exploitability` runs: values are read per group, not per hand.
    read_groups: bool,
        iteration: u32,
}

/// Why `solve_until` stopped.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TurnStop {
    Converged,
    MaxPasses,
    Cancelled,
}

/// Root summary of a turn solve: per-combo EVs (bb), range EVs (bb) and exploitability (bb).
#[derive(Clone, Debug)]
pub struct TurnRootReport {
    pub oop_combo_evs: Vec<f64>,
    pub ip_combo_evs: Vec<f64>,
    pub oop_ev_bb: f64,
    pub ip_ev_bb: f64,
    pub exploitability_bb: f64,
    /// Per-combo best-response EVs (bb) against the opponent's average strategy.
    pub oop_combo_br: Vec<f64>,
    pub ip_combo_br: Vec<f64>,
}

impl TurnSolverCore {
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        pot_bb: f64,
        rake_pct: f64,
        rake_cap_bb: f64,
        alpha: f64,
        beta: f64,
        gamma: f64,
        turn_card0: Vec<u8>,
        turn_card1: Vec<u8>,
        oop_prior: Vec<f64>,
        ip_prior: Vec<f64>,
        turn_nodes: Vec<RiverNodeFlat>,
        branches: Vec<RiverBranchSpec>,
        river_template_by_turn_leaf: Vec<Option<(f64, f64, Vec<RiverNodeFlat>)>>,
    ) -> Self {
        assert!(!branches.is_empty(), "TurnSolverCore requires at least one river branch");
        let r_turn = turn_card0.len();
        let n_turn = turn_nodes.len();
        let total_river_weight: f64 = branches.iter().map(|b| b.effective_weight()).sum::<f64>().max(1.0);

        let mut turn_regrets = Vec::with_capacity(n_turn);
        let mut turn_cum_strat = Vec::with_capacity(n_turn);
        let mut turn_sigma = Vec::with_capacity(n_turn);
        let mut turn_action_cfvs = Vec::with_capacity(n_turn);
        let mut turn_next_reach = Vec::with_capacity(n_turn);
        let mut turn_opp_child_cfv = Vec::with_capacity(n_turn);
        let mut river_subtrees = Vec::with_capacity(n_turn);

        for (id, node) in turn_nodes.iter().enumerate() {
            if node.is_terminal {
                turn_regrets.push(Vec::new());
                turn_cum_strat.push(Vec::new());
                turn_sigma.push(Vec::new());
                turn_action_cfvs.push(Vec::new());
                turn_next_reach.push(Vec::new());
                turn_opp_child_cfv.push(Vec::new());
            } else {
                let na = node.action_next.len();
                let len = na * r_turn;
                turn_regrets.push(vec![0.0; len]);
                turn_cum_strat.push(vec![0.0; len]);
                turn_sigma.push(vec![0.0; len]);
                turn_action_cfvs.push((0..na).map(|_| vec![0.0; r_turn]).collect());
                turn_next_reach.push(vec![0.0; r_turn]);
                turn_opp_child_cfv.push(vec![0.0; r_turn]);
            }

            if let Some(Some((pot_r, commit, r_nodes))) = river_template_by_turn_leaf.get(id) {
                let topology: Arc<[RiverNodeFlat]> = Arc::from(r_nodes.clone());
                let subs = branches
                    .iter()
                    .map(|b| RiverSubtreeState::new(*pot_r, *commit, Arc::clone(&topology), b.solved_hands().len()))
                    .collect();
                river_subtrees.push(subs);
            } else {
                river_subtrees.push(Vec::new());
            }
        }

        let max_r = branches
            .iter()
            .map(|b| b.card0.len())
            .max()
            .unwrap_or(r_turn)
            .max(r_turn);
        let river_cards: usize = branches.iter().map(|b| 1 + b.iso_perms.len()).sum();
        let full_river_cover = river_cards == 48 && branches.iter().all(|b| (b.weight - 1.0).abs() < 1e-12);
        #[cfg(feature = "parallel")]
        let leaf_count = river_subtrees.len();

        Self {
            r_turn,
            pot_bb,
            rake_pct,
            rake_cap_bb,
            oop_bubble_factor: 1.0,
            ip_bubble_factor: 1.0,
            alpha,
            beta,
            gamma,
            turn_card0,
            turn_card1,
            oop_prior,
            ip_prior,
            turn_nodes,
            branches,
            total_river_weight,
            turn_regrets,
            turn_cum_strat,
            turn_sigma,
            turn_action_cfvs,
            turn_next_reach,
            turn_opp_child_cfv,
            turn_locked_strat: vec![None; n_turn],
            river_subtrees,
            scratch: RiverScratch::new(max_r),
            #[cfg(feature = "parallel")]
            max_r,
            branch_own_r: vec![0.0; max_r],
            branch_opp_r: vec![0.0; max_r],
            branch_cfv_r: vec![0.0; max_r],
            #[cfg(feature = "parallel")]
            leaf_pools: vec![Vec::new(); leaf_count],
            #[cfg(feature = "parallel")]
            leaf_values: vec![Vec::new(); leaf_count],
            full_river_cover,
            read_groups: false,
            iteration: 0,
        }
    }

    pub fn iteration(&self) -> u32 {
        self.iteration
    }

    pub fn set_node_lock(&mut self, node_id: usize, locked_mat: Vec<f64>) {
        if node_id < self.turn_nodes.len() && !self.turn_nodes[node_id].is_terminal {
            let expected = self.turn_nodes[node_id].action_next.len() * self.r_turn;
            if locked_mat.len() == expected {
                self.turn_locked_strat[node_id] = Some(locked_mat);
            }
        }
    }

    /// Copies the average-strategy sums of `src`, a core solved over a subset of this core's
    /// combos (same turn tree, same river branches in the same order), into this core. Combos
    /// `src` lacks keep empty sums. Used by active-union solving: solve only the combos either
    /// player holds, then value the others by best response on the full core.
    pub fn import_average_strategy(&mut self, src: &TurnSolverCore) {
        assert_eq!(self.turn_nodes.len(), src.turn_nodes.len(), "turn trees differ");
        assert_eq!(self.branches.len(), src.branches.len(), "river branches differ");
        let pair = |a: u8, b: u8| (a.min(b) as usize) * 52 + a.max(b) as usize;
        let mut turn_idx = vec![usize::MAX; 52 * 52];
        for i in 0..self.r_turn {
            turn_idx[pair(self.turn_card0[i], self.turn_card1[i])] = i;
        }
        let map_turn: Vec<usize> = (0..src.r_turn)
            .map(|k| {
                let t = turn_idx[pair(src.turn_card0[k], src.turn_card1[k])];
                assert!(t != usize::MAX, "source combo missing from this core");
                t
            })
            .collect();
        let (r, rs) = (self.r_turn, src.r_turn);
        for n in 0..self.turn_nodes.len() {
            let dst = &mut self.turn_cum_strat[n];
            let sv = &src.turn_cum_strat[n];
            if dst.is_empty() {
                continue;
            }
            let na = dst.len() / r;
            assert_eq!(sv.len(), na * rs, "turn node {n} differs");
            for a in 0..na {
                for (k, &t) in map_turn.iter().enumerate() {
                    dst[a * r + t] = sv[a * rs + k];
                }
            }
        }
        for b_idx in 0..self.branches.len() {
            let bd = &self.branches[b_idx];
            let bs = &src.branches[b_idx];
            let mut river_idx = vec![usize::MAX; 52 * 52];
            for j in 0..bd.card0.len() {
                river_idx[pair(bd.card0[j], bd.card1[j])] = j;
            }
            let map_river: Vec<usize> = (0..bs.card0.len())
                .map(|k| {
                    let j = river_idx[pair(bs.card0[k], bs.card1[k])];
                    assert!(j != usize::MAX, "source river combo missing from branch {b_idx}");
                    j
                })
                .collect();
            let (rb, rbs) = (bd.card0.len(), bs.card0.len());
            for n in 0..self.turn_nodes.len() {
                if self.river_subtrees[n].is_empty() {
                    continue;
                }
                let dsub = &mut self.river_subtrees[n][b_idx];
                let ssub = &src.river_subtrees[n][b_idx];
                for (rn, dst) in dsub.cum_strat.iter_mut().enumerate() {
                    if dst.is_empty() {
                        continue;
                    }
                    let sv = &ssub.cum_strat[rn];
                    let na = dst.len() / rb;
                    assert_eq!(sv.len(), na * rbs, "river node {rn} differs");
                    for a in 0..na {
                        for (k, &j) in map_river.iter().enumerate() {
                            dst[a * rb + j] = sv[a * rbs + k];
                        }
                    }
                }
            }
        }
    }

    /// Runs a single external DCFR traversal of this Turn->River subtree from root node 0.
    /// Used by the 3-street Golden Exact Flop solver to compose Flop -> Turn -> River exactly.
    #[allow(clippy::too_many_arguments)]
    pub fn traverse_turn_step(
        &mut self,
        traverser: u8,
        own_reach: &[f64],
        opp_reach: &[f64],
        pos_disc: f64,
        neg_disc: f64,
        strat_weight: f64,
        out_cfv: &mut [f64],
    ) {
        self.pass(traverser, own_reach, opp_reach, pos_disc, neg_disc, strat_weight, out_cfv);
    }

    pub fn set_bubble_factors(&mut self, oop: f64, ip: f64) {
        self.oop_bubble_factor = if oop.is_finite() && oop >= 1.0 { oop } else { 1.0 };
        self.ip_bubble_factor = if ip.is_finite() && ip >= 1.0 { ip } else { 1.0 };
    }

    /// Evaluates the average strategy of this Turn->River subtree from root node 0.
    pub fn eval_avg_turn_root(&mut self, traverser: u8, opp_reach: &[f64]) -> Vec<f64> {
        self.eval_avg_turn(0, traverser, opp_reach)
    }


    #[allow(clippy::too_many_arguments)]
    fn eval_river_terminal_f32(
        &mut self,
        branch_idx: usize,
        pot_at_river: f64,
        turn_commit: f64,
        node: &RiverNodeFlat,
        traverser: u8,
        opp_reach: &[f32],
        out_cfv: &mut [f32],
    ) {
        let bf = if traverser == 0 { self.oop_bubble_factor } else { self.ip_bubble_factor };
        eval_river_terminal(
            self.branches[branch_idx].hands(),
            &mut self.scratch,
            self.pot_bb,
            self.rake_pct,
            self.rake_cap_bb,
            bf,
            pot_at_river,
            turn_commit,
            node,
            traverser,
            opp_reach,
            out_cfv,
        );
    }

    /// Turn fold payoff when the branches cover all 48 rivers: every disjoint opponent combo
    /// survives on 44 of the 48 rivers, so the card-removal sum has a closed form (exact, f64).
    fn turn_fold_closed_form(&self, node: &RiverNodeFlat, traverser: u8, opp_reach: &[f64], out_cfv: &mut [f64]) {
        let total_pot = self.pot_bb + node.invest0 + node.invest1;
        let rake_bb = compute_rake_free(self.rake_pct, self.rake_cap_bb, total_pot, node.invest0 > 0.0 || node.invest1 > 0.0);
        let bf = if traverser == 0 { self.oop_bubble_factor } else { self.ip_bubble_factor };
        let payoff = if node.player == 0 {
            if traverser == 0 { -node.invest0 * bf } else { self.pot_bb + node.invest0 - rake_bb }
        } else if traverser == 0 {
            self.pot_bb + node.invest1 - rake_bb
        } else {
            -node.invest1 * bf
        };
        let mut card_sum = [0.0f64; 52];
        let mut total = 0.0f64;
        for j in 0..self.r_turn {
            let x = opp_reach[j];
            if x == 0.0 {
                continue;
            }
            total += x;
            card_sum[self.turn_card0[j] as usize] += x;
            card_sum[self.turn_card1[j] as usize] += x;
        }
        let scale = payoff * (44.0 / 48.0);
        for i in 0..self.r_turn {
            let valid = total - card_sum[self.turn_card0[i] as usize] - card_sum[self.turn_card1[i] as usize] + opp_reach[i];
            out_cfv[i] = scale * valid;
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn traverse_turn(
        &mut self,
        node_id: usize,
        traverser: u8,
        own_reach: &[f64],
        opp_reach: &[f64],
        pos_disc: f64,
        neg_disc: f64,
        strat_weight: f64,
        out_cfv: &mut [f64],
    ) {
        let r = self.r_turn;
        if self.turn_nodes[node_id].is_terminal {
            let is_fold = self.turn_nodes[node_id].terminal_reason == 0;
            if is_fold {
                if self.full_river_cover {
                    let fold_node = self.turn_nodes[node_id].clone();
                    self.turn_fold_closed_form(&fold_node, traverser, opp_reach, out_cfv);
                    return;
                }
                // Partial river sets: route the fold through the branches so it carries the same
                // card-removal scaling as the showdown and river leaves.
                out_cfv.fill(0.0);
                let inv_w = 1.0 / self.total_river_weight;
                let num_branches = self.branches.len();
                let fold_node = self.turn_nodes[node_id].clone();
                let mut opp_r = std::mem::take(&mut self.branch_opp_r);
                let mut cfv_r = std::mem::take(&mut self.branch_cfv_r);
                for b_idx in 0..num_branches {
                    let rb = self.branches[b_idx].card0.len();
                    let weight_scale = self.branches[b_idx].weight * inv_w;
                    for i in 0..rb {
                        opp_r[i] = opp_reach[self.branches[b_idx].river_to_turn_idx[i]] as f32;
                    }
                    self.eval_river_terminal_f32(
                        b_idx,
                        self.pot_bb,
                        0.0,
                        &fold_node,
                        traverser,
                        &opp_r[..rb],
                        &mut cfv_r[..rb],
                    );
                    scatter_branch_cfv(&self.branches[b_idx], &cfv_r[..rb], weight_scale, out_cfv);
                }
                self.branch_opp_r = opp_r;
                self.branch_cfv_r = cfv_r;
                return;
            }

            // Showdown / river continuation leaf: accumulate weighted CFV across all river branches deterministically
            out_cfv.fill(0.0);
            let inv_w = 1.0 / self.total_river_weight;
            let num_branches = self.branches.len();
            let has_subtrees = !self.river_subtrees[node_id].is_empty();
            let commit = self.turn_nodes[node_id].invest0;
            let showdown_dummy = RiverNodeFlat {
                is_terminal: true,
                player: 0,
                terminal_reason: 1,
                invest0: 0.0,
                invest1: 0.0,
                action_next: Vec::new(),
            };

            let prm = IterParams {
                pot_bb: self.pot_bb,
                rake_pct: self.rake_pct,
                rake_cap_bb: self.rake_cap_bb,
                oop_bubble_factor: self.oop_bubble_factor,
                ip_bubble_factor: self.ip_bubble_factor,
                traverser,
                pos_disc: pos_disc as f32,
                neg_disc: neg_disc as f32,
                strat_weight: strat_weight as f32,
            };

            // Already worked out by `solve_leaves` for this pass.
            #[cfg(feature = "parallel")]
            if num_branches > 1 {
                out_cfv.copy_from_slice(&self.leaf_values[node_id]);
                return;
            }

            let mut own_r = std::mem::take(&mut self.branch_own_r);
            let mut opp_r = std::mem::take(&mut self.branch_opp_r);
            let mut cfv_r = std::mem::take(&mut self.branch_cfv_r);
            for b_idx in 0..num_branches {
                let b = &self.branches[b_idx];
                let weight_scale = b.weight * inv_w;
                let hands = b.solved_hands();
                let rb = hands.len();
                b.gather(own_reach, &mut own_r);
                b.gather(opp_reach, &mut opp_r);
                if has_subtrees {
                    traverse_river(
                        hands,
                        &mut self.river_subtrees[node_id][b_idx],
                        &mut self.scratch,
                        prm,
                        0,
                        0,
                        &own_r[..rb],
                        &opp_r[..rb],
                        &mut cfv_r[..rb],
                    );
                } else {
                    let bf = if traverser == 0 { self.oop_bubble_factor } else { self.ip_bubble_factor };
                    eval_river_terminal(
                        hands,
                        &mut self.scratch,
                        self.pot_bb,
                        self.rake_pct,
                        self.rake_cap_bb,
                        bf,
                        self.pot_bb + commit * 2.0,
                        commit,
                        &showdown_dummy,
                        traverser,
                        &opp_r[..rb],
                        &mut cfv_r[..rb],
                    );
                }
                self.branches[b_idx].scatter(&cfv_r[..rb], weight_scale, out_cfv);
            }
            self.branch_own_r = own_r;
            self.branch_opp_r = opp_r;
            self.branch_cfv_r = cfv_r;
            return;
        }

        let na = self.turn_nodes[node_id].action_next.len();
        let node_player = self.turn_nodes[node_id].player;
        let is_locked = self.turn_locked_strat[node_id].is_some();
        if let Some(ref locked) = self.turn_locked_strat[node_id] {
            self.turn_sigma[node_id].copy_from_slice(locked);
        } else {
            regret_match_f64(&self.turn_regrets[node_id], na, r, &mut self.turn_sigma[node_id]);
        }

        if node_player == traverser {
            out_cfv.fill(0.0);
            for a in 0..na {
                let base = a * r;
                let mut next_own = std::mem::take(&mut self.turn_next_reach[node_id]);
                for i in 0..r {
                    let s = self.turn_sigma[node_id][base + i];
                    let ow = own_reach[i] * s;
                    next_own[i] = ow;
                    self.turn_cum_strat[node_id][base + i] += strat_weight * ow;
                }
                let child_id = self.turn_nodes[node_id].action_next[a];
                let mut child_cfv = std::mem::take(&mut self.turn_action_cfvs[node_id][a]);
                self.traverse_turn(child_id, traverser, &next_own, opp_reach, pos_disc, neg_disc, strat_weight, &mut child_cfv);
                for i in 0..r {
                    out_cfv[i] += self.turn_sigma[node_id][base + i] * child_cfv[i];
                }
                self.turn_action_cfvs[node_id][a] = child_cfv;
                self.turn_next_reach[node_id] = next_own;
            }
            if !is_locked {
                for a in 0..na {
                    let base = a * r;
                    let child_cfv = &self.turn_action_cfvs[node_id][a];
                    let reg = &mut self.turn_regrets[node_id];
                    for i in 0..r {
                        let prev = reg[base + i];
                        let disc = if prev >= 0.0 { prev * pos_disc } else { prev * neg_disc };
                        reg[base + i] = disc + (child_cfv[i] - out_cfv[i]);
                    }
                }
            }
        } else {
            out_cfv.fill(0.0);
            for a in 0..na {
                let base = a * r;
                let mut next_opp = std::mem::take(&mut self.turn_next_reach[node_id]);
                for j in 0..r {
                    next_opp[j] = opp_reach[j] * self.turn_sigma[node_id][base + j];
                }
                let child_id = self.turn_nodes[node_id].action_next[a];
                let mut child_cfv = std::mem::take(&mut self.turn_opp_child_cfv[node_id]);
                self.traverse_turn(child_id, traverser, own_reach, &next_opp, pos_disc, neg_disc, strat_weight, &mut child_cfv);
                for i in 0..r {
                    out_cfv[i] += child_cfv[i];
                }
                self.turn_opp_child_cfv[node_id] = child_cfv;
                self.turn_next_reach[node_id] = next_opp;
            }
        }
    }

    /// The reach of both players at every turn leaf that leads to a river, for one pass. A pass
    /// reads each node's strategy before it changes that node's regrets, so these are exactly the
    /// reaches the pass itself would compute.
    #[cfg(feature = "parallel")]
    fn collect_leaf_reaches(
        &mut self,
        node_id: usize,
        traverser: u8,
        own_reach: &[f64],
        opp_reach: &[f64],
        out: &mut [Option<(Vec<f64>, Vec<f64>)>],
    ) {
        let node = &self.turn_nodes[node_id];
        if node.is_terminal {
            if node.terminal_reason != 0 {
                out[node_id] = Some((own_reach.to_vec(), opp_reach.to_vec()));
            }
            return;
        }
        let r = self.r_turn;
        let (player, children) = (node.player, node.action_next.clone());
        if let Some(ref locked) = self.turn_locked_strat[node_id] {
            self.turn_sigma[node_id].copy_from_slice(locked);
        } else {
            regret_match_f64(&self.turn_regrets[node_id], children.len(), r, &mut self.turn_sigma[node_id]);
        }
        for (a, child) in children.into_iter().enumerate() {
            let acting = if player == traverser { own_reach } else { opp_reach };
            let next: Vec<f64> = (0..r).map(|i| acting[i] * self.turn_sigma[node_id][a * r + i]).collect();
            if player == traverser {
                self.collect_leaf_reaches(child, traverser, &next, opp_reach, out);
            } else {
                self.collect_leaf_reaches(child, traverser, own_reach, &next, out);
            }
        }
    }

    /// Runs this pass's river traversals for every turn leaf at once. Waiting for one leaf before
    /// starting the next left most cores idle at the end of each.
    #[cfg(feature = "parallel")]
    fn solve_leaves(&mut self, own_reach: &[f64], opp_reach: &[f64], prm: IterParams) {
        if self.branches.len() <= 1 {
            return;
        }
        let mut reaches = vec![None; self.turn_nodes.len()];
        self.collect_leaf_reaches(0, prm.traverser, own_reach, opp_reach, &mut reaches);
        let branches = &self.branches;
        let max_r = self.max_r;
        let r_turn = self.r_turn;
        let inv_w = 1.0 / self.total_river_weight;
        let nodes = &self.turn_nodes;
        self.river_subtrees
            .par_iter_mut()
            .zip(self.leaf_pools.par_iter_mut())
            .zip(self.leaf_values.par_iter_mut())
            .zip(reaches.par_iter())
            .enumerate()
            .for_each(|(node_id, (((subs, pool), values), reach))| {
                let Some((own_reach, opp_reach)) = reach else { return };
                let node = &nodes[node_id];
                pool.resize(branches.len() * max_r, 0.0);
                let run = |b: &RiverBranchSpec, sub: Option<&mut RiverSubtreeState>, out: &mut [f32]| {
                    with_scratch(max_r, |scratch| {
                        let hands = b.solved_hands();
                        let rb = hands.len();
                        let mut own = std::mem::take(&mut scratch.own_r);
                        let mut opp = std::mem::take(&mut scratch.opp_r);
                        b.gather(opp_reach, &mut opp);
                        if let Some(sub) = sub {
                            b.gather(own_reach, &mut own);
                            traverse_river(hands, sub, scratch, prm, 0, 0, &own[..rb], &opp[..rb], &mut out[..rb]);
                        } else {
                            // Everything is in: only the river card is left to come.
                            let showdown = RiverNodeFlat { invest0: 0.0, invest1: 0.0, ..node.clone() };
                            let bf = if prm.traverser == 0 { prm.oop_bubble_factor } else { prm.ip_bubble_factor };
                            eval_river_terminal(
                                hands,
                                scratch,
                                prm.pot_bb,
                                prm.rake_pct,
                                prm.rake_cap_bb,
                                bf,
                                prm.pot_bb + node.invest0 * 2.0,
                                node.invest0,
                                &showdown,
                                prm.traverser,
                                &opp[..rb],
                                &mut out[..rb],
                            );
                        }
                        scratch.own_r = own;
                        scratch.opp_r = opp;
                    });
                };
                if subs.is_empty() {
                    pool.par_chunks_mut(max_r).zip(branches).with_min_len(8).for_each(|(out, b)| run(b, None, out));
                } else {
                    subs.par_iter_mut()
                        .zip(pool.par_chunks_mut(max_r))
                        .zip(branches)
                        .for_each(|((sub, out), b)| run(b, Some(sub), out));
                }
                values.clear();
                values.resize(r_turn, 0.0);
                for (b, out) in branches.iter().zip(pool.chunks(max_r)) {
                    b.scatter(&out[..b.solved_hands().len()], b.weight * inv_w, values);
                }
            });
    }

    /// One DCFR pass for `traverser` over the whole turn and river tree.
    #[allow(clippy::too_many_arguments)]
    fn pass(
        &mut self,
        traverser: u8,
        own_reach: &[f64],
        opp_reach: &[f64],
        pos_disc: f64,
        neg_disc: f64,
        strat_weight: f64,
        out_cfv: &mut [f64],
    ) {
        #[cfg(feature = "parallel")]
        self.solve_leaves(
            own_reach,
            opp_reach,
            IterParams {
                pot_bb: self.pot_bb,
                rake_pct: self.rake_pct,
                rake_cap_bb: self.rake_cap_bb,
                oop_bubble_factor: self.oop_bubble_factor,
                ip_bubble_factor: self.ip_bubble_factor,
                traverser,
                pos_disc: pos_disc as f32,
                neg_disc: neg_disc as f32,
                strat_weight: strat_weight as f32,
            },
        );
        self.traverse_turn(0, traverser, own_reach, opp_reach, pos_disc, neg_disc, strat_weight, out_cfv);
    }

    pub fn step_iterations(&mut self, count: u32) {
        let unit = vec![1.0; self.r_turn];
        let oop_p = self.oop_prior.clone();
        let ip_p = self.ip_prior.clone();
        let mut root_cfv = vec![0.0; self.r_turn];

        for _ in 0..count {
            self.iteration += 1;
            let t = self.iteration as f64;
            let pos_disc = if self.iteration == 1 {
                1.0
            } else {
                let tm1_a = (t - 1.0).powf(self.alpha);
                tm1_a / (tm1_a + 1.0)
            };
            let neg_disc = if self.iteration == 1 {
                1.0
            } else if self.beta == 0.0 {
                0.5
            } else {
                let tm1_b = (t - 1.0).powf(self.beta);
                tm1_b / (tm1_b + 1.0)
            };
            // Telescoped DCFR average-strategy weight (`t^gamma`), equivalent to discounting
            // `cum_strat` by `(t/(t+1))^gamma` each iteration.
            let strat_weight = t.powf(self.gamma);

            self.pass(0, &unit, &ip_p, pos_disc, neg_disc, strat_weight, &mut root_cfv);
            self.pass(1, &unit, &oop_p, pos_disc, neg_disc, strat_weight, &mut root_cfv);
        }
    }

    /// Solves until the exact loss is at most `target_bb` or `max_passes` are done. `on` hears of the
    /// passes so far, with the loss in bb whenever it was checked, and says whether to go on.
    pub fn solve_until(
        &mut self,
        target_bb: f64,
        max_passes: u32,
        mut on: impl FnMut(u32, Option<f64>) -> bool,
    ) -> TurnStop {
        let grouped = self.branches.iter().any(|b| b.groups.is_some());
        let (mut goal, mut confirmed) = (target_bb, !grouped);
        let mut check_at = 20.min(max_passes);
        while self.iteration < max_passes {
            self.step_iterations((check_at - self.iteration).min(5));
            let mut loss = None;
            if self.iteration >= check_at {
                let mut found = self.estimate_exploitability();
                let mut done = found <= goal;
                if done && !confirmed {
                    // The estimate cannot see what grouping costs: aim lower by that much, once.
                    let exact = self.compute_best_response().2;
                    done = exact <= target_bb;
                    goal = (target_bb - (exact - found)).max(target_bb * 0.5);
                    confirmed = true;
                    found = exact;
                }
                check_at = next_check(self.iteration, found, goal).min(max_passes);
                if done {
                    on(self.iteration, Some(found));
                    return TurnStop::Converged;
                }
                loss = Some(found);
            }
            if !on(self.iteration, loss) {
                return TurnStop::Cancelled;
            }
        }
        TurnStop::MaxPasses
    }

    pub fn avg_turn_strategy_for_node(&self, node_id: usize) -> Vec<f64> {
        let node = &self.turn_nodes[node_id];
        if node.is_terminal {
            return Vec::new();
        }
        if let Some(ref locked) = self.turn_locked_strat[node_id] {
            return locked.clone();
        }
        let r = self.r_turn;
        let na = node.action_next.len();
        let cum = &self.turn_cum_strat[node_id];
        let mut avg = vec![0.0; na * r];
        let uniform = 1.0 / (na as f64);
        for i in 0..r {
            let mut sum = 0.0;
            for a in 0..na { sum += cum[a * r + i]; }
            if sum < f64::MIN_POSITIVE {
                for a in 0..na { avg[a * r + i] = uniform; }
            } else {
                let inv = 1.0 / sum;
                for a in 0..na { avg[a * r + i] = cum[a * r + i] * inv; }
            }
        }
        avg
    }

    fn avg_river_strategy_for_node(sub: &RiverSubtreeState, r_node_id: usize, hands: usize, of_hand: Option<&[u32]>) -> Vec<f32> {
        let na = sub.nodes[r_node_id].action_next.len();
        let cum = &sub.cum_strat[r_node_id];
        let kept = cum.len() / na;
        let mut avg = vec![0.0f32; na * hands];
        let uniform = 1.0f32 / (na as f32);
        for i in 0..hands {
            let k = of_hand.map_or(i, |g| g[i] as usize);
            let sum: f32 = (0..na).map(|a| cum[a * kept + k]).sum();
            let inv = if sum < f32::MIN_POSITIVE { 0.0 } else { 1.0 / sum };
            for a in 0..na {
                avg[a * hands + i] = if inv == 0.0 { uniform } else { cum[a * kept + k] * inv };
            }
        }
        avg
    }

    /// A turn leaf's value under the average strategy: every river branch is worked out on its
    /// own (side by side when the build allows), then added up in branch order.
    fn scatter_leaf_values(
        &self,
        node_id: usize,
        node: &RiverNodeFlat,
        player: u8,
        opp_reach: &[f64],
        best: bool,
        out: &mut [f64],
    ) {
        let is_fold = node.terminal_reason == 0;
        let has_subtrees = !is_fold && !self.river_subtrees[node_id].is_empty();
        let commit = node.invest0;
        let money = Money {
            pot_bb: self.pot_bb,
            rake_pct: self.rake_pct,
            rake_cap_bb: self.rake_cap_bb,
            oop_bubble_factor: self.oop_bubble_factor,
            ip_bubble_factor: self.ip_bubble_factor,
        };
        let showdown_dummy = RiverNodeFlat {
            is_terminal: true,
            player: 0,
            terminal_reason: 1,
            invest0: 0.0,
            invest1: 0.0,
            action_next: Vec::new(),
        };
        let one = |b_idx: usize| -> Vec<f32> {
            let b = &self.branches[b_idx];
            let (hands, of_hand) = if self.read_groups {
                (b.solved_hands(), None)
            } else {
                (b.hands(), b.groups.as_ref().map(|g| g.of_hand.as_slice()))
            };
            let rb = hands.len();
            let mut opp_r = vec![0.0f32; rb];
            if self.read_groups {
                b.gather(opp_reach, &mut opp_r);
            } else {
                for (o, t) in opp_r.iter_mut().zip(&b.river_to_turn_idx) {
                    *o = opp_reach[*t] as f32;
                }
            }
            with_scratch(rb, |scratch| {
                if has_subtrees {
                    let sub = &self.river_subtrees[node_id][b_idx];
                    return walk_average_river(hands, of_hand, sub, scratch, money, 0, player, &opp_r, best);
                }
                let (pot_at_river, turn_commit, terminal) = if is_fold {
                    (money.pot_bb, 0.0, node)
                } else {
                    (money.pot_bb + commit * 2.0, commit, &showdown_dummy)
                };
                let mut v = vec![0.0f32; rb];
                let bf = if player == 0 { money.oop_bubble_factor } else { money.ip_bubble_factor };
                eval_river_terminal(
                    hands,
                    scratch,
                    money.pot_bb,
                    money.rake_pct,
                    money.rake_cap_bb,
                    bf,
                    pot_at_river,
                    turn_commit,
                    terminal,
                    player,
                    &opp_r,
                    &mut v,
                );
                v
            })
        };
        #[cfg(feature = "parallel")]
        let values: Vec<Vec<f32>> = (0..self.branches.len()).into_par_iter().map(one).collect();
        #[cfg(not(feature = "parallel"))]
        let values: Vec<Vec<f32>> = (0..self.branches.len()).map(one).collect();
        let inv_w = 1.0 / self.total_river_weight;
        for (b, v) in self.branches.iter().zip(&values) {
            if self.read_groups {
                b.scatter(v, b.weight * inv_w, out);
            } else {
                scatter_branch_cfv(b, v, b.weight * inv_w, out);
            }
        }
    }

    fn br_turn(&mut self, node_id: usize, br_player: u8, opp_reach: &[f64]) -> Vec<f64> {
        let r = self.r_turn;
        let node = self.turn_nodes[node_id].clone();
        if node.is_terminal {
            let mut out = vec![0.0f64; r];
            if node.terminal_reason == 0 && self.full_river_cover {
                self.turn_fold_closed_form(&node, br_player, opp_reach, &mut out);
                return out;
            }
            self.scatter_leaf_values(node_id, &node, br_player, opp_reach, true, &mut out);
            return out;
        }

        if node.player == br_player {
            let mut best = vec![f64::NEG_INFINITY; r];
            for &child_id in &node.action_next {
                let child_val = self.br_turn(child_id, br_player, opp_reach);
                for i in 0..r {
                    if child_val[i] > best[i] {
                        best[i] = child_val[i];
                    }
                }
            }
            best
        } else {
            let avg = self.avg_turn_strategy_for_node(node_id);
            let mut sum = vec![0.0f64; r];
            let mut next_opp = vec![0.0f64; r];
            for (a, &child_id) in node.action_next.iter().enumerate() {
                let base = a * r;
                for j in 0..r {
                    next_opp[j] = opp_reach[j] * avg[base + j];
                }
                let child_val = self.br_turn(child_id, br_player, &next_opp);
                for i in 0..r {
                    sum[i] += child_val[i];
                }
            }
            sum
        }
    }

    /// Exact per-river-card equilibrium EVs `(card, weight, oop_ev_bb, ip_ev_bb)` across all
    /// solved river branches (expanding suit-isomorphic twins to their exact card codes).
    pub fn river_runout_evs(&self) -> Vec<(u8, f64, f64, f64)> {
        let turn_avgs: Vec<Vec<f64>> = (0..self.turn_nodes.len())
            .map(|id| {
                if self.turn_nodes[id].is_terminal {
                    Vec::new()
                } else {
                    self.avg_turn_strategy_for_node(id)
                }
            })
            .collect();
        let money = Money {
            pot_bb: self.pot_bb,
            rake_pct: self.rake_pct,
            rake_cap_bb: self.rake_cap_bb,
            oop_bubble_factor: self.oop_bubble_factor,
            ip_bubble_factor: self.ip_bubble_factor,
        };
        let eval_branch = |b_idx: usize| -> (f64, f64) {
            let b = &self.branches[b_idx];
            let hands = b.hands();
            let of_hand = b.groups.as_ref().map(|g| g.of_hand.as_slice());
            let rb = hands.len();
            let showdown_dummy = RiverNodeFlat {
                is_terminal: true,
                player: 0,
                terminal_reason: 1,
                invest0: 0.0,
                invest1: 0.0,
                action_next: Vec::new(),
            };

            // Compute exact disjoint pair normalization Z on this river branch.
            let mut card_sum = [0.0f64; 52];
            let mut total_ip = 0.0f64;
            let mut ip_at = vec![0.0f64; rb];
            for j in 0..rb {
                let w = self.ip_prior[b.river_to_turn_idx[j]];
                ip_at[j] = w;
                if w > 0.0 {
                    total_ip += w;
                    card_sum[b.card0[j] as usize] += w;
                    card_sum[b.card1[j] as usize] += w;
                }
            }
            let mut z_b = 0.0f64;
            for i in 0..rb {
                let ow = self.oop_prior[b.river_to_turn_idx[i]];
                if ow > 0.0 {
                    let valid_ip = total_ip
                        - card_sum[b.card0[i] as usize]
                        - card_sum[b.card1[i] as usize]
                        + ip_at[i];
                    z_b += ow * valid_ip;
                }
            }
            if z_b <= 1e-12 {
                return (0.0, 0.0);
            }

            let walk_player = |player: u8, opp_prior: &[f64]| -> Vec<f64> {
                fn rec(
                    this: &TurnSolverCore,
                    turn_avgs: &[Vec<f64>],
                    b: &RiverBranchSpec,
                    b_idx: usize,
                    hands: RiverHands<'_>,
                    of_hand: Option<&[u32]>,
                    money: Money,
                    showdown_dummy: &RiverNodeFlat,
                    node_id: usize,
                    player: u8,
                    opp_reach: &[f64],
                ) -> Vec<f64> {
                    let r = this.r_turn;
                    let node = &this.turn_nodes[node_id];
                    if node.is_terminal {
                        let rb = hands.len();
                        let mut opp_r = vec![0.0f32; rb];
                        for (o, t) in opp_r.iter_mut().zip(&b.river_to_turn_idx) {
                            *o = opp_reach[*t] as f32;
                        }
                        let is_fold = node.terminal_reason == 0;
                        let has_sub = !is_fold && !this.river_subtrees[node_id].is_empty();
                        let v: Vec<f32> = with_scratch(rb, |scratch| {
                            if has_sub {
                                let sub = &this.river_subtrees[node_id][b_idx];
                                return walk_average_river(hands, of_hand, sub, scratch, money, 0, player, &opp_r, false);
                            }
                            let (pot_at_river, turn_commit, terminal) = if is_fold {
                                (money.pot_bb, 0.0, node)
                            } else {
                                (money.pot_bb + node.invest0 * 2.0, node.invest0, showdown_dummy)
                            };
                            let mut out_r = vec![0.0f32; rb];
                            let bf = if player == 0 { money.oop_bubble_factor } else { money.ip_bubble_factor };
                            eval_river_terminal(
                                hands,
                                scratch,
                                money.pot_bb,
                                money.rake_pct,
                                money.rake_cap_bb,
                                bf,
                                pot_at_river,
                                turn_commit,
                                terminal,
                                player,
                                &opp_r,
                                &mut out_r,
                            );
                            out_r
                        });
                        let mut out = vec![0.0f64; r];
                        for (j, &val) in v.iter().enumerate() {
                            out[b.river_to_turn_idx[j]] = f64::from(val);
                        }
                        return out;
                    }
                    let avg = &turn_avgs[node_id];
                    let mut sum = vec![0.0f64; r];
                    if node.player == player {
                        for (a, &child_id) in node.action_next.iter().enumerate() {
                            let base = a * r;
                            let child = rec(this, turn_avgs, b, b_idx, hands, of_hand, money, showdown_dummy, child_id, player, opp_reach);
                            for i in 0..r {
                                sum[i] += avg[base + i] * child[i];
                            }
                        }
                    } else {
                        let mut next_opp = vec![0.0f64; r];
                        for (a, &child_id) in node.action_next.iter().enumerate() {
                            let base = a * r;
                            for j in 0..r {
                                next_opp[j] = opp_reach[j] * avg[base + j];
                            }
                            let child = rec(this, turn_avgs, b, b_idx, hands, of_hand, money, showdown_dummy, child_id, player, &next_opp);
                            for i in 0..r {
                                sum[i] += child[i];
                            }
                        }
                    }
                    sum
                }
                rec(self, &turn_avgs, b, b_idx, hands, of_hand, money, &showdown_dummy, 0, player, opp_prior)
            };

            let oop_cfv = walk_player(0, &self.ip_prior);
            let ip_cfv = walk_player(1, &self.oop_prior);
            let mut oop_sum = 0.0f64;
            let mut ip_sum = 0.0f64;
            for i in 0..rb {
                let t = b.river_to_turn_idx[i];
                oop_sum += self.oop_prior[t] * oop_cfv[t];
                ip_sum += self.ip_prior[t] * ip_cfv[t];
            }
            (oop_sum / z_b, ip_sum / z_b)
        };

        #[cfg(feature = "parallel")]
        let evs: Vec<(f64, f64)> = (0..self.branches.len()).into_par_iter().map(eval_branch).collect();
        #[cfg(not(feature = "parallel"))]
        let evs: Vec<(f64, f64)> = (0..self.branches.len()).map(eval_branch).collect();

        let mut out = Vec::with_capacity(48);
        for (b, &(oop_ev, ip_ev)) in self.branches.iter().zip(&evs) {
            out.push((b.river_card, b.weight, oop_ev, ip_ev));
            for &twin in &b.iso_cards {
                out.push((twin, b.weight, oop_ev, ip_ev));
            }
        }
        out
    }

    /// The third number of `compute_best_response` in a fraction of the time when the river hands
    /// are grouped, blind to what grouping itself costs. For deciding when to stop; report the exact one.
    pub fn estimate_exploitability(&mut self) -> f64 {
        self.read_groups = true;
        let expl = self.compute_best_response().2;
        self.read_groups = false;
        expl
    }

    /// Computes exact 2-street Turn->River best response values (OOP BR, IP BR, NashConv/2 in bb)
    /// using O(R) inclusion-exclusion `Z_weighted` (exact for both zero-sum and raked games).
    pub fn compute_best_response(&mut self) -> (f64, f64, f64) {
        let oop_p = self.oop_prior.clone();
        let ip_p = self.ip_prior.clone();
        let oop_br_vec = self.br_turn(0, 0, &ip_p);
        let ip_br_vec = self.br_turn(0, 1, &oop_p);
        let oop_avg_vec = self.eval_avg_turn(0, 0, &ip_p);
        let ip_avg_vec = self.eval_avg_turn(0, 1, &oop_p);
        let z_weighted = self.compute_z_weighted_fast(&oop_p, &ip_p);
        if z_weighted <= 0.0 {
            return (0.0, 0.0, 0.0);
        }
        let mut oop_br_num = 0.0;
        let mut ip_br_num = 0.0;
        let mut oop_ev_num = 0.0;
        let mut ip_ev_num = 0.0;
        for i in 0..self.r_turn {
            oop_br_num += oop_p[i] * oop_br_vec[i];
            ip_br_num += ip_p[i] * ip_br_vec[i];
            oop_ev_num += oop_p[i] * oop_avg_vec[i];
            ip_ev_num += ip_p[i] * ip_avg_vec[i];
        }
        let oop_br_bb = oop_br_num / z_weighted;
        let ip_br_bb = ip_br_num / z_weighted;
        let oop_ev_bb = oop_ev_num / z_weighted;
        let ip_ev_bb = ip_ev_num / z_weighted;
        let expl_bb = ((oop_br_bb - oop_ev_bb) + (ip_br_bb - ip_ev_bb)) * 0.5;
        (oop_br_bb, ip_br_bb, expl_bb)
    }

    /// O(R) inclusion-exclusion weighted disjoint mass `Z_weighted` across all river branches.
    fn compute_z_weighted_fast(&self, oop_p: &[f64], ip_p: &[f64]) -> f64 {
        let inv_w = 1.0 / self.total_river_weight;
        let mut z_weighted = 0.0f64;
        for b in &self.branches {
            let rb = b.card0.len();
            let ws = b.effective_weight() * inv_w;
            let mut ip_card = [0.0f64; 52];
            let mut ip_tot = 0.0f64;
            for j in 0..rb {
                let ij = ip_p[b.river_to_turn_idx[j]];
                if ij <= 0.0 { continue; }
                ip_tot += ij;
                ip_card[b.card0[j] as usize] += ij;
                ip_card[b.card1[j] as usize] += ij;
            }
            let mut branch_z = 0.0f64;
            for i in 0..rb {
                let t = b.river_to_turn_idx[i];
                let oi = oop_p[t];
                if oi <= 0.0 { continue; }
                let vo = ip_tot - ip_card[b.card0[i] as usize] - ip_card[b.card1[i] as usize] + ip_p[t];
                branch_z += oi * vo;
            }
            z_weighted += branch_z * ws;
        }
        z_weighted
    }

    /// Computes both per-combo normalized root EVs (for ALL live combos, including zero-reach)
    /// and exact non-negative exploitability (`NashConv / 2` in bb) in a single pass.
    pub fn compute_root_evs_and_exploitability(&mut self) -> (Vec<f64>, Vec<f64>, f64) {
        let report = self.compute_root_report();
        (report.oop_combo_evs, report.ip_combo_evs, report.exploitability_bb)
    }

    /// Root per-combo EVs, range EVs and exploitability. Range EVs weight each combo by its
    /// prior times its unblocked opponent mass, so with no rake `oop_ev_bb + ip_ev_bb` equals the pot.
    pub fn compute_root_report(&mut self) -> TurnRootReport {
        let oop_p = self.oop_prior.clone();
        let ip_p = self.ip_prior.clone();
        let oop_cfv = self.eval_avg_turn(0, 0, &ip_p);
        let ip_cfv = self.eval_avg_turn(0, 1, &oop_p);
        let oop_br_vec = self.br_turn(0, 0, &ip_p);
        let ip_br_vec = self.br_turn(0, 1, &oop_p);

        let inv_w = 1.0 / self.total_river_weight;
        let mut oop_valid_opp = vec![0.0f64; self.r_turn];
        let mut ip_valid_opp = vec![0.0f64; self.r_turn];
        let mut z_weighted = 0.0f64;

        for b in &self.branches {
            let rb = b.card0.len();
            let unit_ws = b.weight * inv_w;
            let eff_ws = b.effective_weight() * inv_w;
            let mut ip_card = [0.0f64; 52];
            let mut oop_card = [0.0f64; 52];
            let mut ip_tot = 0.0f64;
            let mut oop_tot = 0.0f64;
            for j in 0..rb {
                let t = b.river_to_turn_idx[j];
                let c0 = b.card0[j] as usize;
                let c1 = b.card1[j] as usize;
                let iw = ip_p[t];
                if iw > 0.0 {
                    ip_tot += iw;
                    ip_card[c0] += iw;
                    ip_card[c1] += iw;
                }
                let ow = oop_p[t];
                if ow > 0.0 {
                    oop_tot += ow;
                    oop_card[c0] += ow;
                    oop_card[c1] += ow;
                }
            }
            let mut branch_z = 0.0f64;
            for i in 0..rb {
                let t = b.river_to_turn_idx[i];
                let c0 = b.card0[i] as usize;
                let c1 = b.card1[i] as usize;
                let vo_ip = ip_tot - ip_card[c0] - ip_card[c1] + ip_p[t];
                let vo_oop = oop_tot - oop_card[c0] - oop_card[c1] + oop_p[t];
                oop_valid_opp[t] += vo_ip * unit_ws;
                ip_valid_opp[t] += vo_oop * unit_ws;
                for perm in &b.iso_perms {
                    oop_valid_opp[perm[t]] += vo_ip * unit_ws;
                    ip_valid_opp[perm[t]] += vo_oop * unit_ws;
                }
                if oop_p[t] > 0.0 {
                    branch_z += oop_p[t] * vo_ip;
                }
            }
            z_weighted += branch_z * eff_ws;
        }

        let mut oop_ev = vec![0.0f64; self.r_turn];
        let mut ip_ev = vec![0.0f64; self.r_turn];
        let mut oop_ev_num = 0.0;
        let mut ip_ev_num = 0.0;
        let mut oop_br_num = 0.0;
        let mut ip_br_num = 0.0;
        for i in 0..self.r_turn {
            oop_ev[i] = if oop_valid_opp[i] > 1e-12 { oop_cfv[i] / oop_valid_opp[i] } else { 0.0 };
            ip_ev[i] = if ip_valid_opp[i] > 1e-12 { ip_cfv[i] / ip_valid_opp[i] } else { 0.0 };
            oop_ev_num += oop_p[i] * oop_cfv[i];
            ip_ev_num += ip_p[i] * ip_cfv[i];
            oop_br_num += oop_p[i] * oop_br_vec[i];
            ip_br_num += ip_p[i] * ip_br_vec[i];
        }
        let expl_bb = if z_weighted > 1e-12 {
            ((oop_br_num - oop_ev_num) + (ip_br_num - ip_ev_num)) * (0.5 / z_weighted)
        } else {
            0.0
        };
        let mut oop_z = 0.0f64;
        let mut ip_z = 0.0f64;
        for i in 0..self.r_turn {
            oop_z += oop_p[i] * oop_valid_opp[i];
            ip_z += ip_p[i] * ip_valid_opp[i];
        }
        let oop_br: Vec<f64> = (0..self.r_turn)
            .map(|i| if oop_valid_opp[i] > 1e-12 { oop_br_vec[i] / oop_valid_opp[i] } else { 0.0 })
            .collect();
        let ip_br: Vec<f64> = (0..self.r_turn)
            .map(|i| if ip_valid_opp[i] > 1e-12 { ip_br_vec[i] / ip_valid_opp[i] } else { 0.0 })
            .collect();
        TurnRootReport {
            oop_combo_evs: oop_ev,
            ip_combo_evs: ip_ev,
            oop_combo_br: oop_br,
            ip_combo_br: ip_br,
            oop_ev_bb: if oop_z > 1e-12 { oop_ev_num / oop_z } else { 0.0 },
            ip_ev_bb: if ip_z > 1e-12 { ip_ev_num / ip_z } else { 0.0 },
            exploitability_bb: expl_bb,
        }
    }

    fn eval_avg_turn(&self, node_id: usize, traverser: u8, opp_reach: &[f64]) -> Vec<f64> {
        let r = self.r_turn;
        let node = self.turn_nodes[node_id].clone();
        if node.is_terminal {
            let mut out = vec![0.0f64; r];
            if node.terminal_reason == 0 && self.full_river_cover {
                self.turn_fold_closed_form(&node, traverser, opp_reach, &mut out);
                return out;
            }
            self.scatter_leaf_values(node_id, &node, traverser, opp_reach, false, &mut out);
            return out;
        }

        let avg = self.avg_turn_strategy_for_node(node_id);
        let mut sum = vec![0.0f64; r];
        if node.player == traverser {
            for (a, &child_id) in node.action_next.iter().enumerate() {
                let base = a * r;
                let child_val = self.eval_avg_turn(child_id, traverser, opp_reach);
                for i in 0..r {
                    sum[i] += avg[base + i] * child_val[i];
                }
            }
        } else {
            let mut next_opp = vec![0.0f64; r];
            for (a, &child_id) in node.action_next.iter().enumerate() {
                let base = a * r;
                for j in 0..r {
                    next_opp[j] = opp_reach[j] * avg[base + j];
                }
                let child_val = self.eval_avg_turn(child_id, traverser, &next_opp);
                for i in 0..r {
                    sum[i] += child_val[i];
                }
            }
        }
        sum
    }

    /// Opponent weight each hand can actually face, averaged over the rivers.
    fn valid_opponent_mass(&self, opp_reach: &[f64]) -> Vec<f64> {
        let inv_w = 1.0 / self.total_river_weight;
        let mut valid = vec![0.0f64; self.r_turn];
        for b in &self.branches {
            let ws = b.weight * inv_w;
            let mut total = 0.0;
            let mut by_card = [0.0f64; 52];
            for i in 0..b.card0.len() {
                let w = opp_reach[b.river_to_turn_idx[i]];
                total += w;
                by_card[b.card0[i] as usize] += w;
                by_card[b.card1[i] as usize] += w;
            }
            for i in 0..b.card0.len() {
                let t = b.river_to_turn_idx[i];
                let mass = total - by_card[b.card0[i] as usize] - by_card[b.card1[i] as usize] + opp_reach[t];
                valid[t] += mass * ws;
                for perm in &b.iso_perms {
                    valid[perm[t]] += mass * ws;
                }
            }
        }
        valid
    }

    /// What the opponent of the player acting at `node_id` holds there, under the average strategy.
    fn opponent_reach_at(&self, node_id: usize) -> Option<Vec<f64>> {
        let player = self.turn_nodes.get(node_id)?.player;
        let start = if player == 0 { &self.ip_prior } else { &self.oop_prior };
        let mut stack = vec![(0usize, start.clone())];
        while let Some((id, reach)) = stack.pop() {
            if id == node_id {
                return Some(reach);
            }
            let node = &self.turn_nodes[id];
            if node.is_terminal {
                continue;
            }
            let avg = (node.player != player).then(|| self.avg_turn_strategy_for_node(id));
            for (a, &child) in node.action_next.iter().enumerate() {
                let next = match &avg {
                    Some(avg) => reach.iter().enumerate().map(|(i, x)| x * avg[a * self.r_turn + i]).collect(),
                    None => reach.clone(),
                };
                stack.push((child, next));
            }
        }
        None
    }

    /// Value in bb of each action at a turn decision for every hand, laid out as action times hand,
    /// with both players on the average strategy afterwards. A hand that can face no opponent hand
    /// there has no value and reads NaN.
    pub fn action_evs_for_node(&self, node_id: usize) -> Vec<f64> {
        let Some(reach) = self.opponent_reach_at(node_id) else { return Vec::new() };
        let node = &self.turn_nodes[node_id];
        if node.is_terminal {
            return Vec::new();
        }
        let valid = self.valid_opponent_mass(&reach);
        let mut evs = Vec::with_capacity(node.action_next.len() * self.r_turn);
        for &child in &node.action_next {
            let cfv = self.eval_avg_turn(child, node.player, &reach);
            evs.extend(cfv.iter().zip(&valid).map(|(v, m)| if *m > 1e-12 { v / m } else { f64::NAN }));
        }
        evs
    }
}

/// After how many passes to check again how exact a solve is: exactness improves roughly with the
/// square of the passes, so a check long before the target is due only costs time.
pub(crate) fn next_check(passes: u32, exploitability: f64, target: f64) -> u32 {
    let due = f64::from(passes) * (exploitability / target.max(1e-9)).max(1.0).powf(0.5);
    // A little early, so that a guess that is off does not overshoot by much.
    ((due * 0.97) as u32).clamp(passes + 5, passes * 2)
}

/// Builds a canonical single-street betting tree matching Riverline's `buildRiverTree` (0.5 bb snap).
pub fn build_street_tree(
    pot_bb: f64,
    eff_stack_bb: f64,
    bet_pcts: &[f64],
    raise_pcts: &[f64],
    raise_cap: usize,
    include_all_in: bool,
) -> Vec<RiverNodeFlat> {
    build_street_tree_min_spr(pot_bb, eff_stack_bb, bet_pcts, raise_pcts, raise_cap, include_all_in, 0.0)
}

/// Smallest stack-to-pot ratio the neural turn model was trained on (`trainedSprMin` in its
/// manifest, 1/14). Flop trees for `golden_v2` use it as `min_leaf_spr`. Mirrors
/// `GOLDEN_V2_MIN_LEAF_SPR` in `engine/solver/abstractions.ts`.
pub const GOLDEN_V2_MIN_LEAF_SPR: f64 = 1.0 / 14.0;

/// Same tree as `build_street_tree`, except that a bet or raise which, once called, would leave
/// less than `min_leaf_spr` of stack behind the pot becomes an all-in (`0.0` turns this off).
/// Used for flop trees, whose leaves go to a neural model that was never trained below that ratio.
pub fn build_street_tree_min_spr(
    pot_bb: f64,
    eff_stack_bb: f64,
    bet_pcts: &[f64],
    raise_pcts: &[f64],
    raise_cap: usize,
    include_all_in: bool,
    min_leaf_spr: f64,
) -> Vec<RiverNodeFlat> {
    fn snap_half(x: f64) -> f64 {
        (x * 2.0).round() * 0.5
    }
    fn build_rec(
        nodes: &mut Vec<RiverNodeFlat>,
        pot_bb: f64,
        eff_stack_bb: f64,
        bet_pcts: &[f64],
        raise_pcts: &[f64],
        raise_cap: usize,
        include_all_in: bool,
        min_leaf_spr: f64,
        player: u8,
        invest0: f64,
        invest1: f64,
        raises_used: usize,
        facing_bet: bool,
        checked_once: bool,
    ) -> usize {
        let id = nodes.len();
        nodes.push(RiverNodeFlat {
            is_terminal: false,
            player,
            terminal_reason: 0,
            invest0,
            invest1,
            action_next: Vec::new(),
        });

        let my_inv = if player == 0 { invest0 } else { invest1 };
        let opp_inv = if player == 0 { invest1 } else { invest0 };
        let to_call = (opp_inv - my_inv).max(0.0);
        let rem_stack = (eff_stack_bb - my_inv).max(0.0);
        let cur_pot = pot_bb + invest0 + invest1;
        let opp: u8 = 1 - player;
        let mut nexts = Vec::new();
        // True when, once `total_invest` is matched by both players, too little stack is left behind.
        let leaf_spr_too_low = |total_invest: f64| -> bool {
            if !(min_leaf_spr > 0.0) {
                return false;
            }
            let left = eff_stack_bb - total_invest;
            left > 0.05 && left / (pot_bb + 2.0 * total_invest) < min_leaf_spr
        };

        if !facing_bet {
            // Check
            if checked_once {
                let term_id = nodes.len();
                nodes.push(RiverNodeFlat {
                    is_terminal: true,
                    player,
                    terminal_reason: 1,
                    invest0,
                    invest1,
                    action_next: Vec::new(),
                });
                nexts.push(term_id);
            } else {
                let ch = build_rec(
                    nodes, pot_bb, eff_stack_bb, bet_pcts, raise_pcts, raise_cap, include_all_in, min_leaf_spr,
                    opp, invest0, invest1, raises_used, false, true,
                );
                nexts.push(ch);
            }
            // Bets
            let mut seen: Vec<f64> = Vec::new();
            for &pct in bet_pcts {
                let mut amt = snap_half(cur_pot * pct).max(1.0);
                if amt >= rem_stack - 0.25 || leaf_spr_too_low(my_inv + amt) {
                    if include_all_in { amt = rem_stack; } else { continue; }
                }
                if amt > 0.0 && !seen.iter().any(|&s| (s - amt).abs() < 0.05) {
                    seen.push(amt);
                }
            }
            if include_all_in && rem_stack > 0.0 && !seen.iter().any(|&s| (s - rem_stack).abs() < 0.05) {
                seen.push(rem_stack);
            }
            seen.sort_by(|a, b| a.partial_cmp(b).unwrap());
            for amt in seen {
                let (n0, n1) = if player == 0 { (invest0 + amt, invest1) } else { (invest0, invest1 + amt) };
                let ch = build_rec(
                    nodes, pot_bb, eff_stack_bb, bet_pcts, raise_pcts, raise_cap, include_all_in, min_leaf_spr,
                    opp, n0, n1, raises_used, true, false,
                );
                nexts.push(ch);
            }
        } else {
            // Fold
            let fold_id = nodes.len();
            nodes.push(RiverNodeFlat {
                is_terminal: true,
                player,
                terminal_reason: 0,
                invest0,
                invest1,
                action_next: Vec::new(),
            });
            nexts.push(fold_id);

            // Call -> showdown
            let call_add = to_call.min(rem_stack);
            let (c0, c1) = if player == 0 { (invest0 + call_add, invest1) } else { (invest0, invest1 + call_add) };
            let call_id = nodes.len();
            nodes.push(RiverNodeFlat {
                is_terminal: true,
                player,
                terminal_reason: 1,
                invest0: c0,
                invest1: c1,
                action_next: Vec::new(),
            });
            nexts.push(call_id);

            // Raises
            if raises_used < raise_cap && rem_stack > to_call + 0.25 {
                let pot_after_call = cur_pot + to_call;
                let min_raise_to = opp_inv + to_call.max(1.0);
                let mut seen: Vec<f64> = Vec::new();
                for &pct in raise_pcts {
                    let mut raise_to = snap_half(opp_inv + pot_after_call * pct).max(min_raise_to);
                    if raise_to >= eff_stack_bb - 0.25 || leaf_spr_too_low(raise_to) {
                        if include_all_in { raise_to = eff_stack_bb; } else { continue; }
                    }
                    if raise_to > opp_inv + 0.25 && !seen.iter().any(|&s| (s - raise_to).abs() < 0.05) {
                        seen.push(raise_to);
                    }
                }
                if include_all_in && !seen.iter().any(|&s| (s - eff_stack_bb).abs() < 0.05) {
                    seen.push(eff_stack_bb);
                }
                seen.sort_by(|a, b| a.partial_cmp(b).unwrap());
                for rto in seen {
                    let (n0, n1) = if player == 0 { (rto, invest1) } else { (invest0, rto) };
                    let ch = build_rec(
                        nodes, pot_bb, eff_stack_bb, bet_pcts, raise_pcts, raise_cap, include_all_in, min_leaf_spr,
                        opp, n0, n1, raises_used + 1, true, false,
                    );
                    nexts.push(ch);
                }
            }
        }

        nodes[id].action_next = nexts;
        id
    }

    let mut nodes = Vec::new();
    build_rec(
        &mut nodes, pot_bb, eff_stack_bb, bet_pcts, raise_pcts, raise_cap, include_all_in, min_leaf_spr,
        0, 0.0, 0.0, 0, false, false,
    );
    nodes
}

const S4_PERMS: [[u8; 4]; 24] = [
    [0, 1, 2, 3], [0, 1, 3, 2], [0, 2, 1, 3], [0, 2, 3, 1], [0, 3, 1, 2], [0, 3, 2, 1],
    [1, 0, 2, 3], [1, 0, 3, 2], [1, 2, 0, 3], [1, 2, 3, 0], [1, 3, 0, 2], [1, 3, 2, 0],
    [2, 0, 1, 3], [2, 0, 3, 1], [2, 1, 0, 3], [2, 1, 3, 0], [2, 3, 0, 1], [2, 3, 1, 0],
    [3, 0, 1, 2], [3, 0, 2, 1], [3, 1, 0, 2], [3, 1, 2, 0], [3, 2, 0, 1], [3, 2, 1, 0],
];

#[inline]
fn permute_card_suit(card: u8, suit_perm: &[u8; 4]) -> u8 {
    (card / 4) * 4 + suit_perm[(card % 4) as usize]
}

/// Builds exact suit-isomorphic canonical river branches for a 4-card turn board.
/// Computes the exact joint stabilizer group G <= S_4 of `(board, oop_prior, ip_prior)`
/// and collapses each G-orbit of river cards into a single canonical subtree with exact
/// `iso_perms` scatter maps (zero approximation, bit-accurate EVs & exploitability).
pub fn build_canonical_river_branches(
    board: [u8; 4],
    turn_card0: &[u8],
    turn_card1: &[u8],
    oop_prior: &[f64],
    ip_prior: &[f64],
) -> Vec<RiverBranchSpec> {
    canonical_rivers(board, &every_river(&board), turn_card0, turn_card1, oop_prior, ip_prior).into_iter().map(|(_, b)| b).collect()
}

/// Every card that can still come, each as likely as the next.
pub fn every_river(board: &[u8; 4]) -> Vec<(u8, f64)> {
    (0..52u8).filter(|c| !board.contains(c)).map(|c| (c, 1.0)).collect()
}

/// The branches for `rivers` (card and weight), each with the river card it stands for.
fn canonical_rivers(
    board: [u8; 4],
    rivers: &[(u8, f64)],
    turn_card0: &[u8],
    turn_card1: &[u8],
    oop_prior: &[f64],
    ip_prior: &[f64],
) -> Vec<(u8, RiverBranchSpec)> {
    let r_turn = turn_card0.len();
    let mut weight_of = [0.0f64; 52];
    for &(card, weight) in rivers {
        weight_of[card as usize] = weight;
    }

    // Lookup table: (min_card, max_card) -> turn combo index
    let mut pair_to_turn = vec![usize::MAX; 52 * 52];
    for t_idx in 0..r_turn {
        let a = turn_card0[t_idx].min(turn_card1[t_idx]) as usize;
        let b = turn_card0[t_idx].max(turn_card1[t_idx]) as usize;
        pair_to_turn[a * 52 + b] = t_idx;
    }

    // 1. Find exact joint stabilizer group G of (board, oop_prior, ip_prior)
    let mut board_sorted = board;
    board_sorted.sort_unstable();
    let mut stabilizer: Vec<([u8; 4], Vec<usize>)> = Vec::new();
    for perm in S4_PERMS {
        let mut pb = [
            permute_card_suit(board[0], &perm),
            permute_card_suit(board[1], &perm),
            permute_card_suit(board[2], &perm),
            permute_card_suit(board[3], &perm),
        ];
        pb.sort_unstable();
        if pb != board_sorted {
            continue;
        }
        let mut turn_perm = vec![0usize; r_turn];
        let mut valid = true;
        for t_idx in 0..r_turn {
            let pc0 = permute_card_suit(turn_card0[t_idx], &perm);
            let pc1 = permute_card_suit(turn_card1[t_idx], &perm);
            let a = pc0.min(pc1) as usize;
            let b = pc0.max(pc1) as usize;
            let mapped = pair_to_turn[a * 52 + b];
            if mapped == usize::MAX
                || (oop_prior[mapped] - oop_prior[t_idx]).abs() > 1e-9
                || (ip_prior[mapped] - ip_prior[t_idx]).abs() > 1e-9
            {
                valid = false;
                break;
            }
            turn_perm[t_idx] = mapped;
        }
        if valid {
            stabilizer.push((perm, turn_perm));
        }
    }

    // 2. Partition the river cards into exact G-orbits; twins must be equally likely
    let mut visited = [false; 52];
    let mut branches = Vec::with_capacity(48);
    for river_card in 0..52u8 {
        let weight = weight_of[river_card as usize];
        if weight <= 0.0 || visited[river_card as usize] {
            continue;
        }
        visited[river_card as usize] = true;

        let mut iso_perms = Vec::new();
        let mut iso_cards = Vec::new();
        for (perm, turn_perm) in &stabilizer {
            let twin = permute_card_suit(river_card, perm);
            if !visited[twin as usize] && weight_of[twin as usize] == weight {
                visited[twin as usize] = true;
                iso_perms.push(turn_perm.clone());
                iso_cards.push(twin);
            }
        }

        let mut entries: Vec<(u64, usize, u8, u8)> = Vec::with_capacity(r_turn);
        for t_idx in 0..r_turn {
            let c0 = turn_card0[t_idx];
            let c1 = turn_card1[t_idx];
            if c0 == river_card || c1 == river_card {
                continue;
            }
            let sc = crate::eval::evaluate_seven_codes([
                c0, c1, board[0], board[1], board[2], board[3], river_card,
            ]);
            entries.push((sc, t_idx, c0, c1));
        }
        entries.sort_unstable_by_key(|e| e.0);
        let rb = entries.len();
        let mut b_c0 = Vec::with_capacity(rb);
        let mut b_c1 = Vec::with_capacity(rb);
        let mut b_map = Vec::with_capacity(rb);
        let mut starts = Vec::new();
        let mut ends = Vec::new();
        for &(_, t_idx, c0, c1) in &entries {
            b_c0.push(c0);
            b_c1.push(c1);
            b_map.push(t_idx);
        }
        let mut cur = 0;
        while cur < rb {
            let mut end = cur + 1;
            while end < rb && entries[end].0 == entries[cur].0 {
                end += 1;
            }
            starts.push(cur);
            ends.push(end);
            cur = end;
        }
        branches.push((river_card, RiverBranchSpec {
            river_card,
            weight,
            card0: b_c0,
            card1: b_c1,
            river_to_turn_idx: b_map,
            bucket_starts: starts,
            bucket_ends: ends,
            iso_perms,
            iso_cards,
            groups: None,
        }));
    }
    branches
}

/// `build_canonical_river_branches` with the river hands grouped (`RiverGroups`): far less to
/// store and to work through, for answers that differ from the ungrouped ones only by blockers.
pub fn build_grouped_river_branches(
    board: [u8; 4],
    rivers: &[(u8, f64)],
    turn_card0: &[u8],
    turn_card1: &[u8],
    oop_prior: &[f64],
    ip_prior: &[f64],
) -> Vec<RiverBranchSpec> {
    canonical_rivers(board, rivers, turn_card0, turn_card1, oop_prior, ip_prior)
        .into_iter()
        .map(|(river, mut b)| {
            let five = [board[0], board[1], board[2], board[3], river];
            b.groups = Some(RiverGroups::new(&five, &b.card0, &b.card1, &b.bucket_starts, &b.bucket_ends));
            b
        })
        .collect()
}

#[cfg(test)]
mod iso_tests {
    use super::*;

    fn build_unmerged_48_branches(
        board: [u8; 4],
        turn_card0: &[u8],
        turn_card1: &[u8],
    ) -> Vec<RiverBranchSpec> {
        let mut blocked = [false; 52];
        for &b in &board {
            blocked[b as usize] = true;
        }
        let r_turn = turn_card0.len();
        let mut branches = Vec::with_capacity(48);
        for river_card in 0..52u8 {
            if blocked[river_card as usize] {
                continue;
            }
            let mut entries: Vec<(u64, usize, u8, u8)> = Vec::with_capacity(r_turn);
            for t_idx in 0..r_turn {
                let c0 = turn_card0[t_idx];
                let c1 = turn_card1[t_idx];
                if c0 == river_card || c1 == river_card {
                    continue;
                }
                let sc = crate::eval::evaluate_seven_codes([
                    c0, c1, board[0], board[1], board[2], board[3], river_card,
                ]);
                entries.push((sc, t_idx, c0, c1));
            }
            entries.sort_unstable_by_key(|e| e.0);
            let rb = entries.len();
            let mut b_c0 = Vec::with_capacity(rb);
            let mut b_c1 = Vec::with_capacity(rb);
            let mut b_map = Vec::with_capacity(rb);
            let mut starts = Vec::new();
            let mut ends = Vec::new();
            for &(_, t_idx, c0, c1) in &entries {
                b_c0.push(c0);
                b_c1.push(c1);
                b_map.push(t_idx);
            }
            let mut cur = 0;
            while cur < rb {
                let mut end = cur + 1;
                while end < rb && entries[end].0 == entries[cur].0 {
                    end += 1;
                }
                starts.push(cur);
                ends.push(end);
                cur = end;
            }
            branches.push(RiverBranchSpec {
                river_card,
                weight: 1.0,
                card0: b_c0,
                card1: b_c1,
                river_to_turn_idx: b_map,
                bucket_starts: starts,
                bucket_ends: ends,
                iso_perms: Vec::new(),
                iso_cards: Vec::new(),
                groups: None,
            });
        }
        branches
    }

    /// A hand almost never reached has regrets so small that one over their sum is infinite.
    #[test]
    fn vanishing_regrets_still_give_a_strategy() {
        let mut inv = [0.0f32; 2];
        let mut sigma = [0.0f32; 4];
        regret_match_f32(&[1e-41, 3.0, 2e-41, 1.0], 2, 2, &mut inv, &mut sigma);
        assert!(sigma.iter().all(|v| v.is_finite()), "{sigma:?}");
        assert!((sigma[0] + sigma[2] - 1.0).abs() < 1e-6, "{sigma:?}");
        assert_eq!((sigma[1], sigma[3]), (0.75, 0.25));
        let mut wide = [0.0f64; 2];
        regret_match_f64(&[1e-310, 2e-310], 2, 1, &mut wide);
        assert!((wide[0] + wide[1] - 1.0).abs() < 1e-9, "{wide:?}");
    }

    #[test]
    fn canonical_river_merging_matches_exact_48_rivers() {
        // Monotone turn board (As Ks 9s 4s -> 3 unused suits, |G|=6 -> 22 branches instead of 48!)
        let board = [48u8, 44u8, 28u8, 8u8];
        let mut blocked = [false; 52];
        for &b in &board {
            blocked[b as usize] = true;
        }
        // Small suit-symmetric range subset (all combos of ranks A, K, Q, J, T)
        let mut tc0 = Vec::new();
        let mut tc1 = Vec::new();
        for c0 in 32..52u8 {
            if blocked[c0 as usize] { continue; }
            for c1 in (c0 + 1)..52u8 {
                if blocked[c1 as usize] { continue; }
                tc0.push(c0);
                tc1.push(c1);
            }
        }
        let n = tc0.len();
        let oop_prior = vec![1.0 / (n as f64); n];
        let ip_prior = vec![1.0 / (n as f64); n];

        let unmerged = build_unmerged_48_branches(board, &tc0, &tc1);
        let merged = build_canonical_river_branches(board, &tc0, &tc1, &oop_prior, &ip_prior);
        assert_eq!(unmerged.len(), 48);
        assert_eq!(merged.len(), 22, "Monotone turn must collapse 48 rivers to 22 exact orbits");

        let turn_nodes = build_street_tree(10.0, 20.0, &[0.66], &[1.0], 1, true);
        let mut tmpl: Vec<Option<(f64, f64, Vec<RiverNodeFlat>)>> = vec![None; turn_nodes.len()];
        for (id, node) in turn_nodes.iter().enumerate() {
            if node.is_terminal && node.terminal_reason == 1 {
                let commit = node.invest0;
                let rem = (20.0 - commit).max(0.0);
                if rem > 0.05 {
                    let pot_r = 10.0 + commit * 2.0;
                    tmpl[id] = Some((pot_r, commit, build_street_tree(pot_r, rem, &[0.66], &[1.0], 1, true)));
                }
            }
        }

        let mut core_full = TurnSolverCore::new(
            10.0, 0.0, 0.0, 1.5, 0.0, 2.0,
            tc0.clone(), tc1.clone(), oop_prior.clone(), ip_prior.clone(),
            turn_nodes.clone(), unmerged, tmpl.clone(),
        );
        let mut core_iso = TurnSolverCore::new(
            10.0, 0.0, 0.0, 1.5, 0.0, 2.0,
            tc0, tc1, oop_prior, ip_prior,
            turn_nodes, merged, tmpl,
        );
        core_full.step_iterations(30);
        core_iso.step_iterations(30);

        let (oop_full, ip_full, expl_full) = core_full.compute_root_evs_and_exploitability();
        let (oop_iso, ip_iso, expl_iso) = core_iso.compute_root_evs_and_exploitability();

        assert!((expl_full - expl_iso).abs() < 1e-4, "expl mismatch: {expl_full} vs {expl_iso}");
        // Range EVs are zero-sum with no rake: together they split the pot.
        let report = core_full.compute_root_report();
        // Each hand's action values, weighted by how often it takes them, are its value at the root.
        let (evs, avg) = (core_full.action_evs_for_node(0), core_full.avg_turn_strategy_for_node(0));
        let r = core_full.r_turn;
        for i in (0..r).filter(|i| report.oop_combo_evs[*i] != 0.0) {
            let mixed: f64 = (0..avg.len() / r).map(|a| avg[a * r + i] * evs[a * r + i]).sum();
            assert!((mixed - report.oop_combo_evs[i]).abs() < 1e-3, "hand {i}: {mixed} vs {}", report.oop_combo_evs[i]);
        }
        assert!(
            (report.oop_ev_bb + report.ip_ev_bb - 10.0).abs() < 1e-6,
            "range EVs must add up to the pot: {} + {}",
            report.oop_ev_bb,
            report.ip_ev_bb
        );
        for i in 0..n {
            assert!((oop_full[i] - oop_iso[i]).abs() < 1e-4, "oop EV[{i}] mismatch: {} vs {}", oop_full[i], oop_iso[i]);
            assert!((ip_full[i] - ip_iso[i]).abs() < 1e-4, "ip EV[{i}] mismatch: {} vs {}", ip_full[i], ip_iso[i]);
        }
    }

    #[test]
    fn closed_form_turn_fold_matches_the_48_river_sum() {
        let board = [48u8, 37u8, 22u8, 9u8];
        let mut blocked = [false; 52];
        for &b in &board {
            blocked[b as usize] = true;
        }
        let (mut tc0, mut tc1) = (Vec::new(), Vec::new());
        for c0 in 0..52u8 {
            if blocked[c0 as usize] { continue; }
            for c1 in (c0 + 1)..52u8 {
                if blocked[c1 as usize] { continue; }
                tc0.push(c0);
                tc1.push(c1);
            }
        }
        let n = tc0.len();
        // Deterministic uneven reach with some zeros.
        let reach: Vec<f64> = (0..n).map(|i| if i % 7 == 0 { 0.0 } else { ((i * 37) % 101) as f64 / 101.0 }).collect();
        let prior = vec![1.0 / n as f64; n];
        let turn_nodes = build_street_tree(10.0, 30.0, &[0.66], &[1.0], 1, true);
        let tmpl: Vec<Option<(f64, f64, Vec<RiverNodeFlat>)>> = vec![None; turn_nodes.len()];
        let branches = build_unmerged_48_branches(board, &tc0, &tc1);
        let mut core = TurnSolverCore::new(
            10.0, 0.05, 1.0, 1.5, 0.0, 2.0,
            tc0, tc1, prior.clone(), prior, turn_nodes.clone(), branches, tmpl,
        );
        assert!(core.full_river_cover);
        let folds: Vec<usize> = (0..turn_nodes.len())
            .filter(|&id| turn_nodes[id].is_terminal && turn_nodes[id].terminal_reason == 0)
            .collect();
        assert!(!folds.is_empty());
        for &id in &folds {
            for player in 0..2u8 {
                core.full_river_cover = true;
                let closed = core.br_turn(id, player, &reach);
                core.full_river_cover = false;
                let summed = core.br_turn(id, player, &reach);
                for i in 0..n {
                    let tol = 1e-5 * summed[i].abs().max(1.0);
                    assert!((closed[i] - summed[i]).abs() <= tol, "node {id} player {player} combo {i}: {} vs {}", closed[i], summed[i]);
                }
            }
        }
    }

    /// A small turn spot with river subtrees: every third combo held by OOP, every fifth by IP.
    /// With every hand equally likely, a group's value is exactly the average of its hands' values.
    #[test]
    fn grouped_river_values_are_the_average_of_their_hands() {
        let all: Vec<(u8, u8)> = (0..52u8).flat_map(|a| (a + 1..52).map(move |b| (a, b))).collect();
        // Rivers that leave three hearts, no flush, and a pair on the board.
        for board in [[42u8, 30, 9, 20], [47, 28, 9, 22], [46, 45, 10, 20]] {
            let live: Vec<_> = all.iter().filter(|(a, b)| !board.contains(a) && !board.contains(b)).collect();
            let (c0, c1): (Vec<u8>, Vec<u8>) = live.iter().map(|(a, b)| (*a, *b)).unzip();
            let even = vec![1.0; c0.len()];
            for b in build_grouped_river_branches(board, &every_river(&board), &c0, &c1, &even, &even) {
                let groups = b.groups.as_ref().unwrap();
                assert!(groups.kind0.len() * 2 < b.card0.len());
                let node = RiverNodeFlat { is_terminal: true, player: 0, terminal_reason: 1, invest0: 3.0, invest1: 3.0, action_next: vec![] };
                let value = |hands: RiverHands| {
                    let mut reach = vec![0.0f32; hands.len()];
                    if hands.shares.is_some() { b.gather(&even, &mut reach) } else { reach.fill(1.0) }
                    let mut out = vec![0.0f32; hands.len()];
                    eval_river_terminal(hands, &mut RiverScratch::new(1326), 10.0, 0.0, 0.0, 1.0, 10.0, 0.0, &node, 0, &reach, &mut out);
                    out
                };
                let (by_hand, by_group) = (value(b.hands()), value(b.solved_hands()));
                let mut mean = vec![(0.0f64, 0.0f64); by_group.len()];
                for (g, v) in groups.of_hand.iter().zip(&by_hand) {
                    let m = &mut mean[*g as usize];
                    *m = (m.0 + f64::from(*v), m.1 + 1.0);
                }
                for (m, v) in mean.iter().zip(&by_group) {
                    assert!((m.0 / m.1 - f64::from(*v)).abs() < 1e-2, "{} against {v}", m.0 / m.1);
                }
            }
        }
    }

    /// What `solve_until` promises is measured hand by hand, so grouping cannot hide in it.
    #[test]
    fn a_grouped_solve_reaches_its_target_on_real_hands() {
        // Two hearts on the turn, and ranges that go by ranks and by suited or not, as real ones do.
        let board = [48u8, 38, 22, 9];
        let (mut c0, mut c1, mut op, mut ip) = (vec![], vec![], vec![], vec![]);
        for a in (0..52u8).filter(|c| !board.contains(c)) {
            for b in (a + 1..52).filter(|c| !board.contains(c)) {
                let suited = a % 4 == b % 4;
                c0.push(a);
                c1.push(b);
                op.push(if suited || (a / 4 + b / 4) % 3 == 0 { 1.0 } else { 0.1 });
                ip.push(if suited || (a / 4 + b / 4) % 4 == 1 { 1.0 } else { 0.2 });
            }
        }
        let branches = build_grouped_river_branches(board, &every_river(&board), &c0, &c1, &op, &ip);
        let mut core = small_core_on(branches, c0, c1, op, ip);
        let target = core.pot_bb * 0.01;
        let mut heard = 0;
        assert_eq!(core.solve_until(target, 2000, |_, _| { heard += 1; true }), TurnStop::Converged);
        assert!(heard > 0 && core.compute_best_response().2 <= target);
        assert_eq!(core.solve_until(0.0, 5000, |_, _| false), TurnStop::Cancelled);
    }

    fn small_spot() -> (Vec<u8>, Vec<u8>, Vec<f64>, Vec<f64>, [u8; 4]) {
        let board = [48u8, 37u8, 22u8, 9u8];
        let mut blocked = [false; 52];
        for &b in &board {
            blocked[b as usize] = true;
        }
        let (mut tc0, mut tc1, mut op, mut ip) = (Vec::new(), Vec::new(), Vec::new(), Vec::new());
        let mut k = 0usize;
        for c0 in 0..52u8 {
            if blocked[c0 as usize] { continue; }
            for c1 in (c0 + 1)..52u8 {
                if blocked[c1 as usize] { continue; }
                // Keep the list small for test speed; combos 0 mod 2 only.
                k += 1;
                if k % 2 != 0 { continue; }
                tc0.push(c0);
                tc1.push(c1);
                op.push(if k % 3 == 0 { 1.0 } else { 0.0 });
                ip.push(if k % 5 == 0 { 1.0 } else { 0.0 });
            }
        }
        (tc0, tc1, op, ip, board)
    }

    fn small_core(tc0: Vec<u8>, tc1: Vec<u8>, op: Vec<f64>, ip: Vec<f64>, board: [u8; 4]) -> TurnSolverCore {
        let branches = build_canonical_river_branches(board, &tc0, &tc1, &op, &ip);
        small_core_on(branches, tc0, tc1, op, ip)
    }

    fn small_core_on(branches: Vec<RiverBranchSpec>, tc0: Vec<u8>, tc1: Vec<u8>, op: Vec<f64>, ip: Vec<f64>) -> TurnSolverCore {
        let (pot, stack) = (10.0, 30.0);
        let nodes = build_street_tree(pot, stack, &[0.66], &[1.0], 1, true);
        let mut tmpl: Vec<Option<(f64, f64, Vec<RiverNodeFlat>)>> = vec![None; nodes.len()];
        for (id, node) in nodes.iter().enumerate() {
            if node.is_terminal && node.terminal_reason == 1 && stack - node.invest0 > 0.05 {
                let pot_r = pot + node.invest0 * 2.0;
                tmpl[id] = Some((pot_r, node.invest0, build_street_tree(pot_r, stack - node.invest0, &[0.66], &[1.0], 1, true)));
            }
        }
        TurnSolverCore::new(pot, 0.0, 0.0, 1.5, 0.0, 2.0, tc0, tc1, op, ip, nodes, branches, tmpl)
    }

    #[test]
    fn active_union_matches_full_solve_on_held_combos() {
        let (tc0, tc1, op, ip, board) = small_spot();
        let held: Vec<usize> = (0..tc0.len()).filter(|&i| op[i] > 0.0 || ip[i] > 0.0).collect();
        assert!(held.len() < tc0.len());
        let pick_u8 = |v: &[u8]| held.iter().map(|&i| v[i]).collect::<Vec<u8>>();
        let pick_f = |v: &[f64]| held.iter().map(|&i| v[i]).collect::<Vec<f64>>();
        let mut small = small_core(pick_u8(&tc0), pick_u8(&tc1), pick_f(&op), pick_f(&ip), board);
        let mut full = small_core(tc0.clone(), tc1.clone(), op.clone(), ip.clone(), board);
        let mut labelled = small_core(tc0.clone(), tc1.clone(), op.clone(), ip.clone(), board);
        small.step_iterations(40);
        full.step_iterations(40);
        labelled.import_average_strategy(&small);
        let a = full.compute_root_report();
        let b = labelled.compute_root_report();
        assert!((a.exploitability_bb - b.exploitability_bb).abs() < 1e-4, "{} vs {}", a.exploitability_bb, b.exploitability_bb);
        for &i in &held {
            assert!((a.oop_combo_evs[i] - b.oop_combo_evs[i]).abs() < 1e-3, "oop {i}");
            assert!((a.ip_combo_evs[i] - b.ip_combo_evs[i]).abs() < 1e-3, "ip {i}");
        }
        // A best response is never worth less than the combo's own average strategy.
        for i in 0..tc0.len() {
            assert!(a.oop_combo_br[i] >= a.oop_combo_evs[i] - 1e-6);
            assert!(a.ip_combo_br[i] >= a.ip_combo_evs[i] - 1e-6);
        }
    }

    #[test]
    fn turn_node_lock_holds_locked_strategy() {
        let (tc0, tc1, op, ip, board) = small_spot();
        let r = tc0.len();
        let mut core = small_core(tc0, tc1, op, ip, board);
        let na = core.turn_nodes[0].action_next.len();
        // Lock OOP at root (node 0) to always take action 0 (check 100%).
        let mut locked = vec![0.0; na * r];
        for i in 0..r {
            locked[i] = 1.0;
        }
        core.set_node_lock(0, locked.clone());
        core.step_iterations(25);
        let avg = core.avg_turn_strategy_for_node(0);
        assert_eq!(avg, locked);
    }

    #[test]
    fn river_runout_evs_average_to_turn_root_ev() {
        let (tc0, tc1, op, ip, board) = small_spot();
        let mut core = small_core(tc0, tc1, op, ip, board);
        core.step_iterations(30);
        let report = core.compute_root_report();
        let runouts = core.river_runout_evs();
        assert_eq!(runouts.len(), 48, "expected all 48 live river cards");
        let w_sum: f64 = runouts.iter().map(|r| r.1).sum();
        let avg_oop: f64 = runouts.iter().map(|r| r.1 * r.2).sum::<f64>() / w_sum;
        let avg_ip: f64 = runouts.iter().map(|r| r.1 * r.3).sum::<f64>() / w_sum;
        assert!(
            (avg_oop - report.oop_ev_bb).abs() < 0.15,
            "avg_oop={avg_oop:.4} vs root={:.4}",
            report.oop_ev_bb
        );
        assert!(
            (avg_ip - report.ip_ev_bb).abs() < 0.15,
            "avg_ip={avg_ip:.4} vs root={:.4}",
            report.ip_ev_bb
        );
    }

}
