# Riverline Pro Solver Architecture — Grounded Master Spec (v2.1, Post-Round-2 Audit)

**Date:** 2026-12-10
**Status:** Round-2 Corrected & Ready for Desktop Execution (Zero cloud spend until the \$0 Vertical Slice passes its locked-flop regret gate)
**Review Record:** Incorporates all measured benchmarks and mathematical corrections from [2026-12-10-deep-solver-architecture-review.md](./2026-12-10-deep-solver-architecture-review.md), [2026-12-10-deep-solver-architecture-review-round2.md](./2026-12-10-deep-solver-architecture-review-round2.md), `crates/riverline-solver/examples/rbench.rs`, and `crates/riverline-solver/examples/turnpar.rs`.

---

## 1. Ground-Truth Performance Baseline (Measured, Not Guessed)

Measured natively on `crates/riverline-solver` (`--release`, single cloud vCPU, pot 20, stack 100):

| Range Size & Tree | Decision Nodes | ms / DCFR Iter (1 core) | Convergence |
|---|---|---|---|
| `R = 60`, no raises (old toy generator) | 12 | `0.035 ms` | — |
| `R = 1,081`, no raises | 12 | `0.65 ms` | — |
| **`R = 1,081`, `raise_cap = 1` (River)** | 28 | **`1.40 ms`** | `1.54%` pot @100 it · `0.73%` @200 · **`0.36%` @400** · `0.17%` @800 |
| `R = 1,128`, 48 rivers, minimal Turn + raise-capped River | — | `~88 ms` (pre-rayon) | `~9 s` @100 it · `~35 s` @400 it (1 core) |

**Realistic Runtime Targets (Native Multi-Core `f32` SIMD on Desktop Ryzen 5 / Zenbook Ultra 9, ~10–14 effective core-equivalents):**
- **Exact River HU (`R = 1,081, raise_cap = 1`):** `~100–300 ms` (`< 0.15%` pot expl).
- **Exact Turn HU (`R = 1,081`, all 48 rivers, multi-core):** `~2–5 s` (`< 0.35%` pot expl).
- **Depth-Limited Flop HU (MLP leaf with EMA+floored reaches, batched turn cards):** `~0.3–1.0 s`.

---

## 2. Core Architectural Decisions (What Stays, What Changed, and Why)

### 2.1 What Stays (Validated as Strong)
1. **Single-Source Rust Core (`crates/riverline-solver`):** Native x86_64 (`rayon` `cfg`-gated out of `wasm32` so WASM stays zero-dependency) + `wasm32` target for web preview/tests. Cross-platform parity uses a **range-frequency & EV tolerance policy (`<= 0.005` range freq)** rather than claiming per-combo bit-exactness across `f32` regret-sign flips.
2. **Full 1,326-Combo HU Representation (`LeafValueModel` trait):** Zero bucketing loss, exact card removal, swappable binary contract (`RCFV v2`) carrying an explicit **turn/river bet-abstraction ID** so training and evaluation abstractions cannot mismatch silently.
3. **Exact & Verified Solvers Where Feasible:**
   - **River HU:** 100% exact native Rust DCFR (`f64` / `f32`). (3-Way River is **CFR approximate (multiway)** — no equilibrium guarantee.)
   - **Turn HU:** 100% exact native Rust **48-river (`all_rivers`)** DCFR. `exact_isomorphic` is **banned** from data generation and golden references until per-member suit-permutation scatter/gather tables land and pass the `< 1e-6` suit-mirror combo EV gate.
   - **Short-Stack Push/Fold & Reshove (`1..15 bb` + `18–25 bb`):** 100% exact multi-player `169 × 169` DCFR with `players_behind` and card bunching (run locally for \$0).
   - **ICM on Exact River & Turn:** Exact **Malmuth-Harville terminal stack utilities** (`engine/solver/icm-river.ts`) with strict stack/rake bounds assertions and raw `NashConv >= -1e-9` reported relative to the **all-in `$` swing** (field-size invariant).
4. **Honesty & Verification Culture:** `benchmark:solver` gates all solver claims; unsafe continual re-solving across streets in Playable Table is explicitly disclosed unless a re-solving gadget (CFR-D/DeepStack) is added.

### 2.2 Critical Corrections Adopted From Round 1 & Round 2 Reviews
1. **DeepStack / ReBeL MLP Instead of `1,326 × 1,326` Cross-Attention:**
   - Input: `2 × 1,326` current reach vectors + board/pot/stack/rake encoding; Output: `2 × 1,326` per-combo CFVs with an outer zero-sum layer.
   - Backbone: `4–6` hidden layers × `512–1,024` width (`~3–8M` params, `~6–16 MFLOP`/eval) — **3,000–5,000× cheaper** than cross-attention, trains directly on the **GTX 1660 Super**, and runs fast on **CPU** (pure-Rust GEMM or ONNX CPU).
2. **Exact Suit-Stabilizer `G` Equivariance:**
   - Canonicalize board suits by `(count, sorted_ranks_desc)`. For tied suits (`|G| <= 6`), augment training with random permutations in `G` and average over all `|G|` permutations at inference. Property-test `f(π·x) == π·f(x)` on exact solver outputs.
3. **True Depth-Limited Flop Solving (`flop-subgame.ts`):**
   - **No `[0, 1] × pot` clamp:** Leaf EVs are bounded only to physical limits `[-remStack, totalPot + remStack]` with zero-sum conservation re-applied.
   - **EMA + Prior-Floored Reaches:** Leaves track EMA reaches (`0.85/0.15`) and apply a `0.98 * reach + 0.02 * prior` floor before querying the net so zero-reach leaves never feed all-zeros.
   - **Two Honest Baselines:** True multi-runout check-down equity (`pure_equity`) AND equity × fixed realization (`equity_realization`, IP `1.05×`, OOP `0.90×`).
