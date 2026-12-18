# Riverline Solver — Master Plan V2.1 (Post-V2 Audit & Critical Fixes Applied)

> **Status:** Active master plan on branch `feat/solver-audit-fixes` (2026-12-18). Incorporates every finding (`F1–F7`, `Q1–Q7`) from `docs/SOLVER_SECOND_OPINION_V2.md`.
> **Principle:** Offline-first, free for users (`$0/mo` server cost), honest capability & `trust` badges (`Exact`, `Verified`, `Estimated`, `Unavailable`), zero silent hallucinations, and Rust-side ship gates.

---

## 1. Where We Stand Today (Verified Facts & Fixes Applied)

### Critical Fixes Just Landed on `feat/solver-audit-fixes`
- **`F5` — True DCFR Strategy Averaging (`turn.rs`, `river.rs`, `flop.rs`):**
  - Fixed `strat_weight` from `(t / (t + 1))^gamma` (near-uniform averaging) to true telescoped DCFR `t^gamma`.
  - **Measured impact (32 spots):** `golden_v2` at **100 iters** now hits **`0.359% pot` exploitability at `0.30 spots/s`** vs **`0.744% pot` at `0.14 spots/s`** at 200 iters before — **2.1× faster AND half the label noise**, cutting AWS datagen cost roughly in half!
- **`F1` — Exact Rust-vs-Python Canonical Suit Parity (`flop.rs`):**
  - Ported `train_turn_mlp.py::board_canonical_and_stabilizer` (`(suit_count desc, ranks desc)`) into `flop.rs::canonical_suit_perm`, eliminating the **79.06% suit-labelling mismatch** on turn boards.
- **`F2` — Exact Fold vs. Turn/All-In Chance Weighting (`flop.rs`):**
  - Fixed neural turn leaf weight from `1/49` (`45/49 = 0.918` shrinkage vs folds) to exact **`1/45`** (`45/45 = 1.000`), matching fold leaves identically.
- **`F3` — Exact Precomputed All-In Pairwise Equity Matrix (`flop.rs`):**
  - Replaced the suit-biased single-river-card formula (where 9-out flush draw equity swung `19%–83%`) with an **exact `r_flop × r_flop` pairwise equity matrix** over all `C(49, 2) = 1,176` turn×river runouts (`990` disjoint runouts per pair). Fixes `F3`, fixes `F2` for all-in leaves, and restores exact suit equivariance for `F4`.
- **`F4` — Runtime Symmetry Guard & Numerical Equivalence Test (`flop.rs`):**
  - Added runtime reach-symmetry check (`1e-9` tol, automatic fallback to all 49 turns counted in `stats.symmetry_fallbacks`) and a numerical equivalence unit test proving collapsed (`36` two-tone, `23` monotone, `37` paired rainbow) matches uncollapsed (`49`) to `< 1e-12` (average saving across random flops: `~17%`).

### Baseline Model & Runtime Measurements
- **DeepSets Teacher (`B`, `0.32M` params, `105k` `golden_v1` spots):** `1.798% pot wMAE` (`1.070%` realistic, `4.43%` worst 10%, `R² = 0.9982`). *(Note: prior `105k` shards had `~0.54–0.65%` label noise from `F5`; fresh `F5`-fixed shards will have ~2–3× cleaner labels!)*
- **Distilled Flat Student (`C`, `36.6M` params, `3×` synthetic rows):** `2.570%` FP32 / `2.734%` INT8 (`keep_edges`).
- **Desktop Inference (Batch 49, laptop 8 threads):** `tract` `112 ms` FP32 / `3,979 ms` INT8 vs **`ort` `13.5–15.7 ms` FP32 / `7.7 ms` INT8 (`keep_edges`)**.
- **Leaf-cache sharing at `tol = 0`:** Measured `~1.43×` (`30%` hit rate), not `2×`; larger speedups (`5–10×`) come from a validated `tol > 0` sweep in the Rust benchmark.

---

## 2. Strategic Decisions & Honest Guardrails

1. **Ship Gate Must Be Rust (`flop.rs` + `ort` vs `golden_flop`), NOT Python:**
   - `tools/solve_flop_with_mlp.py` differs from `flop.rs` in 5 ways. The Python script is a model-quality reference only; shipping requires a **Rust benchmark harness** scoring `flop.rs` + real `ort` oracle against exact `golden_flop` best-response exploitability & decision agreement.
2. **Abstraction ID Locked in Model Metadata:**
   - Because the 2,711 input features do not encode bet-tree abstraction, `RLM2` metadata must carry `abstraction_id` and the runtime must refuse a flop tree whose abstraction mismatches training.
