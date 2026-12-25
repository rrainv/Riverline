//! Request validation and cache fingerprints for the native solver IPC commands.
//!
//! The webview is untrusted input. A request with mismatched vector lengths or an out-of-range
//! node index must come back as an `Err(String)` instead of reaching solver code that indexes
//! slices directly. Fingerprints replace the old 64-bit hash cache keys: a cache hit now needs
//! byte-for-byte equality of every field that influences the solve.

use crate::solver_commands::{
    NativeFlopNeuralSolveRequest, NativePushFoldRequest, NativeRiverNodeInput,
    NativeRiverSolveRequest, NativeRiverThreeSolveRequest, NativeRunoutRequest, NativeTurnSolveRequest,
};

/// Largest iteration count a request may ask for (guards against runaway solves).
pub const MAX_ITERATIONS: u32 = 100_000;
/// Largest tree a request may send.
pub const MAX_NODES: usize = 20_000;
const NUM_CARDS: u8 = 52;
const MAX_COMBOS: usize = 1326;

fn finite_nonneg(x: f64, what: &str) -> Result<(), String> {
    if x.is_finite() && x >= 0.0 {
        Ok(())
    } else {
        Err(format!("{what} must be a finite number >= 0"))
    }
}

fn finite_pos(x: f64, what: &str) -> Result<(), String> {
    if x.is_finite() && x > 0.0 {
        Ok(())
    } else {
        Err(format!("{what} must be a finite number > 0"))
    }
}

fn valid_cards(c0: &[u8], c1: &[u8], what: &str) -> Result<(), String> {
    if c0.len() != c1.len() {
        return Err(format!("{what}: card0 and card1 lengths differ ({} vs {})", c0.len(), c1.len()));
    }
    if c0.is_empty() || c0.len() > MAX_COMBOS {
        return Err(format!("{what}: combo count {} is outside 1..={MAX_COMBOS}", c0.len()));
    }
    let mut seen = [false; MAX_COMBOS];
    for (a, b) in c0.iter().zip(c1.iter()) {
        if *a >= NUM_CARDS || *b >= NUM_CARDS || a == b {
            return Err(format!("{what}: invalid combo cards ({a}, {b})"));
        }
        let (lo, hi) = if *a < *b { (*a as usize, *b as usize) } else { (*b as usize, *a as usize) };
        let idx = lo * (103 - lo) / 2 + (hi - lo - 1);
        if seen[idx] {
            return Err(format!("{what}: duplicate combo ({a}, {b})"));
        }
        seen[idx] = true;
    }
    Ok(())
}

fn valid_prior(p: &[f64], n: usize, what: &str) -> Result<(), String> {
    if p.len() != n {
        return Err(format!("{what} has {} entries, expected {n}", p.len()));
    }
    let mut sum = 0.0f64;
    for &v in p {
        if !v.is_finite() || v < 0.0 {
            return Err(format!("{what} contains a negative or non-finite weight"));
        }
        sum += v;
    }
    if sum <= 0.0 {
        return Err(format!("{what} has no probability mass"));
    }
    Ok(())
}

fn valid_buckets(starts: &[usize], ends: &[usize], n: usize, what: &str) -> Result<(), String> {
    if starts.len() != ends.len() {
        return Err(format!("{what}: bucket_starts and bucket_ends lengths differ"));
    }
    if starts.is_empty() {
        return Err(format!("{what}: buckets cannot be empty"));
    }
    if starts[0] != 0 {
        return Err(format!("{what}: bucket_starts[0] must be 0, got {}", starts[0]));
    }
    for i in 0..starts.len() {
        let s = starts[i];
        let e = ends[i];
        if s > e || e > n {
            return Err(format!("{what}: bucket range {s}..{e} is outside 0..{n}"));
        }
        if i > 0 && s != ends[i - 1] {
            return Err(format!(
                "{what}: bucket {i} starts at {s}, expected {} (contiguous partition)",
                ends[i - 1]
            ));
        }
    }
    if ends[ends.len() - 1] != n {
        return Err(format!(
            "{what}: final bucket ends at {}, expected {n}",
            ends[ends.len() - 1]
        ));
    }
    Ok(())
}

/// Checks a flat betting tree: indices in range, children present, no cycles reachable from node 0.
pub fn validate_nodes(nodes: &[NativeRiverNodeInput], what: &str) -> Result<(), String> {
    if nodes.is_empty() {
        return Err(format!("{what}: tree has no nodes"));
    }
    if nodes.len() > MAX_NODES {
        return Err(format!("{what}: tree has {} nodes (limit {MAX_NODES})", nodes.len()));
    }
    for (i, n) in nodes.iter().enumerate() {
        if n.player > 1 {
            return Err(format!("{what}: node {i} has player {} (expected 0 or 1)", n.player));
        }
        if !n.invest0.is_finite() || !n.invest1.is_finite() || n.invest0 < 0.0 || n.invest1 < 0.0 {
            return Err(format!("{what}: node {i} has an invalid investment"));
        }
        if n.is_terminal && n.terminal_reason > 1 {
            return Err(format!(
                "{what}: terminal node {i} has terminal_reason {} (expected 0 or 1)",
                n.terminal_reason
            ));
        }
        if !n.is_terminal {
            if n.action_next.is_empty() {
                return Err(format!("{what}: non-terminal node {i} has no actions"));
            }
            if let Some(bad) = n.action_next.iter().find(|&&c| c >= nodes.len()) {
                return Err(format!("{what}: node {i} points at missing node {bad}"));
            }
        }
    }
    // Iterative DFS cycle check (0 = unseen, 1 = on stack, 2 = done).
    let mut state = vec![0u8; nodes.len()];
    let mut stack: Vec<(usize, usize)> = vec![(0, 0)];
    state[0] = 1;
    while let Some(&(id, next)) = stack.last() {
        let children = if nodes[id].is_terminal { &[][..] } else { &nodes[id].action_next[..] };
        if next < children.len() {
            stack.last_mut().expect("stack non-empty").1 += 1;
            let c = children[next];
            match state[c] {
                1 => return Err(format!("{what}: tree contains a cycle through node {c}")),
                0 => {
                    state[c] = 1;
                    stack.push((c, 0));
                }
                _ => {}
            }
        } else {
            state[id] = 2;
            stack.pop();
        }
    }
    Ok(())
}

