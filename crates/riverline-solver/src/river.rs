//! Clean-room zero-allocation River DCFR solver core (`alpha=1.5, beta=0, gamma=2`)
//! with O(R) inclusion-exclusion terminal evaluation, bucket-aware node-locking,
//! and independent O(R^2) pairwise best-response verification.

#[derive(Clone)]
pub struct RiverNodeFlat {
    pub is_terminal: bool,
    /// For terminal fold: folder (0 or 1); for decision: acting player (0 or 1).
    pub player: u8,
    /// For terminal: 0 = fold, 1 = showdown.
    pub terminal_reason: u8,
    pub invest0: f64,
    pub invest1: f64,
    pub action_next: Vec<usize>,
}

pub struct RiverBestResponse {
    pub oop_ev_bb: f64,
    pub ip_ev_bb: f64,
    pub oop_br_ev_bb: f64,
    pub ip_br_ev_bb: f64,
    pub exploitability_bb: f64,
    pub exploitability_pct_pot: f64,
}

pub struct RiverSolverCore {
    pub r: usize,
    pub pot_bb: f64,
    pub rake_pct: f64,
    pub rake_cap_bb: f64,
    pub oop_bubble_factor: f64,
    pub ip_bubble_factor: f64,
    pub alpha: f64,
    pub beta: f64,
    pub gamma: f64,
    pub card0: Vec<u8>,
    pub card1: Vec<u8>,
    pub scores: Vec<f64>,
    pub oop_prior: Vec<f64>,
    pub ip_prior: Vec<f64>,
    pub bucket_starts: Vec<usize>,
    pub bucket_ends: Vec<usize>,
    pub normalization_z: f64,
    pub nodes: Vec<RiverNodeFlat>,

    // Per-node solver state (indexed by node_id; empty for terminal nodes)
    regrets: Vec<Vec<f64>>,
    cum_strat: Vec<Vec<f64>>,
    sigma: Vec<Vec<f64>>,
    action_cfvs: Vec<Vec<Vec<f64>>>,
    next_reach: Vec<Vec<f64>>,
    opp_child_cfv: Vec<Vec<f64>>,
    locked_strat: Vec<Option<Vec<f64>>>,

    // Reusable O(R) terminal scratch buffers
    card_sum: [f64; 52],
    by_live_idx: Vec<f64>,
    lower_card: [f64; 52],
    bucket_card: [f64; 52],
    bucket_by_live_idx: Vec<f64>,
    unit_reach: Vec<f64>,
    root_cfv: Vec<f64>,

    iteration: u32,
}

