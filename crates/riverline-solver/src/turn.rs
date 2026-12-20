//! Native Rust Turn->River DCFR solver core (`f64` turn street + `f32` river subtrees).
//! Zero external dependencies so it compiles cleanly to both native x86_64 and `wasm32-unknown-unknown`.

use crate::river::RiverNodeFlat;

#[derive(Clone)]
pub struct RiverBranchSpec {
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
}

impl RiverBranchSpec {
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
    nodes: Vec<RiverNodeFlat>,
    regrets: Vec<Vec<f32>>,
    cum_strat: Vec<Vec<f32>>,
    sigma: Vec<Vec<f32>>,
    action_cfvs: Vec<Vec<Vec<f32>>>,
    next_reach: Vec<Vec<f32>>,
    opp_child_cfv: Vec<Vec<f32>>,
}

impl RiverSubtreeState {
    fn new(pot_at_river: f64, commit: f64, nodes: Vec<RiverNodeFlat>, r_branch: usize) -> Self {
        let n = nodes.len();
        let mut regrets = Vec::with_capacity(n);
        let mut cum_strat = Vec::with_capacity(n);
        let mut sigma = Vec::with_capacity(n);
        let mut action_cfvs = Vec::with_capacity(n);
        let mut next_reach = Vec::with_capacity(n);
        let mut opp_child_cfv = Vec::with_capacity(n);
        for node in &nodes {
            if node.is_terminal {
                regrets.push(Vec::new());
                cum_strat.push(Vec::new());
                sigma.push(Vec::new());
                action_cfvs.push(Vec::new());
                next_reach.push(Vec::new());
                opp_child_cfv.push(Vec::new());
            } else {
                let na = node.action_next.len();
                let len = na * r_branch;
                regrets.push(vec![0.0f32; len]);
                cum_strat.push(vec![0.0f32; len]);
                sigma.push(vec![0.0f32; len]);
                action_cfvs.push((0..na).map(|_| vec![0.0f32; r_branch]).collect());
                next_reach.push(vec![0.0f32; r_branch]);
                opp_child_cfv.push(vec![0.0f32; r_branch]);
            }
        }
        Self {
            pot_at_river,
            commit,
            nodes,
            regrets,
            cum_strat,
            sigma,
            action_cfvs,
            next_reach,
            opp_child_cfv,
        }
    }
}

#[cfg(feature = "parallel")]
use rayon::prelude::*;

#[cfg(feature = "parallel")]
struct RiverScratch {
    card_sum: [f64; 52],
    lower_card: [f64; 52],
    bucket_card: [f64; 52],
    by_live_idx: Vec<f64>,
    bucket_by_live_idx: Vec<f64>,
    own_r: Vec<f32>,
    opp_r: Vec<f32>,
}

#[cfg(feature = "parallel")]
impl RiverScratch {
    fn new(max_r: usize) -> Self {
        Self {
            card_sum: [0.0; 52],
            lower_card: [0.0; 52],
            bucket_card: [0.0; 52],
            by_live_idx: vec![0.0; max_r],
            bucket_by_live_idx: vec![0.0; max_r],
            own_r: vec![0.0; max_r],
            opp_r: vec![0.0; max_r],
        }
    }
}

#[cfg(feature = "parallel")]
#[inline]
fn compute_rake_free(rake_pct: f64, rake_cap_bb: f64, total_pot: f64, has_action: bool) -> f64 {
    if rake_pct > 0.0 && has_action {
        let cap = if rake_cap_bb > 0.0 { rake_cap_bb } else { total_pot };
        (total_pot * rake_pct).min(cap)
    } else {
        0.0
    }
}

#[cfg(feature = "parallel")]
#[allow(clippy::too_many_arguments)]
fn eval_river_terminal_f32_detached(
    b: &RiverBranchSpec,
    scratch: &mut RiverScratch,
    pot_bb: f64,
    rake_pct: f64,
    rake_cap_bb: f64,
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
                -(turn_commit + node.invest0)
            } else {
                pot_bb + turn_commit + node.invest0 - rake_bb
            }
        } else if traverser == 0 {
            pot_bb + turn_commit + node.invest1 - rake_bb
        } else {
            -(turn_commit + node.invest1)
        };
        for i in 0..r {
            let valid_opp = total_x
                - scratch.card_sum[b.card0[i] as usize]
                - scratch.card_sum[b.card1[i] as usize]
                + scratch.by_live_idx[i];
            out_cfv[i] = (payoff * valid_opp) as f32;
        }
        return;
    }

    let total_commit = turn_commit + node.invest0;
    let win_payoff = pot_bb + total_commit - rake_bb;
    let tie_payoff = (pot_bb - rake_bb) * 0.5;
    let lose_payoff = -total_commit;

    scratch.lower_card = [0.0; 52];
    let mut lower_total = 0.0;

    for bk in 0..b.bucket_starts.len() {
        let start = b.bucket_starts[bk];
        let end = b.bucket_ends[bk];
        let mut bucket_total = 0.0;
        scratch.bucket_card = [0.0; 52];

        for j in start..end {
            let x = opp_reach[j] as f64;
            scratch.bucket_by_live_idx[j] = x;
            if x == 0.0 {
                continue;
            }
            bucket_total += x;
            scratch.bucket_card[b.card0[j] as usize] += x;
            scratch.bucket_card[b.card1[j] as usize] += x;
        }

        for i in start..end {
            let c0 = b.card0[i] as usize;
            let c1 = b.card1[i] as usize;
            let valid_opp = total_x - scratch.card_sum[c0] - scratch.card_sum[c1] + scratch.by_live_idx[i];
            let win_reach = lower_total - scratch.lower_card[c0] - scratch.lower_card[c1];
            let tie_reach = bucket_total - scratch.bucket_card[c0] - scratch.bucket_card[c1] + scratch.bucket_by_live_idx[i];
            let lose_reach = valid_opp - win_reach - tie_reach;
            out_cfv[i] = (win_reach * win_payoff + tie_reach * tie_payoff + lose_reach * lose_payoff) as f32;
        }

        if bucket_total != 0.0 {
            lower_total += bucket_total;
            for c in 0..52 {
                scratch.lower_card[c] += scratch.bucket_card[c];
            }
        }
    }
}