4. **Unbiased Labels, All-Rivers Validation & Penultimate-Layer OOD:**
   - Held-out evaluation spots MUST use **all 48 rivers at 400+ iterations** so random-river variance and model error are cleanly separated.
   - **Never drop zero-reach combos from the label set.**
   - Training mixture: **~50% realistic Flop-filtered ranges + ~30% DeepStack random recursive ranges + ~20% node-lock-distorted ranges**.
   - **OOD Detection:** Compute Mahalanobis distance with **Ledoit–Wolf shrinkage on the MLP's penultimate-layer embedding** (not singular 2,652-dim raw reaches), calibrated directly against locked-flop regret on the golden set.
5. **Cut Ill-Posed & Premature Scope (Deferred to v2+):**
   - **Cut `Turn3WayCFVNet` & `Turn4WayCFVNet`:** With `>= 3` players, subgame values are non-unique. v1 uses a **one-street fixed-response best response** (`computeMultiwayFixedResponseBetEv`, `multiway-fixed-response-br-v1`, badged `Estimated`) backed by exact multiway equities (plus neutral-prior `computeMultiwayPostflopGuidance` when ranges are absent).
   - **Cut Constant-BF Neural `icm_head`:** Replaced by exact Malmuth-Harville terminal utilities in `engine/solver/icm-river.ts` (`NashConv` / all-in `$` swing).
   - **Defer until V1 Gate Passes:** Tauri 2.0 packaging, GPU ONNX EPs, `FlopCFVNet` / live preflop, Hand-History batch audit / Pool MDA, and any cloud spending.

---

## 3. Milestone V1 — The \$0 Local Vertical Slice (Mandatory Gate Before Any Cloud Spend)

All work below runs **100% locally on your Desktop (Ryzen 5 + GTX 1660 Super, 32 GB RAM) + Zenbook (Ultra 9 185H, ~10–14 effective core-equivalents total)** for **\$0**:

1. **Step 1 — Native Hardware Timing, Rust Turn Fixes & Parity Gate (C1/C2/C8 patched):**
   - `turn.rs` fold scaling (C1), hoisted zero-alloc branch scratch, and `compute_best_response` (C8) are implemented; `exact_isomorphic` is safely routed to `all_rivers` (C2) with a `< 1e-6` suit-mirror EV gate in `benchmark:solver`.
   - On Desktop/Zenbook: run `rbench` and `turnpar` (asserting `<= 0.005` range-frequency parity vs TS), then refactor per-branch scratch to enable `rayon` (`cfg`-gated out of `wasm32`) and lock true local throughput.
2. **Step 2 — True Depth-Limited Flop Solver + Two Honest Baselines (C3–C5 patched):**
   - Unclamped physical-bound neural leaves, EMA + 0.02-floored reaches, `pure_equity`, and `equity_realization` baselines are live in TS and mirrored into native Rust for Step 3.
3. **Step 3 — Golden Full-Game Flop Reference (Memory-Safe & Abstraction-Matched):**
   - **RAM budget (`<= 20 GB` in 32 GB RAM):** Cap golden ranges at **`R <= 400`** combos (or use a verified suit-permutation iso implementation on two-tone/monotone flops). Budget ~1–2 hours per flop on Desktop; start with **12–20 representative flops** over several nights.
   - **Abstraction parity:** Training spots and golden flops MUST share the **exact same turn/river bet abstraction** (enforced by abstraction ID in the `RCFV` manifest) so the metric measures net error, not tree mismatch.
   - **Exact Metric — Locked-Flop Regret:** Node-lock Player `P`'s neural-leaf flop strategy, solve the rest of the game (opponent flop + all turn/river play) **exactly**, and measure `P`'s EV loss vs the unlocked exact equilibrium for both players against **both** `pure_equity` and `equity_realization` baselines.
4. **Step 4 — Local Turn Dataset (Re-Baselined Throughput, \$0):**
   - Plan on **~1–2 weeks** for 500k spots across ~10–14 effective cores (exact duration locked after Step 1 Desktop/Zenbook timing).
   - Run the scaling experiment at **both** label-iteration qualities (`100–200` iter noisy-many vs `400` iter clean-fewer) evaluated against an **all-48-river 400-iter held-out set**.
5. **Step 5 — GTX 1660 Super MLP Training & Empirical Scaling Curve:**
   - Train the DeepStack/ReBeL MLP (`3–8M` params) on your GTX 1660 Super at **`100k`**, **`250k`**, and **`500k`** spots.
   - Plot **locked-flop regret** vs. dataset size and compare directly against both `pure_equity` and `equity_realization` baselines.
6. **Step 6 — Go / No-Go Decision Gate:**
   - **PASS:** The MLP decisively beats **both** `pure_equity` and `equity_realization` on locked-flop regret on the golden flops, and the scaling curve tells us *empirically* whether 2M–5M spots is worth generating (via **Technion Darwin** free CPU cluster first, or rented CPU second).
   - **Then (and only then) unlock Milestone V2:** Scale up data (Darwin / Cloud), package **Tauri 2.0 PC Executable** (pure-Rust GEMM / ONNX CPU), expand local **Exact Push/Fold + Anchored Preflop (Limp / Straddle / Ante / Ultradeep / ICM)**, and build **Hand-History Batch Audit & Pool MDA**.