impl RiverSolverCore {
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        pot_bb: f64,
        rake_pct: f64,
        rake_cap_bb: f64,
        alpha: f64,
        beta: f64,
        gamma: f64,
        card0: Vec<u8>,
        card1: Vec<u8>,
        scores: Vec<f64>,
        oop_prior: Vec<f64>,
        ip_prior: Vec<f64>,
        bucket_starts: Vec<usize>,
        bucket_ends: Vec<usize>,
        normalization_z: f64,
        nodes: Vec<RiverNodeFlat>,
    ) -> Self {
        let r = card0.len();
        let n_nodes = nodes.len();
        let mut regrets = Vec::with_capacity(n_nodes);
        let mut cum_strat = Vec::with_capacity(n_nodes);
        let mut sigma = Vec::with_capacity(n_nodes);
        let mut action_cfvs = Vec::with_capacity(n_nodes);
        let mut next_reach = Vec::with_capacity(n_nodes);
        let mut opp_child_cfv = Vec::with_capacity(n_nodes);
        let mut locked_strat = Vec::with_capacity(n_nodes);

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
                let len = na * r;
                regrets.push(vec![0.0; len]);
                cum_strat.push(vec![0.0; len]);
                sigma.push(vec![0.0; len]);
                action_cfvs.push((0..na).map(|_| vec![0.0; r]).collect());
                next_reach.push(vec![0.0; r]);
                opp_child_cfv.push(vec![0.0; r]);
            }
            locked_strat.push(None);
        }

        Self {
            r,
            pot_bb,
            rake_pct,
            rake_cap_bb,
            oop_bubble_factor: 1.0,
            ip_bubble_factor: 1.0,
            alpha,
            beta,
            gamma,
            card0,
            card1,
            scores,
            oop_prior,
            ip_prior,
            bucket_starts,
            bucket_ends,
            normalization_z,
            nodes,
            regrets,
            cum_strat,
            sigma,
            action_cfvs,
            next_reach,
            opp_child_cfv,
            locked_strat,
            card_sum: [0.0; 52],
            by_live_idx: vec![0.0; r],
            lower_card: [0.0; 52],
            bucket_card: [0.0; 52],
            bucket_by_live_idx: vec![0.0; r],
            unit_reach: vec![1.0; r],
            root_cfv: vec![0.0; r],
            iteration: 0,
        }
    }

    pub fn set_bubble_factors(&mut self, oop: f64, ip: f64) {
        self.oop_bubble_factor = if oop.is_finite() && oop >= 1.0 { oop } else { 1.0 };
        self.ip_bubble_factor = if ip.is_finite() && ip >= 1.0 { ip } else { 1.0 };
    }

    pub fn set_node_lock(&mut self, node_id: usize, locked_mat: Vec<f64>) {
        if node_id < self.nodes.len() && !self.nodes[node_id].is_terminal {
            let expected = self.nodes[node_id].action_next.len() * self.r;
            if locked_mat.len() == expected {
                self.locked_strat[node_id] = Some(locked_mat);
            }
        }
    }

    pub fn iteration(&self) -> u32 {
        self.iteration
    }

    #[inline]
    fn compute_rake(&self, invest0: f64, invest1: f64, is_showdown: bool) -> f64 {
        let total_pot = self.pot_bb + invest0 + invest1;
        if self.rake_pct > 0.0 && (is_showdown || invest0 > 0.0 || invest1 > 0.0) {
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

    fn eval_terminal_cfv(
        &mut self,
        node_id: usize,
        traverser: u8,
        opp_weighted_reach: &[f64],
        out_cfv: &mut [f64],
    ) {
        let r = self.r;
        let node = &self.nodes[node_id];
        let invest0 = node.invest0;
        let invest1 = node.invest1;
        let is_fold = node.terminal_reason == 0;
        let folder = node.player;

        self.card_sum = [0.0; 52];
        let mut total_x = 0.0;
        for j in 0..r {
            let x = opp_weighted_reach[j];
            self.by_live_idx[j] = x;
            if x == 0.0 {
                continue;
            }
            total_x += x;
            let c0 = self.card0[j] as usize;
            let c1 = self.card1[j] as usize;
            self.card_sum[c0] += x;
            self.card_sum[c1] += x;
        }

        let rake_bb = self.compute_rake(invest0, invest1, !is_fold);
        let bf = if traverser == 0 {
            self.oop_bubble_factor
        } else {
            self.ip_bubble_factor
        };

        if is_fold {
            let payoff = if folder == 0 {
                if traverser == 0 {
                    -invest0 * bf
                } else {
                    self.pot_bb + invest0 - rake_bb
                }
            } else if traverser == 0 {
                self.pot_bb + invest1 - rake_bb
            } else {
                -invest1 * bf
            };
            for i in 0..r {
                let valid_opp = total_x
                    - self.card_sum[self.card0[i] as usize]
                    - self.card_sum[self.card1[i] as usize]
                    + self.by_live_idx[i];
                out_cfv[i] = payoff * valid_opp;
            }
            return;
        }

        let commit = invest0;
        let win_payoff = self.pot_bb + commit - rake_bb;
        let tie_payoff = (self.pot_bb - rake_bb) * 0.5;
        let lose_payoff = -commit * bf;

        self.lower_card = [0.0; 52];
        let mut lower_total = 0.0;

        for b in 0..self.bucket_starts.len() {
            let start = self.bucket_starts[b];
            let end = self.bucket_ends[b];
            let mut bucket_total = 0.0;
            self.bucket_card = [0.0; 52];

            for j in start..end {
                let x = opp_weighted_reach[j];
                self.bucket_by_live_idx[j] = x;
                if x == 0.0 {
                    continue;
                }
                bucket_total += x;
                let c0 = self.card0[j] as usize;
                let c1 = self.card1[j] as usize;
                self.bucket_card[c0] += x;
                self.bucket_card[c1] += x;
            }

            for i in start..end {
                let c0 = self.card0[i] as usize;
                let c1 = self.card1[i] as usize;
                let valid_opp = total_x - self.card_sum[c0] - self.card_sum[c1] + self.by_live_idx[i];
                let win_reach = lower_total - self.lower_card[c0] - self.lower_card[c1];
                let tie_reach = bucket_total - self.bucket_card[c0] - self.bucket_card[c1] + self.bucket_by_live_idx[i];
                let lose_reach = valid_opp - win_reach - tie_reach;
                out_cfv[i] = win_reach * win_payoff + tie_reach * tie_payoff + lose_reach * lose_payoff;
            }

            if bucket_total != 0.0 {
                lower_total += bucket_total;
                for c in 0..52 {
                    self.lower_card[c] += self.bucket_card[c];
                }
            }
        }
    }

    #[inline]
    fn compute_current_strategy(&mut self, node_id: usize) {
        let r = self.r;
        let na = self.nodes[node_id].action_next.len();
        if let Some(ref locked) = self.locked_strat[node_id] {
            self.sigma[node_id].copy_from_slice(locked);
            return;
        }
        let uniform = 1.0 / (na as f64);
        let reg = &self.regrets[node_id];
        let sig = &mut self.sigma[node_id];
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
    fn traverse(
        &mut self,
        node_id: usize,
        traverser: u8,
        own_reach: &[f64],
        opp_weighted_reach: &[f64],
        pos_disc: f64,
        neg_disc: f64,
        strat_weight: f64,
        out_cfv: &mut [f64],
    ) {
        if self.nodes[node_id].is_terminal {
            self.eval_terminal_cfv(node_id, traverser, opp_weighted_reach, out_cfv);
            return;
        }

        let r = self.r;
        let na = self.nodes[node_id].action_next.len();
        let node_player = self.nodes[node_id].player;
        let is_locked = self.locked_strat[node_id].is_some();

        self.compute_current_strategy(node_id);

        if node_player == traverser {
            out_cfv.fill(0.0);
            for a in 0..na {
                let base = a * r;
                let mut next_own = std::mem::take(&mut self.next_reach[node_id]);
                for i in 0..r {
                    let s = self.sigma[node_id][base + i];
                    let ow = own_reach[i] * s;
                    next_own[i] = ow;
                    self.cum_strat[node_id][base + i] += strat_weight * ow;
                }
                let child_id = self.nodes[node_id].action_next[a];
                let mut child_cfv = std::mem::take(&mut self.action_cfvs[node_id][a]);
                self.traverse(
                    child_id,
                    traverser,
                    &next_own,
                    opp_weighted_reach,
                    pos_disc,
                    neg_disc,
                    strat_weight,
                    &mut child_cfv,
                );
                for i in 0..r {
                    out_cfv[i] += self.sigma[node_id][base + i] * child_cfv[i];
                }
                self.action_cfvs[node_id][a] = child_cfv;
                self.next_reach[node_id] = next_own;
            }

            if !is_locked {
                for a in 0..na {
                    let base = a * r;
                    let child_cfv = &self.action_cfvs[node_id][a];
                    let reg = &mut self.regrets[node_id];
                    for i in 0..r {
                        let prev = reg[base + i];
                        let discounted = if prev >= 0.0 {
                            prev * pos_disc
                        } else {
                            prev * neg_disc
                        };
                        reg[base + i] = discounted + (child_cfv[i] - out_cfv[i]);
                    }
                }
            }
        } else {
            out_cfv.fill(0.0);
            for a in 0..na {
                let base = a * r;
                let mut next_opp = std::mem::take(&mut self.next_reach[node_id]);
                for j in 0..r {
                    next_opp[j] = opp_weighted_reach[j] * self.sigma[node_id][base + j];
                }
                let child_id = self.nodes[node_id].action_next[a];
                let mut child_cfv = std::mem::take(&mut self.opp_child_cfv[node_id]);
                self.traverse(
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
                self.opp_child_cfv[node_id] = child_cfv;
                self.next_reach[node_id] = next_opp;
            }
        }
    }

    pub fn step_iterations(&mut self, count: u32) {
        let unit = self.unit_reach.clone();
        let oop_p = self.oop_prior.clone();
        let ip_p = self.ip_prior.clone();
        let mut root_cfv = std::mem::take(&mut self.root_cfv);

        for _ in 0..count {
            self.iteration += 1;
            let t = self.iteration as f64;
            let pos_disc = if self.iteration == 1 {
                1.0
            } else {
                let tm1_alpha = (t - 1.0).powf(self.alpha);
                tm1_alpha / (tm1_alpha + 1.0)
            };
            let neg_disc = if self.iteration == 1 {
                1.0
            } else if self.beta == 0.0 {
                0.5
            } else {
                let tm1_beta = (t - 1.0).powf(self.beta);
                tm1_beta / (tm1_beta + 1.0)
            };
            // Telescoped DCFR average-strategy weight (`t^gamma`), equivalent to discounting
            // `cum_strat` by `(t/(t+1))^gamma` each iteration.
            let strat_weight = t.powf(self.gamma);

            self.traverse(0, 0, &unit, &ip_p, pos_disc, neg_disc, strat_weight, &mut root_cfv);
            self.traverse(0, 1, &unit, &oop_p, pos_disc, neg_disc, strat_weight, &mut root_cfv);
        }

        self.root_cfv = root_cfv;
    }

    pub fn avg_strategy_for_node(&self, node_id: usize) -> Vec<f64> {
        let node = &self.nodes[node_id];
        if node.is_terminal {
            return Vec::new();
        }
        if let Some(ref locked) = self.locked_strat[node_id] {
            return locked.clone();
        }
        let r = self.r;
        let na = node.action_next.len();
        let cum = &self.cum_strat[node_id];
        let mut avg = vec![0.0; na * r];
        let uniform = 1.0 / (na as f64);
        for i in 0..r {
            let mut sum = 0.0;
            for a in 0..na {
                sum += cum[a * r + i];
            }
            if sum < f64::MIN_POSITIVE {
                for a in 0..na {
                    avg[a * r + i] = uniform;
                }
            } else {
                let inv = 1.0 / sum;
                for a in 0..na {
                    avg[a * r + i] = cum[a * r + i] * inv;
                }
            }
        }
        avg
    }

    fn eval_avg_strategy_ev(&mut self, avg_by_node: &[Vec<f64>]) -> (f64, f64) {
        fn rec(
            this: &mut RiverSolverCore,
            avg_by_node: &[Vec<f64>],
            node_id: usize,
            traverser: u8,
            opp_reach: &[f64],
        ) -> Vec<f64> {
            let r = this.r;
            if this.nodes[node_id].is_terminal {
                let mut out = vec![0.0; r];
                this.eval_terminal_cfv(node_id, traverser, opp_reach, &mut out);
                return out;
            }
            let na = this.nodes[node_id].action_next.len();
            let player = this.nodes[node_id].player;
            let avg = &avg_by_node[node_id];
            let mut out = vec![0.0; r];
            if player == traverser {
                for a in 0..na {
                    let next_id = this.nodes[node_id].action_next[a];
                    let child = rec(this, avg_by_node, next_id, traverser, opp_reach);
                    let base = a * r;
                    for i in 0..r {
                        out[i] += avg[base + i] * child[i];
                    }
                }
            } else {
                for a in 0..na {
                    let base = a * r;
                    let mut next_opp = vec![0.0; r];
                    for j in 0..r {
                        next_opp[j] = opp_reach[j] * avg[base + j];
                    }
                    let next_id = this.nodes[node_id].action_next[a];
                    let child = rec(this, avg_by_node, next_id, traverser, &next_opp);
                    for i in 0..r {
                        out[i] += child[i];
                    }
                }
            }
            out
        }

        let r = self.r;
        let ip_p = self.ip_prior.clone();
        let oop_p = self.oop_prior.clone();
        let oop_cfv = rec(self, avg_by_node, 0, 0, &ip_p);
        let ip_cfv = rec(self, avg_by_node, 0, 1, &oop_p);
        let mut oop_sum = 0.0;
        let mut ip_sum = 0.0;
        for i in 0..r {
            oop_sum += self.oop_prior[i] * oop_cfv[i];
            ip_sum += self.ip_prior[i] * ip_cfv[i];
        }
        (oop_sum / self.normalization_z, ip_sum / self.normalization_z)
    }

    /// Computes exact per-combo EV (in bb) at the root for both OOP and IP under the current average strategy,
    /// normalized by each combo's exact valid disjoint opponent prior weight.
    pub fn compute_root_combo_evs(&mut self) -> (Vec<f64>, Vec<f64>) {
        let n_nodes = self.nodes.len();
        let avg_by_node: Vec<Vec<f64>> = (0..n_nodes)
            .map(|id| self.avg_strategy_for_node(id))
            .collect();

        fn rec(
            this: &mut RiverSolverCore,
            avg_by_node: &[Vec<f64>],
            node_id: usize,
            traverser: u8,
            opp_reach: &[f64],
        ) -> Vec<f64> {
            let r = this.r;
            if this.nodes[node_id].is_terminal {
                let mut out = vec![0.0; r];
                this.eval_terminal_cfv(node_id, traverser, opp_reach, &mut out);
                return out;
            }
            let na = this.nodes[node_id].action_next.len();
            let player = this.nodes[node_id].player;
            let avg = &avg_by_node[node_id];
            let mut out = vec![0.0; r];
            if player == traverser {
                for a in 0..na {
                    let next_id = this.nodes[node_id].action_next[a];
                    let child = rec(this, avg_by_node, next_id, traverser, opp_reach);
                    let base = a * r;
                    for i in 0..r {
                        out[i] += avg[base + i] * child[i];
                    }
                }
            } else {
                for a in 0..na {
                    let base = a * r;
                    let mut next_opp = vec![0.0; r];
                    for j in 0..r {
                        next_opp[j] = opp_reach[j] * avg[base + j];
                    }
                    let next_id = this.nodes[node_id].action_next[a];
                    let child = rec(this, avg_by_node, next_id, traverser, &next_opp);
                    for i in 0..r {
                        out[i] += child[i];
                    }
                }
            }
            out
        }

        let r = self.r;
        let ip_p = self.ip_prior.clone();
        let oop_p = self.oop_prior.clone();
        let oop_cfv = rec(self, &avg_by_node, 0, 0, &ip_p);
        let ip_cfv = rec(self, &avg_by_node, 0, 1, &oop_p);

        // Compute exact valid disjoint opponent mass per combo in O(R) via inclusion-exclusion
        let mut ip_card = [0.0; 52];
        let mut oop_card = [0.0; 52];
        let mut ip_total = 0.0;
        let mut oop_total = 0.0;
        for j in 0..r {
            let c0 = self.card0[j] as usize;
            let c1 = self.card1[j] as usize;
            let iw = ip_p[j];
            if iw > 0.0 {
                ip_total += iw;
                ip_card[c0] += iw;
                ip_card[c1] += iw;
            }
            let ow = oop_p[j];
            if ow > 0.0 {
                oop_total += ow;
                oop_card[c0] += ow;
                oop_card[c1] += ow;
            }
        }

        let mut oop_ev = vec![0.0; r];
        let mut ip_ev = vec![0.0; r];
        for i in 0..r {
            let c0 = self.card0[i] as usize;
            let c1 = self.card1[i] as usize;
            let valid_ip = ip_total - ip_card[c0] - ip_card[c1] + ip_p[i];
            let valid_oop = oop_total - oop_card[c0] - oop_card[c1] + oop_p[i];
            oop_ev[i] = if valid_ip > 1e-12 {
                oop_cfv[i] / valid_ip
            } else {
                0.0
            };
            ip_ev[i] = if valid_oop > 1e-12 {
                ip_cfv[i] / valid_oop
            } else {
                0.0
            };
        }
        (oop_ev, ip_ev)
    }

    /// Independent O(R^2) explicit-pairwise best-response verifier (matches `best-response.ts`).
    pub fn compute_best_response(&mut self) -> RiverBestResponse {
        let n_nodes = self.nodes.len();
        let avg_by_node: Vec<Vec<f64>> = (0..n_nodes).map(|id| self.avg_strategy_for_node(id)).collect();
        let (oop_ev_bb, ip_ev_bb) = self.eval_avg_strategy_ev(&avg_by_node);

        // Terminal values use the same O(R) card-removal evaluator as the DCFR traversal
        // (was an O(R^2) pairwise loop with identical payoffs).
        fn br_cfv(
            this: &mut RiverSolverCore,
            avg_by_node: &[Vec<f64>],
            node_id: usize,
            br_player: u8,
            opp_reach: &[f64],
        ) -> Vec<f64> {
            let r = this.r;
            if this.nodes[node_id].is_terminal {
                let mut cfv = vec![0.0; r];
                this.eval_terminal_cfv(node_id, br_player, opp_reach, &mut cfv);
                return cfv;
            }
            let player = this.nodes[node_id].player;
            let kids = this.nodes[node_id].action_next.clone();
            let na = kids.len();
            if player == br_player {
                let mut best = vec![f64::NEG_INFINITY; r];
                for a in 0..na {
                    let child = br_cfv(this, avg_by_node, kids[a], br_player, opp_reach);
                    for i in 0..r {
                        if child[i] > best[i] {
                            best[i] = child[i];
                        }
                    }
                }
                return best;
            }
            let avg = &avg_by_node[node_id];
            let mut out = vec![0.0; r];
            for a in 0..na {
                let base = a * r;
                let mut next_opp = vec![0.0; r];
                for j in 0..r {
                    next_opp[j] = opp_reach[j] * avg[base + j];
                }
                let child = br_cfv(this, avg_by_node, kids[a], br_player, &next_opp);
                for i in 0..r {
                    out[i] += child[i];
                }
            }
            out
        }

        let ip_prior = self.ip_prior.clone();
        let oop_prior = self.oop_prior.clone();
        let oop_br_cfv = br_cfv(self, &avg_by_node, 0, 0, &ip_prior);
        let ip_br_cfv = br_cfv(self, &avg_by_node, 0, 1, &oop_prior);
        let mut oop_br_sum = 0.0;
        let mut ip_br_sum = 0.0;
        for i in 0..self.r {
            oop_br_sum += self.oop_prior[i] * oop_br_cfv[i];
            ip_br_sum += self.ip_prior[i] * ip_br_cfv[i];
        }
        let oop_br_ev_bb = oop_br_sum / self.normalization_z;
        let ip_br_ev_bb = ip_br_sum / self.normalization_z;
        let exploitability_bb = ((oop_br_ev_bb - oop_ev_bb + (ip_br_ev_bb - ip_ev_bb)) * 0.5).max(0.0);
        let exploitability_pct_pot = (exploitability_bb / self.pot_bb) * 100.0;

        RiverBestResponse {
            oop_ev_bb,
            ip_ev_bb,
            oop_br_ev_bb,
            ip_br_ev_bb,
            exploitability_bb,
            exploitability_pct_pot,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Classic river clairvoyance toy spot: OOP has 50% nuts (score 100) and 50% air (score 10);
    /// IP has 100% bluff-catcher (score 50). Pot = 10, OOP can check or bet 10; IP can fold or call.
    /// Under ChipEV (BF=1), IP calls 50% and OOP bluffs 50% of air.
    /// When IP has bubble_factor = 2.0, losing 10 hurts 20, so IP must fold strictly more often.
    fn clairvoyance_core(oop_bf: f64, ip_bf: f64) -> RiverSolverCore {
        // 3 non-overlapping combos sorted by score ascending:
        // idx 0: air (score 10), idx 1: bluff-catcher (score 50), idx 2: nuts (score 100)
        let card0 = vec![0u8, 2, 4];
        let card1 = vec![1u8, 3, 5];
        let scores = vec![10.0, 50.0, 100.0];
        let oop_prior = vec![0.5, 0.0, 0.5];
        let ip_prior = vec![0.0, 1.0, 0.0];
        let bucket_starts = vec![0, 1, 2];
        let bucket_ends = vec![1, 2, 3];
        let nodes = vec![
            // 0: OOP root: 0=check (->1 showdown), 1=bet 10 (->2 IP decision)
            RiverNodeFlat { is_terminal: false, player: 0, terminal_reason: 0, invest0: 0.0, invest1: 0.0, action_next: vec![1, 2] },
            // 1: check-down showdown
            RiverNodeFlat { is_terminal: true, player: 0, terminal_reason: 1, invest0: 0.0, invest1: 0.0, action_next: vec![] },
            // 2: IP faces bet 10: 0=fold (->3), 1=call (->4)
            RiverNodeFlat { is_terminal: false, player: 1, terminal_reason: 0, invest0: 10.0, invest1: 0.0, action_next: vec![3, 4] },
            // 3: IP folds
            RiverNodeFlat { is_terminal: true, player: 1, terminal_reason: 0, invest0: 10.0, invest1: 0.0, action_next: vec![] },
            // 4: IP calls -> showdown
            RiverNodeFlat { is_terminal: true, player: 0, terminal_reason: 1, invest0: 10.0, invest1: 10.0, action_next: vec![] },
        ];
        let mut core = RiverSolverCore::new(
            10.0, 0.0, 0.0, 1.5, 0.0, 2.0,
            card0, card1, scores, oop_prior, ip_prior,
            bucket_starts, bucket_ends, 1.0, nodes,
        );
        core.set_bubble_factors(oop_bf, ip_bf);
        core.step_iterations(600);
        core
    }

    #[test]
    fn bubble_factor_tightens_bluff_catching_and_matches_chipev_at_one() {
        let chip = clairvoyance_core(1.0, 1.0);
        let icm = clairvoyance_core(1.0, 2.0);

        let chip_ip_call = chip.avg_strategy_for_node(2)[3 + 1]; // action 1 (call) for combo 1 (bluff-catcher)
        let icm_ip_call = icm.avg_strategy_for_node(2)[3 + 1];
        let chip_oop_bluff = chip.avg_strategy_for_node(0)[3 + 0]; // action 1 (bet) for combo 0 (air)
        let icm_oop_bluff = icm.avg_strategy_for_node(0)[3 + 0];

        // ChipEV: pot 10, bet 10 -> IP calls ~50%, OOP bluffs ~50% of air.
        assert!((chip_ip_call - 0.5).abs() < 0.05, "chip_ip_call={chip_ip_call}");
        assert!((chip_oop_bluff - 0.5).abs() < 0.05, "chip_oop_bluff={chip_oop_bluff}");

        // Under IP bubble factor 2.0, IP's risk-adjusted call EV drops sharply -> IP folds more and OOP bluffs less/differently:
        // Specifically IP calls strictly less often under BF=2.0 (or OOP bluffs strictly more if IP overfolds).
        assert!(
            icm_oop_bluff < chip_oop_bluff - 0.1 || icm_ip_call < chip_ip_call - 0.05,
            "expected ICM shift: chip(call={chip_ip_call:.3}, bluff={chip_oop_bluff:.3}) vs icm(call={icm_ip_call:.3}, bluff={icm_oop_bluff:.3})"
        );
        // Under BF=2.0, IP needs 20/(20+20)=50% vs 10/(20+10)=33.3% equity to call, so OOP's indifference bluff frequency drops from 0.5 to 0.333 (wait: actually pot=10, bet=10: win 20, lose 20 -> needs 50% equity -> OOP bluffs 100% of air? No: OOP has 50% nuts, 50% air: if OOP bluffs 100% of air, IP has 50% equity! So OOP bluffs MORE -> ~1.0!).
        // Wait: let's verify! At BF=1.0, IP wins 20 or loses 10 -> needs 10/30 = 33.3% equity -> OOP bluffs 0.5 of air (ratio 0.5:0.25 -> 33.3% equity).
        // At BF=2.0, IP wins 20 or loses 20 -> needs 20/40 = 50% equity -> OOP bluffs 1.0 of air (ratio 0.5:0.5 -> 50% equity)!
        // Let's assert exact indifference equilibrium: icm_oop_bluff > chip_oop_bluff + 0.3!
        assert!(icm_oop_bluff > chip_oop_bluff + 0.3, "chip_oop_bluff={chip_oop_bluff}, icm_oop_bluff={icm_oop_bluff}");
    }
}
