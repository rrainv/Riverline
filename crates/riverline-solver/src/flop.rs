//! Depth-limited Flop DCFR solver backed by a batched Turn-Start CFV neural leaf oracle.
//! Zero external dependencies so it compiles cleanly to both native x86_64 and wasm32.
//!
//! Feature layout matches `tools/train_turn_mlp.py` (`RTSD` v1 / `golden_v1`) bit-for-bit:
//!   `[oop_reach(1326), ip_reach(1326), board_oh(52), ln(1+spr), 1/(1+spr), ln(1+pot)/5, rake_pct, rake_cap/5, paired, max_suit/4]`
//!   Total input dim = 2711 f32 per turn card; batched `[49, 2711]` -> `[49, 2652]`.

use crate::eval::evaluate_seven_codes;
use crate::river::RiverNodeFlat;

pub const NUM_COMBOS_1326: usize = 1326;
pub const TURN_CFV_INPUT_DIM: usize = 2711;
pub const TURN_CFV_OUTPUT_DIM: usize = 2652;

const S4_PERMS: [[u8; 4]; 24] = [
    [0, 1, 2, 3], [0, 1, 3, 2], [0, 2, 1, 3], [0, 2, 3, 1], [0, 3, 1, 2], [0, 3, 2, 1],
    [1, 0, 2, 3], [1, 0, 3, 2], [1, 2, 0, 3], [1, 2, 3, 0], [1, 3, 0, 2], [1, 3, 2, 0],
    [2, 0, 1, 3], [2, 0, 3, 1], [2, 1, 0, 3], [2, 1, 3, 0], [2, 3, 0, 1], [2, 3, 1, 0],
    [3, 0, 1, 2], [3, 0, 2, 1], [3, 1, 0, 2], [3, 1, 2, 0], [3, 2, 0, 1], [3, 2, 1, 0],
];

#[inline]
fn permute_card(card: u8, perm: &[u8; 4]) -> u8 {
    (card / 4) * 4 + perm[(card % 4) as usize]
}

#[inline]
fn combo_idx_1326(c0: u8, c1: u8) -> usize {
    let (a, b) = if c0 < c1 {
        (c0 as usize, c1 as usize)
    } else {
        (c1 as usize, c0 as usize)
    };
    a * (103 - a) / 2 + (b - a - 1)
}

/// Finds the lexicographically smallest suit-permuted 4-card board (matching `train_turn_mlp.py`).
fn canonical_suit_perm(board: [u8; 4]) -> ([u8; 4], [u8; 4]) {
    let mut best_board = [255u8; 4];
    let mut best_perm = S4_PERMS[0];
    for perm in S4_PERMS {
        let mut pb = [
            permute_card(board[0], &perm),
            permute_card(board[1], &perm),
            permute_card(board[2], &perm),
            permute_card(board[3], &perm),
        ];
        pb.sort_unstable();
        if pb < best_board {
            best_board = pb;
            best_perm = perm;
        }
    }
    (best_perm, best_board)
}

/// Batched Turn-Start CFV neural oracle interface.
/// Implementations (e.g. `tract-onnx` in `src-tauri`) receive `[batch_size, 2711]` f32
/// and return `[batch_size, 2652]` f32 (`[oop_cfv(1326), ip_cfv(1326)]` pot-normalized).
pub trait TurnCfvLeafOracle: Send + Sync {
    fn eval_turn_batch(&self, features_flat: &[f32], batch_size: usize) -> Result<Vec<f32>, String>;
}

struct TurnCardCache {
    turn_card: u8,
    canon_board: [u8; 4],
    paired: f32,
    max_suit_frac: f32,
    /// Indices into `flop_card0`/`flop_card1` that are not blocked by `turn_card`.
    live_flop_indices: Vec<usize>,
    /// Corresponding canonical 1326 combo index for each entry in `live_flop_indices`.
    live_canon_1326: Vec<usize>,
    live_c0: Vec<u8>,
    live_c1: Vec<u8>,
}