fn valid_iterations(n: u32) -> Result<(), String> {
    if n > MAX_ITERATIONS {
        Err(format!("max_iterations {n} exceeds the limit {MAX_ITERATIONS}"))
    } else {
        Ok(())
    }
}

fn valid_dcfr(alpha: f64, beta: f64, gamma: f64) -> Result<(), String> {
    for (v, name) in [(alpha, "alpha"), (beta, "beta"), (gamma, "gamma")] {
        if !v.is_finite() || !(0.0..=5.0).contains(&v) {
            return Err(format!("DCFR parameter {name} must be finite and within 0..=5"));
        }
    }
    Ok(())
}

fn valid_rake(pct: f64, cap: f64) -> Result<(), String> {
    if !pct.is_finite() || !(0.0..=1.0).contains(&pct) {
        return Err("rake_pct must be within 0..=1".to_string());
    }
    finite_nonneg(cap, "rake_cap_bb")
}

fn valid_bubble_factors(oop: f64, ip: f64) -> Result<(), String> {
    for (v, name) in [(oop, "oop_bubble_factor"), (ip, "ip_bubble_factor")] {
        if !v.is_finite() || !(1.0..=5.0).contains(&v) {
            return Err(format!("{name} must be finite and within 1.0..=5.0"));
        }
    }
    Ok(())
}

pub fn validate_river(req: &NativeRiverSolveRequest) -> Result<(), String> {
    finite_pos(req.pot_bb, "pot_bb")?;
    valid_rake(req.rake_pct, req.rake_cap_bb)?;
    valid_bubble_factors(req.oop_bubble_factor, req.ip_bubble_factor)?;
    valid_dcfr(req.alpha, req.beta, req.gamma)?;
    valid_iterations(req.max_iterations)?;
    finite_nonneg(req.target_exploitability_pct, "target_exploitability_pct")?;
    finite_pos(req.normalization_z, "normalization_z")?;
    valid_cards(&req.card0, &req.card1, "river")?;
    let n = req.card0.len();
    if req.scores.len() != n {
        return Err(format!("scores has {} entries, expected {n}", req.scores.len()));
    }
    if req.scores.iter().any(|v| !v.is_finite()) {
        return Err("scores contains a non-finite value".to_string());
    }
    valid_prior(&req.oop_prior, n, "oop_prior")?;
    valid_prior(&req.ip_prior, n, "ip_prior")?;
    valid_buckets(&req.bucket_starts, &req.bucket_ends, n, "river")?;
    validate_nodes(&req.nodes, "river")?;
    for lock in &req.locks {
        let node = req
            .nodes
            .get(lock.node_id)
            .ok_or_else(|| format!("lock references missing node {}", lock.node_id))?;
        if node.is_terminal {
            return Err(format!("lock references terminal node {}", lock.node_id));
        }
        let expected = node.action_next.len() * n;
        if lock.matrix_flat.len() != expected {
            return Err(format!(
                "lock for node {} has {} entries, expected {expected}",
                lock.node_id,
                lock.matrix_flat.len()
            ));
        }
        if lock.matrix_flat.iter().any(|v| !v.is_finite() || *v < 0.0) {
            return Err(format!("lock for node {} has a negative or non-finite entry", lock.node_id));
        }
    }
    Ok(())
}