3. **Never Mix Pre-`F5` and Post-`F5` Shards:**
   - Regenerate the 400-iter validation set (seed `9,000,000`) and all `golden_v2` training shards (seed `< 9,000,000`) with `F5` active.
4. **Realistic AWS Budget & 1-Hour Bake-Off First:**
   - `golden_v2` is measured `3.3×` slower than `golden_v1`, but `F5` cuts required iterations in half (`100` iters `0.36%` vs `200` iters `0.74%`).
   - **Step before burst (`~$3`):** Benchmark **1 hour of `c7g.16xlarge` vs 1 hour of `c7a.16xlarge`** (`--spots 2000`, `golden_v2`, `--target-expl 0.35 --iters 150`) and pick the winner by **spots per dollar**.
   - **Realistic cost for `500k` `golden_v2` spots after `F5`:** **`~$30–$105`** depending on region spot price (instead of `$60–$225` pre-`F5`).
5. **Fold On-Policy Turn Ranges Into `golden_v2` (Not Deferred to Wave 4):**
   - Use our now-fixed (`F1–F5`) Rust flop solver to harvest real flop-reached turn ranges and mix ~20–25% into `golden_v2` training data so the oracle doesn't suffer leaf distribution shift.
6. **Honest Multiway & Push/Fold Boundaries (AGENTS.md §4 Compliant):**
   - **Push/Fold + ICM (`≤ 20bb`, 2–9 players):** Sub-second (`< 300ms`) in Rust using **at most 2 callers** (~37 caller subsets), precomputed 2-way (`169²`) & 3-way (`169³`) hand-class equity tables, stack-vector-keyed `O(N² · 2^N)` Malmuth-Harville ICM cache, and fictitious play. Badged **Exact within stated model** (push/fold only, ≤2 callers, hand-class equities, ICM).
   - **Multiway Postflop (3+ players):**
     - **Exact outputs only:** True multiway equity with card removal, pot odds, and collective bluff break-even fold frequency `s / (P + s)`.
     - **Estimated outputs (with assumption printed):** Per-opponent defense split.
     - **NEVER:** Invented EQR multipliers pretending to be EV, or fabricated softmax "mixed frequencies".
     - Optional 3-way River CFR badged **`Estimated`** (Nash non-uniqueness in 3-player games).
   - **Preflop Anchors:** Shipped as **`Estimated`** (EQR-based 6-max/9-max preflop cannot be circularly calibrated from a HU flop solver alone).

---

## 3. Updated Execution Order (Verified Sequence)

1. **Wave 1A — Validation & Rust Ship Gate (`$0`, Days 1–3):**
   - Re-verify `F5` on 500 spots (including 400-iter validation config) to lock `--target-expl` (likely `0.35%` with `--iters 150`).
   - Approve **`ort`** dependency + record license (`AGENTS.md §6.1, §6.6`) and build the **Rust `golden_flop` benchmark harness** (`flop.rs` + `ort` vs exact best-response + decision-agreement + `leaf_tol` sweep).
   - Run the **Distillation Learning Curve** on free Colab (~15 CUs): hold `768×4`, `1536×6`, and compact DeepSets (`W=64`, 1 round) fixed across `1×, 3×, 6×, 12×` teacher-labelled rows to separate data-bound vs architecture-bound error before picking the shipping student!
2. **Wave 1B — Independent Ship Wins (Parallel, `$0`):**
   - Ship **Exact Rust Push/Fold + ICM** (2–9 players, ≤2 callers, `< 300ms`).
   - Merge `feat/solver-audit-fixes` → `main` once Rust & npm gates pass, and surface `trust` badges in the Solver UI.
3. **Wave 2 — Informed AWS Spot `golden_v2` Burst (`~$3` bake-off, then `~$30–$105`):**
   - 1-hour `c7g` vs `c7a` bake-off → pick winner by spots/$.
   - Generate `500k` `golden_v2` spots (including ~20–25% on-policy flop-reached turn ranges) + fresh `2,000`-spot 400-iter validation set (seed `9,000,000`).
   - Train `golden_v2` DeepSets teacher + winning student architecture on free Colab CUs → `keep_edges` INT8 → pack `RLM2` (with `abstraction_id` + full manifest) → verify on Rust `golden_flop` ship gate!
4. **Wave 3 — Unified Brain & Product Polish (`$0`):**
   - Wire unified Rust `SolverOracle` + Bayesian street-by-street range narrowing into `Solver`, `Play`, `Duel`, `Record a hand → Check GTO`, and `Review`.
   - Ship Preflop Anchor Pack (`Estimated`) + Honest Multiway Equity/Pot-Odds/Bluff-Breakeven Panel + Batch Hand-History Auto-Leak Coach.
