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

    // Reusable O(R) scratch buffers
    card_sum: [f64; 52],
    lower_card: [f64; 52],
    bucket_card: [f64; 52],
    by_live_idx: Vec<f64>,
    bucket_by_live_idx: Vec<f64>,
    iteration: u32,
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
        let r_turn = turn_card0.len();
        let n_turn = turn_nodes.len();
        let total_river_weight: f64 = branches.iter().map(|b| b.weight).sum::<f64>().max(1.0);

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
            iteration: 0,
        }
    }

    pub fn iteration(&self) -> u32 {
        self.iteration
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
                let inv0 = self.turn_nodes[node_id].invest0;
                let inv1 = self.turn_nodes[node_id].invest1;
                let folder = self.turn_nodes[node_id].player;
                let rake_bb = self.compute_rake(self.pot_bb + inv0 + inv1, inv0 > 0.0 || inv1 > 0.0);
                let payoff = if folder == 0 {
                    if traverser == 0 { -inv0 } else { self.pot_bb + inv0 - rake_bb }
                } else if traverser == 0 {
                    self.pot_bb + inv1 - rake_bb
                } else {
                    -inv1
                };
                self.card_sum = [0.0; 52];
                let mut total_x = 0.0;
                for j in 0..r {
                    let x = opp_reach[j];
                    self.by_live_idx[j] = x;
                    if x == 0.0 { continue; }
                    total_x += x;
                    self.card_sum[self.turn_card0[j] as usize] += x;
                    self.card_sum[self.turn_card1[j] as usize] += x;
                }
                for i in 0..r {
                    let valid_opp = total_x
                        - self.card_sum[self.turn_card0[i] as usize]
                        - self.card_sum[self.turn_card1[i] as usize]
                        + self.by_live_idx[i];
                    out_cfv[i] = payoff * valid_opp;
                }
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

            for b_idx in 0..num_branches {
                let rb = self.branches[b_idx].card0.len();
                let weight_scale = self.branches[b_idx].weight * inv_w;
                let mut own_r = vec![0.0f32; rb];
                let mut opp_r = vec![0.0f32; rb];
                for i in 0..rb {
                    let t_idx = self.branches[b_idx].river_to_turn_idx[i];
                    own_r[i] = own_reach[t_idx] as f32;
                    opp_r[i] = opp_reach[t_idx] as f32;
                }
                let mut cfv_r = vec![0.0f32; rb];
                if has_subtrees {
                    self.traverse_river_f32(
                        node_id,
                        b_idx,
                        0,
                        traverser,
                        &own_r,
                        &opp_r,
                        pos_disc as f32,
                        neg_disc as f32,
                        strat_weight as f32,
                        &mut cfv_r,
                    );
                } else {
                    self.eval_river_terminal_f32(
                        b_idx,
                        self.pot_bb + commit * 2.0,
                        commit,
                        &showdown_dummy,
                        traverser,
                        &opp_r,
                        &mut cfv_r,
                    );
                }
                for i in 0..rb {
                    let t_idx = self.branches[b_idx].river_to_turn_idx[i];
                    out_cfv[t_idx] += (cfv_r[i] as f64) * weight_scale;
                }
            }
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
            let strat_weight = (t / (t + 1.0)).powf(self.gamma);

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
}
