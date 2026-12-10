# Re-Audit (Round 2) — V1 Foundation Code + Revised `$0` Vertical Slice

**Scope:** `feat/v1-turn-rust-flop-current-reach-icm` (working tree on 2026-12-10). Files: `crates/riverline-solver/src/turn.rs`, `engine/solver/flop-subgame.ts`, `engine/solver/icm-river.ts`, `engine/personal-strategy/multiway-heuristic.ts`, and the revised design spec.
**Method:** I did not take any claim on trust. I compiled `turn.rs` natively and replayed a TS turn solve through it (harness below). I ran the TS turn solver in `all_rivers` vs `exact_isomorphic` mode, ran the ICM solver against edge cases, and read the flop leaf code line by line.

**Repro tools added with this review:**
- `tools/turn-parity-dump.mjs` dumps a TS turn solve (tree, river branches, priors, root average strategy).
- `crates/riverline-solver/examples/turnpar.rs` replays that dump through `TurnSolverCore` and diffs the root strategy.

```
node tools/turn-parity-dump.mjs 200 all_rivers            # add --wide for R≈1,128
cargo run --release --manifest-path crates/riverline-solver/Cargo.toml --example turnpar -- target/turn-parity/spot.txt target/turn-parity/ts_root.txt
```

(The laptop has no MSVC `link.exe`, so run these on the Desktop or under WSL. The `x86_64-pc-windows-gnu` toolchain also works once you are allowed to install things.)

---

## 1. Verdict: **CONDITIONAL GO**

The *plan* is now structurally right. The scope cuts were correct, cloud spend is locked, the work is properly gated, and the MLP / exact-ICM / NashConv direction is sound.

The *code the plan stands on* is not ready to generate a single training label. I found **two correctness bugs that would silently poison Step 3 (golden reference) and Step 4 (dataset)**:
- Rust turn folds are mis-scaled.
- Isomorphic river aggregation is wrong per combo, in both TS and Rust.

I also found **two design holes in the golden-flop step**: it doesn't fit in 32 GB as specified, and as specified it measures tree mismatch rather than net error.

The local throughput estimate is ~2–4× optimistic.

**Conditions for GO:**
1. Fix C1 and C2 below and add parity tests for them.
2. Redesign Step 3 per §3.1–3.3.
3. Re-baseline Step 4 throughput on real hardware before committing to "3–4 days".

None of these needs money. All of them need to land before Step 3 starts.

---

## 2. Code-level findings (ranked)

### C1 — CRITICAL: `turn.rs` scales fold payoffs inconsistently with showdown/river payoffs (verified)

`traverse_turn` evaluates turn **fold** terminals directly on turn combos with weight 1.0. Every **showdown/river** leaf, however, is aggregated as Σ_r (w_r / W) · cfv_r over the river branches. Rivers that collide with either hand drop out of that sum. For any disjoint pair of hands, only 44 of the 48 rivers survive, so every non-fold payoff carries an implicit **44/48 ≈ 0.917** factor that folds don't get. **Folds are therefore worth ~9% more than they should be, relative to continuing.** That changes the equilibrium: bluffs and folds both get mispriced.

TS `turn-subgame.ts` evaluates folds *through the river contexts* for exactly this reason, so it is consistent.

**Evidence (identical tree/ranges/rivers, 200 iterations):**

| | Root range freq (check / bet 66% / all-in) | Per-combo max abs diff vs TS |
|---|---|---|
| TS `turn-subgame.ts` | 0.837 / 0.158 / 0.005 | — |
| `turn.rs` as committed | **0.967 / 0.028 / 0.005** | **0.62** |
| `turn.rs` with folds routed through river branches | 0.837 / 0.158 / 0.005 | 0.11 (mean 0.006) |

**Fix:** either evaluate folds via the branches, or multiply the direct fold CFV by the same per-pair valid-river fraction. The patch I tested replaces the fold block in `traverse_turn`:

```rust
if is_fold {
    out_cfv.fill(0.0);
    let inv_w = 1.0 / self.total_river_weight;
    let fold_node = self.turn_nodes[node_id].clone();
    for b_idx in 0..self.branches.len() {
        let rb = self.branches[b_idx].card0.len();
        let ws = self.branches[b_idx].weight * inv_w;
        let mut opp_r = vec![0.0f32; rb];
        for i in 0..rb { opp_r[i] = opp_reach[self.branches[b_idx].river_to_turn_idx[i]] as f32; }
        let mut cfv_r = vec![0.0f32; rb];
        self.eval_river_terminal_f32(b_idx, self.pot_bb, 0.0, &fold_node, traverser, &opp_r, &mut cfv_r);
        for i in 0..rb { let t = self.branches[b_idx].river_to_turn_idx[i]; out_cfv[t] += cfv_r[i] as f64 * ws; }
    }
    return;
}
```

This patch is a correctness reference, not the final form. It costs one O(R) pass per river per fold terminal. The cheaper exact form multiplies the direct turn-level fold CFV by (W − w(c0) − w(c1) − Σ blocked-by-opp)/W, computed with the same inclusion–exclusion trick.

**About the residual 0.11:** per-combo differences start at 3e-4 after 5 iterations and grow. They come from f32 rounding flipping the sign of near-zero regrets, which makes regret matching jump for indifferent combos. Range-level frequencies match to 3 decimals. So **parity tests must compare range frequencies and EVs with tolerances, never per-combo bit-exactness**. This is the determinism point from round 1, now measured.

### C2 — CRITICAL: Isomorphic river aggregation is wrong per combo (TS **and** Rust; verified)

`compressIsomorphicRivers` merges, for example, 7♥ and 7♦ into one branch with `weight = 2` when ♥ and ♦ are off-board and range-symmetric. The solver then solves **only the representative river** and adds `weight × cfv_rep[i]` to **every turn combo i, without permuting suits**. The correct contribution for combo i from member card c′ is cfv_rep[π_{c′}(i)], where π swaps the suits. Combos holding the swapped suits therefore get systematically wrong values:
- a combo that blocks the representative gets nothing from the group;
- its suit-mirror gets double credit.

**Evidence:** TS solver, `Ks Qs 7c 2c` (♥/♦ off-board, symmetric ranges), 300 iterations. Per-combo EV in bb, pot 20:

| Combo pair (suit mirrors) | `all_rivers` (truth) | `exact_isomorphic` |
|---|---|---|
| 6♥7♥ / 6♦7♦ | 6.30 / 6.30 | **4.70 / 7.62** |
| 7♥8♥ / 7♦8♦ | 6.21 / 6.21 | **4.59 / 7.87** |
| 7♠7♥ / 7♠7♦ | 28.89 / 28.89 | **28.02 / 29.59** |
| 7♥A♥ / 7♦A♦ | 7.94 / 7.94 | **6.30 / 9.13** |

The aggregate EV is nearly unchanged (15.975 vs 15.940), and the reported exploitability is nearly unchanged too (0.238% vs 0.234%), because the best-response code uses the same broken aggregation. **That is why the existing gates never caught this.** Errors of ~8% pot on individual combos would be learned straight into the MLP as label noise, structured by suit.

The asymmetric values also make the turn strategy asymmetric, so after the first iteration the "range-symmetric" precondition that justified merging the suits no longer holds.

`RiverBranchSpec` in `turn.rs` has only one `river_to_turn_idx`, so the bug **cannot even be fixed there without a schema change**.

**Fix:** store, per merged member card, a 1,326→1,326 suit-permutation table, and apply it on both the reach scatter and the CFV gather. Until then, **ban `exact_isomorphic` from data generation and from the golden reference**, and add a gate that suit-mirror combo EVs match to 1e-6.

### C3 — MAJOR: `flop-subgame.ts` clamps the neural leaf to [0, 1] × pot, which destroys the information the net exists to add

`refreshLeafSharesFromCurrentReaches` sets `share = clamp(pred.ev / totalPot, 0, 1)`. The training labels come from `compute_root_combo_evs`, where a called pot-size value bet earns `pot + bet` (2.0× pot) and a called bluff loses its bet (< 0). Clamping to [0, 1] erases implied odds, reverse implied odds and fold-equity value. It also breaks the zero-sum constraint the decoder enforces. So the "neural" leaf can never value a hand above "win the pot at showdown", which is the same ceiling the equity baseline has.