#[cfg(feature = "parallel")]
#[allow(clippy::too_many_arguments)]
fn traverse_river_f32_detached(
    b: &RiverBranchSpec,
    sub: &mut RiverSubtreeState,
    scratch: &mut RiverScratch,
    pot_bb: f64,
    rake_pct: f64,
    rake_cap_bb: f64,
    r_node_id: usize,
    traverser: u8,
    own_reach: &[f32],
    opp_reach: &[f32],
    pos_disc: f32,
    neg_disc: f32,
    strat_weight: f32,
    out_cfv: &mut [f32],
) {
    if sub.nodes[r_node_id].is_terminal {
        let node_clone = sub.nodes[r_node_id].clone();
        eval_river_terminal_f32_detached(
            b,
            scratch,
            pot_bb,
            rake_pct,
            rake_cap_bb,
            sub.pot_at_river,
            sub.commit,
            &node_clone,
            traverser,
            opp_reach,
            out_cfv,
        );
        return;
    }

    let r = b.card0.len();
    let na = sub.nodes[r_node_id].action_next.len();
    let node_player = sub.nodes[r_node_id].player;

    {
        let reg = &sub.regrets[r_node_id];
        let sig = &mut sub.sigma[r_node_id];
        let uniform = 1.0f32 / (na as f32);
        for i in 0..r {
            let mut pos_sum = 0.0f32;
            for a in 0..na {
                let v = reg[a * r + i];
                if v > 0.0 {
                    pos_sum += v;
                }
            }
            if pos_sum <= 0.0 {
                for a in 0..na {
                    sig[a * r + i] = uniform;
                }
            } else {
                let inv = 1.0f32 / pos_sum;
                for a in 0..na {
                    let v = reg[a * r + i];
                    sig[a * r + i] = if v > 0.0 { v * inv } else { 0.0 };
                }
            }
        }
    }

    if node_player == traverser {
        out_cfv.fill(0.0);
        for a in 0..na {
            let base = a * r;
            let mut next_own = std::mem::take(&mut sub.next_reach[r_node_id]);
            for i in 0..r {
                let s = sub.sigma[r_node_id][base + i];
                let ow = own_reach[i] * s;
                next_own[i] = ow;
                sub.cum_strat[r_node_id][base + i] += strat_weight * ow;
            }
            let child_id = sub.nodes[r_node_id].action_next[a];
            let mut child_cfv = std::mem::take(&mut sub.action_cfvs[r_node_id][a]);
            traverse_river_f32_detached(
                b,
                sub,
                scratch,
                pot_bb,
                rake_pct,
                rake_cap_bb,
                child_id,
                traverser,
                &next_own,
                opp_reach,
                pos_disc,
                neg_disc,
                strat_weight,
                &mut child_cfv,
            );
            for i in 0..r {
                out_cfv[i] += sub.sigma[r_node_id][base + i] * child_cfv[i];
            }
            sub.action_cfvs[r_node_id][a] = child_cfv;
            sub.next_reach[r_node_id] = next_own;
        }
        for a in 0..na {
            let base = a * r;
            let child_cfv = &sub.action_cfvs[r_node_id][a];
            let reg = &mut sub.regrets[r_node_id];
            for i in 0..r {
                let prev = reg[base + i];
                let disc = if prev >= 0.0 { prev * pos_disc } else { prev * neg_disc };
                reg[base + i] = disc + (child_cfv[i] - out_cfv[i]);
            }
        }
    } else {
        out_cfv.fill(0.0);
        for a in 0..na {
            let base = a * r;
            let mut next_opp = std::mem::take(&mut sub.next_reach[r_node_id]);
            for j in 0..r {
                next_opp[j] = opp_reach[j] * sub.sigma[r_node_id][base + j];
            }
            let child_id = sub.nodes[r_node_id].action_next[a];
            let mut child_cfv = std::mem::take(&mut sub.opp_child_cfv[r_node_id]);
            traverse_river_f32_detached(
                b,
                sub,
                scratch,
                pot_bb,
                rake_pct,
                rake_cap_bb,
                child_id,
                traverser,
                own_reach,
                &next_opp,
                pos_disc,
                neg_disc,
                strat_weight,
                &mut child_cfv,
            );
            for i in 0..r {
                out_cfv[i] += child_cfv[i];
            }
            sub.opp_child_cfv[r_node_id] = child_cfv;
            sub.next_reach[r_node_id] = next_opp;
        }
    }
}

