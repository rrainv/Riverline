//! Request validation and cache fingerprints for the native solver IPC commands.
//!
//! The webview is untrusted input. A request with mismatched vector lengths or an out-of-range
//! node index must come back as an `Err(String)` instead of reaching solver code that indexes
//! slices directly. Fingerprints replace the old 64-bit hash cache keys: a cache hit now needs
//! byte-for-byte equality of every field that influences the solve.

use crate::solver_commands::{
    NativeFlopNeuralSolveRequest, NativeRiverNodeInput, NativeRiverSolveRequest, NativeTurnSolveRequest,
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
    for (s, e) in starts.iter().zip(ends.iter()) {
        if s > e || *e > n {
            return Err(format!("{what}: bucket range {s}..{e} is outside 0..{n}"));
        }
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

pub fn validate_river(req: &NativeRiverSolveRequest) -> Result<(), String> {
    finite_pos(req.pot_bb, "pot_bb")?;
    valid_rake(req.rake_pct, req.rake_cap_bb)?;
    valid_dcfr(req.alpha, req.beta, req.gamma)?;
    valid_iterations(req.max_iterations)?;
    finite_nonneg(req.target_exploitability_pct, "target_exploitability_pct")?;
    if !req.normalization_z.is_finite() {
        return Err("normalization_z is not finite".to_string());
    }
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
    valid_dcfr(req.alpha, req.beta, req.gamma)?;
    valid_iterations(req.max_iterations)?;
    finite_nonneg(req.target_exploitability_pct, "target_exploitability_pct")?;
    valid_cards(&req.turn_card0, &req.turn_card1, "turn")?;
    let n = req.turn_card0.len();
    valid_prior(&req.oop_prior, n, "oop_prior")?;
    valid_prior(&req.ip_prior, n, "ip_prior")?;
    validate_nodes(&req.turn_nodes, "turn")?;
    if req.branches.is_empty() {
        return Err("turn solve needs at least one river branch".to_string());
    }
    let mut weight_sum = 0.0f64;
    for (bi, b) in req.branches.iter().enumerate() {
        finite_nonneg(b.weight, "branch weight")?;
        weight_sum += b.weight;
        valid_cards(&b.card0, &b.card1, &format!("branch {bi}"))?;
        let rb = b.card0.len();
        if b.river_to_turn_idx.len() != rb {
            return Err(format!("branch {bi}: river_to_turn_idx has {} entries, expected {rb}", b.river_to_turn_idx.len()));
        }
        if let Some(bad) = b.river_to_turn_idx.iter().find(|&&t| t >= n) {
            return Err(format!("branch {bi}: river_to_turn_idx entry {bad} is outside 0..{n}"));
        }
        valid_buckets(&b.bucket_starts, &b.bucket_ends, rb, &format!("branch {bi}"))?;
    }
    if weight_sum <= 0.0 {
        return Err("river branch weights sum to zero".to_string());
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
            finite_pos(t.pot_at_river, "template pot_at_river")?;
            finite_nonneg(t.commit, "template commit")?;
            validate_nodes(&t.nodes, &format!("river template {i}"))?;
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
    f.u64(req.branches.len() as u64);
    for b in &req.branches {
        f.f64(b.weight);
        f.bytes(&b.card0);
        f.bytes(&b.card1);
        f.usizes(&b.river_to_turn_idx);
        f.usizes(&b.bucket_starts);
        f.usizes(&b.bucket_ends);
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
    f.0
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::solver_commands::{NativeRiverLockInput, NativeTurnBranchInput, NativeTurnRiverTemplateInput};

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
            alpha: 1.5,
            beta: 0.0,
            gamma: 2.0,
            turn_card0: vec![0, 2],
            turn_card1: vec![1, 3],
            oop_prior: vec![0.5, 0.5],
            ip_prior: vec![0.5, 0.5],
            turn_nodes: tree(),
            branches: vec![NativeTurnBranchInput {
                weight: 1.0,
                card0: vec![0, 2],
                card1: vec![1, 3],
                river_to_turn_idx: vec![0, 1],
                bucket_starts: vec![0],
                bucket_ends: vec![2],
            }],
            river_templates: vec![None, None, None],
            max_iterations: 50,
            target_exploitability_pct: 0.5,
        }
    }

    #[test]
    fn valid_requests_pass() {
        assert!(validate_river(&river_req()).is_ok());
        assert!(validate_turn(&turn_req()).is_ok());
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
    fn turn_rejects_bad_branch_and_template_count() {
        let mut r = turn_req();
        r.branches[0].river_to_turn_idx[1] = 9;
        assert!(validate_turn(&r).unwrap_err().contains("outside"));

        let mut r = turn_req();
        r.river_templates.pop();
        assert!(validate_turn(&r).unwrap_err().contains("river_templates"));

        let mut r = turn_req();
        r.river_templates[0] = Some(NativeTurnRiverTemplateInput { pot_at_river: 10.0, commit: 0.0, nodes: vec![] });
        assert!(validate_turn(&r).is_err());

        let mut r = turn_req();
        r.branches.clear();
        assert!(validate_turn(&r).is_err());
    }

    #[test]
    fn turn_fingerprint_distinguishes_trees_the_old_hash_conflated() {
        let a = turn_req();
        let mut b = turn_req();
        // Same node count, same priors, same branch weights: only a bet size differs.
        b.turn_nodes[1].invest0 = 3.3;
        assert_eq!(a.turn_nodes.len(), b.turn_nodes.len());
        assert_ne!(fingerprint_turn(&a), fingerprint_turn(&b));

        let mut c = turn_req();
        c.branches[0].card0[0] = 4;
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
}