**Fix:** don't clamp. Bound to the physically possible range, [−remaining stack, pot + remaining stack], and re-apply the zero-sum projection after any bounding.

### C4 — MAJOR: The `pure_equity` baseline isn't equity, so the Step 6 gate would compare against a strawman

`buildFlopComboContext` scores each combo by its **average 7-card rank over 8 deterministic index-stepped runouts**. `evalTerminalCfv` then runs a **winner-takes-all showdown on that score**. That is a strength ranking, not equity. An overpair vs a flush draw is ~65/35 in reality, but this "showdown" pays 100/0. And with only 8 fixed runouts, a flush draw only gets credit when both cards come in its suit.

Any net will "decisively beat" this baseline, so the Step 6 gate would pass for the wrong reason.

**Fix:** the baseline must be **true check-down equity**: per-combo equity vs the opponent's current reach, enumerated over all turn/river cards with card removal. `weighted-equity.ts` already exists. Precompute the per-runout hand ranks once and accumulate per iteration. A second useful baseline is **equity × fixed realization factor** (IP ≈ 1.05, OOP ≈ 0.9). Report the net vs **both**.

### C5 — MAJOR: Leaf-refresh dynamics are unsound in ways a liveness check can't see

- **Current-strategy snapshots:** the recorded reaches are the *current* strategy (one iterate), captured during the last traversal before each refresh. CFR current strategies oscillate, so every k = 10 iterations the leaf game jumps, and the average strategy integrates over a sequence of different games. **Fix:** query the net with **average-strategy reaches** (or an EMA of current reaches), or refresh every iteration (cheap for an MLP). Measure exploitability against the *final* leaf **and** against the golden reference.
- **Zero-reach trap:** if a player's whole range stops reaching a leaf (e.g. never bets), the net is queried with an all-zero range. The decile masses go to 0, so the output for that player's combos is garbage. That garbage then feeds those combos' regrets for the action, so a never-taken action can stay locked out because of a meaningless leaf value. **Fix:** floor the query reaches, e.g. 0.98·reach + 0.02·prior, before querying.
- **The gate asserts `refreshes >= 10`.** That proves the code ran, not that it improved anything. It is the same symptom-level check as round 1.
- **Still OOD:** the 26-dim decile net was trained on 5-card river spots and is now fed 3-card flop boards with 8-runout scores. Acknowledged, but every flop number from this path is meaningless until the turn-start MLP exists. Don't put any of them in UI copy.

### C6 — MODERATE: `icm-river.ts` accepts an impossible stack configuration silently (verified)

The tree is built from `spec.effectiveStackBb`, while the payoffs use `icm.stacksBb` with `Math.max(0, …)`. With `effectiveStackBb: 40` and an OOP stack of 20, nothing throws. OOP can "lose" 40, gets floored at 0, and IP still gains 40, so chips are created from nothing.

**Fix:** assert `effectiveStackBb ≤ min(stacks[oop], stacks[ip]) + 1e-9`, or derive it from `stacksBb`. Also:
- `rakePct` is silently ignored. Throw if it is set, or document it.
- `nashConv` uses `Math.max(0, …)` per player. Report the raw value and **assert ≥ −1e-9**. A negative best-response gain means a bug, and clamping hides it.

**What is correct (checked):**
- Terminal $EV math (fold, win, lose, chop with pot/2), with other players' stacks held fixed.
- Best response is exact for the river: per-combo max at the BR player's nodes, opponent at average strategy, card removal via validOpp, Z-normalized.
- Absolute (non-delta) utilities don't bias regrets, because opponent reach under each traverser action partitions the same mass.

On the benchmark spot, NashConv = 0.0317 $, which is **0.09% of the $34.57 all-in swing**. My wider-range run fell from 0.40% → 0.078% → 0.015% of the swing at 50 / 200 / 1,000 iterations. So convergence is real here. Report NashConv **relative to the pot's $ swing** (win − lose at the all-in terminal), not as a % of the prize pool, which shrinks automatically as fields get bigger.