pub struct TurnSolverCore {
    pub r_turn: usize,
    pub pot_bb: f64,
    pub rake_pct: f64,
    pub rake_cap_bb: f64,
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

    // Per (turn_leaf_id, branch_idx) river subtree state (f32)
    // Indexed by `turn_node_id`, empty unless `turn_node` is a showdown leaf with remaining stack.
    river_subtrees: Vec<Vec<RiverSubtreeState>>,

    // Reusable O(R) scratch buffers (hoisted for zero-allocation traversal)
    card_sum: [f64; 52],
    lower_card: [f64; 52],
    bucket_card: [f64; 52],
    by_live_idx: Vec<f64>,
    bucket_by_live_idx: Vec<f64>,
    branch_own_r: Vec<f32>,
    branch_opp_r: Vec<f32>,
    branch_cfv_r: Vec<f32>,
    iteration: u32,
}

/// Root summary of a turn solve: per-combo EVs (bb), range EVs (bb) and exploitability (bb).
#[derive(Clone, Debug)]
pub struct TurnRootReport {
    pub oop_combo_evs: Vec<f64>,
    pub ip_combo_evs: Vec<f64>,
    pub oop_ev_bb: f64,
    pub ip_ev_bb: f64,
    pub exploitability_bb: f64,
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
                let subs = branches
                    .iter()
                    .map(|b| RiverSubtreeState::new(*pot_r, *commit, r_nodes.clone(), b.card0.len()))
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