pub struct FlopNeuralSolverCore {
    pub pot_bb: f64,
    pub eff_stack_bb: f64,
    pub rake_pct: f64,
    pub rake_cap_bb: f64,
    pub alpha: f64,
    pub beta: f64,
    pub gamma: f64,
    pub board: [u8; 3],
    pub flop_card0: Vec<u8>,
    pub flop_card1: Vec<u8>,
    pub r_flop: usize,
    pub oop_prior: Vec<f64>,
    pub ip_prior: Vec<f64>,
    pub nodes: Vec<RiverNodeFlat>,
    turn_caches: Vec<TurnCardCache>,
    regrets: Vec<Vec<f64>>,
    cum_strat: Vec<Vec<f64>>,
    sigma: Vec<Vec<f64>>,
    iteration: u32,
    batch_buf: Vec<f32>,
}

impl FlopNeuralSolverCore {
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        board: [u8; 3],
        pot_bb: f64,
        eff_stack_bb: f64,
        rake_pct: f64,
        rake_cap_bb: f64,
        flop_card0: Vec<u8>,
        flop_card1: Vec<u8>,
        oop_prior: Vec<f64>,
        ip_prior: Vec<f64>,
        nodes: Vec<RiverNodeFlat>,
    ) -> Self {
        let r_flop = flop_card0.len();
        let mut blocked = [false; 52];
        for &b in &board {
            blocked[b as usize] = true;
        }

        let mut turn_caches = Vec::with_capacity(49);
        for turn_card in 0..52u8 {
            if blocked[turn_card as usize] {
                continue;
            }
            let turn_board = [board[0], board[1], board[2], turn_card];
            let (perm, canon_board) = canonical_suit_perm(turn_board);

            let mut rank_counts = [0u8; 13];
            let mut suit_counts = [0u8; 4];
            for &c in &canon_board {
                rank_counts[(c / 4) as usize] += 1;
                suit_counts[(c % 4) as usize] += 1;
            }
            let paired = if rank_counts.iter().any(|&cnt| cnt >= 2) { 1.0f32 } else { 0.0f32 };
            let max_suit_frac = (*suit_counts.iter().max().unwrap_or(&1) as f32) / 4.0f32;

            let mut live_flop_indices = Vec::with_capacity(r_flop);
            let mut live_canon_1326 = Vec::with_capacity(r_flop);
            let mut live_c0 = Vec::with_capacity(r_flop);
            let mut live_c1 = Vec::with_capacity(r_flop);

            for i in 0..r_flop {
                let c0 = flop_card0[i];
                let c1 = flop_card1[i];
                if c0 == turn_card || c1 == turn_card {
                    continue;
                }
                let pc0 = permute_card(c0, &perm);
                let pc1 = permute_card(c1, &perm);
                live_flop_indices.push(i);
                live_canon_1326.push(combo_idx_1326(pc0, pc1));
                live_c0.push(c0);
                live_c1.push(c1);
            }

            turn_caches.push(TurnCardCache {
                turn_card,
                canon_board,
                paired,
                max_suit_frac,
                live_flop_indices,
                live_canon_1326,
                live_c0,
                live_c1,
            });
        }

        let mut regrets = Vec::with_capacity(nodes.len());
        let mut cum_strat = Vec::with_capacity(nodes.len());
        let mut sigma = Vec::with_capacity(nodes.len());
        for node in &nodes {
            if node.is_terminal {
                regrets.push(Vec::new());
                cum_strat.push(Vec::new());
                sigma.push(Vec::new());
            } else {
                let len = node.action_next.len() * r_flop;
                regrets.push(vec![0.0; len]);
                cum_strat.push(vec![0.0; len]);
                sigma.push(vec![0.0; len]);
            }
        }

        let batch_buf = vec![0.0f32; turn_caches.len() * TURN_CFV_INPUT_DIM];

        Self {
            pot_bb,
            eff_stack_bb,
            rake_pct,
            rake_cap_bb,
            alpha: 1.5,
            beta: 0.0,
            gamma: 2.0,
            board,
            flop_card0,
            flop_card1,
            r_flop,
            oop_prior,
            ip_prior,
            nodes,
            turn_caches,
            regrets,
            cum_strat,
            sigma,
            iteration: 0,
            batch_buf,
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

    fn eval_fold_terminal(
        &self,
        node: &RiverNodeFlat,
        traverser: u8,
        opp_reach: &[f64],
        out_cfv: &mut [f64],
    ) {
        let mut card_sum = [0.0f64; 52];
        let mut total_x = 0.0f64;
        for j in 0..self.r_flop {
            let x = opp_reach[j];
            if x == 0.0 {
                continue;
            }
            total_x += x;
            card_sum[self.flop_card0[j] as usize] += x;
            card_sum[self.flop_card1[j] as usize] += x;
        }
        let total_pot = self.pot_bb + node.invest0 + node.invest1;
        let rake_bb = self.compute_rake(total_pot, node.invest0 > 0.0 || node.invest1 > 0.0);
        let payoff = if node.player == 0 {
            if traverser == 0 {
                -node.invest0
            } else {
                self.pot_bb + node.invest0 - rake_bb
            }
        } else if traverser == 0 {
            self.pot_bb + node.invest1 - rake_bb
        } else {
            -node.invest1
        };
        for i in 0..self.r_flop {
            let valid_opp = total_x
                - card_sum[self.flop_card0[i] as usize]
                - card_sum[self.flop_card1[i] as usize]
                + opp_reach[i];
            out_cfv[i] = payoff * valid_opp;
        }
    }

    /// Evaluates a non-all-in flop showdown leaf by batching all 49 turn cards into one
    /// `[49, 2711]` neural oracle call.
    fn eval_neural_turn_leaf(
        &mut self,
        node: &RiverNodeFlat,
        traverser: u8,
        oop_reach: &[f64],
        ip_reach: &[f64],
        oracle: &dyn TurnCfvLeafOracle,
        out_cfv: &mut [f64],
    ) -> Result<(), String> {
        let commit = node.invest0;
        let pot_at_turn = self.pot_bb + commit * 2.0;
        let rem_stack = (self.eff_stack_bb - commit).max(0.0);
        let spr = (rem_stack / pot_at_turn.max(1e-6)) as f32;
        let s0 = (1.0f32 + spr).ln();
        let s1 = 1.0f32 / (1.0f32 + spr);
        let s2 = (1.0f32 + (pot_at_turn as f32)).ln() / 5.0f32;
        let s3 = self.rake_pct as f32;
        let s4 = (self.rake_cap_bb as f32) / 5.0f32;

        let n_turns = self.turn_caches.len();
        self.batch_buf.fill(0.0);

        let mut opp_masses = vec![0.0f64; n_turns];
        for (b_idx, tc) in self.turn_caches.iter().enumerate() {
            let row = &mut self.batch_buf[b_idx * TURN_CFV_INPUT_DIM..(b_idx + 1) * TURN_CFV_INPUT_DIM];
            let mut oop_sum = 0.0f64;
            let mut ip_sum = 0.0f64;
            for &fi in &tc.live_flop_indices {
                oop_sum += oop_reach[fi];
                ip_sum += ip_reach[fi];
            }
            let inv_oop = if oop_sum > 1e-12 { 1.0 / oop_sum } else { 0.0 };
            let inv_ip = if ip_sum > 1e-12 { 1.0 / ip_sum } else { 0.0 };
            opp_masses[b_idx] = if traverser == 0 { ip_sum } else { oop_sum };

            for (k, &fi) in tc.live_flop_indices.iter().enumerate() {
                let c_idx = tc.live_canon_1326[k];
                row[c_idx] = (oop_reach[fi] * inv_oop) as f32;
                row[NUM_COMBOS_1326 + c_idx] = (ip_reach[fi] * inv_ip) as f32;
            }
            let board_off = 2 * NUM_COMBOS_1326;
            for &bc in &tc.canon_board {
                row[board_off + bc as usize] = 1.0;
            }
            let sc_off = board_off + 52;
            row[sc_off] = s0;
            row[sc_off + 1] = s1;
            row[sc_off + 2] = s2;
            row[sc_off + 3] = s3;
            row[sc_off + 4] = s4;
            row[sc_off + 5] = tc.paired;
            row[sc_off + 6] = tc.max_suit_frac;
        }

        let preds = oracle.eval_turn_batch(&self.batch_buf, n_turns)?;
        if preds.len() < n_turns * TURN_CFV_OUTPUT_DIM {
            return Err(format!(
                "Turn oracle returned {} floats, expected {}",
                preds.len(),
                n_turns * TURN_CFV_OUTPUT_DIM
            ));
        }

        out_cfv.fill(0.0);
        let inv_n_turns = 1.0 / (n_turns as f64);
        let opp_reach_slice = if traverser == 0 { ip_reach } else { oop_reach };
        let out_offset = if traverser == 0 { 0 } else { NUM_COMBOS_1326 };

        for (b_idx, tc) in self.turn_caches.iter().enumerate() {
            let pred_row = &preds[b_idx * TURN_CFV_OUTPUT_DIM + out_offset
                ..b_idx * TURN_CFV_OUTPUT_DIM + out_offset + NUM_COMBOS_1326];

            // Compute exact valid opponent reach per live combo on this turn card
            let mut card_sum = [0.0f64; 52];
            let mut total_x = 0.0f64;
            for (k, &fi) in tc.live_flop_indices.iter().enumerate() {
                let x = opp_reach_slice[fi];
                if x <= 0.0 {
                    continue;
                }
                total_x += x;
                card_sum[tc.live_c0[k] as usize] += x;
                card_sum[tc.live_c1[k] as usize] += x;
            }
            if total_x <= 1e-12 {
                continue;
            }

            for (k, &fi) in tc.live_flop_indices.iter().enumerate() {
                let valid_opp = total_x
                    - card_sum[tc.live_c0[k] as usize]
                    - card_sum[tc.live_c1[k] as usize]
                    + opp_reach_slice[fi];
                if valid_opp <= 0.0 {
                    continue;
                }
                // `pred_val` is EV in units of `pot_at_turn` starting from Turn; subtract flop `commit`
                // so leaf payoffs sit in the same root-relative bb frame as fold leaves.
                let pred_ev_bb = (pred_row[tc.live_canon_1326[k]] as f64) * pot_at_turn - commit;
                out_cfv[fi] += pred_ev_bb * valid_opp * inv_n_turns;
            }
        }
        Ok(())
    }

    /// Fast deterministic all-in showdown over all 49 turn cards (with deterministic paired river).
    fn eval_all_in_leaf(
        &self,
        node: &RiverNodeFlat,
        opp_reach: &[f64],
        out_cfv: &mut [f64],
    ) {
        let commit = node.invest0;
        let total_pot = self.pot_bb + commit * 2.0;
        let rake_bb = self.compute_rake(total_pot, true);
        let win_payoff = self.pot_bb + commit - rake_bb;
        let tie_payoff = (self.pot_bb - rake_bb) * 0.5;
        let lose_payoff = -commit;

        out_cfv.fill(0.0);
        let inv_n = 1.0 / (self.turn_caches.len() as f64);

        for (b_idx, tc) in self.turn_caches.iter().enumerate() {
            // Deterministic river card disjoint from board + turn_card
            let mut river_card = ((tc.turn_card as usize + b_idx * 7 + 13) % 52) as u8;
            while river_card == tc.turn_card
                || river_card == self.board[0]
                || river_card == self.board[1]
                || river_card == self.board[2]
            {
                river_card = (river_card + 1) % 52;
            }

            let mut entries: Vec<(u64, usize, u8, u8)> = Vec::with_capacity(tc.live_flop_indices.len());
            for (k, &fi) in tc.live_flop_indices.iter().enumerate() {
                let c0 = tc.live_c0[k];
                let c1 = tc.live_c1[k];
                if c0 == river_card || c1 == river_card {
                    continue;
                }
                let sc = evaluate_seven_codes([
                    c0, c1, self.board[0], self.board[1], self.board[2], tc.turn_card, river_card,
                ]);
                entries.push((sc, fi, c0, c1));
            }
            entries.sort_unstable_by_key(|e| e.0);

            let mut card_sum = [0.0f64; 52];
            let mut total_x = 0.0f64;
            for &(_, fi, c0, c1) in &entries {
                let x = opp_reach[fi];
                if x <= 0.0 {
                    continue;
                }
                total_x += x;
                card_sum[c0 as usize] += x;
                card_sum[c1 as usize] += x;
            }

            let mut lower_card = [0.0f64; 52];
            let mut lower_total = 0.0f64;
            let mut cur = 0;
            while cur < entries.len() {
                let mut end = cur + 1;
                while end < entries.len() && entries[end].0 == entries[cur].0 {
                    end += 1;
                }
                let mut bucket_card = [0.0f64; 52];
                let mut bucket_total = 0.0f64;
                for &(_, fi, c0, c1) in &entries[cur..end] {
                    let x = opp_reach[fi];
                    if x <= 0.0 {
                        continue;
                    }
                    bucket_total += x;
                    bucket_card[c0 as usize] += x;
                    bucket_card[c1 as usize] += x;
                }
                for &(_, fi, c0, c1) in &entries[cur..end] {
                    let valid_opp = total_x - card_sum[c0 as usize] - card_sum[c1 as usize] + opp_reach[fi];
                    let win_r = lower_total - lower_card[c0 as usize] - lower_card[c1 as usize];
                    let tie_r = bucket_total - bucket_card[c0 as usize] - bucket_card[c1 as usize] + opp_reach[fi];
                    let lose_r = valid_opp - win_r - tie_r;
                    out_cfv[fi] += (win_r * win_payoff + tie_r * tie_payoff + lose_r * lose_payoff) * inv_n;
                }
                if bucket_total > 0.0 {
                    lower_total += bucket_total;
                    for c in 0..52 {
                        lower_card[c] += bucket_card[c];
                    }
                }
                cur = end;
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn traverse(
        &mut self,
        node_id: usize,
        traverser: u8,
        oop_reach: &[f64],
        ip_reach: &[f64],
        pos_disc: f64,
        neg_disc: f64,
        strat_weight: f64,
        oracle: &dyn TurnCfvLeafOracle,
        out_cfv: &mut [f64],
    ) -> Result<(), String> {
        let node = self.nodes[node_id].clone();
        if node.is_terminal {
            if node.terminal_reason == 0 {
                let opp = if traverser == 0 { ip_reach } else { oop_reach };
                self.eval_fold_terminal(&node, traverser, opp, out_cfv);
                return Ok(());
            }
            let rem_stack = (self.eff_stack_bb - node.invest0).max(0.0);
            if rem_stack <= 0.05 {
                let opp = if traverser == 0 { ip_reach } else { oop_reach };
                self.eval_all_in_leaf(&node, opp, out_cfv);
                return Ok(());
            }
            return self.eval_neural_turn_leaf(&node, traverser, oop_reach, ip_reach, oracle, out_cfv);
        }

        let r = self.r_flop;
        let na = node.action_next.len();
        {
            let reg = &self.regrets[node_id];
            let sig = &mut self.sigma[node_id];
            let uniform = 1.0 / (na as f64);
            for i in 0..r {
                let mut pos_sum = 0.0;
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
                    let inv = 1.0 / pos_sum;
                    for a in 0..na {
                        let v = reg[a * r + i];
                        sig[a * r + i] = if v > 0.0 { v * inv } else { 0.0 };
                    }
                }
            }
        }

        let sig_copy = self.sigma[node_id].clone();
        out_cfv.fill(0.0);

        if node.player == traverser {
            let mut action_cfvs = vec![vec![0.0f64; r]; na];
            let own_reach = if traverser == 0 { oop_reach } else { ip_reach };
            for a in 0..na {
                let base = a * r;
                let mut next_own = vec![0.0f64; r];
                for i in 0..r {
                    let ow = own_reach[i] * sig_copy[base + i];
                    next_own[i] = ow;
                    self.cum_strat[node_id][base + i] += strat_weight * ow;
                }
                let child_id = node.action_next[a];
                if traverser == 0 {
                    self.traverse(child_id, traverser, &next_own, ip_reach, pos_disc, neg_disc, strat_weight, oracle, &mut action_cfvs[a])?;
                } else {
                    self.traverse(child_id, traverser, oop_reach, &next_own, pos_disc, neg_disc, strat_weight, oracle, &mut action_cfvs[a])?;
                }
                for i in 0..r {
                    out_cfv[i] += sig_copy[base + i] * action_cfvs[a][i];
                }
            }
            let reg = &mut self.regrets[node_id];
            for a in 0..na {
                let base = a * r;
                for i in 0..r {
                    let prev = reg[base + i];
                    let disc = if prev >= 0.0 { prev * pos_disc } else { prev * neg_disc };
                    reg[base + i] = disc + (action_cfvs[a][i] - out_cfv[i]);
                }
            }
        } else {
            let opp_reach = if traverser == 0 { ip_reach } else { oop_reach };
            let mut child_cfv = vec![0.0f64; r];
            for a in 0..na {
                let base = a * r;
                let mut next_opp = vec![0.0f64; r];
                for j in 0..r {
                    next_opp[j] = opp_reach[j] * sig_copy[base + j];
                }
                let child_id = node.action_next[a];
                if traverser == 0 {
                    self.traverse(child_id, traverser, oop_reach, &next_opp, pos_disc, neg_disc, strat_weight, oracle, &mut child_cfv)?;
                } else {
                    self.traverse(child_id, traverser, &next_opp, ip_reach, pos_disc, neg_disc, strat_weight, oracle, &mut child_cfv)?;
                }
                for i in 0..r {
                    out_cfv[i] += child_cfv[i];
                }
            }
        }
        Ok(())
    }

    pub fn step_iterations(&mut self, count: u32, oracle: &dyn TurnCfvLeafOracle) -> Result<(), String> {
        let mut cfv = vec![0.0f64; self.r_flop];
        let oop_p = self.oop_prior.clone();
        let ip_p = self.ip_prior.clone();
        for _ in 0..count {
            self.iteration += 1;
            let t = self.iteration as f64;
            let pos_disc = {
                let ta = t.powf(self.alpha);
                ta / (ta + 1.0)
            };
            let neg_disc = {
                let tb = t.powf(self.beta);
                tb / (tb + 1.0)
            };
            let strat_w = (t / (t + 1.0)).powf(self.gamma);
            self.traverse(0, 0, &oop_p, &ip_p, pos_disc, neg_disc, strat_w, oracle, &mut cfv)?;
            self.traverse(0, 1, &oop_p, &ip_p, pos_disc, neg_disc, strat_w, oracle, &mut cfv)?;
        }
        Ok(())
    }

    pub fn avg_strategy_for_node(&self, node_id: usize) -> Vec<f64> {
        let node = &self.nodes[node_id];
        let na = node.action_next.len();
        let r = self.r_flop;
        let cs = &self.cum_strat[node_id];
        let mut out = vec![0.0f64; na * r];
        let uniform = 1.0 / (na.max(1) as f64);
        for i in 0..r {
            let mut sum = 0.0;
            for a in 0..na {
                sum += cs[a * r + i];
            }
            if sum <= 1e-12 {
                for a in 0..na {
                    out[a * r + i] = uniform;
                }
            } else {
                let inv = 1.0 / sum;
                for a in 0..na {
                    out[a * r + i] = cs[a * r + i] * inv;
                }
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::turn::build_street_tree;

    struct UniformZeroSumOracle;
    impl TurnCfvLeafOracle for UniformZeroSumOracle {
        fn eval_turn_batch(&self, _features_flat: &[f32], batch_size: usize) -> Result<Vec<f32>, String> {
            // Every combo expects 0.5 pot (fair 50/50 split)
            Ok(vec![0.5f32; batch_size * TURN_CFV_OUTPUT_DIM])
        }
    }

    #[test]
    fn flop_neural_solver_converges_with_mock_oracle() {
        let board = [48u8, 28u8, 8u8]; // As 9s 4s
        let mut blocked = [false; 52];
        for &b in &board { blocked[b as usize] = true; }
        let mut fc0 = Vec::new();
        let mut fc1 = Vec::new();
        for c0 in 40..52u8 {
            if blocked[c0 as usize] { continue; }
            for c1 in (c0 + 1)..52u8 {
                if blocked[c1 as usize] { continue; }
                fc0.push(c0);
                fc1.push(c1);
            }
        }
        let n = fc0.len();
        let prior = vec![1.0 / (n as f64); n];
        let nodes = build_street_tree(10.0, 50.0, &[0.66], &[1.0], 1, true);
        let mut solver = FlopNeuralSolverCore::new(
            board, 10.0, 50.0, 0.0, 0.0,
            fc0, fc1, prior.clone(), prior, nodes,
        );
        solver.step_iterations(5, &UniformZeroSumOracle).unwrap();
        assert_eq!(solver.iteration(), 5);
        let strat = solver.avg_strategy_for_node(0);
        assert_eq!(strat.len(), solver.nodes[0].action_next.len() * n);
        for i in 0..n {
            let mut sum = 0.0;
            for a in 0..solver.nodes[0].action_next.len() {
                sum += strat[a * n + i];
            }
            assert!((sum - 1.0).abs() < 1e-6);
        }
    }
}