### C7 — MODERATE: The multiway heuristic has a mislabeled formula, hidden priors and arbitrary constants

- **Mislabeled output:** `bluffToValueRatio` uses s/(1+2s), which is the bluff **share of the betting range**, not the bluff:value **ratio** (s/(1+s)). For a pot bet those are 33% vs 50%. It is also a river-indifference formula, applied to flop c-bets where "bluffs" are draws with equity.
- **Hidden priors:** `rangeAdvantage` defaults to **+0.10** and `nutAdvantage` to **+0.05`. Callers that omit them silently assume Hero has the advantage, which biases toward c-betting. Default to 0, or make them required.
- **Shared MDF:** 1 − (1 − P/(P+B))^{1/(k−1)} is correct **only for independent, simultaneous folds**. Real defenders act in sequence, and once one calls, the bluff has already failed. Fine for an `Estimated` badge, but say so.
- **Arbitrary constants with no derivation or test:** 0.76^{k−2}, 0.62^{k−2}, the 0.8 sandwich multiplier, and the texture multipliers.
- **What it gets wrong as poker:**
  - It ignores who the aggressor is and their position (OOP vs IP PFR).
  - It has no check-raise model, so trapped-middle players do raise multiway.
  - At SPR ≤ 1 it should move toward jam-or-check and widen value, not just cap size at 50%.
  - `paired` and `monotone` can't both be true.
  - Defense vs a merged small bet and vs a polar overbet comes out identical except through sizing.
- **A meaningful upgrade without pretending to be a solver:** a **one-street fixed-response best response** using your exact multiway equity engine. Model each defender as continuing with the top (shared-MDF) fraction of their range by equity. For each Hero hand class compute EV(bet) = Σ_c P(c callers)·[eq_c·(P + (c+1)B) − B] vs EV(check) ≈ eq_all·P·realization, and bet the classes where EV(bet) > EV(check). That replaces every magic constant with arithmetic on real ranges, is honest (`Estimated · fixed-response`), and runs in milliseconds.

### C8 — MINOR: `turn.rs` structure blocks the next steps

- All scratch buffers (`card_sum`, `by_live_idx`, …) live on `&mut self`, and recursion borrows `&mut self` throughout. **rayon can't be added without a refactor**: each river subtree needs its own scratch, and branches must be iterated via `par_iter_mut` over `river_subtrees[leaf]`.
- Three `Vec` allocations per branch per leaf visit per traversal. Hoist them.
- There is no best response, no EV extraction, no C-ABI and no tests. Today `turn.rs` can't report its own exploitability, so you can't check whether it converges natively. **Add `compute_best_response` before rayon.**
- A turn leaf with stack behind but a missing river template is silently treated as a check-down. Assert instead.
- Measured: R = 1,128, 48 rivers, a minimal turn tree (1 size + all-in) with a raise-capped river: **~88 ms/iteration single-threaded**, i.e. **~9 s/spot @100 iterations, ~35 s @400**.

---

## 3. Remaining blind spots in the `$0` Vertical Slice

### 3.1 The golden exact flop reference doesn't fit in 32 GB as specified

Take a compact tree: ~6 flop lines to the turn × 49 turns × ~6 turn lines × 48 rivers ≈ **85k river subtrees**. At ~12 nodes each with R ≈ 1,081 in f32, that is ≈ **50+ GB** of solver state, before the two extra node-locked solves per flop that the metric in §3.3 needs.

Options:
- cap golden ranges at R ≤ ~400 (≈ 20 GB);
- or use a **fixed** iso implementation (C2) on two-tone/monotone flops;
- or use an established open-source solver with compressed storage as the oracle, offline only (mind the AGPL).

Budget ~1–2 h per flop on 12 threads at 400 iterations. "20–50 flops overnight" is optimistic by several nights.

### 3.2 Compact golden trees will measure tree mismatch, not net error

A turn-start CFV net learns values **under the turn/river bet abstraction it was trained on**. If training spots use a rich menu (e.g. 33/75/125 + raises) and the golden game uses "1 size + all-in", the net's leaf values assume continuation options the golden game doesn't have. The best response will then charge the net for that mismatch.

**Fix:** generate the training spots (or at minimum a dedicated validation set and net) with **exactly the golden turn/river abstraction**, and keep the abstraction id in the RCFV manifest so a mismatch fails loudly.

### 3.3 "Full-game exploitability of the flop strategy" isn't defined until you say what plays turn and river

A depth-limited solve produces only a flop strategy. Use **locked-flop regret**:
1. Node-lock Player P's flop strategy (the one produced with the net leaf).
2. Solve the rest of the game exactly: the opponent's flop strategy plus all turn/river play for both players.
3. Report P's EV loss vs the unlocked exact equilibrium.

Do this for both players and with both baselines (C4). It is computable with your exact solver plus node locks, it isolates the flop decision, and it is what the gate should threshold.

### 3.4 The Step 4 throughput is ~2–4× optimistic

- "34 threads" is hyperthreads. The Ryzen 5 7500 is 6C/12T. The Ultra 9 185H is 6P + 8E + 2LP-E; the E-cores are much slower, and a 14" laptop throttles under 24/7 load. This code is memory-bandwidth-bound, so plan on **~10–14 effective core-equivalents**.
- At ~9 s/spot (100 iterations, minimal turn tree) that is ≈ 100–130k spots/day. At the 400 iterations you want for **every** label that is ≈ 25–35k/day. The spec's 400-iteration subset only covers measuring label noise, but 100-iteration labels at ~1.5% pot error then cap the net there.
- **Realistic:** 500k labels at 100–200 iterations ≈ 1–2 weeks, not 3–4 days. Decide explicitly whether to train on noisy-but-many or clean-but-fewer. The 100k/250k/500k scaling curve is exactly the experiment that answers this, so run it at **both** label qualities.

### 3.5 Random river sampling adds a second noise source the 400-iteration subset won't measure

Per-spot random river subsets are unbiased, but they add per-combo variance from *which* rivers were drawn. The held-out evaluation set must use **all rivers** at high iteration counts, otherwise label noise and model error can't be told apart.

### 3.6 Mahalanobis in 2,652 dimensions

- The covariance is **exactly singular**: board-blocked combos are constant zeros and suit canonicalization ties coordinates. Realistic ranges also lie on a low-dimensional manifold.
- **Fix:** run Mahalanobis on the **MLP's penultimate-layer embedding** (standard practice; Lee et al. 2018) with Ledoit–Wolf shrinkage. Or use kNN distance in that space. Or use PCA to ~64–128 components on a 169×2 hand-class aggregation, conditioned on board texture.
- **Calibrate the threshold** against locked-flop regret on the golden set; don't pick a percentile.

### 3.7 Spec wording regressions

- "River HU & **3-Way**: 100% exact" — 3-way CFR has no equilibrium guarantee. Write "CFR approximate (multiway)".
- "Turn HU: 100% exact 48-river **isomorphic**" — false until C2 is fixed.
- "Deterministic reduction order" — the parity data above shows f32 regret-sign flips. State a tolerance policy instead of implying bit-exactness.

---

## 4. Ordered to-do before Step 3 (all $0)

1. **C1:** fix the fold scaling in `turn.rs`; add the `turnpar` range-frequency parity check (tolerance 0.005) to CI on the Desktop.
2. **C2:** add a suit-mirror EV equality gate (it fails today). Ban `exact_isomorphic` until the permutation tables land in both TS and Rust.
3. Add `compute_best_response` to `turn.rs`, with a realistic-range exploitability threshold in `benchmark:solver`.
4. **C3–C5:** remove the clamp, build the true-equity baseline, floor the query reaches, and use average-strategy reaches.
5. **C6:** stack assertion; report raw NashConv, normalized by the pot's $ swing.
6. Redesign Step 3 (§3.1–3.3), then re-baseline Step 4 throughput on real hardware.

Only then move on to rayon, the MLP and data generation.