        Self {
            r_turn,
            pot_bb,
            rake_pct,
            rake_cap_bb,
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
            river_subtrees,
            card_sum: [0.0; 52],
            lower_card: [0.0; 52],
            bucket_card: [0.0; 52],
            by_live_idx: vec![0.0; max_r],
            bucket_by_live_idx: vec![0.0; max_r],
            branch_own_r: vec![0.0; max_r],
            branch_opp_r: vec![0.0; max_r],
            branch_cfv_r: vec![0.0; max_r],
            iteration: 0,
        }
    }

    pub fn iteration(&self) -> u32 {
        self.iteration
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
        self.traverse_turn(0, traverser, own_reach, opp_reach, pos_disc, neg_disc, strat_weight, out_cfv);
    }

    /// Evaluates the average strategy of this Turn->River subtree from root node 0.
    pub fn eval_avg_turn_root(&mut self, traverser: u8, opp_reach: &[f64]) -> Vec<f64> {
        self.eval_avg_turn(0, traverser, opp_reach)
    }

    #[inline]
    fn compute_rake(&self, total_pot: f64, has_action: bool) -> f64 {
        if self.rake_pct > 0.0 && has_action {
            let cap = if self.rake_cap_bb > 0.0 {
                self.rake_cap_bb
            } else {
                total_pot
            };
            (total_pot * self.rake_pct).min(cap)
        } else {
            0.0
        }
    }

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
        let b = &self.branches[branch_idx];
        let r = b.card0.len();
        self.card_sum = [0.0; 52];
        let mut total_x = 0.0f64;

        for j in 0..r {
            let x = opp_reach[j] as f64;
            self.by_live_idx[j] = x;
            if x == 0.0 {
                continue;
            }
            total_x += x;
            self.card_sum[b.card0[j] as usize] += x;
            self.card_sum[b.card1[j] as usize] += x;
        }

        let total_pot = pot_at_river + node.invest0 + node.invest1;
        let is_fold = node.terminal_reason == 0;
        let rake_bb = self.compute_rake(total_pot, !is_fold || turn_commit > 0.0 || node.invest0 > 0.0 || node.invest1 > 0.0);

        if is_fold {
            let payoff = if node.player == 0 {
                if traverser == 0 {
                    -(turn_commit + node.invest0)
                } else {
                    self.pot_bb + turn_commit + node.invest0 - rake_bb
                }
            } else if traverser == 0 {
                self.pot_bb + turn_commit + node.invest1 - rake_bb
            } else {
                -(turn_commit + node.invest1)
            };
            for i in 0..r {
                let valid_opp = total_x
                    - self.card_sum[b.card0[i] as usize]
                    - self.card_sum[b.card1[i] as usize]
                    + self.by_live_idx[i];
                out_cfv[i] = (payoff * valid_opp) as f32;
            }
            return;
        }

        let total_commit = turn_commit + node.invest0;
        let win_payoff = self.pot_bb + total_commit - rake_bb;
        let tie_payoff = (self.pot_bb - rake_bb) * 0.5;
        let lose_payoff = -total_commit;

        self.lower_card = [0.0; 52];
        let mut lower_total = 0.0;

        for bk in 0..b.bucket_starts.len() {
            let start = b.bucket_starts[bk];
            let end = b.bucket_ends[bk];
            let mut bucket_total = 0.0;
            self.bucket_card = [0.0; 52];

            for j in start..end {
                let x = opp_reach[j] as f64;
                self.bucket_by_live_idx[j] = x;
                if x == 0.0 {
                    continue;
                }
                bucket_total += x;
                self.bucket_card[b.card0[j] as usize] += x;
                self.bucket_card[b.card1[j] as usize] += x;
            }

            for i in start..end {
                let c0 = b.card0[i] as usize;
                let c1 = b.card1[i] as usize;
                let valid_opp = total_x - self.card_sum[c0] - self.card_sum[c1] + self.by_live_idx[i];
                let win_reach = lower_total - self.lower_card[c0] - self.lower_card[c1];
                let tie_reach = bucket_total - self.bucket_card[c0] - self.bucket_card[c1] + self.bucket_by_live_idx[i];
                let lose_reach = valid_opp - win_reach - tie_reach;
                out_cfv[i] = (win_reach * win_payoff + tie_reach * tie_payoff + lose_reach * lose_payoff) as f32;
            }

            if bucket_total != 0.0 {
                lower_total += bucket_total;
                for c in 0..52 {
                    self.lower_card[c] += self.bucket_card[c];
                }
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn traverse_river_f32(
        &mut self,
        turn_leaf_id: usize,
        branch_idx: usize,
        r_node_id: usize,
        traverser: u8,
        own_reach: &[f32],
        opp_reach: &[f32],
        pos_disc: f32,
        neg_disc: f32,
        strat_weight: f32,
        out_cfv: &mut [f32],
    ) {
        let is_term = self.river_subtrees[turn_leaf_id][branch_idx].nodes[r_node_id].is_terminal;
        if is_term {
            let pot_r = self.river_subtrees[turn_leaf_id][branch_idx].pot_at_river;
            let commit = self.river_subtrees[turn_leaf_id][branch_idx].commit;
            let node_clone = self.river_subtrees[turn_leaf_id][branch_idx].nodes[r_node_id].clone();
            self.eval_river_terminal_f32(branch_idx, pot_r, commit, &node_clone, traverser, opp_reach, out_cfv);
            return;
        }

        let r = self.branches[branch_idx].card0.len();
        let na = self.river_subtrees[turn_leaf_id][branch_idx].nodes[r_node_id].action_next.len();
        let node_player = self.river_subtrees[turn_leaf_id][branch_idx].nodes[r_node_id].player;

        // Current strategy (regret matching)
        {
            let sub = &mut self.river_subtrees[turn_leaf_id][branch_idx];
            let reg = &sub.regrets[r_node_id];
            let sig = &mut sub.sigma[r_node_id];
            let uniform = 1.0f32 / (na as f32);
            for i in 0..r {
                let mut pos_sum = 0.0f32;
                for a in 0..na {
                    let v = reg[a * r + i];
                    if v > 0.0 {
                        pos_sum += v;
                    }
                }
                if pos_sum <= 0.0 {
                    for a in 0..na {
                        sig[a * r + i] = uniform;
                    }
                } else {
                    let inv = 1.0f32 / pos_sum;
                    for a in 0..na {
                        let v = reg[a * r + i];
                        sig[a * r + i] = if v > 0.0 { v * inv } else { 0.0 };
                    }
                }
            }
        }

        if node_player == traverser {
            out_cfv.fill(0.0);
            for a in 0..na {
                let base = a * r;
                let mut next_own = std::mem::take(&mut self.river_subtrees[turn_leaf_id][branch_idx].next_reach[r_node_id]);
                {
                    let sub = &mut self.river_subtrees[turn_leaf_id][branch_idx];
                    for i in 0..r {
                        let s = sub.sigma[r_node_id][base + i];
                        let ow = own_reach[i] * s;
                        next_own[i] = ow;
                        sub.cum_strat[r_node_id][base + i] += strat_weight * ow;
                    }
                }
                let child_id = self.river_subtrees[turn_leaf_id][branch_idx].nodes[r_node_id].action_next[a];
                let mut child_cfv = std::mem::take(&mut self.river_subtrees[turn_leaf_id][branch_idx].action_cfvs[r_node_id][a]);
                self.traverse_river_f32(
                    turn_leaf_id,
                    branch_idx,
                    child_id,
                    traverser,
                    &next_own,
                    opp_reach,
                    pos_disc,
                    neg_disc,
                    strat_weight,
                    &mut child_cfv,
                );
                {
                    let sub = &mut self.river_subtrees[turn_leaf_id][branch_idx];
                    for i in 0..r {
                        out_cfv[i] += sub.sigma[r_node_id][base + i] * child_cfv[i];
                    }
                    sub.action_cfvs[r_node_id][a] = child_cfv;
                    sub.next_reach[r_node_id] = next_own;
                }
            }
            let sub = &mut self.river_subtrees[turn_leaf_id][branch_idx];
            for a in 0..na {
                let base = a * r;
                let child_cfv = &sub.action_cfvs[r_node_id][a];
                let reg = &mut sub.regrets[r_node_id];
                for i in 0..r {
                    let prev = reg[base + i];
                    let disc = if prev >= 0.0 { prev * pos_disc } else { prev * neg_disc };
                    reg[base + i] = disc + (child_cfv[i] - out_cfv[i]);
                }
            }
        } else {
            out_cfv.fill(0.0);
            for a in 0..na {
                let base = a * r;
                let mut next_opp = std::mem::take(&mut self.river_subtrees[turn_leaf_id][branch_idx].next_reach[r_node_id]);
                {
                    let sub = &self.river_subtrees[turn_leaf_id][branch_idx];
                    for j in 0..r {
                        next_opp[j] = opp_reach[j] * sub.sigma[r_node_id][base + j];
                    }
                }
                let child_id = self.river_subtrees[turn_leaf_id][branch_idx].nodes[r_node_id].action_next[a];
                let mut child_cfv = std::mem::take(&mut self.river_subtrees[turn_leaf_id][branch_idx].opp_child_cfv[r_node_id]);
                self.traverse_river_f32(
                    turn_leaf_id,
                    branch_idx,
                    child_id,
                    traverser,
                    own_reach,
                    &next_opp,
                    pos_disc,
                    neg_disc,
                    strat_weight,
                    &mut child_cfv,
                );
                for i in 0..r {
                    out_cfv[i] += child_cfv[i];
                }
                let sub = &mut self.river_subtrees[turn_leaf_id][branch_idx];
                sub.opp_child_cfv[r_node_id] = child_cfv;
                sub.next_reach[r_node_id] = next_opp;
            }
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
                // C1 fix: route turn fold payoffs through the river branches (using hoisted scratch)
                // so folds carry the exact same valid-river card-removal scaling as showdown/river leaves.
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

            #[cfg(feature = "parallel")]
            if has_subtrees && num_branches > 1 {
                let pot_bb = self.pot_bb;
                let rake_pct = self.rake_pct;
                let rake_cap_bb = self.rake_cap_bb;
                let branches = &self.branches;
                let max_r = self.branch_own_r.len();
                let pos_d = pos_disc as f32;
                let neg_d = neg_disc as f32;
                let strat_w = strat_weight as f32;

                let branch_cfvs: Vec<Vec<f32>> = self.river_subtrees[node_id]
                    .par_iter_mut()
                    .enumerate()
                    .map_init(
                        || RiverScratch::new(max_r),
                        |scratch, (b_idx, sub)| {
                            let b = &branches[b_idx];
                            let rb = b.card0.len();
                            for i in 0..rb {
                                let t_idx = b.river_to_turn_idx[i];
                                scratch.own_r[i] = own_reach[t_idx] as f32;
                                scratch.opp_r[i] = opp_reach[t_idx] as f32;
                            }
                            let mut cfv_out = vec![0.0f32; rb];
                            let own_slice = scratch.own_r[..rb].to_vec();
                            let opp_slice = scratch.opp_r[..rb].to_vec();
                            traverse_river_f32_detached(
                                b,
                                sub,
                                scratch,
                                pot_bb,
                                rake_pct,
                                rake_cap_bb,
                                0,
                                traverser,
                                &own_slice,
                                &opp_slice,
                                pos_d,
                                neg_d,
                                strat_w,
                                &mut cfv_out,
                            );
                            cfv_out
                        },
                    )
                    .collect();

                for (b_idx, cfv_r) in branch_cfvs.iter().enumerate() {
                    let b = &self.branches[b_idx];
                    let weight_scale = b.weight * inv_w;
                    scatter_branch_cfv(b, cfv_r, weight_scale, out_cfv);
                }
                return;
            }

            let mut own_r = std::mem::take(&mut self.branch_own_r);
            let mut opp_r = std::mem::take(&mut self.branch_opp_r);
            let mut cfv_r = std::mem::take(&mut self.branch_cfv_r);
            for b_idx in 0..num_branches {
                let rb = self.branches[b_idx].card0.len();
                let weight_scale = self.branches[b_idx].weight * inv_w;
                for i in 0..rb {
                    let t_idx = self.branches[b_idx].river_to_turn_idx[i];
                    own_r[i] = own_reach[t_idx] as f32;
                    opp_r[i] = opp_reach[t_idx] as f32;
                }
                if has_subtrees {
                    self.traverse_river_f32(
                        node_id,
                        b_idx,
                        0,
                        traverser,
                        &own_r[..rb],
                        &opp_r[..rb],
                        pos_disc as f32,
                        neg_disc as f32,
                        strat_weight as f32,
                        &mut cfv_r[..rb],
                    );
                } else {
                    self.eval_river_terminal_f32(
                        b_idx,
                        self.pot_bb + commit * 2.0,
                        commit,
                        &showdown_dummy,
                        traverser,
                        &opp_r[..rb],
                        &mut cfv_r[..rb],
                    );
                }
                scatter_branch_cfv(&self.branches[b_idx], &cfv_r[..rb], weight_scale, out_cfv);
            }
            self.branch_own_r = own_r;
            self.branch_opp_r = opp_r;
            self.branch_cfv_r = cfv_r;
            return;
        }

        let na = self.turn_nodes[node_id].action_next.len();
        let node_player = self.turn_nodes[node_id].player;
        {
            let reg = &self.turn_regrets[node_id];
            let sig = &mut self.turn_sigma[node_id];
            let uniform = 1.0 / (na as f64);
            for i in 0..r {
                let mut pos_sum = 0.0;
                for a in 0..na {
                    let v = reg[a * r + i];
                    if v > 0.0 { pos_sum += v; }
                }
                if pos_sum <= 0.0 {
                    for a in 0..na { sig[a * r + i] = uniform; }
                } else {
                    let inv = 1.0 / pos_sum;
                    for a in 0..na {
                        let v = reg[a * r + i];
                        sig[a * r + i] = if v > 0.0 { v * inv } else { 0.0 };
                    }
                }
            }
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

            self.traverse_turn(0, 0, &unit, &ip_p, pos_disc, neg_disc, strat_weight, &mut root_cfv);
            self.traverse_turn(0, 1, &unit, &oop_p, pos_disc, neg_disc, strat_weight, &mut root_cfv);
        }
    }

    pub fn avg_turn_strategy_for_node(&self, node_id: usize) -> Vec<f64> {
        let node = &self.turn_nodes[node_id];
        if node.is_terminal {
            return Vec::new();
        }
        let r = self.r_turn;
        let na = node.action_next.len();
        let cum = &self.turn_cum_strat[node_id];
        let mut avg = vec![0.0; na * r];
        let uniform = 1.0 / (na as f64);
        for i in 0..r {
            let mut sum = 0.0;
            for a in 0..na { sum += cum[a * r + i]; }
            if sum <= 0.0 {
                for a in 0..na { avg[a * r + i] = uniform; }
            } else {
                let inv = 1.0 / sum;
                for a in 0..na { avg[a * r + i] = cum[a * r + i] * inv; }
            }
        }
        avg
    }

    fn avg_river_strategy_for_node(sub: &RiverSubtreeState, r_node_id: usize, r_branch: usize) -> Vec<f32> {
        let node = &sub.nodes[r_node_id];
        if node.is_terminal {
            return Vec::new();
        }
        let na = node.action_next.len();
        let cum = &sub.cum_strat[r_node_id];
        let mut avg = vec![0.0f32; na * r_branch];
        let uniform = 1.0f32 / (na as f32);
        for i in 0..r_branch {
            let mut sum = 0.0f32;
            for a in 0..na { sum += cum[a * r_branch + i]; }
            if sum <= 0.0 {
                for a in 0..na { avg[a * r_branch + i] = uniform; }
            } else {
                let inv = 1.0f32 / sum;
                for a in 0..na { avg[a * r_branch + i] = cum[a * r_branch + i] * inv; }
            }
        }
        avg
    }

    fn br_river_f32(
        &mut self,
        turn_leaf_id: usize,
        branch_idx: usize,
        r_node_id: usize,
        br_player: u8,
        opp_reach: &[f32],
    ) -> Vec<f32> {
        let rb = self.branches[branch_idx].card0.len();
        let (is_term, node_clone, pot_r, commit, node_player, action_next) = {
            let sub = &self.river_subtrees[turn_leaf_id][branch_idx];
            let node = &sub.nodes[r_node_id];
            (
                node.is_terminal,
                if node.is_terminal { Some(node.clone()) } else { None },
                sub.pot_at_river,
                sub.commit,
                node.player,
                node.action_next.clone(),
            )
        };
        if is_term {
            let mut out = vec![0.0f32; rb];
            self.eval_river_terminal_f32(
                branch_idx,
                pot_r,
                commit,
                node_clone.as_ref().unwrap(),
                br_player,
                opp_reach,
                &mut out,
            );
            return out;
        }
        if node_player == br_player {
            let mut best = vec![f32::NEG_INFINITY; rb];
            for &child_id in &action_next {
                let child_val = self.br_river_f32(turn_leaf_id, branch_idx, child_id, br_player, opp_reach);
                for i in 0..rb {
                    if child_val[i] > best[i] {
                        best[i] = child_val[i];
                    }
                }
            }
            best
        } else {
            let avg = Self::avg_river_strategy_for_node(
                &self.river_subtrees[turn_leaf_id][branch_idx],
                r_node_id,
                rb,
            );
            let mut sum = vec![0.0f32; rb];
            let mut next_opp = vec![0.0f32; rb];
            for (a, &child_id) in action_next.iter().enumerate() {
                let base = a * rb;
                for j in 0..rb {
                    next_opp[j] = opp_reach[j] * avg[base + j];
                }
                let child_val = self.br_river_f32(turn_leaf_id, branch_idx, child_id, br_player, &next_opp);
                for i in 0..rb {
                    sum[i] += child_val[i];
                }
            }
            sum
        }
    }

    fn br_turn(&mut self, node_id: usize, br_player: u8, opp_reach: &[f64]) -> Vec<f64> {
        let r = self.r_turn;
        let node = self.turn_nodes[node_id].clone();
        if node.is_terminal {
            let mut out = vec![0.0f64; r];
            let inv_w = 1.0 / self.total_river_weight;
            let num_branches = self.branches.len();
            let is_fold = node.terminal_reason == 0;
            let has_subtrees = !is_fold && !self.river_subtrees[node_id].is_empty();
            let commit = node.invest0;
            let showdown_dummy = RiverNodeFlat {
                is_terminal: true,
                player: 0,
                terminal_reason: 1,
                invest0: 0.0,
                invest1: 0.0,
                action_next: Vec::new(),
            };
            for b_idx in 0..num_branches {
                let rb = self.branches[b_idx].card0.len();
                let ws = self.branches[b_idx].weight * inv_w;
                let mut opp_r = vec![0.0f32; rb];
                for i in 0..rb {
                    opp_r[i] = opp_reach[self.branches[b_idx].river_to_turn_idx[i]] as f32;
                }
                let cfv_r = if is_fold {
                    let mut v = vec![0.0f32; rb];
                    self.eval_river_terminal_f32(b_idx, self.pot_bb, 0.0, &node, br_player, &opp_r, &mut v);
                    v
                } else if has_subtrees {
                    self.br_river_f32(node_id, b_idx, 0, br_player, &opp_r)
                } else {
                    let mut v = vec![0.0f32; rb];
                    self.eval_river_terminal_f32(
                        b_idx,
                        self.pot_bb + commit * 2.0,
                        commit,
                        &showdown_dummy,
                        br_player,
                        &opp_r,
                        &mut v,
                    );
                    v
                };
                scatter_branch_cfv(&self.branches[b_idx], &cfv_r, ws, &mut out);
            }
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
        TurnRootReport {
            oop_combo_evs: oop_ev,
            ip_combo_evs: ip_ev,
            oop_ev_bb: if oop_z > 1e-12 { oop_ev_num / oop_z } else { 0.0 },
            ip_ev_bb: if ip_z > 1e-12 { ip_ev_num / ip_z } else { 0.0 },
            exploitability_bb: expl_bb,
        }
    }

    fn eval_avg_river_f32(
        &mut self,
        turn_leaf_id: usize,
        branch_idx: usize,
        r_node_id: usize,
        traverser: u8,
        opp_reach: &[f32],
    ) -> Vec<f32> {
        let rb = self.branches[branch_idx].card0.len();
        let (is_term, node_clone, pot_r, commit, node_player, action_next) = {
            let sub = &self.river_subtrees[turn_leaf_id][branch_idx];
            let node = &sub.nodes[r_node_id];
            (
                node.is_terminal,
                if node.is_terminal { Some(node.clone()) } else { None },
                sub.pot_at_river,
                sub.commit,
                node.player,
                node.action_next.clone(),
            )
        };
        if is_term {
            let mut out = vec![0.0f32; rb];
            self.eval_river_terminal_f32(
                branch_idx,
                pot_r,
                commit,
                node_clone.as_ref().unwrap(),
                traverser,
                opp_reach,
                &mut out,
            );
            return out;
        }
        let avg = Self::avg_river_strategy_for_node(
            &self.river_subtrees[turn_leaf_id][branch_idx],
            r_node_id,
            rb,
        );
        let mut sum = vec![0.0f32; rb];
        if node_player == traverser {
            for (a, &child_id) in action_next.iter().enumerate() {
                let base = a * rb;
                let child_val = self.eval_avg_river_f32(turn_leaf_id, branch_idx, child_id, traverser, opp_reach);
                for i in 0..rb {
                    sum[i] += avg[base + i] * child_val[i];
                }
            }
        } else {
            let mut next_opp = vec![0.0f32; rb];
            for (a, &child_id) in action_next.iter().enumerate() {
                let base = a * rb;
                for j in 0..rb {
                    next_opp[j] = opp_reach[j] * avg[base + j];
                }
                let child_val = self.eval_avg_river_f32(turn_leaf_id, branch_idx, child_id, traverser, &next_opp);
                for i in 0..rb {
                    sum[i] += child_val[i];
                }
            }
        }
        sum
    }

    fn eval_avg_turn(&mut self, node_id: usize, traverser: u8, opp_reach: &[f64]) -> Vec<f64> {
        let r = self.r_turn;
        let node = self.turn_nodes[node_id].clone();
        if node.is_terminal {
            let mut out = vec![0.0f64; r];
            let inv_w = 1.0 / self.total_river_weight;
            let num_branches = self.branches.len();
            let is_fold = node.terminal_reason == 0;
            let has_subtrees = !is_fold && !self.river_subtrees[node_id].is_empty();
            let commit = node.invest0;
            let showdown_dummy = RiverNodeFlat {
                is_terminal: true,
                player: 0,
                terminal_reason: 1,
                invest0: 0.0,
                invest1: 0.0,
                action_next: Vec::new(),
            };
            for b_idx in 0..num_branches {
                let rb = self.branches[b_idx].card0.len();
                let ws = self.branches[b_idx].weight * inv_w;
                let mut opp_r = vec![0.0f32; rb];
                for i in 0..rb {
                    opp_r[i] = opp_reach[self.branches[b_idx].river_to_turn_idx[i]] as f32;
                }
                let cfv_r = if is_fold {
                    let mut v = vec![0.0f32; rb];
                    self.eval_river_terminal_f32(b_idx, self.pot_bb, 0.0, &node, traverser, &opp_r, &mut v);
                    v
                } else if has_subtrees {
                    self.eval_avg_river_f32(node_id, b_idx, 0, traverser, &opp_r)
                } else {
                    let mut v = vec![0.0f32; rb];
                    self.eval_river_terminal_f32(
                        b_idx,
                        self.pot_bb + commit * 2.0,
                        commit,
                        &showdown_dummy,
                        traverser,
                        &opp_r,
                        &mut v,
                    );
                    v
                };
                scatter_branch_cfv(&self.branches[b_idx], &cfv_r, ws, &mut out);
            }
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

    /// Computes exact normalized per-combo root EVs (in bb) for ALL live turn combos — including
    /// zero-reach combos — by dividing each combo's 2-street average-strategy CFV by its exact
    /// weighted valid-river opponent reach mass.
    pub fn compute_root_combo_evs(&mut self) -> (Vec<f64>, Vec<f64>) {
        let oop_p = self.oop_prior.clone();
        let ip_p = self.ip_prior.clone();
        let oop_cfv = self.eval_avg_turn(0, 0, &ip_p);
        let ip_cfv = self.eval_avg_turn(0, 1, &oop_p);

        let inv_w = 1.0 / self.total_river_weight;
        let mut oop_valid_opp = vec![0.0f64; self.r_turn];
        let mut ip_valid_opp = vec![0.0f64; self.r_turn];

        for b in &self.branches {
            let rb = b.card0.len();
            let ws = b.weight * inv_w;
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
            for i in 0..rb {
                let t = b.river_to_turn_idx[i];
                let c0 = b.card0[i] as usize;
                let c1 = b.card1[i] as usize;
                let vo_ip = ip_tot - ip_card[c0] - ip_card[c1] + ip_p[t];
                let vo_oop = oop_tot - oop_card[c0] - oop_card[c1] + oop_p[t];
                oop_valid_opp[t] += vo_ip * ws;
                ip_valid_opp[t] += vo_oop * ws;
                for perm in &b.iso_perms {
                    oop_valid_opp[perm[t]] += vo_ip * ws;
                    ip_valid_opp[perm[t]] += vo_oop * ws;
                }
            }
        }

        let mut oop_ev = vec![0.0f64; self.r_turn];
        let mut ip_ev = vec![0.0f64; self.r_turn];
        for i in 0..self.r_turn {
            oop_ev[i] = if oop_valid_opp[i] > 1e-12 { oop_cfv[i] / oop_valid_opp[i] } else { 0.0 };
            ip_ev[i] = if ip_valid_opp[i] > 1e-12 { ip_cfv[i] / ip_valid_opp[i] } else { 0.0 };
        }
        (oop_ev, ip_ev)
    }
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
                    nodes, pot_bb, eff_stack_bb, bet_pcts, raise_pcts, raise_cap, include_all_in,
                    opp, invest0, invest1, raises_used, false, true,
                );
                nexts.push(ch);
            }
            // Bets
            let mut seen: Vec<f64> = Vec::new();
            for &pct in bet_pcts {
                let mut amt = snap_half(cur_pot * pct).max(1.0);
                if amt >= rem_stack - 0.25 {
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
                    nodes, pot_bb, eff_stack_bb, bet_pcts, raise_pcts, raise_cap, include_all_in,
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
                    if raise_to >= eff_stack_bb - 0.25 {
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
                        nodes, pot_bb, eff_stack_bb, bet_pcts, raise_pcts, raise_cap, include_all_in,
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
        &mut nodes, pot_bb, eff_stack_bb, bet_pcts, raise_pcts, raise_cap, include_all_in,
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
    let r_turn = turn_card0.len();
    let mut blocked = [false; 52];
    for &b in &board {
        blocked[b as usize] = true;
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

    // 2. Partition the 48 unblocked river cards into exact G-orbits
    let mut visited = [false; 52];
    let mut branches = Vec::with_capacity(48);
    for river_card in 0..52u8 {
        if blocked[river_card as usize] || visited[river_card as usize] {
            continue;
        }
        visited[river_card as usize] = true;

        let mut iso_perms = Vec::new();
        for (perm, turn_perm) in &stabilizer {
            let twin = permute_card_suit(river_card, perm);
            if !visited[twin as usize] {
                visited[twin as usize] = true;
                iso_perms.push(turn_perm.clone());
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
        branches.push(RiverBranchSpec {
            weight: 1.0,
            card0: b_c0,
            card1: b_c1,
            river_to_turn_idx: b_map,
            bucket_starts: starts,
            bucket_ends: ends,
            iso_perms,
        });
    }
    branches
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
                weight: 1.0,
                card0: b_c0,
                card1: b_c1,
                river_to_turn_idx: b_map,
                bucket_starts: starts,
                bucket_ends: ends,
                iso_perms: Vec::new(),
            });
        }
        branches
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
}