pub fn validate_turn(req: &NativeTurnSolveRequest) -> Result<(), String> {
    finite_pos(req.pot_bb, "pot_bb")?;
    valid_rake(req.rake_pct, req.rake_cap_bb)?;
    valid_bubble_factors(req.oop_bubble_factor, req.ip_bubble_factor)?;
    valid_dcfr(req.alpha, req.beta, req.gamma)?;
    valid_iterations(req.max_iterations)?;
    finite_nonneg(req.target_exploitability_pct, "target_exploitability_pct")?;
    valid_cards(&req.turn_card0, &req.turn_card1, "turn")?;
    let n = req.turn_card0.len();
    valid_prior(&req.oop_prior, n, "oop_prior")?;
    valid_prior(&req.ip_prior, n, "ip_prior")?;
    validate_nodes(&req.turn_nodes, "turn")?;
    let mut dead = [false; NUM_CARDS as usize];
    for &c in &req.board {
        if c >= NUM_CARDS || std::mem::replace(&mut dead[c as usize], true) {
            return Err("board contains an invalid or duplicate card".to_string());
        }
    }
    if req.turn_card0.iter().chain(&req.turn_card1).any(|c| dead[*c as usize]) {
        return Err("a turn combo overlaps the board".to_string());
    }
    if req.rivers.is_empty() {
        return Err("turn solve needs at least one river card".to_string());
    }
    for r in &req.rivers {
        finite_pos(r.weight, "river weight")?;
        if r.card >= NUM_CARDS || std::mem::replace(&mut dead[r.card as usize], true) {
            return Err(format!("river card {} is invalid, repeated or on the board", r.card));
        }
    }
    if req.river_templates.len() != req.turn_nodes.len() {
        return Err(format!(
            "river_templates has {} entries, expected one per turn node ({})",
            req.river_templates.len(),
            req.turn_nodes.len()
        ));
    }
    for (i, tpl) in req.river_templates.iter().enumerate() {
        if let Some(t) = tpl {
            let tn = &req.turn_nodes[i];
            if !tn.is_terminal || tn.terminal_reason == 0 {
                return Err(format!(
                    "river template {i} provided for non-terminal or fold turn node"
                ));
            }
            finite_pos(t.pot_at_river, "template pot_at_river")?;
            finite_nonneg(t.commit, "template commit")?;
            validate_nodes(&t.nodes, &format!("river template {i}"))?;
        }
    }
    for lock in &req.locks {
        let node = req
            .turn_nodes
            .get(lock.node_id)
            .ok_or_else(|| format!("turn lock references missing node {}", lock.node_id))?;
        if node.is_terminal {
            return Err(format!("turn lock references terminal node {}", lock.node_id));
        }
        let expected = node.action_next.len() * n;
        if lock.matrix_flat.len() != expected {
            return Err(format!(
                "turn lock for node {} has {} entries, expected {expected}",
                lock.node_id,
                lock.matrix_flat.len()
            ));
        }
        if lock.matrix_flat.iter().any(|v| !v.is_finite() || *v < 0.0) {
            return Err(format!("turn lock for node {} has a negative or non-finite entry", lock.node_id));
        }
    }
    Ok(())
}

pub fn validate_flop(req: &NativeFlopNeuralSolveRequest) -> Result<(), String> {
    finite_pos(req.pot_bb, "pot_bb")?;
    finite_pos(req.eff_stack_bb, "eff_stack_bb")?;
    valid_rake(req.rake_pct, req.rake_cap_bb)?;
    valid_iterations(req.iterations)?;
    if req.board.iter().any(|&c| c >= NUM_CARDS) {
        return Err("board contains an invalid card".to_string());
    }
    if req.board[0] == req.board[1] || req.board[0] == req.board[2] || req.board[1] == req.board[2] {
        return Err("board contains a duplicate card".to_string());
    }
    valid_cards(&req.card0, &req.card1, "flop")?;
    for (a, b) in req.card0.iter().zip(req.card1.iter()) {
        if req.board.contains(a) || req.board.contains(b) {
            return Err("a flop combo overlaps the board".to_string());
        }
    }
    let n = req.card0.len();
    valid_prior(&req.oop_prior, n, "oop_prior")?;
    valid_prior(&req.ip_prior, n, "ip_prior")?;
    validate_nodes(&req.nodes, "flop")?;
    if let Some(t) = req.leaf_refresh_tolerance {
        if !t.is_finite() || !(0.0..=1.0).contains(&t) {
            return Err("leaf_refresh_tolerance must be within 0..=1".to_string());
        }
    }
    Ok(())
}

pub fn validate_runouts_request(req: &NativeRunoutRequest) -> Result<(), String> {
    if req.board.len() != 3 && req.board.len() != 4 {
        return Err(format!(
            "runouts: board length {} must be 3 (flop) or 4 (turn)",
            req.board.len()
        ));
    }
    if req.villains.is_empty() || req.villains.len() > 8 {
        return Err(format!(
            "runouts: villain count {} must be within 1..=8",
            req.villains.len()
        ));
    }
    if req.dead.len() > 47 {
        return Err(format!(
            "runouts: dead card count {} exceeds 47",
            req.dead.len()
        ));
    }

    let mut used = [false; NUM_CARDS as usize];
    let mut mark_used = |c: u8, who: &str| -> Result<(), String> {
        if c >= NUM_CARDS {
            return Err(format!("runouts: invalid card code {c} in {who}"));
        }
        let idx = c as usize;
        if used[idx] {
            return Err(format!("runouts: duplicate card code {c} in {who}"));
        }
        used[idx] = true;
        Ok(())
    };

    mark_used(req.hero[0], "hero")?;
    mark_used(req.hero[1], "hero")?;
    for &c in &req.board {
        mark_used(c, "board")?;
    }
    for &c in &req.dead {
        mark_used(c, "dead")?;
    }

    for (vi, v) in req.villains.iter().enumerate() {
        if v[0] >= NUM_CARDS || v[1] >= NUM_CARDS {
            return Err(format!(
                "runouts: villain {vi} has invalid card ({}, {})",
                v[0], v[1]
            ));
        }
        if v[0] == v[1] {
            return Err(format!(
                "runouts: villain {vi} has duplicate card {}",
                v[0]
            ));
        }
        if used[v[0] as usize] || used[v[1] as usize] {
            return Err(format!(
                "runouts: villain {vi} overlaps hero, board, or dead cards"
            ));
        }
    }

    Ok(())
}

