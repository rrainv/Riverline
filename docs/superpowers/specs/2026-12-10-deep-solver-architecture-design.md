# Riverline Pro Solver Architecture — Grounded Master Spec (v2, Post-Adversarial Review)

**Date:** 2026-12-10
**Status:** Review-Corrected & Locked (Zero cloud spend until the \$0 Vertical Slice passes its golden exploitability gate)
**Review Record:** Incorporates all measured benchmarks and mathematical corrections from [2026-12-10-deep-solver-architecture-review.md](./2026-12-10-deep-solver-architecture-review.md) and `crates/riverline-solver/examples/rbench.rs`.

---

## 1. Ground-Truth Performance Baseline (Measured, Not Guessed)

Measured natively on `crates/riverline-solver` (`--release`, `f64`, single cloud vCPU, pot 20, stack 100, bets `33%/75%/All-in`):

| Range Size & Tree | Decision Nodes | ms / DCFR Iter (1 core) | Convergence |
|---|---|---|---|
| `R = 60`, no raises (old toy generator) | 12 | `0.035 ms` | — |
| `R = 1,081`, no raises | 12 | `0.65 ms` | — |
| **`R = 1,081`, `raise_cap = 1`** | 28 | **`1.40 ms`** | `1.54%` pot @100 it · `0.73%` @200 · **`0.36%` @400** · `0.17%` @800 |
| `R = 1,081`, `raise_cap = 2` | 56 | `2.7–2.9 ms` | — |

**Realistic Runtime Targets (Native Multi-Core `f32` SIMD on Desktop Ryzen 5 / Zenbook Ultra 9):**
- **Exact River HU (`R = 1,081, raise_cap = 1`):** `~100–300 ms` (`< 0.15%` pot expl).
- **Exact Turn HU (`R = 1,081`, all 48 isomorphic rivers, 12 threads):** `~2–5 s` (`< 0.35%` pot expl; note: rainbow turns have zero suit isomorphism reduction).
- **Depth-Limited Flop HU (MLP leaf refreshed every `k` iterations, batched turn cards):** `~0.3–1.0 s`.

---

## 2. Core Architectural Decisions (What Stays, What Changed, and Why)

### 2.1 What Stays (Validated as Strong)
1. **Single-Source Rust Core (`crates/riverline-solver`):** Native x86_64 (`rayon` `cfg`-gated out of `wasm32` so WASM stays zero-dependency) + `wasm32` target for web preview/tests. Fixed-order reductions for cross-platform determinism.
2. **Full 1,326-Combo HU Representation (`LeafValueModel` trait):** Zero bucketing loss, exact card removal, swappable binary contract (`RCFV v2`), pure-GTO neural leaf + live custom node-locking on active streets.
3. **Exact Solvers Where Exact Is Feasible:**
   - **River HU & 3-Way:** 100% exact native Rust DCFR (`f64` / `f32`).
   - **Turn HU:** 100% exact native Rust 48-river isomorphic DCFR.
   - **Short-Stack Push/Fold & Reshove (`1..15 bb` + `18–25 bb`):** 100% exact multi-player `169 × 169` DCFR with `players_behind` and card bunching (run locally for \$0).
   - **ICM on Exact River & Turn:** Exact **Malmuth-Harville terminal stack utilities** (`engine/icm.ts`) evaluated on each terminal outcome — capturing true nonlinear bet-size risk premium, gated by **`NashConv`** (not zero-sum exploitability).
4. **Honesty & Verification Culture:** `benchmark:solver` gates all solver claims; unsafe continual re-solving across streets in Playable Table is explicitly disclosed unless a re-solving gadget (CFR-D/DeepStack) is added.

### 2.2 Critical Corrections Adopted From the Review
1. **DeepStack / ReBeL MLP Instead of `1,326 × 1,326` Cross-Attention:**
   - Input: `2 × 1,326` current reach vectors + board/pot/stack/rake encoding; Output: `2 × 1,326` per-combo CFVs with an outer zero-sum layer.
   - Backbone: `4–6` hidden layers × `512–1,024` width (`~3–8M` params, `~6–16 MFLOP`/eval) — **3,000–5,000× cheaper** than cross-attention, trains directly on the **GTX 1660 Super**, and runs fast on **CPU** (pure-Rust GEMM or ONNX CPU, eliminating Windows CUDA/DirectML DLL headaches in v1!).
2. **Exact Suit-Stabilizer `G` Equivariance:**
   - Canonicalize board suits by `(count, sorted_ranks_desc)`. For tied suits (empty suits or paired suits, `|G| <= 6`), augment training with random permutations in `G` and average over all `|G|` permutations at inference. Property-test `f(π·x) == π·f(x)` on exact solver outputs.
3. **True Depth-Limited Flop Solving (Fixing `flop-subgame.ts`):**
   - Must **re-query the Turn leaf net with current reaches** every `k` iterations across enumerated Turn cards — NEVER evaluate once from root priors, and NEVER blend heuristically 65/35 with raw equity!
   - Disclose in Exploit Lab that a Flop node-lock assumes equilibrium play from the Turn leaf onward.