pub fn validate_pushfold_request(req: &NativePushFoldRequest) -> Result<(), String> {
    let n = req.stacks_bb.len();
    if !(2..=9).contains(&n) {
        return Err(format!(
            "pushfold: stacks_bb length {n} must be within 2..=9"
        ));
    }
    for (i, &s) in req.stacks_bb.iter().enumerate() {
        if !s.is_finite() || s <= 0.0 || s > 250.0 {
            return Err(format!(
                "pushfold: stacks_bb[{i}] must be finite in (0.0, 250.0], got {s}"
            ));
        }
    }
    finite_pos(req.bb_bb, "pushfold bb_bb")?;
    finite_nonneg(req.sb_bb, "pushfold sb_bb")?;
    finite_nonneg(req.ante_bb, "pushfold ante_bb")?;
    finite_nonneg(req.bb_ante_bb, "pushfold bb_ante_bb")?;
    if !req.payouts.is_empty() {
        if req.payouts.len() > n {
            return Err(format!(
                "pushfold: payouts length {} exceeds stacks_bb length {n}",
                req.payouts.len()
            ));
        }
        let mut sum = 0.0f64;
        for (i, &p) in req.payouts.iter().enumerate() {
            if !p.is_finite() || p < 0.0 {
                return Err(format!(
                    "pushfold: payouts[{i}] must be finite >= 0, got {p}"
                ));
            }
            sum += p;
        }
        if sum <= 0.0 {
            return Err("pushfold: payouts sum must be > 0 when payouts are provided".to_string());
        }
    }
    if !(1..=2).contains(&req.max_callers) {
        return Err(format!(
            "pushfold: max_callers {} must be 1 or 2",
            req.max_callers
        ));
    }
    if !(1..=5_000).contains(&req.iters) {
        return Err(format!(
            "pushfold: iters {} must be within 1..=5000",
            req.iters
        ));
    }
    Ok(())
}

/// Append-only byte sink used to build cache fingerprints.
#[derive(Default)]
pub struct Fingerprint(pub Vec<u8>);

impl Fingerprint {
    fn tag(&mut self, t: u8) {
        self.0.push(t);
    }
    fn u64(&mut self, v: u64) {
        self.0.extend_from_slice(&v.to_le_bytes());
    }
    fn f64(&mut self, v: f64) {
        self.u64(v.to_bits());
    }
    fn f64s(&mut self, v: &[f64]) {
        self.u64(v.len() as u64);
        for &x in v {
            self.f64(x);
        }
    }
    fn usizes(&mut self, v: &[usize]) {
        self.u64(v.len() as u64);
        for &x in v {
            self.u64(x as u64);
        }
    }
    fn bytes(&mut self, v: &[u8]) {
        self.u64(v.len() as u64);
        self.0.extend_from_slice(v);
    }
    fn nodes(&mut self, nodes: &[NativeRiverNodeInput]) {
        self.u64(nodes.len() as u64);
        for n in nodes {
            self.0.push(n.is_terminal as u8);
            self.0.push(n.player);
            self.0.push(n.terminal_reason);
            self.f64(n.invest0);
            self.f64(n.invest1);
            self.usizes(&n.action_next);
        }
    }
}

pub fn fingerprint_river(req: &NativeRiverSolveRequest) -> Vec<u8> {
    let mut f = Fingerprint::default();
    f.tag(1);
    for v in [req.pot_bb, req.rake_pct, req.rake_cap_bb, req.alpha, req.beta, req.gamma, req.normalization_z, req.target_exploitability_pct] {
        f.f64(v);
    }
    f.u64(req.max_iterations as u64);
    f.bytes(&req.card0);
    f.bytes(&req.card1);
    f.f64s(&req.scores);
    f.f64s(&req.oop_prior);
    f.f64s(&req.ip_prior);
    f.usizes(&req.bucket_starts);
    f.usizes(&req.bucket_ends);
    f.nodes(&req.nodes);
    f.u64(req.locks.len() as u64);
    for l in &req.locks {
        f.u64(l.node_id as u64);
        f.f64s(&l.matrix_flat);
    }
    if (req.oop_bubble_factor - 1.0).abs() > 1e-12 || (req.ip_bubble_factor - 1.0).abs() > 1e-12 {
        f.tag(99);
        f.f64(req.oop_bubble_factor);
        f.f64(req.ip_bubble_factor);
    }
    f.0
}

pub fn fingerprint_turn(req: &NativeTurnSolveRequest) -> Vec<u8> {
    let mut f = Fingerprint::default();
    f.tag(2);
    for v in [req.pot_bb, req.rake_pct, req.rake_cap_bb, req.alpha, req.beta, req.gamma, req.target_exploitability_pct] {
        f.f64(v);
    }
    f.u64(req.max_iterations as u64);
    f.bytes(&req.turn_card0);
    f.bytes(&req.turn_card1);
    f.f64s(&req.oop_prior);
    f.f64s(&req.ip_prior);
    f.nodes(&req.turn_nodes);
    f.bytes(&req.board);
    f.u64(req.rivers.len() as u64);
    for r in &req.rivers {
        f.u64(u64::from(r.card));
        f.f64(r.weight);
    }
    f.u64(req.river_templates.len() as u64);
    for t in &req.river_templates {
        match t {
            None => f.tag(0),
            Some(t) => {
                f.tag(1);
                f.f64(t.pot_at_river);
                f.f64(t.commit);
                f.nodes(&t.nodes);
            }
        }
    }
    f.u64(req.locks.len() as u64);
    for l in &req.locks {
        f.u64(l.node_id as u64);
        f.f64s(&l.matrix_flat);
    }
    if (req.oop_bubble_factor - 1.0).abs() > 1e-12 || (req.ip_bubble_factor - 1.0).abs() > 1e-12 {
        f.tag(99);
        f.f64(req.oop_bubble_factor);
        f.f64(req.ip_bubble_factor);
    }
    f.0
}

/// `abstraction` is left out: the loaded network decides it, and its name is part of a kept solve's version.
pub fn fingerprint_flop(req: &NativeFlopNeuralSolveRequest) -> Vec<u8> {
    let mut f = Fingerprint::default();
    f.tag(3);
    f.bytes(&req.board);
    for v in [req.pot_bb, req.eff_stack_bb, req.rake_pct, req.rake_cap_bb, req.leaf_refresh_tolerance.unwrap_or(0.0)] {
        f.f64(v);
    }
    f.u64(u64::from(req.iterations));
    f.bytes(&req.card0);
    f.bytes(&req.card1);
    f.f64s(&req.oop_prior);
    f.f64s(&req.ip_prior);
    f.nodes(&req.nodes);
    f.0
}

pub fn validate_river_three(req: &NativeRiverThreeSolveRequest) -> Result<(), String> {
    finite_pos(req.pot_bb, "pot_bb")?;
    finite_nonneg(req.rake_pct, "rake_pct")?;
    if req.rake_pct > 1.0 {
        return Err("rake_pct must be <= 1.0".to_string());
    }
    finite_nonneg(req.rake_cap_bb, "rake_cap_bb")?;
    if req.max_iterations == 0 || req.max_iterations > MAX_ITERATIONS {
        return Err(format!("max_iterations {} is outside 1..={MAX_ITERATIONS}", req.max_iterations));
    }
    finite_nonneg(req.target_gain_pct, "target_gain_pct")?;
    if req.raise_cap > 4 {
        return Err(format!("raise_cap {} exceeds maximum 4", req.raise_cap));
    }
    for &b in &req.bets {
        finite_pos(b, "bet size")?;
    }
    for &r in &req.raises {
        finite_pos(r, "raise size")?;
    }
    let mut board_seen = [false; 52];
    for &c in &req.board {
        if c >= NUM_CARDS {
            return Err(format!("invalid board card {c}"));
        }
        if board_seen[c as usize] {
            return Err(format!("duplicate board card {c}"));
        }
        board_seen[c as usize] = true;
    }
    let mut live_count = 0usize;
    for p in 0..3 {
        finite_nonneg(req.stacks[p], "stack")?;
        if req.still_in[p] {
            live_count += 1;
        }
        if req.ranges[p].is_empty() || req.ranges[p].len() > MAX_COMBOS {
            return Err(format!("player {p} range size {} is outside 1..={MAX_COMBOS}", req.ranges[p].len()));
        }
        let mut mass = 0.0f64;
        for &(c0, c1, w) in &req.ranges[p] {
            if c0 >= NUM_CARDS || c1 >= NUM_CARDS || c0 == c1 {
                return Err(format!("player {p} has invalid combo ({c0}, {c1})"));
            }
            if !w.is_finite() || w < 0.0 {
                return Err(format!("player {p} has invalid combo weight"));
            }
            if !board_seen[c0 as usize] && !board_seen[c1 as usize] {
                mass += w;
            }
        }
        if mass <= 0.0 {
            return Err(format!("player {p} range has no unblocked probability mass"));
        }
    }
    if live_count < 2 {
        return Err("at least 2 players must be still_in".to_string());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::solver_commands::{NativeRiverLockInput, NativeTurnRiverInput, NativeTurnRiverTemplateInput};

    fn node(terminal: bool, player: u8, next: Vec<usize>) -> NativeRiverNodeInput {
        NativeRiverNodeInput {
            is_terminal: terminal,
            player,
            terminal_reason: if terminal { 1 } else { 0 },
            invest0: 0.0,
            invest1: 0.0,
            action_next: next,
        }
    }

    fn tree() -> Vec<NativeRiverNodeInput> {
        vec![node(false, 0, vec![1, 2]), node(true, 0, vec![]), node(true, 1, vec![])]
    }

    fn river_req() -> NativeRiverSolveRequest {
        NativeRiverSolveRequest {
            pot_bb: 10.0,
            rake_pct: 0.0,
            rake_cap_bb: 0.0,
            oop_bubble_factor: 1.0,
            ip_bubble_factor: 1.0,
            alpha: 1.5,
            beta: 0.0,
            gamma: 2.0,
            card0: vec![0, 2],
            card1: vec![1, 3],
            scores: vec![1.0, 2.0],
            oop_prior: vec![0.5, 0.5],
            ip_prior: vec![0.5, 0.5],
            bucket_starts: vec![0],
            bucket_ends: vec![2],
            normalization_z: 1.0,
            nodes: tree(),
            locks: vec![],
            max_iterations: 100,
            target_exploitability_pct: 0.3,
        }
    }

    fn turn_req() -> NativeTurnSolveRequest {
        NativeTurnSolveRequest {
            pot_bb: 10.0,
            rake_pct: 0.0,
            rake_cap_bb: 0.0,
            oop_bubble_factor: 1.0,
            ip_bubble_factor: 1.0,
            alpha: 1.5,
            beta: 0.0,
            gamma: 2.0,
            turn_card0: vec![0, 2],
            turn_card1: vec![1, 3],
            oop_prior: vec![0.5, 0.5],
            ip_prior: vec![0.5, 0.5],
            turn_nodes: tree(),
            board: [20, 25, 30, 35],
            rivers: vec![NativeTurnRiverInput { card: 40, weight: 1.0 }],
            river_templates: vec![None, None, None],
            locks: vec![],
            max_iterations: 50,
            target_exploitability_pct: 0.5,
        }
    }

    #[test]
    fn valid_requests_pass() {
        assert!(validate_river(&river_req()).is_ok());
        assert!(validate_turn(&turn_req()).is_ok());
    }

    /// The shape `tauri-solver-client.ts` sends.
    #[test]
    fn reads_the_turn_request_the_app_sends() {
        let request: NativeTurnSolveRequest = serde_json::from_str(
            r#"{"potBb":10,"rakePct":0,"rakeCapBb":0,"alpha":1.5,"beta":0.5,"gamma":3,
                "turnCard0":[0,2],"turnCard1":[1,3],"oopPrior":[0.5,0.5],"ipPrior":[0.5,0.5],
                "turnNodes":[{"isTerminal":true,"player":0,"terminalReason":1,"invest0":0,"invest1":0,"actionNext":[]}],
                "board":[20,25,30,35],"rivers":[{"card":40,"weight":1}],"riverTemplates":[null],
                "maxIterations":500,"targetExploitabilityPct":1}"#,
        )
        .unwrap();
        assert_eq!((request.board, request.rivers[0].card), ([20, 25, 30, 35], 40));
    }

    #[test]
    fn river_rejects_length_mismatch_and_bad_values() {
        let mut r = river_req();
        r.scores.pop();
        assert!(validate_river(&r).unwrap_err().contains("scores"));

        let mut r = river_req();
        r.oop_prior = vec![0.0, 0.0];
        assert!(validate_river(&r).unwrap_err().contains("no probability mass"));

        let mut r = river_req();
        r.pot_bb = f64::NAN;
        assert!(validate_river(&r).is_err());

        let mut r = river_req();
        r.card0[0] = 99;
        assert!(validate_river(&r).unwrap_err().contains("invalid combo"));

        let mut r = river_req();
        r.max_iterations = MAX_ITERATIONS + 1;
        assert!(validate_river(&r).is_err());

        let mut r = river_req();
        r.rake_pct = 3.0;
        assert!(validate_river(&r).is_err());

        // Duplicate combos (exact and reversed order)
        let mut r = river_req();
        r.card0 = vec![0, 0];
        r.card1 = vec![1, 1];
        assert!(validate_river(&r).unwrap_err().contains("duplicate combo"));

        let mut r = river_req();
        r.card0 = vec![0, 1];
        r.card1 = vec![1, 0];
        assert!(validate_river(&r).unwrap_err().contains("duplicate combo"));

        // DCFR parameter bounds (prevents f32 overflow of t^gamma in turn.rs)
        let mut r = river_req();
        r.gamma = 6.0;
        assert!(validate_river(&r).unwrap_err().contains("0..=5"));

        let mut r = river_req();
        r.alpha = -0.5;
        assert!(validate_river(&r).unwrap_err().contains("0..=5"));
    }

    #[test]
    fn nodes_reject_out_of_range_child_cycle_and_empty() {
        let mut t = tree();
        t[0].action_next = vec![1, 7];
        assert!(validate_nodes(&t, "t").unwrap_err().contains("missing node 7"));

        let t = vec![node(false, 0, vec![1]), node(false, 1, vec![0])];
        assert!(validate_nodes(&t, "t").unwrap_err().contains("cycle"));

        assert!(validate_nodes(&[], "t").is_err());

        let mut t = tree();
        t[1].player = 5;
        assert!(validate_nodes(&t, "t").is_err());

        let mut t = tree();
        t[0].action_next.clear();
        assert!(validate_nodes(&t, "t").unwrap_err().contains("no actions"));
    }

    #[test]
    fn lock_size_must_match() {
        let mut r = river_req();
        r.locks = vec![NativeRiverLockInput { node_id: 0, matrix_flat: vec![0.5; 3] }];
        assert!(validate_river(&r).unwrap_err().contains("expected 4"));
        r.locks = vec![NativeRiverLockInput { node_id: 0, matrix_flat: vec![0.5; 4] }];
        assert!(validate_river(&r).is_ok());
        r.locks = vec![NativeRiverLockInput { node_id: 1, matrix_flat: vec![] }];
        assert!(validate_river(&r).unwrap_err().contains("terminal"));
    }

    #[test]
    fn turn_rejects_bad_boards_rivers_and_template_count() {
        let mut r = turn_req();
        r.board[1] = r.board[0];
        assert!(validate_turn(&r).unwrap_err().contains("board"));

        let mut r = turn_req();
        r.board[0] = r.turn_card0[0];
        assert!(validate_turn(&r).unwrap_err().contains("overlaps"));

        let mut r = turn_req();
        r.rivers[0].card = r.board[0];
        assert!(validate_turn(&r).unwrap_err().contains("river card"));

        let mut r = turn_req();
        r.river_templates.pop();
        assert!(validate_turn(&r).unwrap_err().contains("river_templates"));

        let mut r = turn_req();
        r.river_templates[0] = Some(NativeTurnRiverTemplateInput { pot_at_river: 10.0, commit: 0.0, nodes: vec![] });
        assert!(validate_turn(&r).is_err());

        let mut r = turn_req();
        r.rivers.clear();
        assert!(validate_turn(&r).is_err());
    }

    #[test]
    fn turn_fingerprint_distinguishes_trees_the_old_hash_conflated() {
        let a = turn_req();
        let mut b = turn_req();
        // Same node count, same priors, same rivers: only a bet size differs.
        b.turn_nodes[1].invest0 = 3.3;
        assert_eq!(a.turn_nodes.len(), b.turn_nodes.len());
        assert_ne!(fingerprint_turn(&a), fingerprint_turn(&b));

        let mut c = turn_req();
        c.rivers[0].card = 41;
        assert_ne!(fingerprint_turn(&a), fingerprint_turn(&c));

        let mut d = turn_req();
        d.alpha = 2.0;
        assert_ne!(fingerprint_turn(&a), fingerprint_turn(&d));

        assert_eq!(fingerprint_turn(&a), fingerprint_turn(&turn_req()));
    }

    #[test]
    fn river_fingerprint_covers_terminal_reason_and_dcfr_params() {
        let a = river_req();
        let mut b = river_req();
        b.nodes[1].terminal_reason = 0;
        assert_ne!(fingerprint_river(&a), fingerprint_river(&b));
        let mut c = river_req();
        c.gamma = 3.0;
        assert_ne!(fingerprint_river(&a), fingerprint_river(&c));
    }

    #[test]
    fn buckets_require_contiguous_partition_and_terminal_reason_bounds() {
        // Gap between buckets
        let mut r = river_req();
        r.bucket_starts = vec![0, 3];
        r.bucket_ends = vec![2, 4];
        assert!(validate_river(&r).is_err());

        // Overlap / non-contiguous
        let mut r = river_req();
        r.bucket_starts = vec![0, 0];
        r.bucket_ends = vec![1, 2];
        assert!(validate_river(&r).is_err());

        // Does not start at 0
        let mut r = river_req();
        r.bucket_starts = vec![1];
        r.bucket_ends = vec![2];
        assert!(validate_river(&r).is_err());

        // Does not end at n
        let mut r = river_req();
        r.bucket_starts = vec![0];
        r.bucket_ends = vec![1];
        assert!(validate_river(&r).is_err());

        // Empty buckets
        let mut r = river_req();
        r.bucket_starts = vec![];
        r.bucket_ends = vec![];
        assert!(validate_river(&r).is_err());

        // Valid 2-bucket partition
        let mut r = river_req();
        r.bucket_starts = vec![0, 1];
        r.bucket_ends = vec![1, 2];
        assert!(validate_river(&r).is_ok());

        // Invalid terminal_reason = 99
        let mut r = river_req();
        r.nodes[1].terminal_reason = 99;
        assert!(validate_river(&r).unwrap_err().contains("terminal_reason"));
    }

    #[test]
    fn turn_rejects_river_template_on_non_terminal_or_fold_node() {
        let valid_tpl = NativeTurnRiverTemplateInput {
            pot_at_river: 10.0,
            commit: 0.0,
            nodes: tree(),
        };

        // Non-terminal node 0 cannot have a river template
        let mut r = turn_req();
        r.river_templates[0] = Some(valid_tpl.clone());
        assert!(validate_turn(&r).unwrap_err().contains("non-terminal or fold"));

        // Fold terminal node (terminal_reason == 0) cannot have a river template
        let mut r = turn_req();
        r.turn_nodes[1].terminal_reason = 0;
        r.river_templates[1] = Some(valid_tpl.clone());
        assert!(validate_turn(&r).unwrap_err().contains("non-terminal or fold"));

        // Showdown terminal node (terminal_reason == 1) accepts a valid river template
        let mut r = turn_req();
        r.river_templates[2] = Some(valid_tpl);
        assert!(validate_turn(&r).is_ok());
    }

    #[test]
    fn runouts_validation_guards_bounds_and_duplicates() {
        let valid = NativeRunoutRequest {
            hero: [51, 50],
            villains: vec![[47, 46]],
            board: vec![0, 17, 38],
            dead: vec![],
        };
        assert!(validate_runouts_request(&valid).is_ok());

        let mut bad = valid.clone();
        bad.hero = [52, 50];
        assert!(validate_runouts_request(&bad).is_err());

        let mut bad = valid.clone();
        bad.dead = vec![255];
        assert!(validate_runouts_request(&bad).is_err());

        let mut bad = valid.clone();
        bad.board = vec![0, 17];
        assert!(validate_runouts_request(&bad).is_err());

        let mut bad = valid.clone();
        bad.board = vec![0, 17, 38, 31, 12];
        assert!(validate_runouts_request(&bad).is_err());

        let mut bad = valid.clone();
        bad.villains = vec![];
        assert!(validate_runouts_request(&bad).is_err());

        let mut bad = valid.clone();
        bad.villains = vec![[47, 47]];
        assert!(validate_runouts_request(&bad).is_err());

        let mut bad = valid.clone();
        bad.board = vec![51, 17, 38];
        assert!(validate_runouts_request(&bad).is_err());

        let mut bad = valid.clone();
        bad.villains = vec![[0, 46]];
        assert!(validate_runouts_request(&bad).is_err());
    }

    #[test]
    fn pushfold_validation_guards_bounds_and_preserves_chipev_and_hu() {
        let chipev_hu = NativePushFoldRequest {
            stacks_bb: vec![10.0, 10.0],
            payouts: vec![],
            sb_bb: 0.5,
            bb_bb: 1.0,
            ante_bb: 0.0,
            bb_ante_bb: 0.0,
            max_callers: 1,
            iters: 1000,
        };
        assert!(validate_pushfold_request(&chipev_hu).is_ok());

        // HU with default max_callers = 2 is also valid (pushfold.rs clamps to 1)
        let mut hu_mc2 = NativePushFoldRequest {
            max_callers: 2,
            ..NativePushFoldRequest {
                stacks_bb: vec![10.0, 10.0],
                payouts: vec![],
                sb_bb: 0.5,
                bb_bb: 1.0,
                ante_bb: 0.0,
                bb_ante_bb: 0.0,
                max_callers: 2,
                iters: 1000,
            }
        };
        assert!(validate_pushfold_request(&hu_mc2).is_ok());

        hu_mc2.max_callers = 0;
        assert!(validate_pushfold_request(&hu_mc2).is_err());
        hu_mc2.max_callers = 3;
        assert!(validate_pushfold_request(&hu_mc2).is_err());

        let bad_nan = NativePushFoldRequest {
            stacks_bb: vec![f64::NAN, 10.0],
            payouts: vec![],
            sb_bb: 0.5,
            bb_bb: 1.0,
            ante_bb: 0.0,
            bb_ante_bb: 0.0,
            max_callers: 1,
            iters: 200,
        };
        assert!(validate_pushfold_request(&bad_nan).is_err());

        let bad_deep = NativePushFoldRequest {
            stacks_bb: vec![300.0, 10.0],
            payouts: vec![],
            sb_bb: 0.5,
            bb_bb: 1.0,
            ante_bb: 0.0,
            bb_ante_bb: 0.0,
            max_callers: 1,
            iters: 200,
        };
        assert!(validate_pushfold_request(&bad_deep).is_err());

        let bad_payouts = NativePushFoldRequest {
            stacks_bb: vec![10.0, 10.0, 10.0],
            payouts: vec![0.0, 0.0],
            sb_bb: 0.5,
            bb_bb: 1.0,
            ante_bb: 0.0,
            bb_ante_bb: 0.0,
            max_callers: 2,
            iters: 200,
        };
        assert!(validate_pushfold_request(&bad_payouts).is_err());

        let bad_neg_payout = NativePushFoldRequest {
            stacks_bb: vec![10.0, 10.0, 10.0],
            payouts: vec![50.0, -10.0],
            sb_bb: 0.5,
            bb_bb: 1.0,
            ante_bb: 0.0,
            bb_ante_bb: 0.0,
            max_callers: 2,
            iters: 200,
        };
        assert!(validate_pushfold_request(&bad_neg_payout).is_err());

        let bad_bb = NativePushFoldRequest {
            stacks_bb: vec![10.0, 10.0],
            payouts: vec![],
            sb_bb: 0.5,
            bb_bb: 0.0,
            ante_bb: 0.0,
            bb_ante_bb: 0.0,
            max_callers: 1,
            iters: 200,
        };
        assert!(validate_pushfold_request(&bad_bb).is_err());

        let bad_iters = NativePushFoldRequest {
            stacks_bb: vec![10.0, 10.0],
            payouts: vec![],
            sb_bb: 0.5,
            bb_bb: 1.0,
            ante_bb: 0.0,
            bb_ante_bb: 0.0,
            max_callers: 1,
            iters: 0,
        };
        assert!(validate_pushfold_request(&bad_iters).is_err());
    }

    #[test]
    fn river_rejects_non_positive_normalization_z() {
        let mut r = river_req();
        r.normalization_z = 0.0;
        assert!(validate_river(&r).unwrap_err().contains("normalization_z"));

        let mut r = river_req();
        r.normalization_z = -1.0;
        assert!(validate_river(&r).unwrap_err().contains("normalization_z"));

        let mut r = river_req();
        r.normalization_z = f64::NAN;
        assert!(validate_river(&r).unwrap_err().contains("normalization_z"));
    }

    #[test]
    fn river_three_validates_and_solves() {
        use crate::solver_commands::run_river_three_solve;
        use std::sync::atomic::AtomicBool;
        let req = NativeRiverThreeSolveRequest {
            board: [0, 5, 10, 15, 20],
            pot_bb: 20.0,
            stacks: [60.0, 60.0, 60.0],
            still_in: [true, true, true],
            ranges: [
                vec![(48, 49, 1.0), (16, 17, 1.0)],
                vec![(44, 45, 1.0), (12, 13, 1.0)],
                vec![(40, 41, 1.0), (8, 9, 1.0)],
            ],
            rake_pct: 0.0,
            rake_cap_bb: 0.0,
            bets: vec![0.5],
            raises: vec![1.0],
            raise_cap: 1,
            all_in: true,
            max_iterations: 100,
            target_gain_pct: 1.0,
        };
        validate_river_three(&req).expect("valid 3-player river request");
        let cancel = AtomicBool::new(false);
        let (_solver, _avg, resp) = run_river_three_solve(req.clone(), &cancel).expect("3-player river solve");
        assert!(resp.worst_gain_pct_pot < 2.0, "worst gain: {}", resp.worst_gain_pct_pot);
        assert!(!resp.nodes.is_empty());
        assert!(!resp.root_strategy.is_empty());

        let mut bad = req;
        bad.board[1] = bad.board[0];
        assert!(validate_river_three(&bad).unwrap_err().contains("duplicate board card"));
    }
}

#[cfg(test)]
mod flop_contract_tests {
    use super::*;
    use crate::solver_commands::NativeFlopNeuralSolveRequest;

    /// `flop_request.json` is produced by the TypeScript `buildFlopBaselineRequest`. If a field is
    /// renamed on either side, this test fails instead of the first real solve.
    #[test]
    fn request_built_in_typescript_deserializes_and_validates() {
        let json = include_str!("../tests/fixtures/flop_request.json");
        let req: NativeFlopNeuralSolveRequest = serde_json::from_str(json).expect("camelCase fields match");
        assert_eq!(req.board.len(), 3);
        assert_eq!(req.card0.len(), req.oop_prior.len());
        assert_eq!(req.nodes.len(), 51);
        assert_eq!(req.abstraction.as_deref(), Some("golden_v2"));
        validate_flop(&req).expect("request passes the guard");
    }
}