4. **Unbiased Labels & Broad Non-Pruned Training Ranges:**
   - Use **random unbiased river sampling** per Turn spot (no rank-only 16-river flush bias) and validate label convergence at `400` iterations (`~0.35%` pot expl).
   - **Never drop zero-reach combos from the label set** (node-locks and re-solving gadgets need CFVs for all combos).
   - Training mixture: **~50% realistic Flop-filtered ranges + ~30% DeepStack random recursive ranges + ~20% node-lock-distorted ranges**, paired with a **range-space Mahalanobis OOD score** (1 model, not 3-seed ensemble) falling back to the exact Turn solver.
5. **Cut Ill-Posed & Premature Scope (Deferred to v2+):**
   - **Cut `Turn3WayCFVNet` & `Turn4WayCFVNet`:** With `>= 3` players, subgame values are non-unique (Pluribus avoided value nets for this exact reason). v1 replaces flat static multiway guesses with a **math-grounded Multiway Postflop Heuristic engine** (`engine/personal-strategy/multiway-heuristic.ts`, `multiway-mdf-eqr-v1`, badged `Estimated`) using exact shared-MDF $1 - (1 - \frac{P}{P+B})^{1/(k-1)}$, `trapped_middle` (`0.8×`) vs `closing_action` (`1.0×`) position sandwich tax, geometric multiway fold-equity decay, range/nut-advantage shifts, and SPR-aware sizing alongside exact 3-Way River CFR. v2 can explore Pluribus-style blueprint continuation strategies if needed.
   - **Cut Constant-BF Neural `icm_head`:** Replaced by exact Malmuth-Harville terminal utilities in exact River/Turn solvers (`engine/solver/icm-river.ts`, `NashConv`-gated).
   - **Defer until V1 Gate Passes:** Tauri 2.0 packaging, GPU ONNX EPs, `FlopCFVNet` / live preflop, Hand-History batch audit / Pool MDA, and any cloud spending.

---

## 3. Milestone V1 — The \$0 Local Vertical Slice (Mandatory Gate Before Any Cloud Spend)

All work below runs **100% locally on your Desktop (Ryzen 5 + GTX 1660 Super) + Zenbook (Ultra 9 185H, 22 threads)** for **\$0**:

1. **Step 1 — Native Hardware Timing & Rust Turn Port (`crates/riverline-solver/src/turn.rs` implemented):**
   - Run `cargo run --release --example rbench -- 1081 1 400` on Desktop & Zenbook to lock true local timings.
   - Core exact Turn->River DCFR (`TurnSolverCore`, `f64` turn street + `f32` river subtrees, deterministic reduction order, zero external deps) is implemented in `crates/riverline-solver/src/turn.rs` and compiles cleanly to WASM (`58.5 KB`). Next: add native `rayon` parallelization (`cfg`-gated out of `wasm32`) and `--threads` thermal cap on Desktop/Zenbook, plus a realistic-range exploitability threshold in `benchmark:solver`.
2. **Step 2 — True Depth-Limited Flop Solver + Pure-Equity Baseline (`engine/solver/flop-subgame.ts` implemented):**
   - Current-reach leaf refresh every `k` iterations (`leafMode: 'neural_current_reach'`, default `leafRefreshInterval = 10`, frozen root-prior & 65/35 blend removed) and unblended **`pure_equity` baseline** (`leafMode: 'pure_equity'`) are live and gated by `benchmark:solver` (`refreshes >= 10`). Next: mirror into native Rust for golden-flop benchmarking.
3. **Step 3 — Golden Full-Game Flop Reference (20–50 Flops):**
   - Solve 20–50 representative Flops (dry, wet, paired, monotone, 3BP) **exactly Flop->Turn->River** overnight on Desktop using compact trees (`1` bet size + all-in, `raise_cap = 1`).
   - Primary metric: **full-game exploitability** of the Flop strategy produced with the neural leaf (best response computed against exact Turn+River!), alongside range-weighted MAE and worst-decile MAE.
4. **Step 4 — Local Turn Dataset (~500k–700k Spots, 3–4 Days, \$0):**
   - Generate ~500k–700k HU Turn spots across your 34 local threads (~170k–225k spots/day) using the 50/30/20 range mixture, random unbiased river sampling, and a 400-iteration held-out subset to measure label noise.
5. **Step 5 — GTX 1660 Super MLP Training & Empirical Scaling Curve:**
   - Train the DeepStack/ReBeL MLP (`3–8M` params) on your GTX 1660 Super at **`100k`**, **`250k`**, and **`500k`** spots.
   - Plot full-game Flop exploitability vs. dataset size and compare directly against the **pure-equity-leaf baseline**.
6. **Step 6 — Go / No-Go Decision Gate:**
   - **PASS:** The MLP decisively beats the pure-equity baseline on the golden Flops, and the scaling curve tells us *empirically* whether 2M–5M spots is worth generating (via **Technion Darwin** free CPU cluster first, or rented CPU second).
   - **Then (and only then) unlock Milestone V2:** Scale up data (Darwin / Cloud), package **Tauri 2.0 PC Executable** (pure-Rust GEMM / ONNX CPU), expand local **Exact Push/Fold + Anchored Preflop (Limp / Straddle / Ante / Ultradeep / ICM)**, and build **Hand-History Batch Audit & Pool MDA**.
